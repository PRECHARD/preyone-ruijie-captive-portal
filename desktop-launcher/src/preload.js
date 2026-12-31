const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('preyoneLauncher', {
  getState: () => ipcRenderer.invoke('launcher:get-state'),
  openApp: (payload) => ipcRenderer.invoke('launcher:open-app', payload),
  showChooser: () => ipcRenderer.invoke('launcher:show-chooser'),
  clearChoice: () => ipcRenderer.invoke('launcher:clear-choice'),
});
