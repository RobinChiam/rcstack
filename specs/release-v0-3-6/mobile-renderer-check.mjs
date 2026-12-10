import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

// Task-local CDP evidence driver; not an rcstack runtime dependency or tool.
const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const output = path.resolve(plan.output);
fs.mkdirSync(output, { recursive: true });
const executable = process.env.RCSTACK_RENDER_BROWSER ?? plan.browser;
if (typeof executable !== 'string' || executable === '') throw new Error('Set RCSTACK_RENDER_BROWSER to the headless Chrome executable');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-v036-chrome-'));
const browser = spawn(executable, ['--headless', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, '--disable-background-networking', '--no-first-run', 'about:blank'], {
  env: { ...process.env, LD_LIBRARY_PATH: process.env.RCSTACK_RENDER_LIBRARY_PATH ?? plan.libraryPath ?? '', XDG_CACHE_HOME: path.join(profile, 'cache'), XDG_CONFIG_HOME: path.join(profile, 'config') },
  stdio: ['ignore', 'ignore', 'pipe'],
});
const browserClosed = new Promise(resolve => browser.once('close', resolve));
let stderr = '';
let ws;
let nextId = 0;
const pending = new Map();
const events = [];
const results = [];
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++nextId;
  const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
  pending.set(id, { method, resolve: x => { clearTimeout(timeout); resolve(x); }, reject: e => { clearTimeout(timeout); reject(e); } });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
try {
  const endpoint = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Chrome startup timeout: ${stderr}`)), 15000);
    browser.once('error', reject);
    browser.once('exit', code => { clearTimeout(timeout); reject(new Error(`Chrome exited ${code}: ${stderr}`)); });
    browser.stderr.on('data', data => {
      stderr += data;
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timeout); resolve(match[1]); }
    });
  });
  ws = new WebSocket(endpoint);
  ws.addEventListener('close', () => {
    for (const [id, waiter] of pending) {
      pending.delete(id);
      // Chrome may close its transport before replying to Browser.close. Teardown below
      // still waits for the actual process exit before removing its temporary profile.
      if (waiter.method === 'Browser.close') waiter.resolve({});
      else waiter.reject(new Error(`CDP connection closed during ${waiter.method}`));
    }
  });
  ws.addEventListener('message', message => {
    const entry = JSON.parse(message.data);
    if (entry.id) {
      const waiter = pending.get(entry.id);
      if (waiter) { pending.delete(entry.id); entry.error ? waiter.reject(new Error(JSON.stringify(entry.error))) : waiter.resolve(entry.result); }
    } else events.push(entry);
  });
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  const version = await send('Browser.getVersion');
  for (const scenario of plan.cases) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    const evaluate = async expression => {
      const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    await call('Page.enable');
    await call('Runtime.enable');
    await call('Network.enable');
    let currentViewport = { width: scenario.width, height: scenario.height ?? 900 };
    const resize = async (width, height) => {
      currentViewport = { width, height };
      await call('Emulation.setDeviceMetricsOverride', {
        width, height, deviceScaleFactor: 1, mobile: Boolean(scenario.mobile),
        screenOrientation: { type: width > height ? 'landscapePrimary' : 'portraitPrimary', angle: width > height ? 90 : 0 },
      });
    };
    await resize(currentViewport.width, currentViewport.height);
    if (scenario.mobile) await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    if (scenario.reducedMotion) await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const url = scenario.file ? pathToFileURL(path.resolve(scenario.file)).href : 'about:blank';
    const navigation = await call('Page.navigate', { url });
    if (navigation.errorText) throw new Error(navigation.errorText);
    await evaluate("new Promise(resolve => { const ready = () => requestAnimationFrame(() => requestAnimationFrame(resolve)); if (document.readyState === 'complete') ready(); else addEventListener('load', ready, {once:true}); })");
    await evaluate("window.__rcstackInputEvidence=[]; for (const type of ['pointerdown','touchstart','click','input']) document.addEventListener(type,e=>window.__rcstackInputEvidence.push({type, id:e.target.id, trusted:e.isTrusted, pointerType:e.pointerType??null}), {capture:true,passive:true})");
    if (scenario.setup) await evaluate(scenario.setup);
    const checkpoints = [];
    for (const step of scenario.steps ?? []) {
      if (step.kind === 'resize') {
        await resize(step.width, step.height);
      } else if (step.kind === 'touch' || step.kind === 'click') {
        const selector = JSON.stringify(step.selector);
        await evaluate(`document.querySelector(${selector}).scrollIntoView({block:'center',inline:'center'})`);
        await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        const point = await evaluate(`(() => {const el=document.querySelector(${selector});const r=el.getBoundingClientRect();return {id:el.id,x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height,enabled:!el.disabled}})()`);
        assert.ok(point.enabled && point.x >= 0 && point.y >= 0 && point.x < currentViewport.width && point.y < currentViewport.height, 'control must be reachable in the viewport');
        await evaluate(`(() => {window.__rcstackPointerCommit=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('pointer click did not complete')),1000);document.querySelector(${selector}).addEventListener('click',()=>{clearTimeout(timer);resolve(true)},{once:true});});return true;})()`);
        if (step.kind === 'touch') {
          await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y, id: 0, radiusX: 5, radiusY: 5 }] });
          await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
          await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
          await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
        }
        await evaluate('window.__rcstackPointerCommit');
        if (step.text !== undefined) {
          assert.equal(await evaluate('document.activeElement.id'), point.id, 'touch must focus the intended input');
          await evaluate('document.activeElement.select()');
          await call('Input.insertText', { text: String(step.text) });
          assert.equal(await evaluate('document.activeElement.value'), String(step.text), `input edit ${point.id}`);
        }
      } else if (step.kind === 'touch-scroll') {
        const x = currentViewport.width - 8;
        const y = currentViewport.height * 0.7;
        await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
        for (let i = 1; i <= 10; i++) {
          await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - i * 30, id: 0 }] });
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else if (step.kind !== 'check') {
        throw new Error(`Unknown browser step: ${step.kind}`);
      }
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      if (step.expression) {
        const observed = await evaluate(step.expression);
        if (Object.hasOwn(step, 'expect')) assert.deepEqual(observed, step.expect, `${scenario.name}: step ${step.kind}`);
        checkpoints.push({ step: step.kind, observed });
      }
    }
    for (const key of scenario.keys ?? []) {
      const common = { key: key.key, code: key.code ?? key.key, windowsVirtualKeyCode: key.keyCode, nativeVirtualKeyCode: key.keyCode };
      await call('Input.dispatchKeyEvent', { ...common, type: 'keyDown', ...(key.key === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) });
      await call('Input.dispatchKeyEvent', { ...common, type: 'keyUp' });
    }
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const value = await evaluate(scenario.expression ?? '({ title:document.title, width:innerWidth, height:innerHeight })');
    if (scenario.expect) for (const [key, expected] of Object.entries(scenario.expect)) assert.deepEqual(value[key], expected, `${scenario.name}: ${key}`);
    const dimensions = await evaluate('({width:innerWidth,height:Math.max(innerHeight,document.documentElement.scrollHeight)})');
    const shot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: dimensions.width, height: dimensions.height, scale: 1 } });
    const capture = path.join(output, `${scenario.name}.png`);
    fs.writeFileSync(capture, Buffer.from(shot.data, 'base64'));
    const diagnostics = events.filter(x => x.sessionId === sessionId && ['Runtime.exceptionThrown', 'Network.loadingFailed'].includes(x.method));
    assert.equal(diagnostics.length, 0, `${scenario.name}: page/network errors`);
    const networkRequests = events.filter(x => x.sessionId === sessionId && x.method === 'Network.requestWillBeSent').map(x => x.params.request.url);
    assert.ok(networkRequests.every(x => x.startsWith('file:') || x.startsWith('data:') || x === 'about:blank'), `${scenario.name}: unexpected external network resource`);
    const inputEvidence = await evaluate('window.__rcstackInputEvidence');
    const item = { name: scenario.name, candidate: scenario.file ? { file: scenario.file, sha256: createHash('sha256').update(fs.readFileSync(scenario.file)).digest('hex') } : null, width: scenario.width, mobileEmulation: Boolean(scenario.mobile), finalViewport: currentViewport, checkpoints, inputEvidence, value, capture, capture_sha256: createHash('sha256').update(fs.readFileSync(capture)).digest('hex'), diagnostics, networkRequests };
    results.push(item);
    console.log(JSON.stringify(item));
    await send('Target.closeTarget', { targetId });
  }
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ version, sandboxDisabledByFlag: false, results }, null, 2) + '\n');
  await send('Browser.close');
} finally {
  if (ws) ws.close();
  browser.kill('SIGTERM');
  const forceExit = setTimeout(() => browser.kill('SIGKILL'), 5000);
  forceExit.unref();
  await browserClosed;
  clearTimeout(forceExit);
  fs.rmSync(profile, { recursive: true, force: true });
  fs.writeFileSync(path.join(output, 'browser-stderr.log'), stderr);
  console.log(JSON.stringify({ temporaryBrowserProfileRemoved: !fs.existsSync(profile) }));
}
