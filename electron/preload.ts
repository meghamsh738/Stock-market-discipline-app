import { contextBridge } from 'electron'

contextBridge.exposeInMainWorld('stockDisciplineDesktop', {
  platform: process.platform,
  electronVersion: process.versions.electron,
})

