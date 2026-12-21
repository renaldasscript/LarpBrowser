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
});
