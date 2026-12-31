const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('preyoneLauncher', {
  getState: () => ipcRenderer.invoke('launcher:get-state'),
  openApp: (payload) => ipcRenderer.invoke('launcher:open-app', payload),
  showChooser: () => ipcRenderer.invoke('launcher:show-chooser'),
  showTerms: () => ipcRenderer.invoke('launcher:show-terms'),
  clearChoice: () => ipcRenderer.invoke('launcher:clear-choice'),
});
