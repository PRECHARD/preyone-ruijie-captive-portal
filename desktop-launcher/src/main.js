const { app, BrowserWindow, ipcMain, shell, Menu, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');

const APPS = {
  pos: {
    id: 'pos',
    name: 'Preyone POS',
    url: process.env.PREYONE_POS_URL || 'https://pos.preyone.com',
  },
  invoice: {
    id: 'invoice',
    name: 'Preyone Invoice',
    url: process.env.PREYONE_INVOICE_URL || 'https://invoice.preyone.com',
  },
};

function configPath() {
  return path.join(app.getPath('userData'), 'launcher-config.json');
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8'));
  } catch {
    return {};
  }
}

function writeConfig(next) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2));
}

let mainWindow;

function showChooser() {
  if (mainWindow) mainWindow.loadFile(path.join(__dirname, 'launcher.html'));
}

function createWindow(startAppId) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 980,
    minHeight: 700,
    backgroundColor: '#0b1116',
    title: 'Preyone Launcher',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const menu = Menu.buildFromTemplate([
    {
      label: 'Preyone',
      submenu: [
        {
          label: 'Switch App / Launcher',
          accelerator: 'CommandOrControl+Shift+L',
          click: () => showChooser(),
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  if (startAppId && APPS[startAppId]) {
    mainWindow.loadURL(APPS[startAppId].url);
  } else {
    showChooser();
  }
}

app.whenReady().then(() => {
  const config = readConfig();
  const remember = config.rememberChoice === true;
  const lastApp = typeof config.lastApp === 'string' ? config.lastApp : null;
  createWindow(remember && lastApp ? lastApp : null);

  globalShortcut.register('CommandOrControl+Shift+L', () => {
    showChooser();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(null);
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('launcher:get-state', () => {
  const config = readConfig();
  return { apps: APPS, config };
});

ipcMain.handle('launcher:open-app', (_event, payload) => {
  const appId = payload && payload.appId;
  const remember = !!(payload && payload.remember);
  const target = APPS[appId];
  if (!target) throw new Error('Unknown app');

  const next = { ...readConfig(), lastApp: appId, rememberChoice: remember };
  writeConfig(next);

  if (mainWindow) mainWindow.loadURL(target.url);
  return { ok: true };
});

ipcMain.handle('launcher:show-chooser', () => {
  showChooser();
  return { ok: true };
});

ipcMain.handle('launcher:clear-choice', () => {
  const next = { ...readConfig() };
  delete next.lastApp;
  next.rememberChoice = false;
  writeConfig(next);
  return { ok: true };
});
