const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');

app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 480, height: 640 });
  window.webContents.on('console-message', (event) => {
    if (event.message.startsWith('bench:')) process.stdout.write(`${event.message}\n`);
  });
  window.loadFile(join(__dirname, 'web/index.html'));
});
app.on('window-all-closed', () => app.quit());
