'use strict';

const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const CLI_ENTRY = path.join(REPO_ROOT, 'src', 'cli', 'cli.ts');
const DEFAULT_PORT = Number(process.env.CODEGRAPH_PORT || 4173);
const DEFAULT_HOST = '127.0.0.1';

let serverProcess = null;
let mainWindow = null;

async function waitForHealth(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return true;
    } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`CodeGraph Observatory server did not respond at ${url}`);
}

function startLocalObservatoryServer(port) {
  const dbPath = process.env.CODEGRAPH_DB || path.join(app.getPath('userData'), 'codegraph.db');
  const nodeBin = process.versions.electron ? 'node' : process.execPath;
  const child = spawn(nodeBin, [CLI_ENTRY, 'serve', '--port', String(port), '--host', DEFAULT_HOST, '--db', dbPath], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });
  child.stdout.on('data', (d) => process.stdout.write(`[observatory] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[observatory:err] ${d}`));
  return child;
}

async function createMainWindow() {
  const url = `http://${DEFAULT_HOST}:${DEFAULT_PORT}`;
  serverProcess = startLocalObservatoryServer(DEFAULT_PORT);
  await waitForHealth(url);

  mainWindow = new BrowserWindow({
    width: 1420,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'CodeGraph Observatory',
    backgroundColor: '#090d1a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl.startsWith('http://127.0.0.1:') || targetUrl.startsWith('http://localhost:')) return { action: 'allow' };
    shell.openExternal(targetUrl);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(url);
  mainWindow.on('closed', () => { mainWindow = null; });
}

function stopServerProcess() {
  if (serverProcess && !serverProcess.killed) {
    serverProcess.kill('SIGTERM');
    serverProcess = null;
  }
}

ipcMain.handle('codegraph:get-runtime-info', () => ({
  platform: process.platform,
  electronVersion: process.versions.electron || null,
  nodeVersion: process.versions.node,
  serverUrl: `http://${DEFAULT_HOST}:${DEFAULT_PORT}`,
}));

ipcMain.handle('codegraph:open-external', (_event, targetUrl) =>
  typeof targetUrl === 'string' && /^https?:\/\//i.test(targetUrl) ? shell.openExternal(targetUrl) : false,
);

app.whenReady().then(() => {
  createMainWindow().catch((err) => {
    process.stderr.write(`Failed to start Observatory Desktop: ${err.message}\n`);
    stopServerProcess();
    app.quit();
  });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow().catch(() => {}); });
});

app.on('before-quit', stopServerProcess);
app.on('window-all-closed', () => { stopServerProcess(); if (process.platform !== 'darwin') app.quit(); });
