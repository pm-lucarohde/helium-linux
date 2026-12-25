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
