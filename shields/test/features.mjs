// Checks everything in Shields that isn't about blocking requests.
// Needs a profile that already has the lists.
// Usage: node features.mjs <browser binary> <profile directory> [browser flags]
import {start, wait} from './browser.mjs';

const [binary, profile, ...flags] = process.argv.slice(2);

const fingerprint = `(async () => {
  const hash = async data => [...new Uint8Array(await crypto.subtle?.digest('SHA-1', data) ?? [])].slice(0, 6).join('.') ||
      [...new Uint8Array(data.buffer ?? data)].reduce((h, b) => (h * 31 + b) >>> 0, 7).toString();
  const canvas = document.createElement('canvas'); canvas.width = 220; canvas.height = 60;
  const context = canvas.getContext('2d'); context.font = '24px sans-serif';
  const gradient = context.createLinearGradient(0, 0, 220, 60); gradient.addColorStop(0, '#f06'); gradient.addColorStop(1, '#06f');
  context.fillStyle = gradient; context.fillRect(0, 0, 220, 60); context.fillStyle = '#fff'; context.fillText('Shields 123', 9, 38);
  const audio = new OfflineAudioContext(1, 5000, 44100); const tone = audio.createOscillator(); tone.connect(audio.destination); tone.start();
  const samples = (await audio.startRendering()).getChannelData(0);
  const gl = document.createElement('canvas').getContext('webgl');
  return {
    canvasUrl: await hash(new TextEncoder().encode(canvas.toDataURL())),
    canvasPixels: await hash(context.getImageData(0, 0, 220, 60).data),
    audio: await hash(new Uint8Array(samples.buffer.slice(4000))),
    cores: navigator.hardwareConcurrency,
    languages: navigator.languages.join(),
    plugins: [...navigator.plugins].map(p => p.name).join(),
    webglExtensions: gl?.getSupportedExtensions()?.length ?? null,
    screen: [screen.width, screen.height, screenX, screenY].join(),
  };
})()`;

const frame = `<script>
  const old = localStorage.getItem('id'); if (!old) localStorage.setItem('id', Math.random());
  parent.postMessage({storage: localStorage.getItem('id')}, '*');
</script>`;
const withFrame = `<!doctype html><title>frame</title><script>onmessage = e => { window.received = e.data; }</script>
  <iframe src="http://tracker.example/frame"></iframe>`;
const answer = (url, request) => {
  const {pathname, hostname} = new URL(url);
  if (pathname === '/frame') return frame;
  if (pathname === '/withframe') return withFrame;
  if (pathname === '/cosmetic') {
    const other = '<iframe src="http://widgets.example.net/widget"></iframe>';
    return `<!doctype html><p id=text>text</p><div class="ad_300x250">${other}</div><div id="AdBar">${other}</div>
    <div class="cc-window">${other}</div><div class="AdsBox">words of the site itself</div><script>window.early = window.blurred; setTimeout(() => {
      document.body.insertAdjacentHTML('beforeend', '<div class="banner-ad" id=late>${other}</div>'); }, 500)</script>`;
  }
  if (pathname === '/amp') return `<!doctype html><html amp><head><link rel="canonical" href="http://original.example/article"></head><body>amp</body></html>`;
  if (pathname === '/links') return `<!doctype html><title>links</title><a id=clean href="http://shop.example/item?gclid=abc&color=red">1</a>
    <a id=bounce href="http://visit.ws/visit/?url=http%3A%2F%2Ftarget.example%2Fpage">2</a>
    <a id=referrer referrerpolicy="unsafe-url" href="http://shop.example/referrer">3</a>
    <img referrerpolicy="unsafe-url" src="http://images.example.org/referrer.png">`;
  if (pathname.endsWith('.js') || pathname.endsWith('.png')) return undefined;
  return `<!doctype html><title>${hostname}</title><p>page</p>`;
};

const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`); };
const browser = await start(binary, profile, answer, flags);
try {
  const uBlock = await browser.hasUBlock();
  check('uBlock is not installed', uBlock === false, uBlock);
  await wait(Number(process.env.ENGINE_WAIT ?? 9000));

  const hidden = id => `[...document.querySelectorAll('${id}')].map(e => getComputedStyle(e).display).join()`;
  const tab = await browser.open('http://sfirmware.com/cosmetic');
  await wait(1500);
  const shown = await tab.run(hidden('#text'));
  check('cosmetic: normal text stays', shown === 'block', shown);
  const special = await tab.run(hidden('.cc-window')); check('cosmetic: rule for this site hides', special === 'none', special);
  const generic = await tab.run(hidden('#AdBar')); check('cosmetic: site with an exception from generic rules', generic === 'block', generic);
  const own = await tab.run(hidden('.AdsBox'));
  check('cosmetic: own text of the site stays with standard blocking', own === 'block', own);
  await tab.go('http://other.example/cosmetic');
  await wait(1500);
  for (const [name, id] of [['class', '.ad_300x250'], ['id', '#AdBar'], ['added later', '#late']]) {
    const display = await tab.run(hidden(id)); check(`cosmetic: generic rule hides, ${name}`, display === 'none', display);
  }
  const other = await tab.run(hidden('.cc-window')); check('cosmetic: rule for another site not used', other === 'block', other);
  await tab.go('http://linclik.com/cosmetic');
  const early = await tab.run('String(window.early)'); check('scriptlet runs before the page', early === 'false', early);
  await tab.go('http://other.example/cosmetic');
  const none = await tab.run('String(window.early)'); check('scriptlet only on its site', none === 'undefined', none);

  const prints = {};
  for (const [key, url] of [['a1', 'http://site-a.example/'], ['b', 'http://site-b.example/'], ['c', 'http://site-c.example/'], ['a2', 'http://site-a.example/']]) {
    await tab.go(url); prints[key] = await tab.run(fingerprint);
  }
  console.log(JSON.stringify(prints, null, 1));
  for (const key of ['canvasUrl', 'canvasPixels', 'audio', 'plugins'])
    check(`fingerprint: ${key} differs between sites, same on one site`, prints.a1?.[key] !== undefined && prints.a1[key] === prints.a2[key] && prints.a1[key] !== prints.b[key]);
  check('fingerprint: values that may collide are stable on one site', ['cores', 'languages', 'webglExtensions', 'screen'].every(key => prints.a1?.[key] === prints.a2?.[key]));

  const read = async (target, url) => { await target.go(url, 2500); return await target.run('window.received'); };
  const inA = await read(tab, 'http://site-a.example/withframe');
  const inB = await read(tab, 'http://site-b.example/withframe');
  const tabB = await browser.open();
  const again = await read(tabB, 'http://site-b.example/withframe');
  check('storage: frame gets its own storage on every site', !!inA?.storage && inA.storage !== inB?.storage, [inA, inB]);
  check('storage: kept while the site is open', !!again && again.storage === inB?.storage, again);
  await tab.close(); await tabB.close();
  await wait(Number(process.env.KEEP_ALIVE ?? 33) * 1000);
  const fresh = await browser.open();
  const later = await read(fresh, 'http://site-b.example/withframe');
  check('storage: forgotten after the site is closed', !!later?.storage && later.storage !== inB?.storage, later);

  const click = async id => { await fresh.go('http://start.example/links', 1200); await fresh.run(`document.getElementById('${id}').click()`); await wait(1800); return await fresh.run('location.href'); };
  const clean = await click('clean'); check('links: tracking parameter removed', clean === 'http://shop.example/item?color=red', clean);
  const bounce = await click('bounce'); check('links: bounce page skipped', bounce === 'http://target.example/page' && ![...browser.seen.keys()].some(u => u.includes('visit.ws')), bounce);
  await click('referrer');
  check('referrer: only the origin for a link to another site', browser.seen.get('http://shop.example/referrer')?.referer === 'http://start.example/', browser.seen.get('http://shop.example/referrer')?.referer);
  check('referrer: only the origin for images of another site', browser.seen.get('http://images.example.org/referrer.png')?.referer === 'http://start.example/', browser.seen.get('http://images.example.org/referrer.png')?.referer);
  await fresh.go('http://cache.example/amp', 3000);
  const amp = await fresh.run('location.href'); check('AMP page replaced by the original', amp === 'http://original.example/article', amp);
} finally {
  const fatal = browser.fatal();
  if (fatal) check('no crash', false, fatal);
  if (process.env.VERBOSE) console.log(browser.log().split('\n').filter(l => !/bdic/.test(l)).slice(-30).join('\n'));
  await browser.stop();
}
console.log(results.every(Boolean) ? 'PASS' : 'FAIL', `${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
