'use strict';
// Preload for every extension context: webview pages (content scripts),
// hidden background windows, and popup/options windows. Exposes only the
// extension bridge — no node, no app APIs.
const { contextBridge, ipcRenderer } = require('electron');
const { urlMatchesPattern } = require('./matchpat');

// Sentinel from the main process = Chrome's classic no-receiver error.
// Map it to a rejection so the sender sees lastError, while the handler
// itself stays quiet (a thrown handler makes Electron log a crash line
// for what is perfectly correct extension behaviour).
const noReceiver = (r) => (r && r.__larpNoReceiver)
  ? Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'))
  : r;

contextBridge.exposeInMainWorld('__larpExt', {
  // messaging
  sendMessage: (extId, msg) => ipcRenderer.invoke('ext-route-msg', { extId, msg }).then(noReceiver),
  portOpen: (extId, pid, name) => ipcRenderer.invoke('ext-port-open', { extId, pid, name }),
  portPost: (pid, msg) => ipcRenderer.invoke('ext-port-post', { pid, msg }),
  portClose: (pid) => ipcRenderer.invoke('ext-port-close', { pid }),
  // storage (shared on disk across all contexts of an extension)
  storageGet: (extId, area) => ipcRenderer.invoke('ext-storage-get', { extId, area }),
  storageSet: (extId, area, obj) => ipcRenderer.invoke('ext-storage-set', { extId, area, obj }),
  storageRemove: (extId, area, keys) => ipcRenderer.invoke('ext-storage-remove', { extId, area, keys }),
  storageClear: (extId, area) => ipcRenderer.invoke('ext-storage-clear', { extId, area }),
  // tabs
  tabsQuery: () => ipcRenderer.invoke('ext-tabs-query'),
  tabsCreate: (url) => ipcRenderer.invoke('ext-tabs-create', url),
  tabsSend: (tabId, extId, msg) => ipcRenderer.invoke('ext-tabs-send', { tabId, extId, msg }).then(noReceiver),
  tabsRemove: (tabId) => ipcRenderer.invoke('ext-tabs-remove', tabId),
  tabsUpdate: (tabId, url) => ipcRenderer.invoke('ext-tabs-update', { tabId, url }),
  matchUrl: (pattern, url) => urlMatchesPattern(pattern, url),
  onTabsEvent: (cb) => ipcRenderer.on('ext-tabs-event', (_e, p) => cb(p)),
  // action / badge
  badgeSet: (extId, text) => ipcRenderer.invoke('ext-badge-set', { extId, text }),
  badgeGet: (extId) => ipcRenderer.invoke('ext-badge-get', extId),
  badgeSetTitle: (extId, title) => ipcRenderer.invoke('ext-badge-title-set', { extId, title }),
  badgeGetTitle: (extId) => ipcRenderer.invoke('ext-badge-title-get', extId),
  openPopup: (extId) => ipcRenderer.invoke('ext-open-popup', extId),
  openOptions: (extId) => ipcRenderer.invoke('ext-open-options', extId),
  // notifications -> renderer toast
  notify: (extId, opts) => ipcRenderer.invoke('ext-notify', { extId, opts }),
  // webview pages -> renderer (used by the Web Store "Add to Chrome" hook;
  // the renderer treats every payload as untrusted and always confirms)
  sendToHost: (channel, payload) => { try { ipcRenderer.sendToHost(String(channel), payload); } catch { /* not a webview */ } },
  // scripting / external messaging
  scriptingExecute: (p) => ipcRenderer.invoke('ext-scripting-execute', p),
  externalPortPost: (pid, msg) => ipcRenderer.invoke('ext-external-port-post', { portId: pid, from: 'ext', msg }),
  externalPortDisconnect: (pid) => ipcRenderer.invoke('ext-external-port-disconnect', { portId: pid, from: 'ext' }),
  onExternalPortMsg: (cb) => ipcRenderer.on('ext-external-port-msg', (_e, p) => cb(p)),
  onExternalPortDisconnect: (cb) => ipcRenderer.on('ext-external-port-disconnect', (_e, p) => cb(p)),
  proxyGet: () => ipcRenderer.invoke('ext-proxy-get'),
  proxySet: (value) => ipcRenderer.invoke('ext-proxy-set', value),
  proxyClear: () => ipcRenderer.invoke('ext-proxy-clear'),
  onProxyChanged: (cb) => ipcRenderer.on('ext-proxy-changed', (_e, p) => cb(p)),
});

// ---- web page bridge (externally connectable messaging) ----
// Chrome gives a web page chrome.runtime only when an installed extension
// lists it in externally_connectable. Same gate here; extension contexts
// (larp-ext://) never enter this branch. The page-facing chrome.runtime is
// grafted in the page's own world from the values exposed above.
if (/^https?:$/.test(location.protocol)) {
  // Ctrl + wheel arrives from the page-side capture as a DOM event; forward
  // it to the tab host, which owns the zoom state.
  document.addEventListener('larp-zoom-wheel', (e) => {
    try { ipcRenderer.sendToHost('zoom-wheel', { deltaY: Number(e.detail) || 0 }); } catch { /* not a webview */ }
  });
  // A login form was submitted: hand the values to the tab host, which asks
  // the person before anything is stored.
  document.addEventListener('larp-pw-save', (e) => {
    try { ipcRenderer.sendToHost('pw-save', String(e.detail || '')); } catch { /* not a webview */ }
  });
  const pagePorts = new Map(); // portId -> { msgL, discL }
  const pageMsgL = [];
  ipcRenderer.on('ext-external-port-msg', (_e, p) => {
    const st = pagePorts.get(p && p.portId);
    if (!st) return;
    st.msgL.slice().forEach((f) => { try { f(p.msg); } catch { /* page error */ } });
  });
  ipcRenderer.on('ext-external-port-disconnect', (_e, p) => {
    const st = pagePorts.get(p && p.portId);
    if (!st) return;
    pagePorts.delete(p.portId);
    st.discL.slice().forEach((f) => { try { f(); } catch { /* page error */ } });
  });
  ipcRenderer.on('page-ext-msg', (_e, p) => {
    const responded = { done: false };
    const sendResponse = (resp) => {
      if (responded.done) return;
      responded.done = true;
      if (p.reqId) ipcRenderer.send('page-ext-response', { reqId: p.reqId, resp });
    };
    pageMsgL.slice().forEach((f) => { try { f(p.msg, p.sender || {}, sendResponse); } catch { /* page error */ } });
  });
  let allowed = [];
  try { allowed = ipcRenderer.sendSync('ext-external-config', String(location.href || '')) || []; } catch { allowed = []; }
  if (Array.isArray(allowed) && allowed.length) {
    contextBridge.exposeInMainWorld('__larpPageExt', {
      sendMessage: (extId, msg) => ipcRenderer.invoke('ext-external-send', { extId, msg }).then((r) => {
        if (!r || !r.ok) return Promise.reject(new Error((r && r.error) || 'Could not establish connection. Receiving end does not exist.'));
        return { noResponse: !r.responded, value: r.response };
      }),
      connect: (extId, name) => ipcRenderer.invoke('ext-external-connect', { extId, name }).then((r) => {
        if (!r || !r.ok) return r || { ok: false };
        pagePorts.set(r.portId, { msgL: [], discL: [] });
        return r;
      }),
      portListen: (portId, kind, cb) => {
        const st = pagePorts.get(portId);
        if (!st || typeof cb !== 'function') return;
        (kind === 'disconnect' ? st.discL : st.msgL).push(cb);
      },
      portPost: (portId, msg) => {
        if (!pagePorts.has(portId)) return;
        ipcRenderer.invoke('ext-external-port-post', { portId, from: 'page', msg }).catch(() => {});
      },
      portDisconnect: (portId) => {
        if (!pagePorts.has(portId)) return;
        pagePorts.delete(portId);
        ipcRenderer.invoke('ext-external-port-disconnect', { portId, from: 'page' }).catch(() => {});
      },
      onMessage: (cb) => { if (typeof cb === 'function') pageMsgL.push(cb); },
    });
    // The chrome.runtime graft itself runs from the main process at
    // dom-ready (world 0 guaranteed); this preload only exposes the bridge.
  }
}
