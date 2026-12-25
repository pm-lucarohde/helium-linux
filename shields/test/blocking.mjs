// Checks which requests leave the browser.
// Usage: node blocking.mjs <browser binary> <profile directory> [browser flags]
import {start, wait} from './browser.mjs';

const [binary, profile, ...flags] = process.argv.slice(2);

const ads = {
  script: 'http://securepubads.g.doubleclick.net/tag/js/gpt.js',
  adsense: 'http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js',
  analytics: 'http://cdn.taboola.com/libtrc/site/loader.js',
  criteo: 'http://static.criteo.net/js/ld/publishertag.js',
  pixel: 'http://sb.scorecardresearch.com/p?c1=2&c2=1',
  fetch: 'http://ib.adnxs.com/ut/v3/prebid',
};
const allowed = {
  own: 'http://news.example/app.js',
  cdn: 'http://cdn.example.org/lib.js',
  image: 'http://images.example.org/photo.png',
  fetch: 'http://api.example.org/data.json',
};
const page = `<!doctype html><title>test</title><body><h1>News</h1><script>
const load = (tag, url) => { const e = document.createElement(tag); e.src = url; document.body.append(e); };
for (const url of ${JSON.stringify([ads.script, ads.adsense, ads.analytics, ads.criteo, allowed.own, allowed.cdn])}) load('script', url);
load('img', ${JSON.stringify(ads.pixel)}); load('img', ${JSON.stringify(allowed.image)});
fetch(${JSON.stringify(ads.fetch)}).catch(() => {}); fetch(${JSON.stringify(allowed.fetch)}).catch(() => {});
</script>`;

const browser = await start(binary, profile, url => url === 'http://news.example/' ? page : undefined, flags);
const errors = {};
const urls = new Map();
browser.on(({method, params}) => {
  if (method === 'Network.requestWillBeSent') urls.set(params.requestId, params.request.url);
  if (method === 'Network.loadingFailed') errors[urls.get(params.requestId)] = params.errorText;
});
// The engine loads in the background after the start.
await wait(Number(process.env.ENGINE_WAIT ?? 8000));
const tab = await browser.open();
await tab.send('Network.enable');
await tab.go('http://news.example/', 6000);

const uBlock = await browser.hasUBlock();
const {seen} = browser;
if (process.env.VERBOSE) console.log({errors, seen: [...seen.keys()], log: browser.log().split('\n').slice(-12)});
const report = (group, name) => Object.fromEntries(Object.entries(group).map(
    ([key, url]) => [`${name} ${key}`, `${seen.has(url) ? 'SENT' : 'not sent'}${errors[url] ? ` (${errors[url]})` : ''}`]));
console.log(JSON.stringify({uBlock, page: seen.has('http://news.example/'), ...report(ads, 'ad'), ...report(allowed, 'allowed')}, null, 1));
const fatal = browser.fatal();
if (fatal) console.log('FATAL', fatal);
const ok = uBlock === false && seen.has('http://news.example/') && !fatal &&
    Object.values(ads).every(url => !seen.has(url)) && Object.values(allowed).every(url => seen.has(url));
console.log(ok ? 'PASS' : 'FAIL');
await browser.stop();
process.exit(ok ? 0 : 1);
