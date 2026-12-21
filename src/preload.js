'use strict';
const { contextBridge, ipcRenderer } = require('electron');
let version = '1.5.1';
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
  bgSaveFile: (payload) => ipcRenderer.invoke('bg-save-file', payload),
  syncConfig: (cfg) => ipcRenderer.send('sync-config', cfg),
  clearData: () => ipcRenderer.invoke('clear-data'),
  onShortcut: on('shortcut'),
  onOpenTab: on('open-tab'),
  onDownload: on('download'),
  onWindowState: on('window-state'),
});
