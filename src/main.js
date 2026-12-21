'use strict';

const { app, BrowserWindow, Menu, ipcMain, session, webContents } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const net = require('node:net');
const https = require('node:https');
const { execFile } = require('node:child_process');
const zlib = require('node:zlib');

app.setName('LarpBrowser');

// Small built-in tracker list. Extend freely; this is not a full ad blocker.
const BLOCKLIST = new Set([
  'doubleclick.net', 'googlesyndication.com', 'google-analytics.com',
  'googletagmanager.com', 'googleadservices.com', 'adnxs.com',
  'amazon-adsystem.com', 'criteo.com', 'facebook.net', 'hotjar.com',
  'outbrain.com', 'quantserve.com', 'scorecardresearch.com', 'taboola.com',
]);

const SHORTCUTS = {
  'ctrl+t': 'new-tab', 'ctrl+w': 'close-tab', 'ctrl+l': 'focus-address',
  'ctrl+r': 'reload', 'ctrl+shift+r': 'hard-reload', 'alt+left': 'back',
  'alt+right': 'forward', 'ctrl+tab': 'next-tab', 'ctrl+shift+tab': 'prev-tab',
  'ctrl+,': 'settings', f12: 'devtools',
};
const PROXY_MODES = new Set(['system', 'direct', 'manual']);

let win = null;
let splashWin = null;
let blockerEnabled = true;
let webrtcGuard = true;

const configPath = () => path.join(app.getPath('userData'), 'config.json');
function readConfig() {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); } catch { return {}; }
}
function writeConfig(patch) {
  const next = { ...readConfig(), ...patch };
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2));
}

function isBlockedHost(host) {
  for (const domain of BLOCKLIST) {
    if (host === domain || host.endsWith(`.${domain}`)) return true;
  }
  return false;
}
function applyBlocker() {
  const ses = session.defaultSession;
  if (!blockerEnabled) { ses.webRequest.onBeforeRequest(null); return; }
  ses.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
    let host = '';
    try { host = new URL(details.url).hostname; } catch { /* let Chromium decide */ }
    callback({ cancel: Boolean(host) && isBlockedHost(host) });
  });
}
function applyWebRtcPolicy(contents) {
  try { contents.setWebRTCIPHandlingPolicy(webrtcGuard ? 'disable_non_proxied_udp' : 'default'); }
  catch { /* older Electron: Chromium defaults stay */ }
}
function applyWebRtcToAll() {
  for (const contents of webContents.getAllWebContents()) {
    const t = contents.getType();
    if (t === 'window' || t === 'webview') applyWebRtcPolicy(contents);
  }
}
function parseProxyEndpoint(rules) {
  const first = String(rules || '').split(',')[0].trim();
  try {
    const u = new URL(first);
    return { host: u.hostname || '127.0.0.1', port: Number(u.port) || (u.protocol.startsWith('socks') ? 1080 : 8080) };
  } catch { return { host: '127.0.0.1', port: 9050 }; }
}
function probeHost(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    const done = (ok) => { try { sock.destroy(); } catch { /* closed */ } resolve(ok); };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}
async function probeProxy(rules, timeoutMs) {
  const { host, port } = parseProxyEndpoint(rules);
  const ok = await probeHost(host, port, timeoutMs);
  return { ok, host, port };
}
let torChild = null;
function trySpawnTor(candidate, dataDir) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(candidate, ['SocksPort', '9050', 'DataDirectory', dataDir], { windowsHide: true }); }
    catch { resolve(null); return; }
    const onError = () => resolve(null);
    child.once('error', onError);
    child.once('spawn', () => { child.removeListener('error', onError); resolve(child); });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
  });
}
async function torStart() {
  const rules = 'socks5://127.0.0.1:9050';
  if ((await probeProxy(rules, 1000)).ok) return { ok: true, output: 'Tor is already reachable on 127.0.0.1:9050.' };
  const binName = process.platform === 'win32' ? 'tor.exe' : 'tor';
  const dataDir = path.join(app.getPath('userData'), 'tor-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const candidates = [];
  if (process.env.TOR_BINARY) candidates.push(process.env.TOR_BINARY);
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'tor', binName));
  candidates.push(path.join(__dirname, '..', 'tor', binName));
  candidates.push(path.join(path.dirname(process.execPath), 'tor', binName));
  candidates.push(binName); // PATH (apt/brew installed tor, or expert bundle on PATH)
  const tried = [];
  for (const candidate of candidates) {
    tried.push(candidate);
    if (candidate.includes(path.sep) && !fs.existsSync(candidate)) continue;
    const child = await trySpawnTor(candidate, dataDir);
    if (!child) continue;
    torChild = child;
    for (let i = 0; i < 16; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      if ((await probeProxy(rules, 800)).ok) return { ok: true, output: `Tor started via ${candidate} and is listening on 9050.` };
      if (child.exitCode !== null) break;
    }
    try { child.kill(); } catch { /* gone */ }
    if (torChild === child) torChild = null;
  }
  return { ok: false, output: `No working Tor binary found. Tried: ${tried.join(', ')}. Install Tor first (button above copies the command), then try again.` };
}
function torStop() {
  if (torChild) { try { torChild.kill(); } catch { /* gone */ } torChild = null; return { ok: true, output: 'Tor process stopped.' }; }
  return { ok: false, output: 'No Tor process was started by LarpBrowser (a system Tor service keeps running).' };
}
// ---------- one-click auto update ----------
function httpsGetJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'LarpBrowser', Accept: 'application/vnd.github+json' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume(); resolve(httpsGetJson(res.headers.location)); return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode} from ${url}`)); return; }
      let data = ''; let size = 0;
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; size += chunk.length; if (size > 10 * 1024 * 1024) req.destroy(new Error('Response too large')); });
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch (err) { reject(err); } });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('Request timed out')));
  });
}
function downloadFile(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'LarpBrowser' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume(); resolve(downloadFile(res.headers.location, dest, onProgress)); return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode} downloading update`)); return; }
      const total = Number(res.headers['content-length']) || 0;
      let received = 0; let lastSent = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', (chunk) => {
        received += chunk.length;
        const now = Date.now();
        if (now - lastSent > 250) { lastSent = now; onProgress(total ? Math.floor((received / total) * 100) : null); }
      });
      res.pipe(out);
      out.on('finish', () => { onProgress(100); resolve(dest); });
      out.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(120000, () => req.destroy(new Error('Download timed out')));
  });
}
function pickUpdateAsset(release) {
  const assets = (release && release.assets) || [];
  const byName = (re) => assets.find((a) => re.test(a.name));
  if (process.platform === 'win32') {
    if (/portable/i.test(process.execPath)) return byName(/portable\.exe$/i) || byName(/Setup.*\.exe$/i);
    return byName(/Setup.*\.exe$/i) || byName(/portable\.exe$/i) || byName(/\.exe$/i);
  }
  if (process.platform === 'linux') {
    if (process.env.APPIMAGE) return byName(/\.AppImage$/i) || byName(/\.deb$/i);
    return byName(/\.deb$/i) || byName(/\.AppImage$/i);
  }
  return byName(/\.dmg$/i) || byName(/\.zip$/i) || null;
}
function sendUpdateProgress(payload) {
  if (win && !win.isDestroyed()) win.webContents.send('update-progress', payload);
}
function httpsResolveFinalUrl(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'LarpBrowser' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        resolve(httpsResolveFinalUrl(new URL(res.headers.location, url).toString()));
        return;
      }
      res.on('data', () => {});
      res.on('end', () => resolve(url));
      res.resume();
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('Request timed out')));
  });
}
async function resolveLatestTag() {
  const finalUrl = await httpsResolveFinalUrl('https://github.com/renaldasscript/LarpBrowser/releases/latest');
  const m = finalUrl.match(/\/tag\/(v[^/]+)/);
  if (!m) throw new Error(`Could not resolve latest release tag from ${finalUrl}`);
  return m[1];
}
async function applyUpdate() {
  try {
    sendUpdateProgress({ state: 'downloading', percent: 0 });
    let releaseTag = '';
    let candidates = [];
    try {
      releaseTag = await resolveLatestTag();
      const ver = releaseTag.replace(/^v/, '');
      const names = process.platform === 'win32'
        ? (/portable/i.test(process.execPath)
          ? [`LarpBrowser-${ver}-portable.exe`, `LarpBrowser-Setup-${ver}.exe`]
          : [`LarpBrowser-Setup-${ver}.exe`, `LarpBrowser-${ver}-portable.exe`])
        : process.env.APPIMAGE
          ? [`LarpBrowser-${ver}.x86_64.AppImage`, `LarpBrowser-${ver}.amd64.deb`]
          : [`LarpBrowser-${ver}.amd64.deb`, `LarpBrowser-${ver}.x86_64.AppImage`];
      candidates = names.map((name) => ({
        name,
        browser_download_url: `https://github.com/renaldasscript/LarpBrowser/releases/download/${releaseTag}/${name}`,
      }));
    } catch {
      const release = await httpsGetJson('https://api.github.com/repos/renaldasscript/LarpBrowser/releases/latest');
      releaseTag = release.tag_name || '';
      const picked = pickUpdateAsset(release);
      if (picked) candidates = [picked];
    }
    if (!candidates.length) return { ok: false, output: 'No downloadable update asset for this platform in the latest release.' };
    const dir = path.join(app.getPath('userData'), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    let asset = null;
    let dest = null;
    let lastErr = null;
    for (const cand of candidates) {
      try {
        const candDest = path.join(dir, cand.name);
        // eslint-disable-next-line no-await-in-loop
        await downloadFile(cand.browser_download_url, candDest, (percent) => sendUpdateProgress({ state: 'downloading', percent, name: cand.name }));
        asset = cand; dest = candDest; break;
      } catch (err) { lastErr = err; }
    }
    if (!asset) return { ok: false, output: `Download failed: ${lastErr && lastErr.message ? lastErr.message : lastErr}` };
    sendUpdateProgress({ state: 'installing', name: asset.name });

    const quitSoon = () => setTimeout(() => app.quit(), 2000);
    if (process.platform === 'win32') {
      const q = (p) => `'${String(p).replace(/'/g, "''")}'`;
      let script;
      if (/portable\.exe$/i.test(asset.name)) {
        const staged = `${process.execPath}.new`;
        script = [
          'Start-Sleep -Seconds 3',
          `Copy-Item -LiteralPath ${q(dest)} -Destination ${q(staged)} -Force`,
          `Remove-Item -LiteralPath ${q(process.execPath)} -Force -ErrorAction SilentlyContinue`,
          `Move-Item -LiteralPath ${q(staged)} -Destination ${q(process.execPath)} -Force`,
          `Start-Process -FilePath ${q(process.execPath)}`,
        ].join('\r\n');
      } else {
        const installedExe = /portable/i.test(process.execPath)
          ? path.join(app.getPath('home'), 'AppData', 'Local', 'Programs', 'LarpBrowser', 'LarpBrowser.exe')
          : process.execPath;
        script = [
          'Start-Sleep -Seconds 2',
          `Start-Process -FilePath ${q(dest)} -ArgumentList '/S' -Wait`,
          `if (Test-Path -LiteralPath ${q(installedExe)}) { Start-Process -FilePath ${q(installedExe)} }`,
        ].join('\r\n');
      }
      const helper = path.join(dir, 'apply-update.ps1');
      fs.writeFileSync(helper, script);
      await new Promise((resolve) => {
        const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helper], { detached: true, stdio: 'ignore', windowsHide: true });
        child.on('error', () => resolve());
        child.on('spawn', () => { child.unref(); resolve(); });
      });
      quitSoon();
      return { ok: true, output: `Updating to ${releaseTag} (${asset.name})… LarpBrowser will close and reopen.` };
    }
    if (process.platform === 'linux' && process.env.APPIMAGE) {
      const helper = path.join(dir, 'apply-update.sh');
      const q = (p) => `'${String(p).replace(/'/g, `'\\''`)}'`;
      fs.writeFileSync(helper, ['sleep 2', `cp ${q(dest)} ${q(process.env.APPIMAGE)}`, `chmod +x ${q(process.env.APPIMAGE)}`, `nohup ${q(process.env.APPIMAGE)} >/dev/null 2>&1 &`].join('\n'));
      await new Promise((resolve) => {
        const child = spawn('bash', [helper], { detached: true, stdio: 'ignore' });
        child.on('error', () => resolve());
        child.on('spawn', () => { child.unref(); resolve(); });
      });
      quitSoon();
      return { ok: true, output: `Updating to ${releaseTag}… LarpBrowser will close and reopen.` };
    }
    if (process.platform === 'linux') {
      const r = await runCommand('pkexec', ['apt-get', 'install', '-y', dest], 240000);
      if (!r.ok) return { ok: false, output: `Install failed: ${r.output}` };
      await new Promise((resolve) => {
        const child = spawn(process.execPath, [], { detached: true, stdio: 'ignore' });
        child.on('error', () => resolve());
        child.on('spawn', () => { child.unref(); resolve(); });
      });
      quitSoon();
      return { ok: true, output: `Updated to ${releaseTag}. Relaunching…` };
    }
    return { ok: false, output: 'Automatic updating is supported on Windows and Linux. Download the update from the Releases page.' };
  } catch (err) {
    return { ok: false, output: String(err && err.message ? err.message : err) };
  }
}
// ---------- Chrome extensions (.crx / unpacked) ----------
function sanitizeExtName(name) {
  return String(name || 'extension').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'extension';
}
function parseCrx(buffer) {
  if (buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'Cr24') throw new Error('Not a .crx file');
  const version = buffer.readUInt32LE(4);
  let headerLen = 0;
  if (version === 3) headerLen = buffer.readUInt32LE(8);
  else if (version === 2) headerLen = buffer.readUInt32LE(8) + buffer.readUInt32LE(12);
  else throw new Error(`Unsupported .crx version ${version}`);
  const zipStart = 12 + headerLen;
  return buffer.subarray(zipStart);
}
function writeZipEntry(dest, entry) {
  const outPath = path.join(dest, entry.name);
  const lower = outPath.toLowerCase();
  if (lower !== dest.toLowerCase() && !lower.startsWith(`${dest.toLowerCase()}${path.sep}`)) throw new Error(`Unsafe zip entry: ${entry.name}`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, entry.data);
}
function unzipBuffer(buffer, dest) {
  return new Promise((resolve, reject) => {
    const tmpZip = path.join(app.getPath('temp'), `larp-crx-${process.pid}-${Date.now()}.zip`);
    fs.writeFileSync(tmpZip, buffer);
    const done = (err) => { try { fs.unlinkSync(tmpZip); } catch { /* gone */ } err ? reject(err) : resolve(); };
    if (process.platform === 'win32') {
      execFile('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${tmpZip.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`], (err) => done(err));
    } else {
      execFile('unzip', ['-o', '-q', tmpZip, '-d', dest], (err) => done(err));
    }
  });
}
async function unzipCrxBuffer(buffer, dest) {
  const zip = parseCrx(buffer);
  if (typeof buffer._larpNote !== 'string') {
    // JSZip not bundled: use OS tools (Expand-Archive on Windows, unzip elsewhere).
  }
  await unzipBuffer(zip, dest);
}
function storeExtensionManifest(dir) {
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error('manifest.json not found in extension');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  return manifest;
}
function extRuntimeShim(extId) {
  return `(function(){try{
  var ID=${JSON.stringify(extId)};
  window.chrome=window.chrome||{}; window.browser=window.browser||window.chrome;
  chrome.runtime=chrome.runtime||{};
  chrome.runtime.id=ID;
  chrome.runtime.getURL=function(p){return 'chrome-extension://'+ID+'/'+String(p||'').replace(/^\\//,'');};
  chrome.runtime.getManifest=function(){return window.__larpManifest||{};};
  chrome.runtime.onMessage=chrome.runtime.onMessage||{addListener:function(){},removeListener:function(){}};
  chrome.runtime.sendMessage=function(){};
  chrome.storage=chrome.storage||{};
  ['local','sync','session'].forEach(function(area){
    chrome.storage[area]=chrome.storage[area]||{
      get:function(k,cb){try{var all=JSON.parse(localStorage.getItem('larp.ext.'+ID+'.'+area)||'{}');var out={};if(k==null)out=all;else if(Array.isArray(k))k.forEach(function(x){if(x in all)out[x]=all[x];});else if(typeof k==='string'){if(k in all)out[k]=all[k];}else if(typeof k==='object'){Object.keys(k).forEach(function(x){out[x]=x in all?all[x]:k[x];});}if(typeof cb==='function')cb(out);return Promise.resolve(out);}catch(e){if(typeof cb==='function')cb({});return Promise.resolve({});}},
      set:function(obj,cb){try{var all=JSON.parse(localStorage.getItem('larp.ext.'+ID+'.'+area)||'{}');Object.assign(all,obj||{});localStorage.setItem('larp.ext.'+ID+'.'+area,JSON.stringify(all));}catch(e){}if(typeof cb==='function')cb();},
      remove:function(k,cb){try{var all=JSON.parse(localStorage.getItem('larp.ext.'+ID+'.'+area)||'{}');(Array.isArray(k)?k:[k]).forEach(function(x){delete all[x];});localStorage.setItem('larp.ext.'+ID+'.'+area,JSON.stringify(all));}catch(e){}if(typeof cb==='function')cb();},
      clear:function(cb){try{localStorage.removeItem('larp.ext.'+ID+'.'+area);}catch(e){}if(typeof cb==='function')cb();}
    };
  });
  chrome.tabs=chrome.tabs||{query:function(q,cb){if(typeof cb==='function')cb([]);return Promise.resolve([]);},create:function(){},sendMessage:function(){}};
  window.__larpManifest=window.__larpManifest||{};
}catch(e){}})();`;
}
async function extInjectForUrl(url) {
  const cfg = readConfig();
  const list = Array.isArray(cfg.extensions) ? cfg.extensions : [];
  const enabled = list.filter((e) => e && e.enabled !== false && e.dir && fs.existsSync(path.join(e.dir, 'manifest.json')));
  if (!enabled.length) return null;
  const scripts = [];
  try {
    const parsed = new URL(url);
    for (const ext of enabled) {
      const manifest = storeExtensionManifest(ext.dir);
      const shim = extRuntimeShim(ext.id);
      for (const cs of manifest.content_scripts || []) {
        const matches = cs.matches || [];
        const hit = matches.some((m) => {
          if (m === '<all_urls>') return true;
          try {
            const u = new URL(m.replace('*://', 'https://').replace('/*', '/'));
            return u.hostname.replace(/^\*\./, '') === parsed.hostname || parsed.hostname.endsWith(`.${u.hostname.replace(/^\*\./, '')}`);
          } catch { return false; }
        });
        if (!hit) continue;
        scripts.push(`window.__larpManifest=${JSON.stringify(manifest)};`);
        scripts.push(shim);
        for (const jsFile of cs.js || []) {
          const jsPath = path.join(ext.dir, jsFile);
          if (fs.existsSync(jsPath)) scripts.push(fs.readFileSync(jsPath, 'utf8'));
        }
      }
    }
  } catch { return null; }
  return scripts.join('\n;\n') || null;
}
function backgroundsDir() {
  const dir = path.join(app.getPath('userData'), 'backgrounds');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
async function saveBackgroundFile(payload) {
  const name = safeBgName(payload && payload.name ? payload.name : 'background');
  const b64 = payload && typeof payload.data === 'string' ? payload.data : '';
  if (!b64) return { ok: false, output: 'No file data received.' };
  let buffer;
  try { buffer = Buffer.from(b64, 'base64'); } catch { return { ok: false, output: 'Could not decode the file.' }; }
  if (buffer.length > 200 * 1024 * 1024) return { ok: false, output: 'File too large (max 200 MB).' };
  const stamp = Date.now().toString(36);
  const fileName = `${stamp}-${name}`;
  const filePath = path.join(backgroundsDir(), fileName);
  fs.writeFileSync(filePath, buffer);
  return { ok: true, path: filePath, url: pathToFileURL(filePath).href, name: fileName };
}
function safeBgName(name) {
  return String(name || 'background').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'background';
}
async function applyProxy(config) {
  const mode = PROXY_MODES.has(config.proxyMode) ? config.proxyMode : 'system';
  try {
    if (mode === 'manual') {
      const proxyRules = typeof config.proxyRules === 'string' ? config.proxyRules.trim() : '';
      if (!proxyRules) { await session.defaultSession.setProxy({ mode: 'system' }); return; }
      await session.defaultSession.setProxy({ mode: 'fixed_servers', proxyRules, proxyBypassRules: '<local>' });
    } else {
      await session.defaultSession.setProxy({ mode });
    }
  } catch { /* malformed proxy string: keep previous config */ }
}
let stripReferer = false;
let uniformUA = false;
function uniformUserAgent() {
  return process.platform === 'win32'
    ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0'
    : 'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0';
}
function applyOpsec() {
  const ses = session.defaultSession;
  const ua = ses.getUserAgent().replace(/\sElectron\/[\d.]+/, '').replace(/\sLarpBrowser\/[\d.]+/i, '');
  ses.setUserAgent(uniformUA ? uniformUserAgent() : ua);
  if (!stripReferer) {
    ses.webRequest.onBeforeSendHeaders(null);
    return;
  }
  ses.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, callback) => {
    const headers = { ...details.requestHeaders };
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === 'referer' || lower === 'x-forwarded-for' || lower === 'x-real-ip' || lower === 'forwarded') {
        delete headers[key];
      }
    }
    callback({ requestHeaders: headers });
  });
}
function runCommand(file, args, timeoutMs = 90000) {
  return new Promise((resolve) => {
    let out = '';
    let settled = false;
    const done = (result) => { if (!settled) { settled = true; resolve(result); } };
    let child;
    try { child = spawn(file, args, { windowsHide: true }); }
    catch (err) { done({ ok: false, output: String(err && err.message ? err.message : err) }); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* already gone */ } done({ ok: false, output: 'Timed out waiting for the system VPN command (UAC/admin prompt cancelled?).' }); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('error', (err) => { clearTimeout(timer); done({ ok: false, output: `${out}\n${err.message}`.trim() }); });
    child.on('close', (code) => { clearTimeout(timer); done({ ok: code === 0, output: out.trim() || `exit code ${code}` }); });
  });
}
function vpnDir() {
  const dir = path.join(app.getPath('userData'), 'wireguard');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
async function vpnConnect(name, configText) {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(name || '')) return { ok: false, output: 'Invalid profile name (letters, numbers, - and _ only).' };
  if (!configText || !/\[Interface\]/.test(configText)) return { ok: false, output: 'That does not look like a WireGuard config (missing [Interface]).' };
  const file = path.join(vpnDir(), `${name}.conf`);
  fs.writeFileSync(file, configText);
  writeConfig({ lastVpnProfile: name, lastVpnConfigPath: file });
  if (process.platform === 'win32') {
    const ps = `Start-Process -Verb RunAs -Wait -FilePath "wg" -ArgumentList '/installtunnelservice','${file.replace(/'/g, "''")}'`;
    const r = await runCommand('powershell', ['-NoProfile', '-Command', ps]);
    return { ok: r.ok, output: r.output || 'WireGuard service install requested. Check the UAC prompt.' };
  }
  if (process.platform === 'linux') {
    const r = await runCommand('pkexec', ['wg-quick', 'up', file]);
    return { ok: r.ok, output: r.output || 'wg-quick finished. (Install wireguard-tools / tig?)' };
  }
  const r = await runCommand('wg-quick', ['up', file]);
  return { ok: r.ok, output: r.output };
}
async function vpnDisconnect(name) {
  const cfg = readConfig();
  const target = /^[A-Za-z0-9_-]{1,32}$/.test(name || '') ? name : cfg.lastVpnProfile;
  if (!target) return { ok: false, output: 'No active WireGuard profile recorded.' };
  if (process.platform === 'win32') {
    const ps = `Start-Process -Verb RunAs -Wait -FilePath "wg" -ArgumentList '/uninstalltunnelservice','${target.replace(/'/g, "''")}'`;
    const r = await runCommand('powershell', ['-NoProfile', '-Command', ps]);
    return { ok: r.ok, output: r.output };
  }
  if (process.platform === 'linux') {
    const file = cfg.lastVpnConfigPath || path.join(vpnDir(), `${target}.conf`);
    const r = await runCommand('pkexec', ['wg-quick', 'down', file]);
    return { ok: r.ok, output: r.output };
  }
  return { ok: false, output: 'Disconnect helper only implemented for Windows/Linux.' };
}
async function vpnStatus() {
  if (process.platform === 'win32') return runCommand('wg', ['show', 'interfaces'], 15000);
  return runCommand('wg', ['show', 'interfaces'], 15000);
}
function shortcutFor(input) {
  const parts = [];
  if (input.control || input.meta) parts.push('ctrl');
  if (input.alt) parts.push('alt');
  if (input.shift) parts.push('shift');
  parts.push(String(input.key || '').toLowerCase());
  return SHORTCUTS[parts.join('+')] || null;
}
function uniquePath(dir, filename) {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext);
  let candidate = path.join(dir, filename);
  let counter = 1;
  while (fs.existsSync(candidate)) { candidate = path.join(dir, `${base} (${counter})${ext}`); counter += 1; }
  return candidate;
}
function setupSession() {
  const ses = session.defaultSession;
  const ua = ses.getUserAgent().replace(/\sElectron\/[\d.]+/, '').replace(/\sLarpBrowser\/[\d.]+/i, '');
  ses.setUserAgent(ua);
  ses.on('will-download', (event, item) => {
    const dir = app.getPath('downloads');
    fs.mkdirSync(dir, { recursive: true });
    const savePath = uniquePath(dir, item.getFilename());
    item.setSavePath(savePath);
    const name = path.basename(savePath);
    if (win && !win.isDestroyed()) win.webContents.send('download', { state: 'start', name });
    item.on('done', (e, state) => {
      if (win && !win.isDestroyed()) win.webContents.send('download', { state, name });
    });
  });
}

function showSplash(config) {
  if (config.splashEnabled === false) return null;
  const duration = Math.min(5000, Math.max(0, Number(config.splashDurationMs) || 2200));
  const defaultImg = pathToFileURL(path.join(__dirname, '..', 'assets', 'logo.gif')).href;
  const img = typeof config.splashUrl === 'string' && config.splashUrl.trim()
    ? config.splashUrl.trim()
    : defaultImg;
  const splash = new BrowserWindow({
    width: 440, height: 440, frame: false, transparent: false, resizable: false,
    alwaysOnTop: true, skipTaskbar: true, center: true, show: false,
    backgroundColor: '#0f1116',
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  const query = `img=${encodeURIComponent(img)}&ms=${duration}`;
  splash.loadFile(path.join(__dirname, 'ui', 'splash.html'), { query });
  splash.once('ready-to-show', () => splash.show());
  splashWin = splash;
  return { splash, duration };
}

function createWindow() {
  const config = readConfig();
  const splashInfo = showSplash(config);

  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 760, minHeight: 500, frame: false,
    show: false, backgroundColor: '#0f1116', title: 'LarpBrowser',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, webviewTag: true,
    },
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));

  let revealed = false;
  const reveal = () => {
    if (revealed) return;
    revealed = true;
    if (splashWin && !splashWin.isDestroyed()) splashWin.close();
    splashWin = null;
    if (win && !win.isDestroyed()) win.show();
  };
  win.once('ready-to-show', () => {
    if (splashInfo) setTimeout(reveal, splashInfo.duration);
    else reveal();
  });
  // Safety net: never trap the user behind the splash if something stalls.
  setTimeout(reveal, 6000);

  win.on('maximize', () => win.webContents.send('window-state', true));
  win.on('unmaximize', () => win.webContents.send('window-state', false));
  win.on('closed', () => { win = null; });
}

function registerIpc() {
  ipcMain.on('window-minimize', () => win?.minimize());
  ipcMain.on('window-maximize', () => {
    if (!win) return;
    if (win.isMaximized()) win.unmaximize(); else win.maximize();
  });
  ipcMain.on('window-close', () => win?.close());
  ipcMain.on('set-blocker', (e, enabled) => {
    blockerEnabled = Boolean(enabled); writeConfig({ blockTrackers: blockerEnabled }); applyBlocker();
  });
  ipcMain.on('set-webrtc', (e, enabled) => {
    webrtcGuard = Boolean(enabled); writeConfig({ webrtcGuard }); applyWebRtcToAll();
  });
  ipcMain.on('sync-config', (e, cfg) => {
    if (cfg && typeof cfg === 'object') writeConfig(cfg);
  });
  ipcMain.handle('set-proxy', async (e, settings) => {
    const next = {
      proxyMode: PROXY_MODES.has(settings?.mode) ? settings.mode : 'system',
      proxyRules: typeof settings?.rules === 'string' ? settings.rules.slice(0, 512) : '',
    };
    writeConfig(next); await applyProxy(next); return next;
  });
  ipcMain.on('set-opsec', (e, cfg) => {
    uniformUA = Boolean(cfg && cfg.uniformUA);
    stripReferer = Boolean(cfg && cfg.stripReferer);
    writeConfig({
      uniformUA, stripReferer,
      opsecClearOnQuit: Boolean(cfg && cfg.opsecClearOnQuit),
      opsecMode: Boolean(cfg && cfg.opsecMode),
    });
    applyOpsec();
  });
  ipcMain.handle('vpn-connect', async (e, profile) => vpnConnect(profile && profile.name, profile && profile.config));
  ipcMain.handle('vpn-disconnect', async (e, name) => vpnDisconnect(typeof name === 'string' ? name : ''));
  ipcMain.handle('vpn-status', async () => vpnStatus());
  ipcMain.handle('proxy-probe', async (e, rules) => probeProxy(typeof rules === 'string' ? rules : '', 1500));
  ipcMain.handle('tor-start', async () => torStart());
  ipcMain.handle('tor-stop', async () => torStop());
  ipcMain.handle('apply-update', async () => applyUpdate());
  ipcMain.handle('get-latest-tag', async () => resolveLatestTag());
  ipcMain.handle('bg-save-file', async (e, payload) => saveBackgroundFile(payload));
  ipcMain.handle('ext-list', async () => {
    const cfg = readConfig();
    const list = (Array.isArray(cfg.extensions) ? cfg.extensions : []).filter(Boolean);
    return list.map((e) => {
      let name = e.name || e.id; let version = e.version || ''; let desc = '';
      try {
        const m = storeExtensionManifest(e.dir);
        name = m.name || name; version = m.version || version; desc = m.description || '';
      } catch { /* keep stored */ }
      return { id: e.id, name, version, desc, dir: e.dir, enabled: e.enabled !== false };
    });
  });
  ipcMain.handle('ext-toggle', async (e, id) => {
    const cfg = readConfig();
    const list = (Array.isArray(cfg.extensions) ? cfg.extensions : []).map((x) => x && x.id === id ? { ...x, enabled: !(x.enabled !== false) } : x);
    writeConfig({ extensions: list });
    return { ok: true };
  });
  ipcMain.handle('ext-remove', async (e, id) => {
    const cfg = readConfig();
    const list = (Array.isArray(cfg.extensions) ? cfg.extensions : []).filter((x) => !x || x.id !== id);
    writeConfig({ extensions: list });
    return { ok: true };
  });
  ipcMain.handle('ext-install-url', async (e, url) => {
    const raw = String(url || '').trim();
    if (!raw) return { ok: false, output: 'Paste a .crx URL first.' };
    const m = raw.match(/chromewebstore\.google\.com\/detail\/(?:[^/]+\/)?([a-p]{32})/i) || raw.match(/\/detail\/([a-p]{32})/i);
    const crxUrl = m
      ? `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=49.0&acceptformat=crx3&x=id%3D${m[1]}%26installsource%3Dondemand%26uc`
      : raw;
    const id = m ? m[1] : `url-${Date.now().toString(36)}`;
    const dir = path.join(app.getPath('userData'), 'extensions', id);
    fs.mkdirSync(dir, { recursive: true });
    const crxPath = path.join(dir, `${id}.crx`);
    await downloadFile(crxUrl, crxPath, () => {});
    const buffer = fs.readFileSync(crxPath);
    await unzipCrxBuffer(buffer, dir);
    const manifest = storeExtensionManifest(dir);
    const cfg = readConfig();
    const list = (Array.isArray(cfg.extensions) ? cfg.extensions : []).filter((x) => !x || x.id !== id);
    list.push({ id, name: manifest.name || id, version: manifest.version || '', dir, enabled: true });
    writeConfig({ extensions: list });
    return { ok: true, output: `Installed ${manifest.name || id} (${manifest.version || ''}). Reload any open tab to activate its content scripts.` };
  });
  ipcMain.handle('ext-install-file', async (e, payload) => {
    const name = sanitizeExtName(payload && payload.name ? payload.name : 'extension');
    const b64 = payload && typeof payload.data === 'string' ? payload.data : '';
    if (!b64) return { ok: false, output: 'No file data received.' };
    let buffer;
    try { buffer = Buffer.from(b64, 'base64'); } catch { return { ok: false, output: 'Could not decode the file.' }; }
    let id = name.replace(/[^a-z0-9]/gi, '').toLowerCase();
    const dir = path.join(app.getPath('userData'), 'extensions', `${id || 'ext'}-${Date.now().toString(36)}`);
    fs.mkdirSync(dir, { recursive: true });
    const isCrx = buffer.length >= 4 && buffer.toString('ascii', 0, 4) === 'Cr24';
    if (isCrx) await unzipCrxBuffer(buffer, dir);
    else await unzipBuffer(buffer, dir);
    const manifest = storeExtensionManifest(dir);
    const cfg = readConfig();
    const list = (Array.isArray(cfg.extensions) ? cfg.extensions : []).filter((x) => !x || x.dir !== dir);
    const finalId = manifest.key ? id || name : (id || name);
    list.push({ id: finalId, name: manifest.name || name, version: manifest.version || '', dir, enabled: true });
    writeConfig({ extensions: list });
    return { ok: true, output: `Installed ${manifest.name || name} (${manifest.version || ''}). Reload any open tab to activate its content scripts.` };
  });
  ipcMain.handle('clear-data', async () => {
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
    return true;
  });
}

app.on('web-contents-created', (event, contents) => {
  const type = contents.getType();
  if (type !== 'window' && type !== 'webview') return;
  applyWebRtcPolicy(contents);
  contents.on('dom-ready', async () => {
    if (contents.getType() !== 'webview') return;
    const url = contents.getURL();
    if (!/^https?:/i.test(url)) return;
    const code = await extInjectForUrl(url).catch(() => null);
    if (code) { try { await contents.executeJavaScript(code); } catch { /* page CSP; ignore */ } }
  });
  contents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const action = shortcutFor(input);
    if (!action) return;
    e.preventDefault();
    if (win && !win.isDestroyed()) win.webContents.send('shortcut', action);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && win && !win.isDestroyed()) win.webContents.send('open-tab', url);
    return { action: 'deny' };
  });
  if (type === 'window') {
    contents.on('will-attach-webview', (e, webPreferences, params) => {
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      if (!/^(https?|about):/i.test(params.src)) params.src = 'about:blank';
    });
  }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  setupSession();
  const config = readConfig();
  blockerEnabled = config.blockTrackers !== false;
  webrtcGuard = config.webrtcGuard !== false;
  uniformUA = Boolean(config.uniformUA);
  stripReferer = Boolean(config.stripReferer);
  applyBlocker();
  applyOpsec();
  if (config.proxyMode === 'manual') {
    // Don't brick every page load if Tor/proxy isn't running this session.
    probeProxy(config.proxyRules, 1200).then((r) => {
      if (r.ok) void applyProxy(config);
      else void session.defaultSession.setProxy({ mode: 'direct' });
    }).catch(() => void session.defaultSession.setProxy({ mode: 'direct' }));
  } else {
    void applyProxy(config);
  }
  registerIpc();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
let opsecCleared = false;
app.on('before-quit', () => { torStop(); });
app.on('before-quit', (event) => {
  const cfg = readConfig();
  if (cfg.opsecClearOnQuit && !opsecCleared) {
    event.preventDefault();
    opsecCleared = true;
    const ses = session.defaultSession;
    Promise.allSettled([ses.clearStorageData(), ses.clearCache()])
      .finally(() => app.quit());
  }
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
