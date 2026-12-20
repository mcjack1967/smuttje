const { contextBridge, ipcRenderer } = require('electron')

// Bridge used by src/lib/sync/desktopAuth.ts, sftp.ts, and networkPath.ts
contextBridge.exposeInMainWorld('desktop', {
  printRecipe: (html) => ipcRenderer.invoke('recipe:print', html),
  getToken: (options) => ipcRenderer.invoke('auth:getToken', options),
  signOut: (provider) => ipcRenderer.invoke('auth:signOut', provider),
  sftp: {
    savePassword: (password) => ipcRenderer.invoke('sftp:savePassword', password),
    hasPassword: () => ipcRenderer.invoke('sftp:hasPassword'),
    clearPassword: () => ipcRenderer.invoke('sftp:clearPassword'),
    test: (config) => ipcRenderer.invoke('sftp:test', config),
    list: (config) => ipcRenderer.invoke('sftp:list', config),
    mkdir: (config, relPath) => ipcRenderer.invoke('sftp:mkdir', config, relPath),
    read: (config, relPath) => ipcRenderer.invoke('sftp:read', config, relPath),
    write: (config, relPath, data) => ipcRenderer.invoke('sftp:write', config, relPath, data),
    remove: (config, relPath) => ipcRenderer.invoke('sftp:remove', config, relPath),
  },
  networkPath: {
    pickFolder: () => ipcRenderer.invoke('networkPath:pickFolder'),
    test: (rootPath) => ipcRenderer.invoke('networkPath:test', rootPath),
    list: (rootPath) => ipcRenderer.invoke('networkPath:list', rootPath),
    mkdir: (rootPath, relPath) => ipcRenderer.invoke('networkPath:mkdir', rootPath, relPath),
    read: (rootPath, relPath) => ipcRenderer.invoke('networkPath:read', rootPath, relPath),
    write: (rootPath, relPath, data) => ipcRenderer.invoke('networkPath:write', rootPath, relPath, data),
    remove: (rootPath, relPath) => ipcRenderer.invoke('networkPath:remove', rootPath, relPath),
  },
})
