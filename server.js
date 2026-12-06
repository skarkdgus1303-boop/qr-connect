const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'visits.json');

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  console.error('ADMIN_PASSWORD must be set and contain at least 12 characters.');
  process.exit(1);
}

app.set('trust proxy', 1);
app.use(express.json({ limit: '20kb' }));

function readVisits() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function writeVisits() {
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(visits.slice(-500), null, 2));
  } catch (err) {
    console.error('Could not save visit history:', err.message);
  }
}
let visits = readVisits().slice(-500);

function adminAuth(req, res, next) {
  const token = req.get('x-admin-password');
  if (!token || token !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: '관리자 인증이 필요합니다.' });
  }
  next();
}

app.get('/health', (req, res) => res.json({ ok: true }));

// QR destination page
app.get('/visit', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'visit.html'));
});

// Admin dashboard
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/qr', async (req, res) => {
  const url = `${req.protocol}://${req.get('host')}/visit`;
  try {
    const qr = await QRCode.toDataURL(url, {
      width: 420, margin: 2, errorCorrectionLevel: 'H',
      color: { dark: '#111827', light: '#ffffff' }
    });
    res.json({ url, qr });
  } catch (err) {
    res.status(500).json({ error: 'QR 코드를 만들지 못했습니다.' });
  }
});

app.post('/api/consent', (req, res) => {
  const body = req.body || {};
  if (body.consent !== true) {
    return res.status(400).json({ error: '동의가 확인되지 않았습니다.' });
  }

  const device = body.device || {};
  const clean = value => String(value || '알 수 없음').slice(0, 60);
  const row = {
    id: crypto.randomUUID(),
    device: clean(device.device),
    os: clean(device.os),
    browser: clean(device.browser),
    language: clean(device.language),
    screen: clean(device.screen),
    time: new Date().toISOString()
  };

  visits.push(row);
  visits = visits.slice(-500);
  writeVisits();

  io.to('admins').emit('new-visit', row);
  res.json({ ok: true });
});

app.get('/api/visits', adminAuth, (req, res) => {
  res.json(visits.slice().reverse());
});

app.delete('/api/visits', adminAuth, (req, res) => {
  visits = [];
  writeVisits();
  io.to('admins').emit('visits-cleared');
  res.json({ ok: true });
});

io.on('connection', socket => {
  socket.on('admin-auth', password => {
    if (typeof password === 'string' && password === ADMIN_PASSWORD) {
      socket.join('admins');
      socket.emit('admin-ready', visits.slice().reverse());
    } else {
      socket.emit('admin-denied');
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`QR CONNECT is listening on ${PORT}`);
});
