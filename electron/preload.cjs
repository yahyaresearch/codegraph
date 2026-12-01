'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('codegraphDesktop', {
  getRuntimeInfo: () => ipcRenderer.invoke('codegraph:get-runtime-info'),
  openExternal: (url) => ipcRenderer.invoke('codegraph:open-external', url),
  isDesktopApp: true,
  platform: process.platform,
});
