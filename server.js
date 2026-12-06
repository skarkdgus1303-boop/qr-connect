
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

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

if (!ADMIN_PASSWORD) {
  console.error('ADMIN_PASSWORD 환경변수가 설정되지 않았습니다.');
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
    return res.status(401).json({
      error: '로그인이 필요합니다.'
    });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'admin') {
    return res.status(403).json({
      error: '관리자 권한이 필요합니다.'
    });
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

// 관리자 로그인
app.post('/api/login/admin', (req, res) => {
  const password = String(req.body?.password ?? '');

  const a = Buffer.from(password);
  const b = Buffer.from(ADMIN_PASSWORD);

  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({
      error: '관리자 비밀번호가 올바르지 않습니다.'
    });
  }

  req.session.user = {
    role: 'admin',
    username: 'admin'
  };

  res.json({ ok: true, role: 'admin' });
});

// 방문자 로그인
app.post('/api/login/visitor', async (req, res) => {
  try {
    // trim() 사용 금지: 공백도 아이디의 일부
    const username = String(req.body?.username ?? '');
    const password = String(req.body?.password ?? '');

    if (username.length === 0) {
      return res.status(400).json({
        error: '아이디를 입력하세요.'
      });
    }

    const user = users.find(item => item.username === username);

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({
        error: '아이디 또는 비밀번호가 올바르지 않습니다.'
      });
    }

    req.session.user = {
      role: 'visitor',
      username
    };

    res.json({ ok: true, role: 'visitor' });

  } catch (error) {
    console.error('방문자 로그인 오류:', error);
    res.status(500).json({
      error: '로그인 중 서버 오류가 발생했습니다.'
    });
  }
});

// 로그인 상태 확인
app.get('/api/auth/me', (req, res) => {
  res.json({
    user: req.session.user || null
  });
});

// 로그아웃
app.post('/api/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('qrconnect.sid');
    res.json({ ok: true });
  });
});

// 파일 목록
app.get('/api/files', requireLogin, (req, res) => {
  res.json(files.map(file => ({
    id: file.id,
    name: file.name,
    size: file.size,
    uploadedAt: file.uploadedAt
  })));
});

// 파일 다운로드
app.get('/api/files/:id/download', requireLogin, (req, res) => {
  const file = files.find(item => item.id === req.params.id);

  if (!file) {
    return res.status(404).json({
      error: '파일을 찾을 수 없습니다.'
    });
  }

  const filePath = path.join(UPLOAD_DIR, file.storageName);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({
      error: '저장된 파일이 없습니다.'
    });
  }

  res.download(filePath, file.name);
});

// 파일 업로드
app.post('/api/admin/files', requireAdmin, (req, res) => {
  upload.single('file')(req, res, err => {
    if (err) {
      return res.status(400).json({
        error: err.code === 'LIMIT_FILE_SIZE'
          ? '파일은 20MB 이하만 업로드할 수 있습니다.'
          : '파일 업로드에 실패했습니다.'
      });
    }

    if (!req.file) {
      return res.status(400).json({
        error: '파일을 선택하세요.'
      });
    }

    try {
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

    } catch (error) {
      console.error('파일 저장 오류:', error);
      res.status(500).json({
        error: '파일 정보 저장에 실패했습니다.'
      });
    }
  });
});

// 파일 삭제
app.delete('/api/admin/files/:id', requireAdmin, (req, res) => {
  const index = files.findIndex(item => item.id === req.params.id);

  if (index === -1) {
    return res.status(404).json({
      error: '파일을 찾을 수 없습니다.'
    });
  }

  const file = files[index];
  const filePath = path.join(UPLOAD_DIR, file.storageName);

  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    files.splice(index, 1);
    saveFiles();

    res.json({ ok: true });

  } catch (error) {
    console.error('파일 삭제 오류:', error);
    res.status(500).json({
      error: '파일 삭제에 실패했습니다.'
    });
  }
});

// 방문자 계정 목록
app.get('/api/admin/users', requireAdmin, (req, res) => {
  res.json(users.map(user => ({
    username: user.username,
    createdAt: user.createdAt
  })));
});

// 방문자 계정 생성
app.post('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    // 앞뒤 공백 포함 입력값 그대로 보존
    const username = String(req.body?.username ?? '');
    const password = String(req.body?.password ?? '');

    // 빈 아이디만 금지
    if (username.length === 0) {
      return res.status(400).json({
        error: '아이디를 입력하세요.'
      });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        error: '비밀번호는 8~128자로 입력하세요.'
      });
    }

    // 원본 문자열 그대로 중복 확인
    if (users.some(user => user.username === username)) {
      return res.status(409).json({
        error: '이미 존재하는 아이디입니다.'
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const newUser = {
      username,
      passwordHash,
      createdAt: new Date().toISOString()
    };

    users.push(newUser);

    try {
      saveUsers();
    } catch (error) {
      users.pop();
      throw error;
    }

    console.log('방문자 계정 생성:', JSON.stringify(username));

    res.status(201).json({
      ok: true,
      message: '방문자 계정이 생성되었습니다.'
    });

  } catch (error) {
    console.error('계정 생성 오류:', error);
    res.status(500).json({
      error: '계정 생성 중 서버 오류가 발생했습니다.'
    });
  }
});

// 방문자 계정 수정
// 아이디는 URL이 아닌 JSON 본문으로 전달
app.patch('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const username = String(req.body?.username ?? '');
    const password = String(req.body?.password ?? '');

    const user = users.find(item => item.username === username);

    if (!user) {
      return res.status(404).json({
        error: '사용자를 찾을 수 없습니다.'
      });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        error: '비밀번호는 8~128자로 입력하세요.'
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const oldHash = user.passwordHash;

    user.passwordHash = passwordHash;

    try {
      saveUsers();
    } catch (error) {
      user.passwordHash = oldHash;
      throw error;
    }

    res.json({
      ok: true,
      message: '비밀번호가 변경되었습니다.'
    });

  } catch (error) {
    console.error('계정 수정 오류:', error);
    res.status(500).json({
      error: '계정 수정에 실패했습니다.'
    });
  }
});

// 방문자 계정 삭제
// 아이디는 URL이 아닌 JSON 본문으로 전달
app.delete('/api/admin/users', requireAdmin, (req, res) => {
  try {
    const username = String(req.body?.username ?? '');

    const index = users.findIndex(
      user => user.username === username
    );

    if (index === -1) {
      return res.status(404).json({
        error: '사용자를 찾을 수 없습니다.'
      });
    }

    const removed = users.splice(index, 1);

    try {
      saveUsers();
    } catch (error) {
      users.splice(index, 0, ...removed);
      throw error;
    }

    res.json({
      ok: true,
      message: '방문자 계정이 삭제되었습니다.'
    });

  } catch (error) {
    console.error('계정 삭제 오류:', error);
    res.status(500).json({
      error: '계정 삭제에 실패했습니다.'
    });
  }
});

// 정적 파일
app.use(express.static(PUBLIC_DIR, {
  index: false
}));

// 공통 오류 처리
app.use((err, req, res, next) => {
  console.error('서버 오류:', err);

  if (!res.headersSent) {
    res.status(500).json({
      error: '서버 내부 오류가 발생했습니다.'
    });
  }
});

const http = require('http');

http.createServer(app).listen(PORT, '0.0.0.0', () => {
  console.log(`QR CONNECT is listening on ${PORT}`);
});
