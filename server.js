const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'visits.json');

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  console.error('Set ADMIN_PASSWORD to a strong password of at least 12 characters.');
  process.exit(1);
}
app.use(express.json({limit:'20kb'}));
app.use(express.static(path.join(__dirname, 'public')));

function readVisits() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return []; }
}
function writeVisits(rows) {
  fs.mkdirSync(path.dirname(DATA_FILE), {recursive:true});
  fs.writeFileSync(DATA_FILE, JSON.stringify(rows.slice(-500), null, 2));
}
let visits = readVisits();
const sessions = new Map();

function adminAuth(req, res, next) {
  const token = req.headers['x-admin-password'];
  if (token !== ADMIN_PASSWORD) return res.status(401).json({error:'관리자 인증이 필요합니다.'});
  next();
}
app.get('/api/qr', async (req,res) => {
  const url = `${req.protocol}://${req.get('host')}/visit`;
  try { res.json({url, qr: await QRCode.toDataURL(url, {width:320, margin:2})}); }
  catch { res.status(500).json({error:'QR 생성 실패'}); }
});
app.post('/api/consent', (req,res) => {
  const {consent, device} = req.body || {};
  if (consent !== true) return res.status(400).json({error:'동의가 필요합니다.'});
  const safe = {
    device: String(device?.device || '알 수 없음').slice(0,40),
    os: String(device?.os || '알 수 없음').slice(0,40),
    browser: String(device?.browser || '알 수 없음').slice(0,60),
    language: String(device?.language || '알 수 없음').slice(0,20)
  };
  const id = require('crypto').randomUUID();
  const row = {id, ...safe, time: new Date().toISOString()};
  visits.push(row); visits = visits.slice(-500); writeVisits(visits);
  io.emit('new-visit', row);
  res.json({ok:true});
});
app.get('/api/visits', adminAuth, (req,res) => res.json(visits.slice().reverse()));
app.delete('/api/visits', adminAuth, (req,res) => {
  visits = []; writeVisits(visits); io.emit('visits-cleared'); res.json({ok:true});
});
io.on('connection', socket => {
  // Live updates are sent only to clients that have authenticated as admin.
  socket.on('admin-auth', password => {
    if (password === ADMIN_PASSWORD) {
      socket.join('admins');
      socket.emit('admin-ready', visits.slice().reverse());
    }
  });
});
io.on('new-visit', () => {});
// Broadcast visit events only to authenticated admin sockets.
const originalEmit = io.emit.bind(io);
io.emit = (event, data) => event === 'new-visit' ? io.to('admins').emit(event, data) : originalEmit(event, data);

server.listen(PORT, '0.0.0.0', () => console.log(`Listening on ${PORT}`));
app.get('/visit', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'visit.html'));
});
