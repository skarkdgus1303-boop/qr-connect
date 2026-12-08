'use strict';

const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const FILES_PATH = path.join(DATA_DIR, 'files.json');
const USERS_PATH = path.join(DATA_DIR, 'users.json');
const VISITS_PATH = path.join(DATA_DIR, 'visits.json');

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  throw new Error('ADMIN_PASSWORD 환경변수를 12자 이상으로 설정해야 합니다.');
}
if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  throw new Error('SESSION_SECRET 환경변수를 32자 이상으로 설정해야 합니다.');
}

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(session({
  name: 'file.sid',
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: 'auto',
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
}));

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, UPLOAD_DIR),
  filename: (_req, _file, callback) => callback(null, crypto.randomUUID())
});
// 앱 자체의 fileSize 제한은 두지 않습니다. 실제 한도는 디스크 용량,
// Render 프록시/요청 제한, 브라우저와 네트워크 환경에 따릅니다.
const upload = multer({ storage });

function safeName(name) {
  const cleaned = path.basename(String(name || 'file'))
    .replace(/[\\/\0-\x1f\x7f]/g, '_')
    .trim();
  return cleaned.slice(0, 240) || 'file';
}

async function readJson(filePath, fallback) {
  try {
    const content = await fs.promises.readFile(filePath, 'utf8');
    return JSON.parse(content);
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function writeJson(filePath, value) {
  const temporaryPath = filePath + '.' + crypto.randomUUID() + '.tmp';
  await fs.promises.writeFile(temporaryPath, JSON.stringify(value, null, 2), 'utf8');
  await fs.promises.rename(temporaryPath, filePath);
}

let writeQueue = Promise.resolve();
function withDataLock(work) {
  const next = writeQueue.then(work, work);
  writeQueue = next.catch(() => {});
  return next;
}

function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: '로그인이 필요합니다.' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (req.session.user?.role !== 'admin') {
    return res.status(403).json({ error: '관리자 권한이 필요합니다.' });
  }
  next();
}

app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.session.user || null });
});

app.post('/api/login/admin', (req, res, next) => {
  const supplied = typeof req.body?.password === 'string' ? req.body.password : '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(ADMIN_PASSWORD);
  const safeA = a.length === b.length ? a : Buffer.alloc(b.length);
  if (a.length !== b.length || !crypto.timingSafeEqual(safeA, b)) {
    return res.status(401).json({ error: '관리자 비밀번호가 올바르지 않습니다.' });
  }
  req.session.regenerate(error => {
    if (error) return next(error);
    req.session.user = { role: 'admin', username: 'admin' };
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      res.json({ ok: true, user: req.session.user });
    });
  });
});

app.post('/api/login/visitor', async (req, res, next) => {
  try {
    const username = req.body?.username;
    const password = req.body?.password;
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: '아이디와 비밀번호를 입력하세요.' });
    }
    const users = await readJson(USERS_PATH, []);
    const user = users.find(item => item.username === username);
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
    }
    req.session.regenerate(error => {
      if (error) return next(error);
      req.session.user = { role: 'visitor', username: user.username };
      req.session.save(saveError => {
        if (saveError) return next(saveError);
        res.json({ ok: true, user: req.session.user });
      });
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(error => {
    if (error) return res.status(500).json({ error: '로그아웃에 실패했습니다.' });
    res.clearCookie('file.sid');
    res.json({ ok: true });
  });
});

app.get('/api/files', requireLogin, async (_req, res, next) => {
  try {
    const files = await readJson(FILES_PATH, []);
    res.json(files.map(({ id, name, size, uploadedAt }) => ({ id, name, size, uploadedAt })));
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/files', requireAdmin, (req, res, next) => {
  upload.single('file')(req, res, async error => {
    if (error) {
      return res.status(400).json({ error: error.message || '파일 업로드에 실패했습니다.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: '파일을 선택하세요.' });
    }

    try {
      const item = {
        id: crypto.randomUUID(),
        name: safeName(req.file.originalname),
        storageName: req.file.filename,
        size: req.file.size,
        uploadedAt: new Date().toISOString()
      };
      await withDataLock(async () => {
        const files = await readJson(FILES_PATH, []);
        files.push(item);
        await writeJson(FILES_PATH, files);
      });
      res.json({ ok: true, file: item, message: '파일 업로드가 완료되었습니다.' });
    } catch (saveError) {
      await fs.promises.unlink(req.file.path).catch(() => {});
      next(saveError);
    }
  });
});

app.get('/api/files/:id/download', requireLogin, async (req, res, next) => {
  try {
    const files = await readJson(FILES_PATH, []);
    const item = files.find(file => file.id === req.params.id);
    if (!item) return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });

    const diskName = path.basename(item.storageName);
    const filePath = path.join(UPLOAD_DIR, diskName);
    const encodedName = encodeURIComponent(item.name).replace(/[!'()*]/g, char =>
      '%' + char.charCodeAt(0).toString(16).toUpperCase()
    );
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(item.size));
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodedName);
    const stream = fs.createReadStream(filePath);
    stream.on('error', next);
    stream.pipe(res);
  } catch (error) {
    next(error);
  }
});

app.delete('/api/admin/files/:id', requireAdmin, async (req, res, next) => {
  try {
    await withDataLock(async () => {
      const files = await readJson(FILES_PATH, []);
      const index = files.findIndex(file => file.id === req.params.id);
      if (index < 0) throw Object.assign(new Error('파일을 찾을 수 없습니다.'), { status: 404 });
      const updated = files.slice();
      const [item] = updated.splice(index, 1);
      await writeJson(FILES_PATH, updated);
      await fs.promises.unlink(path.join(UPLOAD_DIR, path.basename(item.storageName))).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/users', requireAdmin, async (_req, res, next) => {
  try {
    const users = await readJson(USERS_PATH, []);
    res.json(users.map(({ username, createdAt }) => ({ username, createdAt })));
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/users', requireAdmin, async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || username.length < 1 || username.length > 128) {
      return res.status(400).json({ error: '아이디는 1~128자로 입력하세요.' });
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: '비밀번호는 8~128자로 입력하세요.' });
    }
    await withDataLock(async () => {
      const users = await readJson(USERS_PATH, []);
      if (users.some(user => user.username === username)) {
        throw Object.assign(new Error('이미 사용 중인 아이디입니다.'), { status: 409 });
      }
      users.push({
        username,
        passwordHash: await bcrypt.hash(password, 12),
        createdAt: new Date().toISOString()
      });
      await writeJson(USERS_PATH, users);
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/users', requireAdmin, async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' ||
        password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: '비밀번호는 8~128자로 입력하세요.' });
    }
    await withDataLock(async () => {
      const users = await readJson(USERS_PATH, []);
      const user = users.find(item => item.username === username);
      if (!user) throw Object.assign(new Error('계정을 찾을 수 없습니다.'), { status: 404 });
      user.passwordHash = await bcrypt.hash(password, 12);
      await writeJson(USERS_PATH, users);
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/admin/users', requireAdmin, async (req, res, next) => {
  try {
    const username = req.body?.username;
    await withDataLock(async () => {
      const users = await readJson(USERS_PATH, []);
      const updated = users.filter(user => user.username !== username);
      if (updated.length === users.length) {
        throw Object.assign(new Error('계정을 찾을 수 없습니다.'), { status: 404 });
      }
      await writeJson(USERS_PATH, updated);
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post('/api/consent', async (req, res, next) => {
  try {
    if (req.body?.consent !== true) {
      return res.status(400).json({ error: '동의가 필요합니다.' });
    }
    const device = req.body.device && typeof req.body.device === 'object' ? req.body.device : {};
    await withDataLock(async () => {
      const visits = await readJson(VISITS_PATH, []);
      visits.push({
        id: crypto.randomUUID(),
        device: {
          device: String(device.device || '').slice(0, 40),
          os: String(device.os || '').slice(0, 40),
          browser: String(device.browser || '').slice(0, 40),
          language: String(device.language || '').slice(0, 40),
          screen: String(device.screen || '').slice(0, 40)
        },
        createdAt: new Date().toISOString()
      });
      await writeJson(VISITS_PATH, visits.slice(-500));
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.use(express.static(path.join(__dirname, 'public')));
app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.use((error, _req, res, _next) => {
  console.error(error);
  const status = error.status || 500;
  if (res.headersSent) return;
  res.status(status).json({
    error: status >= 500 ? '서버 처리 중 오류가 발생했습니다.' : error.message
  });
});

app.listen(PORT, () => {
  console.log('File server listening on port ' + PORT + '; data directory: ' + DATA_DIR);
});
