// ❄️ 눈싸움 요새전 — 게임 서버 (서버가 모든 판정을 담당)
const path = require('path');
const http = require('http');
const os = require('os');
const express = require('express');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const app = express();
app.use((req, res, next) => { res.set('Access-Control-Allow-Origin', '*'); next(); }); // 정적 사이트에서 모델 목록·에셋 읽기
app.use(express.static(path.join(__dirname, 'public')));
app.use('/assets', express.static(path.join(__dirname, 'assets')));
app.get('/api/models', (req, res) => {
  const fs = require('fs');
  res.json(['red', 'green', 'character'].filter((n) => fs.existsSync(path.join(__dirname, 'assets', n + '.glb'))));
});
app.use('/three', express.static(path.join(__dirname, 'node_modules/three')));
const server = http.createServer(app);
// 정적 사이트(jangyeonga.com)에서 연 화면도 붙을 수 있게 다른 출처 허용
const io = new Server(server, { cors: { origin: true } });

// ───────── 게임 설정 (숫자만 바꿔서 밸런스 조절) ─────────
const W = 1280, H = 720;
const TICK_RATE = 60;          // 서버 물리 계산 횟수/초
const SEND_EVERY = 2;          // 2틱마다 전송 → 30회/초
const C = {
  P_R: 18,                     // 플레이어 반지름
  P_SPEED: 230,                // 이동 속도
  DASH_SPEED: 640, DASH_TIME: 0.15, DASH_CD: 2.5,
  MAX_HP: 3,
  MAX_AMMO: 6, AMMO_REGEN: 0.7, // 눈덩이 1개 충전 시간(초). 우리 요새 근처에선 2배 빠름
  THROW_CD: 0.33, RAPID_CD: 0.11,
  BALL_SPEED: 720, BALL_LIFE: 1.1, BALL_R: 7, BIG_R: 14,
  FORT_R: 48, FORT_HP: 30,
  THAW_R: 60, THAW_TIME: 1.5, AUTO_THAW: 10,
  ROUND_TIME: 150, WIN_ROUNDS: 2,
  GIFT_EVERY: 7, GIFT_MAX: 2,
  RAPID_TIME: 5, BIG_COUNT: 3, SHIELD_TIME: 15,
  // 모아 던지기: 꾹 누르면 모이고 떼면 날아감
  CHARGE_DELAY: 0.18,          // 이보다 짧게 누르면 일반 던지기
  CHARGE_TIME: 0.85,           // 꽉 차는 데 걸리는 시간
  CHARGE_SLOW: 0.5,            // 모으는 동안 이동 속도 배율
  CHARGE_R: 12, CHARGE_SPEED: 1.3, // 꽉 찬 눈덩이 크기/속도 배율
  // Q 스킬
  WALL_TIME: 5, WALL_LEN: 110, WALL_THICK: 26, WALL_DIST: 62, WALL_HP: 6, // 방패: 눈벽
  RAPID_SKILL: 2.5,                                                   // 연사: 연사 시간
  COCOA_RANGE: 330, COCOA_R: 90, COCOA_FLY: 0.45,                     // 코코아: 사거리/범위/비행시간
};
// 역할 (cd = Q 재사용 대기시간)
const ROLES = {
  shield: { name: '눈벽', cd: 9 },
  rapid: { name: '연사', cd: 12 },
  cocoa: { name: '코코아', cd: 10 },
};

const FORTS = { red: { x: 80, y: H / 2 }, green: { x: W - 80, y: H / 2 } };
const SPAWNS = {
  red: [{ x: 210, y: H / 2 - 100 }, { x: 210, y: H / 2 + 100 }],
  green: [{ x: W - 210, y: H / 2 - 100 }, { x: W - 210, y: H / 2 + 100 }],
};
const WALLS = [
  // 가운데 얼음벽
  { x: W / 2 - 20, y: 90, w: 40, h: 150 },
  { x: W / 2 - 20, y: H - 240, w: 40, h: 150 },
  // 양쪽 엄폐물
  { x: 380, y: 150, w: 110, h: 34 },
  { x: 380, y: H - 184, w: 110, h: 34 },
  { x: W - 490, y: 150, w: 110, h: 34 },
  { x: W - 490, y: H - 184, w: 110, h: 34 },
  // 요새 앞 방어벽
  { x: 300, y: H / 2 - 45, w: 28, h: 90 },
  { x: W - 328, y: H / 2 - 45, w: 28, h: 90 },
];
// 로비 몸풀기 구역 (로비 카메라에 보이는 가운데 무대)
const LOBBY = { x0: 400, x1: 880, y0: 250, y1: 380 };
const LOBBY_SPAWNS = {
  red: [{ x: 560, y: 308 }, { x: 514, y: 282 }],
  green: [{ x: 720, y: 308 }, { x: 766, y: 282 }],
};
const GIFT_SPOTS = [
  { x: W / 2, y: H / 2 }, { x: W / 2, y: 45 }, { x: W / 2, y: H - 45 },
  { x: W / 2 - 190, y: H / 2 }, { x: W / 2 + 190, y: H / 2 },
];
const GIFT_TYPES = ['rapid', 'big', 'shield'];
const TEAM_NAME = { red: '산타팀', green: '엘프팀' };

// ───────── 상태 ─────────
const players = new Map();
const game = {
  phase: 'lobby', // lobby | countdown | playing | roundEnd | matchEnd
  timer: 0, round: 0,
  score: { red: 0, green: 0 },
  forts: { red: C.FORT_HP, green: C.FORT_HP },
  balls: [], gifts: [], giftTimer: 4,
  roundWinner: null, matchWinner: null,
  msg: '', msgTimer: 0,
  botLevel: 'normal',
  tw: [], cocoas: [], // 임시 눈벽, 날아가는 코코아
};
let events = [];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const ev = (e) => events.push(e);
const fighters = () => [...players.values()].filter((p) => p.inGame);
const teamCount = (t) => [...players.values()].filter((p) => p.team === t).length;

function setMsg(m, t = 5) { game.msg = m; game.msgTimer = t; }

function circleRect(x, y, r, rc) {
  const cx = clamp(x, rc.x, rc.x + rc.w), cy = clamp(y, rc.y, rc.y + rc.h);
  return (x - cx) ** 2 + (y - cy) ** 2 < r * r;
}
function pushOutRect(o, r, rc) {
  const cx = clamp(o.x, rc.x, rc.x + rc.w), cy = clamp(o.y, rc.y, rc.y + rc.h);
  const dx = o.x - cx, dy = o.y - cy, d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return;
  if (d2 === 0) {
    const l = o.x - rc.x, rr = rc.x + rc.w - o.x, t = o.y - rc.y, b = rc.y + rc.h - o.y;
    const m = Math.min(l, rr, t, b);
    if (m === l) o.x = rc.x - r; else if (m === rr) o.x = rc.x + rc.w + r;
    else if (m === t) o.y = rc.y - r; else o.y = rc.y + rc.h + r;
  } else {
    const d = Math.sqrt(d2);
    o.x = cx + (dx / d) * r; o.y = cy + (dy / d) * r;
  }
}
function pushOutCircle(o, r, c, cr) {
  const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy), min = r + cr;
  if (d >= min) return;
  if (d === 0) { o.x += min; return; }
  o.x = c.x + (dx / d) * min; o.y = c.y + (dy / d) * min;
}

// ───────── 접속 처리 ─────────
function newPlayer(id) {
  return {
    id, name: null, team: null, ready: false, inGame: false,
    x: 0, y: 0, angle: 0, hp: C.MAX_HP, frozen: false, frozenT: 0, thaw: 0,
    charge: 0, holdT: 0, prevF: false, chLock: false, queued: false,
    role: 'rapid', qCd: 0, wantSkill: false,
    ammo: C.MAX_AMMO, ammoT: 0, cd: 0, dashT: 0, dashCd: 0, ddx: 0, ddy: 0, wantDash: false,
    shield: 0, rapid: 0, big: 0, inv: 0,
    input: { u: false, d: false, l: false, r: false, f: false, a: 0, ad: 200 },
    st: { hits: 0, freezes: 0, fort: 0, rescues: 0 },
  };
}

io.on('connection', (socket) => {
  const p = newPlayer(socket.id);
  players.set(socket.id, p);
  socket.emit('welcome', { id: socket.id, W, H, walls: WALLS, forts: FORTS, C, urls: lanUrls(), lobbySpawns: LOBBY_SPAWNS });

  socket.on('join', (name) => {
    p.name = String(name || '').trim().slice(0, 10) || '익명';
    if (game.phase === 'lobby' && !p.team) {
      const r = teamCount('red'), g = teamCount('green');
      if (r < 2 || g < 2) { p.team = r <= g ? 'red' : 'green'; placeLobby(p); }
      else {
        const b = [...players.values()].find((q) => q.bot);
        if (b) { const t = b.team; removeBot(b); p.team = t; placeLobby(p); }
      }
    }
  });

  socket.on('addBot', (t) => {
    if (game.phase !== 'lobby' || !p.name || !TEAM_NAME[t] || teamCount(t) >= 2) return;
    addBot(t);
  });
  socket.on('removeBot', (t) => {
    if (game.phase !== 'lobby' || !p.name) return;
    const b = [...players.values()].reverse().find((q) => q.bot && q.team === t);
    if (b) removeBot(b);
  });
  socket.on('botLevel', (lv) => {
    if (game.phase !== 'lobby' || !p.name || !BOT_LEVELS[lv] || game.botLevel === lv) return;
    game.botLevel = lv;
    setMsg(`봇 난이도: ${BOT_LEVELS[lv].label}`, 2);
  });
  socket.on('fillBots', () => {
    if (game.phase !== 'lobby' || !p.name) return;
    for (const t of ['red', 'green']) while (teamCount(t) < 2) addBot(t);
  });

  socket.on('team', (t) => {
    if (game.phase !== 'lobby' || !p.name) return;
    if (t === null) { p.team = null; p.ready = false; return; }
    if (!TEAM_NAME[t] || p.team === t) return;
    if (teamCount(t) >= 2) { // 봇이 있으면 자리 바꿔치기
      const b = [...players.values()].find((q) => q.bot && q.team === t);
      if (!b) return;
      removeBot(b);
    }
    p.team = t; p.ready = false; placeLobby(p);
  });

  socket.on('ready', (v) => {
    if (game.phase !== 'lobby' || !p.team) return;
    p.ready = !!v;
  });

  socket.on('input', (i) => {
    if (!i || typeof i !== 'object') return;
    p.input.u = !!i.u; p.input.d = !!i.d; p.input.l = !!i.l; p.input.r = !!i.r; p.input.f = !!i.f;
    if (Number.isFinite(i.a)) p.input.a = i.a;
    if (Number.isFinite(i.ad)) p.input.ad = Math.max(0, Math.min(2000, i.ad));
  });
  socket.on('dash', () => { p.wantDash = true; });
  socket.on('skill', () => { p.wantSkill = true; });
  socket.on('role', (r) => {
    if (game.phase !== 'lobby' || !p.name || !ROLES[r]) return;
    p.role = r;
  });

  socket.on('disconnect', () => {
    players.delete(socket.id);
    if (p.name) setMsg(`${p.name} 님이 나갔어요`);
    if (![...players.values()].some((q) => !q.bot && q.name)) { // 사람이 아무도 없으면 봇 정리
      for (const b of [...players.values()]) removeBot(b);
      if (game.phase !== 'lobby') toLobby();
      return;
    }
    if (game.phase !== 'lobby' && p.inGame) {
      if (!fighters().some((q) => q.team === p.team)) {
        setMsg(`${TEAM_NAME[p.team]}에 아무도 없어서 경기가 끝났어요`);
        toLobby();
      }
    }
  });
});

// ───────── 경기 흐름 ─────────
function toLobby() {
  game.phase = 'lobby';
  game.balls = []; game.gifts = []; game.tw = []; game.cocoas = [];
  for (const p of players.values()) { p.ready = !!p.bot; p.inGame = false; p.qCd = 0; }
  for (const t of ['red', 'green']) lobbyPlayers().filter((p) => p.team === t).forEach((p, i) => placeLobby(p, i));
}

// 로비에서 팀에 들어온 사람 = 몸풀기 참가자
const lobbyPlayers = () => [...players.values()].filter((p) => p.name && p.team);
function placeLobby(p, idx) {
  if (idx === undefined) idx = Math.min(1, lobbyPlayers().filter((q) => q.team === p.team && q !== p).length);
  const s = LOBBY_SPAWNS[p.team][idx];
  const a = p.team === 'red' ? 0.5 : Math.PI - 0.5;
  Object.assign(p, {
    x: s.x, y: s.y, angle: a, hp: C.MAX_HP, frozen: false, frozenT: 0, thaw: 0, ammo: C.MAX_AMMO, ammoT: 0, cd: 0,
    dashT: 0, dashCd: 0, wantDash: false, shield: 0, rapid: 0, big: 0, inv: 0,
  });
  p.input.a = a;
}

function startMatch() {
  game.score = { red: 0, green: 0 };
  game.round = 0; game.matchWinner = null;
  for (const p of players.values()) {
    p.inGame = !!p.team;
    p.st = { hits: 0, freezes: 0, fort: 0, rescues: 0 };
  }
  startRound();
}

function startRound() {
  game.round++;
  game.forts = { red: C.FORT_HP, green: C.FORT_HP };
  game.balls = []; game.gifts = []; game.giftTimer = 4; game.tw = []; game.cocoas = [];
  game.roundWinner = null;
  const idx = { red: 0, green: 0 };
  for (const p of fighters()) {
    const s = SPAWNS[p.team][idx[p.team]++ % 2];
    Object.assign(p, {
      x: s.x, y: s.y, angle: p.team === 'red' ? 0 : Math.PI, hp: C.MAX_HP,
      frozen: false, frozenT: 0, thaw: 0, ammo: C.MAX_AMMO, ammoT: 0, cd: 0,
      dashT: 0, dashCd: 0, wantDash: false, shield: 0, rapid: 0, big: 0, inv: 0, qCd: 0, wantSkill: false,
    });
  }
  game.phase = 'countdown'; game.timer = 3;
}

function endRound(winner) {
  game.roundWinner = winner; // 'red' | 'green' | 'draw'
  if (winner === 'red' || winner === 'green') game.score[winner]++;
  if (game.score.red >= C.WIN_ROUNDS || game.score.green >= C.WIN_ROUNDS) {
    game.matchWinner = game.score.red > game.score.green ? 'red' : 'green';
    game.phase = 'matchEnd'; game.timer = 10;
  } else {
    game.phase = 'roundEnd'; game.timer = 3.5;
  }
}

function revive(p, by) {
  p.frozen = false; p.hp = 2; p.inv = 1.5; p.thaw = 0; p.frozenT = 0;
  if (by) by.st.rescues++;
  ev({ t: 'thaw', who: p.name, by: by ? by.name : null, x: p.x, y: p.y });
}

// ───────── 물리/판정 ─────────
function updatePlayers(dt, lobby = false) {
  const list = lobby ? lobbyPlayers() : fighters();
  for (const p of list) {
    p.qCd = Math.max(0, p.qCd - dt);
    if (p.frozen) {
      p.wantSkill = false;
      p.frozenT += dt;
      const mate = list.find((q) => q !== p && q.team === p.team && !q.frozen && dist2(p, q) < C.THAW_R ** 2);
      p.thaw = mate ? p.thaw + dt : Math.max(0, p.thaw - dt * 0.5);
      if (p.thaw >= C.THAW_TIME) revive(p, mate);
      else if (p.frozenT >= C.AUTO_THAW) revive(p, null);
      p.wantDash = false; p.charge = 0; p.holdT = 0; p.queued = false; if (p.ai) p.ai.chargeT = 0;
      continue;
    }
    p.cd -= dt; p.dashCd -= dt; p.dashT -= dt; p.inv -= dt;
    p.rapid = Math.max(0, p.rapid - dt); p.shield = Math.max(0, p.shield - dt);

    let ix = (p.input.r ? 1 : 0) - (p.input.l ? 1 : 0);
    let iy = (p.input.d ? 1 : 0) - (p.input.u ? 1 : 0);
    const il = Math.hypot(ix, iy);
    if (il) { ix /= il; iy /= il; }
    if (p.wantDash && p.dashCd <= 0) {
      const dx = il ? ix : Math.cos(p.input.a), dy = il ? iy : Math.sin(p.input.a);
      p.ddx = dx; p.ddy = dy; p.dashT = C.DASH_TIME; p.dashCd = C.DASH_CD;
      cancelCharge(p);
      ev({ t: 'dash', x: p.x, y: p.y });
    }
    p.wantDash = false;
    if (p.wantSkill) { p.wantSkill = false; useSkill(p, lobby); }
    if (p.dashT > 0) { p.x += p.ddx * C.DASH_SPEED * dt; p.y += p.ddy * C.DASH_SPEED * dt; }
    else { const sp = C.P_SPEED * (p.charge > 0 ? C.CHARGE_SLOW : 1); p.x += ix * sp * dt; p.y += iy * sp * dt; }

    for (const w of game.tw) pushOutRect(p, C.P_R, w);
    if (lobby) {
      p.x = clamp(p.x, LOBBY.x0, LOBBY.x1); p.y = clamp(p.y, LOBBY.y0, LOBBY.y1);
    } else {
      for (const w of WALLS) pushOutRect(p, C.P_R, w);
      for (const t of ['red', 'green']) pushOutCircle(p, C.P_R, FORTS[t], C.FORT_R);
      p.x = clamp(p.x, C.P_R, W - C.P_R); p.y = clamp(p.y, C.P_R, H - C.P_R);
    }
    p.angle = p.input.a;

    if (p.ammo < C.MAX_AMMO) {
      const nearHome = lobby || dist2(p, FORTS[p.team]) < 170 ** 2;
      p.ammoT += dt * (lobby ? 3 : nearHome ? 2 : 1);
      if (p.ammoT >= C.AMMO_REGEN) { p.ammo++; p.ammoT = 0; }
    } else p.ammoT = 0;

    updateThrow(p, dt);

    for (let i = game.gifts.length - 1; i >= 0; i--) {
      const g = game.gifts[i];
      if (dist2(p, g) < (C.P_R + 16) ** 2) {
        if (g.type === 'rapid') p.rapid = C.RAPID_TIME;
        if (g.type === 'big') p.big = C.BIG_COUNT;
        if (g.type === 'shield') p.shield = C.SHIELD_TIME;
        game.gifts.splice(i, 1);
        ev({ t: 'gift', who: p.name, team: p.team, kind: g.type, x: g.x, y: g.y });
      }
    }
  }
}

// ───────── Q 스킬 ─────────
let twSeq = 0;
function useSkill(p, lobby) {
  if (p.qCd > 0 || !ROLES[p.role]) return;
  const a = p.input.a, cos = Math.cos(a), sin = Math.sin(a);
  if (p.role === 'shield') { // 앞에 눈벽
    const cx = p.x + cos * C.WALL_DIST, cy = p.y + sin * C.WALL_DIST;
    const vert = Math.abs(cos) >= Math.abs(sin);
    const w = vert ? C.WALL_THICK : C.WALL_LEN, h = vert ? C.WALL_LEN : C.WALL_THICK;
    game.tw.push({ id: ++twSeq, x: cx - w / 2, y: cy - h / 2, w, h, t: C.WALL_TIME, hp: C.WALL_HP, team: p.team });
    if (game.tw.length > 6) game.tw.shift();
  } else if (p.role === 'rapid') {
    p.rapid = Math.max(p.rapid, C.RAPID_SKILL);
    cancelCharge(p);
  } else if (p.role === 'cocoa') { // 조준한 곳으로 코코아 던지기
    const d = Math.min(C.COCOA_RANGE, p.input.ad);
    const tx = clamp(p.x + cos * d, 0, W), ty = clamp(p.y + sin * d, 0, H);
    game.cocoas.push({ x: tx, y: ty, t: C.COCOA_FLY, team: p.team, owner: p.id });
    ev({ t: 'cocoaThrow', id: p.id, fx: p.x, fy: p.y, x: tx, y: ty, fly: C.COCOA_FLY });
  }
  p.qCd = ROLES[p.role].cd;
  ev({ t: 'skill', id: p.id, role: p.role, x: p.x, y: p.y });
}
function updateSkills(dt, lobby) {
  for (const w of game.tw) w.t -= dt;
  game.tw = game.tw.filter((w) => w.t > 0);
  const list = lobby ? lobbyPlayers() : fighters();
  game.cocoas = game.cocoas.filter((c) => {
    c.t -= dt;
    if (c.t > 0) return true;
    const owner = players.get(c.owner);
    ev({ t: 'cocoaLand', x: c.x, y: c.y });
    for (const q of list) {
      if (q.team !== c.team || dist2(q, c) > (C.COCOA_R + C.P_R) ** 2) continue;
      if (lobby) { ev({ t: 'heal', id: q.id, n: 0 }); continue; }
      if (q.frozen) revive(q, owner && owner !== q ? owner : null);
      else if (q.hp < C.MAX_HP) { q.hp++; ev({ t: 'heal', id: q.id, n: 1 }); }
    }
    return false;
  });
}

// 던지기: 짧게 누르면 일반, 꾹 누르면 모아 던지기 (연사 선물 중엔 누르는 동안 연사)
function cancelCharge(p) { p.holdT = 0; p.charge = 0; p.chLock = true; }
function throwBall(p, charge) {
  const big = p.big > 0;
  const full = charge >= 1;
  let r = big ? C.BIG_R : C.BALL_R, dmg = big ? 2 : 1, fortDmg = big ? 3 : 1, speed = C.BALL_SPEED;
  if (charge > 0) {
    r = Math.max(r, C.BALL_R + (C.CHARGE_R - C.BALL_R) * charge);
    dmg = full ? C.MAX_HP : Math.max(dmg, charge >= 0.5 ? 2 : 1); // 꽉 차면 한 방에 얼림
    fortDmg = full ? 4 : Math.max(fortDmg, charge >= 0.5 ? 2 : 1);
    speed *= 1 + (C.CHARGE_SPEED - 1) * charge;
  }
  const cos = Math.cos(p.angle), sin = Math.sin(p.angle);
  game.balls.push({
    x: p.x + cos * (C.P_R + r + 2), y: p.y + sin * (C.P_R + r + 2),
    vx: cos * speed, vy: sin * speed,
    r, dmg, fortDmg, team: p.team, owner: p.id, life: C.BALL_LIFE, ch: Math.round(charge * 100) / 100,
  });
  if (big) p.big--;
  if (p.rapid > 0) p.cd = C.RAPID_CD;
  else { p.cd = C.THROW_CD; p.ammo -= full && p.ammo >= 2 ? 2 : 1; }
  ev({ t: 'throw', id: p.id, x: p.x, y: p.y, big, ch: charge });
}
function updateThrow(p, dt) {
  const f = p.input.f, can = p.cd <= 0 && (p.ammo > 0 || p.rapid > 0);
  if (p.rapid > 0) { // 연사: 누르고 있는 동안 계속
    p.holdT = 0; p.charge = 0;
    if (f && can) throwBall(p, 0);
    p.prevF = f; return;
  }
  if (f) {
    if (!p.prevF) { p.holdT = 0; p.chLock = false; }
    if (!p.chLock) {
      p.holdT += dt;
      if (p.holdT > C.CHARGE_DELAY && p.ammo > 0) {
        const max = p.ammo >= 2 ? 1 : 0.99; // 꽉 찬 눈덩이는 2개 필요
        p.charge = Math.min(max, (p.holdT - C.CHARGE_DELAY) / C.CHARGE_TIME);
      }
    }
  } else if (p.prevF && !p.chLock) { // 뗐을 때 던지기
    if (p.cd <= 0 && p.ammo > 0) throwBall(p, p.charge > 0.08 ? p.charge : 0);
    else if (p.cd > 0 && p.charge <= 0.08) p.queued = true; // 쿨다운 중 짧게 누름 → 끝나면 던짐
    p.holdT = 0; p.charge = 0;
  }
  if (p.queued && !f && can) { p.queued = false; throwBall(p, 0); }
  p.prevF = f;
}

function updateBalls(dt, lobby = false) {
  const list = lobby ? lobbyPlayers() : fighters();
  game.balls = game.balls.filter((b) => {
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    const out = lobby
      ? b.x < LOBBY.x0 - 260 || b.x > LOBBY.x1 + 260 || b.y < LOBBY.y0 - 120 || b.y > LOBBY.y1 + 120
      : b.x < 0 || b.x > W || b.y < 0 || b.y > H || WALLS.some((w) => circleRect(b.x, b.y, b.r, w));
    if (b.life <= 0 || out) {
      ev({ t: 'splat', x: b.x, y: b.y });
      return false;
    }
    const tw = game.tw.find((w) => circleRect(b.x, b.y, b.r, w));
    if (tw) {
      tw.hp -= b.dmg;
      ev({ t: 'wallHit', x: b.x, y: b.y, id: tw.id, broke: tw.hp <= 0 });
      if (tw.hp <= 0) game.tw = game.tw.filter((w) => w !== tw);
      return false;
    }
    const enemy = b.team === 'red' ? 'green' : 'red';
    if (!lobby && dist2(b, FORTS[enemy]) < (C.FORT_R + b.r) ** 2) {
      game.forts[enemy] = Math.max(0, game.forts[enemy] - b.fortDmg);
      const o = players.get(b.owner); if (o) o.st.fort += b.fortDmg;
      ev({ t: 'fortHit', team: enemy, x: b.x, y: b.y });
      return false;
    }
    for (const p of list) {
      if (lobby ? p.id === b.owner : p.team === b.team || p.frozen) continue; // 로비에선 팀원도 맞힐 수 있음
      if (dist2(b, p) >= (C.P_R + b.r) ** 2) continue;
      if (lobby) { // 몸풀기: 데미지 없이 밀려나기만
        const sp = Math.hypot(b.vx, b.vy) || 1;
        p.x = clamp(p.x + (b.vx / sp) * 34, LOBBY.x0, LOBBY.x1); p.y = clamp(p.y + (b.vy / sp) * 34, LOBBY.y0, LOBBY.y1);
        ev({ t: 'hit', x: b.x, y: b.y, to: p.id, by: b.owner, dmg: 0, vx: b.vx, vy: b.vy });
        return false;
      }
      if (p.inv > 0) { ev({ t: 'splat', x: b.x, y: b.y }); return false; }
      if (p.charge > 0) { cancelCharge(p); ev({ t: 'chBreak', id: p.id }); }
      if (p.shield > 0) { p.shield = 0; ev({ t: 'shield', x: p.x, y: p.y, by: b.owner, to: p.id }); return false; }
      p.hp -= b.dmg;
      const o = players.get(b.owner);
      if (o) o.st.hits++;
      ev({ t: 'hit', x: b.x, y: b.y, to: p.id, by: b.owner, dmg: b.dmg, vx: b.vx, vy: b.vy, hp: Math.max(0, p.hp) });
      if (p.hp <= 0) {
        p.hp = 0; p.frozen = true; p.frozenT = 0; p.thaw = 0;
        p.rapid = 0; p.big = 0;
        if (o) o.st.freezes++;
        ev({ t: 'freeze', by: o ? o.name : '?', byId: b.owner, byTeam: b.team, to: p.name, toId: p.id, x: p.x, y: p.y });
      }
      return false;
    }
    return true;
  });
}

function updateGifts(dt) {
  game.giftTimer -= dt;
  if (game.giftTimer > 0) return;
  game.giftTimer = C.GIFT_EVERY;
  if (game.gifts.length >= C.GIFT_MAX) return;
  const free = GIFT_SPOTS.filter((s) => !game.gifts.some((g) => g.x === s.x && g.y === s.y));
  const s = free[Math.floor(Math.random() * free.length)];
  game.gifts.push({ x: s.x, y: s.y, type: GIFT_TYPES[Math.floor(Math.random() * GIFT_TYPES.length)] });
  ev({ t: 'giftSpawn', x: s.x, y: s.y });
}

function checkRoundEnd() {
  if (game.forts.red <= 0) return endRound('green');
  if (game.forts.green <= 0) return endRound('red');
  const list = fighters();
  const wiped = (t) => list.filter((p) => p.team === t).every((p) => p.frozen);
  const rw = wiped('red'), gw = wiped('green');
  if (rw && gw) return endRound('draw');
  if (rw) return endRound('green');
  if (gw) return endRound('red');
  if (game.timer <= 0) {
    const r = game.forts.red, g = game.forts.green;
    return endRound(r === g ? 'draw' : r > g ? 'red' : 'green');
  }
}

function update(dt) {
  if (game.msgTimer > 0) { game.msgTimer -= dt; if (game.msgTimer <= 0) game.msg = ''; }
  switch (game.phase) {
    case 'lobby': {
      updateBots(dt, true);
      updatePlayers(dt, true);
      updateBalls(dt, true);
      updateSkills(dt, true);
      const inTeam = [...players.values()].filter((p) => p.team && p.name);
      const ok = teamCount('red') >= 1 && teamCount('green') >= 1 && inTeam.some((p) => !p.bot) && inTeam.every((p) => p.ready);
      if (ok) startMatch();
      break;
    }
    case 'countdown':
      game.timer -= dt;
      if (game.timer <= 0) { game.phase = 'playing'; game.timer = C.ROUND_TIME; }
      break;
    case 'playing':
      game.timer -= dt;
      updateBots(dt, false);
      updatePlayers(dt);
      updateBalls(dt);
      updateGifts(dt);
      updateSkills(dt, false);
      checkRoundEnd();
      break;
    case 'roundEnd':
      game.timer -= dt;
      if (game.timer <= 0) startRound();
      break;
    case 'matchEnd':
      game.timer -= dt;
      if (game.timer <= 0) toLobby();
      break;
  }
}

// ───────── 봇 ─────────
// 봇 난이도: err=조준 흔들림(라디안), lead=예측 사격 비율, fire=[최소, 랜덤] 던지기 간격(초),
// dodge=피하기 대시 확률, range=사거리(px), idle=가끔 멍때릴 확률
const BOT_LEVELS = {
  easy:   { err: 0.55, lead: 0,   fire: [0.9, 0.9],  dodge: 0,    range: 420, idle: 0.35, charge: 0,    label: '쉬움' },
  normal: { err: 0.22, lead: 1,   fire: [0.35, 0.5], dodge: 0.5,  range: 560, idle: 0,    charge: 0.12, label: '보통' },
  hard:   { err: 0.07, lead: 1,   fire: [0.2, 0.2],  dodge: 0.95, range: 620, idle: 0,    charge: 0.25, label: '어려움' },
};
const BOT_NAMES = ['루돌프봇', '눈사람봇', '진저봇', '순록봇', '호두봇', '썰매봇'];
let botSeq = 0;
function addBot(team) {
  const used = new Set([...players.values()].map((q) => q.name));
  const b = newPlayer('bot-' + ++botSeq);
  b.bot = true; b.name = BOT_NAMES.find((n) => !used.has(n)) || '봇' + botSeq;
  b.team = team; b.ready = true;
  const mates = [...players.values()].filter((q) => q.team === team).map((q) => q.role);
  const free = ['shield', 'cocoa', 'rapid'].filter((r) => !mates.includes(r));
  b.role = free[Math.floor(Math.random() * free.length)] || 'rapid';
  b.ai = { think: 0, strafe: 1, strafeT: 0, stuckT: 0, lx: 0, ly: 0, unstick: 0, ux: 0, uy: 0, err: 0, fireT: 0, tvx: 0, tvy: 0, tlx: null, tly: null, target: null };
  players.set(b.id, b);
  placeLobby(b);
  setMsg(`${b.name} 합류!`, 2);
}
function removeBot(b) {
  if (!b || !b.bot) return;
  players.delete(b.id);
}
// 두 점 사이에 벽이 없으면 true
function clearShot(a, b) {
  const n = Math.ceil(Math.sqrt(dist2(a, b)) / 14);
  for (let i = 1; i < n; i++) {
    const x = a.x + ((b.x - a.x) * i) / n, y = a.y + ((b.y - a.y) * i) / n;
    if (WALLS.some((w) => circleRect(x, y, 4, w))) return false;
  }
  return true;
}
function steer(p, tx, ty) { // 목표 방향으로 8방향 입력
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
  const i = p.input;
  i.l = i.r = i.u = i.d = false;
  if (d < 6) return;
  const nx = dx / d, ny = dy / d;
  i.r = nx > 0.38; i.l = nx < -0.38; i.d = ny > 0.38; i.u = ny < -0.38;
}
function updateBots(dt, lobby) {
  const list = lobby ? lobbyPlayers() : fighters();
  const L = BOT_LEVELS[game.botLevel];
  for (const p of list) {
    if (!p.bot) continue;
    const ai = p.ai, inp = p.input;
    inp.f = false;
    if (p.frozen) { inp.l = inp.r = inp.u = inp.d = false; continue; }
    ai.think -= dt; ai.strafeT -= dt; ai.fireT -= dt; ai.unstick -= dt;

    // 목표 선택
    const enemies = list.filter((q) => (lobby ? q !== p : q.team !== p.team && !q.frozen));
    let target = null, best = Infinity;
    for (const q of enemies) { const d = dist2(p, q); if (d < best) { best = d; target = q; } }

    // 목표 속도 추정 (예측 사격)
    if (target) {
      if (ai.target === target.id && ai.tlx !== null) {
        ai.tvx = ai.tvx * 0.8 + ((target.x - ai.tlx) / dt) * 0.2;
        ai.tvy = ai.tvy * 0.8 + ((target.y - ai.tly) / dt) * 0.2;
      } else { ai.tvx = ai.tvy = 0; }
      ai.target = target.id; ai.tlx = target.x; ai.tly = target.y;
    }

    if (ai.strafeT <= 0) { ai.strafe = Math.random() < 0.5 ? -1 : 1; ai.strafeT = 0.6 + Math.random() * 1.2; ai.err = (Math.random() - 0.5) * L.err; ai.idle = Math.random() < L.idle ? 0.7 : 0; }

    if (lobby) { // 몸풀기: 어슬렁거리다가 가끔 던지기
      if (ai.think <= 0) {
        ai.think = 0.8 + Math.random() * 1.5;
        ai.wx = LOBBY.x0 + Math.random() * (LOBBY.x1 - LOBBY.x0);
        ai.wy = LOBBY.y0 + Math.random() * (LOBBY.y1 - LOBBY.y0);
      }
      steer(p, ai.wx, ai.wy);
      if (target) {
        inp.a = Math.atan2(target.y - p.y, target.x - p.x) + ai.err * 2;
        if (ai.fireT <= 0 && Math.random() < 0.02) { inp.f = true; ai.fireT = 0.8; }
      }
      continue;
    }

    if (ai.idle > 0) { ai.idle -= dt; inp.l = inp.r = inp.u = inp.d = false; continue; } // 쉬움: 가끔 멍때리기

    // 1) 얼어있는 팀원 구출
    const frozenMate = list.find((q) => q.team === p.team && q.frozen);
    // 2) 선물
    const gift = game.gifts.find((g) => dist2(p, g) < 220 ** 2);
    const home = FORTS[p.team], enemyFort = FORTS[p.team === 'red' ? 'green' : 'red'];
    let goal;
    if (frozenMate && (!target || dist2(p, frozenMate) < best * 1.6)) goal = frozenMate;
    else if (p.ammo <= 1 && p.rapid <= 0) goal = { x: home.x + (p.team === 'red' ? 90 : -90), y: home.y }; // 장전하러 귀환
    else if (gift) goal = gift;
    else if (target) {
      // 적과 거리 유지 + 옆걸음
      const d = Math.sqrt(best), want = 260;
      const ax = (target.x - p.x) / d, ay = (target.y - p.y) / d;
      const fwd = d > want + 40 ? 1 : d < want - 60 ? -1 : 0;
      goal = { x: p.x + ax * fwd * 80 - ay * ai.strafe * 70, y: p.y + ay * fwd * 80 + ax * ai.strafe * 70 };
      if (!clearShot(p, target)) goal = { x: target.x, y: target.y }; // 벽 뒤면 돌아서 접근
    } else goal = { x: enemyFort.x, y: enemyFort.y }; // 적이 없으면 요새 공격

    // 끼임 감지 → 잠깐 옆으로 빠지기
    const moved = Math.hypot(p.x - ai.lx, p.y - ai.ly);
    ai.lx = p.x; ai.ly = p.y;
    const wantsMove = inp.l || inp.r || inp.u || inp.d;
    ai.stuckT = wantsMove && moved < C.P_SPEED * dt * 0.3 ? ai.stuckT + dt : 0;
    if (ai.stuckT > 0.25) {
      ai.stuckT = 0; ai.unstick = 0.5;
      const a = Math.atan2(goal.y - p.y, goal.x - p.x) + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
      ai.ux = p.x + Math.cos(a) * 120; ai.uy = p.y + Math.sin(a) * 120;
    }
    if (ai.unstick > 0) steer(p, ai.ux, ai.uy); else steer(p, goal.x, goal.y);

    // 조준 + 던지기
    let aim = null;
    if (target && best < L.range ** 2 && clearShot(p, target)) {
      const t = Math.sqrt(best) / C.BALL_SPEED;
      aim = { x: target.x + ai.tvx * t * L.lead, y: target.y + ai.tvy * t * L.lead };
    } else if (dist2(p, enemyFort) < 420 ** 2 && clearShot(p, enemyFort)) aim = enemyFort;
    if (ai.chargeT > 0) { // 모으는 중: 계속 누르고 있다가 시간 되면 뗌
      ai.chargeT -= dt;
      if (aim) inp.a = Math.atan2(aim.y - p.y, aim.x - p.x) + ai.err * 0.5;
      inp.f = ai.chargeT > 0;
      if (ai.chargeT <= 0) ai.fireT = 0.6;
    } else if (aim) {
      inp.a = Math.atan2(aim.y - p.y, aim.x - p.x) + ai.err;
      if (ai.fireT <= 0 && p.rapid <= 0 && p.ammo >= 3 && target && best > 220 ** 2 && Math.random() < L.charge) {
        ai.chargeT = C.CHARGE_DELAY + C.CHARGE_TIME + 0.05; inp.f = true;
      } else if (ai.fireT <= 0 && (p.ammo > 1 || p.rapid > 0)) { inp.f = true; ai.fireT = p.rapid > 0 ? 0 : L.fire[0] + Math.random() * L.fire[1]; }
    } else if (target) inp.a = Math.atan2(target.y - p.y, target.x - p.x);

    // Q 스킬
    if (p.qCd <= 0 && L.charge > 0) {
      if (p.role === 'rapid' && target && best < 380 ** 2 && clearShot(p, target)) p.wantSkill = true;
      else if (p.role === 'shield') {
        const incoming = game.balls.filter((b) => b.team !== p.team && dist2(b, p) < 220 ** 2 && (p.x - b.x) * b.vx + (p.y - b.y) * b.vy > 0);
        if (incoming.length >= 2 || (incoming.length && p.hp <= 1)) { inp.a = Math.atan2(incoming[0].y - p.y, incoming[0].x - p.x); p.wantSkill = true; }
      } else if (p.role === 'cocoa') {
        const hurt = list.filter((q) => q.team === p.team && (q.frozen || q.hp <= 1) && dist2(p, q) < C.COCOA_RANGE ** 2);
        if (hurt.length) {
          const h = hurt[0];
          inp.a = Math.atan2(h.y - p.y, h.x - p.x); inp.ad = Math.sqrt(dist2(p, h)); p.wantSkill = true;
        }
      }
    }
    // 가까이 날아오는 눈덩이 피하기 대시
    if (p.dashCd <= 0 && Math.random() < L.dodge) {
      const danger = game.balls.some((b) => b.team !== p.team && dist2(b, p) < 90 ** 2 && (p.x - b.x) * b.vx + (p.y - b.y) * b.vy > 0);
      if (danger) p.wantDash = true;
    }
  }
}

const r1 = (v) => Math.round(v * 10) / 10;
function snapshot() {
  return {
    phase: game.phase, timer: r1(game.timer), round: game.round, score: game.score,
    forts: game.forts, botLevel: game.botLevel, roundWinner: game.roundWinner, matchWinner: game.matchWinner, msg: game.msg,
    players: [...players.values()].filter((p) => p.name).map((p) => ({
      id: p.id, name: p.name, team: p.team, ready: p.ready, in: p.inGame, bot: !!p.bot,
      x: r1(p.x), y: r1(p.y), a: Math.round(p.angle * 100) / 100,
      hp: p.hp, fz: p.frozen, th: r1(Math.max(p.thaw / C.THAW_TIME, p.frozenT / C.AUTO_THAW)),
      am: p.ammo, sh: p.shield > 0, rp: r1(p.rapid), bg: p.big, inv: p.inv > 0,
      dc: r1(Math.max(0, p.dashCd)), st: p.st, ch: r1(p.charge || 0), role: p.role, qc: r1(p.qCd),
    })),
    balls: game.balls.map((b) => ({ x: r1(b.x), y: r1(b.y), vx: b.vx, vy: b.vy, r: b.r, t: b.team, ch: b.ch || 0 })),
    gifts: game.gifts,
    tw: game.tw.map((w) => ({ id: w.id, x: w.x, y: w.y, w: w.w, h: w.h, t: r1(w.t), team: w.team })),
    ev: events,
  };
}

let last = performance.now(), tick = 0;
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  if (++tick % SEND_EVERY === 0) {
    io.emit('state', snapshot());
    events = [];
  }
}, 1000 / TICK_RATE);

function lanUrls() {
  const out = [];
  if (process.env.RENDER) return out; // 인터넷 서버에서는 와이파이 주소가 의미 없음
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) out.push(`http://${n.address}:${PORT}`);
    }
  }
  return out;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n🎄 눈싸움 요새전 서버 실행 중!\n');
  console.log(`  이 컴퓨터    : http://localhost:${PORT}`);
  for (const u of lanUrls()) console.log(`  친구들 접속 : ${u}`);
  console.log('\n  (끄려면 Ctrl + C)\n');
});
