
const $ = id => document.getElementById(id);

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || '요청에 실패했습니다.');
  }

  return data;
}

function showLogin() {
  $('loginView').classList.remove('hidden');
  $('fileView').classList.add('hidden');
}

function showFiles() {
  $('loginView').classList.add('hidden');
  $('fileView').classList.remove('hidden');
}

async function loadFiles() {
  const files = await api('/api/files');
  const list = $('fileList');

  if (!files.length) {
    list.textContent = '아직 공유된 파일이 없습니다.';
    return;
  }

  list.innerHTML = '';

  files.forEach(file => {
    const item = document.createElement('div');
    item.className = 'file-item';

    const info = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = file.name;

    const size = document.createElement('p');
    size.textContent = `${(file.size / 1024 / 1024).toFixed(2)} MB`;

    const button = document.createElement('button');
    button.textContent = '다운로드';
    button.addEventListener('click', () => {
      window.location.href =
        `/api/files/${encodeURIComponent(file.id)}/download`;
    });

    info.append(name, size);
    item.append(info, button);
    list.appendChild(item);
  });
}

$('loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  $('loginError').textContent = '';

  try {
    await api('/api/login/visitor', {
      method: 'POST',
      body: JSON.stringify({
        username: $('username').value,
        password: $('password').value
      })
    });

    showFiles();
    await loadFiles();
  } catch (error) {
    $('loginError').textContent = error.message;
  }
});

$('logoutBtn').addEventListener('click', async () => {
  try {
    await api('/api/logout', { method: 'POST' });
    showLogin();
    $('password').value = '';
  } catch (error) {
    $('fileMessage').textContent = error.message;
  }
});

async function start() {
  try {
    const result = await api('/api/auth/me');

    if (result.user) {
      showFiles();
      await loadFiles();
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
}

start();
