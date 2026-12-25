// Checks which requests leave the browser. All hosts resolve to a local server, so
// no ad server is contacted.
// Hosts must not be on Chromium's HTTPS preload list, the server only speaks HTTP.
// Usage: node blocking.mjs <browser binary> <profile directory> [browser flags]
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import http from 'node:http';

const [binary, profile, ...flags] = process.argv.slice(2);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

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

// The test server only speaks HTTP
const preferences = `${profile}/Default/Preferences`;
if (!existsSync(preferences)) {
  mkdirSync(`${profile}/Default`, {recursive: true});
  writeFileSync(preferences, JSON.stringify({https_only_mode_enabled: false, https_first_balanced_mode_enabled: false}));
}

const seen = new Set();
const server = http.createServer((request, response) => {
  const url = `http://${request.headers.host}${request.url}`;
  seen.add(url);
  response.setHeader('access-control-allow-origin', '*');
  response.setHeader('content-type', url === 'http://news.example/' ? 'text/html' : 'text/javascript');
  response.end(url === 'http://news.example/' ? page : '');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const {port} = server.address();

const browser = spawn(binary, [
  '--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=900,600',
  '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable',
  `--host-resolver-rules=MAP * 127.0.0.1:${port}`,
  '--remote-debugging-port=0', ...flags, 'about:blank',
]);
let log = '';
const devtools = await new Promise((resolve, reject) => {
  browser.stderr.on('data', data => {
    log += data;
    const match = log.match(/DevTools listening on (\S+)/);
    if (match) resolve(match[1]);
  });
  browser.on('exit', code => reject(new Error(`browser exited with ${code}\n${log.slice(-3000)}`)));
  setTimeout(() => reject(new Error(`no DevTools address\n${log.slice(-3000)}`)), 40000).unref();
});

const socket = new WebSocket(devtools);
await new Promise(resolve => { socket.onopen = resolve; });
const errors = {};
const pending = new Map();
const urls = new Map();
let id = 0;
socket.onmessage = ({data}) => {
  const message = JSON.parse(data);
  if (message.id) pending.get(message.id)?.(message);
  if (message.method === 'Network.requestWillBeSent') urls.set(message.params.requestId, message.params.request.url);
  if (message.method === 'Network.loadingFailed') errors[urls.get(message.params.requestId)] = message.params.errorText;
};
const send = (method, params = {}, sessionId) => new Promise(resolve => {
  pending.set(++id, resolve);
  socket.send(JSON.stringify({id, method, params, sessionId}));
});
const {result: {targetId}} = await send('Target.createTarget', {url: 'about:blank'});
const {result: {sessionId}} = await send('Target.attachToTarget', {targetId, flatten: true});
await send('Page.enable', {}, sessionId);
await send('Network.enable', {}, sessionId);
// Helium's uBlock would hide what Shields does.
if (process.env.DISABLE_UBLOCK) {
  const {result: extensions} = await send('Target.createTarget', {url: 'chrome://extensions'});
  const {result: page} = await send('Target.attachToTarget', {targetId: extensions.targetId, flatten: true});
  await wait(2500);
  const {result} = await send('Runtime.evaluate', {awaitPromise: true, userGesture: true, expression: `(async () => {
    const id = 'blockjmkbacgjkknlgpkjjiijinjdanf';
    await new Promise(done => chrome.management.setEnabled(id, false, done));
    return (await new Promise(done => chrome.management.get(id, done)))?.enabled;
  })()`}, page.sessionId);
  if (result.result?.value !== false) throw new Error(`uBlock is still on: ${JSON.stringify(result)}`);
}
// The engine loads in the background after the start.
await wait(Number(process.env.ENGINE_WAIT ?? 8000));
const navigated = await send('Page.navigate', {url: 'http://news.example/'}, sessionId);
await wait(6000);

if (process.env.VERBOSE) console.log({shown: (await send('Runtime.evaluate', {expression: 'location.href + " | " + document.title + " | " + document.body.innerText.slice(0, 300)'}, sessionId)).result.result, log: log.split('\n').filter(l => !/bdic/.test(l)).slice(-12), errors, urls: [...urls.values()], seen: [...seen], navigated});
const report = (group, name) => Object.fromEntries(Object.entries(group).map(
    ([key, url]) => [`${name} ${key}`, `${seen.has(url) ? 'SENT' : 'not sent'}${errors[url] ? ` (${errors[url]})` : ''}`]));
console.log(JSON.stringify({page: seen.has('http://news.example/'), ...report(ads, 'ad'), ...report(allowed, 'allowed')}, null, 1));
const fatal = log.match(/.*(FATAL|Check failed|Received signal).*/g);
if (fatal) console.log('FATAL', fatal.slice(0, 5));
const ok = seen.has('http://news.example/') && !fatal &&
    Object.values(ads).every(url => !seen.has(url)) && Object.values(allowed).every(url => seen.has(url));
console.log(ok ? 'PASS' : 'FAIL');
browser.removeAllListeners('exit');
await Promise.race([send('Browser.close'), wait(3000)]);
await wait(1000);
browser.kill('SIGKILL');
process.exit(ok ? 0 : 1);
