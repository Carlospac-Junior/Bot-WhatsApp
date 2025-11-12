const path = require('path');
const express = require('express');
const bodyParser = require('body-parser');
const { Client, LocalAuth } = require('whatsapp-web.js');
const fs = require('fs');
const qrcode = require('qrcode');

// Detecta se está rodando dentro do Electron
let userDataPath = __dirname;
try {
  const electron = require('electron');
  userDataPath = (electron.app || electron.remote.app).getPath('userData');
} catch (e) {
  // Não está rodando no Electron, usa __dirname
}

// Garante que os diretórios necessários existem no local correto
const requiredDirs = [path.join(userDataPath, 'uploads'), path.join(userDataPath, 'data')];
requiredDirs.forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});
const app = express();


app.use(bodyParser.json());
app.use(express.static(path.join(__dirname)));

// multer for file uploads
const multer = require('multer');
const upload = multer({ dest: path.join(userDataPath, 'uploads/') });
const xlsx = require('xlsx');

// WhatsApp client (we initialize in a function so we can re-create it on logout)
let client = null;
let isReady = false;
let lastQrDataUrl = null;
const authPath = path.join(__dirname, 'wwebjs_auth');

// Try to use a stable Chrome/Chromium executable to avoid Puppeteer crashes
function resolveChromeExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    // Windows default paths
    'C\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',
    'C\\\\\Program Files\\\\\Google\\\\\Chrome\\\\\Application\\\\\chrome.exe', // escape fallback
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    // Edge (Chromium) as a fallback
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ];
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch (_) {}
  }
  return null; // let puppeteer pick its bundled Chromium if available
}

const chromeExecutable = resolveChromeExecutable();

function initClient() {
  if (client) {
    try { client.destroy && client.destroy(); } catch (e) { /* ignore */ }
  }

  client = new Client({
    authStrategy: new LocalAuth({
      dataPath: authPath
    }),
    puppeteer: {
      // On some Windows environments headless can cause premature page close.
      // Start non-headless for stability; you can switch back to true later.
  headless: true,
      executablePath: chromeExecutable || undefined,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-gpu',
        '--disable-extensions',
        '--no-first-run',
        '--no-zygote',
        '--window-size=1280,800'
      ]
    }
  });
  isReady = false;
  lastQrDataUrl = null;

  client.on('qr', qr => {
    qrcode.toDataURL(qr).then(url => {
      lastQrDataUrl = url;
      console.log('QR code available (GET /qr)');
    }).catch(err => console.error('Erro gerando QR code:', err));
  });

  client.on('ready', () => {
    isReady = true;
    console.log('WhatsApp client ready');
  });

  client.on('auth_failure', msg => {
    console.error('Auth failure:', msg);
    isReady = false;
  });

  client.on('disconnected', reason => {
    console.log('WhatsApp client disconnected:', reason);
    isReady = false;
  });

  client.initialize();
}

// start the first client
initClient();

// In-memory schedule storage
const schedules = new Map(); // key -> { intervalId, numbers:[], message, minutes, active }

// Configuração de código de país padrão (ex: Brasil 55). Pode alterar via env: DEFAULT_COUNTRY_CODE=55
const DEFAULT_COUNTRY_CODE = process.env.DEFAULT_COUNTRY_CODE || '55';

// recipients list: Map number -> { number, tags: [] }
const recipients = new Map();
// persistence paths
const dataDir = path.join(__dirname, 'data');
const recipientsFile = path.join(dataDir, 'recipients.json');
const historyFile = path.join(dataDir, 'history.json');

// history in-memory
let history = [];

// --- SSE (Server-Sent Events) infra ---
const sseClients = new Set();
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch (_) { /* ignore broken client */ }
  }
}

function loadHistoryFromDisk() {
  try {
    if (!fs.existsSync(historyFile)) return;
    const raw = fs.readFileSync(historyFile, 'utf8');
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) history = arr;
    console.log('History loaded:', history.length);
  } catch (e) {
    console.warn('Erro carregando history do disco', e);
  }
}

function saveHistoryToDisk() {
  try {
    ensureDataDir();
    fs.writeFileSync(historyFile, JSON.stringify(history, null, 2), 'utf8');
  } catch (e) {
    console.warn('Erro salvando history no disco', e);
  }
}

function appendHistory(entries) {
  if (!Array.isArray(entries)) entries = [entries];
  history.push(...entries);
  saveHistoryToDisk();
  broadcast('history', { action: 'append', items: entries });
}

function ensureDataDir() {
  try {
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  } catch (e) {
    console.warn('Erro criando data dir', e);
  }
}

function loadRecipientsFromDisk() {
  try {
    if (!fs.existsSync(recipientsFile)) return;
    const raw = fs.readFileSync(recipientsFile, 'utf8');
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      arr.forEach(r => {
        if (r && r.number) recipients.set(String(r.number), { number: String(r.number), tags: Array.isArray(r.tags) ? r.tags : [], name: r.name || null });
      });
    }
    console.log('Recipients loaded:', recipients.size);
  } catch (e) {
    console.warn('Erro carregando recipients do disco', e);
  }
}

function saveRecipientsToDisk() {
  try {
    ensureDataDir();
    const arr = Array.from(recipients.values());
    fs.writeFileSync(recipientsFile, JSON.stringify(arr, null, 2), 'utf8');
  } catch (e) {
    console.warn('Erro salvando recipients no disco', e);
  }
}

// helper to send message to multiple numbers
async function sendToNumbers(numbers, message, context = {}) {
  const results = [];
  const entries = [];
  for (const num of numbers) {
    const chatId = `${num}@c.us`;
    try {
      const r = await client.sendMessage(chatId, message);
      results.push({ number: num, ok: true, result: r });
      const rec = recipients.get(String(num));
      entries.push({
        scheduleId: context.scheduleId || null,
        timestamp: new Date().toISOString(),
        number: num,
        name: rec ? rec.name : null,
        tags: rec ? rec.tags : [],
        message,
        ok: true,
        error: null
      });
    } catch (err) {
      console.error('Erro enviando para', num, err);
      results.push({ number: num, ok: false, error: err.toString() });
      const rec = recipients.get(String(num));
      entries.push({
        scheduleId: context.scheduleId || null,
        timestamp: new Date().toISOString(),
        number: num,
        name: rec ? rec.name : null,
        tags: rec ? rec.tags : [],
        message,
        ok: false,
        error: err.toString()
      });
    }
  }
  if (entries.length) appendHistory(entries);
  return results;
}

function normalizeNumber(number) {
  // mantém somente dígitos
  let digits = (number || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  // se já começa com o código de país (ex: 55...) e tamanho > 11 assume completo
  if (digits.length > 11 && digits.startsWith(DEFAULT_COUNTRY_CODE)) return digits;
  // se é número internacional (mais de 11 dígitos) retorna como está
  if (digits.length > 11) return digits;
  // se tem 10 ou 11 dígitos (DDD + número) prefixa o código do país
  if (digits.length === 10 || digits.length === 11) return DEFAULT_COUNTRY_CODE + digits;
  // se tem 8 ou 9 (sem DDD) não tentamos adivinhar -> retorna como está
  return digits;
}

app.get('/qr', (req, res) => {
  if (!lastQrDataUrl) return res.status(404).json({ error: 'QR not available yet' });
  res.json({ qr: lastQrDataUrl });
});

app.get('/status', (req, res) => {
  res.json({ ready: isReady });
});

app.post('/send', async (req, res) => {
  const { number, numbers, message, tag, name } = req.body;
  if ((!number && !numbers && !tag && !name) || !message) return res.status(400).json({ error: 'number(s)/tag/name and message required' });

  let list = [];
  if (name) {
    const q = String(name).toLowerCase();
    for (const r of recipients.values()) {
      if (r.name && String(r.name).toLowerCase().includes(q)) list.push(r.number);
    }
  } else if (tag) {
    // find recipients with this tag
    for (const r of recipients.values()) {
      if (Array.isArray(r.tags) && r.tags.includes(tag)) list.push(r.number);
    }
  } else if (numbers && Array.isArray(numbers) && numbers.length) {
    list = numbers.map(n => normalizeNumber(n));
  } else if (number) {
    list = [normalizeNumber(number)];
  }

  try {
    const results = await sendToNumbers(list, message, { scheduleId: null });
    res.json({ ok: true, results });
  } catch (err) {
    console.error('Erro enviando mensagem:', err);
    res.status(500).json({ ok: false, error: err.toString() });
  }
});

app.post('/schedule', (req, res) => {
  const { numbers, message, minutes, id, tag, name } = req.body;
  if ((!numbers && !tag && !name) || !message || !minutes) return res.status(400).json({ error: 'numbers/tag/name, message and minutes are required' });
  let normalizedList = [];
  if (name) {
    const q = String(name).toLowerCase();
    for (const r of recipients.values()) if (r.name && String(r.name).toLowerCase().includes(q)) normalizedList.push(r.number);
  } else if (tag) {
    for (const r of recipients.values()) if (Array.isArray(r.tags) && r.tags.includes(tag)) normalizedList.push(r.number);
  } else {
    normalizedList = numbers.map(n => normalizeNumber(n));
  }
  const scheduleId = id || `sched_${Date.now()}`;
  const ms = Math.max(1, Number(minutes)) * 60 * 1000;

  if (schedules.has(scheduleId)) {
    return res.status(400).json({ error: 'Schedule with this id already exists' });
  }
  const scheduleObj = { timeoutId: null, numbers: normalizedList, message, minutes, active: true, all: !!req.body.all, nextIndex: 0, completed: false };
  broadcast('schedule', { action: 'created', id: scheduleId, message, minutes, count: scheduleObj.numbers.length });

  const runOnce = async () => {
    try {
      if (scheduleObj.completed || !scheduleObj.active) return;
      const targetNumbers = scheduleObj.all ? Array.from(recipients.keys()) : (scheduleObj.numbers || []);
      if (!targetNumbers || targetNumbers.length === 0) {
        scheduleObj.completed = true;
        scheduleObj.active = false;
        return;
      }
      if (scheduleObj.nextIndex >= targetNumbers.length) {
        scheduleObj.completed = true;
        scheduleObj.active = false;
        broadcast('schedule', { action: 'completed', id: scheduleId });
        return;
      }
      const num = targetNumbers[scheduleObj.nextIndex];
      scheduleObj.nextIndex += 1;
      await sendToNumbers([num], message, { scheduleId });
      broadcast('schedule', { action: 'progress', id: scheduleId, nextIndex: scheduleObj.nextIndex });
      if (scheduleObj.nextIndex >= targetNumbers.length) {
        scheduleObj.completed = true;
        scheduleObj.active = false;
        broadcast('schedule', { action: 'completed', id: scheduleId });
        return;
      }
      // agenda o próximo disparo
      scheduleObj.timeoutId = setTimeout(runOnce, ms);
    } catch (err) {
      console.error('Erro ao enviar mensagem agendada:', err);
      // em caso de erro ainda agenda novamente para não travar totalmente
      if (!scheduleObj.completed && scheduleObj.active) {
        scheduleObj.timeoutId = setTimeout(runOnce, ms);
      }
    }
  };

  // inicia primeira execução imediatamente
  runOnce();
  schedules.set(scheduleId, scheduleObj);
  res.json({ ok: true, scheduleId });
});

app.post('/unschedule', (req, res) => {
  const { scheduleId } = req.body;
  if (!scheduleId) return res.status(400).json({ error: 'scheduleId required' });
  const item = schedules.get(scheduleId);
  if (!item) return res.status(404).json({ error: 'Schedule not found' });
  if (item.timeoutId) clearTimeout(item.timeoutId);
  schedules.delete(scheduleId);
  res.json({ ok: true });
  broadcast('schedule', { action: 'deleted', id: scheduleId });
});

// pause a schedule (stop sending temporarily)
app.post('/schedule/pause', (req, res) => {
  const { scheduleId } = req.body;
  if (!scheduleId) return res.status(400).json({ error: 'scheduleId required' });
  const item = schedules.get(scheduleId);
  if (!item) return res.status(404).json({ error: 'Schedule not found' });
  if (!item.active) return res.status(400).json({ error: 'Schedule already paused' });
  if (item.timeoutId) clearTimeout(item.timeoutId);
  item.active = false;
  item.timeoutId = null;
  schedules.set(scheduleId, item);
  res.json({ ok: true });
  broadcast('schedule', { action: 'paused', id: scheduleId });
});

// resume a paused schedule
app.post('/schedule/resume', (req, res) => {
  const { scheduleId } = req.body;
  if (!scheduleId) return res.status(400).json({ error: 'scheduleId required' });
  const item = schedules.get(scheduleId);
  if (!item) return res.status(404).json({ error: 'Schedule not found' });
  if (item.completed) return res.status(400).json({ error: 'Schedule already completed' });
  if (item.active) return res.status(400).json({ error: 'Schedule already active' });
  const ms = Math.max(1, Number(item.minutes)) * 60 * 1000;
  item.active = true;
  const resumeRun = async () => {
    try {
      if (item.completed || !item.active) return;
      const targetNumbers = item.all ? Array.from(recipients.keys()) : (item.numbers || []);
      if (!targetNumbers || targetNumbers.length === 0) { item.completed = true; item.active = false; return; }
      if (item.nextIndex >= targetNumbers.length) { item.completed = true; item.active = false; return; }
      const num = targetNumbers[item.nextIndex];
      item.nextIndex += 1;
      await sendToNumbers([num], item.message, { scheduleId });
      if (item.nextIndex >= targetNumbers.length) { item.completed = true; item.active = false; return; }
      item.timeoutId = setTimeout(resumeRun, ms);
    } catch (err) {
      console.error('Erro ao enviar mensagem agendada:', err);
      if (!item.completed && item.active) item.timeoutId = setTimeout(resumeRun, ms);
    }
  };
  resumeRun();
  schedules.set(scheduleId, item);
  res.json({ ok: true });
  broadcast('schedule', { action: 'resumed', id: scheduleId });
});

// recipients management
app.get('/recipients', (req, res) => {
  const { tag, name } = req.query;
  const out = [];
  for (const r of recipients.values()) {
    if (tag && !(Array.isArray(r.tags) && r.tags.includes(tag))) continue;
    if (name && !(r.name && String(r.name).toLowerCase().includes(String(name).toLowerCase()))) continue;
    out.push(r);
  }
  res.json({ recipients: out });
});

app.post('/recipients', (req, res) => {
  const { number, tags, name } = req.body;
  if (!number) return res.status(400).json({ error: 'number required' });
  const normalized = normalizeNumber(number);
  const tagList = Array.isArray(tags) ? tags.map(t => String(t)) : [];
  const nm = name ? String(name) : null;
  const recipient = { number: normalized, tags: tagList, name: nm };
  recipients.set(normalized, recipient);
  saveRecipientsToDisk();
  res.json({ ok: true, recipient });
  broadcast('recipients', { action: 'upsert', recipient });
});

app.delete('/recipients', (req, res) => {
  const { number } = req.body;
  if (!number) return res.status(400).json({ error: 'number required' });
  const normalized = normalizeNumber(number);
  recipients.delete(normalized);
  saveRecipientsToDisk();
  res.json({ ok: true });
  broadcast('recipients', { action: 'delete', number: normalized });
});

// import recipients from an uploaded Excel/CSV file
// expected columns: number, name (optional), tags (comma separated optional)
app.post('/import', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'file required' });
    const workbook = xlsx.readFile(req.file.path);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const rows = xlsx.utils.sheet_to_json(sheet, { defval: '' });
    let added = 0;
    rows.forEach(row => {
      const number = row.number || row.Number || row.NUMBER || row.phone || row.Phone || row.PHONE;
      const name = row.name || row.Name || '';
      const tagsRaw = row.tags || row.Tags || '';
      if (!number) return;
      const normalized = normalizeNumber(String(number));
      const tags = String(tagsRaw).split(',').map(t => t.trim()).filter(Boolean);
      recipients.set(normalized, { number: normalized, name: name ? String(name) : null, tags });
      added++;
    });
    // remove uploaded file
    try { fs.unlinkSync(req.file.path); } catch (e) {}
    res.json({ ok: true, added });
    broadcast('recipients', { action: 'bulkAdd', added });
  } catch (e) {
    console.error('Erro importando planilha', e);
    res.status(500).json({ error: e.toString() });
  }
});

// clear all recipients
app.post('/recipients/clear', (req, res) => {
  recipients.clear();
  saveRecipientsToDisk();
  res.json({ ok: true });
  broadcast('recipients', { action: 'clear' });
});

// load recipients and history at startup
loadRecipientsFromDisk();
loadHistoryFromDisk();

// history endpoints
app.get('/history', (req, res) => {
  const { limit } = req.query;
  const l = limit ? Math.max(1, Math.min(1000, Number(limit))) : 200;
  res.json({ history: history.slice(-l) });
});

app.post('/history/clear', (req, res) => {
  history = [];
  saveHistoryToDisk();
  res.json({ ok: true });
  broadcast('history', { action: 'clear' });
});

app.get('/schedules', (req, res) => {
  const out = [];
  for (const [id, item] of schedules.entries()) {
    out.push({ id, numbers: item.numbers, message: item.message, minutes: item.minutes, active: !!item.active, completed: !!item.completed, nextIndex: typeof item.nextIndex === 'number' ? item.nextIndex : 0 });
  }
  res.json({ schedules: out });
});

// logout endpoint
// Envie { reconnect:true } no body para já iniciar novo client e gerar novo QR.
app.post('/logout', async (req, res) => {
  const { reconnect } = req.body || {};
  try {
    if (client) {
      if (client.destroy) {
        try { await client.destroy(); } catch (e) { console.warn('Erro em destroy()', e); }
      }
    }
  } catch (e) {
    console.warn('Erro ao destruir client:', e);
  }
  client = null;
  isReady = false;
  lastQrDataUrl = null;
  broadcast('status', { ready: false });
  // remove auth to forçar novo QR (sessão expira)
  try {
    if (fs.existsSync(authPath)) {
      fs.rmSync(authPath, { recursive: true, force: true });
      console.log('Auth folder removed:', authPath);
    }
  } catch (e) {
    console.warn('Erro ao remover pasta de auth:', e);
  }
  if (reconnect) {
    initClient();
    return res.json({ ok: true, message: 'Sessão encerrada. Novo QR será gerado.' });
  }
  res.json({ ok: true, message: 'Sessão encerrada. Envie POST /logout {"reconnect":true} para gerar novo QR.' });
});

const net = require('net');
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

getAvailablePort(3000, 20).then((PORT) => {
  app.listen(PORT, () => console.log(`Server listening on http://localhost:${PORT}`));
});

// SSE endpoint
app.get('/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders && res.flushHeaders();
  sseClients.add(res);
  // estado inicial
  res.write(`event: init\ndata: ${JSON.stringify({
    schedules: Array.from(schedules.entries()).map(([id, s]) => ({ id, nextIndex: s.nextIndex, active: s.active, completed: s.completed, minutes: s.minutes, message: s.message, numbers: s.numbers })),
    recipients: Array.from(recipients.values()),
    history: history.slice(-50)
  })}\n\n`);
  req.on('close', () => { sseClients.delete(res); });
});
