'use strict';
/* BLOCK WARS: REW - authoritative game server */
const path = require('path');
console.log("SERVER FILE STARTED");
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const M = require('../shared/map.js');

const PORT = process.env.PORT || 3000;
const C = {
  HP: 100, MAG: 30, RESERVE: 120, RELOAD: 2000, FIRE: 75, BODY: 18, HEAD: 34, EYE: 1.6,
  COUNTDOWN: 3500, ROUND_END: 4500, ROUNDS: 5, ROUND_TIME: 150000, MATCH_END: 12000,
  GRACE_MATCH: 30000, GRACE_LOBBY: 15000, SPEED: 7, MAX_ROOMS: 200
};

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 5000,
  pingTimeout: 8000,
  cors: {
    origin: "https://www.crazygames.com",
    methods: ["GET", "POST"]
  }
});
app.use('/shared', express.static(path.join(__dirname, '../shared')));
app.use('/vendor/three', express.static(path.join(__dirname, '../node_modules/three/build')));
app.use(express.static(path.join(__dirname, '../public')));

const players = new Map();   // pid -> player
const rooms = new Map();     // id  -> room
const sockToPid = new Map(); // socket.id -> pid

/* ---------- helpers ---------- */
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const num = v => typeof v === 'number' && Number.isFinite(v);
const rid = () => crypto.randomBytes(4).toString('hex');
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32);

function newPlayer() {
  return {
    pid: crypto.randomUUID(), name: 'Player' + Math.floor(1000 + Math.random() * 9000), sid: null, connected: true,
    timer: null, roomId: null, team: null, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hp: C.HP, alive: false,
    mag: C.MAG, reserve: C.RESERVE, reloadUntil: 0, lastShot: 0, streak: 0, lastMove: 0, speed: 0,
    kills: 0, deaths: 0, hist: [], pwFails: []
  };
}
const P = socket => players.get(sockToPid.get(socket.id));
const sockOf = p => (p.sid ? io.sockets.sockets.get(p.sid) : null);
const members = r => r.members.map(id => players.get(id));
const teamCounts = r => {
  const c = { blue: 0, red: 0 };
  members(r).forEach(p => c[p.team]++);
  return c;
};

const roomSummary = r => ({
  id: r.id, name: r.name, host: (players.get(r.hostPid) || {}).name || '?', mode: r.mode + 'v' + r.mode,
  count: r.members.length, max: r.size * 2, vis: r.vis, locked: r.vis === 'private', inMatch: r.phase !== 'lobby'
});
const listRooms = () => [...rooms.values()].map(roomSummary);
const roomState = r => ({
  id: r.id, name: r.name, mode: r.mode, size: r.size, vis: r.vis, hostPid: r.hostPid, phase: r.phase,
  players: members(r).map(p => ({ pid: p.pid, name: p.name, team: p.team, connected: p.connected, kills: p.kills, deaths: p.deaths }))
});
let roomsDirty = false;
function broadcastRooms() {
  if (roomsDirty) return;
  roomsDirty = true;
  setImmediate(() => { roomsDirty = false; io.emit('rooms', listRooms()); });
}
const emitRoomState = r => io.to(r.id).emit('roomState', roomState(r));
const ammoMsg = p => ({ mag: p.mag, reserve: p.reserve, reloading: p.reloadUntil > 0 });

/* ---------- rooms ---------- */
function assignTeam(r) {
  const c = teamCounts(r);
  return c.blue <= c.red ? 'blue' : 'red';
}
function rebalance(r) {
  for (;;) {
    const c = teamCounts(r);
    if (Math.abs(c.blue - c.red) <= 1) return;
    const from = c.blue > c.red ? 'blue' : 'red';
    const mover = members(r).filter(p => p.team === from).pop();
    mover.team = from === 'blue' ? 'red' : 'blue';
  }
}
function joinRoom(p, r) {
  p.roomId = r.id; r.members.push(p.pid); p.team = assignTeam(r);
  p.kills = 0; p.deaths = 0; p.alive = false;
  const s = sockOf(p); if (s) s.join(r.id);
}
function destroyRoom(r) {
  clearTimeout(r.timer); rooms.delete(r.id); broadcastRooms();
}
function leaveRoom(p) {
  const r = rooms.get(p.roomId);
  p.roomId = null; p.alive = false; p.team = null;
  if (!r) return;
  r.members = r.members.filter(id => id !== p.pid);
  const s = sockOf(p); if (s) s.leave(r.id);
  if (!r.members.length) return destroyRoom(r);
  if (r.hostPid === p.pid) r.hostPid = r.members.find(id => players.get(id).connected) || r.members[0];
  if (r.phase === 'lobby') rebalance(r);
  else if (r.phase !== 'matchEnd') {
    io.to(r.id).emit('left', { pid: p.pid });
    const c = teamCounts(r);
    if (!c.blue || !c.red) { clearTimeout(r.timer); endMatch(r, true); }
    else checkRoundEnd(r);
  }
  emitRoomState(r); broadcastRooms();
}

/* ---------- match flow ---------- */
function startMatch(r) {
  r.scores = { blue: 0, red: 0 }; r.round = 0;
  members(r).forEach(p => { p.kills = 0; p.deaths = 0; });
  io.to(r.id).emit('matchStart', roomState({ ...r, phase: 'countdown' }));
  broadcastRooms();
  startRound(r);
}
function roundPayload(r) {
  const ms = r.phase === 'live' ? Math.max(0, r.roundEndsAt - Date.now())
    : r.phase === 'countdown' ? Math.max(0, r.phaseUntil - Date.now()) : 0;
  return { phase: r.phase, round: r.round, rounds: C.ROUNDS, scores: r.scores, ms, winner: r.lastWinner, spawns: r.phase === 'countdown' ? r.spawnData : undefined };
}
function startRound(r) {
  r.round++; r.phase = 'countdown'; r.phaseUntil = Date.now() + C.COUNTDOWN; r.lastWinner = null;
  const idx = { blue: 0, red: 0 }, mid = M.WORLD / 2, spawnData = {};
  for (const p of members(r)) {
    const pts = M.spawns[p.team], s = pts[idx[p.team]++ % pts.length];
    Object.assign(p, {
      x: s[0], y: 0, z: s[1], yaw: Math.atan2(-(mid - s[0]), -(mid - s[1])), pitch: 0, hp: C.HP, alive: true,
      mag: C.MAG, reserve: C.RESERVE, reloadUntil: 0, lastShot: 0, streak: 0, hist: [], speed: 0
    });
    spawnData[p.pid] = [p.x, p.y, p.z, p.yaw];
  }
  r.spawnData = spawnData;
  io.to(r.id).emit('round', roundPayload(r));
  members(r).forEach(p => { const s = sockOf(p); if (s) s.emit('ammo', ammoMsg(p)); });
  r.timer = setTimeout(() => {
    r.phase = 'live'; r.roundEndsAt = Date.now() + C.ROUND_TIME;
    members(r).forEach(p => { p.lastMove = Date.now(); });
    io.to(r.id).emit('round', roundPayload(r));
  }, C.COUNTDOWN);
}
function checkRoundEnd(r) {
  if (r.phase !== 'live') return;
  const a = { blue: 0, red: 0 };
  members(r).forEach(p => { if (p.alive) a[p.team]++; });
  if (a.blue && a.red) return;
  endRound(r, !a.blue && !a.red ? 'draw' : a.blue ? 'blue' : 'red');
}
function timeUp(r) {
  const a = { blue: 0, red: 0 }, h = { blue: 0, red: 0 };
  members(r).forEach(p => { if (p.alive) { a[p.team]++; h[p.team] += p.hp; } });
  endRound(r, a.blue !== a.red ? (a.blue > a.red ? 'blue' : 'red') : h.blue !== h.red ? (h.blue > h.red ? 'blue' : 'red') : 'draw');
}
function endRound(r, winner) {
  if (r.phase !== 'live') return;
  r.phase = 'roundEnd'; r.lastWinner = winner;
  if (winner !== 'draw') r.scores[winner]++;
  io.to(r.id).emit('round', roundPayload(r));
  r.timer = setTimeout(() => (r.round >= C.ROUNDS ? endMatch(r, false) : startRound(r)), C.ROUND_END);
}
function endMatch(r, forfeit) {
  const c = teamCounts(r);
  const winner = forfeit ? (c.blue ? 'blue' : 'red')
    : r.scores.blue === r.scores.red ? 'draw' : r.scores.blue > r.scores.red ? 'blue' : 'red';
  r.phase = 'matchEnd';
  io.to(r.id).emit('matchEnd', {
    winner, forfeit, scores: r.scores, returnMs: C.MATCH_END,
    players: members(r).map(p => ({ pid: p.pid, name: p.name, team: p.team, kills: p.kills, deaths: p.deaths }))
  });
  r.timer = setTimeout(() => {
    r.phase = 'lobby'; rebalance(r);
    members(r).forEach(p => { p.alive = false; });
    emitRoomState(r); broadcastRooms();
  }, C.MATCH_END);
  broadcastRooms();
}

/* ---------- combat ---------- */
function rayBox(o, d, mn, mx) {
  let t0 = 0, t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < mn[i] || o[i] > mx[i]) return null; continue; }
    let a = (mn[i] - o[i]) / d[i], b = (mx[i] - o[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  return t0;
}
function posAt(q, t) {
  const h = q.hist;
  if (!h.length || t >= h[h.length - 1].t) return { x: q.x, y: q.y, z: q.z };
  if (t <= h[0].t) return h[0];
  for (let i = h.length - 1; i > 0; i--) {
    if (h[i - 1].t <= t) {
      const a = h[i - 1], b = h[i], f = (t - a.t) / (b.t - a.t || 1);
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f };
    }
  }
  return h[0];
}
function finishReload(p) {
  const take = Math.min(C.MAG - p.mag, p.reserve);
  p.mag += take; p.reserve -= take; p.reloadUntil = 0;
  const s = sockOf(p); if (s) s.emit('ammo', ammoMsg(p));
}
function handleShoot(p, r, d) {
  const now = Date.now();
  if (r.phase !== 'live' || !p.alive || p.reloadUntil || now - p.lastShot < C.FIRE - 12) return;
  const s = sockOf(p);
  if (p.mag <= 0) { if (s) s.emit('ammo', ammoMsg(p)); return; }
  if (!Array.isArray(d.dir) || d.dir.length !== 3 || !d.dir.every(num)) return;
  const len = Math.hypot(...d.dir); if (len < 1e-6) return;
  p.streak = now - p.lastShot > 260 ? 0 : Math.min(p.streak + 1, 10);
  p.lastShot = now; p.mag--;
  const spread = 0.004 + (p.speed > 1 ? 0.012 : 0) + (p.y > 0.05 ? 0.02 : 0) + p.streak * 0.0022;
  let dir = d.dir.map(v => v / len + (Math.random() * 2 - 1) * spread);
  const l2 = Math.hypot(...dir); dir = dir.map(v => v / l2);
  const o = [p.x, p.y + C.EYE, p.z];
  const rt = Math.min(now, Math.max(now - 500, num(d.rt) ? d.rt : now - 100)); // lag compensation window
  const tWall = M.rayWall(o, dir, 100);
  let best = null;
  for (const q of members(r)) {
    if (!q.alive || q.pid === p.pid || q.team === p.team) continue;
    const c = posAt(q, rt);
    const th = rayBox(o, dir, [c.x - .25, c.y + 1.35, c.z - .25], [c.x + .25, c.y + 1.85, c.z + .25]);
    const tb = rayBox(o, dir, [c.x - .38, c.y, c.z - .38], [c.x + .38, c.y + 1.35, c.z + .38]);
    const t = th !== null && (tb === null || th <= tb) ? th : tb;
    if (t !== null && t < tWall && (!best || t < best.t)) best = { q, t, head: t === th };
  }
  const tEnd = best ? best.t : tWall;
  io.to(r.id).volatile.emit('shot', {
    pid: p.pid, o, e: o.map((v, i) => v + dir[i] * tEnd), hit: best ? (best.head ? 'head' : 'body') : tWall < 100 ? 'wall' : null
  });
  if (!best) return;
  const q = best.q;
  q.hp -= best.head ? C.HEAD : C.BODY;
  io.to(r.id).emit('hit', { v: q.pid, a: p.pid, hp: Math.max(0, q.hp), head: best.head });
  if (q.hp <= 0) {
    q.alive = false; q.hp = 0; p.kills++; q.deaths++; q.reloadUntil = 0;
    io.to(r.id).emit('kill', { k: p.pid, v: q.pid, head: best.head });
    checkRoundEnd(r);
  }
}

/* ---------- sockets ---------- */
io.on('connection', socket => {
  socket.on('hello', (d, ack) => {
    d = d || {};
    let p = typeof d.pid === 'string' && players.get(d.pid);
    if (!p) { p = newPlayer(); players.set(p.pid, p); }
    if (p.timer) { clearTimeout(p.timer); p.timer = null; }
    if (p.sid && p.sid !== socket.id) {
      const old = io.sockets.sockets.get(p.sid);
      sockToPid.delete(p.sid);
      if (old) old.disconnect(true);
    }
    p.sid = socket.id; p.connected = true; sockToPid.set(socket.id, p.pid);
    const nm = clean(d.name, 16); if (nm) p.name = nm;
    const r = rooms.get(p.roomId);
    if (r) socket.join(r.id); else p.roomId = null;
    let game = null;
    if (r && r.phase !== 'lobby') {
      game = {
        round: roundPayload({ ...r, phase: r.phase === 'matchEnd' ? 'roundEnd' : r.phase }),
        me: { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, hp: p.hp, alive: p.alive, mag: p.mag, reserve: p.reserve, reloading: p.reloadUntil > 0 }
      };
    }
    if (typeof ack === 'function') ack({ pid: p.pid, name: p.name, rooms: listRooms(), room: r ? roomState(r) : null, game });
    if (r) emitRoomState(r);
  });

  socket.on('setName', name => {
    const p = P(socket); const nm = clean(name, 16);
    if (!p || !nm) return;
    p.name = nm;
    const r = rooms.get(p.roomId);
    if (r) { emitRoomState(r); broadcastRooms(); }
  });

  socket.on('listRooms', ack => { if (typeof ack === 'function') ack(listRooms()); });

  socket.on('createRoom', (d, ack) => {
    const p = P(socket); if (!p || typeof ack !== 'function') return;
    d = d || {};
    if (p.roomId && rooms.has(p.roomId)) return ack({ ok: false, error: 'Leave your current room first.' });
    if (rooms.size >= C.MAX_ROOMS) return ack({ ok: false, error: 'Server is full. Try again later.' });
    const name = clean(d.name, 24) || `${p.name}'s room`;
    if (name.length < 3) return ack({ ok: false, error: 'Room name must be at least 3 characters.' });
    const size = Number(d.mode) === 6 ? 6 : 4;
    const vis = d.vis === 'private' ? 'private' : 'public';
    const r = { id: rid(), name, mode: size, size, vis, hostPid: p.pid, members: [], phase: 'lobby', round: 0, scores: { blue: 0, red: 0 }, timer: null };
    if (vis === 'private') {
      const pw = String(d.password || '');
      if (pw.length < 3 || pw.length > 32) return ack({ ok: false, error: 'Private rooms need a password of 3-32 characters.' });
      r.salt = crypto.randomBytes(16); r.hash = hashPw(pw, r.salt);
    }
    rooms.set(r.id, r);
    joinRoom(p, r);
    ack({ ok: true, room: roomState(r) });
    emitRoomState(r); broadcastRooms();
  });

  socket.on('joinRoom', (d, ack) => {
    const p = P(socket); if (!p || typeof ack !== 'function') return;
    d = d || {};
    const r = rooms.get(String(d.id));
    if (p.roomId && rooms.has(p.roomId)) return ack({ ok: false, error: 'Leave your current room first.' });
    if (!r) return ack({ ok: false, error: 'That room no longer exists.' });
    if (r.phase !== 'lobby') return ack({ ok: false, error: 'A match is in progress in that room.' });
    if (r.members.length >= r.size * 2) return ack({ ok: false, error: 'That room is full.' });
    if (r.vis === 'private') {
      const now = Date.now();
      p.pwFails = p.pwFails.filter(t => now - t < 60000);
      if (p.pwFails.length >= 5) return ack({ ok: false, error: 'Too many wrong passwords. Wait a minute and try again.' });
      const given = hashPw(String(d.password || '').slice(0, 64), r.salt);
      if (!crypto.timingSafeEqual(given, r.hash)) { p.pwFails.push(now); return ack({ ok: false, error: 'Wrong password.', wrongPassword: true }); }
    }
    joinRoom(p, r);
    ack({ ok: true, room: roomState(r) });
    emitRoomState(r); broadcastRooms();
  });

  socket.on('leaveRoom', ack => {
    const p = P(socket); if (!p) return;
    leaveRoom(p);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('startMatch', ack => {
    const p = P(socket); const r = p && rooms.get(p.roomId);
    const reply = o => typeof ack === 'function' && ack(o);
    if (!r || r.hostPid !== p.pid) return reply({ ok: false, error: 'Only the host can start the match.' });
    if (r.phase !== 'lobby') return reply({ ok: false, error: 'Match already running.' });
    const c = teamCounts(r);
    if (!c.blue || !c.red) return reply({ ok: false, error: 'Need at least one player on each team.' });
    reply({ ok: true }); startMatch(r);
  });

  socket.on('move', m => {
    const p = P(socket); const r = p && rooms.get(p.roomId);
    if (!r || !m || !num(m.x) || !num(m.y) || !num(m.z) || !num(m.yaw) || !num(m.pitch)) return;
    p.yaw = m.yaw; p.pitch = Math.max(-1.6, Math.min(1.6, m.pitch));
    if (r.phase !== 'live' || !p.alive) return;
    const now = Date.now(), dt = Math.min((now - p.lastMove) / 1000, 0.5); p.lastMove = now;
    const dist = Math.hypot(m.x - p.x, m.z - p.z);
    if (dist > C.SPEED * dt * 1.5 + 0.4 || m.y < -0.05 || m.y > 2.2 || Math.abs(m.y - p.y) > 9 * dt + 0.3 || M.blocked(m.x, m.z, M.PR - 0.03)) {
      socket.emit('correct', { x: p.x, y: p.y, z: p.z }); return;
    }
    p.speed = dt > 0 ? p.speed * 0.5 + (dist / dt) * 0.5 : p.speed;
    p.x = m.x; p.y = Math.max(0, m.y); p.z = m.z;
  });

  socket.on('shoot', d => {
    const p = P(socket); const r = p && rooms.get(p.roomId);
    if (r && d) handleShoot(p, r, d);
  });

  socket.on('reload', () => {
    const p = P(socket); const r = p && rooms.get(p.roomId);
    if (!r || r.phase !== 'live' || !p.alive || p.reloadUntil || p.mag >= C.MAG || p.reserve <= 0) return;
    p.reloadUntil = Date.now() + C.RELOAD;
    io.to(r.id).emit('reloading', { pid: p.pid });
    socket.emit('ammo', ammoMsg(p));
  });

  socket.on('disconnect', () => {
    const pid = sockToPid.get(socket.id); if (!pid) return;
    sockToPid.delete(socket.id);
    const p = players.get(pid);
    if (!p || p.sid !== socket.id) return;
    p.connected = false; p.sid = null;
    const r = rooms.get(p.roomId);
    if (r) emitRoomState(r);
    p.timer = setTimeout(() => { if (p.roomId) leaveRoom(p); players.delete(pid); }, r && r.phase !== 'lobby' ? C.GRACE_MATCH : C.GRACE_LOBBY);
  });
});

/* ---------- 20 Hz simulation tick: snapshots, reloads, round timer ---------- */
setInterval(() => {
  const now = Date.now();
  for (const r of rooms.values()) {
    if (r.phase === 'lobby') continue;
    const list = [];
    for (const p of members(r)) {
      if (p.reloadUntil && now >= p.reloadUntil) finishReload(p);
      p.hist.push({ t: now, x: p.x, y: p.y, z: p.z });
      while (p.hist.length && now - p.hist[0].t > 1000) p.hist.shift();
      list.push([p.pid, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +p.yaw.toFixed(3), +p.pitch.toFixed(3), p.hp, p.alive ? 1 : 0, p.reloadUntil ? 1 : 0]);
    }
    if (r.phase === 'live' && now >= r.roundEndsAt) timeUp(r);
    io.to(r.id).volatile.emit('snap', { t: now, p: list });
  }
}, 50);

server.listen(PORT, () => console.log(`BLOCK WARS: REW running on http://localhost:${PORT}`));
