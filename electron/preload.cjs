const { contextBridge, ipcRenderer } = require('electron')

// Bridge used by src/lib/desktopAuth.ts
contextBridge.exposeInMainWorld('desktop', {
  printRecipe: html => ipcRenderer.invoke('recipe:print', html),
  getToken: (options) => ipcRenderer.invoke('auth:getToken', options),
  signOut: (provider) => ipcRenderer.invoke('auth:signOut', provider),
})
