const $=id=>document.getElementById(id);let password='',socket;
function fmt(t){return new Date(t).toLocaleString('ko-KR',{hour12:false})}
function render(rows){$('count').textContent=rows.length;$('rows').innerHTML=rows.length?rows.map(r=>`<tr><td>${esc(r.device)}</td><td>${esc(r.os)}</td><td>${esc(r.browser)}</td><td>${esc(r.language)}</td><td>${fmt(r.time)}</td></tr>`).join(''):'<tr><td colspan="5" class="muted">아직 접속 기록이 없습니다.</td></tr>'}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function loadQr(){const r=await fetch('/api/qr');const d=await r.json();$('qr').src=d.qr;$('visitUrl').href=d.url;$('visitUrl').textContent=d.url}
$('loginBtn').onclick=async()=>{password=$('password').value;const r=await fetch('/api/visits',{headers:{'x-admin-password':password}});if(!r.ok){$('loginMsg').textContent='비밀번호가 올바르지 않습니다.';return}const rows=await r.json();$('login').hidden=true;$('dashboard').hidden=false;render(rows);await loadQr();socket=io();socket.emit('admin-auth',password);socket.on('admin-ready',render);socket.on('new-visit',row=>{const current=Array.from($('rows').querySelectorAll('tr')).map(()=>null);fetch('/api/visits',{headers:{'x-admin-password':password}}).then(x=>x.json()).then(render)});socket.on('visits-cleared',()=>render([]));};
$('refreshQr').onclick=loadQr;
$('clear').onclick=async()=>{if(!confirm('모든 접속 기록을 삭제할까요?'))return;const r=await fetch('/api/visits',{method:'DELETE',headers:{'x-admin-password':password}});if(r.ok)render([])};
