import * as THREE from 'three';
import { Sound } from './audio.js';

const M = window.REWMap;
const EYE = 1.6, RELOAD_MS = 2000, MAG = 30, INTERP = 100;
const TEAM = { blue: 0x3d8bff, red: 0xff4d4d };
const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const lerpAng = (a, b, f) => a + ((((b - a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI) * f;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- procedural pixel textures ---------- */
function pixTex(size, fn, repeat) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [r, gr, b] = fn(x, y); g.fillStyle = `rgb(${r | 0},${gr | 0},${b | 0})`; g.fillRect(x, y, 1, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; if (repeat) t.repeat.set(repeat, repeat);
  return t;
}
const noise = (x, y) => Math.abs((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1);

/* ---------- shared geometry / materials ---------- */
const BOX = new THREE.BoxGeometry(1, 1, 1);
const lamCache = {}, gunCache = {};
const lam = c => (lamCache[c] ||= new THREE.MeshLambertMaterial({ color: c }));
const gunMat = c => (gunCache[c] ||= new THREE.MeshPhongMaterial({ color: c, shininess: 55, specular: 0x555555 }));
function part(parent, w, h, d, x, y, z, color, mat = lam) {
  const m = new THREE.Mesh(BOX, mat(color)); m.scale.set(w, h, d); m.position.set(x, y, z);
  m.castShadow = mat === lam; parent.add(m); return m;
}

let flashTex = null;
function flashMaterial() {
  if (!flashTex) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 30);
    gr.addColorStop(0, '#fff'); gr.addColorStop(.3, '#ffd27a'); gr.addColorStop(1, 'rgba(255,120,20,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#ffe9a8'; g.fillRect(30, 2, 4, 60); g.fillRect(2, 30, 60, 4);
    flashTex = new THREE.CanvasTexture(c);
  }
  return new THREE.MeshBasicMaterial({ map: flashTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
}
function makeFlash(size) {
  const g = new THREE.Group(), mat = flashMaterial();
  for (let i = 0; i < 2; i++) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat); p.rotation.z = i * Math.PI / 4; g.add(p);
    const q = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat); q.rotation.y = Math.PI / 2; q.rotation.z = i * Math.PI / 4; g.add(q);
  }
  g.visible = false; return g;
}

/* ---------- MP5 model (barrel points along -Z) ---------- */
function buildMP5() {
  const g = new THREE.Group();
  const P = (w, h, d, x, y, z, c, par = g) => part(par, w, h, d, x, y, z, c, gunMat);
  P(.056, .076, .30, 0, 0, 0, 0x2b2e34);                 // receiver
  P(.04, .014, .26, 0, .045, -.01, 0x1b1d21);             // top rail
  P(.034, .03, .03, 0, .06, .115, 0x15161a);              // rear sight drum
  P(.012, .04, .012, 0, .06, -.30, 0x15161a);             // front sight post
  P(.066, .062, .17, 0, -.006, -.235, 0x24262b);          // handguard
  P(.07, .008, .17, 0, .026, -.235, 0x3a3d44);            // handguard cap
  P(.022, .022, .10, 0, .004, -.38, 0x4b5059);            // barrel
  P(.034, .034, .035, 0, .004, -.43, 0x1a1b1f);           // flash hider
  P(.036, .052, .21, 0, 0, .255, 0x23252a);               // stock
  P(.042, .085, .022, 0, -.005, .37, 0x15161a);           // butt plate
  P(.04, .11, .05, 0, -.092, .118, 0x1b1c20).rotation.x = .3; // pistol grip
  P(.012, .012, .09, 0, -.052, .06, 0x2b2e34);            // trigger guard (bottom)
  P(.016, .016, .035, .04, .012, -.09, 0x4b5059);         // charging handle
  const mag = new THREE.Group(); mag.position.set(0, -.04, -.04); g.add(mag);
  P(.034, .10, .052, 0, -.05, 0, 0x16171a, mag);
  P(.034, .09, .052, 0, -.14, -.018, 0x16171a, mag).rotation.x = .25;
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, .004, -.455); g.add(muzzle);
  return { g, mag, muzzle };
}

function nameSprite(text, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.font = 'bold 30px sans-serif'; g.textAlign = 'center'; g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 10, 256, 44);
  g.fillStyle = '#' + color.toString(16).padStart(6, '0'); g.fillText(text, 128, 44, 240);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
  s.scale.set(1.4, .35, 1); s.position.y = 2.25; s.renderOrder = 10; return s;
}

/* ---------- blocky player model (feet at y=0, faces -Z) ---------- */
function buildPlayer(team, name, mate) {
  const root = new THREE.Group(), col = TEAM[team];
  const legC = team === 'blue' ? 0x232a45 : 0x452323, skin = 0xe0ac86;
  const legL = new THREE.Group(), legR = new THREE.Group();
  legL.position.set(-.16, .65, 0); legR.position.set(.16, .65, 0); root.add(legL, legR);
  part(legL, .28, .65, .28, 0, -.325, 0, legC); part(legR, .28, .65, .28, 0, -.325, 0, legC);
  part(root, .6, .7, .32, 0, 1.0, 0, col);
  const headMats = [skin, skin, 0x3b2a1c, skin, skin, 0].map((c, i) => {
    if (i !== 5) return lam(c);
    const t = pixTex(8, (x, y) => ((y === 3 && (x === 2 || x === 5)) ? [30, 30, 40] : (y === 5 && x > 2 && x < 5) ? [150, 80, 70] : [224, 172, 134]));
    return new THREE.MeshLambertMaterial({ map: t });
  });
  const head = new THREE.Mesh(BOX, headMats); head.scale.set(.5, .5, .5); head.position.set(0, 1.6, 0); head.castShadow = true; root.add(head);
  const aim = new THREE.Group(); aim.position.set(0, 1.22, 0); root.add(aim);
  part(aim, .16, .16, .5, .32, -.08, -.18, col).rotation.y = .25;
  part(aim, .16, .16, .5, -.26, -.1, -.3, col).rotation.y = -.5;
  part(aim, .12, .12, .12, .2, -.1, -.46, skin); part(aim, .12, .12, .12, -.08, -.14, -.5, skin);
  const gun = buildMP5(); gun.g.position.set(.1, -.14, -.34); aim.add(gun.g);
  const flash = makeFlash(.3); gun.muzzle.add(flash);
  if (mate) root.add(nameSprite(name, col));
  return { root, head, aim, legL, legR, muzzle: gun.muzzle, flash };
}

/* ====================================================================== */
export class Game {
  constructor(canvas, socket) {
    this.canvas = canvas; this.socket = socket; this.sound = new Sound();
    this.running = false; this.inited = false; this.keys = {}; this.pid = null;
    this.remotes = new Map(); this.players = []; this.stats = {}; this.team = 'blue';
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0; this.recoil = 0; this.vy = 0; this.grounded = true; this.speed = 0;
    this.hp = 100; this.mag = MAG; this.reserve = 120; this.alive = false; this.live = false; this.phase = 'lobby';
    this.reloading = false; this.reloadStart = 0; this.reloadSteps = 0; this.lastShot = 0; this.firing = false; this.lastFire = 0;
    this.snapT = 0; this.snapLocal = 0; this.sens = +(localStorage.bwSens || 1); this.locked = false;
    this.scores = { blue: 0, red: 0 }; this.spec = null; this.finalShown = false; this.lastSend = 0;
    this.cdUntil = 0; this.roundUntil = 0; this.lastCd = 0; this.shake = 0;
    this.vm = { kick: 0, bobPhase: 0, sprint: 0, flash: 0 };
    this.tracers = []; this.parts = []; this.flashT = 0;
    this.bindInput();
  }

  /* ---------- one-time 3D setup ---------- */
  init3D() {
    if (this.inited) return; this.inited = true;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5)); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.autoClear = false;
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color(0x9cc4ee); this.scene.fog = new THREE.Fog(0x9cc4ee, 38, 105);
    this.camera = new THREE.PerspectiveCamera(75, 1, 0.05, 150); this.camera.rotation.order = 'YXZ';
    this.vmScene = new THREE.Scene(); this.vmCam = new THREE.PerspectiveCamera(60, 1, 0.01, 5);
    this.vmScene.add(new THREE.AmbientLight(0xffffff, 1.3)); const vl = new THREE.DirectionalLight(0xfff0d8, 2.2); vl.position.set(.4, 1, .6); this.vmScene.add(vl);
    this.buildWorld(); this.buildViewmodel(); this.resize();
    addEventListener('resize', () => this.resize());
    this.mlight = new THREE.PointLight(0xffa850, 0, 9, 2); this.scene.add(this.mlight);
    const tm = new THREE.MeshBasicMaterial({ color: 0xffe6a0, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
    for (let i = 0; i < 60; i++) { const m = new THREE.Mesh(BOX, tm); m.visible = false; this.scene.add(m); this.tracers.push({ m, life: 0 }); }
    for (let i = 0; i < 140; i++) {
      const m = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ color: 0xffffff })); m.visible = false; this.scene.add(m);
      this.parts.push({ m, life: 0, v: new THREE.Vector3() });
    }
  }
  resize() {
    if (!this.renderer) return;
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.camera.aspect = this.vmCam.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix(); this.vmCam.updateProjectionMatrix();
  }

  buildWorld() {
    const S = this.scene, W = M.WORLD, C = M.CELL;
    S.add(new THREE.HemisphereLight(0xdfeaff, 0x6a5a48, 1.1));
    const sun = new THREE.DirectionalLight(0xfff0d0, 2.2);
    sun.position.set(W * .85, 62, W * .15); sun.target.position.set(W / 2, 0, W / 2); S.add(sun, sun.target);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -W * .75, right: W * .75, top: W * .75, bottom: -W * .75, near: 1, far: 170 });
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, W), new THREE.MeshLambertMaterial({
      map: pixTex(16, (x, y) => { const c = ((x >> 3) + (y >> 3)) & 1, n = noise(x, y) * 14; return c ? [96 + n, 112 + n, 84 + n] : [84 + n, 98 + n, 74 + n]; }, W)
    }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(W / 2, 0, W / 2); floor.receiveShadow = true; S.add(floor);
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshLambertMaterial({ color: 0x5b7a45 }));
    outer.rotation.x = -Math.PI / 2; outer.position.set(W / 2, -0.05, W / 2); S.add(outer);

    // wall cubes (1x1x1 voxels), only those with an exposed face
    const solid = (x, y, z) => y < 0 ? true : y >= M.WALL_H ? false : M.isWall(Math.floor(x / C), Math.floor(z / C));
    const cubes = [];
    for (let z = 0; z < W; z++) for (let x = 0; x < W; x++) {
      if (!M.isWall(Math.floor(x / C), Math.floor(z / C))) continue;
      for (let y = 0; y < M.WALL_H; y++) {
        if (!(solid(x + 1, y, z) && solid(x - 1, y, z) && solid(x, y + 1, z) && solid(x, y - 1, z) && solid(x, y, z + 1) && solid(x, y, z - 1))) cubes.push([x, y, z]);
      }
    }
    const wallTex = pixTex(16, (x, y) => {
      const mortar = (y % 4 === 3) || ((x + ((y >> 2) & 1) * 4) % 8 === 7), v = noise(x, y) * 22;
      return mortar ? [86, 88, 94] : [148 + v, 150 + v, 158 + v];
    });
    const walls = new THREE.InstancedMesh(BOX, new THREE.MeshLambertMaterial({ map: wallTex }), cubes.length);
    const d = new THREE.Object3D(), col = new THREE.Color();
    cubes.forEach(([x, y, z], i) => {
      d.position.set(x + .5, y + .5, z + .5); d.updateMatrix(); walls.setMatrixAt(i, d.matrix);
      const t = clamp(((x + z) / (2 * W) - .3) / .4, 0, 1), br = (.82 + y * .1) * rnd(.93, 1.05);
      col.setRGB(lerp(.78, 1, t) * br * lerp(.9, 1.05, t), lerp(.88, .82, t) * br * lerp(.95, 1, t), lerp(1.05, .8, t) * br);
      walls.setColorAt(i, col);
    });
    walls.castShadow = walls.receiveShadow = true; S.add(walls);

    // glowing lamp blocks set into wall faces
    const lamps = [];
    for (let iz = 1; iz < M.N - 1; iz++) for (let ix = 1; ix < M.N - 1; ix++) {
      if (!M.isWall(ix, iz)) continue;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!M.isWall(ix + dx, iz + dz) && Math.random() < .09) lamps.push([(ix + .5) * C + dx * (C / 2 + .03), 1.5, (iz + .5) * C + dz * (C / 2 + .03), dx ? .06 : .7, dz ? .06 : .7]);
      }
    }
    const lm = new THREE.InstancedMesh(BOX, new THREE.MeshBasicMaterial({ color: 0xffdf8a }), lamps.length);
    lamps.forEach(([x, y, z, sx, sz], i) => { d.position.set(x, y, z); d.scale.set(sx, .7, sz); d.updateMatrix(); lm.setMatrixAt(i, d.matrix); });
    S.add(lm);

    // team spawn pads
    for (const t of ['blue', 'red']) for (const [x, z] of M.spawns[t]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(C - .3, C - .3), new THREE.MeshBasicMaterial({ color: TEAM[t], transparent: true, opacity: .45 }));
      p.rotation.x = -Math.PI / 2; p.position.set(x, .02, z); S.add(p);
    }
    // voxel clouds
    this.clouds = new THREE.Group();
    const cm = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .9, fog: false });
    for (let i = 0; i < 16; i++) {
      const c = new THREE.Mesh(BOX, cm); c.scale.set(rnd(10, 22), 2, rnd(5, 10)); c.position.set(rnd(-60, W + 60), rnd(42, 52), rnd(-60, W + 60)); this.clouds.add(c);
    }
    S.add(this.clouds);
  }

  buildViewmodel() {
    const mp5 = buildMP5(); this.vmGun = mp5;
    this.vmRoot = new THREE.Group(); this.vmRoot.add(mp5.g); this.vmScene.add(this.vmRoot);
    const skin = 0xe0ac86;
    this.vmSleeve = [];
    const S = (w, h, d, x, y, z, c, rx = 0, ry = 0) => { const m = part(mp5.g, w, h, d, x, y, z, c, gunMat); m.rotation.set(rx, ry, 0); return m; };
    S(.062, .05, .09, 0, -.058, -.235, skin);                  // left hand under handguard
    this.sleeveL = S(.07, .07, .30, -.045, -.085, -.07, 0x3d8bff, .0, .12); // left forearm
    S(.05, .08, .06, 0, -.09, .13, skin);                      // right hand on grip
    this.sleeveR = S(.07, .07, .30, .055, -.12, .27, 0x3d8bff, -.12, -.05); // right forearm
    this.vmFlash = makeFlash(.2); mp5.muzzle.add(this.vmFlash);
  }
  setSleeves(team) { for (const s of [this.sleeveL, this.sleeveR]) s.material = gunMat(TEAM[team]); }

  /* ---------- lifecycle ---------- */
  begin(pid, rs, resume) {
    this.init3D(); this.pid = pid; this.finalShown = false;
    this.clearRemotes(); this.cacheHud();
    this.running = true; this.phase = 'countdown'; this.live = false; this.alive = false; this.spec = null;
    this.stats = {}; this.updatePlayers(rs);
    $('#final').classList.remove('show'); $('#scoreboard').classList.remove('show');
    this.canvas.style.display = 'block'; this.resize();
    this.sound.init();
    $('#sens').value = this.sens; $('#vol').value = this.sound.vol;
    this.showPause(true);
    if (resume) {
      const m = resume.me;
      this.pos.set(m.x, m.y, m.z); this.yaw = m.yaw; this.pitch = m.pitch; this.hp = m.hp; this.alive = m.alive; this.mag = m.mag; this.reserve = m.reserve;
      this.reloading = m.reloading; this.reloadStart = performance.now(); this.setHp(); this.setAmmo();
      this.onRound(resume.round, true);
    }
    this.last = performance.now();
    if (!this.looping) { this.looping = true; requestAnimationFrame(t => this.loop(t)); }
  }
  stop() {
    this.running = false;
    if (document.pointerLockElement) document.exitPointerLock();
    this.clearRemotes();
    $('#pause').classList.remove('show'); $('#final').classList.remove('show'); $('#scoreboard').classList.remove('show');
    this.canvas.style.display = 'none';
  }
  clearRemotes() { for (const r of this.remotes.values()) this.scene.remove(r.model.root); this.remotes.clear(); }

  updatePlayers(rs) {
    this.players = rs.players;
    const me = rs.players.find(p => p.pid === this.pid); if (me) { this.team = me.team; this.setSleeves(me.team); }
    for (const p of rs.players) {
      this.stats[p.pid] ||= { k: 0, d: 0 };
      if (rs.phase === 'lobby' || !this.stats[p.pid].init) { this.stats[p.pid].k = p.kills; this.stats[p.pid].d = p.deaths; this.stats[p.pid].init = true; }
      if (p.pid === this.pid || this.remotes.has(p.pid)) continue;
      const model = buildPlayer(p.team, p.name, p.team === this.team);
      model.root.visible = false; this.scene.add(model.root);
      this.remotes.set(p.pid, { pid: p.pid, team: p.team, name: p.name, model, buf: [], alive: false, hp: 100, rel: false, phase: 0, lx: 0, lz: 0, flash: 0 });
    }
    for (const [pid, r] of this.remotes) if (!rs.players.some(p => p.pid === pid)) { this.scene.remove(r.model.root); this.remotes.delete(pid); }
    this.updateAliveHud();
  }

  /* ---------- input ---------- */
  bindInput() {
    const c = this.canvas;
    addEventListener('keydown', e => {
      if (!this.running) return;
      if (['Tab', 'Space'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys[e.code] = true;
      if (e.code === 'KeyR') this.reload();
      if (e.code === 'Tab') { $('#scoreboard').classList.add('show'); this.renderScoreboard(); }
    });
    addEventListener('keyup', e => {
      this.keys[e.code] = false;
      if (e.code === 'Tab') $('#scoreboard').classList.remove('show');
    });
    addEventListener('blur', () => { this.keys = {}; this.firing = false; });
    addEventListener('mousemove', e => {
      if (!this.locked) return;
      this.yaw -= e.movementX * 0.0022 * this.sens;
      this.pitch = clamp(this.pitch - e.movementY * 0.0022 * this.sens, -1.5, 1.5);
    });
    addEventListener('mousedown', e => {
      if (!this.locked || e.button !== 0) return;
      this.firing = true;
      if (this.running && !this.alive) this.cycleSpec();
    });
    addEventListener('mouseup', e => { if (e.button === 0) this.firing = false; });
    addEventListener('contextmenu', e => { if (this.running) e.preventDefault(); });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === c;
      if (this.locked) { $('#pause').classList.remove('show'); }
      else { this.keys = {}; this.firing = false; if (this.running && !this.finalShown) this.showPause(false); }
    });
    $('#sens').addEventListener('input', e => { this.sens = +e.target.value; localStorage.bwSens = this.sens; });
    $('#vol').addEventListener('input', e => this.sound.setVolume(+e.target.value));
  }
  showPause(first) {
    $('#pause-title').textContent = first ? 'Ready?' : 'Paused';
    $('#pause-sub').textContent = first ? 'Click Resume to capture your mouse and start playing.' : 'The match keeps running while you are paused.';
    $('#btn-resume').textContent = first ? 'Play' : 'Resume';
    $('#pause').classList.add('show');
  }
  resume() { this.sound.init(); this.canvas.requestPointerLock(); }

  /* ---------- network events ---------- */
  on(ev, d) {
    const fn = { round: 'onRound', snap: 'onSnap', shot: 'onShot', hit: 'onHit', kill: 'onKill', ammo: 'onAmmo', reloading: 'onReloading', correct: 'onCorrect', left: 'onLeft' }[ev];
    if (this.running && fn) this[fn](d);
  }
  serverNow() { return this.snapT + (performance.now() - this.snapLocal); }

  onRound(p, resumed) {
    this.phase = p.phase; this.scores = p.scores; this.round = p.round;
    $('#sc-blue').textContent = p.scores.blue; $('#sc-red').textContent = p.scores.red;
    $('#h-round').textContent = `ROUND ${p.round}/${p.rounds || 5}`;
    const now = performance.now();
    if (p.phase === 'countdown') {
      this.live = false; this.alive = true; this.spec = null; this.hp = 100; this.mag = MAG; this.reserve = 120; this.reloading = false; this.recoil = 0;
      this.cdUntil = now + p.ms; this.lastCd = 0;
      if (p.spawns) {
        const s = p.spawns[this.pid];
        if (s) { this.pos.set(s[0], s[1], s[2]); this.yaw = s[3]; this.pitch = 0; this.vel.set(0, 0, 0); this.vy = 0; }
        for (const r of this.remotes.values()) {
          const q = p.spawns[r.pid]; r.alive = true; r.rel = false;
          if (q) { r.buf = [{ t: 0, x: q[0], y: q[1], z: q[2], yaw: q[3], pitch: 0 }]; r.lx = q[0]; r.lz = q[2]; }
          r.model.root.visible = true;
        }
      }
      this.setHp(); this.setAmmo(); this.updateAliveHud(); this.announce(`ROUND ${p.round}`, '', ' ');
    } else if (p.phase === 'live') {
      this.live = true; this.roundUntil = now + p.ms;
      if (!resumed || this.alive) this.announce('FIGHT', '', '', 900);
      this.sound.beep(900, .25, .3);
    } else if (p.phase === 'roundEnd') {
      this.live = false;
      const w = p.winner;
      this.announce(w === 'draw' ? 'ROUND DRAW' : `${w.toUpperCase()} WINS THE ROUND`, w === 'draw' ? '' : w, `Score ${p.scores.blue} - ${p.scores.red}`);
    }
  }
  onSnap(s) {
    this.snapT = s.t; this.snapLocal = performance.now();
    for (const e of s.p) {
      const [pid, x, y, z, yaw, pitch, hp, al, rel] = e;
      if (pid === this.pid) continue;
      const r = this.remotes.get(pid); if (!r) continue;
      r.buf.push({ t: s.t, x, y, z, yaw, pitch }); if (r.buf.length > 14) r.buf.shift();
      r.hp = hp; r.rel = !!rel;
      if (r.alive && !al) this.remoteDied(r);
      else if (!r.alive && al && this.phase !== 'roundEnd') { r.alive = true; r.model.root.visible = true; } // resume mid-round
    }
  }
  onShot(s) {
    const o = new THREE.Vector3(...s.o), e = new THREE.Vector3(...s.e), mine = s.pid === this.pid;
    let from;
    if (mine) {
      const f = new THREE.Vector3(); this.camera.getWorldDirection(f);
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      from = this.camera.position.clone().addScaledVector(f, .55).addScaledVector(right, .12).add(new THREE.Vector3(0, -.1, 0));
    } else {
      const r = this.remotes.get(s.pid); if (!r) return;
      r.model.root.updateMatrixWorld(true); from = new THREE.Vector3(); r.model.muzzle.getWorldPosition(from);
      r.model.flash.visible = true; r.flash = .05;
      const d = o.distanceTo(this.camera.position), dir = o.clone().sub(this.camera.position).setY(0).normalize();
      const pan = dir.x * Math.cos(this.yaw) - dir.z * Math.sin(this.yaw);
      this.sound.shot(clamp(1 - d / 55, .08, .75), pan);
      this.mlight.position.copy(from); this.mlight.intensity = 3; this.flashT = .05;
    }
    this.tracer(from, e);
    if (s.hit === 'wall') this.burst(e, 0xaaaab4, 5, 2.5);
    else if (s.hit) this.burst(e, 0xd02828, 8, 3);
  }
  onHit(h) {
    if (h.a === this.pid) {
      const hm = $('#hitmark'); hm.classList.remove('on'); hm.classList.toggle('head', !!h.head); void hm.offsetWidth; hm.classList.add('on');
      clearTimeout(this.hmT); this.hmT = setTimeout(() => hm.classList.remove('on'), 70); this.sound.hit(h.head);
    }
    if (h.v === this.pid) {
      this.hp = h.hp; this.setHp(); this.sound.hurt(); this.shake = .6;
      const d = $('#damage'); d.classList.remove('on'); void d.offsetWidth; d.classList.add('on'); setTimeout(() => d.classList.remove('on'), 80);
    }
  }
  onKill(k) {
    const kp = this.players.find(p => p.pid === k.k), vp = this.players.find(p => p.pid === k.v);
    if (this.stats[k.k]) this.stats[k.k].k++; if (this.stats[k.v]) this.stats[k.v].d++;
    if (kp && vp) {
      const el = document.createElement('div'); el.className = 'kf';
      el.innerHTML = `<span class="${kp.team[0]}">${esc(kp.name)}</span> ${k.head ? '<em>HEADSHOT</em> ' : ''}&rarr; <span class="${vp.team[0]}">${esc(vp.name)}</span>`;
      $('#killfeed').appendChild(el); setTimeout(() => el.remove(), 5000);
      while ($('#killfeed').children.length > 5) $('#killfeed').firstChild.remove();
    }
    if (k.v === this.pid) this.die();
    else { const r = this.remotes.get(k.v); if (r && r.alive) this.remoteDied(r); }
    this.updateAliveHud();
  }
  onAmmo(a) {
    this.mag = a.mag; this.reserve = a.reserve;
    if (a.reloading && !this.reloading) { this.reloading = true; this.reloadStart = performance.now(); this.reloadSteps = 0; }
    else if (!a.reloading) this.reloading = false;
    this.setAmmo();
  }
  onReloading(d) { if (d.pid !== this.pid) { const r = this.remotes.get(d.pid); if (r) this.sound.click(0, .15); } }
  onCorrect(c) { this.pos.set(c.x, c.y, c.z); this.vel.set(0, 0, 0); this.vy = 0; }
  onLeft(d) { const r = this.remotes.get(d.pid); if (r) { r.alive = false; r.model.root.visible = false; } this.updateAliveHud(); }

  remoteDied(r) {
    r.alive = false; r.model.root.visible = false;
    const p = new THREE.Vector3(r.model.root.position.x, 1, r.model.root.position.z);
    this.burst(p, TEAM[r.team], 22, 4.5);
    if (this.spec === r.pid) this.cycleSpec(true);
    this.updateAliveHud();
  }
  die() {
    this.alive = false; this.firing = false; this.reloading = false; this.vm.flash = 0; this.shake = 0;
    this.announce('ELIMINATED', 'red', 'Spectating until the round ends. Click to switch player.');
    this.cycleSpec(true);
  }
  cycleSpec(keep) {
    const alive = [...this.remotes.values()].filter(r => r.alive).sort((a, b) => (b.team === this.team) - (a.team === this.team));
    if (!alive.length) { this.spec = null; return; }
    const i = alive.findIndex(r => r.pid === this.spec);
    this.spec = alive[keep && i >= 0 ? i : (i + 1) % alive.length].pid;
  }

  /* ---------- actions ---------- */
  reload() {
    if (!this.live || !this.alive || this.reloading || this.mag >= MAG || this.reserve <= 0) return;
    this.socket.emit('reload');
  }
  shoot(now) {
    this.lastShot = now; this.mag--; this.setAmmo();
    const dir = new THREE.Vector3(); this.camera.getWorldDirection(dir);
    this.socket.emit('shoot', { dir: [dir.x, dir.y, dir.z], rt: this.serverNow() - INTERP });
    this.vm.kick = Math.min(this.vm.kick + 1, 2.2); this.vm.flash = .045; this.vmFlash.visible = true; this.vmFlash.rotation.z = rnd(0, 6.28);
    this.recoil += rnd(.008, .014); this.yaw += rnd(-.0025, .0025);
    const f = new THREE.Vector3(); this.camera.getWorldDirection(f);
    this.mlight.position.copy(this.camera.position).addScaledVector(f, .7); this.mlight.intensity = 3; this.flashT = .05;
    this.sound.shot(1, 0);
    if (this.mag === 0) setTimeout(() => this.reload(), 180);
  }

  /* ---------- effects ---------- */
  tracer(a, b) {
    const t = this.tracers.find(x => x.life <= 0); const len = a.distanceTo(b); if (!t || len < 1) return;
    t.m.position.copy(a).add(b).multiplyScalar(.5); t.m.scale.set(.03, .03, len); t.m.lookAt(b); t.m.visible = true; t.life = .07;
  }
  burst(p, color, n, speed) {
    for (let i = 0; i < n; i++) {
      const q = this.parts.find(x => x.life <= 0); if (!q) return;
      q.m.material.color.setHex(color); q.m.scale.setScalar(rnd(.04, .09)); q.m.position.copy(p); q.m.visible = true;
      q.v.set(rnd(-1, 1), rnd(-.2, 1.4), rnd(-1, 1)).multiplyScalar(speed * rnd(.4, 1)); q.life = rnd(.35, .7);
    }
  }

  /* ---------- HUD ---------- */
  cacheHud() { this.h = { hp: $('#hp'), hpbar: $('#hpbar i'), mag: $('#mag'), res: $('#reserve'), ammo: $('#ammo'), rt: $('#reloadtxt'), cross: $('#crosshair'), timer: $('#h-timer'), ann: $('#announce'), sub: $('#sub-announce'), spec: $('#spec') }; }
  setHp() {
    const h = this.h; h.hp.textContent = Math.max(0, Math.round(this.hp)); h.hpbar.style.width = clamp(this.hp, 0, 100) + '%';
    h.hpbar.style.background = this.hp > 60 ? 'var(--ok)' : this.hp > 30 ? 'var(--gold)' : 'var(--red)';
    $('#damage').classList.toggle('low', this.hp > 0 && this.hp <= 30 && this.alive);
  }
  setAmmo() { this.h.mag.textContent = this.mag; this.h.res.textContent = this.reserve; this.h.ammo.classList.toggle('low', this.mag <= 6); this.h.rt.textContent = this.reloading ? 'RELOADING' : (this.mag === 0 ? 'PRESS R' : ''); }
  announce(t, cls, sub, ms) {
    const a = this.h.ann; a.textContent = t; a.className = cls || ''; a.style.opacity = 1;
    this.h.sub.textContent = sub || ''; clearTimeout(this.annT);
    if (ms) this.annT = setTimeout(() => { a.style.opacity = 0; this.h.sub.textContent = ''; }, ms);
  }
  updateAliveHud() {
    const cnt = { blue: [], red: [] };
    for (const p of this.players) {
      const alive = p.pid === this.pid ? this.alive : (this.remotes.get(p.pid) || {}).alive;
      cnt[p.team].push(!!alive);
    }
    for (const t of ['blue', 'red']) $('#al-' + t).innerHTML = cnt[t].map(a => `<i class="${a ? 'on' : ''}"></i>`).join('');
  }
  renderScoreboard() {
    const box = $('#scoreboard'); if (!box.classList.contains('show')) return;
    let html = '';
    for (const t of ['blue', 'red']) {
      html += `<div class="sb-${t}"><h4>${t.toUpperCase()} TEAM  ${this.scores[t]}</h4><table><tr><th>Player</th><th>K</th><th>D</th></tr>`;
      for (const p of this.players.filter(p => p.team === t)) {
        const al = p.pid === this.pid ? this.alive : (this.remotes.get(p.pid) || {}).alive, s = this.stats[p.pid] || { k: 0, d: 0 };
        html += `<tr class="${al ? '' : 'dead'} ${p.pid === this.pid ? 'me' : ''}"><td>${esc(p.name)}</td><td>${s.k}</td><td>${s.d}</td></tr>`;
      }
      html += '</table></div>';
    }
    box.innerHTML = html;
  }
  showFinal(p) {
    this.finalShown = true; this.live = false; this.firing = false;
    if (document.pointerLockElement) document.exitPointerLock();
    $('#pause').classList.remove('show'); $('#scoreboard').classList.remove('show');
    const win = p.winner, mine = this.team;
    $('#final-title').textContent = win === 'draw' ? 'Match drawn' : win === mine ? 'Victory' : 'Defeat';
    $('#final-title').style.color = win === 'draw' ? '' : `var(--${win})`;
    $('#final-score').innerHTML = `<span style="color:var(--blue)">${p.scores.blue}</span><span style="color:var(--mute);font-size:24px">-</span><span style="color:var(--red)">${p.scores.red}</span>` +
      (p.forfeit ? '<span style="font-size:16px;font-family:var(--ui);color:var(--mute)">won by forfeit</span>' : '');
    let html = '';
    for (const t of ['blue', 'red']) {
      html += `<div class="sb-${t}"><h4 style="font-family:var(--px);font-size:13px;margin-bottom:8px;color:var(--${t})">${t.toUpperCase()} TEAM</h4><table style="width:100%;font-size:14px"><tr style="color:var(--mute)"><td>Player</td><td>K</td><td>D</td></tr>` +
        p.players.filter(x => x.team === t).map(x => `<tr><td>${esc(x.name)}</td><td>${x.kills}</td><td>${x.deaths}</td></tr>`).join('') + '</table></div>';
    }
    $('#final-table').innerHTML = html; $('#final').classList.add('show');
    const end = performance.now() + p.returnMs, tick = () => {
      if (!this.finalShown) return; const s = Math.ceil((end - performance.now()) / 1000);
      $('#final-hint').textContent = s > 0 ? `Returning to the lobby in ${s}s` : 'Returning to the lobby...'; if (s > 0) setTimeout(tick, 250);
    }; tick();
  }

  /* ---------- main loop ---------- */
  loop(t) {
    if (!this.running) { this.looping = false; return; }
    requestAnimationFrame(t2 => this.loop(t2));
    const now = performance.now(), dt = Math.min((now - this.last) / 1000, .1); this.last = now;
    this.update(dt, now); this.render();
  }

  update(dt, now) {
    const k = this.keys, cam = this.camera;
    // countdown / timer HUD
    if (this.phase === 'countdown') {
      const s = Math.ceil((this.cdUntil - now) / 1000);
      if (s > 0 && s !== this.lastCd) { this.lastCd = s; this.h.sub.textContent = `Starts in ${s}`; this.sound.beep(500, .08, .2); }
    }
    const rem = this.phase === 'live' ? Math.max(0, this.roundUntil - now) : 0;
    this.h.timer.textContent = `${Math.floor(rem / 60000)}:${String(Math.floor(rem / 1000) % 60).padStart(2, '0')}`;

    // --- local player physics ---
    const active = this.live && this.alive && this.locked;
    let f = 0, s = 0;
    if (active) { f = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0); s = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0); }
    const firingNow = this.firing && active && now - this.lastFire < 250;
    const sprint = active && (k.ShiftLeft || k.ShiftRight) && f > 0 && !firingNow;
    const sp = sprint ? 7 : 4.6, len = Math.hypot(f, s) || 1;
    const tx = (-Math.sin(this.yaw) * f + Math.cos(this.yaw) * s) / len * sp, tz = (-Math.cos(this.yaw) * f - Math.sin(this.yaw) * s) / len * sp;
    const kk = 1 - Math.exp(-dt * (this.grounded ? 14 : 3));
    this.vel.x += (tx - this.vel.x) * kk; this.vel.z += (tz - this.vel.z) * kk;
    if (active && k.Space && this.grounded) { this.vy = 6.8; this.grounded = false; }
    if (this.alive) {
      this.vy -= 20 * dt; this.pos.y += this.vy * dt;
      if (this.pos.y <= 0) { this.pos.y = 0; this.vy = 0; this.grounded = true; }
      const steps = Math.ceil(dt / .02);
      for (let i = 0; i < steps; i++) {
        const [nx, nz] = M.move(this.pos.x, this.pos.z, this.vel.x * dt / steps, this.vel.z * dt / steps, M.PR);
        this.pos.x = nx; this.pos.z = nz;
      }
    }
    this.speed = Math.hypot(this.vel.x, this.vel.z);

    // --- shooting ---
    if (active && this.firing && !this.reloading) {
      if (this.mag > 0 && now - this.lastShot >= 80) { this.lastFire = now; this.shoot(now); }
      else if (this.mag === 0) this.reload();
    }
    this.recoil *= Math.exp(-dt * 7);
    if (this.alive && this.live && now - this.lastSend > 49) {
      this.lastSend = now;
      this.socket.volatile.emit('move', { x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.yaw, pitch: this.pitch });
    }

    // --- remote players ---
    const rt = this.serverNow() - INTERP;
    for (const r of this.remotes.values()) {
      const m = r.model; if (!r.alive || !r.buf.length) continue;
      const b = r.buf; let a0 = b[0], a1 = b[0], fr = 0;
      for (let i = b.length - 1; i >= 0; i--) { if (b[i].t <= rt || i === 0) { a0 = b[i]; a1 = b[Math.min(i + 1, b.length - 1)]; fr = a1.t > a0.t ? clamp((rt - a0.t) / (a1.t - a0.t), 0, 1) : 0; break; } }
      const x = a0.x + (a1.x - a0.x) * fr, y = a0.y + (a1.y - a0.y) * fr, z = a0.z + (a1.z - a0.z) * fr;
      const spd = Math.hypot(x - r.lx, z - r.lz) / Math.max(dt, .001); r.lx = x; r.lz = z;
      r.phase += Math.min(spd, 9) * dt * 2.2; const sw = Math.sin(r.phase) * clamp(spd / 6, 0, 1) * .8;
      m.root.position.set(x, y, z); m.root.rotation.y = lerpAng(a0.yaw, a1.yaw, fr);
      m.head.rotation.x = lerpAng(a0.pitch, a1.pitch, fr); m.aim.rotation.x = m.head.rotation.x * .85 - (r.rel ? .5 : 0);
      m.legL.rotation.x = sw; m.legR.rotation.x = -sw;
      r.cur = { x, y, z, yaw: m.root.rotation.y, pitch: m.head.rotation.x };
      if (r.flash > 0 && (r.flash -= dt) <= 0) m.flash.visible = false;
    }

    // --- camera ---
    let spectating = false;
    if (this.alive) {
      cam.position.set(this.pos.x, this.pos.y + EYE, this.pos.z);
      cam.rotation.set(this.pitch + this.recoil, this.yaw, 0);
      if (this.shake > 0) { this.shake -= dt * 2; cam.rotation.z = rnd(-1, 1) * this.shake * .03; } else cam.rotation.z = 0;
      this.h.spec.textContent = '';
    } else {
      const r = this.spec && this.remotes.get(this.spec);
      if (r && r.alive && r.cur) {
        spectating = true;
        cam.position.set(r.cur.x, r.cur.y + EYE, r.cur.z); cam.rotation.set(r.cur.pitch, r.cur.yaw, 0);
        this.h.spec.textContent = `Spectating ${r.name}`;
      } else {
        cam.position.set(this.pos.x, this.pos.y + EYE, this.pos.z); this.h.spec.textContent = '';
      }
    }
    this.spectating = spectating;
    this.clouds.position.x = (this.clouds.position.x + dt * .6) % 60;

    // --- viewmodel animation ---
    const vm = this.vm, g = this.vmRoot, walk = this.grounded && this.alive ? clamp(this.speed / 7, 0, 1) : 0;
    vm.bobPhase += this.speed * dt * 1.7; vm.kick *= Math.exp(-dt * 16);
    vm.sprint += ((sprint ? 1 : 0) - vm.sprint) * (1 - Math.exp(-dt * 10));
    let dip = 0, rx = 0, rz = 0, magOff = 0;
    if (this.reloading) {
      const u = clamp((now - this.reloadStart) / RELOAD_MS, 0, 1);
      const w = u < .15 ? u / .15 : u > .85 ? (1 - u) / .15 : 1, e = w * w * (3 - 2 * w);
      dip = .09 * e; rx = -.55 * e; rz = .5 * e;
      magOff = u < .3 ? 0 : u < .45 ? -(u - .3) / .15 * .3 : u < .55 ? -.3 : u < .7 ? -.3 + (u - .55) / .15 * .3 : 0;
      const step = u > .85 ? 3 : u > .62 ? 2 : u > .3 ? 1 : 0;
      if (step > this.reloadSteps) { this.reloadSteps = step; this.sound.click(step - 1, .45); }
      this.vmGun.mag.visible = !(u >= .43 && u < .55);
    } else this.vmGun.mag.visible = true;
    this.vmGun.mag.position.y = -.04 + magOff;
    const bobX = Math.sin(vm.bobPhase * .5) * .008 * walk, bobY = Math.abs(Math.cos(vm.bobPhase * .5)) * .009 * walk;
    const idle = Math.sin(now / 900) * .0015;
    g.position.set(.16 + bobX - vm.sprint * .05, -.175 + bobY + idle - dip - vm.sprint * .04, -.3 + vm.kick * .028);
    g.rotation.set(vm.kick * .035 + rx - vm.sprint * .2, vm.sprint * .55, rz);
    if (vm.flash > 0 && (vm.flash -= dt) <= 0) this.vmFlash.visible = false;
    if (this.flashT > 0 && (this.flashT -= dt) <= 0) this.mlight.intensity = 0;

    // --- tracers / particles ---
    for (const t of this.tracers) if (t.life > 0) { t.life -= dt; const k2 = Math.max(0, t.life / .07); t.m.scale.x = t.m.scale.y = .03 * k2; if (t.life <= 0) t.m.visible = false; }
    for (const q of this.parts) if (q.life > 0) {
      q.life -= dt; q.v.y -= 12 * dt; q.m.position.addScaledVector(q.v, dt);
      if (q.m.position.y < .03) { q.m.position.y = .03; q.v.multiplyScalar(.4); }
      if (q.life <= 0) q.m.visible = false;
    }

    // --- crosshair / scoreboard refresh ---
    const gap = 5 + this.speed * 1.6 + this.recoil * 260 + (this.grounded ? 0 : 8);
    this.h.cross.style.setProperty('--gap', gap.toFixed(1) + 'px');
    this.h.cross.style.opacity = this.alive ? 1 : 0;
    if (now - (this._sb || 0) > 400) { this._sb = now; this.renderScoreboard(); this.updateAliveHud(); }
  }

  render() {
    const r = this.renderer;
    r.clear(); r.render(this.scene, this.camera);
    if (this.alive) { r.clearDepth(); r.render(this.vmScene, this.vmCam); }
  }
}
function lerp(a, b, t) { return a + (b - a) * t; }
