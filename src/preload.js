'use strict';
const { contextBridge, ipcRenderer } = require('electron');
let version = '1.9.0';
try { version = require('../package.json').version || version; } catch { /* keep default */ }
const on = (channel) => (callback) => {
  const listener = (_e, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
contextBridge.exposeInMainWorld('larp', {
  version,
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  setBlocker: (v) => ipcRenderer.send('set-blocker', v),
  setWebRtc: (v) => ipcRenderer.send('set-webrtc', v),
  setProxy: (s) => ipcRenderer.invoke('set-proxy', s),
  setOpsec: (cfg) => ipcRenderer.send('set-opsec', cfg),
  vpnConnect: (profile) => ipcRenderer.invoke('vpn-connect', profile),
  vpnDisconnect: (name) => ipcRenderer.invoke('vpn-disconnect', name),
  vpnStatus: () => ipcRenderer.invoke('vpn-status'),
  proxyProbe: (rules) => ipcRenderer.invoke('proxy-probe', rules),
  torStart: () => ipcRenderer.invoke('tor-start'),
  torStop: () => ipcRenderer.invoke('tor-stop'),
  applyUpdate: () => ipcRenderer.invoke('apply-update'),
  getLatestTag: () => ipcRenderer.invoke('get-latest-tag'),
  onUpdateProgress: on('update-progress'),
  extList: () => ipcRenderer.invoke('ext-list'),
  extToggle: (id) => ipcRenderer.invoke('ext-toggle', id),
  extRemove: (id) => ipcRenderer.invoke('ext-remove', id),
  extInstallUrl: (url) => ipcRenderer.invoke('ext-install-url', url),
  extInstallFile: (payload) => ipcRenderer.invoke('ext-install-file', payload),
  extInstallStore: (id) => ipcRenderer.invoke('ext-install-store', id),
  onExtInstalled: on('ext-installed'),
  extOpenPopup: (id) => ipcRenderer.invoke('ext-open-popup', id),
  extOpenOptions: (id) => ipcRenderer.invoke('ext-open-options', id),
  extActionClick: (id) => ipcRenderer.invoke('ext-action-click', id),
  extSetActiveTab: (id) => ipcRenderer.invoke('ext-set-active-tab', id),
  extTabCreated: (payload) => ipcRenderer.invoke('ext-tab-created', payload),
  onOpenTabReq: on('open-tab-req'),
  onExtNotify: on('ext-notify'),
  onExtTabClose: on('ext-tab-close'),
  onExtTabUpdate: on('ext-tab-update'),
  bgSaveFile: (payload) => ipcRenderer.invoke('bg-save-file', payload),
  syncConfig: (cfg) => ipcRenderer.send('sync-config', cfg),
  clearData: () => ipcRenderer.invoke('clear-data'),
  onShortcut: on('shortcut'),
  onOpenTab: on('open-tab'),
  onDownload: on('download'),
  downloadsList: () => ipcRenderer.invoke('download-list'),
  downloadOpen: (id) => ipcRenderer.invoke('download-open', id),
  downloadShow: (id) => ipcRenderer.invoke('download-show', id),
  downloadRemove: (id) => ipcRenderer.invoke('download-remove', id),
  downloadClear: () => ipcRenderer.invoke('download-clear'),
  onDownloadEvent: on('download-event'),
  onZoomChanged: on('zoom-changed'),
  printTab: (tabId) => ipcRenderer.invoke('print-tab', tabId),
  onWindowState: on('window-state'),
});
