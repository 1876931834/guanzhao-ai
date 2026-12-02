import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('modelDockAccount', {
  info: () => ipcRenderer.invoke('model-dock:authenticate', 'info'),
  submit: (action: 'login' | 'register', username: string, password: string) =>
    ipcRenderer.invoke('model-dock:authenticate', action, username, password),
})
