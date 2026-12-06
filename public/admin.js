
const $ = id => document.getElementById(id);

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || '요청에 실패했습니다.');
  }

  return data;
}

function setMessage(id, message, error = false) {
  const element = $(id);
  element.textContent = message;
  element.style.color = error ? '#dc2626' : '';
}

// 관리자 화면 전환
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

// 로그인 상태 확인
async function checkAuth() {
  try {
    const result = await api('/api/auth/me');

    if (result.user?.role === 'admin') {
      showDashboard();
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
}

// 관리자 로그인
$('adminLoginForm').addEventListener('submit', async event => {
  event.preventDefault();

  try {
    await api('/api/login/admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        password: $('adminPassword').value
      })
    });

    $('adminPassword').value = '';
    setMessage('loginError', '');
    showDashboard();

  } catch (error) {
    setMessage('loginError', error.message, true);
  }
});

// 로그아웃
$('logoutBtn').addEventListener('click', async () => {
  try {
    await api('/api/logout', {
      method: 'POST'
    });

    showLogin();

  } catch (error) {
    alert(error.message);
  }
});

// 파일 목록
async function loadFiles() {
  try {
    const files = await api('/api/files');

    const list = $('fileList');
    list.replaceChildren();

    if (!files.length) {
      list.textContent = '등록된 파일이 없습니다.';
      return;
    }

    files.forEach(file => {
      const item = document.createElement('div');
      item.className = 'list-item';

      const name = document.createElement('span');
      name.textContent = file.name;

      const download = document.createElement('a');
      download.href = `/api/files/${encodeURIComponent(file.id)}/download`;
      download.textContent = '다운로드';

      const remove = document.createElement('button');
      remove.textContent = '삭제';
      remove.className = 'secondary';

      remove.addEventListener('click', async () => {
        if (!confirm('이 파일을 삭제하시겠습니까?')) return;

        try {
          await api(
            `/api/admin/files/${encodeURIComponent(file.id)}`,
            { method: 'DELETE' }
          );

          loadFiles();

        } catch (error) {
          alert(error.message);
        }
      });

      item.append(name, download, remove);
      list.appendChild(item);
    });

  } catch (error) {
    $('fileList').textContent = error.message;
  }
}

// 파일 업로드
$('uploadForm').addEventListener('submit', async event => {
  event.preventDefault();

  const file = $('fileInput').files[0];

  if (!file) {
    setMessage('uploadMessage', '파일을 선택하세요.', true);
    return;
  }

  const formData = new FormData();
  formData.append('file', file);

  try {
    await api('/api/admin/files', {
      method: 'POST',
      body: formData
    });

    $('fileInput').value = '';

    setMessage('uploadMessage', '파일 업로드 완료');

    loadFiles();

  } catch (error) {
    setMessage('uploadMessage', error.message, true);
  }
});

// 방문자 계정 생성
$('userForm').addEventListener('submit', async event => {
  event.preventDefault();

  // trim() 절대 사용하지 않음
  const username = $('newUsername').value;
  const password = $('newPassword').value;

  if (username.length === 0) {
    setMessage('userMessage', '아이디를 입력하세요.', true);
    return;
  }

  try {
    await api('/api/admin/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        username,
        password
      })
    });

    $('newUsername').value = '';
    $('newPassword').value = '';

    setMessage('userMessage', '방문자 계정이 생성되었습니다.');

    loadUsers();

  } catch (error) {
    setMessage('userMessage', error.message, true);
  }
});

// 방문자 계정 목록
async function loadUsers() {
  try {
    const users = await api('/api/admin/users');

    const list = $('userList');
    list.replaceChildren();

    if (!users.length) {
      list.textContent = '등록된 방문자 계정이 없습니다.';
      return;
    }

    users.forEach(user => {
      const item = document.createElement('div');
      item.className = 'list-item';

      const info = document.createElement('div');

      const username = document.createElement('div');
      username.textContent = `아이디: ${user.username}`;

      const created = document.createElement('small');
      created.textContent = user.createdAt
        ? `생성일: ${new Date(user.createdAt).toLocaleString('ko-KR')}`
        : '';

      info.append(username, created);

      // 비밀번호 변경
      const edit = document.createElement('button');
      edit.textContent = '비밀번호 변경';

      edit.addEventListener('click', async () => {
        const password = prompt(
          `새 비밀번호를 입력하세요.\n아이디: ${user.username}`
        );

        if (password === null) return;

        if (password.length < 8 || password.length > 128) {
          alert('비밀번호는 8~128자로 입력하세요.');
          return;
        }

        try {
          await api('/api/admin/users', {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              username: user.username,
              password
            })
          });

          alert('비밀번호가 변경되었습니다.');

        } catch (error) {
          alert(error.message);
        }
      });

      // 계정 삭제
      const remove = document.createElement('button');
      remove.textContent = '계정 삭제';
      remove.className = 'secondary';

      remove.addEventListener('click', async () => {
        if (!confirm(
          `다음 계정을 삭제하시겠습니까?\n\n${user.username}`
        )) return;

        try {
          await api('/api/admin/users', {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              username: user.username
            })
          });

          loadUsers();

        } catch (error) {
          alert(error.message);
        }
      });

      item.append(info, edit, remove);
      list.appendChild(item);
    });

  } catch (error) {
    $('userList').textContent = error.message;
  }
}

// 시작
checkAuth();
