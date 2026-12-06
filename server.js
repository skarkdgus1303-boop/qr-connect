
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const DATA_DIR = process.env.DATA_DIR || '/var/data';
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  console.error('기존 ADMIN_PASSWORD 환경변수를 확인하세요.');
  process.exit(1);
}

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const USERS_FILE = path.join(DATA_DIR, 'users.json');
const FILES_FILE = path.join(DATA_DIR, 'files.json');
const SECRET_FILE = path.join(DATA_DIR, '.session-secret');

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function saveJSON(file, data) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data, null, 2));
  fs.renameSync(temp, file);
}

function getSecret() {
  if (fs.existsSync(SECRET_FILE)) {
    return fs.readFileSync(SECRET_FILE, 'utf8');
  }
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 });
  return secret;
}

let users = readJSON(USERS_FILE, []);
let files = readJSON(FILES_FILE, []);

function saveUsers() {
  saveJSON(USERS_FILE, users);
}

function saveFiles() {
  saveJSON(FILES_FILE, files);
}

app.set('trust proxy', 1);
app.use(express.json({ limit: '20kb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(session({
  name: 'qrconnect.sid',
  secret: getSecret(),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 12
  }
}));

function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: '로그인이 필요합니다.' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'admin') {
    return res.status(403).json({ error: '관리자 권한이 필요합니다.' });
  }
  next();
}

function safeName(name) {
  return path.basename(String(name || 'file'))
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .slice(0, 120) || 'file';
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => cb(null, crypto.randomUUID())
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }
});

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

app.get('/', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/visit', (req, res) => {
  res.redirect('/');
});

app.get('/visit.html', (req, res) => {
  res.redirect('/');
});

app.get('/admin.html', (req, res) => {
  res.redirect('/admin');
});

app.post('/api/login/admin', (req, res) => {
  const password = String(req.body?.password || '');

  const a = Buffer.from(password);
  const b = Buffer.from(ADMIN_PASSWORD);

  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: '관리자 비밀번호가 올바르지 않습니다.' });
  }

  req.session.user = { role: 'admin', username: 'admin' };
  res.json({ ok: true, role: 'admin' });
});

app.post('/api/login/visitor', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  const user = users.find(item => item.username === username);

  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
  }

  req.session.user = { role: 'visitor', username };
  res.json({ ok: true, role: 'visitor' });
});

app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.session.user || null });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('qrconnect.sid');
    res.json({ ok: true });
  });
});

app.get('/api/files', requireLogin, (req, res) => {
  res.json(files.map(file => ({
    id: file.id,
    name: file.name,
    size: file.size,
    uploadedAt: file.uploadedAt
  })));
});

app.get('/api/files/:id/download', requireLogin, (req, res) => {
  const file = files.find(item => item.id === req.params.id);

  if (!file) {
    return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
  }

  const filePath = path.join(UPLOAD_DIR, file.storageName);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: '저장된 파일이 없습니다.' });
  }

  res.download(filePath, file.name);
});

app.post('/api/admin/files', requireAdmin, (req, res, next) => {
  upload.single('file')(req, res, err => {
    if (err) {
      return res.status(400).json({
        error: err.code === 'LIMIT_FILE_SIZE'
          ? '파일은 20MB 이하만 업로드할 수 있습니다.'
          : '파일 업로드에 실패했습니다.'
      });
    }

    if (!req.file) {
      return res.status(400).json({ error: '파일을 선택하세요.' });
    }

    const item = {
      id: crypto.randomUUID(),
      name: safeName(req.file.originalname),
      storageName: req.file.filename,
      size: req.file.size,
      uploadedAt: new Date().toISOString()
    };

    files.push(item);
    saveFiles();
    res.json({ ok: true, file: item });
  });
});

app.delete('/api/admin/files/:id', requireAdmin, (req, res) => {
  const index = files.findIndex(item => item.id === req.params.id);

  if (index === -1) {
    return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
  }

  const file = files[index];
  const filePath = path.join(UPLOAD_DIR, file.storageName);

  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  files.splice(index, 1);
  saveFiles();

  res.json({ ok: true });
});

app.get('/api/admin/users', requireAdmin, (req, res) => {
  res.json(users.map(user => ({
    username: user.username,
    createdAt: user.createdAt
  })));
});

app.post('/api/admin/users', requireAdmin, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!/^[a-zA-Z0-9_-]{3,30}$/.test(username)) {
    return res.status(400).json({
      error: '아이디는 영문, 숫자, _, - 조합 3~30자로 입력하세요.'
    });
  }

  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({
      error: '비밀번호는 8~128자로 입력하세요.'
    });
  }

  if (users.some(user => user.username === username)) {
    return res.status(409).json({ error: '이미 존재하는 아이디입니다.' });
  }

  const passwordHash = await bcrypt.hash(password, 12);

  users.push({
    username,
    passwordHash,
    createdAt: new Date().toISOString()
  });

  saveUsers();
  res.json({ ok: true });
});

app.patch('/api/admin/users/:username', requireAdmin, async (req, res) => {
  const user = users.find(item => item.username === req.params.username);

  if (!user) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  const password = String(req.body?.password || '');

  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({
      error: '비밀번호는 8~128자로 입력하세요.'
    });
  }

  user.passwordHash = await bcrypt.hash(password, 12);
  saveUsers();

  res.json({ ok: true });
});

app.delete('/api/admin/users/:username', requireAdmin, (req, res) => {
  const before = users.length;
  users = users.filter(item => item.username !== req.params.username);

  if (users.length === before) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  saveUsers();
  res.json({ ok: true });
});

app.use(express.static(PUBLIC_DIR, { index: false }));

app.use((err, req, res, next) => {
  console.error(err);
  if (!res.headersSent) {
    res.status(500).json({ error: '서버 내부 오류가 발생했습니다.' });
  }
});

serverStart();

function serverStart() {
  const http = require('http');
  http.createServer(app).listen(PORT, '0.0.0.0', () => {
    console.log(`QR CONNECT is listening on ${PORT}`);
  });
}
