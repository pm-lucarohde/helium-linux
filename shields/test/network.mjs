// Checks what needs real ports and names: trackers behind an alias, WebSockets,
// HTTPS upgrades and the page that replaces blocked sites. Needs a profile that
// already has the lists.
// Usage: ./isolated.sh node network.mjs <browser binary> <profile directory> [browser flags]
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import dgram from 'node:dgram';
import {mkdtempSync, readFileSync} from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {start, wait} from './browser.mjs';

const [binary, profile, ...flags] = process.argv.slice(2);
const ALIASES = {
  'metrics.shop.example': 'shop.eulerian.net', 'stats.partner.example': 'shop.eulerian.net', 'static.shop.example': 'pages.harmless-host.net',
};
// Chromium doesn't upgrade names with an unknown ending, such as .example.
const HTTP_ONLY = ['old-site-test.com', 'strict-site-test.com'];
// The lists have a rule for the whole domain.
const LISTED = '89563servers.top';

// Answers every question for an A record with 127.0.0.1, through an alias if there is one.
function answerDns(query) {
  const labels = [];
  let end = 12;
  while (query[end]) { labels.push(query.toString('latin1', end + 1, end + 1 + query[end])); end += query[end] + 1; }
  const type = query.readUInt16BE(end + 1);
  end += 5;
  const encode = name => Buffer.concat([...name.split('.').map(l => Buffer.from([l.length, ...Buffer.from(l)])), Buffer.from([0])]);
  const record = (name, recordType, data) => {
    const fixed = Buffer.alloc(10);
    fixed.writeUInt16BE(recordType, 0); fixed.writeUInt16BE(1, 2); fixed.writeUInt32BE(60, 4); fixed.writeUInt16BE(data.length, 8);
    return Buffer.concat([encode(name), fixed, data]);
  };
  const name = labels.join('.').toLowerCase();
  const alias = ALIASES[name];
  const answers = alias ? [record(name, 5, encode(alias))] : [];
  if (type === 1) answers.push(record(alias ?? name, 1, Buffer.from([127, 0, 0, 1])));
  const header = Buffer.from(query.subarray(0, 12));
  header.writeUInt16BE(0x8180, 2); header.writeUInt16BE(1, 4); header.writeUInt16BE(answers.length, 6);
  header.writeUInt16BE(0, 8); header.writeUInt16BE(0, 10);
  return Buffer.concat([header, query.subarray(12, end), ...answers]);
}

const sockets = new Set();
async function listen(respond) {
  const keys = mkdtempSync(join(tmpdir(), 'shields-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test',
    '-keyout', join(keys, 'key'), '-out', join(keys, 'cert')], {stdio: 'ignore'});
  const [key, cert] = ['key', 'cert'].map(name => readFileSync(join(keys, name)));
  const dns = dgram.createSocket('udp4');
  dns.on('message', (query, from) => dns.send(answerDns(query), from.port, from.address));
  const plain = http.createServer(respond);
  const secure = https.createServer({
    key, cert, SNICallback: (name, done) => done(HTTP_ONLY.includes(name) ? new Error('no HTTPS') : null, null),
  }, respond);
  for (const server of [plain, secure]) {
    server.on('upgrade', (request, socket) => {
      sockets.add(request.headers.host);
      const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      socket.on('error', () => {});
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    });
  }
  await new Promise(resolve => dns.bind(53, '127.0.0.1', resolve));
  await new Promise(resolve => plain.listen(80, '127.0.0.1', resolve));
  await new Promise(resolve => secure.listen(443, '127.0.0.1', resolve));
  return [plain, secure, dns];
}

const page = `<!doctype html><title>page</title><p>page</p>`;
const requests = `<!doctype html><title>requests</title><script>
  const load = url => { const e = document.createElement('script'); e.src = url; document.head.append(e); };
  load('//metrics.shop.example/collect.js'); load('//stats.partner.example/collect.js'); load('//static.shop.example/app.js'); load('/own.js'); load('//files.shop.example/own2.js');
  window.states = {};
  for (const host of ['securepubads.g.doubleclick.net', 'chat.example.org']) {
    const socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + host + '/socket');
    socket.onopen = () => { states[host] = 'open'; }; socket.onerror = () => { states[host] = 'error'; };
  }
</script>`;
// Cookies of other sites need a secure connection.
const frame = `<script>
  if (!document.cookie) document.cookie = 'id=' + Math.random() + '; SameSite=None; Secure';
  parent.postMessage({cookie: document.cookie, header: '__HEADER__'}, '*');
</script>`;
const withFrame = `<!doctype html><script>onmessage = e => { window.received = e.data; }</script>
  <iframe src="https://tracker.example/frame"></iframe>`;
const answer = (url, request) => {
  const {pathname} = new URL(url);
  if (pathname === '/frame') return frame.replace('__HEADER__', request.headers.cookie ?? '');
  if (pathname === '/withframe') return withFrame;
  return pathname === '/requests' ? requests : pathname.endsWith('.js') ? undefined : page;
};

const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`); };
const browser = await start(binary, profile, answer, ['--ignore-certificate-errors', ...flags], listen);
try {
  await wait(Number(process.env.ENGINE_WAIT ?? 9000));
  const loaded = path => [...browser.seen.keys()].some(url => url.endsWith(path));

  const tab = await browser.open();
  await tab.go('https://www.shop.example/requests', 3500);
  check('alias: other site that leads to a tracker is blocked', !loaded('stats.partner.example/collect.js'));
  check('alias: own subdomain that leads to a tracker loads with standard blocking', loaded('metrics.shop.example/collect.js'));
  check('alias: own subdomain that leads elsewhere loads', loaded('static.shop.example/app.js'));
  const states = await tab.run('window.states');
  check('WebSocket: tracker blocked', !sockets.has('securepubads.g.doubleclick.net') && states?.['securepubads.g.doubleclick.net'] === 'error', states);
  check('WebSocket: other connection works', sockets.has('chat.example.org') && states?.['chat.example.org'] === 'open');

  const visit = async (url, ms) => { await tab.go(url, ms); return await tab.run('location.href + " | " + document.title + " | " + document.body.innerText.slice(0, 160)'); };
  const upgraded = await visit('http://new-site-test.com/', 2500);
  check('HTTPS: upgraded if the site supports it', upgraded?.startsWith('https://new-site-test.com/ | page'), upgraded);
  const old = await visit('http://old-site-test.com/', 5000);
  check('HTTPS: falls back if it does not', old?.startsWith('http://old-site-test.com/ | page'), old);

  const read = async url => { await tab.go(url, 1500); return await tab.run('window.received'); };
  const [a, b, a2] = [await read('https://site-a.example/withframe'), await read('https://site-b.example/withframe'), await read('https://site-a.example/withframe')];
  check('cookies: a frame gets its own on every site', !!a?.cookie && !!b?.cookie && a.cookie !== b.cookie && b.header === '', [a, b]);
  check('cookies: kept for the site, also in requests', !!a?.cookie && a2?.cookie === a.cookie && a2.header === a.cookie, a2);

  // The menus are the first controls of the defaults on the settings page.
  const settings = await browser.open('chrome://shields/');
  await wait(1500);
  const choose = (id, value) => settings.run(`(() => {
    const defaults = document.querySelector('shields-page').shadowRoot.querySelector('shields-defaults');
    const menu = defaults.shadowRoot.querySelector('#${id}').shadowRoot.querySelector('select');
    const values = [...menu.options].map(option => option.text.trim());
    menu.selectedIndex = ${value}; menu.dispatchEvent(new Event('change'));
    return values;
  })()`);
  const https = await choose('https', 0);
  await wait(500);
  const strict = await visit('http://strict-site-test.com/', 5000);
  check('HTTPS: warning in strict mode', Array.isArray(https) && !strict?.includes('| page |'), [https, strict]);

  const before = await visit(`https://${LISTED}/`, 3000);
  check('blocked site: opens with standard blocking', before?.includes('| page |'), before);
  const trackers = await choose('trackers', 0);
  await wait(500);
  browser.seen.clear();
  const blocked = await visit(`https://${LISTED}/`, 3000);
  check('blocked site: page instead with aggressive blocking', Array.isArray(trackers) && !blocked?.includes('| page |') && browser.seen.size === 0, [trackers, blocked]);
  const failures = [];
  const urls = new Map();
  browser.on(({method, params}) => {
    if (method === 'Network.requestWillBeSent') urls.set(params.requestId, params.request.url);
    if (method === 'Network.loadingFailed') failures.push([urls.get(params.requestId), params.errorText]);
  });
  await tab.send('Network.enable');
  await tab.go('https://www.shop.example/requests', 2500);
  check('alias: own subdomain that leads to a tracker is blocked with aggressive blocking', !loaded('metrics.shop.example/collect.js') && loaded('static.shop.example/app.js'), [[...browser.seen.keys()], failures]);
} finally {
  const fatal = browser.fatal();
  if (fatal) check('no crash', false, fatal);
  if (process.env.VERBOSE) console.log(browser.log().split('\n').filter(l => !/bdic/.test(l)).slice(-30).join('\n'));
  await browser.stop();
}
console.log(results.length && results.every(Boolean) ? 'PASS' : 'FAIL', `${results.filter(Boolean).length}/${results.length}`);
process.exit(results.length && results.every(Boolean) ? 0 : 1);
