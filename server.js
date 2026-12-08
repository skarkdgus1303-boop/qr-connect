'use strict';

const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand, CreateMultipartUploadCommand, UploadPartCommand, CompleteMultipartUploadCommand, AbortMultipartUploadCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
const R2_ENDPOINT = process.env.R2_ENDPOINT;
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY;
const R2_BUCKET = process.env.R2_BUCKET;

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) throw new Error('ADMIN_PASSWORD 환경변수를 12자 이상으로 설정해야 합니다.');
if (!SESSION_SECRET || SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET 환경변수를 32자 이상으로 설정해야 합니다.');
if (![R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET].every(Boolean)) {
  throw new Error('R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET 환경변수를 모두 설정해야 합니다.');
}

app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(session({
  name: 'qrconnect.sid',
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

const s3 = new S3Client({
  region: 'auto',
  endpoint: R2_ENDPOINT,
  credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY }
});
const DATA_KEYS = { files: 'app-data/files.json', users: 'app-data/users.json', visits: 'app-data/visits.json' };

async function readJson(key, fallback) {
  try {
    const result = await s3.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }));
    return JSON.parse(await result.Body.transformToString());
  } catch (error) {
    if (error.name === 'NoSuchKey' || error.Code === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) return fallback;
    throw error;
  }
}
async function writeJson(key, value) {
  await s3.send(new PutObjectCommand({
    Bucket: R2_BUCKET, Key: key,
    Body: Buffer.from(JSON.stringify(value, null, 2)),
    ContentType: 'application/json; charset=utf-8'
  }));
}
let writeQueue = Promise.resolve();
function withDataLock(work) {
  const next = writeQueue.then(work, work);
  writeQueue = next.catch(() => {});
  return next;
}
function safeName(name) {
  const cleaned = path.basename(String(name || 'file')).replace(/[\\/\0-\x1f\x7f]/g, '_').trim();
  return cleaned.slice(0, 240) || 'file';
}
function requireLogin(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: '로그인이 필요합니다.' });
  next();
}
function requireAdmin(req, res, next) {
  if (req.session.user?.role !== 'admin') return res.status(403).json({ error: '관리자 권한이 필요합니다.' });
  next();
}
const MAX_OBJECT_SIZE = 5 * 1024 * 1024 * 1024 * 1024;
const MIN_PART_SIZE = 64 * 1024 * 1024;
const pendingKey = id => \`app-data/pending/\${id}.json\`;

app.get('/api/auth/me', (req, res) => res.json({ user: req.session.user || null }));
app.post('/api/login/admin', (req, res, next) => {
  const supplied = typeof req.body?.password === 'string' ? req.body.password : '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a.length === b.length ? a : Buffer.alloc(b.length), b)) {
    return res.status(401).json({ error: '관리자 비밀번호가 올바르지 않습니다.' });
  }
  req.session.regenerate(error => {
    if (error) return next(error);
    req.session.user = { role: 'admin', username: 'admin' };
    req.session.save(saveError => saveError ? next(saveError) : res.json({ ok: true, user: req.session.user }));
  });
});
app.post('/api/login/visitor', async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') return res.status(400).json({ error: '아이디와 비밀번호를 입력하세요.' });
    const users = await readJson(DATA_KEYS.users, []);
    const user = users.find(item => item.username === username);
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
    req.session.regenerate(error => {
      if (error) return next(error);
      req.session.user = { role: 'visitor', username: user.username };
      req.session.save(saveError => saveError ? next(saveError) : res.json({ ok: true, user: req.session.user }));
    });
  } catch (error) { next(error); }
});
app.post('/api/logout', (req, res) => req.session.destroy(error => {
  if (error) return res.status(500).json({ error: '로그아웃에 실패했습니다.' });
  res.clearCookie('qrconnect.sid');
  res.json({ ok: true });
}));

app.get('/api/files', requireLogin, async (_req, res, next) => {
  try {
    const files = await readJson(DATA_KEYS.files, []);
    res.json(files.map(({ id, name, size, uploadedAt }) => ({ id, name, size, uploadedAt })));
  } catch (error) { next(error); }
});

app.post('/api/admin/uploads/init', requireAdmin, async (req, res, next) => {
  try {
    const { name, size, contentType } = req.body || {};
    if (typeof name !== 'string' || !name || !Number.isSafeInteger(size) || size < 0 || size > MAX_OBJECT_SIZE) {
      return res.status(400).json({ error: '파일 정보가 올바르지 않거나 저장소의 최대 파일 크기를 초과했습니다.' });
    }
    const id = crypto.randomUUID();
    const key = \`files/\${id}\`;
    const partSize = Math.max(MIN_PART_SIZE, Math.ceil(Math.max(size, 1) / 9999));
    const partCount = Math.max(1, Math.ceil(size / partSize));
    const created = await s3.send(new CreateMultipartUploadCommand({
      Bucket: R2_BUCKET, Key: key, ContentType: String(contentType || 'application/octet-stream').slice(0, 200)
    }));
    const pending = { id, key, uploadId: created.UploadId, name: safeName(name), size, contentType: String(contentType || 'application/octet-stream'), partSize, partCount, createdAt: new Date().toISOString() };
    try { await writeJson(pendingKey(id), pending); }
    catch (error) {
      await s3.send(new AbortMultipartUploadCommand({ Bucket: R2_BUCKET, Key: key, UploadId: created.UploadId }));
      throw error;
    }
    res.json({ id, partSize, partCount });
  } catch (error) { next(error); }
});
app.post('/api/admin/uploads/:id/part-url', requireAdmin, async (req, res, next) => {
  try {
    const pending = await readJson(pendingKey(req.params.id), null);
    const partNumber = Number(req.body?.partNumber);
    if (!pending || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > pending.partCount) {
      return res.status(400).json({ error: '업로드 정보 또는 파트 번호가 올바르지 않습니다.' });
    }
    const url = await getSignedUrl(s3, new UploadPartCommand({
      Bucket: R2_BUCKET, Key: pending.key, UploadId: pending.uploadId, PartNumber: partNumber
    }), { expiresIn: 3600 });
    res.json({ url });
  } catch (error) { next(error); }
});
app.post('/api/admin/uploads/:id/complete', requireAdmin, async (req, res, next) => {
  try {
    const pending = await readJson(pendingKey(req.params.id), null);
    const submitted = req.body?.parts;
    if (!pending || !Array.isArray(submitted) || submitted.length !== pending.partCount) {
      return res.status(400).json({ error: '업로드 완료 정보가 올바르지 않습니다.' });
    }
    const parts = submitted.map(part => ({ ETag: String(part.etag || ''), PartNumber: Number(part.partNumber) })).sort((a, b) => a.PartNumber - b.PartNumber);
    if (parts.some((part, index) => !part.ETag || part.PartNumber !== index + 1)) {
      return res.status(400).json({ error: '업로드된 파일 조각 정보가 올바르지 않습니다.' });
    }
    await s3.send(new CompleteMultipartUploadCommand({ Bucket: R2_BUCKET, Key: pending.key, UploadId: pending.uploadId, MultipartUpload: { Parts: parts } }));
    const item = { id: pending.id, name: pending.name, storageName: pending.key, size: pending.size, uploadedAt: new Date().toISOString() };
    await withDataLock(async () => {
      const files = await readJson(DATA_KEYS.files, []);
      files.push(item);
      await writeJson(DATA_KEYS.files, files);
      await s3.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: pendingKey(pending.id) }));
    });
    res.json({ ok: true, file: item, message: '파일 업로드가 완료되었습니다.' });
  } catch (error) { next(error); }
});
app.post('/api/admin/uploads/:id/abort', requireAdmin, async (req, res, next) => {
  try {
    const pending = await readJson(pendingKey(req.params.id), null);
    if (pending) {
      await s3.send(new AbortMultipartUploadCommand({ Bucket: R2_BUCKET, Key: pending.key, UploadId: pending.uploadId }));
      await s3.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: pendingKey(pending.id) }));
    }
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get('/api/files/:id/download', requireLogin, async (req, res, next) => {
  try {
    const files = await readJson(DATA_KEYS.files, []);
    const item = files.find(file => file.id === req.params.id);
    if (!item) return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
    const object = await s3.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: item.storageName }));
    const encoded = encodeURIComponent(item.name).replace(/[!'()*]/g, char => \`%\${char.charCodeAt(0).toString(16).toUpperCase()}\`);
    res.setHeader('Content-Type', object.ContentType || 'application/octet-stream');
    res.setHeader('Content-Length', String(object.ContentLength ?? item.size));
    res.setHeader('Content-Disposition', \`attachment; filename*=UTF-8''\${encoded}\`);
    object.Body.pipe(res);
  } catch (error) { next(error); }
});
app.delete('/api/admin/files/:id', requireAdmin, async (req, res, next) => {
  try {
    await withDataLock(async () => {
      const files = await readJson(DATA_KEYS.files, []);
      const index = files.findIndex(file => file.id === req.params.id);
      if (index < 0) throw Object.assign(new Error('파일을 찾을 수 없습니다.'), { status: 404 });
      const [item] = files.splice(index, 1);
      await s3.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: item.storageName }));
      await writeJson(DATA_KEYS.files, files);
    });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get('/api/admin/users', requireAdmin, async (_req, res, next) => {
  try {
    const users = await readJson(DATA_KEYS.users, []);
    res.json(users.map(({ username, createdAt }) => ({ username, createdAt })));
  } catch (error) { next(error); }
});
app.post('/api/admin/users', requireAdmin, async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || username.length < 1 || username.length > 128) return res.status(400).json({ error: '아이디는 1~128자로 입력하세요.' });
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) return res.status(400).json({ error: '비밀번호는 8~128자로 입력하세요.' });
    await withDataLock(async () => {
      const users = await readJson(DATA_KEYS.users, []);
      if (users.some(user => user.username === username)) throw Object.assign(new Error('이미 사용 중인 아이디입니다.'), { status: 409 });
      users.push({ username, passwordHash: await bcrypt.hash(password, 12), createdAt: new Date().toISOString() });
      await writeJson(DATA_KEYS.users, users);
    });
    res.json({ ok: true });
  } catch (error) { next(error); }
});
app.patch('/api/admin/users', requireAdmin, async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || password.length < 8 || password.length > 128) return res.status(400).json({ error: '비밀번호는 8~128자로 입력하세요.' });
    await withDataLock(async () => {
      const users = await readJson(DATA_KEYS.users, []);
      const user = users.find(item => item.username === username);
      if (!user) throw Object.assign(new Error('계정을 찾을 수 없습니다.'), { status: 404 });
      user.passwordHash = await bcrypt.hash(password, 12);
      await writeJson(DATA_KEYS.users, users);
    });
    res.json({ ok: true });
  } catch (error) { next(error); }
});
app.delete('/api/admin/users', requireAdmin, async (req, res, next) => {
  try {
    const { username } = req.body || {};
    await withDataLock(async () => {
      const users = await readJson(DATA_KEYS.users, []);
      const nextUsers = users.filter(user => user.username !== username);
      if (nextUsers.length === users.length) throw Object.assign(new Error('계정을 찾을 수 없습니다.'), { status: 404 });
      await writeJson(DATA_KEYS.users, nextUsers);
    });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.post('/api/consent', async (req, res, next) => {
  try {
    if (req.body?.consent !== true) return res.status(400).json({ error: '동의가 필요합니다.' });
    const device = req.body.device && typeof req.body.device === 'object' ? req.body.device : {};
    await withDataLock(async () => {
      const visits = await readJson(DATA_KEYS.visits, []);
      visits.push({ id: crypto.randomUUID(), device: {
        device: String(device.device || '').slice(0, 40), os: String(device.os || '').slice(0, 40),
        browser: String(device.browser || '').slice(0, 40), language: String(device.language || '').slice(0, 40),
        screen: String(device.screen || '').slice(0, 40)
      }, createdAt: new Date().toISOString() });
      await writeJson(DATA_KEYS.visits, visits.slice(-500));
    });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.use(express.static(path.join(__dirname, 'public')));
app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.use((error, _req, res, _next) => {
  console.error(error);
  const status = error.status || 500;
  res.status(status).json({ error: status >= 500 ? '서버 처리 중 오류가 발생했습니다.' : error.message });
});

app.listen(PORT, () => console.log(\`QR CONNECT server listening on \${PORT}; persistent object storage: Cloudflare R2\`));
