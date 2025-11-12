const { app, BrowserWindow } = require('electron');
const path = require('path');
const child_process = require('child_process');
const net = require('net');

let mainWindow;
let serverProcess;

// Função para encontrar uma porta livre
function getAvailablePort(startPort = 3000, maxTries = 20) {
  return new Promise((resolve) => {
    let port = startPort;
    let tries = 0;
    const tryPort = () => {
      const tester = net.createServer()
        .once('error', () => {
          port++;
          tries++;
          if (tries < maxTries) tryPort();
          else resolve(startPort); // fallback para porta inicial
        })
        .once('listening', () => {
          tester.close(() => resolve(port));
        })
        .listen(port);
    };
    tryPort();
  });
}

async function createWindowWithServer() {
  try {
    console.log('Iniciando busca de porta disponível...');
    const PORT = await getAvailablePort(3000, 20);
    console.log('Porta escolhida para o servidor:', PORT);
    // Inicia o servidor passando a porta como argumento
    serverProcess = child_process.spawn('node', [path.join(__dirname, 'server.js'), PORT], {
      stdio: 'inherit',
      shell: true
    });
    serverProcess.on('error', (err) => {
      console.error('Erro ao iniciar server.js:', err);
    });
    serverProcess.on('exit', (code, signal) => {
      console.log(`server.js finalizado. Código: ${code}, Sinal: ${signal}`);
    });
    mainWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false,
        additionalArguments: [`--api-port=${PORT}`]
      }
    });
    mainWindow.on('closed', () => {
      console.log('Janela principal fechada.');
    });
    mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
      console.error('Falha ao carregar index.html:', errorCode, errorDescription);
    });
    mainWindow.loadFile('index.html').catch(err => {
      console.error('Erro ao carregar index.html:', err);
    });
    console.log('Janela Electron criada.');
  } catch (err) {
    console.error('Erro ao criar janela Electron:', err);
  }
}

app.whenReady().then(() => {
  createWindowWithServer();
});

app.on('window-all-closed', () => {
  if (serverProcess) serverProcess.kill();
  if (process.platform !== 'darwin') app.quit();
});