const { contextBridge, ipcRenderer } = require('electron')

// Bridge used by src/lib/desktopAuth.ts
contextBridge.exposeInMainWorld('desktop', {
  getToken: (options) => ipcRenderer.invoke('auth:getToken', options),
  signOut: () => ipcRenderer.invoke('auth:signOut'),
})
