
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
const DATA_FILE =
  process.env.DATA_FILE || path.join(__dirname, 'visits.json');

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  console.error('ADMIN_PASSWORD must be at least 12 characters.');
  process.exit(1);
}

app.use(express.json({ limit: '20kb' }));

// 방문자 페이지
app.get('/visit', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'visit.html'));
});

// 정적 파일
app.use(express.static(path.join(__dirname, 'public')));

// 방문 기록 불러오기
function readVisits() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return [];
  }
}

// 방문 기록 저장
function writeVisits(rows) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(
    DATA_FILE,
    JSON.stringify(rows.slice(-500), null, 2)
  );
}

let visits = readVisits();

// 관리자 인증
function adminAuth(req, res, next) {
  const token = req.headers['x-admin-password'];

  if (token !== ADMIN_PASSWORD) {
    return res.status(401).json({
      error: '관리자 인증이 필요합니다.'
    });
  }

  next();
}

// QR 코드 생성
app.get('/api/qr', async (req, res) => {
  const url = `${req.protocol}://${req.get('host')}/visit`;

  try {
    const qr = await QRCode.toDataURL(url, {
      width: 320,
      margin: 2
    });

    res.json({ url, qr });
  } catch (error) {
    res.status(500).json({
      error: 'QR 생성 실패'
    });
  }
});

// 방문자 동의 및 기기 정보 기록
app.post('/api/consent', (req, res) => {
  const { consent, device } = req.body || {};

  if (consent !== true) {
    return res.status(400).json({
      error: '동의가 필요합니다.'
    });
  }

  const safe = {
    device: String(device?.device || '알 수 없음').slice(0, 40),
    os: String(device?.os || '알 수 없음').slice(0, 40),
    browser: String(device?.browser || '알 수 없음').slice(0, 60),
    language: String(device?.language || '알 수 없음').slice(0, 20)
  };

  const row = {
    id: crypto.randomUUID(),
    ...safe,
    time: new Date().toISOString()
  };

  visits.push(row);
  visits = visits.slice(-500);

  writeVisits(visits);

  // 인증된 관리자에게만 실시간 방문 기록 전송
  io.to('admins').emit('new-visit', row);

  res.json({ ok: true });
});

// 관리자 방문 기록 조회
app.get('/api/visits', adminAuth, (req, res) => {
  res.json(visits.slice().reverse());
});

// 관리자 방문 기록 전체 삭제
app.delete('/api/visits', adminAuth, (req, res) => {
  visits = [];
  writeVisits(visits);

  io.to('admins').emit('visits-cleared');

  res.json({ ok: true });
});

// 관리자 실시간 연결
io.on('connection', socket => {
  socket.on('admin-auth', password => {
    if (password === ADMIN_PASSWORD) {
      socket.join('admins');

      socket.emit('admin-ready', visits.slice().reverse());
    }
  });
});

// 서버 실행
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Listening on ${PORT}`);
});
