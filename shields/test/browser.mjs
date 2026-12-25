// Starts the browser with a local server that answers for every host, so no other
// server is contacted.
// Hosts must not be on Chromium's HTTPS preload list, the server only speaks HTTP.
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import http from 'node:http';

export const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// `answer(url, request)` returns the body, or [body, content type, extra headers, status].
// With `listen(answerRequest)`, that function starts the servers instead and returns them.
export async function start(binary, profile, answer, flags = [], listen) {
  const preferences = `${profile}/Default/Preferences`;
  if (!existsSync(preferences)) {
    mkdirSync(`${profile}/Default`, {recursive: true});
    writeFileSync(preferences, JSON.stringify({https_only_mode_enabled: false, https_first_balanced_mode_enabled: false}));
  }

  const seen = new Map();  // URL -> headers of the last request
  const respond = (request, response) => {
    const url = `${request.socket.encrypted ? 'https' : 'http'}://${request.headers.host}${request.url}`;
    seen.set(url, request.headers);
    const [body, type = 'text/html', headers = {}, status = 200] = [answer(url, request) ?? ['', 'text/javascript']].flat();
    response.writeHead(status, {'access-control-allow-origin': '*', 'cache-control': 'no-store', 'content-type': type, ...headers});
    response.end(body);
  };
  const servers = listen ? await listen(respond) : [http.createServer(respond)];
  if (!listen) await new Promise(resolve => servers[0].listen(0, '127.0.0.1', resolve));

  const browser = spawn(binary, [
    '--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=900,600',
    '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable',
    ...(listen ? [] : [`--host-resolver-rules=MAP * 127.0.0.1:${servers[0].address().port}`]),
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

  // Nothing would answer any more.
  browser.on('exit', code => {
    console.log(`FAIL the browser exited with ${code}\n${log.slice(log.search(/.*(FATAL|Check failed|Received signal)/)).slice(0, 4000)}`);
    process.exit(1);
  });
  const socket = new WebSocket(devtools);
  await new Promise(resolve => { socket.onopen = resolve; });
  const pending = new Map();
  const listeners = [];
  let id = 0;
  socket.onmessage = ({data}) => {
    const message = JSON.parse(data);
    if (message.id) pending.get(message.id)?.(message);
    else listeners.forEach(listener => listener(message));
  };
  const send = (method, params = {}, sessionId) => new Promise(resolve => {
    pending.set(++id, resolve);
    socket.send(JSON.stringify({id, method, params, sessionId}));
  });

  const open = async (url = 'about:blank') => {
    const {result: {targetId}} = await send('Target.createTarget', {url: 'about:blank'});
    const {result: {sessionId}} = await send('Target.attachToTarget', {targetId, flatten: true});
    await send('Page.enable', {}, sessionId);
    const tab = {
      sessionId,
      send: (method, params) => send(method, params, sessionId),
      go: async (target, ms = 1500) => { await tab.send('Page.navigate', {url: target}); await wait(ms); },
      run: async expression => {
        const {result} = await tab.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture: true});
        return result?.exceptionDetails ? `ERROR ${result.exceptionDetails.exception?.description}` : result?.result?.value;
      },
      close: () => send('Target.closeTarget', {targetId}),
    };
    if (url !== 'about:blank') await tab.go(url);
    return tab;
  };

  return {
    seen, open, send,
    on: listener => listeners.push(listener),
    log: () => log,
    fatal: () => log.match(/.*(FATAL|Check failed|Received signal).*/g)?.slice(0, 5),
    hasUBlock: async () => {
      const page = await open('chrome://extensions');
      const found = await page.run(`new Promise(done => chrome.management.get('blockjmkbacgjkknlgpkjjiijinjdanf',
          info => { chrome.runtime.lastError; done(!!info); }))`);
      await page.close();
      return found;
    },
    stop: async () => {
      browser.removeAllListeners('exit');
      const exited = new Promise(resolve => browser.on('exit', resolve));
      send('Browser.close');
      await Promise.race([exited, wait(5000)]);
      browser.kill('SIGKILL');
      for (const server of servers) {
        server.close();
        server.closeAllConnections?.();
      }
    },
  };
}
