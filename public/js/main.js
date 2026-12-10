import { Game } from './game.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const socket = io("https://block-wars-ogcj.onrender.com", {
  transports: ["websocket", "polling"]
});
const game = new Game($('#gl'), socket);
const S = { pid: localStorage.bwPid || null, name: localStorage.bwName || '', room: null, rooms: [], joinTarget: null };

function show(id) {
  $$('.screen').forEach(e => e.classList.toggle('active', e.id === id));
  document.body.dataset.screen = id;
  $('#gl').style.display = id === 'game' ? 'block' : 'none';
}
function toast(msg, err) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), 3600);
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const setName = n => { $('#name').value = n; $('#avatar').textContent = (n[0] || 'P').toUpperCase(); };

/* ---------- connection / reconnect ---------- */
socket.on('connect', () => {
  $('#net').classList.remove('show');
  socket.emit('hello', { pid: S.pid, name: S.name }, res => {
    S.pid = res.pid; S.name = res.name; localStorage.bwPid = S.pid; localStorage.bwName = S.name;
    setName(S.name); S.rooms = res.rooms; renderRooms();
    if (res.room) {
      S.room = res.room;
      if (res.game) { show('game'); game.begin(S.pid, res.room, res.game); }
      else if (!game.running) { show('lobby'); renderLobby(); }
    } else if (S.room || document.body.dataset.screen === 'game' || document.body.dataset.screen === 'lobby') {
      S.room = null; game.stop(); show('menu'); toast('You were removed from your room.', true);
    }
  });
});
socket.on('disconnect', () => $('#net').classList.add('show'));

/* ---------- menu ---------- */
$('#name').addEventListener('change', e => {
  const n = e.target.value.trim().slice(0, 16);
  if (!n) return setName(S.name);
  S.name = n; localStorage.bwName = n; setName(n); socket.emit('setName', n);
});
$('#btn-create').onclick = () => { $('#c-err').textContent = ''; $('#c-name').value = ''; $('#m-create').classList.add('show'); $('#c-name').focus(); };
$('#btn-join').onclick = () => { show('browser'); socket.emit('listRooms', l => { S.rooms = l; renderRooms(); }); };
$$('[data-back]').forEach(b => b.onclick = () => show('menu'));
$$('[data-close]').forEach(b => b.onclick = () => b.closest('.modal').classList.remove('show'));
$$('.modal').forEach(m => m.addEventListener('mousedown', e => { if (e.target === m) m.classList.remove('show'); }));

/* ---------- create room ---------- */
const seg = { mode: '4', vis: 'public' };
$$('.seg').forEach(g => g.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  seg[g.dataset.seg] = b.dataset.val;
  if (g.dataset.seg === 'vis') { $('#pw-wrap').hidden = seg.vis !== 'private'; if (seg.vis === 'private') $('#c-pw').focus(); }
}));
$('#f-create').addEventListener('submit', e => {
  e.preventDefault();
  socket.emit('createRoom', { name: $('#c-name').value, mode: seg.mode, vis: seg.vis, password: $('#c-pw').value }, res => {
    if (!res.ok) { $('#c-err').textContent = res.error; return; }
    $('#m-create').classList.remove('show'); $('#c-pw').value = '';
    S.room = res.room; show('lobby'); renderLobby();
  });
});

/* ---------- room browser ---------- */
function renderRooms() {
  $('#open-rooms').textContent = S.rooms.length;
  const list = $('#room-list');
  if (!S.rooms.length) { list.innerHTML = '<div class="empty">No rooms yet. Go back and create one.</div>'; return; }
  list.innerHTML = '';
  for (const r of S.rooms) {
    const full = r.count >= r.max, row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<div class="c-name">${esc(r.name)}</div><div>${esc(r.host)}</div><div>${r.mode}</div><div>${r.count}/${r.max}</div>` +
      `<div class="vis ${r.vis}">${r.vis === 'private' ? 'Private' : 'Public'}</div><div></div>`;
    const b = document.createElement('button');
    b.className = 'btn primary'; b.textContent = r.inMatch ? 'In match' : full ? 'Full' : 'JOIN';
    b.disabled = r.inMatch || full;
    b.onclick = () => r.locked ? askPassword(r) : joinRoom(r.id);
    row.lastChild.appendChild(b); list.appendChild(row);
  }
}
function joinRoom(id, password, cb) {
  socket.emit('joinRoom', { id, password }, res => {
    if (cb) return cb(res);
    if (!res.ok) return toast(res.error, true);
    S.room = res.room; show('lobby'); renderLobby();
  });
}
function askPassword(r) {
  S.joinTarget = r; $('#p-room').textContent = r.name; $('#p-pw').value = ''; $('#p-err').textContent = '';
  $('#m-pass').classList.add('show'); $('#p-pw').focus();
}
$('#f-pass').addEventListener('submit', e => {
  e.preventDefault();
  joinRoom(S.joinTarget.id, $('#p-pw').value, res => {
    if (!res.ok) { $('#p-err').textContent = res.error; if (!res.wrongPassword) setTimeout(() => $('#m-pass').classList.remove('show'), 1200); return; }
    $('#m-pass').classList.remove('show'); S.room = res.room; show('lobby'); renderLobby();
  });
});
socket.on('rooms', l => { S.rooms = l; renderRooms(); });

/* ---------- lobby ---------- */
function renderLobby() {
  const r = S.room; if (!r) return;
  $('#lobby-name').textContent = r.name;
  $('#lobby-mode').textContent = `${r.mode}v${r.mode}`;
  $('#lobby-vis').textContent = r.vis === 'private' ? 'Private' : 'Public';
  const counts = {};
  for (const t of ['blue', 'red']) {
    const ps = r.players.filter(p => p.team === t); counts[t] = ps.length;
    $('#cnt-' + t).textContent = `${ps.length}/${r.size}`;
    const ul = $('#list-' + t); ul.innerHTML = '';
    for (const p of ps) {
      const li = document.createElement('li'); li.className = 'p';
      li.innerHTML = `<span>${esc(p.name)}</span>` +
        (p.pid === r.hostPid ? '<span class="tagx host">HOST</span>' : '') +
        (p.pid === S.pid ? '<span class="tagx you">YOU</span>' : '') +
        (!p.connected ? '<span class="tagx off">OFFLINE</span>' : '');
      ul.appendChild(li);
    }
    for (let i = ps.length; i < r.size; i++) { const li = document.createElement('li'); li.className = 'empty-slot'; li.textContent = 'Open slot'; ul.appendChild(li); }
  }
  const host = r.hostPid === S.pid, ready = counts.blue > 0 && counts.red > 0;
  $('#btn-start').style.display = host ? '' : 'none';
  $('#btn-start').disabled = !ready;
  $('#lobby-hint').textContent = host ? (ready ? 'Both teams are ready.' : 'Waiting for a player on each team.') : 'Waiting for the host to start the match.';
}
$('#btn-leave').onclick = leave;
$('#btn-start').onclick = () => socket.emit('startMatch', res => { if (!res.ok) toast(res.error, true); });
function leave() { socket.emit('leaveRoom', () => {}); S.room = null; game.stop(); show('menu'); }
$('#btn-leave-game').onclick = leave;
$('#btn-leave-final').onclick = leave;
$('#btn-resume').onclick = () => game.resume();

socket.on('roomState', rs => {
  if (!S.room || S.room.id !== rs.id) return;
  S.room = rs;
  if (rs.phase === 'lobby') {
    if (game.running) game.stop();
    if (document.body.dataset.screen !== 'lobby') show('lobby');
    renderLobby();
  } else game.updatePlayers(rs);
});
socket.on('matchStart', rs => { S.room = rs; show('game'); game.begin(S.pid, rs); });
socket.on('matchEnd', p => game.showFinal(p));
['round', 'snap', 'shot', 'hit', 'kill', 'ammo', 'reloading', 'correct', 'left'].forEach(ev => socket.on(ev, d => game.on(ev, d)));

setName(S.name || 'Player');
show('menu');
