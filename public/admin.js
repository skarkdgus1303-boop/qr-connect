const $ = id => document.getElementById(id);

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '요청에 실패했습니다.');
  return data;
}
function setMessage(id, message, error = false) {
  const element = $(id);
  element.textContent = message;
  element.style.color = error ? '#dc2626' : '';
}
function showDashboard() {
  $('loginView').classList.add('hidden');
  $('dashboard').classList.remove('hidden');
  loadFiles();
  loadUsers();
}
function showLogin() {
  $('dashboard').classList.add('hidden');
  $('loginView').classList.remove('hidden');
}
async function checkAuth() {
  try {
    const result = await api('/api/auth/me');
    if (result.user?.role === 'admin') showDashboard();
    else showLogin();
  } catch { showLogin(); }
}
$('adminLoginForm').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await api('/api/login/admin', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('adminPassword').value })
    });
    $('adminPassword').value = '';
    setMessage('loginError', '');
    showDashboard();
  } catch (error) { setMessage('loginError', error.message, true); }
});
$('logoutBtn').addEventListener('click', async () => {
  try { await api('/api/logout', { method: 'POST' }); showLogin(); }
  catch (error) { alert(error.message); }
});
async function loadFiles() {
  try {
    const files = await api('/api/files');
    const list = $('fileList');
    list.replaceChildren();
    if (!files.length) { list.textContent = '등록된 파일이 없습니다.'; return; }
    files.forEach(file => {
      const item = document.createElement('div');
      item.className = 'list-item';
      const name = document.createElement('span');
      name.textContent = file.name;
      const download = document.createElement('a');
      download.href = \`/api/files/\${encodeURIComponent(file.id)}/download\`;
      download.textContent = '다운로드';
      const remove = document.createElement('button');
      remove.textContent = '삭제';
      remove.className = 'secondary';
      remove.addEventListener('click', async () => {
        if (!confirm('이 파일을 삭제하시겠습니까?')) return;
        try {
          await api(\`/api/admin/files/\${encodeURIComponent(file.id)}\`, { method: 'DELETE' });
          loadFiles();
        } catch (error) { alert(error.message); }
      });
      item.append(name, download, remove);
      list.appendChild(item);
    });
  } catch (error) { $('fileList').textContent = error.message; }
}

// Browser-to-R2 multipart upload bypasses Render's ordinary request body size/time limits.
$('uploadForm').addEventListener('submit', async event => {
  event.preventDefault();
  const file = $('fileInput').files[0];
  if (!file) { setMessage('uploadMessage', '파일을 선택하세요.', true); return; }
  if (file.size === 0) { setMessage('uploadMessage', '빈 파일은 업로드할 수 없습니다.', true); return; }
  let uploadId = null;
  try {
    const init = await api('/api/admin/uploads/init', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type || 'application/octet-stream' })
    });
    uploadId = init.id;
    const parts = new Array(init.partCount);
    let nextPart = 1;
    let uploadedBytes = 0;
    let failure = null;
    const worker = async () => {
      while (!failure) {
        const partNumber = nextPart++;
        if (partNumber > init.partCount) return;
        try {
          const start = (partNumber - 1) * init.partSize;
          const end = Math.min(start + init.partSize, file.size);
          const blob = file.slice(start, end);
          const signed = await api(\`/api/admin/uploads/\${uploadId}/part-url\`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ partNumber })
          });
          const response = await fetch(signed.url, { method: 'PUT', body: blob });
          if (!response.ok) throw new Error(\`파일 조각 \${partNumber} 전송에 실패했습니다.\`);
          const etag = response.headers.get('ETag');
          if (!etag) throw new Error('R2 CORS 설정에서 ETag 응답 헤더 노출이 필요합니다.');
          parts[partNumber - 1] = { partNumber, etag };
          uploadedBytes += blob.size;
          setMessage('uploadMessage', \`업로드 중... \${Math.floor(uploadedBytes / file.size * 100)}%\`);
        } catch (error) { failure = error; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, init.partCount) }, () => worker()));
    if (failure) throw failure;
    await api(\`/api/admin/uploads/\${uploadId}/complete\`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parts })
    });
    uploadId = null;
    $('fileInput').value = '';
    setMessage('uploadMessage', '파일 업로드 완료');
    loadFiles();
  } catch (error) {
    if (uploadId) {
      try { await api(\`/api/admin/uploads/\${uploadId}/abort\`, { method: 'POST' }); } catch (_) {}
    }
    setMessage('uploadMessage', error.message, true);
  }
});
$('userForm').addEventListener('submit', async event => {
  event.preventDefault();
  const username = $('newUsername').value;
  const password = $('newPassword').value;
  if (username.length === 0) { setMessage('userMessage', '아이디를 입력하세요.', true); return; }
  try {
    await api('/api/admin/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    $('newUsername').value = '';
    $('newPassword').value = '';
    setMessage('userMessage', '방문자 계정이 생성되었습니다.');
    loadUsers();
  } catch (error) { setMessage('userMessage', error.message, true); }
});
async function loadUsers() {
  try {
    const users = await api('/api/admin/users');
    const list = $('userList');
    list.replaceChildren();
    if (!users.length) { list.textContent = '등록된 방문자 계정이 없습니다.'; return; }
    users.forEach(user => {
      const item = document.createElement('div');
      item.className = 'list-item';
      const info = document.createElement('div');
      const username = document.createElement('div');
      username.textContent = \`아이디: \${user.username}\`;
      const created = document.createElement('small');
      created.textContent = user.createdAt ? \`생성일: \${new Date(user.createdAt).toLocaleString('ko-KR')}\` : '';
      info.append(username, created);
      const edit = document.createElement('button');
      edit.textContent = '비밀번호 변경';
      edit.addEventListener('click', async () => {
        const password = prompt(\`새 비밀번호를 입력하세요.\n아이디: \${user.username}\`);
        if (password === null) return;
        if (password.length < 8 || password.length > 128) { alert('비밀번호는 8~128자로 입력하세요.'); return; }
        try {
          await api('/api/admin/users', {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: user.username, password })
          });
          alert('비밀번호가 변경되었습니다.');
        } catch (error) { alert(error.message); }
      });
      const remove = document.createElement('button');
      remove.textContent = '계정 삭제';
      remove.className = 'secondary';
      remove.addEventListener('click', async () => {
        if (!confirm(\`다음 계정을 삭제하시겠습니까?\n\n\${user.username}\`)) return;
        try {
          await api('/api/admin/users', {
            method: 'DELETE', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: user.username })
          });
          loadUsers();
        } catch (error) { alert(error.message); }
      });
      item.append(info, edit, remove);
      list.appendChild(item);
    });
  } catch (error) { $('userList').textContent = error.message; }
}
checkAuth();
