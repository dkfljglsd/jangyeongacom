// GLB 캐릭터 모델 교체 슬롯
// assets/ 폴더에 아래 이름으로 넣으면 자동으로 사용합니다 (없으면 기본 캐릭터).
//   assets/red.glb    → 산타팀 캐릭터
//   assets/green.glb  → 엘프팀 캐릭터
//   assets/character.glb → 팀 구분 없이 공용 (red/green 이 없을 때)
// 애니메이션 이름에 idle / run(walk) / throw(attack, punch) / hit(hurt) 가 들어 있으면 자동 연결.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const MODEL_HEIGHT = 2.5; // 게임 속 키 (유닛)

async function tryLoad(url) {
  try {
    return await new GLTFLoader().loadAsync(url);
  } catch (e) {
    console.warn('모델 로드 실패:', url, e);
    return null;
  }
}

export async function loadCharacterModels() {
  let have = [];
  try { have = await (await fetch((window.SNOWBALL_SERVER || '') + '/api/models')).json(); } catch (e) {}
  if (!have.length) return null;
  const load = (n) => (have.includes(n) ? tryLoad(`${window.SNOWBALL_SERVER || ''}/assets/${n}.glb`) : null);
  const [red, green, common] = await Promise.all(['red', 'green', 'character'].map(load));
  if (!red && !green && !common) return null;
  return { red: red || common, green: green || common };
}

const pick = (clips, re) => clips.find((c) => re.test(c.name));

export function makeModelCharacter(gltf, team, tm) {
  const g = new THREE.Group();
  const model = SkeletonUtils.clone(gltf.scene);
  // 크기 맞추기
  const box = new THREE.Box3().setFromObject(model);
  const h = box.max.y - box.min.y || 1;
  model.scale.setScalar(MODEL_HEIGHT / h);
  model.position.y = -box.min.y * (MODEL_HEIGHT / h);
  model.rotation.y = Math.PI / 2; // 대부분의 모델은 +Z를 보고 있음 → 게임 정면(+X)으로
  const coatMats = [];
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true; o.receiveShadow = true;
      o.material = o.material.clone();
      if (o.material.emissive) coatMats.push(o.material);
    }
  });
  g.add(model);

  const mixer = new THREE.AnimationMixer(model);
  const clips = gltf.animations || [];
  const act = (re) => { const c = pick(clips, re); return c ? mixer.clipAction(c) : null; };
  const idle = act(/idle/i), run = act(/run|walk|jog/i), thr = act(/throw|attack|punch|shoot/i), hit = act(/hit|hurt|damage|recieve|receive/i);
  for (const a of [thr, hit]) if (a) { a.setLoop(THREE.LoopOnce); a.clampWhenFinished = false; }
  let cur = null;
  const play = (a) => { if (!a || a === cur) return; a.reset().fadeIn(0.15).play(); if (cur) cur.fadeOut(0.15); cur = a; };
  play(idle || run);

  // 손에 든 눈덩이(오른손 본 근처에 붙임)
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 10), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: tm.hex, emissiveIntensity: 0.25 }));
  ball.position.set(0.6, 1.4, 0.55); ball.castShadow = true; g.add(ball);

  let hitT = 0;
  return {
    g,
    anim(dt, { moving, p }) {
      mixer.update(dt);
      if (!(thr && thr.isRunning()) && !(hit && hit.isRunning())) play(p.fz ? idle : moving ? run || idle : idle || run);
      mixer.timeScale = p.fz ? 0 : 1;
      ball.visible = !p.fz && (p.am > 0 || p.rp > 0);
      ball.scale.setScalar(p.bg > 0 ? 2 : 1);
      hitT = Math.max(0, hitT - dt);
      for (const m of coatMats) {
        if (hitT > 0) m.emissive.setRGB(0.5, 0.5, 0.5);
        else if (p.fz) m.emissive.setRGB(0.05, 0.15, 0.4);
        else if (p.rp > 0) m.emissive.setRGB(0.4, 0.28, 0);
        else m.emissive.setRGB(0, 0, 0);
      }
    },
    onThrow() { if (thr) { thr.reset().play(); cur && cur !== thr && cur.fadeOut(0.05); cur = thr; } },
    onHit() { hitT = 0.15; if (hit && !(thr && thr.isRunning())) { hit.reset().play(); cur = hit; } },
  };
}
