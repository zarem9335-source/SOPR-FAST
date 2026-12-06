import { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, dialog, shell } from 'electron';
import * as path from 'path';
import * as net from 'net';
import { spawn, ChildProcess } from 'child_process';

const PIPE_PATH = '\\.\pipe\SoprFastCore';
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let coreProcess: ChildProcess | null = null;
let cachedHWID: string = '';

function startCoreService() {
  const binPath = app.isPackaged
    ? path.join(process.resourcesPath, 'bin', 'sopr-core.exe')
    : path.join(__dirname, '..', 'resources', 'sopr-core.exe');

  try {
    coreProcess = spawn(binPath, [], {
      windowsHide: true,
      stdio: 'ignore',
    });
    coreProcess.on('error', (err) => {
      console.error('[SOPR-MAIN] Core service spawn warning:', err.message);
    });
  } catch (e) {
    console.error('[SOPR-MAIN] Failed to launch sopr-core.exe:', e);
  }
}

function sendCoreCommand<T = any>(command: string, payload: any = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const client = net.connect(PIPE_PATH, () => {
      const req = JSON.stringify({
        id: Date.now().toString() + Math.random().toString(16).slice(2),
        command,
        payload,
      }) + '
';
      client.write(req);
    });

    let buffer = '';
    client.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (buffer.includes('
')) {
        client.end();
        try {
          const parsed = JSON.parse(buffer.trim());
          if (!parsed.success) {
            reject(new Error(parsed.error || 'Core engine error'));
          } else {
            resolve(parsed.data as T);
          }
        } catch (err) {
          reject(err);
        }
      }
    });

    client.on('error', (err) => {
      reject(new Error(`SOPR Core Service unreachable (${err.message}). Ensure SOPR FAST runs as Administrator.`));
    });
  });
}

async function resolveHWID(): Promise<string> {
  if (cachedHWID) return cachedHWID;
  const res = await sendCoreCommand<{ hwid: string }>('GET_HWID');
  cachedHWID = res.hwid;
  return cachedHWID;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 720,
    minWidth: 1024,
    minHeight: 680,
    frame: false,
    backgroundColor: '#080A0F',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
    },
  });

  if (app.isPackaged) {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  } else {
    mainWindow.loadURL('http://localhost:5173');
  }
}

function createTray() {
  const icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Open SOPR FAST', click: () => mainWindow?.show() },
    {
      label: 'Disconnect Boost',
      click: async () => {
        await sendCoreCommand('DISCONNECT_TUNNEL').catch(() => {});
      },
    },
    { type: 'separator' },
    {
      label: 'Quit SOPR FAST',
      click: async () => {
        await sendCoreCommand('DISCONNECT_TUNNEL').catch(() => {});
        coreProcess?.kill();
        app.exit(0);
      },
    },
  ]);
  tray.setToolTip('SOPR FAST — Gaming Network Booster');
  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => mainWindow?.show());
}

app.whenReady().then(() => {
  startCoreService();
  createWindow();
  createTray();

  ipcMain.handle('window:control', (_e, action: string) => {
    if (!mainWindow) return;
    if (action === 'minimize') mainWindow.minimize();
    if (action === 'tray') mainWindow.hide();
    if (action === 'close') {
      sendCoreCommand('DISCONNECT_TUNNEL').finally(() => {
        coreProcess?.kill();
        app.quit();
      });
    }
  });

  ipcMain.handle('core:getHWID', () => resolveHWID());

  ipcMain.handle('license:activate', async (_e, { apiBaseUrl, licenseKey }) => {
    const hwid = await resolveHWID();
    const res = await fetch(`${apiBaseUrl}/api/client/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        license_key: licenseKey,
        hwid,
        client_version: app.getVersion(),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'License activation failed');
    return { ...data, hwid };
  });

  ipcMain.handle('license:heartbeat', async (_e, { apiBaseUrl, licenseKey, activeNodeId, activeGame }) => {
    const hwid = await resolveHWID();
    const res = await fetch(`${apiBaseUrl}/api/client/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        license_key: licenseKey,
        hwid,
        active_node_id: activeNodeId,
        active_game: activeGame,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      await sendCoreCommand('DISCONNECT_TUNNEL').catch(() => {});
      throw new Error(data.detail || 'License invalid or expired');
    }
    return data;
  });

  // Zero-Leak Boost Provisioning:
  // 1. Generates an ephemeral random nonce inside Go Core Engine RAM
  // 2. Requests AES-256-GCM encrypted WireGuard payload from backend
  // 3. Passes encrypted envelope straight into Go Core Engine Named Pipe (decrypted strictly in RAM)
  ipcMain.handle('tunnel:boost', async (_e, { apiBaseUrl, licenseKey, nodeId, targetExes, fullTunnel }) => {
    const hwid = await resolveHWID();
    const { nonce } = await sendCoreCommand<{ nonce: string }>('GEN_NONCE');

    const res = await fetch(`${apiBaseUrl}/api/client/tunnel/provision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        license_key: licenseKey,
        hwid,
        node_id: nodeId,
        client_nonce: nonce,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Failed to provision encrypted tunnel');

    return await sendCoreCommand('CONNECT_TUNNEL', {
      envelope: data.envelope,
      license_key: licenseKey,
      hwid,
      client_nonce: nonce,
      target_exes: targetExes,
      full_tunnel: fullTunnel,
    });
  });

  ipcMain.handle('tunnel:stop', () => sendCoreCommand('DISCONNECT_TUNNEL'));
  ipcMain.handle('tunnel:status', () => sendCoreCommand('TUNNEL_STATUS'));
  ipcMain.handle('core:probeNodes', (_e, hosts: string[]) => sendCoreCommand('PROBE_NODES', { hosts }));
  ipcMain.handle('core:scanGames', (_e, executables: string[]) => sendCoreCommand('SCAN_GAMES', { executables }));
  ipcMain.handle('core:resetNetwork', () => sendCoreCommand('RESET_NETWORK'));

  ipcMain.handle('dialog:pickExe', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select Game Executable (.exe)',
      filters: [{ name: 'Windows Executable', extensions: ['exe'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const fullPath = result.filePaths[0];
    const exeName = path.basename(fullPath);
    return { fullPath, exeName };
  });

  ipcMain.handle('settings:autoLaunch', (_e, enable: boolean) => {
    app.setLoginItemSettings({ openAtLogin: enable });
    return true;
  });

  ipcMain.handle('updater:check', async (_e, apiBaseUrl: string) => {
    const res = await fetch(`${apiBaseUrl}/api/client/manifest.json`);
    const manifest = await res.json();
    return {
      currentVersion: app.getVersion(),
      ...manifest,
      updateAvailable: manifest.version !== app.getVersion(),
    };
  });

  ipcMain.handle('shell:openExternal', (_e, url: string) => shell.openExternal(url));
});

app.on('before-quit', async () => {
  await sendCoreCommand('DISCONNECT_TUNNEL').catch(() => {});
  coreProcess?.kill();
});
