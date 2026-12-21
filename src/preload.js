'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const on = (channel) => (callback) => {
  const listener = (_e, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
contextBridge.exposeInMainWorld('larp', {
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  setBlocker: (v) => ipcRenderer.send('set-blocker', v),
  setWebRtc: (v) => ipcRenderer.send('set-webrtc', v),
  setProxy: (s) => ipcRenderer.invoke('set-proxy', s),
  syncConfig: (cfg) => ipcRenderer.send('sync-config', cfg),
  clearData: () => ipcRenderer.invoke('clear-data'),
  onShortcut: on('shortcut'),
  onOpenTab: on('open-tab'),
  onDownload: on('download'),
  onWindowState: on('window-state'),
});
