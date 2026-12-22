'use strict';

const { app, BrowserWindow, Menu, ipcMain, session, webContents, protocol, shell, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const net = require('node:net');
const https = require('node:https');
const { execFile } = require('node:child_process');
const zlib = require('node:zlib');
const { urlMatchesPattern } = require('./matchpat');

// chrome-extension:// URLs are rewritten to larp-ext:// so extension resources
// (getURL, web_accessible_resources, importScripts) actually resolve to files.
protocol.registerSchemesAsPrivileged([
  { scheme: 'larp-ext', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

app.setName('LarpBrowser');
// Dev probe: a throwaway profile lets a test run coexist with the person's
// real browser (the single-instance lock is per profile). Never set in a
// normal launch.
if (process.env.LARP_USER_DATA) {
  try { app.setPath('userData', String(process.env.LARP_USER_DATA)); } catch { /* keep default */ }
}

// Lean process model — verified empirically: --single-process crashes Electron
// with webviews, but merging the GPU into the main process holds at 3
// processes (main+gpu, renderer, network) instead of 4. Kept OFF on Linux:
// a GPU driver wedge in-process takes the whole app down — on Linux that
// shows as a window that opens and instantly closes — and the separate GPU
// process is the isolation there.
//
// Boot self-recovery: a marker is written before startup and removed the
// moment the window is up. A launch that FINDS a fresh marker knows the
// previous run died before the window ever existed — sandbox or GPU init
// killed it — so this run starts with --no-sandbox and without
// in-process-gpu (the two known causes) and stays in that mode until one
// boot completes. Covers root shells, WSL, containers and odd drivers
// without penalizing a healthy desktop.
const bootMarker = path.join(app.getPath('temp'), 'larpbrowser-boot.marker');
let bootRecovery = false;
try {
  if (fs.existsSync(bootMarker)) {
    const age = Date.now() - fs.statSync(bootMarker).mtimeMs;
    if (age > 0 && age < 300000) bootRecovery = true;
    fs.unlinkSync(bootMarker);
  }
} catch { /* marker is best-effort */ }

// One instance only: a second launch focuses the running window instead of
// spawning a whole second process tree.
const isPrimaryInstance = app.requestSingleInstanceLock();
if (!isPrimaryInstance) {
  app.quit();
} else {
  try { fs.writeFileSync(bootMarker, String(Date.now())); } catch { /* best-effort */ }
  if (bootRecovery) {
    app.commandLine.appendSwitch('no-sandbox');
    console.error('[larp] previous launch died before the window opened — retrying with sandbox disabled and the GPU in its own process');
  } else if (process.platform !== 'linux') {
    app.commandLine.appendSwitch('in-process-gpu');
  }
  app.commandLine.appendSwitch('disable-features', 'Translate,MediaRouter,CalculateNativeWinOcclusion,OptimizationHints,InterestFeedContentSuggestions,BackgroundNetworking');
  // Diagnostics: any helper or renderer death is named on stderr so a
  // terminal run shows WHY the app went down instead of a silent exit.
  app.on('render-process-gone', (_e, _w, d) => console.error('[larp] renderer gone:', d && d.reason, d && d.exitCode));
  app.on('child-process-gone', (_e, d) => console.error('[larp] helper gone:', d && d.type, d && d.reason, d && d.exitCode));
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
}

const EXT_PRELOAD = path.join(__dirname, 'extpreload.js');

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
  'ctrl+j': 'downloads', 'ctrl+p': 'print', 'ctrl+shift+n': 'new-private-tab',
  'ctrl+=': 'zoom-in', 'ctrl++': 'zoom-in', 'ctrl+-': 'zoom-out', 'ctrl+0': 'zoom-reset',
};
const PROXY_MODES = new Set(['system', 'direct', 'manual']);

let win = null;
let splashWin = null;
let splashShownAt = 0;
let blockerEnabled = true;
let webrtcGuard = true;
// True while a WireGuard tunnel service is running. An extension's proxy (the
// Proton VPN extension sets one from its own session state) must never
// override a real system tunnel that already changes the IP.
let wireguardActive = false;
// Last proxy value an extension asked for (chrome.proxy.settings.get).
let extProxyValue = null;

// ---------- downloads ----------
// Chrome keeps a downloads list across restarts; so do we (downloads.json in
// the profile). Active entries update live, finished ones stay until removed.
let downloads = [];
let downloadSeq = 0;
function downloadsFile() { return path.join(app.getPath('userData'), 'downloads.json'); }
function loadDownloads() {
  try {
    const raw = JSON.parse(fs.readFileSync(downloadsFile(), 'utf8'));
    if (Array.isArray(raw)) downloads = raw.filter((d) => d && d.id && d.path);
  } catch { downloads = []; }
}
function persistDownloads() {
  try { fs.writeFileSync(downloadsFile(), JSON.stringify(downloads.slice(0, 200), null, 2)); } catch { /* best effort */ }
}
function broadcastDownload(kind, rec) {
  if (win && !win.isDestroyed()) win.webContents.send('download-event', { kind, item: rec });
}

// ---------- saved passwords ----------
// Encrypted at rest with the OS keychain (safeStorage → DPAPI on Windows,
// libsecret/kwallet on Linux). Private tabs never touch this store.
function passwordsFile() { return path.join(app.getPath('userData'), 'passwords.json'); }
let savedPasswords = [];
function loadPasswords() {
  try {
    const raw = JSON.parse(fs.readFileSync(passwordsFile(), 'utf8'));
    if (Array.isArray(raw)) savedPasswords = raw.filter((p) => p && p.id && p.origin && p.enc);
  } catch { savedPasswords = []; }
}
function persistPasswords() {
  try { fs.writeFileSync(passwordsFile(), JSON.stringify(savedPasswords, null, 2)); } catch { /* best effort */ }
}
function pwOrigin(url) {
  try { const u = new URL(String(url)); return /^https?:$/.test(u.protocol) ? `${u.protocol}//${u.host}` : ''; } catch { return ''; }
}
function encryptPw(plain) {
  try {
    if (safeStorage.isEncryptionAvailable()) return safeStorage.encryptString(plain).toString('base64');
  } catch { /* fall through */ }
  return '';
}
function decryptPw(b64) {
  try { return safeStorage.decryptString(Buffer.from(String(b64), 'base64')); } catch { return ''; }
}
function passwordForOrigin(origin) {
  const hit = savedPasswords.find((p) => p.origin === origin);
  if (!hit) return null;
  return { username: hit.username || '', password: decryptPw(hit.enc) };
}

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
function downloadFile(url, dest, onProgress, headers) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'LarpBrowser', ...(headers || {}) } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume(); resolve(downloadFile(res.headers.location, dest, onProgress, headers)); return;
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
  return `(function () {
  try {
  var ID = ${JSON.stringify(extId)};
  var B = window.__larpExt || null;
  window.chrome = window.chrome || {};
  window.browser = window.browser || window.chrome;
  var C = window.chrome;
  function resolve(cb, pr) {
    if (typeof cb === 'function') pr.then(function (v) { try { cb(v); } catch (e) {} }, function (e) { try { C.runtime.lastError = { message: String((e && e.message) || e) }; cb(undefined); C.runtime.lastError = null; } catch (x) {} });
    return pr;
  }
  // ---- chrome.runtime ----
  C.runtime = C.runtime || {};
  C.runtime.id = ID;
  C.runtime.lastError = null;
  C.runtime.getURL = function (p) { return 'larp-ext://' + ID + '/' + String(p || '').replace(/^\\//, ''); };
  C.runtime.getManifest = function () { return window.__larpManifest || {}; };
  C.runtime.getPlatformInfo = function (cb) {
    var r = { os: /win/i.test(navigator.platform) ? 'win' : /mac/i.test(navigator.platform) ? 'mac' : 'linux', arch: /64|wow/i.test(navigator.userAgent) ? 'x64' : 'x86' };
    if (typeof cb === 'function') cb(r);
    return Promise.resolve(r);
  };
  C.runtime.reload = function () {};
  var msgL = [], instL = [], connL = [], clickL = [], updL = [], rmL = [], actL = [];
  C.runtime.onMessage = { addListener: function (f) { if (typeof f === 'function') msgL.push(f); }, removeListener: function (f) { var i = msgL.indexOf(f); if (i >= 0) msgL.splice(i, 1); } };
  C.runtime.onInstalled = { addListener: function (f) { if (typeof f === 'function') instL.push(f); }, removeListener: function () {} };
  C.runtime.onConnect = { addListener: function (f) { if (typeof f === 'function') connL.push(f); }, removeListener: function () {} };
  ['onStartup', 'onSuspend', 'onSuspendComplete', 'onUpdateAvailable', 'onBrowserUpdateAvailable', 'onPerformanceWarning', 'onRestartRequired'].forEach(function (ev) {
    if (!C.runtime[ev]) C.runtime[ev] = { addListener: function () {}, removeListener: function () {} };
  });
  // External messaging: web pages (and extensions that whitelisted this one)
  // reach the background through these. They must be real events with real
  // dispatch, not inert stubs, or every externally-connectable flow times out.
  var extMsgL = [], extConnL = [];
  C.runtime.onMessageExternal = { addListener: function (f) { if (typeof f === 'function') extMsgL.push(f); }, removeListener: function (f) { var i = extMsgL.indexOf(f); if (i >= 0) extMsgL.splice(i, 1); } };
  C.runtime.onConnectExternal = { addListener: function (f) { if (typeof f === 'function') extConnL.push(f); }, removeListener: function (f) { var i = extConnL.indexOf(f); if (i >= 0) extConnL.splice(i, 1); } };
  window.__larpExtDispatchExternal = function (msg, sender) {
    return new Promise(function (resolve) {
      var settled = false;
      var finish = function (v) { if (!settled) { settled = true; resolve({ __larpExtResponded: true, value: v }); } };
      if (!extMsgL.length) { resolve(null); return; }
      extMsgL.slice().forEach(function (f) {
        try {
          var ret = f(msg, sender || {}, function (r) { finish(r); });
          if (ret && typeof ret.then === 'function') ret.then(function (v) { finish(v); }, function () { finish(undefined); });
        } catch (e) {}
      });
      setTimeout(function () { if (!settled) { settled = true; resolve(null); } }, 5000);
    });
  };
  window.__larpExtOnInstalled = function (d) { instL.slice().forEach(function (f) { try { f(d); } catch (e) {} }); };
  window.__larpExtDispatch = function (extId, msg, sender) {
    sender = sender || {};
    var out;
    var waits = msgL.map(function (f) {
      return new Promise(function (res) {
        var settled = false;
        var finish = function (v) { if (!settled) { settled = true; out = v; res(); } };
        try {
          var ret = f(msg, sender, function (r) { finish(r); });
          if (ret && typeof ret.then === 'function') { ret.then(function (v) { finish(v); }, function () { finish(undefined); }); }
          else if (f.length < 3) finish(ret);
          else setTimeout(function () { finish(undefined); }, 5000);
        } catch (e) { res(); }
      });
    });
    return Promise.all(waits).then(function () { return out; });
  };
  C.runtime.sendMessage = function () {
    var args = Array.prototype.slice.call(arguments);
    var cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
    var targetId = ID;
    var msg;
    // Chrome has two forms: sendMessage(msg) to your own extension, and
    // sendMessage(extensionId, msg) to a specific one. Proton's popup uses
    // the two-arg form with its own id; dropping the payload broke login.
    if (args.length >= 2 && typeof args[0] === 'string') { targetId = args[0]; msg = args[1]; }
    else msg = args[0];
    if (!B) { var er = Promise.reject(new Error('Could not establish connection: extension bridge missing.')); if (typeof cb === 'function') { er.catch(function () {}); cb(undefined); } return er; }
    return resolve(cb, B.sendMessage(targetId, msg));
  };
  // ---- runtime ports ----
  var portMap = {};
  function makePort(pid, name, opts) {
    opts = opts || {};
    var rec = portMap[pid] || (portMap[pid] = { name: name || '', msgs: [], disc: [] });
    return {
      name: rec.name,
      sender: opts.sender,
      onMessage: { addListener: function (f) { if (typeof f === 'function') rec.msgs.push(f); }, removeListener: function () {} },
      onDisconnect: { addListener: function (f) { if (typeof f === 'function') rec.disc.push(f); }, removeListener: function () {} },
      postMessage: function (m) { if (opts.post) { try { opts.post(m); } catch (e) {} return; } if (B) B.portPost(pid, m).catch(function () {}); },
      disconnect: function () {
        if (opts.close) { try { opts.close(); } catch (e) {} } else if (B) B.portClose(pid).catch(function () {});
        delete portMap[pid];
      }
    };
  }
  var extPortPost = function (pid, m) { if (B && B.externalPortPost) B.externalPortPost(pid, m).catch(function () {}); };
  var extPortClose = function (pid) { if (B && B.externalPortDisconnect) B.externalPortDisconnect(pid).catch(function () {}); };
  if (B && B.onExternalPortMsg) B.onExternalPortMsg(function (p) { window.__larpPortMsg(p.portId, p.msg); });
  if (B && B.onExternalPortDisconnect) B.onExternalPortDisconnect(function (p) { window.__larpPortClose(p.portId); });
  window.__larpExtDispatchExternalPort = function (pid, name, sender) {
    var port = makePort(pid, name, { sender: sender, post: function (m) { extPortPost(pid, m); }, close: function () { extPortClose(pid); } });
    extConnL.slice().forEach(function (f) { try { f(port); } catch (e) {} });
    return true;
  };
  window.__larpExtDispatchPort = function (pid, name, sender) {
    var port = makePort(pid, name, { sender: sender, post: function (m) { extPortPost(pid, m); }, close: function () { extPortClose(pid); } });
    connL.slice().forEach(function (f) { try { f(port); } catch (e) {} });
    return true;
  };
  window.__larpPortMsg = function (pid, msg) { var r = portMap[pid]; if (r) r.msgs.slice().forEach(function (f) { try { f(msg); } catch (e) {} }); };
  window.__larpPortClose = function (pid) { var r = portMap[pid]; if (r) { r.disc.slice().forEach(function (f) { try { f(); } catch (e) {} }); delete portMap[pid]; } };
  window.__larpExtOnConnect = function (extId, pid, name) {
    var port = makePort(pid, name);
    connL.slice().forEach(function (f) { try { f(port); } catch (e) {} });
    return true;
  };
  C.runtime.connect = function (opts) {
    opts = opts || {};
    var pid = ID + '-p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
    var port = makePort(pid, opts.name || '');
    if (B) B.portOpen(ID, pid, port.name).catch(function () {});
    return port;
  };
  // ---- chrome.storage (shared, on disk) ----
  C.storage = C.storage || {};
  ['local', 'sync', 'session'].forEach(function (area) {
    C.storage[area] = {
      get: function (k, cb) {
        var pr = (B ? B.storageGet(ID, area) : Promise.resolve({})).then(function (all) {
          all = all || {};
          if (k == null) return all;
          var out = {};
          if (Array.isArray(k)) k.forEach(function (x) { if (x in all) out[x] = all[x]; });
          else if (typeof k === 'string') { if (k in all) out[k] = all[k]; }
          else if (typeof k === 'object') Object.keys(k).forEach(function (x) { out[x] = x in all ? all[x] : k[x]; });
          return out;
        }).catch(function () { return {}; });
        return resolve(cb, pr);
      },
      set: function (obj, cb) { return resolve(cb, B ? B.storageSet(ID, area, obj || {}) : Promise.resolve()); },
      remove: function (k, cb) { return resolve(cb, B ? B.storageRemove(ID, area, k) : Promise.resolve()); },
      clear: function (cb) { return resolve(cb, B ? B.storageClear(ID, area) : Promise.resolve()); },
      getBytesInUse: function (k, cb) { return resolve(cb, Promise.resolve(0)); }
    };
  });
  C.storage.onChanged = { addListener: function () {}, removeListener: function () {} };
  // ---- chrome.tabs (real tabs) ----
  C.tabs = {
    query: function (q, cb) {
      var pr = (B ? B.tabsQuery() : Promise.resolve([])).then(function (list) {
        list = list || [];
        if (!q) return list;
        return list.filter(function (t) {
          if (q.active === true && !t.active) return false;
          if (q.active === false && t.active) return false;
          if (q.currentWindow === true && t.windowId !== 1) return false;
          if (q.url != null && B) {
            var pats = Array.isArray(q.url) ? q.url : [q.url];
            if (!pats.some(function (p) { return B.matchUrl(p, t.url || ''); })) return false;
          }
          return true;
        });
      }).catch(function () { return []; });
      return resolve(cb, pr);
    },
    create: function (opts, cb) { return resolve(cb, B ? B.tabsCreate((opts && opts.url) || '') : Promise.resolve({})); },
    get: function (tabId, cb) {
      var pr = (B ? B.tabsQuery() : Promise.resolve([])).then(function (l) { return (l || []).filter(function (t) { return t.id === tabId; })[0]; }).catch(function () {});
      return resolve(cb, pr);
    },
    sendMessage: function (tabId, msg, cb) { return resolve(cb, B ? B.tabsSend(tabId, ID, msg) : Promise.resolve()); },
    remove: function (tabId, cb) { return resolve(cb, B ? B.tabsRemove(tabId) : Promise.resolve()); },
    update: function (tabId, props, cb) { return resolve(cb, B ? B.tabsUpdate(tabId, (props && props.url) || '') : Promise.resolve()); },
    onUpdated: { addListener: function (f) { if (typeof f === 'function') updL.push(f); }, removeListener: function () {} },
    onRemoved: { addListener: function (f) { if (typeof f === 'function') rmL.push(f); }, removeListener: function () {} },
    onActivated: { addListener: function (f) { if (typeof f === 'function') actL.push(f); }, removeListener: function () {} }
  };
  ['onCreated', 'onMoved', 'onSelectionChanged', 'onHighlighted', 'onReplaced', 'onZoomChange', 'onAttached', 'onDetached'].forEach(function (ev) {
    if (!C.tabs[ev]) C.tabs[ev] = { addListener: function () {}, removeListener: function () {} };
  });
  if (B && B.onTabsEvent) {
    B.onTabsEvent(function (p) {
      if (!p) return;
      try {
        if (p.type === 'updated') updL.slice().forEach(function (f) { f(p.tabId, p.changeInfo || {}, p.tab || {}); });
        else if (p.type === 'removed') rmL.slice().forEach(function (f) { f(p.tabId, p.removeInfo || {}); });
        else if (p.type === 'activated') actL.slice().forEach(function (f) { f(p.activeInfo || {}); });
      } catch (e) {}
    });
  }
  // ---- chrome.action / browserAction ----
  var act = {
    setBadgeText: function (o, cb) { return resolve(cb, B ? B.badgeSet(ID, String((o && o.text) || '')) : Promise.resolve()); },
    getBadgeText: function (o, cb) { return resolve(cb, B ? B.badgeGet(ID) : Promise.resolve('')); },
    setTitle: function (o, cb) { return resolve(cb, B ? B.badgeSetTitle(ID, String((o && o.title) || '')) : Promise.resolve()); },
    getTitle: function (o, cb) { return resolve(cb, B ? B.badgeGetTitle(ID) : Promise.resolve('')); },
    setIcon: function (o, cb) { return resolve(cb, Promise.resolve()); },
    setPopup: function (o, cb) { return resolve(cb, Promise.resolve()); },
    getPopup: function (o, cb) {
      var m = window.__larpManifest || {};
      var pop = (m.action && m.action.default_popup) || (m.browser_action && m.browser_action.popup) || '';
      return resolve(cb, Promise.resolve(pop));
    },
    openPopup: function (cb) { if (B) B.openPopup(ID).catch(function () {}); if (typeof cb === 'function') cb(); return Promise.resolve(); },
    onClicked: { addListener: function (f) { if (typeof f === 'function') clickL.push(f); }, removeListener: function () {} }
  };
  C.action = act; C.browserAction = act; C.pageAction = act;
  window.__larpActionClicked = function (tab) { clickL.slice().forEach(function (f) { try { f(tab || {}); } catch (e) {} }); };
  // ---- chrome.notifications (shows as a LarpBrowser toast) ----
  C.notifications = {
    create: function (nid, opts, cb) {
      opts = opts || {};
      var pr = B ? B.notify(ID, { id: String(nid || ''), title: String(opts.title || ''), message: String(opts.message || opts.contextMessage || '') }) : Promise.resolve();
      if (typeof cb === 'function') pr.then(function () { cb(String(nid || '')); }, function () { cb(String(nid || '')); });
      return pr;
    },
    clear: function (nid, cb) { return resolve(cb, Promise.resolve(true)); },
    onClicked: { addListener: function () {}, removeListener: function () {} }
  };
  // ---- chrome.i18n ----
  C.i18n = {
    getMessage: function (key, subs) {
      try {
        var pack = (window.__larpI18n || {})[ID] || {};
        var entry = pack[key];
        if (!entry) return '';
        var m = String(entry.message || '');
        var arr = Array.isArray(subs) ? subs : (subs === undefined || subs === null ? [] : [subs]);
        m = m.replace(/\\$\\d/g, function (all) { var n = parseInt(all.slice(1), 10); return arr[n - 1] !== undefined ? String(arr[n - 1]) : all; });
        return m;
      } catch (e) { return ''; }
    },
    getUILanguage: function () { return (navigator.language || 'en').toLowerCase(); },
    getAcceptLanguages: function (cb) { var l = [navigator.language || 'en']; if (typeof cb === 'function') cb(l); return Promise.resolve(l); }
  };
  C.extension = { getURL: C.runtime.getURL, inIncognitoContext: false, getBackgroundPage: function (cb) { if (typeof cb === 'function') cb(null); } };
  // chrome.scripting: real injection into the tab's page world (files read
  // from the extension directory, func serialized with its args).
  C.scripting = {
    executeScript: function (details, cb) {
      details = details || {};
      var target = details.target || {};
      var code = '';
      if (typeof details.func === 'function') {
        try { code = '(' + String(details.func) + ').apply(null, ' + JSON.stringify(details.args || []) + ')'; } catch (e) { code = ''; }
      }
      var pr = (B && B.scriptingExecute)
        ? B.scriptingExecute({ tabId: target.tabId, allFrames: !!target.allFrames, files: details.files || null, code: code, extId: ID })
        : Promise.resolve({ ok: false });
      return resolve(cb, pr);
    },
    insertCSS: function (details, cb) { return resolve(cb, Promise.resolve({ ok: false })); },
  };
  // ---- chrome.proxy (real: changes the browser's proxy settings) ----
  var proxyChangeL = [];
  C.proxy = {
    settings: {
      get: function (details, cb) { return resolve(cb, B && B.proxyGet ? B.proxyGet() : Promise.resolve({ value: { mode: 'system' }, levelOfControl: 'controllable_by_this_extension' })); },
      set: function (details, cb) { return resolve(cb, B && B.proxySet ? B.proxySet((details && details.value) || {}) : Promise.resolve()); },
      clear: function (details, cb) { return resolve(cb, B && B.proxyClear ? B.proxyClear() : Promise.resolve()); },
      onChange: { addListener: function (f) { if (typeof f === 'function') proxyChangeL.push(f); }, removeListener: function (f) { var i = proxyChangeL.indexOf(f); if (i >= 0) proxyChangeL.splice(i, 1); } },
    },
    onProxyError: { addListener: function () {}, removeListener: function () {} },
  };
  if (B && B.onProxyChanged) B.onProxyChanged(function (p) { proxyChangeL.slice().forEach(function (f) { try { f(p); } catch (e) {} }); });
  // ---- chrome.webRequest.onAuthRequired (proxy credentials) ----
  // Chrome extensions authenticate to their VPN proxy by answering the
  // 407 challenge here. Main forwards Electron's auth challenge into this
  // dispatcher; blocking listeners return credentials, asyncBlocking ones
  // call the callback.
  var authReqL = [];
  C.webRequest = C.webRequest || {};
  C.webRequest.onAuthRequired = {
    addListener: function (f, filter, extra) { if (typeof f === 'function') authReqL.push({ fn: f, extra: Array.isArray(extra) ? extra : [] }); },
    removeListener: function (f) { var i = authReqL.findIndex(function (l) { return l.fn === f; }); if (i >= 0) authReqL.splice(i, 1); },
  };
  window.__larpExtDispatchAuth = function (details) {
    return new Promise(function (resolve) {
      if (!authReqL.length) { resolve({ __larpNoAuthListener: true }); return; }
      var settled = false;
      var finish = function (v) { if (!settled) { settled = true; resolve(v || {}); } };
      authReqL.slice().forEach(function (l) {
        try {
          if (l.extra.indexOf('asyncBlocking') >= 0) l.fn(details, finish);
          else {
            var r = l.fn(details);
            if (r && typeof r.then === 'function') r.then(finish, function () { finish({}); });
            else finish(r);
          }
        } catch (e) {}
      });
      setTimeout(function () { finish({}); }, 15000);
    });
  };
  // Namespaces this runtime doesn't implement become callable auto-objects
  // with inert events: a background that merely REGISTERS a listener
  // (permissions.onAdded, proxy.settings.onChange, privacy.*, DNR.*) boots
  // instead of dying on ".addListener of undefined". Real namespaces above
  // are never touched.
  function larpMkEvent() {
    return {
      addListener: function () {}, removeListener: function () {}, hasListener: function () { return false; },
      addRules: function () {}, removeRules: function () {},
      getRules: function (cb) { if (typeof cb === 'function') cb([]); },
      hasRules: function (cb) { if (typeof cb === 'function') cb(false); }
    };
  }
  function larpAuto() {
    var fn = function () {
      var args = Array.prototype.slice.call(arguments), cb = null;
      for (var i = args.length - 1; i >= 0; i--) if (typeof args[i] === 'function') { cb = args[i]; break; }
      var nm = String(fn.larpName || '');
      var def = /contains|has[A-Z]|is[A-Z]|test/.test(nm) ? true : larpAuto();
      if (cb) setTimeout(function () { try { cb(def); } catch (e) {} }, 0);
      return Promise.resolve(def);
    };
    return new Proxy(fn, {
      get: function (t, p) {
        if (typeof p === 'symbol') return Reflect.get(t, p);
        if (p === 'then' || p === 'toJSON' || p === 'constructor' || p === 'prototype') return undefined;
        if (p === 'name' || p === 'length' || p === 'caller' || p === 'arguments' || p === 'callee') return Reflect.get(t, p);
        if (/^on[A-Z]/.test(p)) { if (!t[p]) t[p] = larpMkEvent(); return t[p]; }
        if (p in t) return t[p];
        var child = larpAuto();
        try { child.larpName = p; } catch (e) {}
        t[p] = child;
        return child;
      },
      apply: function (t, self, a) { return Reflect.apply(t, self, a); }
    });
  }
  ['privacy', 'webRequest', 'declarativeNetRequest', 'scripting', 'permissions', 'idle', 'alarms', 'bookmarks', 'history', 'downloads', 'cookies', 'contextMenus', 'omnibox', 'management', 'commands', 'webNavigation', 'offscreen', 'debugger', 'pageCapture', 'tabCapture', 'desktopCapture', 'contentSettings', 'identity', 'power', 'system', 'tts', 'gcm', 'enterprise', 'platformKeys', 'sockets', 'usb', 'serial', 'hid', 'fileSystemProvider', 'documentScan', 'printing', 'printerProvider', 'accessibilityFeatures', 'autofill', 'loginState', 'vpnProvider'].forEach(function (ns) { if (!C[ns]) C[ns] = larpAuto(); });
  // Every hand-built event object gains hasListener — extensions check it
  // before re-registering, and the old literals only carried add/remove and
  // threw "t.hasListener is not a function" mid-boot.
  (function larpPatchAll(o, depth, seen) {
    if (!o || (typeof o !== 'object' && typeof o !== 'function') || depth > 5 || seen.has(o)) return;
    seen.add(o);
    if (typeof o.addListener === 'function' && typeof o.removeListener === 'function' && typeof o.hasListener !== 'function') {
      var set = [];
      var oa = o.addListener, orl = o.removeListener;
      o.addListener = function (f) { if (typeof f === 'function') set.push(f); try { return oa.call(o, f); } catch (e) {} };
      o.removeListener = function (f) { var i = set.indexOf(f); if (i >= 0) set.splice(i, 1); try { return orl.call(o, f); } catch (e) {} };
      o.hasListener = function (f) { return set.indexOf(f) >= 0; };
    }
    var keys = [];
    try { keys = Object.keys(o); } catch (e) { return; }
    for (var i = 0; i < keys.length; i++) { try { larpPatchAll(o[keys[i]], depth + 1, seen); } catch (e) {} }
  })(C, 0, new Set());
  window.__larpManifest = window.__larpManifest || {};
  } catch (e) { try { console.error('larp ext shim', ID, e); } catch (x) {} }
})();`;
}

// ---------- extension bridge: storage, badges, backgrounds, ports, tabs ----------
const EXT_MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8', '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm',
};
const extContexts = new Map(); // extId -> { contents, win, status } (background)
const extPages = new Map();    // extId -> [{ contents, win, kind }] (popup/options)
const extTabs = new Map();     // webContents.id -> webContents (page tabs)
const extPorts = new Map();    // pid -> { extId, contentWc, bgWc, name }
const tabCreateResolvers = new Map();
let activeExtTab = 0;
let tabCreateSeq = 0;

function extFile(dir, rel) {
  const abs = path.resolve(dir, String(rel || ''));
  if (abs !== dir && !abs.startsWith(dir + path.sep)) return null;
  return abs;
}
function extDirById(extId) {
  const cfg = readConfig();
  const list = Array.isArray(cfg.extensions) ? cfg.extensions : [];
  const hit = list.find((x) => x && (x.id === extId || path.basename(x.dir || '') === extId));
  return hit && hit.dir && fs.existsSync(hit.dir) ? hit.dir : null;
}
// Which installed extensions may a web page talk to? Chrome's rule is
// externally_connectable.matches in the manifest; a page that matches nothing
// never sees chrome.runtime at all.
function externallyConnectableIds(url) {
  const cfg = readConfig();
  const list = Array.isArray(cfg.extensions) ? cfg.extensions : [];
  const ids = [];
  for (const entry of list) {
    if (!entry || !entry.id || entry.enabled === false) continue;
    const dir = extDirById(entry.id);
    if (!dir) continue;
    let manifest;
    try { manifest = storeExtensionManifest(dir); } catch { continue; }
    const ec = manifest.externally_connectable;
    const matches = ec && Array.isArray(ec.matches) ? ec.matches : [];
    if (matches.some((m) => urlMatchesPattern(m, String(url || '')))) ids.push(entry.id);
  }
  return ids;
}
function originOfUrl(url) {
  try { return new URL(String(url)).origin; } catch { return ''; }
}
function wcUrl(wc) {
  try { return wc.getURL(); } catch { return ''; }
}
function extJsonPath(kind, extId) {
  const dir = path.join(app.getPath('userData'), kind);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${sanitizeExtName(extId)}.json`);
}
function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}
function writeJson(p, data) {
  try { fs.writeFileSync(p, JSON.stringify(data)); return true; } catch { return false; }
}
function readExtStorage(extId) {
  return readJson(extJsonPath('ext-storage', extId), { local: {}, sync: {}, session: {} });
}
function writeExtStorage(extId, data) { return writeJson(extJsonPath('ext-storage', extId), data); }
function readExtMeta(extId) { return readJson(extJsonPath('ext-meta', extId), {}); }
function writeExtMeta(extId, patch) { return writeJson(extJsonPath('ext-meta', extId), Object.assign(readExtMeta(extId), patch || {})); }

function registerExtProtocol() {
  protocol.handle('larp-ext', (request) => {
    try {
      const u = new URL(request.url);
      const extId = decodeURIComponent(u.hostname || '');
      const dir = extDirById(extId);
      if (!dir) return new Response('Extension not found', { status: 404 });
      const rel = decodeURIComponent(u.pathname || '/').replace(/^\/+/, '');
      // Synthetic blank document: background service workers load it so their
      // origin is larp-ext://<id> instead of about:blank's "null" — which is
      // what the CORS pass below (and Proton-style API fetches) key on.
      const isBlank = rel === '__blank.html';
      let abs = null;
      if (!isBlank) {
        abs = extFile(dir, rel);
        if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return new Response('Not found', { status: 404 });
      }
      const body = isBlank
        ? Buffer.from('<!doctype html><html><head></head><body></body></html>')
        : fs.readFileSync(abs);
      const mime = isBlank ? 'text/html' : (EXT_MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream');
      let out = body;
      if (mime.startsWith('text/html')) {
        // Extension pages need chrome.* BEFORE their first script runs —
        // polyfills throw "should only be loaded in a browser extension" if
        // page scripts get there first. Inject the shim as the first element
        // of <head>; the head itself is idempotent (guarded).
        try {
          const manifest = storeExtensionManifest(dir);
          const head = extContextHead({ id: extId, dir }, manifest).replace(/<\//g, '<\\/');
          const html = body.toString('utf8');
          if (/<head[^>]*>/i.test(html)) out = Buffer.from(html.replace(/<head([^>]*)>/i, (m, a) => `<head${a}><script>${head}</script>`), 'utf8');
          else if (/<html[^>]*>/i.test(html)) out = Buffer.from(html.replace(/<html([^>]*)>/i, (m, a) => `<html${a}><script>${head}</script>`), 'utf8');
          else out = Buffer.from(`<script>${head}</script>${html}`, 'utf8');
        } catch { /* serve the raw file rather than fail the load */ }
      }
      return new Response(out, {
        headers: {
          'content-type': mime,
          'cache-control': 'no-cache',
        },
      });
    } catch (e) {
      return new Response('Error', { status: 500 });
    }
  });
}
function extPageUrl(extId, rel) {
  return `larp-ext://${encodeURIComponent(extId)}/${String(rel).split('/').map(encodeURIComponent).join('/')}`;
}
function senderFrom(wc, extId) {
  let url = '';
  let title = '';
  try { url = wc.getURL(); } catch { /* destroyed */ }
  try { title = wc.getTitle(); } catch { /* destroyed */ }
  return { id: extId || '', url, title, tab: { id: wc.id, url, title } };
}
async function dispatchToContext(contents, extId, msg, sender) {
  if (!contents || contents.isDestroyed()) return { __larpNoReceiver: true };
  const code = `window.__larpExtDispatch && window.__larpExtDispatch(${JSON.stringify(extId)}, ${JSON.stringify(msg)}, ${JSON.stringify(sender || {})})`;
  return await contents.executeJavaScript(code, true);
}
function activeTabInfo() {
  const wc = extTabs.get(activeExtTab);
  if (!wc || wc.isDestroyed()) return { id: 0, url: '', title: '', windowId: 1 };
  let url = '';
  let title = '';
  try { url = wc.getURL(); } catch { /* destroyed */ }
  try { title = wc.getTitle(); } catch { /* destroyed */ }
  return { id: wc.id, url, title, windowId: 1 };
}
function broadcastTabEvent(payload) {
  for (const ctx of extContexts.values()) {
    try {
      if (ctx.contents && !ctx.contents.isDestroyed()) ctx.contents.send('ext-tabs-event', payload);
    } catch { /* context gone */ }
  }
}
function loadExtMessages(dir, manifest) {
  try {
    const loc = manifest.default_locale;
    if (!loc) return {};
    const p = path.join(dir, '_locales', String(loc), 'messages.json');
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch { return {}; }
}
function extContextHead(ext, manifest) {
  const i18n = loadExtMessages(ext.dir, manifest);
  // Idempotent: the same head can reach a context from the protocol HTML
  // injection AND from did-finish-load — the guard makes the second run a
  // no-op instead of resetting listener arrays page scripts already filled.
  return `if(!window.__larpExtHead){window.__larpExtHead=1;window.__larpManifest=${JSON.stringify(manifest)};window.__larpI18n=window.__larpI18n||{};window.__larpI18n[${JSON.stringify(ext.id)}]=${JSON.stringify(i18n)};window.__larpExtCtx="background";` + extRuntimeShim(ext.id) + `}`;
}
function backgroundSpec(manifest) {
  const bg = manifest.background || {};
  if (bg.page) return { kind: 'page', file: bg.page };
  if (Array.isArray(bg.scripts) && bg.scripts.length) return { kind: 'scripts', files: bg.scripts };
  const sw = manifest.service_worker || bg.service_worker;
  if (sw) return { kind: 'scripts', files: [sw] };
  return null;
}
function maybeFireInstalled(ext, contents) {
  try {
    const cfg = readConfig();
    const list = Array.isArray(cfg.extensions) ? cfg.extensions : [];
    const entry = list.find((x) => x && x.id === ext.id);
    if (!entry) return;
    let reason = null;
    if (!entry.installedSeen) reason = 'install';
    else if ((entry.version || '') !== (ext.version || '')) reason = 'update';
    if (!reason) return;
    writeConfig({
      extensions: list.map((x) => (x && x.id === ext.id ? { ...x, installedSeen: true, version: ext.version || x.version || '' } : x)),
    });
    const code = `window.__larpExtOnInstalled && window.__larpExtOnInstalled(${JSON.stringify({ reason, previousVersion: null })});`;
    contents.executeJavaScript(code, true).catch(() => {});
  } catch { /* never block startup */ }
}
async function startBackground(ext) {
  let manifest;
  try { manifest = storeExtensionManifest(ext.dir); } catch { return; }
  const spec = backgroundSpec(manifest);
  if (!spec) return;
  if (extContexts.has(ext.id)) return;
  const w = new BrowserWindow({
    show: false,
    width: 4,
    height: 4,
    webPreferences: { preload: EXT_PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false },
  });
  const ctx = { contents: w.webContents, win: w, status: 'starting' };
  extContexts.set(ext.id, ctx);
  w.on('closed', () => { if (extContexts.get(ext.id) === ctx) extContexts.delete(ext.id); });
  const head = extContextHead(ext, manifest);
  try {
    if (spec.kind === 'page') {
      const pagePath = extFile(ext.dir, spec.file);
      if (!pagePath || !fs.existsSync(pagePath)) throw new Error(`background page not found: ${spec.file}`);
      w.webContents.on('did-finish-load', () => {
        w.webContents.executeJavaScript(head, true)
          .then(() => maybeFireInstalled(ext, w.webContents))
          .catch(() => {});
      });
      // Served through larp-ext:// so the shim is injected ahead of the
      // page's own scripts (loadFile + did-finish-load ran too late).
      await w.loadURL(extPageUrl(ext.id, spec.file));
    } else {
      await w.loadURL(extPageUrl(ext.id, '__blank.html'));
      const first = String(spec.files[0] || '').replace(/\\/g, '/');
      const baseDir = first.includes('/') ? first.replace(/\/[^/]*$/, '') : '';
      const poly = `(function(){var base=${JSON.stringify(`larp-ext://${ext.id}/${baseDir ? `${baseDir}/` : ''}`)};self.__larpBase=base;if(typeof self.importScripts!=='function'){self.importScripts=function(){for(var i=0;i<arguments.length;i++){var u=new URL(arguments[i],base).href;var x=new XMLHttpRequest();x.open('GET',u,false);x.send();if(x.status>=400)throw new Error('importScripts failed: '+u);(0,eval)(x.responseText);}};}self.clients=self.clients||{claim:function(){return Promise.resolve();},matchAll:function(){return Promise.resolve([]);},get:function(){return Promise.resolve(null);},openWindow:function(){return Promise.resolve(null);}};self.registration=self.registration||{scope:base,active:null,showNotification:function(){return Promise.resolve();},update:function(){return Promise.resolve();}};})();`;
      let code = head + poly;
      for (const f of spec.files) {
        const p = extFile(ext.dir, f);
        if (p && fs.existsSync(p)) code += `\n;\n${fs.readFileSync(p, 'utf8')}`;
      }
      // Top-level try inside one function: every cross-eval binding the shim
      // needs lives on window./self, so nothing leaks out of scope — and the
      // real exception (line + stack) survives instead of Electron's generic
      // "Script failed to execute" rejection, which made broken backgrounds
      // impossible to debug.
      const wrapped = `(function(){try{${code}\n}catch(e){window.__larpBgError=String((e&&e.stack)||e);throw e;}})()`;
      try {
        await w.webContents.executeJavaScript(wrapped, true);
      } catch (e) {
        let real = '';
        try { real = await w.webContents.executeJavaScript('window.__larpBgError || ""', true); } catch { /* window gone */ }
        throw new Error(real || ((e && e.message) || String(e)));
      }
      // Async throws inside the background surface here, not in the boot
      // rejection — pipe error-level console to stderr so they're visible.
      w.webContents.on('console-message', (ce, level, message, line, sourceId) => {
        if (level >= 3) console.error(`[ext-bg ${ext.id}] ${message} (${sourceId || '?'}:${line || '?'})`);
      });
      maybeFireInstalled(ext, w.webContents);
    }
    ctx.status = 'running';
  } catch (e) {
    ctx.status = `error: ${(e && e.message) || e}`;
    console.error(`[ext-bg ${ext.id}] boot failed: ${(e && e.message) || e}`);
  }
}
function stopBackground(extId) {
  const ctx = extContexts.get(extId);
  if (!ctx) return;
  extContexts.delete(extId);
  try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.destroy(); } catch { /* already gone */ }
  for (const [pid, rec] of extPorts) {
    if (rec.extId === extId) {
      extPorts.delete(pid);
      const other = rec.contentWc;
      if (other && !other.isDestroyed()) other.executeJavaScript(`window.__larpPortClose && window.__larpPortClose(${JSON.stringify(pid)})`, true).catch(() => {});
    }
  }
}
function startAllBackgrounds() {
  const cfg = readConfig();
  const list = Array.isArray(cfg.extensions) ? cfg.extensions : [];
  for (const ext of list) {
    if (ext && ext.enabled !== false && ext.dir && fs.existsSync(path.join(ext.dir, 'manifest.json'))) {
      void startBackground(ext);
    }
  }
}
function stopAllBackgrounds() {
  for (const id of [...extContexts.keys()]) stopBackground(id);
}
async function openExtUi(extId, kind) {
  const cfg = readConfig();
  const ext = (Array.isArray(cfg.extensions) ? cfg.extensions : []).find((x) => x && x.id === extId);
  if (!ext) return { ok: false, output: 'Extension not found.' };
  let manifest;
  try { manifest = storeExtensionManifest(ext.dir); } catch { return { ok: false, output: 'Cannot read manifest.' }; }
  const file = kind === 'popup'
    ? (manifest.action && manifest.action.default_popup)
      || (manifest.browser_action && manifest.browser_action.popup)
      || (manifest.page_action && manifest.page_action.popup) || ''
    : manifest.options_page || (manifest.options_ui && manifest.options_ui.page) || '';
  if (!file) return { ok: false, output: kind === 'popup' ? 'This extension has no popup page.' : 'This extension has no options page.' };
  const existing = (extPages.get(extId) || []).find((p) => p.kind === kind && p.win && !p.win.isDestroyed());
  if (existing) { existing.win.focus(); return { ok: true, output: '' }; }
  const size = kind === 'popup' ? { width: 380, height: 560 } : { width: 940, height: 660 };
  const w = new BrowserWindow({
    ...size,
    show: false,
    resizable: kind !== 'popup',
    autoHideMenuBar: true,
    title: `${manifest.name || extId} — ${kind === 'popup' ? 'popup' : 'options'}`,
    webPreferences: { preload: EXT_PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  const entry = { win: w, contents: w.webContents, kind };
  const arr = extPages.get(extId) || [];
  arr.push(entry);
  extPages.set(extId, arr);
  w.on('closed', () => {
    const a = extPages.get(extId) || [];
    extPages.set(extId, a.filter((p) => p !== entry));
  });
  const head = extContextHead(ext, manifest);
  w.webContents.on('console-message', (ce, level, message, line, sourceId) => {
    if (level >= 3) console.error(`[ext-${kind} ${ext.id}] ${message} (${sourceId || '?'}:${line || '?'})`);
  });
  w.webContents.on('did-finish-load', () => {
    w.webContents.executeJavaScript(head, true).catch((e) => {
      console.error(`[ext-${kind} ${ext.id}] head failed: ${(e && e.message) || e}`);
    });
  });
  const target = extFile(ext.dir, file);
  if (!target || !fs.existsSync(target)) { w.destroy(); return { ok: false, output: `${kind} file not found: ${file}` }; }
  try {
    // Through larp-ext:// so the shim lands before popup/options scripts run.
    await w.loadURL(extPageUrl(ext.id, file));
  } catch (e) {
    w.destroy();
    return { ok: false, output: String((e && e.message) || e) };
  }
  w.show();
  return { ok: true, output: '' };
}

function extensionsRoot() {
  return path.join(app.getPath('userData'), 'extensions');
}
// Shared install core: buffer (crx or zip) -> files -> config -> background -> notify.
async function finishExtensionInstall(buffer, opts) {
  const id = opts.id || '';
  const dir = opts.dir || path.join(extensionsRoot(), id || `${sanitizeExtName(opts.fallbackName || 'extension')}-${Date.now().toString(36)}`);
  fs.mkdirSync(dir, { recursive: true });
  const isCrx = buffer.length >= 4 && buffer.toString('ascii', 0, 4) === 'Cr24';
  if (isCrx) await unzipCrxBuffer(buffer, dir);
  else await unzipBuffer(buffer, dir);
  const manifest = storeExtensionManifest(dir);
  const finalId = id || sanitizeExtName(opts.fallbackName || 'extension');
  const cfg = readConfig();
  const prev = Array.isArray(cfg.extensions) ? cfg.extensions : [];
  const old = prev.find((x) => x && (x.id === finalId || x.dir === dir));
  const list = prev.filter((x) => !x || (x.id !== finalId && x.dir !== dir));
  // Spread the old entry so installedSeen survives -> version changes fire onInstalled 'update'.
  list.push({ ...(old || {}), id: finalId, name: manifest.name || finalId, version: manifest.version || '', dir, enabled: true });
  writeConfig({ extensions: list });
  void startBackground({ id: finalId, dir, version: manifest.version || '' });
  const output = `Installed ${manifest.name || finalId} (${manifest.version || ''}). Background started; reload any open tab to activate content scripts.`;
  if (win && !win.isDestroyed()) {
    win.webContents.send('ext-notify', { title: 'Extension installed', message: `${manifest.name || finalId} ${manifest.version || ''}`.trim() });
    win.webContents.send('ext-installed');
  }
  return { ok: true, output, name: manifest.name || finalId, version: manifest.version || '' };
}
// Chrome Web Store id -> official crx -> install. update2 wants current-engine
// params: the old prodversion=49 recipe now gets a flat 204 from Google
// (verified live), while the modern param set returns real Cr24 buffers.
async function installCrxById(extId) {
  const clean = String(extId || '').trim().toLowerCase();
  if (!/^[a-p]{32}$/.test(clean)) return { ok: false, output: 'Not a valid Chrome extension id.' };
  const chromeVer = process.versions.chrome || '131.0.0.0';
  const os = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'ia32' ? 'x86' : 'x64';
  const arch64 = arch === 'x64' ? 'x86_64' : arch;
  const crxUrl = `https://clients2.google.com/service/update2/crx?response=redirect&os=${os}&arch=${arch}&os_arch=${arch64}&nacl_arch=${arch64}&prod=chromecrx&prodchannel=&prodversion=${chromeVer}&lang=en-US&acceptformat=crx3,crx2&x=id%3D${clean}%26installsource%3Dondemand%26uc`;
  const osToken = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7'
    : process.platform === 'linux' ? 'X11; Linux x86_64' : 'Windows NT 10.0; Win64; x64';
  const ua = `Mozilla/5.0 (${osToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVer} Safari/537.36`;
  const dir = path.join(extensionsRoot(), clean);
  fs.mkdirSync(dir, { recursive: true });
  const crxPath = path.join(dir, `${clean}.crx`);
  try {
    await downloadFile(crxUrl, crxPath, () => {}, { 'User-Agent': ua });
    const buffer = fs.readFileSync(crxPath);
    try { fs.unlinkSync(crxPath); } catch { /* keep dir tidy */ }
    if (buffer.length < 4 || buffer.toString('ascii', 0, 4) !== 'Cr24') {
      return { ok: false, output: 'Google did not return a valid .crx for this extension id.' };
    }
    return await finishExtensionInstall(buffer, { id: clean, dir });
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (/HTTP 204/.test(msg)) {
      return { ok: false, output: 'Chrome Web Store says this extension is unavailable — it was removed from the store or is not offered in your region.' };
    }
    return { ok: false, output: `Chrome Web Store download failed: ${msg}` };
  }
}

// Page-world chrome.runtime for externally-connectable sites. Runs from the
// main process at dom-ready so it is guaranteed to execute in the page's own
// world; window.__larpPageExt was exposed by the preload at document start.
function extPageBridgeCode() {
  return `(() => {
  try {
    var P = window.__larpPageExt; if (!P) return;
    window.chrome = window.chrome || {};
    var R = window.chrome.runtime = window.chrome.runtime || {};
    R.lastError = null;
    R.sendMessage = function () {
      var args = Array.prototype.slice.call(arguments);
      var cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
      var pr = (args.length >= 2 && typeof args[0] === 'string' && args[0])
        ? P.sendMessage(args[0], args[1])
        : P.sendMessage('', args[0]);
      if (cb) pr.then(function (r) {
        if (!r || r.noResponse) { R.lastError = { message: 'The message port closed before a response was received.' }; cb(undefined); }
        else cb(r.value);
        R.lastError = null;
      }, function (e) {
        R.lastError = { message: String((e && e.message) || e) }; cb(undefined); R.lastError = null;
      });
      return pr;
    };
    R.connect = function (extId, info) {
      var name = (info && info.name) || '';
      var msgL = [], discL = [], queue = [], portId = null, closed = false;
      var port = {
        name: name,
        onMessage: { addListener: function (f) { if (typeof f === 'function') msgL.push(f); }, removeListener: function () {} },
        onDisconnect: { addListener: function (f) { if (typeof f === 'function') discL.push(f); }, removeListener: function () {} },
        postMessage: function (m) { if (closed) return; if (portId) P.portPost(portId, m); else queue.push(m); },
        disconnect: function () { if (closed) return; closed = true; if (portId) P.portDisconnect(portId); }
      };
      P.connect(typeof extId === 'string' ? extId : '', name).then(function (r) {
        if (!r || !r.ok) { closed = true; discL.forEach(function (f) { try { f(port); } catch (e) {} }); return; }
        portId = r.portId;
        P.portListen(portId, 'msg', function (m) { msgL.forEach(function (f) { try { f(m, port); } catch (e) {} }); });
        P.portListen(portId, 'disconnect', function () { closed = true; discL.forEach(function (f) { try { f(port); } catch (e) {} }); });
        queue.splice(0).forEach(function (m) { P.portPost(portId, m); });
      }, function () { closed = true; discL.forEach(function (f) { try { f(port); } catch (e) {} }); });
      return port;
    };
    R.onMessage = { addListener: function (f) { P.onMessage(f); }, removeListener: function () {} };
    R.onConnect = { addListener: function () {}, removeListener: function () {} };
    R.onMessageExternal = { addListener: function () {}, removeListener: function () {} };
    R.onConnectExternal = { addListener: function () {}, removeListener: function () {} };
  } catch (e) {}
})()`;
}
async function extInjectForUrl(url) {
  const cfg = readConfig();
  const list = Array.isArray(cfg.extensions) ? cfg.extensions : [];
  const enabled = list.filter((e) => e && e.enabled !== false && e.dir && fs.existsSync(path.join(e.dir, 'manifest.json')));
  if (!enabled.length) return null;
  const parts = [];
  try {
    for (const ext of enabled) {
      const manifest = storeExtensionManifest(ext.dir);
      const matched = (manifest.content_scripts || []).filter((cs) => {
        const matches = Array.isArray(cs.matches) ? cs.matches : [];
        if (!matches.length) return false;
        if (!matches.some((m) => urlMatchesPattern(m, url))) return false;
        const excl = Array.isArray(cs.exclude_matches) ? cs.exclude_matches : [];
        if (excl.some((m) => urlMatchesPattern(m, url))) return false;
        return true;
      });
      if (!matched.length) continue;
      parts.push(`window.__larpManifest=${JSON.stringify(manifest)};window.__larpI18n=window.__larpI18n||{};window.__larpI18n[${JSON.stringify(ext.id)}]=${JSON.stringify(loadExtMessages(ext.dir, manifest))};`);
      parts.push(extRuntimeShim(ext.id));
      for (const cs of matched) {
        if (Array.isArray(cs.css)) {
          let css = '';
          for (const f of cs.css) {
            const p = extFile(ext.dir, f);
            if (p && fs.existsSync(p)) { try { css += `${fs.readFileSync(p, 'utf8')}\n`; } catch { /* skip */ } }
          }
          if (css.trim()) {
            parts.push(`(function(){var s=document.createElement('style');s.setAttribute('data-larp-ext',${JSON.stringify(ext.id)});s.textContent=${JSON.stringify(css)};(document.head||document.documentElement).appendChild(s);})();`);
          }
        }
        for (const f of Array.isArray(cs.js) ? cs.js : []) {
          const p = extFile(ext.dir, f);
          if (p && fs.existsSync(p)) { try { parts.push(fs.readFileSync(p, 'utf8')); } catch { /* skip */ } }
        }
      }
    }
  } catch { return null; }
  return parts.join('\n;\n') || null;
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
// Every session the browser can load tabs in. Private tabs run in an
// in-memory partition (no cookies/history/passwords survive the app) but must
// still follow the same VPN/proxy configuration as normal tabs.
function browserSessions() {
  const list = [session.defaultSession];
  try { list.push(session.fromPartition('private')); } catch { /* no partition support */ }
  return list;
}
async function setProxyAll(cfg) {
  for (const ses of browserSessions()) {
    try { await ses.setProxy(cfg); } catch { /* one session failing must not block the other */ }
  }
}
async function applyProxy(config) {
  const mode = PROXY_MODES.has(config.proxyMode) ? config.proxyMode : 'system';
  try {
    if (mode === 'manual') {
      const proxyRules = typeof config.proxyRules === 'string' ? config.proxyRules.trim() : '';
      if (!proxyRules) { await setProxyAll({ mode: 'system' }); return; }
      await setProxyAll({ mode: 'fixed_servers', proxyRules, proxyBypassRules: '<local>' });
    } else {
      await setProxyAll({ mode });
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
// Origin + requested-header list of in-flight requests made from extension
// contexts, captured at onBeforeSendHeaders (the only hook whose details
// reliably carry request headers) and consumed by the CORS pass in
// onHeadersReceived.
const extRequestInfo = new Map();
function applyOpsec() {
  const ses = session.defaultSession;
  const ua = ses.getUserAgent().replace(/\sElectron\/[\d.]+/, '').replace(/\sLarpBrowser\/[\d.]+/i, '');
  ses.setUserAgent(uniformUA ? uniformUserAgent() : ua);
  // One listener, always registered: captures larp-ext origins for the CORS
  // pass AND strips leaky headers when the setting is on. (Registering it
  // conditionally used to mean the CORS pass lost it whenever referer
  // stripping was off.)
  ses.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, callback) => {
    const headers = { ...details.requestHeaders };
    let origin = '';
    let acrh = '';
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === 'origin') origin = String(headers[key]);
      if (lower === 'access-control-request-headers') acrh = String(headers[key]);
      if (stripReferer && (lower === 'referer' || lower === 'x-forwarded-for' || lower === 'x-real-ip' || lower === 'forwarded')) {
        delete headers[key];
      }
    }
    if (/^larp-ext:\/\//i.test(origin)) {
      if (extRequestInfo.size > 500) extRequestInfo.clear();
      extRequestInfo.set(details.id, { origin, acrh });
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
// The Windows WireGuard installer ships wireguard.exe (service management)
// and wg.exe (interface config). Resolving "wg" from PATH picked the wrong
// one or nothing at all, so the tunnel install silently failed.
function wireguardExe() {
  const candidate = 'C:\\Program Files\\WireGuard\\wireguard.exe';
  if (fs.existsSync(candidate)) return candidate;
  return 'wireguard';
}
async function vpnConnect(name, configText) {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(name || '')) return { ok: false, output: 'Invalid profile name (letters, numbers, - and _ only).' };
  if (!configText || !/\[Interface\]/.test(configText)) return { ok: false, output: 'That does not look like a WireGuard config (missing [Interface]).' };
  const file = path.join(vpnDir(), `${name}.conf`);
  fs.writeFileSync(file, configText);
  writeConfig({ lastVpnProfile: name, lastVpnConfigPath: file });
  if (process.platform === 'win32') {
    const safe = name.replace(/'/g, "''");
    const svc = await runCommand('powershell', ['-NoProfile', '-Command', `(Get-Service -Name 'WireGuardTunnel$${safe}' -ErrorAction SilentlyContinue).Status`], 10000);
    if (/Running/i.test(svc.output || '')) { wireguardActive = true; return { ok: true, output: `Already connected: ${name}.` }; }
    const exe = wireguardExe().replace(/'/g, "''");
    const ps = `Start-Process -Verb RunAs -Wait -FilePath '${exe}' -ArgumentList '/installtunnelservice','${file.replace(/'/g, "''")}'`;
    const r = await runCommand('powershell', ['-NoProfile', '-Command', ps]);
    if (r.ok) {
      wireguardActive = true;
      // A running system tunnel beats a stale extension proxy: drop any proxy
      // an extension left behind so tabs ride the tunnel.
      if (readConfig().proxyMode === 'system' || extProxyValue) await setProxyAll({ mode: 'system' });
    }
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
    const exe = wireguardExe().replace(/'/g, "''");
    const ps = `Start-Process -Verb RunAs -Wait -FilePath '${exe}' -ArgumentList '/uninstalltunnelservice','${target.replace(/'/g, "''")}'`;
    const r = await runCommand('powershell', ['-NoProfile', '-Command', ps]);
    const s = await vpnStatus();
    wireguardActive = Boolean(String(s.output || '').trim());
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
  if (process.platform === 'win32') {
    // Query the tunnel services (no admin needed) instead of relying on
    // wg.exe being on PATH.
    const r = await runCommand('powershell', ['-NoProfile', '-Command', "Get-Service | Where-Object { $_.Name -like 'WireGuardTunnel*' -and $_.Status -eq 'Running' } | ForEach-Object { $_.Name -replace '^WireGuardTunnel\\$', '' }"], 15000);
    const names = String(r.output || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    return { ok: true, output: names.join(', ') };
  }
  return runCommand('wg', ['show', 'interfaces'], 15000);
}
// Built-in WireGuard presets: any .conf dropped in the profile's
// wireguard-presets folder shows up as a ready-made profile. They are kept
// out of the source tree on purpose - a .conf carries a private key and this
// repository is public.
function wgPresetsDir() {
  const dir = path.join(app.getPath('userData'), 'wireguard-presets');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function wgPresets() {
  const out = [];
  let files = [];
  try { files = fs.readdirSync(wgPresetsDir()).filter((f) => /\.conf$/i.test(f)); } catch { files = []; }
  for (const f of files) {
    try {
      const config = fs.readFileSync(path.join(wgPresetsDir(), f), 'utf8');
      const server = (config.match(/^#\s*([A-Z]{2}-FREE#\d+)/m) || [])[1] || f.replace(/\.conf$/i, '');
      const country = (server.match(/^([A-Z]{2})/) || [])[1] || '';
      out.push({ name: `Proton ${server}`, server, country, config });
    } catch { /* unreadable preset */ }
  }
  return out;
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
    // .crx installs are extension installs, not user downloads (the store
    // pipeline takes them over) — keep them out of the list.
    const url = String(item.getURL() || '');
    const isCrx = /\.crx($|\?)/i.test(name) || /\.crx($|\?)/i.test(url) || /update2\/crx|service\/crx2|\/crx\?/i.test(url);
    if (!isCrx) {
      const rec = {
        id: `dl-${Date.now().toString(36)}-${++downloadSeq}`,
        filename: name, path: savePath, url,
        total: item.getTotalBytes(), received: item.getReceivedBytes(),
        state: 'progressing', startedAt: Date.now(),
      };
      downloads.unshift(rec);
      downloads = downloads.slice(0, 200);
      persistDownloads();
      broadcastDownload('started', rec);
      item.on('updated', (_e, st) => {
        if (rec.removed) return;
        rec.received = item.getReceivedBytes();
        rec.total = item.getTotalBytes();
        rec.state = st === 'interrupted' ? 'interrupted' : (item.isPaused() ? 'paused' : 'progressing');
        broadcastDownload('updated', rec);
      });
      item.on('done', (_e, st) => {
        if (rec.removed) return;
        rec.state = st;
        rec.received = item.getReceivedBytes();
        rec.total = item.getTotalBytes();
        rec.doneAt = Date.now();
        persistDownloads();
        broadcastDownload('done', rec);
      });
    }
    item.on('done', (e, state) => {
      if (win && !win.isDestroyed()) win.webContents.send('download', { state, name });
    });
  });
}

function showSplash(config) {
  if (config.splashEnabled === false) return null;
  const raw = Number(config.splashDurationMs);
  const duration = Number.isFinite(raw) ? Math.min(5000, Math.max(0, raw)) : 2200;
  if (duration === 0) return null; // slider at 0 = no splash (0 used to fudge back to 2200)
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
  const query = `img=${encodeURIComponent(img)}&ms=${Math.min(duration, 600)}`;
  splash.loadFile(path.join(__dirname, 'ui', 'splash.html'), { query });
  splash.once('ready-to-show', () => { splashShownAt = Date.now(); splash.show(); });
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
  // Closing the browser window means quitting, even when a hidden extension
  // background window still exists (window-all-closed never fires then).
  win.on('closed', () => { win = null; app.quit(); });

  let revealed = false;
  const reveal = () => {
    if (revealed) return;
    revealed = true;
    // Window painted = boot succeeded; clear the recovery marker so the
    // next launch runs in normal (sandboxed, lean-GPU) mode.
    try { fs.unlinkSync(bootMarker); } catch { /* already gone */ }
    if (splashWin && !splashWin.isDestroyed()) splashWin.close();
    splashWin = null;
    if (win && !win.isDestroyed()) { win.show(); win.focus(); }
  };
  win.once('ready-to-show', () => {
    if (!splashInfo) { reveal(); return; }
    // Window is painted: close the splash as soon as the logo had its moment.
    // Duration is a ceiling (capped at 600ms visible), never a forced wait.
    const floor = Math.min(splashInfo.duration, 600);
    const wait = splashShownAt ? Math.max(0, floor - (Date.now() - splashShownAt)) : floor;
    setTimeout(reveal, wait);
  });
  // Safety net: never trap the user behind the splash if something stalls.
  setTimeout(reveal, 3500);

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
  ipcMain.handle('wg-presets', async () => wgPresets());
  ipcMain.handle('proxy-probe', async (e, rules) => probeProxy(typeof rules === 'string' ? rules : '', 1500));
  ipcMain.handle('tor-start', async () => torStart());
  ipcMain.handle('tor-stop', async () => torStop());
  ipcMain.handle('apply-update', async () => applyUpdate());
  ipcMain.handle('get-latest-tag', async () => resolveLatestTag());
  ipcMain.handle('bg-save-file', async (e, payload) => saveBackgroundFile(payload));
  // ---------- extension bridge IPC ----------
  ipcMain.handle('ext-route-msg', async (e, payload) => {
    const extId = payload && payload.extId;
    const msg = payload && payload.msg;
    if (typeof extId !== 'string') throw new Error('Bad extension id.');
    const senderWc = e.sender;
    const ctx = extContexts.get(extId);
    const sender = senderFrom(senderWc, extId);
    const isBg = Boolean(ctx && ctx.contents === senderWc);
    if (!isBg && ctx && !ctx.contents.isDestroyed()) {
      return await dispatchToContext(ctx.contents, extId, msg, sender);
    }
    const pages = extPages.get(extId) || [];
    const target = pages.find((p) => p.contents !== senderWc && p.win && !p.win.isDestroyed());
    // No receiver: Chrome hands the sender lastError("Could not establish
    // connection...") — return a sentinel instead of throwing so Electron
    // stops logging every correct no-receiver as a crashed handler.
    if (!target) return { __larpNoReceiver: true };
    return await dispatchToContext(target.contents, extId, msg, sender);
  });
  // ---------- external messaging (web page <-> extension) ----------
  // Chrome exposes chrome.runtime to a web page only when an installed
  // extension lists it in externally_connectable. The page preload asks
  // synchronously which extensions match so chrome.runtime can exist before
  // the page's first script runs.
  ipcMain.on('ext-external-config', (e, url) => {
    try { e.returnValue = externallyConnectableIds(String(url || '')); } catch { e.returnValue = []; }
    if (process.env.LARP_DEBUG_EXT) console.error('[dbg] ext-external-config', String(url || ''), JSON.stringify(e.returnValue));
  });
  const extPortSeq = { n: 0 };
  const extPortsExternal = new Map(); // portId -> { extId, pageContents, extContents, internal }
  const watchedPageContents = new WeakSet();
  // A page that navigates away or dies takes its ports with it, exactly like
  // Chrome: the extension side sees onDisconnect.
  const watchPagePorts = (pageWc) => {
    if (watchedPageContents.has(pageWc)) return;
    watchedPageContents.add(pageWc);
    const closePorts = () => {
      for (const [pid, info] of extPortsExternal) {
        if (info.pageContents !== pageWc) continue;
        extPortsExternal.delete(pid);
        if (!info.extContents.isDestroyed()) info.extContents.send('ext-external-port-disconnect', { portId: pid });
      }
    };
    pageWc.on('destroyed', closePorts);
    pageWc.on('did-navigate', closePorts);
    pageWc.on('did-navigate-in-page', closePorts);
  };
  const externalSender = (pageWc, extId) => {
    const sender = senderFrom(pageWc, extId);
    sender.origin = originOfUrl(wcUrl(pageWc));
    return sender;
  };
  ipcMain.handle('ext-external-send', async (e, payload) => {
    const pageWc = e.sender;
    const pageUrl = wcUrl(pageWc);
    const allowed = externallyConnectableIds(pageUrl);
    let extId = String((payload && payload.extId) || '');
    // One-arg sendMessage comes from a script this browser injected on an
    // extension's behalf (Proton's relay): prefer the injector, then the only
    // whitelisted extension for the page.
    if (!extId) extId = extTabInjections.get(pageWc.id) || allowed[0] || '';
    if (!extId || !allowed.includes(extId)) return { ok: false, error: 'Could not establish connection. Receiving end does not exist.' };
    const ctx = extContexts.get(extId);
    if (!ctx || ctx.contents.isDestroyed()) return { ok: false, error: 'Could not establish connection. Receiving end does not exist.' };
    try {
      const code = `window.__larpExtDispatchExternal ? window.__larpExtDispatchExternal(${JSON.stringify(payload && payload.msg)}, ${JSON.stringify(externalSender(pageWc, extId))}) : null`;
      const r = await ctx.contents.executeJavaScript(code, true);
      if (process.env.LARP_DEBUG_EXT) console.error('[dbg] ext-external-send', extId, r && r.__larpExtResponded ? 'responded' : 'no-response');
      if (r && r.__larpExtResponded) return { ok: true, responded: true, response: r.value };
      return { ok: true, responded: false };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
  ipcMain.handle('ext-external-connect', async (e, payload) => {
    const pageWc = e.sender;
    const pageUrl = wcUrl(pageWc);
    const allowed = externallyConnectableIds(pageUrl);
    let extId = String((payload && payload.extId) || '');
    const internal = !extId; // connect() with no id came from an injected extension script
    if (!extId) extId = extTabInjections.get(pageWc.id) || allowed[0] || '';
    if (!extId || !allowed.includes(extId)) return { ok: false };
    const ctx = extContexts.get(extId);
    if (!ctx || ctx.contents.isDestroyed()) return { ok: false };
    const portId = `extport-${++extPortSeq.n}`;
    extPortsExternal.set(portId, { extId, pageContents: pageWc, extContents: ctx.contents, internal });
    watchPagePorts(pageWc);
    try {
      const fn = internal ? '__larpExtDispatchPort' : '__larpExtDispatchExternalPort';
      await ctx.contents.executeJavaScript(`window.${fn} ? window.${fn}(${JSON.stringify(portId)}, ${JSON.stringify(String((payload && payload.name) || ''))}, ${JSON.stringify(externalSender(pageWc, extId))}) : null`, true);
    } catch { /* listener errors surface in the extension console */ }
    if (process.env.LARP_DEBUG_EXT) console.error('[dbg] ext-external-connect', extId, portId, internal ? 'internal' : 'external');
    return { ok: true, portId };
  });
  ipcMain.handle('ext-external-port-post', async (e, payload) => {
    const info = extPortsExternal.get(String((payload && payload.portId) || ''));
    if (!info) return { ok: false };
    const msg = payload && payload.msg;
    if (payload && payload.from === 'ext') {
      if (!info.pageContents.isDestroyed()) info.pageContents.send('ext-external-port-msg', { portId: payload.portId, msg });
    } else if (!info.extContents.isDestroyed()) {
      info.extContents.send('ext-external-port-msg', { portId: payload.portId, msg });
    }
    return { ok: true };
  });
  ipcMain.handle('ext-external-port-disconnect', async (e, payload) => {
    const portId = String((payload && payload.portId) || '');
    const info = extPortsExternal.get(portId);
    if (!info) return { ok: false };
    extPortsExternal.delete(portId);
    if (payload && payload.from === 'ext') {
      if (!info.pageContents.isDestroyed()) info.pageContents.send('ext-external-port-disconnect', { portId });
    } else if (!info.extContents.isDestroyed()) {
      info.extContents.send('ext-external-port-disconnect', { portId });
    }
    return { ok: true };
  });
  // chrome.scripting.executeScript: the real thing, not a stub. Injected code
  // runs in the tab's page world (our model has no isolated world), files are
  // read from the extension's own directory.
  const extTabInjections = new Map(); // tabId -> extId that last injected
  ipcMain.handle('ext-scripting-execute', async (e, p) => {
    const tabId = Number(p && p.tabId);
    const wc = extTabs.get(tabId);
    if (!wc || wc.isDestroyed()) return { ok: false, error: 'No tab with id' };
    const extId = String((p && p.extId) || '');
    const dir = extDirById(extId);
    let code = '';
    if (Array.isArray(p && p.files)) {
      for (const f of p.files) {
        const abs = dir ? extFile(dir, String(f)) : null;
        if (abs && fs.existsSync(abs)) code += `${fs.readFileSync(abs, 'utf8')}\n;\n`;
      }
    }
    if (typeof (p && p.code) === 'string') code += p.code;
    if (!code.trim()) return { ok: false, error: 'Nothing to inject' };
    extTabInjections.set(tabId, extId);
    try {
      const r = await wc.executeJavaScript(code, true);
      return { ok: true, result: r };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
  // Chrome delivers tabs.sendMessage to the tab's scripts; ours live in the
  // page world, so the page preload gets it and answers back with the
  // sendResponse value.
  const pageMsgSeq = { n: 0 };
  const pageMsgWaiters = new Map(); // reqId -> { resolve, timer }
  ipcMain.on('page-ext-response', (e, p) => {
    const w = pageMsgWaiters.get(p && p.reqId);
    if (!w) return;
    clearTimeout(w.timer);
    pageMsgWaiters.delete(p.reqId);
    w.resolve(p.resp);
  });
  ipcMain.handle('ext-storage-get', async (e, p) => {
    const s = readExtStorage(p && p.extId);
    return s[p && p.area] || {};
  });
  ipcMain.handle('ext-storage-set', async (e, p) => {
    const s = readExtStorage(p.extId);
    s[p.area] = Object.assign({}, s[p.area] || {}, p.obj || {});
    writeExtStorage(p.extId, s);
    return true;
  });
  ipcMain.handle('ext-storage-remove', async (e, p) => {
    const s = readExtStorage(p.extId);
    const area = s[p.area] || {};
    (Array.isArray(p.keys) ? p.keys : [p.keys]).forEach((k) => { delete area[k]; });
    s[p.area] = area;
    writeExtStorage(p.extId, s);
    return true;
  });
  ipcMain.handle('ext-storage-clear', async (e, p) => {
    const s = readExtStorage(p.extId);
    s[p.area] = {};
    writeExtStorage(p.extId, s);
    return true;
  });
  ipcMain.handle('ext-badge-set', async (e, p) => { writeExtMeta(p.extId, { badge: String(p.text || '') }); return true; });
  ipcMain.handle('ext-badge-get', async (e, extId) => String(readExtMeta(extId).badge || ''));
  ipcMain.handle('ext-badge-title-set', async (e, p) => { writeExtMeta(p.extId, { title: String(p.title || '') }); return true; });
  ipcMain.handle('ext-badge-title-get', async (e, extId) => String(readExtMeta(extId).title || ''));
  ipcMain.handle('ext-notify', async (e, p) => {
    const opts = (p && p.opts) || {};
    if (win && !win.isDestroyed()) {
      win.webContents.send('ext-notify', { title: String(opts.title || 'Extension'), message: String(opts.message || '') });
    }
    return true;
  });
  ipcMain.handle('ext-open-popup', async (e, extId) => openExtUi(String(extId), 'popup'));
  ipcMain.handle('ext-open-options', async (e, extId) => openExtUi(String(extId), 'options'));
  ipcMain.handle('ext-action-click', async (e, extId) => {
    const ctx = extContexts.get(String(extId));
    if (!ctx || ctx.contents.isDestroyed()) return { ok: false, output: 'No background page running for this extension.' };
    const code = `window.__larpActionClicked && window.__larpActionClicked(${JSON.stringify(activeTabInfo())})`;
    await ctx.contents.executeJavaScript(code, true);
    return { ok: true };
  });
  ipcMain.handle('ext-tabs-query', async () => {
    const out = [];
    let i = 0;
    for (const wc of extTabs.values()) {
      if (wc.isDestroyed()) continue;
      let url = '';
      let title = '';
      try { url = wc.getURL(); } catch { /* destroyed */ }
      try { title = wc.getTitle(); } catch { /* destroyed */ }
      out.push({ id: wc.id, url, title, active: wc.id === activeExtTab, index: i, windowId: 1 });
      i += 1;
    }
    return out;
  });
  ipcMain.handle('ext-tabs-create', async (e, url) => {
    const reqId = ++tabCreateSeq;
    const target = String(url || '');
    const p = new Promise((resolve) => {
      const timer = setTimeout(() => { tabCreateResolvers.delete(reqId); resolve({ id: 0, url: target }); }, 6000);
      tabCreateResolvers.set(reqId, { resolve, timer });
    });
    if (win && !win.isDestroyed()) win.webContents.send('open-tab-req', { reqId, url: target });
    return p;
  });
  ipcMain.handle('ext-tab-created', async (e, payload) => {
    const r = tabCreateResolvers.get(payload && payload.reqId);
    if (r) {
      clearTimeout(r.timer);
      tabCreateResolvers.delete(payload.reqId);
      r.resolve({ id: Number(payload.id) || 0, url: String(payload.url || '') });
    }
    return { ok: true };
  });
  ipcMain.handle('ext-tabs-send', async (e, p) => {
    const target = extTabs.get(Number(p.tabId));
    if (!target || target.isDestroyed()) return { __larpNoReceiver: true };
    const ctx = extContexts.get(p.extId);
    let bgUrl = '';
    if (ctx) { try { bgUrl = ctx.contents.getURL(); } catch { /* destroyed */ } }
    const sender = { id: p.extId, url: bgUrl, title: '', tab: null };
    // Web page target: hand the message to the page preload, which runs the
    // page's runtime.onMessage listeners and returns their sendResponse value.
    if (/^https?:/i.test(wcUrl(target))) {
      const reqId = ++pageMsgSeq.n;
      const resp = new Promise((resolve) => {
        const timer = setTimeout(() => { pageMsgWaiters.delete(reqId); resolve(undefined); }, 5000);
        pageMsgWaiters.set(reqId, { resolve, timer });
      });
      target.send('page-ext-msg', { msg: p.msg, sender, reqId });
      return await resp;
    }
    return await dispatchToContext(target, p.extId, p.msg, sender);
  });
  ipcMain.handle('ext-tabs-remove', async (e, tabId) => {
    if (win && !win.isDestroyed()) win.webContents.send('ext-tab-close', Number(tabId));
    return true;
  });
  ipcMain.handle('ext-tabs-update', async (e, p) => {
    if (win && !win.isDestroyed() && p && p.url) win.webContents.send('ext-tab-update', { id: Number(p.tabId), url: String(p.url) });
    return true;
  });
  ipcMain.handle('ext-set-active-tab', async (e, id) => {
    const next = Number(id) || 0;
    if (next === activeExtTab) return true;
    activeExtTab = next;
    broadcastTabEvent({ type: 'activated', activeInfo: { tabId: activeExtTab, windowId: 1 } });
    return true;
  });
  ipcMain.handle('ext-port-open', async (e, p) => {
    const ctx = extContexts.get(p.extId);
    if (!ctx || ctx.contents.isDestroyed()) throw new Error('No background page running.');
    extPorts.set(String(p.pid), { extId: p.extId, contentWc: e.sender, bgWc: ctx.contents, name: String(p.name || '') });
    const code = `window.__larpExtOnConnect && window.__larpExtOnConnect(${JSON.stringify(p.extId)}, ${JSON.stringify(String(p.pid))}, ${JSON.stringify(String(p.name || ''))})`;
    await ctx.contents.executeJavaScript(code, true);
    return true;
  });
  ipcMain.handle('ext-port-post', async (e, p) => {
    const rec = extPorts.get(String(p.pid));
    if (!rec) return false;
    const from = e.sender;
    const target = from === rec.contentWc ? rec.bgWc : from === rec.bgWc ? rec.contentWc : null;
    if (!target || target.isDestroyed()) return false;
    const code = `window.__larpPortMsg && window.__larpPortMsg(${JSON.stringify(String(p.pid))}, ${JSON.stringify(p.msg)})`;
    await target.executeJavaScript(code, true).catch(() => {});
    return true;
  });
  ipcMain.handle('ext-port-close', async (e, p) => {
    const rec = extPorts.get(String(p.pid));
    if (!rec) return false;
    extPorts.delete(String(p.pid));
    const from = e.sender;
    const target = from === rec.contentWc ? rec.bgWc : rec.contentWc;
    if (target && !target.isDestroyed()) {
      await target.executeJavaScript(`window.__larpPortClose && window.__larpPortClose(${JSON.stringify(String(p.pid))})`, true).catch(() => {});
    }
    return true;
  });
  ipcMain.handle('ext-list', async () => {
    const cfg = readConfig();
    const list = (Array.isArray(cfg.extensions) ? cfg.extensions : []).filter(Boolean);
    return list.map((e) => {
      let name = e.name || e.id;
      let version = e.version || '';
      let desc = '';
      let popup = '';
      let options = '';
      let background = '';
      try {
        const m = storeExtensionManifest(e.dir);
        name = m.name || name;
        version = m.version || version;
        desc = m.description || '';
        popup = (m.action && m.action.default_popup)
          || (m.browser_action && m.browser_action.popup)
          || (m.page_action && m.page_action.popup) || '';
        options = m.options_page || (m.options_ui && m.options_ui.page) || '';
        background = backgroundSpec(m) ? (m.background && m.background.page ? 'page' : 'scripts') : '';
      } catch { /* keep stored */ }
      const meta = readExtMeta(e.id);
      const ctx = extContexts.get(e.id);
      return {
        id: e.id,
        name,
        version,
        desc,
        dir: e.dir,
        enabled: e.enabled !== false,
        popup,
        options,
        background,
        badge: String(meta.badge || ''),
        bgStatus: ctx ? ctx.status : '',
      };
    });
  });
  ipcMain.handle('ext-toggle', async (e, id) => {
    const cfg = readConfig();
    const list = (Array.isArray(cfg.extensions) ? cfg.extensions : []).map((x) => x && x.id === id ? { ...x, enabled: !(x.enabled !== false) } : x);
    writeConfig({ extensions: list });
    const entry = list.find((x) => x && x.id === id);
    if (entry && entry.enabled !== false) void startBackground(entry);
    else stopBackground(id);
    return { ok: true };
  });
  ipcMain.handle('ext-remove', async (e, id) => {
    const cfg = readConfig();
    const list = (Array.isArray(cfg.extensions) ? cfg.extensions : []).filter((x) => !x || x.id !== id);
    writeConfig({ extensions: list });
    stopBackground(id);
    const victim = (cfg.extensions || []).find((x) => x && x.id === id);
    if (victim && victim.dir && victim.dir.startsWith(path.join(app.getPath('userData'), 'extensions'))) {
      try { fs.rmSync(victim.dir, { recursive: true, force: true }); } catch { /* leave files */ }
    }
    for (const kind of ['ext-storage', 'ext-meta']) {
      try { fs.unlinkSync(extJsonPath(kind, id)); } catch { /* never stored */ }
    }
    return { ok: true };
  });
  ipcMain.handle('ext-install-url', async (e, url) => {
    const raw = String(url || '').trim();
    if (!raw) return { ok: false, output: 'Paste a .crx URL first.' };
    const m = raw.match(/chromewebstore\.google\.com\/detail\/(?:[^/]+\/)?([a-p]{32})/i) || raw.match(/\/detail\/([a-p]{32})/i);
    if (m) return await installCrxById(m[1]);
    const id = `url-${Date.now().toString(36)}`;
    const dir = path.join(extensionsRoot(), id);
    fs.mkdirSync(dir, { recursive: true });
    const crxPath = path.join(dir, `${id}.crx`);
    try {
      await downloadFile(raw, crxPath, () => {});
      const buffer = fs.readFileSync(crxPath);
      try { fs.unlinkSync(crxPath); } catch { /* keep dir tidy */ }
      return await finishExtensionInstall(buffer, { id, dir });
    } catch (err) {
      return { ok: false, output: `Download failed: ${(err && err.message) || err}` };
    }
  });
  ipcMain.handle('ext-install-store', async (e, extId) => installCrxById(extId));
  ipcMain.handle('ext-install-file', async (e, payload) => {
    const name = sanitizeExtName(payload && payload.name ? payload.name : 'extension');
    const b64 = payload && typeof payload.data === 'string' ? payload.data : '';
    if (!b64) return { ok: false, output: 'No file data received.' };
    let buffer;
    try { buffer = Buffer.from(b64, 'base64'); } catch { return { ok: false, output: 'Could not decode the file.' }; }
    const id = name.replace(/[^a-z0-9]/gi, '').toLowerCase();
    return await finishExtensionInstall(buffer, { fallbackName: id || name });
  });
  ipcMain.handle('clear-data', async () => {
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
    return true;
  });
  // ---------- proxy (chrome.proxy.settings) ----------
  // Backed by Electron's session proxy: an extension that controls the
  // browser proxy really changes where traffic goes. Last setter wins, like
  // Chrome.
  const applyExtProxy = async (value) => {
    const v = value || {};
    // A running WireGuard tunnel already routes everything: an extension proxy
    // on top would only break it (Proton's proxy needs auth we can't provide).
    if (wireguardActive) {
      extProxyValue = v;
      await setProxyAll({ mode: 'system' });
      return true;
    }
    const mode = String(v.mode || 'system');
    let cfg = { mode: 'system' };
    if (mode === 'direct') cfg = { mode: 'direct' };
    else if (mode === 'fixed_servers') {
      const rules = v.rules || {};
      const bypassParts = Array.isArray(rules.bypassList) ? rules.bypassList.slice() : [];
      if (rules.singleProxy && rules.singleProxy.host) {
        const p = rules.singleProxy;
        const host = `${p.host}:${p.port || 80}`;
        const scheme = String(p.scheme || 'http');
        // Chrome never proxies a request to the proxy server itself; the
        // extension fetches its proxy token from that very host, so without
        // this bypass the token request meets the 407 it is meant to answer.
        if (!bypassParts.includes(p.host)) bypassParts.push(p.host);
        // localhost:9 is the standard "blackhole" sentinel (nothing listens
        // there) that extensions set while tearing a tunnel down; treating it
        // as a real proxy just breaks every tab with ERR_CONNECTION_REFUSED.
        if ((p.host === 'localhost' || p.host === '127.0.0.1') && Number(p.port) === 9) {
          cfg = { mode: 'direct' };
        } else {
          // URI form: "https=..." speaks plaintext to the proxy (the TLS-only
          // server just resets), while "https://host:port" makes Chromium do a
          // real TLS connection and raises the proxy auth challenge properly.
          const rule = scheme === 'socks4' ? `socks4://${host}`
            : scheme === 'socks5' ? `socks5://${host}`
              : scheme === 'https' ? `https://${host}`
                : `http://${host}`;
          cfg = { mode: 'fixed_servers', proxyRules: rule };
        }
      } else {
        const parts = [];
        for (const [key, p] of [['http', rules.proxyForHttp], ['https', rules.proxyForHttps], ['ftp', rules.proxyForFtp], ['socks', rules.fallbackProxy]]) {
          if (p && p.host) { parts.push(`${key}=${p.host}:${p.port || 80}`); if (!bypassParts.includes(p.host)) bypassParts.push(p.host); }
        }
        if (parts.length) cfg = { mode: 'fixed_servers', proxyRules: parts.join(';') };
      }
      if (bypassParts.length) cfg.proxyBypassRules = bypassParts.join(',');
    } else if (mode === 'pac_script') {
      const pac = v.pacScript || {};
      if (pac.data) cfg = { mode: 'pac_script', pacScript: `data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(String(pac.data)).toString('base64')}` };
      else if (pac.url) cfg = { mode: 'pac_script', pacScript: String(pac.url) };
    }
    extProxyValue = v;
    await setProxyAll(cfg);
    // A challenge answered with no credentials is cached per proxy for the
    // session; after switching proxy that stale "no creds" would block every
    // later attempt, so drop the auth cache on each change.
    try { await session.defaultSession.clearAuthCache(); } catch { /* older electron */ }
    for (const ctx of extContexts.values()) {
      if (!ctx.contents.isDestroyed()) ctx.contents.send('ext-proxy-changed', { value: extProxyValue, levelOfControl: 'controlled_by_this_extension' });
    }
    return true;
  };
  ipcMain.handle('ext-proxy-set', async (e, value) => applyExtProxy(value));
  ipcMain.handle('ext-proxy-get', async () => ({
    value: extProxyValue || { mode: 'system' },
    levelOfControl: extProxyValue ? 'controlled_by_this_extension' : 'controllable_by_this_extension',
  }));
  ipcMain.handle('ext-proxy-clear', async () => {
    extProxyValue = null;
    await setProxyAll({ mode: 'system' });
    for (const ctx of extContexts.values()) {
      if (!ctx.contents.isDestroyed()) ctx.contents.send('ext-proxy-changed', { value: { mode: 'system' }, levelOfControl: 'controllable_by_this_extension' });
    }
    return true;
  });
  // ---------- downloads ----------
  ipcMain.handle('download-list', async () => downloads);
  ipcMain.handle('download-open', async (e, id) => {
    const rec = downloads.find((d) => d.id === id);
    if (!rec) return { ok: false, output: 'Unknown download.' };
    if (rec.state !== 'completed') return { ok: false, output: 'Still downloading.' };
    const err = await shell.openPath(rec.path);
    return err ? { ok: false, output: err } : { ok: true };
  });
  ipcMain.handle('download-show', async (e, id) => {
    const rec = downloads.find((d) => d.id === id);
    if (!rec) return false;
    shell.showItemInFolder(rec.path);
    return true;
  });
  ipcMain.handle('download-remove', async (e, id) => {
    const rec = downloads.find((d) => d.id === id);
    if (rec) rec.removed = true;
    downloads = downloads.filter((d) => d.id !== id);
    persistDownloads();
    return true;
  });
  ipcMain.handle('download-clear', async () => {
    downloads.forEach((d) => { d.removed = true; });
    downloads = [];
    persistDownloads();
    return true;
  });
  ipcMain.handle('print-tab', async (e, tabId) => {
    const wc = webContents.fromId(Number(tabId));
    if (!wc || wc.isDestroyed()) return false;
    wc.print({});
    return true;
  });
  // ---------- saved passwords ----------
  ipcMain.handle('pw-list', async () => savedPasswords.map((p) => ({ id: p.id, origin: p.origin, username: p.username || '', createdAt: p.createdAt || 0 })));
  ipcMain.handle('pw-save', async (e, p) => {
    const origin = pwOrigin(p && p.origin);
    if (!origin) return { ok: false };
    const enc = encryptPw(String((p && p.password) || ''));
    if (!enc) return { ok: false, output: 'OS encryption is unavailable on this machine.' };
    const username = String((p && p.username) || '');
    const existing = savedPasswords.find((x) => x.origin === origin && (x.username || '') === username);
    if (existing) { existing.enc = enc; existing.updatedAt = Date.now(); }
    else savedPasswords.push({ id: `pw-${Date.now().toString(36)}-${savedPasswords.length}`, origin, username, enc, createdAt: Date.now() });
    persistPasswords();
    return { ok: true };
  });
  ipcMain.handle('pw-delete', async (e, id) => {
    savedPasswords = savedPasswords.filter((x) => x.id !== id);
    persistPasswords();
    return true;
  });
  // Private tabs share one in-memory partition; when the last one closes,
  // its cookies/cache go with it.
  ipcMain.handle('private-clear', async () => {
    try {
      const ses = session.fromPartition('private');
      await ses.clearStorageData();
      await ses.clearCache();
    } catch { /* nothing to clear */ }
    return true;
  });
}

app.on('web-contents-created', (event, contents) => {
  const type = contents.getType();
  if (type !== 'window' && type !== 'webview') return;
  applyWebRtcPolicy(contents);
  if (type === 'webview') {
    extTabs.set(contents.id, contents);
    const tabObj = () => {
      let url = '';
      let title = '';
      try { url = contents.getURL(); } catch { /* destroyed */ }
      try { title = contents.getTitle(); } catch { /* destroyed */ }
      return { id: contents.id, url, title, active: contents.id === activeExtTab, windowId: 1 };
    };
    contents.on('did-navigate', () => broadcastTabEvent({ type: 'updated', tabId: contents.id, changeInfo: { url: contents.getURL(), status: 'loading' }, tab: tabObj() }));
    contents.on('did-finish-load', () => broadcastTabEvent({ type: 'updated', tabId: contents.id, changeInfo: { url: contents.getURL(), status: 'complete' }, tab: tabObj() }));
    contents.on('destroyed', () => {
      extTabs.delete(contents.id);
      if (activeExtTab === contents.id) activeExtTab = 0;
      broadcastTabEvent({ type: 'removed', tabId: contents.id, removeInfo: { windowId: 1, isWindowClosing: false } });
    });
  }
  contents.on('dom-ready', async () => {
    if (contents.getType() !== 'webview') return;
    const url = contents.getURL();
    if (!/^https?:/i.test(url)) return;
    // Externally-connectable page: give it chrome.runtime in its own world
    // before any of its later scripts can want it.
    if (externallyConnectableIds(url).length) {
      try { await contents.executeJavaScript(extPageBridgeCode(), true); } catch { /* gone */ }
    }
    // Ctrl + wheel over the page: capture it here (the wheel belongs to the
    // guest, so the UI can't see it), hand it to the preload, the preload
    // tells the tab host which zooms. preventDefault keeps Chromium from
    // double-zooming.
    try {
      await contents.executeJavaScript(`(function () {
        if (window.__larpZoomWheel) return;
        window.__larpZoomWheel = 1;
        window.addEventListener('wheel', function (e) {
          if (!e.ctrlKey) return;
          e.preventDefault();
          document.dispatchEvent(new CustomEvent('larp-zoom-wheel', { detail: e.deltaY }));
        }, { passive: false });
      })();`, true);
    } catch { /* page gone */ }
    // Password capture + autofill. Skipped for private tabs (their session is
    // the in-memory partition) so nothing typed there is ever offered to the
    // store or filled from it.
    const isPrivate = contents.session !== session.defaultSession;
    const origin = pwOrigin(url);
    if (!isPrivate && origin) {
      try {
        const saved = passwordForOrigin(origin);
        const fill = saved
          ? `(function () {
              try {
                var data = ${JSON.stringify(saved)};
                var pw = document.querySelector('input[type=password]');
                if (!pw || pw.value) return;
                var form = pw.closest('form') || document;
                var user = form.querySelector('input[type=email], input[type=text], input[name*=user i], input[name*=email i], input[autocomplete=username]');
                var set = function (input, v) {
                  if (!input) return;
                  var proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
                  proto.set.call(input, v);
                  input.dispatchEvent(new Event('input', { bubbles: true }));
                  input.dispatchEvent(new Event('change', { bubbles: true }));
                };
                if (user && !user.value) set(user, data.username);
                if (!pw.value) set(pw, data.password);
              } catch (e) {}
            })();`
          : '';
        await contents.executeJavaScript(`(function () {
          if (window.__larpPwHook) return;
          window.__larpPwHook = 1;
          document.addEventListener('submit', function (ev) {
            try {
              var form = ev.target;
              if (!form || form.tagName !== 'FORM') return;
              var pw = form.querySelector('input[type=password]');
              if (!pw || !pw.value) return;
              var user = form.querySelector('input[type=email], input[type=text], input[name*=user i], input[name*=email i], input[autocomplete=username]');
              document.dispatchEvent(new CustomEvent('larp-pw-save', { detail: JSON.stringify({ username: user ? user.value : '', password: pw.value }) }));
            } catch (e) {}
          }, true);
        })();${fill}`, true);
      } catch { /* page gone */ }
    }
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
  // Proxy authentication: Chromium raises the proxy's 407' (authInfo.isProxy).
  // Proton-style VPN extensions answer it through chrome.webRequest
  // .onAuthRequired with credentials from their session; ask every running
  // background and hand back what it returns. Site logins (isProxy false)
  // keep the default behaviour.
  contents.on('login', (event, details, authInfo, callback) => {
    if (!authInfo || !authInfo.isProxy) return;
    event.preventDefault();
    const info = {
      requestId: '',
      url: (details && details.url) || '',
      method: '',
      scheme: authInfo.scheme,
      host: authInfo.host,
      port: authInfo.port,
      realm: authInfo.realm || '',
      isProxy: true,
      challenger: { host: authInfo.host, port: authInfo.port },
    };
    void (async () => {
      const targets = [];
      for (const ctx of extContexts.values()) if (ctx && !ctx.contents.isDestroyed()) targets.push(ctx.contents);
      for (const list of extPages.values()) for (const pg of list) if (pg.contents && !pg.contents.isDestroyed()) targets.push(pg.contents);
      for (const contents of targets) {
        try {
          const r = await contents.executeJavaScript(`window.__larpExtDispatchAuth ? window.__larpExtDispatchAuth(${JSON.stringify(info)}) : null`, true);
          if (r && r.authCredentials) { callback(r.authCredentials.username, r.authCredentials.password); return; }
          if (r && r.cancel) { callback(); return; }
        } catch { /* try the next extension context */ }
      }
      callback();
    })();
  });
  // Ctrl + mouse wheel inside a page: Chromium reports the intent, we apply
  // it to that tab and tell the UI so the zoom row stays in sync.
  contents.on('zoom-changed', (event, zoomDirection) => {
    if (contents.getType() !== 'webview') return;
    const level = Math.max(-5, Math.min(5, contents.getZoomLevel() + (zoomDirection === 'in' ? 0.5 : -0.5)));
    contents.setZoomLevel(level);
    if (win && !win.isDestroyed()) win.webContents.send('zoom-changed', { level, percent: Math.round(Math.pow(1.2, level) * 100) });
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && win && !win.isDestroyed()) win.webContents.send('open-tab', url);
    return { action: 'deny' };
  });
  if (type === 'window') {
    contents.on('will-attach-webview', (e, webPreferences, params) => {
      webPreferences.preload = EXT_PRELOAD;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = false;
      if (!/^(https?|about|larp-ext):/i.test(params.src)) params.src = 'about:blank';
    });
  }
});

app.whenReady().then(() => {
  if (!isPrimaryInstance) return;
  Menu.setApplicationMenu(null);
  setupSession();
  loadDownloads();
  loadPasswords();
  // Any .crx that reaches the browser (store button, direct link) installs
  // through the normal pipeline instead of landing in Downloads.
  session.defaultSession.on('will-download', (event, item) => {
    const url = String(item.getURL() || '');
    const fname = String(item.getFilename() || '');
    const isCrx = /\.crx($|\?)/i.test(fname) || /\.crx($|\?)/i.test(url) || /update2\/crx|service\/crx2|\/crx\?/i.test(url);
    if (!isCrx) return;
    const tmp = path.join(app.getPath('temp'), `larp-dl-${Date.now().toString(36)}.crx`);
    item.setSavePath(tmp);
    item.once('done', (ev, state) => {
      void (async () => {
        try {
          if (state !== 'completed') return;
          const buf = fs.readFileSync(tmp);
          const idm = url.match(/id%3D([a-p]{32})/i) || url.match(/[?&]id=([a-p]{32})/i);
          await finishExtensionInstall(buf, { id: idm ? idm[1] : '', fallbackName: fname.replace(/\.crx$/i, '') || 'extension' });
        } catch (err) {
          if (win && !win.isDestroyed()) {
            win.webContents.send('ext-notify', { title: 'Extension download failed', message: String((err && err.message) || err) });
          }
        } finally {
          try { fs.unlinkSync(tmp); } catch { /* already gone */ }
        }
      })();
    });
  });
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
      else void setProxyAll({ mode: 'direct' });
    }).catch(() => void setProxyAll({ mode: 'direct' }));
  } else {
    void applyProxy(config);
  }
  registerIpc();
  registerExtProtocol();
  // Extension contexts (larp-ext:// origins) get Chrome's host-permission
  // CORS treatment: extension backgrounds/popups fetch remote APIs that only
  // answer their own origin, and without an injected preflight header the
  // request dies before it leaves. Only requests that actually originate
  // from larp-ext:// pages are touched.
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    try {
      // Origin arrives via the onBeforeSendHeaders capture; wire-case scan
      // as a fallback for Electron versions that do expose requestHeaders.
      const info = extRequestInfo.get(details.id) || null;
      extRequestInfo.delete(details.id);
      let origin = (info && info.origin) || '';
      let asked = (info && info.acrh) || '';
      if (!origin) {
        const rh = details.requestHeaders || {};
        for (const k of Object.keys(rh)) {
          const lower = k.toLowerCase();
          if (lower === 'origin') origin = String(rh[k]);
          if (lower === 'access-control-request-headers') asked = String(rh[k]);
        }
      }
      if (/^larp-ext:\/\//i.test(origin)) {
        // Plain object form: Electron/Chromium reliably applies Record<string,
        // string[]> response headers; the {name,value}[] form was accepted but
        // the CORS check still saw the unmodified response.
        // Electron hands responseHeaders as Record<string,string[]> in some
        // versions and {name,value}[] in others; iterating the wrong shape
        // throws and the CORS pass silently evaporates.
        const raw = details.responseHeaders || {};
        const headers = {};
        if (Array.isArray(raw)) { for (const h of raw) headers[String(h.name)] = h.value; }
        else { for (const k of Object.keys(raw)) headers[k] = raw[k]; }
        const drop = (n) => { for (const k of Object.keys(headers)) if (k.toLowerCase() === n) delete headers[k]; };
        drop('access-control-allow-origin');
        drop('access-control-allow-credentials');
        headers['Access-Control-Allow-Origin'] = [origin];
        headers['Access-Control-Allow-Credentials'] = ['true'];
        if (String(details.method).toUpperCase() === 'OPTIONS') {
          drop('access-control-allow-methods');
          drop('access-control-allow-headers');
          drop('access-control-max-age');
          headers['Access-Control-Allow-Methods'] = ['GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS'];
          // Echo what the request asked for: with credentials the wildcard is
          // treated literally and every non-simple header would be rejected.
          headers['Access-Control-Allow-Headers'] = [asked || '*'];
          headers['Access-Control-Max-Age'] = ['600'];
        }
        cb({ responseHeaders: headers });
        return;
      }
    } catch { /* fall through to the untouched response */ }
    cb({ responseHeaders: details.responseHeaders });
  });
  // Extension contexts (larp-ext:// origins) get Chrome's host-permission
  createWindow();
  startAllBackgrounds();
  // A tunnel that survived a restart must still win over extension proxies.
  void vpnStatus().then((r) => {
    wireguardActive = Boolean(String(r.output || '').trim());
    if (wireguardActive && readConfig().proxyMode === 'system') void setProxyAll({ mode: 'system' });
  });
  // Dev-only probe (env flag, never set in packaged builds): opens Proton's
  // popup and prints background status so the extension runtime can be
  // verified headless from a shell.
  if (process.env.LARP_TEST_POPUP) {
    setTimeout(() => { void openExtUi('jplgfhpmjnbigmhklmmbgecoobifkmpa', 'popup').then((r) => console.error('POPUP-TEST ' + JSON.stringify(r))); }, 6000);
    setTimeout(() => { const c = extContexts.get('jplgfhpmjnbigmhklmmbgecoobifkmpa'); console.error('BG-STATUS ' + (c ? c.status : 'none')); }, 8000);
  }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
let opsecCleared = false;
app.on('before-quit', () => { torStop(); stopAllBackgrounds(); });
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
// Last resort: if anything (a stuck child, a hung extension background) keeps
// the event loop alive after quit, force the process down so no helper ever
// outlives the window.
app.on('quit', () => {
  setTimeout(() => { try { app.exit(0); } catch { /* already gone */ } }, 2000);
});
