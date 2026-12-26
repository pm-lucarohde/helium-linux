// Checks the settings page and takes pictures of it.
// Usage: node ui.mjs <browser binary> <profile directory> <picture directory> [browser flags]
import {mkdirSync, writeFileSync} from 'node:fs';
import {start, wait} from './browser.mjs';

const [binary, profile, pictures, ...flags] = process.argv.slice(2);
mkdirSync(pictures, {recursive: true});
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`); };
const browser = await start(binary, profile, () => '<!doctype html><title>site</title>', flags);
const problems = [];
browser.on(({method, params}) => {
  if (method === 'Runtime.exceptionThrown') problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
  if (method === 'Log.entryAdded' && params.entry.level === 'error') problems.push(params.entry.text);
});
const deep = `var find = (id, root = document) => { for (const e of root.querySelectorAll('*')) { if (e.id === id) return e; const inner = e.shadowRoot && find(id, e.shadowRoot); if (inner) return inner; } return null; };`;
// The colors follow the browser, use --force-dark-mode for dark ones.
const picture = async (tab, name) => {
  const {result} = await tab.send('Page.captureScreenshot', {format: 'png'});
  writeFileSync(`${pictures}/${name}${flags.includes('--force-dark-mode') ? '-dark' : ''}.png`, Buffer.from(result.data, 'base64'));
};
// Texts with less contrast than WCAG AA asks for. Disabled controls are exempt.
const unreadable = tab => tab.run(`(() => {
  const parse = text => { const n = text.match(/[\\d.e-]+/g).map(Number); const [r, g, b, a = 1] = n; return text.startsWith('color') ? [r * 255, g * 255, b * 255, a] : [r, g, b, a]; };
  const over = ([r, g, b, a], back) => [r, g, b].map((v, i) => v * a + back[i] * (1 - a));
  const light = c => { const [r, g, b] = c.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const parent = e => e.assignedSlot ?? e.parentElement ?? e.getRootNode().host;
  const behind = e => { const layers = []; for (; e; e = parent(e)) layers.push(parse(getComputedStyle(e).backgroundColor)); return layers.reverse().reduce((back, layer) => over(layer, back), matchMedia('(prefers-color-scheme: dark)').matches ? [0, 0, 0] : [255, 255, 255]); };
  const found = []; let texts = 0;
  const visit = root => { for (const e of root.querySelectorAll('*')) {
    if (e.shadowRoot) visit(e.shadowRoot);
    if (['STYLE', 'SCRIPT', 'TITLE', 'OPTION'].includes(e.tagName) || e.matches(':disabled, [disabled]') || !e.checkVisibility()) continue;
    const text = e.tagName === 'SELECT' ? e.selectedOptions[0]?.text : [...e.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.data).join('');
    if (!text?.trim()) continue;
    texts++;
    const back = behind(e), [a, b] = [light(over(parse(getComputedStyle(e).color), back)), light(back)].sort((x, y) => y - x);
    const contrast = (a + 0.05) / (b + 0.05);
    if (contrast < 4.5) found.push(text.trim().slice(0, 40) + ' ' + contrast.toFixed(1));
  } };
  visit(document);
  return {texts, found};
})()`);
const readable = async (tab, name, least) => {
  const seen = await unreadable(tab);
  check(`${name}: all texts are readable`, seen?.texts >= least && seen.found.length === 0, seen);
};
try {
  const open = async url => {
    const tab = await browser.open();
    await tab.send('Runtime.enable'); await tab.send('Log.enable');
    await tab.go(url, 2500);
    return tab;
  };
  const words = tab => tab.run(`(() => {
    const all = node => node.nodeType === Node.TEXT_NODE ? node.data + ' ' :
        ['STYLE', 'SCRIPT'].includes(node.nodeName) ? '' : [...(node.shadowRoot?.childNodes ?? []), ...node.childNodes].map(all).join('');
    return all(document);
  })()`);
  const page = await open('chrome://shields/');
  check('defaults: all controls are there', await page.run(`${deep} ['trackers', 'https', 'cookies', 'fingerprinting', 'reduceLanguage', 'forget', 'debounce', 'deAmp', 'scripts', 'count'].every(id => find(id))`) === true);
  await picture(page, 'defaults');
  await readable(page, 'defaults', 15);
  check('defaults: texts are filled in', !/\$i18n/.test(await words(page) ?? '$i18n'));
  const before = await page.run(`${deep} find('deAmp').checked`);
  await page.run(`${deep} find('deAmp').click()`);
  await wait(500);
  await page.go('chrome://shields/', 1500);
  const after = await page.run(`${deep} find('deAmp').checked`);
  check('defaults: a change is kept', typeof before === 'boolean' && after === !before, [before, after]);
  await page.run(`${deep} find('deAmp').click()`);

  const filters = await open('chrome://shields/#filters');
  const count = await filters.run(`${deep} find('lists').querySelectorAll('shields-row').length`);
  check('filters: lists are shown', count > 20, count);
  await picture(filters, 'filters');
  await readable(filters, 'filters', 40);
  check('filters: texts are filled in', !/\$i18n/.test(await words(filters) ?? '$i18n'));
  const typed = await filters.run(`${deep} (async () => { const box = find('customFilters'); box.value = '||blocked.example^'; await new Promise(r => setTimeout(r, 200)); find('saveFilters').click(); await new Promise(r => setTimeout(r, 900)); return find('saveFilters').disabled; })()`);
  await filters.go('chrome://shields/#filters', 1500);
  const kept = await filters.run(`${deep} find('customFilters').value`);
  check('filters: own filters are saved', kept?.includes('||blocked.example^'), [typed, kept]);

  const site = await browser.open();
  await site.send('Network.enable');
  await site.go('http://news.example/', 1500);
  await site.run(`fetch('http://blocked.example/a.json').catch(() => {})`);
  await wait(800);
  check('filters: own filters are used', !browser.seen.has('http://blocked.example/a.json'));

  // A tab has no site to show, so it gets an example.
  const panel = await open('chrome://shields-panel.top-chrome/');
  const show = async (view, changes = {}) => {
    await panel.run(`(() => { const panel = document.querySelector('shields-panel'); panel.site = {
      host: 'www.news.example', url: 'http://www.news.example/', windowHeight: 900, enabled: true, managed: false, blockedCount: 6,
      blockedRequests: ['http://ads.example/a.js', 'http://ads.example/b.js', 'http://count.example/pixel?id=1'], blockedScripts: ['http://ads.example/b.js'], allowedScripts: ['http://ads.example/c.js'],
      adBlockMode: 0, httpsMode: 1, cookieMode: 0, blockFingerprinting: true, blockScripts: true, scriptsOverridden: false, forgetOnClose: false, hasBlockedElements: true,
      fingerprintExceptions: [{type: 1, name: 'Fonts', allowed: false}, {type: 2, name: 'Canvas', allowed: true}], ...${JSON.stringify(changes)}}; panel.expanded = true; panel.view = '${view}'; })()`);
    await wait(400);
  };
  for (const [name, view, changes, least] of [['panel', 'main', {}, 12], ['panel-off', 'main', {enabled: false}, 6], ['panel-requests', 'requests', {}, 4], ['panel-scripts', 'scripts', {}, 8], ['panel-protections', 'protections', {}, 5]]) {
    await show(view, changes);
    await picture(panel, name);
    await readable(panel, name, least);
    check(`${name}: texts are filled in`, !/\$i18n/.test(await words(panel) ?? '$i18n'));
  }
  await show('main');
  await panel.run(`${deep} find('details', find('controls')).click()`);
  await wait(300);
  await panel.run(`${deep} document.querySelector('shields-panel').shadowRoot.querySelector('shields-details').shadowRoot.querySelector('shields-address-list').shadowRoot.querySelector('.expand').click()`);
  await wait(300);
  await picture(panel, 'panel-requests-open');
  const listed = await words(panel);
  check('panel: the arrow shows the blocked addresses', /count\.example\/pixel/.test(listed) && /\/a\.js/.test(listed));
  await panel.run(`${deep} find('back').click()`);
  await wait(300);
  check('panel: the way back works', await panel.run(`${deep} !!find('controls')`) === true);

  const settings = await open('chrome://settings/privacy');
  const text = await words(settings);
  check('settings: Shields is linked', /Shields/.test(text), text?.length); check('settings: uBlock is gone', typeof text === 'string' && !/uBlock/i.test(text)); check('settings: Noise is gone', typeof text === 'string' && !/Noise/.test(text));
  await picture(settings, 'privacy');
  check('no errors on the pages', problems.length === 0, problems.slice(0, 5));
} finally {
  const fatal = browser.fatal();
  if (fatal) check('no crash', false, fatal);
  await browser.stop();
}
console.log(results.length && results.every(Boolean) ? 'PASS' : 'FAIL', `${results.filter(Boolean).length}/${results.length}`);
process.exit(results.length && results.every(Boolean) ? 0 : 1);
