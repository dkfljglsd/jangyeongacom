// ❄️ 눈싸움 요새전 — 3D 클라이언트 (Three.js)
// 서버 좌표(1280x720 평면)의 (x, y) → 3D 월드의 (x, z). 1 유닛 = 20px
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { loadCharacterModels, makeModelCharacter } from './models.js';

// ?bg 로 열면 로비/HUD 없이 3D 맵만 보여줌 (디자인 시안 배경용)
const BG_ONLY = new URLSearchParams(location.search).has('bg');
if (BG_ONLY) document.documentElement.classList.add('bgonly');
const SERVER = window.SNOWBALL_SERVER || '';
const socket = SERVER ? io(SERVER, { transports: ['websocket', 'polling'] }) : io();
// 서버가 잠들어 있으면 (무료 호스팅) 깨우는 동안 안내
const wakeTimer = setTimeout(() => { if (!socket.connected) document.getElementById('wakeTip').classList.remove('hidden'); }, 1500);
socket.on('connect', () => { clearTimeout(wakeTimer); document.getElementById('wakeTip').classList.add('hidden'); });
const $ = (id) => document.getElementById(id);
const hud = $('hud'), hx = hud.getContext('2d');

let W = 1280, H = 720, WALLS = [], FORTS = {}, C = {}, myId = null, urls = [], LOBBY_SPAWNS = null;
let state = null, stateTime = 0;
const S = 1 / 20;
const wx = (x) => (x - W / 2) * S, wz = (y) => (y - H / 2) * S;

const ROLE = {
  shield: { name: '눈벽', icon: 'shield', col: '#6fa8ff', cd: 9, desc: '눈벽' },
  rapid: { name: '연사', icon: 'bolt', col: '#ffc93c', cd: 12, desc: '연속 던지기' },
  cocoa: { name: '코코아', icon: 'mug', col: '#d9925a', cd: 10, desc: '회복·해동' },
};
const TEAM = {
  red: { name: '산타팀', icon: '🎅', col: '#e03a45', hex: 0xd62f3a, dark: 0x7a1820, hat: 0xd0242f, coat: 0xc8222c, pom: 0xf2b640 },
  green: { name: '엘프팀', icon: '🧝', col: '#22b35f', hex: 0x1f9d55, dark: 0x0e5130, hat: 0x1d8f4c, coat: 0x1a7d43, pom: 0xd63a3a },
};
const GIFT = {
  rapid: { icon: '⚡', label: '연사!', col: '#f5b301', hex: 0xffb000 },
  big: { icon: '💥', label: '왕눈덩이!', col: '#ff6a1a', hex: 0xff5a10 },
  shield: { icon: '🛡️', label: '방패!', col: '#4b8dff', hex: 0x3b7bff },
};

// ═════════ 네트워크 ═════════
socket.on('welcome', (d) => {
  myId = d.id; W = d.W; H = d.H; WALLS = d.walls; FORTS = d.forts; C = d.C; urls = d.urls; LOBBY_SPAWNS = d.lobbySpawns;
  if (!urls.length) urls = [location.origin + location.pathname.replace(/index\.html$/, '')]; // 인터넷 서버: 지금 이 주소를 공유
  $('share').innerHTML = `<span>📡 친구 초대 주소 (클릭하면 복사)</span>${urls.map((u) => `<code>${u}</code>`).join('')}`;
  $('share').querySelectorAll('code').forEach((el) => el.addEventListener('click', () => {
    navigator.clipboard?.writeText(el.textContent).then(() => { el.classList.add('copied'); const t = el.textContent; el.textContent = '복사됨 ✓'; setTimeout(() => { el.textContent = t; el.classList.remove('copied'); }, 1200); }).catch(() => {});
  }));
  const saved = localStorage.getItem('snowName');
  if (saved && !$('nameInput').value) $('nameInput').value = saved;
  buildWorld();
});
socket.on('state', (s) => {
  state = s; stateTime = performance.now();
  for (const e of s.ev) handleEvent(e);
  updateLobby();
  updateResults();
});
const me = () => state && state.players.find((p) => p.id === myId);

// ═════════ 로비 UI ═════════
$('joinBox').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('nameInput').value.trim();
  if (!name) return $('nameInput').focus();
  localStorage.setItem('snowName', name);
  socket.emit('join', name); $('nameInput').blur(); unlockAudio();
});
for (const t of ['red', 'green']) $(t + 'List').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  socket.emit(b.classList.contains('botAdd') ? 'addBot' : 'removeBot', b.dataset.team); b.blur();
});
$('rolePick').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { socket.emit('role', b.dataset.role); b.blur(); } });
$('botLevel').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { socket.emit('botLevel', b.dataset.lv); b.blur(); } });
$('fillBots').addEventListener('click', () => { socket.emit('fillBots'); $('fillBots').blur(); });
document.querySelectorAll('.teamBtn').forEach((b) => b.addEventListener('click', () => { socket.emit('team', b.dataset.team); b.blur(); }));
$('readyBtn').addEventListener('click', () => { const m = me(); if (m) socket.emit('ready', !m.ready); $('readyBtn').blur(); unlockAudio(); });

let lobbySig = '';
function updateLobby() {
  const inLobby = state.phase === 'lobby';
  $('lobby').classList.toggle('hidden', !inLobby);
  const m = me();
  const sig = JSON.stringify([inLobby, state.msg, state.botLevel, !!m, m && m.team, state.players.map((p) => [p.id, p.name, p.team, p.ready, p.role])]);
  if (sig === lobbySig) return;
  lobbySig = sig;
  $('lobbyMsg').textContent = state.msg || '';
  $('joinBox').classList.toggle('hidden', !!m);
  $('readyWrap').classList.toggle('hidden', !m);
  const ICON = (id) => `<svg class="ico"><use href="icons.svg#${id}"/></svg>`;
  for (const t of ['red', 'green']) {
    const list = state.players.filter((p) => p.team === t);
    let html = list.map((p) => `<li class="${p.id === myId ? 'me' : ''} ${p.ready ? 'rdy' : ''} ${p.bot ? 'bot' : ''}"><span><em class="role" style="color:${ROLE[p.role] ? ROLE[p.role].col : '#fff'}" title="${ROLE[p.role] ? ROLE[p.role].name : ''}">${ROLE[p.role] ? ICON(ROLE[p.role].icon) : ''}</em>${esc(p.name)}${p.id === myId ? '<i>나</i>' : ''}${p.bot ? '<b>BOT</b>' : ''}</span>${p.bot && m ? `<button class="botX" data-team="${t}" title="봇 빼기">✕</button>` : `<span class="st">${p.ready ? ICON('check') + '준비' : ICON('wait')}</span>`}</li>`).join('');
    for (let i = list.length; i < 2; i++) html += m ? `<li class="empty"><button class="botAdd" data-team="${t}">+ 봇 추가</button></li>` : '<li class="empty">빈 자리</li>';
    $(t + 'List').innerHTML = html;
    $(t + 'Count').textContent = `${list.length} / 2`;
    document.querySelector(`.teamBtn[data-team="${t}"]`).disabled = !m || m.team === t || (list.length >= 2 && !list.some((p) => p.bot));
    document.querySelector(`.side.${t}`).classList.toggle('mine', !!m && m.team === t);
  }
  const spec = state.players.filter((p) => !p.team);
  $('specList').textContent = spec.length ? `관전: ${spec.map((p) => p.name).join(', ')}` : '';
  const r = state.players.filter((p) => p.team === 'red').length, g = state.players.filter((p) => p.team === 'green').length;
  const notReady = state.players.filter((p) => p.team && !p.ready).length;
  if (!m) { $('lobbyStatus').textContent = '닉네임을 적고 참전하세요'; return; }
  document.querySelectorAll('#rolePick button').forEach((b) => b.classList.toggle('on', b.dataset.role === m.role));
  $('fillBots').classList.toggle('hidden', state.players.filter((p) => p.team).length >= 4);
  $('botLevel').classList.toggle('hidden', !state.players.some((p) => p.bot));
  document.querySelectorAll('#botLevel button').forEach((b) => b.classList.toggle('on', b.dataset.lv === state.botLevel));
  const rb = $('readyBtn');
  rb.disabled = !m.team; rb.classList.toggle('on', m.ready);
  rb.textContent = m.ready ? '준비 완료 ✓' : '준비 완료';
  $('lobbyStatus').textContent = !m.team ? '왼쪽이나 오른쪽에서 팀을 고르세요' : r < 1 || g < 1 ? '양쪽에 최소 1명씩 있어야 시작해요 · 봇을 추가해 보세요'
    : notReady ? `${notReady}명 준비 대기 중 · 모두 준비하면 바로 시작` : '곧 시작합니다!';
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ═════════ Three.js 기본 ═════════
const renderer = new THREE.WebGLRenderer({ canvas: $('game'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x08122b);
scene.fog = new THREE.Fog(0x08122b, 55, 120);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 400);
camera.position.set(0, 30, 24);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.4, 0.97);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...o });
const glow = (color, intensity = 2) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.4 });
function mesh(geo, mat, cast = true, receive = false) {
  const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; return m;
}

// 조명
scene.add(new THREE.HemisphereLight(0x6f92d6, 0x14203f, 0.8));
const moon = new THREE.DirectionalLight(0xb8d0ff, 1.35);
moon.position.set(-18, 40, 16);
moon.castShadow = true;
moon.shadow.mapSize.set(2048, 2048);
Object.assign(moon.shadow.camera, { left: -40, right: 40, top: 26, bottom: -26, near: 1, far: 100 });
moon.shadow.bias = -0.0004;
moon.shadow.normalBias = 0.02;
scene.add(moon);
// 카메라 쪽에서 캐릭터를 비추는 따뜻한 보조광 (그림자 없음)
const fill = new THREE.DirectionalLight(0xffe0bd, 0.55);
scene.add(fill, fill.target);

// ═════════ 맵 ═════════
const forts = {};
const wallGroup = new THREE.Group();
let worldBuilt = false;
function snowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#c9d6ea'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 5000; i++) {
    const v = 175 + Math.random() * 50;
    g.fillStyle = `rgba(${v - 25},${v - 5},${v + 10},${Math.random() * 0.5})`;
    const r = Math.random() * 3 + 0.5;
    g.beginPath(); g.arc(Math.random() * 512, Math.random() * 512, r, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 160; i++) { g.fillStyle = 'rgba(255,255,255,0.95)'; g.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(10, 7); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function softDot() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function buildWorld() {
  if (worldBuilt) return; worldBuilt = true;
  const AW = W * S, AH = H * S; // 64 x 36

  // 바닥
  const ground = mesh(new THREE.PlaneGeometry(220, 160), std(0xffffff, { map: snowTexture(), roughness: 0.95 }), false, true);
  ground.rotation.x = -Math.PI / 2; scene.add(ground);
  // 팀 구역 색
  for (const [t, x] of [['red', -AW / 4], ['green', AW / 4]]) {
    const p = mesh(new THREE.PlaneGeometry(AW / 2, AH), new THREE.MeshBasicMaterial({ color: TEAM[t].hex, transparent: true, opacity: 0.045, depthWrite: false }), false);
    p.rotation.x = -Math.PI / 2; p.position.set(x, 0.01, 0); scene.add(p);
    // 우리 요새 근처(눈 빨리 충전)
    const ring = mesh(new THREE.RingGeometry(170 * S - 0.12, 170 * S, 64), new THREE.MeshBasicMaterial({ color: TEAM[t].hex, transparent: true, opacity: 0.35, depthWrite: false }), false);
    ring.rotation.x = -Math.PI / 2; ring.position.set(wx(FORTS[t].x), 0.02, wz(FORTS[t].y)); scene.add(ring);
  }
  // 중앙선
  for (let z = -AH / 2 + 0.6; z < AH / 2; z += 1.6) {
    const d = mesh(new THREE.PlaneGeometry(0.18, 0.8), new THREE.MeshBasicMaterial({ color: 0x9fc3e6, transparent: true, opacity: 0.6 }), false);
    d.rotation.x = -Math.PI / 2; d.position.set(0, 0.02, z); scene.add(d);
  }

  // 경기장 테두리 눈더미
  const mound = new THREE.SphereGeometry(1, 12, 8);
  const snowMat = std(0xd5e0ef, { roughness: 1 });
  const edge = [];
  for (let x = -AW / 2; x <= AW / 2; x += 1.4) { edge.push([x, -AH / 2 - 0.9]); edge.push([x, AH / 2 + 0.9]); }
  for (let z = -AH / 2; z <= AH / 2; z += 1.4) { edge.push([-AW / 2 - 0.9, z]); edge.push([AW / 2 + 0.9, z]); }
  const inst = new THREE.InstancedMesh(mound, snowMat, edge.length);
  inst.castShadow = inst.receiveShadow = true;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
  edge.forEach(([x, z], i) => {
    const s = 0.9 + Math.random() * 0.5;
    m4.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(s, 0.55 + Math.random() * 0.35, s));
    inst.setMatrixAt(i, m4);
  });
  scene.add(inst);

  // 얼음벽 (로비에선 숨김)
  scene.add(wallGroup);
  const iceMat = new THREE.MeshPhysicalMaterial({ color: 0xa8dcff, roughness: 0.12, metalness: 0, emissive: 0x1d5f9a, emissiveIntensity: 0.35, transparent: true, opacity: 0.9, clearcoat: 1, clearcoatRoughness: 0.1 });
  for (const w of WALLS) {
    const h = 1.7;
    const b = mesh(new THREE.BoxGeometry(w.w * S, h, w.h * S), iceMat, true, true);
    b.position.set(wx(w.x + w.w / 2), h / 2, wz(w.y + w.h / 2)); wallGroup.add(b);
    const cap = mesh(new THREE.BoxGeometry(w.w * S + 0.12, 0.22, w.h * S + 0.12), snowMat, true, true);
    cap.position.set(b.position.x, h + 0.08, b.position.z); wallGroup.add(cap);
    // 위에 쌓인 눈 덩어리
    for (let i = 0; i < 3; i++) {
      const lump = mesh(new THREE.SphereGeometry(0.3 + Math.random() * 0.2, 10, 8), snowMat);
      lump.scale.y = 0.5;
      lump.position.set(b.position.x + (Math.random() - 0.5) * w.w * S * 0.7, h + 0.2, b.position.z + (Math.random() - 0.5) * w.h * S * 0.7);
      wallGroup.add(lump);
    }
  }

  // 요새
  for (const t of ['red', 'green']) forts[t] = makeFort(t);

  // 장식: 트리, 가로등, 달, 별
  const treeSpots = [];
  for (let x = -AW / 2 + 2; x <= AW / 2 - 2; x += 7.5) { treeSpots.push([x + Math.random() * 2, -AH / 2 - 4.5 - Math.random() * 3]); treeSpots.push([x + Math.random() * 2, AH / 2 + 4 + Math.random() * 3]); }
  for (let z = -AH / 2; z <= AH / 2; z += 7) { treeSpots.push([-AW / 2 - 5 - Math.random() * 3, z]); treeSpots.push([AW / 2 + 5 + Math.random() * 3, z]); }
  treeSpots.forEach(([x, z]) => scene.add(makeTree(x, z, 0.9 + Math.random() * 0.6)));
  for (const [x, z] of [[-AW / 2 - 1.8, -AH / 2 - 1.8], [AW / 2 + 1.8, -AH / 2 - 1.8], [-AW / 2 - 1.8, AH / 2 + 1.8], [AW / 2 + 1.8, AH / 2 + 1.8], [0, -AH / 2 - 2.2], [0, AH / 2 + 2.2]]) scene.add(makeLantern(x, z));

  const moonBall = new THREE.Mesh(new THREE.SphereGeometry(7, 32, 16), new THREE.MeshBasicMaterial({ color: 0xfff6d8, fog: false }));
  moonBall.position.set(-70, 70, -120); scene.add(moonBall);
  const starGeo = new THREE.BufferGeometry(), sp = [];
  for (let i = 0; i < 900; i++) {
    const th = Math.random() * Math.PI * 2, ph = Math.random() * 0.45 * Math.PI, r = 180;
    sp.push(Math.cos(th) * Math.sin(ph) * r, Math.cos(ph) * r * 0.6 + 20, Math.sin(th) * Math.sin(ph) * r);
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.2, fog: false, map: softDot(), transparent: true, depthWrite: false })));

  buildSnowfall();
}

function makeFort(t) {
  const g = new THREE.Group(), f = FORTS[t], R = C.FORT_R * S;
  g.position.set(wx(f.x), 0, wz(f.y));
  const baseMat = std(0xdfe8f4, { roughness: 0.95, emissive: 0xff2020, emissiveIntensity: 0 });
  const base = mesh(new THREE.CylinderGeometry(R * 0.92, R * 1.05, 1.7, 32), baseMat, true, true);
  base.position.y = 0.85; g.add(base);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const c = mesh(new THREE.BoxGeometry(0.75, 0.7, 0.75), baseMat, true, true);
    c.position.set(Math.cos(a) * R * 0.82, 1.95, Math.sin(a) * R * 0.82); c.rotation.y = -a; g.add(c);
  }
  const floor = mesh(new THREE.CylinderGeometry(R * 0.78, R * 0.78, 0.1, 32), std(0xd3e1f0), false, true);
  floor.position.y = 1.72; g.add(floor);
  // 문 (경기장 쪽)
  const dir = t === 'red' ? 1 : -1;
  const door = mesh(new THREE.BoxGeometry(0.3, 1.1, 1.0), std(0x3a2a22, { roughness: 0.6 }));
  door.position.set(dir * R * 0.98, 0.55, 0); g.add(door);
  const doorGlow = mesh(new THREE.PlaneGeometry(0.7, 0.8), glow(0xffa24a, 1.6), false);
  doorGlow.position.set(dir * (R * 0.98 + 0.16), 0.55, 0); doorGlow.rotation.y = dir * Math.PI / 2; g.add(doorGlow);
  // 탑 + 신호등 크리스탈
  const tower = mesh(new THREE.CylinderGeometry(0.45, 0.6, 1.5, 16), baseMat, true, true);
  tower.position.y = 2.4; g.add(tower);
  const crystal = mesh(new THREE.OctahedronGeometry(0.55), glow(TEAM[t].hex, 2.5));
  crystal.position.y = 3.75; g.add(crystal);
  const light = new THREE.PointLight(TEAM[t].hex, 18, 12, 1.8);
  light.position.y = 3.8; g.add(light);
  // 깃발
  const pole = mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.2), std(0x6b5440));
  pole.position.set(-dir * 1.2, 3.3, -1.2); g.add(pole);
  const flagGeo = new THREE.PlaneGeometry(1.4, 0.8, 10, 1);
  const flag = mesh(flagGeo, std(TEAM[t].hex, { side: THREE.DoubleSide, emissive: TEAM[t].hex, emissiveIntensity: 0.3 }));
  flag.position.set(-dir * 1.2 + dir * 0.7, 4.5, -1.2); g.add(flag);
  scene.add(g);
  return { g, baseMat, crystal, light, flag, flagBase: flagGeo.attributes.position.array.slice(), dir, flash: 0, shake: 0 };
}

function makeTree(x, z, s) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(s);
  const trunk = mesh(new THREE.CylinderGeometry(0.25, 0.32, 1, 8), std(0x5a3d2b)); trunk.position.y = 0.5; g.add(trunk);
  const leaf = std(0x1d5a3a, { roughness: 0.9 }), snow = std(0xf2f7ff, { roughness: 1 });
  [[2.2, 1.9, 1.5], [1.7, 1.7, 2.7], [1.15, 1.5, 3.8]].forEach(([r, h, y]) => {
    const c = mesh(new THREE.ConeGeometry(r, h, 10), leaf); c.position.y = y; g.add(c);
    const sn = mesh(new THREE.ConeGeometry(r * 0.55, h * 0.35, 10), snow); sn.position.y = y + h * 0.33; g.add(sn);
  });
  const star = mesh(new THREE.OctahedronGeometry(0.32), glow(0xffd84a, 3), false); star.position.y = 4.85; g.add(star);
  const cols = [0xff3b3b, 0xffd23b, 0x3bff86, 0x3bc4ff, 0xff7bf0];
  for (let i = 0; i < 16; i++) {
    const y = 1.0 + (i / 16) * 3.2, r = 2.0 * (1 - (y - 0.6) / 4.6) + 0.05, a = i * 2.4;
    const b = mesh(new THREE.SphereGeometry(0.1, 6, 6), glow(cols[i % cols.length], 3.5), false);
    b.position.set(Math.cos(a) * r, y, Math.sin(a) * r); g.add(b);
  }
  return g;
}

function makeLantern(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z);
  const post = mesh(new THREE.CylinderGeometry(0.1, 0.14, 3.4, 8), std(0x2b2f3a, { metalness: 0.6, roughness: 0.4 })); post.position.y = 1.7; g.add(post);
  const lamp = mesh(new THREE.BoxGeometry(0.5, 0.6, 0.5), glow(0xffb45a, 3)); lamp.position.y = 3.6; g.add(lamp);
  const cap = mesh(new THREE.ConeGeometry(0.45, 0.35, 4), std(0x2b2f3a)); cap.position.y = 4.05; cap.rotation.y = Math.PI / 4; g.add(cap);
  const l = new THREE.PointLight(0xffa64a, 14, 14, 1.8); l.position.y = 3.4; g.add(l);
  return g;
}

// 내리는 눈
let snowfall;
function buildSnowfall() {
  const n = 2200, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 100; pos[i * 3 + 1] = Math.random() * 30; pos[i * 3 + 2] = (Math.random() - 0.5) * 70; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  snowfall = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.22, map: softDot(), transparent: true, depthWrite: false, opacity: 0.9 }));
  scene.add(snowfall);
}

// ═════════ 캐릭터 ═════════
// assets/ 에 GLB 모델이 있으면 그걸 쓰고(models.js), 없으면 아래 코드로 만든 기본 캐릭터 사용
let models = null;
loadCharacterModels().then((m) => { models = m; for (const id in chars) { scene.remove(chars[id].g); delete chars[id]; } clearLineup(); });

function makeChar(team) {
  if (models && models[team]) return addCommon(makeModelCharacter(models[team], team, TEAM[team]), TEAM[team]);
  // 🍄 노움 캐릭터: 줄무늬 고깔모자 + 큰 코 + 풍성한 수염 + 도자기 질감
  const tm = TEAM[team], g = new THREE.Group(), rig = new THREE.Group(); g.add(rig);
  const clay = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.3, ...o });
  const coat = clay(tm.coat, { emissive: 0x000000 });
  const cream = clay(0xf4e6c6), beardMat = clay(0xf1dcb0, { roughness: 0.55 }), mittMat = clay(0xf2c25c);
  const noseMat = clay(0xf3b877, { clearcoat: 0.9, clearcoatRoughness: 0.15 }), bootMat = clay(0x6a3b20);
  // 장화
  for (const s of [-1, 1]) { const b = mesh(new THREE.SphereGeometry(0.3, 16, 12), bootMat); b.scale.set(1.35, 0.6, 0.95); b.position.set(0.18, 0.17, s * 0.3); rig.add(b); }
  // 몸통 + 밑단 털
  const body = mesh(new THREE.SphereGeometry(0.74, 24, 18), coat); body.scale.set(1, 1.05, 1); body.position.y = 0.98; rig.add(body);
  const trim = mesh(new THREE.TorusGeometry(0.63, 0.13, 10, 28), cream); trim.rotation.x = Math.PI / 2; trim.position.y = 0.45; rig.add(trim);
  for (let i = 0; i < 3; i++) { const btn = mesh(new THREE.SphereGeometry(0.06, 8, 8), clay(0xf5c542, { metalness: 0.6 })); btn.position.set(0.74 - i * 0.02, 0.62 + i * 0.22, 0.22); rig.add(btn); }
  // 머리(모자 밑) + 수염 + 콧수염 + 코
  const head = mesh(new THREE.SphereGeometry(0.55, 20, 16), beardMat); head.position.set(0.02, 1.7, 0); rig.add(head);
  const beard = mesh(new THREE.SphereGeometry(0.56, 20, 16), beardMat); beard.scale.set(0.62, 1.05, 1); beard.position.set(0.42, 1.28, 0); rig.add(beard);
  const beardTip = mesh(new THREE.ConeGeometry(0.32, 0.6, 14), beardMat); beardTip.rotation.z = Math.PI; beardTip.position.set(0.5, 0.78, 0); rig.add(beardTip);
  for (const s of [-1, 1]) { const m = mesh(new THREE.SphereGeometry(0.22, 14, 10), beardMat); m.scale.set(0.7, 0.6, 1.25); m.position.set(0.6, 1.6, s * 0.17); m.rotation.x = s * 0.35; rig.add(m); }
  const nose = mesh(new THREE.SphereGeometry(0.27, 20, 16), noseMat); nose.scale.set(1, 0.92, 1); nose.position.set(0.64, 1.8, 0); rig.add(nose);
  // 줄무늬 고깔모자 (마디마다 관절 → 흔들림 애니메이션)
  const hatRoot = new THREE.Group(); hatRoot.position.set(-0.02, 1.95, 0); rig.add(hatRoot);
  const stripeA = clay(tm.hat), stripeB = cream;
  const brim = mesh(new THREE.TorusGeometry(0.62, 0.15, 12, 30), stripeA); brim.rotation.x = Math.PI / 2; hatRoot.add(brim);
  const joints = []; let parent = hatRoot, r = 0.66; const segH = 0.24;
  for (let i = 0; i < 10; i++) {
    const r2 = r * 0.81, j = new THREE.Group(); parent.add(j); joints.push(j);
    const seg = mesh(new THREE.CylinderGeometry(r2, r, segH + 0.01, 22), i % 2 ? stripeB : stripeA); seg.position.y = segH / 2; j.add(seg);
    const next = new THREE.Group(); next.position.y = segH; j.add(next); parent = next; r = r2;
  }
  const tassel = mesh(new THREE.SphereGeometry(0.14, 12, 10), clay(tm.pom, { emissive: tm.pom, emissiveIntensity: 0.15 })); tassel.scale.set(0.8, 1.4, 0.8); tassel.position.y = 0.12; parent.add(tassel);
  const bendBase = joints.map((_, i) => (i < 3 ? 0.04 : i < 6 ? 0.18 : 0.42));
  // 왼팔
  const sleeveL = mesh(new THREE.SphereGeometry(0.25, 14, 10), coat); sleeveL.position.set(0.2, 1.1, -0.72); rig.add(sleeveL);
  const cuffL = mesh(new THREE.TorusGeometry(0.17, 0.07, 8, 16), cream); cuffL.position.set(0.38, 1.02, -0.72); cuffL.rotation.y = Math.PI / 2; rig.add(cuffL);
  const mittL = mesh(new THREE.SphereGeometry(0.2, 14, 10), mittMat); mittL.position.set(0.52, 0.98, -0.68); rig.add(mittL);
  // 던지는 오른팔 (어깨 기준 회전)
  const armR = new THREE.Group(); armR.position.set(0.05, 1.35, 0.66); rig.add(armR);
  const sleeve = mesh(new THREE.CapsuleGeometry(0.21, 0.3, 4, 10), coat); sleeve.rotation.z = Math.PI / 2; sleeve.position.x = 0.22; armR.add(sleeve);
  const cuff = mesh(new THREE.TorusGeometry(0.18, 0.07, 8, 16), cream); cuff.position.x = 0.45; cuff.rotation.y = Math.PI / 2; armR.add(cuff);
  const mitt = mesh(new THREE.SphereGeometry(0.21, 14, 10), mittMat); mitt.position.x = 0.62; armR.add(mitt);
  const ball = mesh(new THREE.SphereGeometry(C.BALL_R * S, 12, 10), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: tm.hex, emissiveIntensity: 0.25, roughness: 0.6 }));
  ball.position.set(0.85, 0.12, 0); armR.add(ball);
  // 역할 소품 (역할에 따라 하나만 보임)
  const acc = {};
  { // 방패: 왼손 둥근 나무 방패
    const a = new THREE.Group();
    const disc = mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.1, 28), clay(0x8a5a32)); disc.rotation.x = Math.PI / 2; a.add(disc);
    const rim = mesh(new THREE.TorusGeometry(0.46, 0.06, 8, 28), clay(tm.hat)); a.add(rim);
    const boss = mesh(new THREE.SphereGeometry(0.12, 12, 10), clay(0xf5c542, { metalness: 0.6 })); boss.position.z = -0.07; a.add(boss);
    a.position.set(0.72, 1.0, -0.6); a.rotation.y = 0.75; rig.add(a); acc.shield = a;
  }
  { // 연사: 왼손에 눈덩이 가득 든 나무 양동이
    const a = new THREE.Group();
    const wood = clay(0x9a6235), band = clay(0x3a3f4a, { metalness: 0.5, roughness: 0.4 });
    const pail = mesh(new THREE.CylinderGeometry(0.3, 0.22, 0.42, 18), wood); a.add(pail);
    for (const y of [-0.12, 0.12]) { const b = mesh(new THREE.TorusGeometry(0.27 + y * 0.18, 0.025, 6, 20), band); b.rotation.x = Math.PI / 2; b.position.y = y; a.add(b); }
    const handle = mesh(new THREE.TorusGeometry(0.3, 0.02, 6, 20, Math.PI), band); handle.position.y = 0.2; a.add(handle);
    const snow = clay(0xffffff, { roughness: 0.75 });
    [[0, 0.26, 0], [0.13, 0.24, 0.1], [-0.12, 0.25, 0.08], [0.06, 0.25, -0.13], [-0.08, 0.23, -0.12], [0.02, 0.38, 0.02]].forEach(([x, y, z]) => {
      const sb = mesh(new THREE.SphereGeometry(0.13, 12, 10), snow); sb.position.set(x, y, z); a.add(sb);
    });
    a.position.set(0.88, 0.8, -0.38); a.rotation.z = -0.15; a.scale.setScalar(1.1); rig.add(a); acc.rapid = a;
  }
  { // 코코아: 왼손 머그컵
    const a = new THREE.Group();
    const cup = mesh(new THREE.CylinderGeometry(0.17, 0.15, 0.3, 16), clay(0xd8262f)); a.add(cup);
    const band = mesh(new THREE.CylinderGeometry(0.175, 0.175, 0.07, 16), cream); band.position.y = 0.02; a.add(band);
    const top = mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.02, 16), clay(0x5a2e14)); top.position.y = 0.15; a.add(top);
    const handle = mesh(new THREE.TorusGeometry(0.09, 0.03, 6, 12), clay(0xd8262f)); handle.position.set(0, 0, -0.18); handle.rotation.y = Math.PI / 2; a.add(handle);
    a.position.set(0.86, 1.1, -0.4); a.scale.setScalar(1.25); rig.add(a); acc.cocoa = a;
  }
  return addCommon({ g, rig, armR, ball, coat, body, acc, hat: { joints, bendBase }, baseScale: 1.15 }, tm);
}

function addCommon(c, tm) {
  const iceMat = new THREE.MeshPhysicalMaterial({ color: 0xbfe8ff, roughness: 0.1, transparent: true, opacity: 0.55, emissive: 0x2a7fd0, emissiveIntensity: 0.5, clearcoat: 1, depthWrite: false });
  c.ice = mesh(new THREE.BoxGeometry(2.0, 3.9, 2.0), iceMat, false); c.ice.position.y = 1.95; c.ice.visible = false; c.g.add(c.ice);
  c.shield = mesh(new THREE.SphereGeometry(1.55, 24, 16), new THREE.MeshStandardMaterial({ color: 0x5b9bff, emissive: 0x3b7bff, emissiveIntensity: 1.2, transparent: true, opacity: 0.22, depthWrite: false }), false);
  c.shield.position.y = 1.3; c.shield.visible = false; c.g.add(c.shield);
  const ring = mesh(new THREE.RingGeometry(1.05, 1.25, 40), new THREE.MeshBasicMaterial({ color: tm.hex, transparent: true, opacity: 0.75, depthWrite: false }), false);
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03; c.g.add(ring);
  c.meRing = mesh(new THREE.RingGeometry(1.35, 1.5, 40), glow(0xffcc33, 2), false);
  c.meRing.rotation.x = -Math.PI / 2; c.meRing.position.y = 0.04; c.meRing.visible = false; c.g.add(c.meRing);
  c.chMat = new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  c.chRing = mesh(new THREE.RingGeometry(0.85, 1.0, 48), c.chMat, false);
  c.chRing.rotation.x = -Math.PI / 2; c.chRing.position.y = 0.06; c.g.add(c.chRing);
  c.throwT = 0; c.hitT = 0; c.px = null; c.pz = null; c.speed = 0; c.lastCh = 0;
  scene.add(c.g);
  return c;
}

// ═════════ 로비: 양 팀 노움 대치 장면 ═════════
let lineup = null;
const lobbyLights = { red: new THREE.PointLight(0xff3040, 0, 16, 1.5), green: new THREE.PointLight(0x30ff80, 0, 16, 1.5) };
lobbyLights.red.position.set(-5, 4, 3.5); lobbyLights.green.position.set(5, 4, 3.5);
scene.add(lobbyLights.red, lobbyLights.green);
function clearLineup() {
  if (!lineup) return;
  for (const t in lineup) for (const ph of lineup[t]) scene.remove(ph);
  lineup = null;
}
function buildLineup() {
  lineup = { red: [], green: [] };
  for (const t of ['red', 'green']) LOBBY_SPAWNS[t].forEach((sp) => {
    const ph = mesh(new THREE.RingGeometry(1.0, 1.15, 40), new THREE.MeshBasicMaterial({ color: TEAM[t].hex, transparent: true, opacity: 0.4, depthWrite: false }), false);
    ph.rotation.x = -Math.PI / 2; ph.position.set(wx(sp.x), 0.03, wz(sp.y)); scene.add(ph);
    lineup[t].push(ph);
  });
}
function updateLineup() {
  const show = state && state.phase === 'lobby';
  wallGroup.visible = !show;
  lobbyLights.red.intensity = show ? 35 : 0; lobbyLights.green.intensity = show ? 35 : 0;
  if (!lineup) { if (!show || !LOBBY_SPAWNS) return; buildLineup(); }
  for (const t of ['red', 'green']) {
    const n = show ? state.players.filter((p) => p.team === t).length : 0;
    lineup[t].forEach((ph, i) => { ph.visible = show && i >= n; });
  }
}

const chars = {};
function syncChars(dt, now) {
  const inLobby = state && state.phase === 'lobby';
  const fighters = state ? state.players.filter((p) => (inLobby ? !!p.team : p.in)) : [];
  const alive = new Set(fighters.map((p) => p.id));
  for (const id in chars) if (!alive.has(id)) { scene.remove(chars[id].g); delete chars[id]; }
  const k = 1 - Math.exp(-dt * 22);
  for (const p of fighters) {
    let c = chars[p.id];
    if (!c || c.team !== p.team) { if (c) scene.remove(c.g); c = chars[p.id] = makeChar(p.team); c.team = p.team; }
    const tx = wx(p.x), tz = wz(p.y);
    if (c.px === null || Math.hypot(c.px - tx, c.pz - tz) > 6) { c.px = tx; c.pz = tz; }
    const ox = c.px, oz = c.pz;
    c.px += (tx - c.px) * k; c.pz += (tz - c.pz) * k;
    const v = Math.hypot(c.px - ox, c.pz - oz) / Math.max(dt, 0.001);
    c.speed += (v - c.speed) * 0.2;
    c.kx = (c.kx || 0) * Math.exp(-dt * 12); c.kz = (c.kz || 0) * Math.exp(-dt * 12);
    c.g.position.set(c.px + c.kx, 0, c.pz + c.kz);
    c.g.rotation.y = -p.a;
    const moving = c.speed > 1.5 && !p.fz;
    if (c.anim) c.anim(dt, { moving, p }); // GLB 모델용
    else {
      c.rig.position.y = moving ? Math.abs(Math.sin(now / 1000 * 14)) * 0.18 : inLobby && p.ready ? Math.abs(Math.sin(now / 1000 * 6 + p.x)) * 0.55 : Math.sin(now / 1000 * 3) * 0.03;
      c.rig.rotation.z = moving ? -0.15 : 0;
      c.rig.rotation.x = moving ? Math.sin(now / 1000 * 14) * 0.06 : 0;
      if (c.hat) { // 모자 끝이 출렁출렁
        const ts = now / 1000;
        c.hat.joints.forEach((j, i) => {
          j.rotation.z = c.hat.bendBase[i] * (p.fz ? 0.6 : 1) + (moving ? 0.05 + Math.sin(ts * 14 - i * 0.6) * 0.05 : Math.sin(ts * 2 - i * 0.4) * 0.03);
          j.rotation.x = Math.sin(ts * (moving ? 7 : 1.5) - i * 0.5) * (moving ? 0.06 : 0.025);
        });
      }
      // 던지기 팔 휘두르기
      c.throwT = Math.max(0, c.throwT - dt);
      const tp = c.throwT > 0 ? 1 - c.throwT / 0.2 : 1;
      c.armR.rotation.y = c.throwT > 0 ? -Math.sin(tp * Math.PI) * 1.2 : -0.35;
      c.armR.rotation.z = c.throwT > 0 ? Math.sin(tp * Math.PI) * 0.9 : 0.25;
      c.ball.visible = !p.fz && (p.am > 0 || p.rp > 0) && c.throwT < 0.12;
      const ch = p.ch || 0;
      c.ball.scale.setScalar((p.bg > 0 ? 2 : 1) * (1 + ch * 0.55));
      c.ball.material.emissiveIntensity = 0.25 + ch * (ch >= 1 ? 0.7 + Math.sin(now / 60) * 0.35 : 0.5);
      if (ch >= 1) c.ball.material.emissive.setHex(0xffc23c); else c.ball.material.emissive.setHex(ch > 0 ? 0x7fcfff : TEAM[p.team].hex);
      if (ch > 0) { // 팔을 뒤로 젖히고 부르르
        c.armR.rotation.y = 0.5 + ch * 0.6 + (ch >= 1 ? Math.sin(now / 30) * 0.05 : 0);
        c.armR.rotation.z = 0.9 + ch * 0.6;
      }
      // 맞았을 때 찌그러짐
      c.hitT = Math.max(0, c.hitT - dt);
      const sq = c.hitT > 0 ? 1 + Math.sin(c.hitT * 40) * 0.12 : 1;
      const B = c.baseScale || 1;
      c.rig.scale.set(sq * B, (2 - sq) * B, sq * B);
      const em = c.coat.emissive;
      c.flashT = Math.max(0, (c.flashT || 0) - dt);
      if (c.flashT > 0) em.setRGB(2.2, 2.2, 2.2);
      else if (c.hitT > 0) em.setRGB(0.45, 0.45, 0.5);
      else if (p.fz) em.setRGB(0.05, 0.15, 0.4);
      else if (p.rp > 0) em.setRGB(0.5 + Math.sin(now / 80) * 0.3, 0.35, 0);
      else em.setRGB(0, 0, 0);
      if (p.fz) c.rig.rotation.z = 0.1;
    }
    const chv = p.fz ? 0 : (p.ch || 0);
    c.chRing.scale.setScalar(0.6 + chv * 1.2 + (chv >= 1 ? Math.sin(now / 70) * 0.08 : 0));
    c.chMat.opacity = chv > 0 ? 0.35 + chv * 0.55 : 0;
    c.chMat.color.setHex(chv >= 1 ? 0xffc23c : 0xbfe6ff);
    if (chv > 0 && c.coat && !c.hitT) c.coat.emissive.setRGB(chv * 0.25, chv * (chv >= 1 ? 0.2 : 0.35), chv * (chv >= 1 ? 0.05 : 0.5));
    // 내 모으기 단계 소리
    if (p.id === myId) {
      if (chv >= 0.5 && c.lastCh < 0.5) tone(660, 0.08, 'triangle', 0.08);
      if (chv >= 1 && c.lastCh < 1) { [1320, 1760, 2640].forEach((f, i) => tone(f, 0.18, 'sine', 0.07, null, i * 0.03)); puff(p.x, p.y, 16, 0xffd24a, 4, 0.14, 2.2); }
    }
    if (chv >= 1 && Math.random() < 0.3) puff(p.x, p.y, 1, 0xffd24a, 2, 0.1, 2.4); // 꽉 차면 반짝반짝
    c.lastCh = chv;
    if (c.acc) for (const k in c.acc) c.acc[k].visible = p.role === k;
    c.ice.visible = p.fz;
    c.shield.visible = p.sh; c.shield.rotation.y += dt;
    c.meRing.visible = p.id === myId;
    c.g.visible = !(p.inv && Math.floor(now / 90) % 2);
  }
}

// ═════════ 눈덩이 · 선물 · 파티클 ═════════
const ballGeo = new THREE.SphereGeometry(1, 14, 10);
const chBallMat = { half: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x7fcfff, emissiveIntensity: 1.6, roughness: 0.4 }), full: new THREE.MeshStandardMaterial({ color: 0xfff6d0, emissive: 0xffb020, emissiveIntensity: 1.4, roughness: 0.3 }) };
const ballMat = { red: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xff5060, emissiveIntensity: 0.9, roughness: 0.5 }), green: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x40ff90, emissiveIntensity: 0.9, roughness: 0.5 }) };
const ballPool = [];
function syncBalls() {
  const list = state ? state.balls : [];
  const since = Math.min((performance.now() - stateTime) / 1000, 0.05);
  while (ballPool.length < list.length) { const m = mesh(ballGeo, ballMat.red); scene.add(m); ballPool.push(m); }
  ballPool.forEach((m, i) => {
    const b = list[i];
    if (!b) { m.visible = false; return; }
    m.visible = true; m.material = b.ch >= 1 ? chBallMat.full : b.ch >= 0.5 ? chBallMat.half : ballMat[b.t];
    if (b.ch >= 0.5) puff(b.x, b.y, b.ch >= 1 ? 2 : 1, b.ch >= 1 ? 0xffd24a : 0xbfe6ff, 1.2, b.ch >= 1 ? 0.16 : 0.11, 1.35); // 꼬리
    m.position.set(wx(b.x + b.vx * since), 1.35, wz(b.y + b.vy * since));
    m.scale.setScalar(b.r * S);
  });
}

const giftPool = [];
function makeGift() {
  const g = new THREE.Group();
  const boxMat = std(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.6, roughness: 0.4 });
  const box = mesh(new THREE.BoxGeometry(1.1, 1.0, 1.1), boxMat); g.add(box);
  const rib = glow(0xffffff, 1.2);
  g.add(mesh(new THREE.BoxGeometry(1.14, 1.04, 0.22), rib)); g.add(mesh(new THREE.BoxGeometry(0.22, 1.04, 1.14), rib));
  for (const s of [-1, 1]) { const bow = mesh(new THREE.TorusGeometry(0.2, 0.07, 6, 12), rib); bow.position.set(s * 0.18, 0.62, 0); bow.rotation.y = Math.PI / 2; g.add(bow); }
  const l = new THREE.PointLight(0xffffff, 5, 5, 1.8); l.position.y = 1; g.add(l);
  g.userData = { boxMat, light: l };
  scene.add(g); return g;
}
// ═════════ 스킬 오브젝트 ═════════
const twMeshes = {};
const twMat = new THREE.MeshPhysicalMaterial({ color: 0xeaf3ff, roughness: 0.55, clearcoat: 0.4, emissive: 0x6fa8ff, emissiveIntensity: 0.08 });
const twGeo = new THREE.BoxGeometry(1, 1, 1);
function syncTempWalls(now) {
  const list = state && state.tw ? state.tw : [];
  const alive = new Set(list.map((w) => w.id));
  for (const id in twMeshes) if (!alive.has(+id)) { scene.remove(twMeshes[id]); delete twMeshes[id]; }
  for (const w of list) {
    let m = twMeshes[w.id];
    if (!m) {
      m = mesh(twGeo, twMat.clone(), true, true); scene.add(m); twMeshes[w.id] = m; m.userData.born = now;
      puff(w.x + w.w / 2, w.y + w.h / 2, 30, 0xffffff, 6, 0.22, 0.6);
    }
    const grow = Math.min(1, (now - m.userData.born) / 180);
    const hgt = 2.2 * (0.2 + 0.8 * grow);
    m.scale.set(w.w * S, hgt, w.h * S);
    m.position.set(wx(w.x + w.w / 2), hgt / 2, wz(w.y + w.h / 2));
    m.material.transparent = w.t < 0.8; m.material.opacity = w.t < 0.8 ? Math.max(0.15, w.t / 0.8) : 1;
    m.material.color.setHex(w.team === 'red' ? 0xffe6e8 : 0xe6ffef);
  }
}
const cocoaFly = [], mugPool = [];
function getMug() {
  let m = mugPool.find((x) => !x.visible);
  if (!m) {
    m = new THREE.Group();
    m.add(mesh(new THREE.CylinderGeometry(0.22, 0.19, 0.38, 14), std(0xd8262f, { roughness: 0.4 })));
    const top = mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.02, 14), glow(0x8a4a20, 0.6)); top.position.y = 0.19; m.add(top);
    scene.add(m); mugPool.push(m);
  }
  m.visible = true; return m;
}
const ringFx = [];
const ringGeo = new THREE.RingGeometry(0.9, 1, 48);
function updateSkillFx(dt) {
  for (const f of cocoaFly) {
    f.t += dt; const k = Math.min(1, f.t / f.fly);
    const x = f.fx + (f.x - f.fx) * k, y = f.fy + (f.y - f.fy) * k;
    f.m.position.set(wx(x), 1.4 + Math.sin(k * Math.PI) * 3, wz(y));
    f.m.rotation.z += dt * 12;
    if (Math.random() < 0.5) puff(x, y, 1, 0xffe0b0, 0.5, 0.1, f.m.position.y);
    if (k >= 1) f.m.visible = false;
  }
  for (let i = cocoaFly.length - 1; i >= 0; i--) if (!cocoaFly[i].m.visible) cocoaFly.splice(i, 1);
  for (const r of ringFx) {
    if (!r.m) { r.m = mesh(ringGeo, new THREE.MeshBasicMaterial({ color: r.col, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), false); r.m.rotation.x = -Math.PI / 2; scene.add(r.m); }
    r.t += dt; const k = r.t / r.life;
    r.m.position.set(r.x, 0.08, r.z); r.m.scale.setScalar(r.r * (0.3 + k * 0.7)); r.m.material.opacity = 1 - k;
  }
  for (let i = ringFx.length - 1; i >= 0; i--) if (ringFx[i].t >= ringFx[i].life) { scene.remove(ringFx[i].m); ringFx.splice(i, 1); }
}

function syncGifts(now) {
  const list = state ? state.gifts : [];
  while (giftPool.length < list.length) giftPool.push(makeGift());
  giftPool.forEach((g, i) => {
    const d = list[i];
    if (!d) { g.visible = false; return; }
    g.visible = true;
    const col = GIFT[d.type].hex;
    g.userData.boxMat.color.setHex(col); g.userData.boxMat.emissive.setHex(col); g.userData.light.color.setHex(col);
    g.position.set(wx(d.x), 0.9 + Math.sin(now / 300 + d.x) * 0.2, wz(d.y));
    g.rotation.y = now / 700;
  });
}

const MAXP = 700;
const partMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.8, roughness: 0.9 }), MAXP);
partMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
for (let i = 0; i < MAXP; i++) partMesh.setColorAt(i, new THREE.Color(1, 1, 1));
partMesh.frustumCulled = false;
scene.add(partMesh);
let particles = [];
function puff(x, y, n, col = 0xffffff, spd = 6, size = 0.18, h = 1.2) {
  const c = new THREE.Color(col);
  for (let i = 0; i < n && particles.length < MAXP; i++) {
    const a = Math.random() * Math.PI * 2, v = Math.random() * spd;
    particles.push({ x: wx(x), y: h, z: wz(y), vx: Math.cos(a) * v, vy: Math.random() * spd * 0.9 + 1, vz: Math.sin(a) * v, life: 0.5 + Math.random() * 0.5, max: 1, s: size * (0.6 + Math.random()), c });
  }
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
function updateParticles(dt) {
  particles = particles.filter((p) => (p.life -= dt) > 0);
  for (let i = 0; i < MAXP; i++) {
    const p = particles[i];
    if (!p) { _m.makeScale(0, 0, 0); partMesh.setMatrixAt(i, _m); continue; }
    p.vy -= 14 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.3; p.vx *= 0.6; p.vz *= 0.6; }
    const sc = p.s * Math.min(1, p.life / p.max * 2);
    _m.compose(_v.set(p.x, p.y, p.z), _q, _s.set(sc, sc, sc)); partMesh.setMatrixAt(i, _m); partMesh.setColorAt(i, p.c);
  }
  partMesh.instanceMatrix.needsUpdate = true; partMesh.instanceColor.needsUpdate = true;
}

// ═════════ 입력 ═════════
const keys = {};
const mouse = new THREE.Vector2(0, 0);
let mouseDown = false;
const typing = () => document.activeElement && document.activeElement.tagName === 'INPUT';
addEventListener('keydown', (e) => {
  if (typing()) return;
  keys[e.code] = true;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) socket.emit('dash'); }
  if (e.code === 'KeyQ' && !e.repeat) socket.emit('skill');
  if (e.code.startsWith('Arrow')) e.preventDefault();
  unlockAudio();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseDown = false; });
let mouseX = innerWidth / 2, mouseY = innerHeight / 2;
addEventListener('mousemove', (e) => { mouseX = e.clientX; mouseY = e.clientY; mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1); });
let tapLatch = false;
$('game').addEventListener('mousedown', (e) => { if (e.button === 0) { mouseDown = true; tapLatch = true; } unlockAudio(); });
addEventListener('mouseup', (e) => { if (e.button === 0) mouseDown = false; });
$('game').addEventListener('contextmenu', (e) => e.preventDefault());

const ray = new THREE.Raycaster(), aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.35), aimHit = new THREE.Vector3();
const canControl = (m) => m && ((state.phase === 'playing' && m.in) || (state.phase === 'lobby' && m.team));

// ═════════ 모바일 터치 조작 ═════════
const IS_TOUCH = /[?&]touch=1/.test(location.search) || matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches);
const T = { mx: 0, my: 0, moveId: null, throwId: null, ax: 0, ay: 0, held: false, latch: false, aimPt: null, override: null };
if (IS_TOUCH) document.body.classList.add('touch');
// 서버 좌표(px) 기준으로 가장 가까운 대상 찾기
function nearest(m, list, maxD = Infinity) {
  let best = null, bd = maxD;
  for (const q of list) { const d = Math.hypot(q.x - m.x, q.y - m.y); if (d < bd) { bd = d; best = q; } }
  return best;
}
function autoAim(m) { // 끌지 않고 눌렀을 때: 가장 가까운 적 → 없으면 적 요새
  const foes = state.players.filter((q) => q.team && q.team !== m.team && (state.phase === 'lobby' || (q.in && !q.fz)));
  const t = nearest(m, foes) || (state.phase === 'playing' && FORTS ? FORTS[m.team === 'red' ? 'green' : 'red'] : null);
  if (!t) return { a: m.a, ad: 200 };
  return { a: Math.atan2(t.y - m.y, t.x - m.x), ad: Math.hypot(t.x - m.x, t.y - m.y) };
}
function touchAim(m) {
  const len = Math.hypot(T.ax, T.ay);
  if (T.held && len > 0.25) return { a: Math.atan2(T.ay, T.ax), ad: 120 + Math.min(1, len) * 380 };
  return autoAim(m);
}
function skillAim(m) {
  if (m.role === 'cocoa') { // 얼었거나 다친 팀원에게
    const mates = state.players.filter((q) => q.team === m.team && q.id !== m.id && (state.phase === 'lobby' || q.in));
    const hurt = mates.filter((q) => q.fz); const lowHp = mates.filter((q) => q.hp < C.MAX_HP);
    const t = nearest(m, hurt, C.COCOA_RANGE * 1.4) || nearest(m, lowHp, C.COCOA_RANGE * 1.4) || nearest(m, mates, C.COCOA_RANGE);
    if (t) return { a: Math.atan2(t.y - m.y, t.x - m.x), ad: Math.hypot(t.x - m.x, t.y - m.y) };
    return { a: m.a, ad: 0 }; // 아무도 없으면 내 발밑 (나도 회복)
  }
  if (T.held && Math.hypot(T.ax, T.ay) > 0.25) return touchAim(m);
  return autoAim(m); // 눈벽은 적 쪽으로
}
function sendInput() {
  const m = me();
  if (!canControl(m)) return;
  const c = chars[m.id];
  let a = m.a, ad = 200, u, d, l, r, f;
  if (IS_TOUCH) {
    const th = 0.38;
    u = T.my < -th; d = T.my > th; l = T.mx < -th; r = T.mx > th;
    f = T.held || T.latch; T.latch = false;
    const aim = T.override || (T.held ? touchAim(m) : Math.hypot(T.mx, T.my) > th ? { a: Math.atan2(T.my, T.mx), ad: 200 } : { a: m.a, ad: 200 });
    T.override = null;
    a = aim.a; ad = aim.ad;
    T.aimPt = T.held && c ? { x: c.px + Math.cos(a) * ad * S, z: c.pz + Math.sin(a) * ad * S } : null;
  } else {
    ray.setFromCamera(mouse, camera);
    if (ray.ray.intersectPlane(aimPlane, aimHit) && c) { a = Math.atan2(aimHit.z - c.pz, aimHit.x - c.px); ad = Math.hypot(aimHit.z - c.pz, aimHit.x - c.px) / S; }
    u = !!(keys.KeyW || keys.ArrowUp); d = !!(keys.KeyS || keys.ArrowDown); l = !!(keys.KeyA || keys.ArrowLeft); r = !!(keys.KeyD || keys.ArrowRight);
    f = mouseDown || tapLatch; tapLatch = false;
  }
  socket.emit('input', { u, d, l, r, f, a, ad });
}
setInterval(sendInput, 33);

if (IS_TOUCH) {
  const ui = $('touchUI'), mv = $('tMove'), base = mv.querySelector('.tBase'), mk = base.querySelector('.tKnob');
  const st = $('tThrow'), sk = st.querySelector('.tKnob');
  const R = 56;
  const findT = (e, id) => [...e.changedTouches].find((t) => t.identifier === id);
  // 왼쪽: 누른 자리에 조이스틱이 생기는 방식
  let ox = 0, oy = 0;
  mv.addEventListener('touchstart', (e) => {
    e.preventDefault(); unlockAudio();
    if (T.moveId !== null) return;
    const t = e.changedTouches[0]; T.moveId = t.identifier; ox = t.clientX; oy = t.clientY;
    base.style.left = ox + 'px'; base.style.top = oy + 'px'; mv.classList.add('on');
  }, { passive: false });
  mv.addEventListener('touchmove', (e) => {
    e.preventDefault(); const t = findT(e, T.moveId); if (!t) return;
    let dx = t.clientX - ox, dy = t.clientY - oy; const L = Math.hypot(dx, dy);
    if (L > R) { dx *= R / L; dy *= R / L; }
    T.mx = dx / R; T.my = dy / R; mk.style.transform = `translate(${dx}px, ${dy}px)`;
  }, { passive: false });
  const moveEnd = (e) => { if (!findT(e, T.moveId)) return; T.moveId = null; T.mx = T.my = 0; mk.style.transform = ''; mv.classList.remove('on'); };
  mv.addEventListener('touchend', moveEnd); mv.addEventListener('touchcancel', moveEnd);
  // 오른쪽: 던지기 스틱 (끌어서 조준, 누르고 있으면 모으기, 떼면 던지기)
  let cx = 0, cy = 0;
  st.addEventListener('touchstart', (e) => {
    e.preventDefault(); unlockAudio();
    if (T.throwId !== null) return;
    const t = e.changedTouches[0], b = st.getBoundingClientRect();
    T.throwId = t.identifier; cx = b.left + b.width / 2; cy = b.top + b.height / 2;
    T.ax = T.ay = 0; T.held = true; T.latch = true; st.classList.add('on'); sendInput();
  }, { passive: false });
  st.addEventListener('touchmove', (e) => {
    e.preventDefault(); const t = findT(e, T.throwId); if (!t) return;
    let dx = t.clientX - cx, dy = t.clientY - cy; const L = Math.hypot(dx, dy), RR = R * 1.1;
    if (L > RR) { dx *= RR / L; dy *= RR / L; }
    T.ax = dx / RR; T.ay = dy / RR; sk.style.transform = `translate(${dx}px, ${dy}px)`;
  }, { passive: false });
  const throwEnd = (e) => { if (!findT(e, T.throwId)) return; T.throwId = null; sendInput(); T.held = false; sendInput(); T.ax = T.ay = 0; sk.style.transform = ''; st.classList.remove('on'); };
  st.addEventListener('touchend', throwEnd); st.addEventListener('touchcancel', throwEnd);
  const tap = (el, fn) => el.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); unlockAudio(); el.classList.add('press'); fn(); }, { passive: false });
  ['tDash', 'tSkill', 'tFull'].forEach((id) => $(id).addEventListener('touchend', () => $(id).classList.remove('press')));
  tap($('tDash'), () => socket.emit('dash'));
  tap($('tSkill'), () => { const m = me(); if (!canControl(m)) return; T.override = skillAim(m); sendInput(); socket.emit('skill'); });
  tap($('tFull'), () => {
    const d = document, el = d.documentElement;
    if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    else { const p = (el.requestFullscreen || el.webkitRequestFullscreen); if (p) Promise.resolve(p.call(el)).then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {})).catch(() => {}); }
  });
  if (!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen)) $('tFull').classList.add('hidden');
  // 핀치 줌·더블탭 확대 막기
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (e) => { const n = Date.now(); if (n - lastTouchEnd < 300 && !e.target.closest('input')) e.preventDefault(); lastTouchEnd = n; }, { passive: false });
}
let touchSig = '';
function updateTouchUI() {
  if (!IS_TOUCH) return;
  const m = me(), show = !!(state && canControl(m) && state.phase !== 'matchEnd');
  const portrait = innerHeight > innerWidth;
  const sig = [show, portrait, m && m.role, m && Math.ceil(m.qc || 0), m && Math.ceil(m.dc || 0)].join();
  if (sig === touchSig) return; touchSig = sig;
  $('touchUI').classList.toggle('hidden', !show);
  $('rotateTip').classList.toggle('hidden', !portrait);
  if (!m) return;
  const R2 = ROLE[m.role] || ROLE.rapid, sk = $('tSkill');
  sk.querySelector('use').setAttribute('href', 'icons.svg#' + R2.icon);
  sk.style.setProperty('--rc', R2.col);
  sk.querySelector('i').textContent = m.qc > 0 ? Math.ceil(m.qc) : '';
  sk.classList.toggle('cool', m.qc > 0);
  const dc = m.dc || 0;
  $('tDash').querySelector('i').textContent = dc > 0 ? Math.ceil(dc) : '';
  $('tDash').classList.toggle('cool', dc > 0);
}

// ═════════ 소리 ═════════
let ac = null;
function unlockAudio() { if (!ac) { try { ac = new AudioContext(); } catch (e) {} } else if (ac.state === 'suspended') ac.resume(); }
function tone(f, d = 0.1, type = 'sine', vol = 0.15, f2 = null, delay = 0) {
  if (!ac) return;
  const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d + 0.02);
}
function noise(d = 0.1, vol = 0.2, freq = 1200) {
  if (!ac) return;
  const len = Math.floor(ac.sampleRate * d), buf = ac.createBuffer(1, len, ac.sampleRate), ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = buf; f.type = 'lowpass'; f.frequency.value = freq; g.gain.value = vol;
  src.connect(f).connect(g).connect(ac.destination); src.start();
}

// ═════════ 이벤트 → 효과 ═════════
let feed = [], shake = 0, shakeAmp = 0.5;
// 타격감 상태
let hitMark = 0, hitMarkKill = false, hurtT = 0, hitstop = 0, fovKick = 0, recoil = 0;
const popups = []; // 월드 위에 뜨는 글자 {x,z,h,text,col,size,t,life}
function popup(x, z, text, col, size = 22, life = 0.9, h = 4.2) { popups.push({ x, z, h, text, col, size, t: 0, life }); }
function kick(amount, dur = 0.25) { shake = Math.max(shake, dur); shakeAmp = Math.max(shake > 0 ? shakeAmp : 0, amount); }
// 효과음
function sfxThrow(big) {
  noise(0.09, big ? 0.16 : 0.08, big ? 1400 : 3200);
  tone(big ? 220 : 340, 0.09, 'triangle', big ? 0.14 : 0.08, big ? 90 : 160);
}
function sfxHit(mine, big) { // 퍽!
  noise(0.08, mine ? 0.28 : 0.12, mine ? 1800 : 900);
  tone(big ? 120 : 170, 0.14, 'triangle', mine ? 0.24 : 0.12, 60);
  if (mine) { tone(1900, 0.05, 'square', 0.05, 1500); tone(2600, 0.04, 'square', 0.035, null, 0.02); } // 히트마커 "틱"
}
function sfxFreeze(big) { // 쩡~ + 쿵
  noise(0.35, big ? 0.3 : 0.12, 5000);
  tone(70, 0.4, 'sine', big ? 0.35 : 0.15, 40);
  [1318, 1760, 2349, 3136].forEach((f, i) => tone(f, 0.35, 'sine', big ? 0.09 : 0.05, null, 0.03 + i * 0.045));
}
function sfxHurt() { tone(110, 0.2, 'sawtooth', 0.09, 55); noise(0.12, 0.15, 600); }
function addFeed(text) { feed.unshift({ text, t: 4.5 }); feed = feed.slice(0, 5); }
function handleEvent(e) {
  switch (e.t) {
    case 'throw':
      sfxThrow(e.big || e.ch >= 0.5);
      if (e.ch >= 1) { noise(0.25, 0.2, 2200); tone(180, 0.3, 'sawtooth', 0.07, 600); puff(e.x, e.y, 22, 0xffd24a, 7, 0.16, 1.6); }
      if (chars[e.id]) { chars[e.id].throwT = 0.2; if (chars[e.id].onThrow) chars[e.id].onThrow(); }
      if (e.id === myId) { recoil = e.ch >= 1 ? 0.4 : e.big || e.ch >= 0.5 ? 0.22 : 0.12; fovKick = Math.max(fovKick, e.ch >= 1 ? 2.6 : e.big ? 1.6 : 0.6); if (e.ch >= 1) kick(0.35, 0.15); }
      break;
    case 'dash': puff(e.x, e.y, 14, 0xffffff, 5, 0.22, 0.3); noise(0.12, 0.06, 900); break;
    case 'splat': puff(e.x, e.y, 8, 0xffffff, 4, 0.15); noise(0.06, 0.05, 700); break;
    case 'hit':
    {
      const mine = e.by === myId, big = e.dmg >= 2, c = chars[e.to];
      puff(e.x, e.y, mine ? 30 : 18, 0xffffff, mine ? 9 : 7, 0.2);
      puff(e.x, e.y, 8, 0xbfe6ff, 12, 0.12, 1.4);
      sfxHit(mine, big);
      if (c) {
        c.hitT = 0.3; c.flashT = 0.08;
        if (e.vx !== undefined) { const l = Math.hypot(e.vx, e.vy) || 1; c.kx = (e.vx / l) * (big ? 0.9 : 0.55); c.kz = (e.vy / l) * (big ? 0.9 : 0.55); }
        if (c.onHit) c.onHit();
        if (e.dmg) popup(c.px, c.pz, `-${e.dmg}`, mine ? '#ffd43b' : '#ffffff', (mine ? 30 : 22) + (e.dmg - 1) * 6, 0.8);
      }
      if (mine) { hitMark = 0.28; hitMarkKill = false; kick(0.18, 0.1); }
      if (e.to === myId) { hurtT = 0.55; kick(big ? 0.7 : 0.45, 0.25); sfxHurt(); }
      break;
    }
      break;
    case 'freeze':
    {
      const mine = e.byId === myId, me2 = e.toId === myId;
      puff(e.x, e.y, mine ? 70 : 40, 0x8fd4ff, mine ? 11 : 8, 0.25);
      puff(e.x, e.y, 24, 0xffffff, 14, 0.14, 2);
      sfxFreeze(mine || me2);
      const c = chars[e.toId];
      if (c) popup(c.px, c.pz, mine ? '얼렸다!' : '꽁꽁!', mine ? '#ffd43b' : '#8fd4ff', mine ? 40 : 26, 1.3, 4.6);
      if (mine) { hitMark = 0.5; hitMarkKill = true; hitstop = 0.09; fovKick = 3.5; kick(0.6, 0.3); }
      else if (me2) { hitstop = 0.12; kick(1.0, 0.4); }
      else kick(0.2, 0.12);
      addFeed({ a: e.by, aCol: TEAM[e.byTeam].col, mid: ' 🎯 ', b: `${e.to} 얼림! ❄️` });
      break;
    }
    case 'thaw':
      puff(e.x, e.y, 26, 0xffb050, 6, 0.2);
      tone(440, 0.2, 'sine', 0.12, 880);
      addFeed({ a: '', mid: '', b: e.by ? `🔥 ${e.by} → ${e.who} 구출!` : `🔥 ${e.who} 스스로 녹음` });
      break;
    case 'fortHit':
      puff(e.x, e.y, 16, 0xe7f1fa, 7, 0.22, 1.4);
      if (forts[e.team]) { forts[e.team].flash = 0.15; forts[e.team].shake = 0.2; }
      tone(90, 0.18, 'square', 0.08, 50);
      if (me() && me().team === e.team) shake = Math.max(shake, 0.12);
      break;
    case 'skill': {
      const c = chars[e.id], R = ROLE[e.role];
      if (c && R) popup(c.px, c.pz, e.role === 'shield' ? '눈벽!' : e.role === 'rapid' ? '연사!' : '코코아!', R.col, 24, 0.9, 5.2);
      if (e.role === 'shield') { noise(0.25, 0.18, 500); tone(90, 0.25, 'sine', 0.2, 50); }
      if (e.role === 'rapid') { [700, 900, 1200].forEach((f, i) => tone(f, 0.08, 'square', 0.05, null, i * 0.05)); puff(e.x, e.y, 14, 0xffc93c, 5, 0.14, 1.6); }
      if (e.role === 'cocoa') tone(500, 0.18, 'triangle', 0.08, 300);
      break;
    }
    case 'cocoaThrow': cocoaFly.push({ fx: e.fx, fy: e.fy, x: e.x, y: e.y, t: 0, fly: e.fly, m: getMug() }); break;
    case 'cocoaLand':
      puff(e.x, e.y, 30, 0xb5651d, 6, 0.2, 0.5); puff(e.x, e.y, 20, 0xffe0b0, 3, 0.25, 0.6);
      ringFx.push({ x: wx(e.x), z: wz(e.y), t: 0, life: 0.5, r: C.COCOA_R * S, col: 0xffb070 });
      [523, 659, 784].forEach((f, i) => tone(f, 0.2, 'sine', 0.08, null, i * 0.05));
      break;
    case 'heal': {
      const c = chars[e.id];
      if (c && e.n) popup(c.px, c.pz, '+1', '#7cf0ad', 26, 0.9);
      if (c) puff((c.px * 20) + 640, (c.pz * 20) + 360, 12, 0x7cf0ad, 3, 0.14, 2);
      break;
    }
    case 'wallHit':
      puff(e.x, e.y, e.broke ? 40 : 10, 0xe8f2ff, e.broke ? 9 : 5, 0.2);
      if (e.broke) { noise(0.3, 0.2, 900); popup((e.x - 640) / 20, (e.y - 360) / 20, '벽 부서짐', '#cfe6ff', 18, 0.8, 2.5); } else noise(0.05, 0.06, 1200);
      break;
    case 'chBreak':
      if (chars[e.id]) popup(chars[e.id].px, chars[e.id].pz, '끊김!', '#ff8a92', 20, 0.7, 5);
      if (e.id === myId) tone(220, 0.15, 'square', 0.07, 110);
      break;
    case 'shield': puff(e.x, e.y, 24, 0x6fa8ff, 7, 0.2); tone(1200, 0.15, 'square', 0.06, 400);
      if (chars[e.to]) popup(chars[e.to].px, chars[e.to].pz, '막음!', '#6fa8ff', 22, 0.8);
      if (e.by === myId) { hitMark = 0.2; hitMarkKill = false; } break;
    case 'giftSpawn': puff(e.x, e.y, 20, 0xffd24a, 5, 0.15, 0.5); break;
    case 'gift':
      puff(e.x, e.y, 26, GIFT[e.kind].hex, 7, 0.2);
      [660, 990].forEach((f, i) => tone(f, 0.12, 'triangle', 0.12, null, i * 0.07));
      addFeed({ a: e.who, aCol: TEAM[e.team].col, mid: ' 🎁 ', b: `${GIFT[e.kind].icon} ${GIFT[e.kind].label}` });
      break;
  }
}
let lastPhase = '', lastCount = -1;
function phaseSounds() {
  if (state.phase === 'countdown') {
    const n = Math.ceil(state.timer);
    if (n !== lastCount && n > 0) { tone(520, 0.12, 'square', 0.08); lastCount = n; }
  } else lastCount = -1;
  if (state.phase !== lastPhase) {
    if (state.phase === 'playing') tone(1040, 0.3, 'square', 0.08);
    if (state.phase === 'roundEnd' || state.phase === 'matchEnd') [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, 'triangle', 0.12, null, i * 0.1));
    lastPhase = state.phase;
  }
}

// ═════════ HUD (2D 캔버스 오버레이) ═════════
let HW = 1280, HH = 720, hs = 1;
function rrect(x, y, w, h, r) {
  hx.beginPath(); hx.moveTo(x + r, y); hx.arcTo(x + w, y, x + w, y + h, r); hx.arcTo(x + w, y + h, x, y + h, r);
  hx.arcTo(x, y + h, x, y, r); hx.arcTo(x, y, x + w, y, r); hx.closePath();
}
document.fonts?.load('20px BHS');
const DISP = 'BHS, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif', BODY = '-apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
function text(s, x, y, size, col, align = 'center', weight = 800, stroke = null) {
  hx.font = weight >= 800 ? `400 ${size}px ${DISP}` : `${weight} ${size}px ${BODY}`;
  hx.textAlign = align; hx.textBaseline = 'middle';
  if (stroke) { hx.lineWidth = 4; hx.strokeStyle = stroke; hx.lineJoin = 'round'; hx.strokeText(s, x, y); }
  hx.fillStyle = col; hx.fillText(s, x, y);
}
const _p = new THREE.Vector3();
function toScreen(x, y, z) {
  _p.set(x, y, z).project(camera);
  if (_p.z > 1) return null;
  return { x: ((_p.x + 1) / 2 * innerWidth) / hs, y: ((1 - _p.y) / 2 * innerHeight) / hs };
}

function drawWorldLabels(now) {
  if (!state) return;
  // 요새 체력
  for (const t of ['red', 'green']) {
    const f = forts[t]; if (!f) continue;
    const sp = toScreen(f.g.position.x, 5.6, f.g.position.z); if (!sp) continue;
    const ratio = state.forts[t] / C.FORT_HP, bw = 110;
    hx.fillStyle = 'rgba(8,16,36,0.75)'; rrect(sp.x - bw / 2 - 4, sp.y - 9, bw + 8, 18, 8); hx.fill();
    hx.fillStyle = ratio > 0.5 ? TEAM[t].col : ratio > 0.25 ? '#f59f00' : '#e03131';
    rrect(sp.x - bw / 2, sp.y - 5, bw * ratio, 10, 5); hx.fill();
    text(`${TEAM[t].icon} ${state.forts[t]}`, sp.x, sp.y - 22, 14, '#fff', 'center', 800, 'rgba(8,16,36,0.8)');
  }
  // 선물 아이콘
  for (const d of state.gifts) {
    const sp = toScreen(wx(d.x), 2.6 + Math.sin(now / 300 + d.x) * 0.2, wz(d.y));
    if (sp) text(GIFT[d.type].icon, sp.x, sp.y, 20, '#fff');
  }
  // 이름표 / 하트 / 해동 게이지
  for (const p of state.players) {
    const c = chars[p.id]; if (!c || !p.in) continue;
    const sp = toScreen(c.px, 4.9, c.pz); if (!sp) continue;
    const isMe = p.id === myId;
    text(p.name, sp.x, sp.y - 14, 14, isMe ? '#ffd43b' : '#ffffff', 'center', 800, 'rgba(8,16,36,0.85)');
    if (p.fz) {
      const g = toScreen(c.px, 1.5, c.pz);
      hx.lineWidth = 5; hx.strokeStyle = 'rgba(255,255,255,0.25)';
      hx.beginPath(); hx.arc(g.x, g.y, 26, 0, Math.PI * 2); hx.stroke();
      hx.strokeStyle = '#ff922b'; hx.beginPath(); hx.arc(g.x, g.y, 26, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, p.th)); hx.stroke();
      text('🧊 구해줘!', sp.x, sp.y + 4, 13, '#8fd4ff', 'center', 800, 'rgba(8,16,36,0.85)');
    } else {
      for (let i = 0; i < C.MAX_HP; i++) text(i < p.hp ? '❤' : '♡', sp.x - 13 + i * 13, sp.y + 4, 12, i < p.hp ? '#ff4d5a' : '#8193a8', 'center', 400, 'rgba(8,16,36,0.6)');
    }
  }
}

function drawHUD() {
  const cx = HW / 2, y0 = 12, hw = 230, h = 60;
  const poly = (pts) => { hx.beginPath(); pts.forEach(([x, y], i) => (i ? hx.lineTo(x, y) : hx.moveTo(x, y))); hx.closePath(); };
  // 바탕
  poly([[cx - hw, y0], [cx + hw, y0], [cx + hw - 22, y0 + h], [cx - hw + 22, y0 + h]]);
  hx.fillStyle = 'rgba(10,13,24,0.88)'; hx.fill();
  // 팀 색 블록
  let g = hx.createLinearGradient(cx - hw, 0, cx - 70, 0); g.addColorStop(0, 'rgba(226,51,63,0.95)'); g.addColorStop(1, 'rgba(226,51,63,0.15)');
  poly([[cx - hw, y0], [cx - 62, y0], [cx - 76, y0 + h], [cx - hw + 22, y0 + h]]); hx.fillStyle = g; hx.fill();
  g = hx.createLinearGradient(cx + hw, 0, cx + 70, 0); g.addColorStop(0, 'rgba(35,180,95,0.95)'); g.addColorStop(1, 'rgba(35,180,95,0.15)');
  poly([[cx + hw, y0], [cx + 62, y0], [cx + 76, y0 + h], [cx + hw - 22, y0 + h]]); hx.fillStyle = g; hx.fill();
  // 금색 테두리 라인
  hx.fillStyle = '#ffc93c'; hx.fillRect(cx - 62, y0, 124, 3);
  text('산타팀', cx - hw + 34, y0 + 20, 13, 'rgba(255,255,255,0.85)', 'left', 800);
  text('엘프팀', cx + hw - 34, y0 + 20, 13, 'rgba(255,255,255,0.85)', 'right', 800);
  text(String(state.score.red), cx - 108, y0 + 31, 40, '#fff', 'center', 800, 'rgba(60,5,10,0.9)');
  text(String(state.score.green), cx + 108, y0 + 31, 40, '#fff', 'center', 800, 'rgba(5,40,20,0.9)');
  text('🎅', cx - hw + 46, y0 + 42, 18, '#fff', 'center', 400);
  text('🧝', cx + hw - 46, y0 + 42, 18, '#fff', 'center', 400);
  const t = state.phase === 'playing' ? Math.max(0, state.timer) : C.ROUND_TIME;
  const mm = Math.floor(t / 60), ss = Math.floor(t % 60).toString().padStart(2, '0');
  const low = t < 20 && state.phase === 'playing';
  text(`${mm}:${ss}`, cx, y0 + 27, 28, low ? (Math.floor(t * 2) % 2 ? '#ff5a63' : '#fff') : '#ffc93c', 'center', 800, '#1b0d02');
  text(`ROUND ${state.round} · ${C.WIN_ROUNDS}선승`, cx, y0 + 50, 11, '#8b95ab', 'center', 800);

  let fy = 88;
  for (const f of feed) {
    hx.globalAlpha = Math.min(1, f.t);
    const t = f.text, full = t.a + t.mid + t.b;
    hx.font = '700 14px -apple-system, "Apple SD Gothic Neo", sans-serif';
    const w = hx.measureText(full).width + 22;
    hx.fillStyle = 'rgba(10,13,24,0.82)'; hx.fillRect(HW - w - 14, fy - 14, w, 28);
    hx.fillStyle = t.aCol || '#ffc93c'; hx.fillRect(HW - w - 14, fy - 14, 4, 28);
    const rest = hx.measureText(t.mid + t.b).width;
    text(t.mid + t.b, HW - 25, fy, 14, '#fff', 'right', 700);
    if (t.a) text(t.a, HW - 25 - rest, fy, 14, t.aCol || '#fff', 'right', 800);
    fy += 34;
  }
  hx.globalAlpha = 1;

  const m = me();
  if (m && m.in) {
    const bx = HW / 2 - 160, by = HH - 62;
    hx.beginPath(); hx.moveTo(bx + 14, by); hx.lineTo(bx + 380, by); hx.lineTo(bx + 366, by + 46); hx.lineTo(bx, by + 46); hx.closePath();
    hx.fillStyle = 'rgba(10,13,24,0.88)'; hx.fill();
    hx.fillStyle = '#ffc93c'; hx.fillRect(bx + 14, by, 60, 3);
    for (let i = 0; i < C.MAX_AMMO; i++) {
      hx.beginPath(); hx.arc(bx + 26 + i * 23, by + 23, 8.5, 0, Math.PI * 2);
      hx.fillStyle = i < m.am || m.rp > 0 ? '#ffffff' : 'rgba(255,255,255,0.15)'; hx.fill();
      if (m.rp > 0) { hx.strokeStyle = '#f5b301'; hx.lineWidth = 2; hx.stroke(); }
    }
    const dr = 1 - m.dc / C.DASH_CD;
    hx.fillStyle = 'rgba(255,255,255,0.15)'; rrect(bx + 172, by + 18, 64, 12, 6); hx.fill();
    hx.fillStyle = dr >= 1 ? '#4dabf7' : '#748ca3'; rrect(bx + 172, by + 18, 64 * dr, 12, 6); hx.fill();
    text('DASH', bx + 204, by + 9, 10, '#8b95ab', 'center', 800);
    // Q 스킬 칸
    const R = ROLE[m.role];
    if (R) {
      const qx = bx + 252, qy = by + 5, qs = 36, ready = m.qc <= 0;
      hx.fillStyle = ready ? R.col : 'rgba(255,255,255,0.1)'; rrect(qx, qy, qs, qs, 6); hx.fill();
      if (!ready) { // 남은 쿨다운만큼 어둡게 + 숫자
        const k = Math.min(1, m.qc / R.cd);
        hx.fillStyle = R.col + '55'; rrect(qx, qy + qs * k, qs, qs * (1 - k), 6); hx.fill();
        text(String(Math.ceil(m.qc)), qx + qs / 2, qy + qs / 2 + 1, 16, '#fff', 'center', 900);
      } else {
        text('Q', qx + qs / 2, qy + qs / 2 + 1, 18, '#1b0d02', 'center', 900);
        hx.strokeStyle = 'rgba(255,255,255,' + (0.5 + Math.sin(performance.now() / 200) * 0.3) + ')'; hx.lineWidth = 2; rrect(qx - 2, qy - 2, qs + 4, qs + 4, 8); hx.stroke();
      }
      text(R.name, qx + qs + 22, qy + qs / 2 + 1, 12, ready ? R.col : '#8b95ab', 'center', 800);
    }
    let buf = '';
    if (m.rp > 0) buf += `⚡${Math.ceil(m.rp)}`;
    if (m.bg > 0) buf += ` 💥${m.bg}`;
    if (m.sh) buf += ' 🛡️';
    text(buf, bx + 420, by + 23, 15, '#fff');
  } else if (state.phase !== 'lobby') {
    text('👀 관전 중 — 경기가 끝나면 로비에서 참가할 수 있어요', HW / 2, HH - 34, 16, '#fff', 'center', 700, 'rgba(8,16,36,0.8)');
  }
}

function banner(big, small, col) {
  const g = hx.createLinearGradient(0, HH / 2 - 90, 0, HH / 2 + 90);
  g.addColorStop(0, 'rgba(8,16,36,0)'); g.addColorStop(0.5, 'rgba(8,16,36,0.7)'); g.addColorStop(1, 'rgba(8,16,36,0)');
  hx.fillStyle = g; hx.fillRect(0, HH / 2 - 90, HW, 180);
  let fillCol = col;
  if (col === '#ffffff' || col === '#ffd43b') {
    fillCol = hx.createLinearGradient(0, HH / 2 - 50, 0, HH / 2 + 26);
    fillCol.addColorStop(0, '#fff1a8'); fillCol.addColorStop(0.45, '#ffc93c'); fillCol.addColorStop(1, '#f08a12');
  }
  hx.save(); hx.shadowColor = 'rgba(255,160,30,0.5)'; hx.shadowBlur = 30;
  hx.font = `400 80px ${DISP}`; hx.textAlign = 'center'; hx.textBaseline = 'middle';
  hx.lineWidth = 8; hx.strokeStyle = '#1b0d02'; hx.lineJoin = 'round'; hx.strokeText(big, HW / 2, HH / 2 - 12);
  hx.fillStyle = fillCol; hx.fillText(big, HW / 2, HH / 2 - 12); hx.restore();
  if (small) text(small, HW / 2, HH / 2 + 48, 20, '#e7f1fa', 'center', 700);
}

function drawMatchEnd() {
  const w = state.matchWinner, tm = TEAM[w];
  hx.fillStyle = 'rgba(8,16,36,0.72)'; hx.fillRect(0, 0, HW, HH);
  const top = HH / 2 - 230;
  text(`🏆 ${tm.icon} ${tm.name} 우승! 🏆`, HW / 2, top, 60, tm.col, 'center', 900, '#fff');
  text(`${state.score.red} : ${state.score.green}`, HW / 2, top + 65, 30, '#fff');
  const list = state.players.filter((p) => p.in).sort((a, b) => (a.team === w ? -1 : 1) - (b.team === w ? -1 : 1));
  const cols = ['', '명중', '얼림', '요새 피해', '구출'], x0 = HW / 2 - 300, colX = [0, 230, 330, 430, 540];
  cols.forEach((c, i) => text(c, x0 + colX[i], top + 130, 15, '#a9bccf', i ? 'center' : 'left', 700));
  list.forEach((p, r) => {
    const y = top + 170 + r * 44;
    hx.fillStyle = TEAM[p.team].col + '55'; rrect(x0 - 16, y - 18, 620, 36, 10); hx.fill();
    text(`${TEAM[p.team].icon} ${p.name}${p.id === myId ? ' (나)' : ''}`, x0, y, 18, '#fff', 'left', 800);
    [p.st.hits, p.st.freezes, p.st.fort, p.st.rescues].forEach((v, i) => text(String(v), x0 + colX[i + 1], y, 20, '#fff'));
  });
  const mvp = list.slice().sort((a, b) => mvpScore(b) - mvpScore(a))[0];
  if (mvp) text(`⭐ MVP: ${mvp.name} ⭐`, HW / 2, top + 170 + list.length * 44 + 30, 24, '#ffd43b', 'center', 900);
  text(`${Math.ceil(state.timer)}초 뒤 로비로 돌아갑니다`, HW / 2, HH - 40, 16, '#a9bccf', 'center', 600);
}
let resultsSig = '';
function updateResults() {
  const on = !BG_ONLY && state.phase === 'matchEnd' && !!state.matchWinner;
  $('results').classList.toggle('hidden', !on);
  if (!on) { resultsSig = ''; return; }
  const left = Math.ceil(state.timer);
  $('rsBackTxt').textContent = `${left}초 뒤 로비로`;
  $('rsBar').style.width = `${Math.max(0, Math.min(1, state.timer / 10)) * 100}%`;
  if (resultsSig) return; // 결과는 한 번만 그림
  resultsSig = '1';
  const w = state.matchWinner, ICON = (id) => `<svg class="ico"><use href="icons.svg#${id}"/></svg>`;
  const R = $('results');
  R.classList.remove('win-red', 'win-green', 'win-draw'); R.classList.add('win-' + w);
  $('rsTitle').innerHTML = w === 'draw' ? '<span>무승부</span>' : `<span>${TEAM[w].name}</span> <em>승리</em>`;
  $('rsRed').textContent = state.score.red; $('rsGreen').textContent = state.score.green;
  const list = state.players.filter((p) => p.in);
  const mvp = list.slice().sort((a, b) => mvpScore(b) - mvpScore(a))[0];
  const STATS = [['snowball', '명중', 'hits'], ['flake', '얼림', 'freezes'], ['fort', '요새', 'fort'], ['shield', '구출', 'rescues']];
  for (const t of ['red', 'green']) {
    $(t === 'red' ? 'rsRedList' : 'rsGreenList').innerHTML = list.filter((p) => p.team === t).map((p, i) => `
      <li class="${p.id === myId ? 'me' : ''} ${mvp && p.id === mvp.id ? 'mvp' : ''}" style="animation-delay:${0.5 + i * 0.12}s">
        <div class="nm">${mvp && p.id === mvp.id ? ICON('star') : ''}${esc(p.name)}${p.id === myId ? '<i>나</i>' : ''}${p.bot ? '<b>BOT</b>' : ''}</div>
        <div class="stats">${STATS.map(([ic, lb, k]) => `<span title="${lb}">${ICON(ic)}<em>${p.st[k]}</em><small>${lb}</small></span>`).join('')}</div>
      </li>`).join('');
  }
  $('rsMvp').innerHTML = mvp ? `<span class="lbl">${ICON('star')} MVP</span><span class="who ${mvp.team}">${esc(mvp.name)}</span><span class="why">명중 ${mvp.st.hits} · 얼림 ${mvp.st.freezes} · 구출 ${mvp.st.rescues}</span>` : '';
}
// ═════════ 타격감 HUD ═════════
function drawHitFeel() {
  // 떠오르는 글자
  for (const p of popups) {
    const k = p.t / p.life, sp = toScreen(p.x, p.h + k * 1.4, p.z); if (!sp) continue;
    const pop = k < 0.15 ? 0.6 + (k / 0.15) * 0.6 : k < 0.3 ? 1.2 - ((k - 0.15) / 0.15) * 0.2 : 1;
    hx.save(); hx.globalAlpha = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
    hx.font = `400 ${Math.round(p.size * pop)}px ${DISP}`; hx.textAlign = 'center'; hx.textBaseline = 'middle';
    hx.lineWidth = 6; hx.lineJoin = 'round'; hx.strokeStyle = 'rgba(10,14,28,0.9)'; hx.strokeText(p.text, sp.x, sp.y);
    hx.fillStyle = p.col; hx.fillText(p.text, sp.x, sp.y); hx.restore();
  }
  // 맞으면 화면 가장자리 빨갛게 (체력 낮으면 계속 은은하게)
  const m = me();
  const low = m && m.in && state.phase === 'playing' && !m.fz && m.hp === 1 ? 0.18 + Math.sin(performance.now() / 260) * 0.06 : 0;
  const a = Math.max(hurtT / 0.55 * 0.55, low);
  if (a > 0.01) {
    const g = hx.createRadialGradient(HW / 2, HH / 2, Math.min(HW, HH) * 0.35, HW / 2, HH / 2, Math.max(HW, HH) * 0.7);
    g.addColorStop(0, 'rgba(200,20,30,0)'); g.addColorStop(1, `rgba(200,20,30,${a})`);
    hx.fillStyle = g; hx.fillRect(0, 0, HW, HH);
  }
  // 조준점 + 히트마커 (내가 조작 중일 때만)
  const playing = m && ((state.phase === 'playing' && m.in && !m.fz) || (state.phase === 'lobby' && m.team));
  document.body.classList.toggle('aiming', !!playing);
  if (!playing) return;
  let x = mouseX / hs, y = mouseY / hs;
  if (IS_TOUCH) {
    if (!T.aimPt) return;
    const c = chars[m.id], sp = toScreen(T.aimPt.x, 1.35, T.aimPt.z), cp = c && toScreen(c.px, 1.35, c.pz);
    if (!sp) return;
    if (cp) { // 조준선
      hx.save(); hx.setLineDash([10, 9]); hx.lineWidth = 4; hx.strokeStyle = 'rgba(10,14,28,0.5)';
      hx.beginPath(); hx.moveTo(cp.x, cp.y); hx.lineTo(sp.x, sp.y); hx.stroke();
      hx.lineWidth = 2; hx.strokeStyle = 'rgba(255,241,168,0.85)'; hx.stroke(); hx.restore();
    }
    x = sp.x; y = sp.y;
  }
  hx.save(); hx.translate(x, y);
  hx.lineCap = 'round';
  const gap = 7 + recoil * 40;
  hx.strokeStyle = 'rgba(10,14,28,0.7)'; hx.lineWidth = 4;
  for (let i = 0; i < 4; i++) { hx.beginPath(); const r = i * Math.PI / 2; hx.moveTo(Math.cos(r) * gap, Math.sin(r) * gap); hx.lineTo(Math.cos(r) * (gap + 7), Math.sin(r) * (gap + 7)); hx.stroke(); }
  hx.strokeStyle = '#fff1a8'; hx.lineWidth = 2;
  for (let i = 0; i < 4; i++) { hx.beginPath(); const r = i * Math.PI / 2; hx.moveTo(Math.cos(r) * gap, Math.sin(r) * gap); hx.lineTo(Math.cos(r) * (gap + 7), Math.sin(r) * (gap + 7)); hx.stroke(); }
  hx.fillStyle = '#fff1a8'; hx.beginPath(); hx.arc(0, 0, 1.6, 0, Math.PI * 2); hx.fill();
  const ch = m.ch || 0;
  if (ch > 0) { // 모으기 게이지
    const full = ch >= 1, R = 22 + (full ? Math.sin(performance.now() / 70) * 2 : 0);
    hx.lineWidth = 6; hx.strokeStyle = 'rgba(10,14,28,0.6)'; hx.beginPath(); hx.arc(0, 0, R, 0, Math.PI * 2); hx.stroke();
    hx.lineWidth = full ? 4.5 : 3; hx.strokeStyle = full ? '#ffc93c' : ch >= 0.5 ? '#8fd4ff' : '#e7f1fa';
    hx.beginPath(); hx.arc(0, 0, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ch); hx.stroke();
    hx.font = `400 12px ${DISP}`; hx.textAlign = 'center'; hx.textBaseline = 'middle';
    hx.fillStyle = full ? '#ffc93c' : '#cfe6ff';
    hx.fillText(full ? '꽉 참! 떼서 던지기' : ch >= 0.5 ? '데미지 2' : '모으는 중', 0, R + 16);
  }
  if (hitMark > 0) {
    const max = hitMarkKill ? 0.5 : 0.28, k = 1 - hitMark / max;
    const s = (hitMarkKill ? 14 : 9) + k * (hitMarkKill ? 10 : 5), inner = 5 + k * 3;
    hx.globalAlpha = Math.min(1, hitMark / max * 2);
    hx.rotate(Math.PI / 4);
    for (const [col, w] of [['rgba(10,14,28,0.8)', hitMarkKill ? 6 : 5], [hitMarkKill ? '#ffd43b' : '#ffffff', hitMarkKill ? 3.5 : 2.5]]) {
      hx.strokeStyle = col; hx.lineWidth = w;
      for (let i = 0; i < 4; i++) { const r = i * Math.PI / 2; hx.beginPath(); hx.moveTo(Math.cos(r) * inner, Math.sin(r) * inner); hx.lineTo(Math.cos(r) * s, Math.sin(r) * s); hx.stroke(); }
    }
    if (hitMarkKill) { hx.rotate(-Math.PI / 4); hx.strokeStyle = `rgba(143,212,255,${hitMark / max})`; hx.lineWidth = 2; hx.beginPath(); hx.arc(0, 0, 12 + k * 26, 0, Math.PI * 2); hx.stroke(); }
  }
  hx.restore();
}

const mvpScore = (p) => p.st.hits + p.st.freezes * 3 + p.st.fort + p.st.rescues * 2;

// ═════════ 카메라 ═════════
const camTarget = new THREE.Vector3();
const CAM_OFF = new THREE.Vector3(0, 19, 19);
function updateCamera(dt, now) {
  const m = me();
  const c = m && m.in ? chars[m.id] : null;
  if (!state || state.phase === 'lobby') {
    // 로비: 낮은 앵글로 두 팀 대치 장면
    const t = now / 1000;
    camera.position.set(Math.sin(t * 0.25) * 0.6, 5.6, 19 + Math.sin(t * 0.18) * 0.3); // 트리 줄(z≈22) 안쪽
    camera.lookAt(0, 3.4, -4);
    camTarget.set(0, 0, 0);
    return;
  }
  let tx = 0, tz = 0, off = CAM_OFF;
  if (c && state.phase !== 'matchEnd') {
    tx = THREE.MathUtils.clamp(c.px, -15, 15);
    tz = THREE.MathUtils.clamp(c.pz, -6, 6);
  } else off = new THREE.Vector3(0, 40, 28); // 관전: 전체 보기
  camTarget.lerp(new THREE.Vector3(tx, 0, tz), 1 - Math.exp(-dt * 5));
  const back = THREE.MathUtils.clamp(1.6 / camera.aspect, 1, 1.5);
  const want = camTarget.clone().add(off.clone().multiplyScalar(back));
  camera.position.lerp(want, 1 - Math.exp(-dt * 6));
  if (shake > 0) { const a = shakeAmp * Math.min(1, shake * 6); camera.position.add(new THREE.Vector3((Math.random() - 0.5) * a, (Math.random() - 0.5) * a, (Math.random() - 0.5) * a * 0.5)); }
  if (recoil > 0 && c) { // 내가 던지면 화면이 살짝 뒤로
    const m2 = me(); const a = m2 ? m2.a : 0;
    camera.position.x -= Math.cos(a) * recoil * 0.9; camera.position.z -= Math.sin(a) * recoil * 0.9;
  }
  const fov = 40 - fovKick;
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  camera.lookAt(camTarget.x, 0, camTarget.z - 1);
}

// ═════════ 메인 루프 ═════════
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  const dpr = Math.min(devicePixelRatio, 2);
  hud.width = innerWidth * dpr; hud.height = innerHeight * dpr;
  hs = Math.min(innerWidth / 1280, innerHeight / 720); HW = innerWidth / hs; HH = innerHeight / hs;
  hx.setTransform(dpr * hs, 0, 0, dpr * hs, 0, 0);
}
addEventListener('resize', resize); resize();

let last = performance.now();
function frame(now) {
  const rdt = Math.min(0.05, (now - last) / 1000); last = now;
  hitstop = Math.max(0, hitstop - rdt);
  const dt = hitstop > 0 ? rdt * 0.08 : rdt; // 얼리는 순간 잠깐 멈칫
  shake = Math.max(0, shake - rdt);
  hitMark = Math.max(0, hitMark - rdt); hurtT = Math.max(0, hurtT - rdt);
  recoil = Math.max(0, recoil - rdt * 1.2); fovKick *= Math.exp(-rdt * 7);
  for (const p of popups) p.t += rdt;
  for (let i = popups.length - 1; i >= 0; i--) if (popups[i].t >= popups[i].life) popups.splice(i, 1);
  if (state && worldBuilt) {
    phaseSounds();
    updateLineup();
    syncChars(dt, now); syncBalls(); syncGifts(now); syncTempWalls(now); updateSkillFx(dt); updateTouchUI();
    for (const t in forts) {
      const f = forts[t], ratio = state.forts[t] / C.FORT_HP;
      f.flash -= dt; f.shake -= dt;
      f.baseMat.emissiveIntensity = f.flash > 0 ? 0.35 : 0;
      f.g.position.x = wx(FORTS[t].x) + (f.shake > 0 ? (Math.random() - 0.5) * 0.25 : 0);
      f.crystal.rotation.y += dt * 1.5; f.crystal.position.y = 3.75 + Math.sin(now / 500) * 0.15;
      const flick = ratio < 0.3 ? (Math.random() < 0.15 ? 0.2 : 1) : 1;
      f.light.intensity = 18 * (0.4 + ratio * 0.6) * flick;
      f.crystal.material.emissiveIntensity = 2.5 * (0.3 + ratio * 0.7) * flick;
      // 깃발 펄럭임
      const pos = f.flag.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const bx = f.flagBase[i * 3];
        pos.array[i * 3 + 2] = Math.sin(bx * 4 + now / 180) * 0.12 * (bx + 0.7);
      }
      pos.needsUpdate = true;
    }
  }
  updateParticles(dt);
  if (snowfall) {
    const arr = snowfall.geometry.attributes.position.array;
    for (let i = 0; i < arr.length; i += 3) {
      arr[i + 1] -= dt * (2 + (i % 7) * 0.3); arr[i] += Math.sin(now / 1000 + i) * dt * 0.4;
      if (arr[i + 1] < 0) arr[i + 1] = 30;
    }
    snowfall.geometry.attributes.position.needsUpdate = true;
  }
  updateCamera(dt, now);
  fill.position.copy(camera.position); fill.target.position.copy(camTarget);
  composer.render();

  // HUD
  hx.clearRect(0, 0, HW, HH);
  if (!BG_ONLY && state && state.phase === 'lobby' && worldBuilt) {
    for (const p of state.players) {
      const c = chars[p.id]; if (!c || !p.team) continue;
      const sp = toScreen(c.px, 4.6, c.pz); if (!sp) continue;
      text(p.name, sp.x, sp.y, 13, p.id === myId ? '#ffd43b' : '#ffffff', 'center', 800, 'rgba(8,16,36,0.85)');
    }
  }
  if (!BG_ONLY && state && worldBuilt) drawHitFeel();
  if (!BG_ONLY && state && state.phase !== 'lobby' && worldBuilt) {
    drawWorldLabels(now);
    if (state.phase !== 'matchEnd') drawHUD();
    if (state.phase === 'countdown') {
      const n = Math.ceil(state.timer);
      banner(n > 0 ? String(n) : 'GO!', state.round === 1 ? '상대 요새를 부숴라! ❄️' : `라운드 ${state.round}`, '#ffffff');
    } else if (state.phase === 'playing' && state.timer > C.ROUND_TIME - 0.8) banner('GO!', '', '#ffd43b');
    else if (state.phase === 'roundEnd') {
      const w = state.roundWinner;
      if (w === 'draw') banner('무승부!', '다음 라운드 준비…', '#ffffff');
      else banner(`${TEAM[w].name} 라운드 승리!`, `${state.score.red} : ${state.score.green}`, TEAM[w].col);
    }
  }
  for (const f of feed) f.t -= dt;
  feed = feed.filter((f) => f.t > 0);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
