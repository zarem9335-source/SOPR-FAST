import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('soprAPI', {
  windowControl: (action: 'minimize' | 'close' | 'tray') => ipcRenderer.invoke('window:control', action),
  getHWID: () => ipcRenderer.invoke('core:getHWID'),
  activateLicense: (apiBaseUrl: string, licenseKey: string) =>
    ipcRenderer.invoke('license:activate', { apiBaseUrl, licenseKey }),
  heartbeat: (apiBaseUrl: string, licenseKey: string, activeNodeId?: number, activeGame?: string) =>
    ipcRenderer.invoke('license:heartbeat', { apiBaseUrl, licenseKey, activeNodeId, activeGame }),
  boostConnect: (params: {
    apiBaseUrl: string;
    licenseKey: string;
    nodeId: number;
    targetExes: string[];
    fullTunnel: boolean;
  }) => ipcRenderer.invoke('tunnel:boost', params),
  boostDisconnect: () => ipcRenderer.invoke('tunnel:stop'),
  tunnelStatus: () => ipcRenderer.invoke('tunnel:status'),
  probeNodes: (hosts: string[]) => ipcRenderer.invoke('core:probeNodes', hosts),
  scanInstalledGames: (executables: string[]) => ipcRenderer.invoke('core:scanGames', executables),
  pickCustomExe: () => ipcRenderer.invoke('dialog:pickExe'),
  resetNetwork: () => ipcRenderer.invoke('core:resetNetwork'),
  setAutoLaunch: (enable: boolean) => ipcRenderer.invoke('settings:autoLaunch', enable),
  checkUpdate: (apiBaseUrl: string) => ipcRenderer.invoke('updater:check', apiBaseUrl),
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
});
