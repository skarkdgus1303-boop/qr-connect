
const $ = id => document.getElementById(id);

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    credentials: 'same-origin',
    headers: {
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || '요청에 실패했습니다.');
  }

  return data;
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

async function loadFiles() {
  const list = $('fileList');
  list.textContent = '불러오는 중...';

  try {
    const files = await api('/api/files');
    list.replaceChildren();

    if (!files.length) {
      list.textContent = '등록된 파일이 없습니다.';
      return;
    }

    files.forEach(file => {
      const item = document.createElement('div');
      item.className = 'file-item';

      const info = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = file.name;

      const size = document.createElement('p');
      size.textContent = `${(file.size / 1024 / 1024).toFixed(2)} MB`;

      const remove = document.createElement('button');
      remove.textContent = '삭제';
      remove.className = 'secondary';

      remove.addEventListener('click', async () => {
        if (!confirm(`${file.name} 파일을 삭제할까요?`)) return;

        try {
          await api(`/api/admin/files/${encodeURIComponent(file.id)}`, {
            method: 'DELETE'
          });
          loadFiles();
        } catch (error) {
          alert(error.message);
        }
      });

      info.append(name, size);
      item.append(info, remove);
      list.append(item);
    });
  } catch (error) {
    list.textContent = error.message;
  }
}

async function loadUsers() {
  const list = $('userList');
  list.textContent = '불러오는 중...';

  try {
    const users = await api('/api/admin/users');
    list.replaceChildren();

    if (!users.length) {
      list.textContent = '등록된 방문자 계정이 없습니다.';
      return;
    }

    users.forEach(user => {
      const item = document.createElement('div');
      item.className = 'file-item';

      const name = document.createElement('strong');
      name.textContent = user.username;

      const change = document.createElement('button');
      change.textContent = '비밀번호 변경';
      change.className = 'secondary';

      change.addEventListener('click', async () => {
        const password = prompt(`${user.username}의 새 비밀번호를 입력하세요.`);
        if (!password) return;

        try {
          await api(`/api/admin/users/${encodeURIComponent(user.username)}`, {
            method: 'PATCH',
            body: JSON.stringify({ password })
          });
          alert('비밀번호를 변경했습니다.');
        } catch (error) {
          alert(error.message);
        }
      });

      const remove = document.createElement('button');
      remove.textContent = '계정 삭제';
      remove.className = 'secondary';

      remove.addEventListener('click', async () => {
        if (!confirm(`${user.username} 계정을 삭제할까요?`)) return;

        try {
          await api(`/api/admin/users/${encodeURIComponent(user.username)}`, {
            method: 'DELETE'
          });
          loadUsers();
        } catch (error) {
          alert(error.message);
        }
      });

      item.append(name, change, remove);
      list.append(item);
    });
  } catch (error) {
    list.textContent = error.message;
  }
}

$('adminLoginForm').addEventListener('submit', async event => {
  event.preventDefault();
  $('loginError').textContent = '';

  try {
    await api('/api/login/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: $('adminPassword').value
      })
    });

    $('adminLoginForm').reset();
    showDashboard();
  } catch (error) {
    $('loginError').textContent = error.message;
  }
});

$('uploadForm').addEventListener('submit', async event => {
  event.preventDefault();

  const file = $('fileInput').files[0];
  if (!file) return;

  const formData = new FormData();
  formData.append('file', file);

  try {
    const response = await fetch('/api/admin/files', {
      method: 'POST',
      credentials: 'same-origin',
      body: formData
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || '업로드 실패');

    $('uploadMessage').textContent = '파일을 업로드했습니다.';
    $('uploadForm').reset();
    loadFiles();
  } catch (error) {
    $('uploadMessage').textContent = error.message;
  }
});

$('userForm').addEventListener('submit', async event => {
  event.preventDefault();
  $('userMessage').textContent = '';

  try {
    await api('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        username: $('newUsername').value.trim(),
        password: $('newPassword').value
      })
    });

    $('userForm').reset();
    $('userMessage').textContent = '방문자 계정을 만들었습니다.';
    loadUsers();
  } catch (error) {
    $('userMessage').textContent = error.message;
  }
});

$('logoutBtn').addEventListener('click', async () => {
  try {
    await api('/api/logout', { method: 'POST' });
  } finally {
    showLogin();
  }
});

async function start() {
  try {
    const result = await api('/api/auth/me');

    if (result.user && result.user.role === 'admin') {
      showDashboard();
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
}

start();
