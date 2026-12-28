// People: Rocketbox avatars, motion clips, desk IK and head turning.
import * as THREE from 'three';
import { FBXLoader } from 'jsm/loaders/FBXLoader.js';

const FACE = /brow|Eye|Caninus|Lip|lip|Mouth|Cheek|Jaw|Tongue|Masseter|Nose/;
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const quiet = new THREE.LoadingManager(); quiet.setURLModifier(u => /\.(tga|png|jpe?g|bmp|tif)$/i.test(u) ? PIXEL : u);
let index, tracks = {};

export async function loadClips() {
  const [j, b] = await Promise.all([fetch('office/anim/clips.json').then(r => r.json()), fetch('office/anim/clips.bin').then(r => r.arrayBuffer())]);
  index = j;
  for (const [name, c] of Object.entries(j)) {
    const n = c.bones.length, raw = new Int16Array(b, c.quat, c.frames * n * 4), pos = new Float32Array(b, c.pos, c.frames * 3);
    const times = Float32Array.from({ length: c.frames }, (_, i) => Math.min(i / c.fps, c.duration));
    const rot = [];
    c.bones.forEach((bone, k) => {
      if (FACE.test(bone)) return;
      const v = new Float32Array(c.frames * 4);
      for (let i = 0; i < c.frames; i++) for (let a = 0; a < 4; a++) v[i * 4 + a] = raw[(i * n + k) * 4 + a] / 32767;
      rot.push(new THREE.QuaternionKeyframeTrack(bone + '.quaternion', times, v));
    });
    tracks[name] = { rot, pos, times, duration: c.duration };
  }
}

function clip(name, hip) {
  const t = tracks[name], walk = /walk/.test(name), v = new Float32Array(t.pos.length);
  const k = hip / (name[0] === 'f' ? 91.5 : 90.2);
  for (let i = 0; i < v.length; i += 3) {
    v[i] = (t.pos[i] - t.pos[0]) * k; v[i + 1] = t.pos[i + 1] * (/_sit_/.test(name) ? 1 : k);
    v[i + 2] = walk ? 0 : (t.pos[i + 2] - t.pos[2]) * k;
  }
  return new THREE.AnimationClip(name, t.duration, [...t.rot, new THREE.VectorKeyframeTrack('Bip01.position', t.times, v)]);
}

const texLoader = new THREE.TextureLoader();
const tex = (url, srgb) => texLoader.loadAsync(url).then(t => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t; });

const CLIPS = { idle: 'idle_neutral_01', idle2: 'idle_neutral_03', walk: 'walk_neutral', sit: 'sit_table_idle_neutral_01', think: 'sit_table_gestic_thoughtful', look: 'sit_table_idle_look_around',
  breathe: 'sit_table_breathe_01', talk: 'gestic_talk_neutral_01', listen: 'gestic_listen_neutral_01', phone: 'cell_phone_talk_01', papers: 'documents_check', drink: 'drink_idle' };

const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const a = V(), b = V(), c = V(), d = V(), e = V(), q1 = Q(), q2 = Q(), q3 = Q();

function turnWorld(bone, q) { // rotate a bone by a world-space rotation
  bone.parent.getWorldQuaternion(q2); q3.copy(q2).invert();
  bone.quaternion.premultiply(q2).premultiply(q).premultiply(q3); bone.updateWorldMatrix(false, true);
}

export class Person {
  static async load(cast) {
    const base = `office/people/${cast}/`, p = new Person();
    const [fbx, bc, bn, hc, hn, oc] = await Promise.all([new FBXLoader(quiet).loadAsync(base + 'model.fbx'), tex(base + 'body_color.jpg', 1), tex(base + 'body_normal.jpg'),
      tex(base + 'head_color.jpg', 1), tex(base + 'head_normal.jpg'), /^(Business_Male_06|Male_Adult_14|Male_Adult_16)$/.test(cast) ? null : tex(base + 'opacity_color.webp', 1).catch(() => null)]), gc = cast === 'Business_Female_02' ? await tex(base + 'glasses_opacity_color.webp', 1) : null; // the only one with glasses
    const body = new THREE.MeshStandardMaterial({ map: bc, normalMap: bn, roughness: .82 });
    const head = new THREE.MeshStandardMaterial({ map: hc, normalMap: hn, roughness: .58 });
    const hair = new THREE.MeshStandardMaterial({ map: oc, roughness: .7, alphaTest: .35, side: THREE.DoubleSide, visible: !!oc });
    const specs = gc && new THREE.MeshStandardMaterial({ map: gc, roughness: .3, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const drop = [];
    p.bones = {};
    fbx.traverse(o => {
      if (o.isLight) drop.push(o);
      if (o.isBone) p.bones[o.name.replace('Bip01_', '')] ??= o;
      if (o.isMesh) {
        const pick = m => gc && /glass/i.test(m.name) ? specs : /opac|hair/i.test(m.name) ? hair : /head/i.test(m.name) ? head : body;
        o.material = Array.isArray(o.material) ? o.material.map(pick) : pick(o.material);
        o.castShadow = o.receiveShadow = true; o.frustumCulled = false;
      }
    });
    drop.forEach(o => o.removeFromParent());
    fbx.scale.setScalar(.01);
    p.root = new THREE.Group(); p.root.add(fbx);
    p.sex = /Female/.test(cast) ? 'f' : 'm';
    p.mixer = new THREE.AnimationMixer(fbx);
    const hip = p.bones.Bip01.position.y || 90;
    p.actions = Object.fromEntries(Object.entries(CLIPS).map(([k, n]) => [k, p.mixer.clipAction(clip(`${p.sex}_${n}`, hip))]));
    p.stride = p.sex === 'f' ? 1.295 : 1.40;
    p.seed = Math.random() * 100; p.play('idle', 0);
    return p;
  }
  yaw = 0; type = 0; typing = false; gaze = 0; look = null; hands = null; clock = 0;
  get pos() { return this.root.position; }
  play(name, fade = .35) {
    if (this.now === name) return;
    const next = this.actions[name], old = this.actions[this.now];
    next.reset(); next.time = Math.random() * (name === 'walk' ? 0 : next.getClip().duration);
    next.play(); if (old) next.crossFadeFrom(old, fade); this.now = name;
  }
  turn(to, dt, rate = 8) { const dd = Math.atan2(Math.sin(to - this.yaw), Math.cos(to - this.yaw)); this.yaw += dd * Math.min(1, dt * rate); return Math.abs(dd); }
  update(dt) {
    this.clock += dt; this.root.rotation.y = this.yaw;
    this.mixer.update(dt); this.root.updateWorldMatrix(true, true);
    this.type += ((this.typing ? 1 : 0) - this.type) * Math.min(1, dt * 4);
    if (this.type > .02) this.#type();
    this.#gaze(dt);
  }
  #type() {
    const t = this.clock + this.seed, s = Math.sin(this.yaw), k = Math.cos(this.yaw);
    const burst = Math.sin(t * .9) + Math.sin(t * .37) > -.7 ? 1 : .12, mouse = Math.sin(t * .21) > .82;
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1, useMouse = mouse && side === 'R';
      const lx = useMouse ? -.33 : sx * .085 + Math.sin(t * 1.7 + sx) * .02 * burst, lz = useMouse ? .47 + Math.sin(t * 2.3) * .02 : .37;
      const ly = .815 + (useMouse ? 0 : Math.max(0, Math.sin(t * 13 + sx * 1.4)) * .007 * burst);
      e.set(this.pos.x + lx * k + lz * s, ly, this.pos.z - lx * s + lz * k);
      this.#arm(side, e);
      if (!useMouse) for (let f = 1; f < 5; f++) {
        const bone = this.bones[`${side}_Finger${f}`]; if (!bone) continue;
        const w = Math.sin(t * (11 + f * 2.3) + f * 2 + sx) * .13 * burst * this.type;
        bone.quaternion.multiply(q1.setFromAxisAngle(d.set(0, 0, 1), w));
      }
    }
  }
  #arm(side, target) {
    const up = this.bones[`${side}_UpperArm`], fore = this.bones[`${side}_Forearm`], hand = this.bones[`${side}_Hand`];
    up.getWorldPosition(a); fore.getWorldPosition(b); hand.getWorldPosition(c);
    const keep = hand.getWorldQuaternion(Q()), goal = c.clone().lerp(target, this.type);
    const l1 = a.distanceTo(b), l2 = b.distanceTo(c), dir = goal.clone().sub(a), dist = THREE.MathUtils.clamp(dir.length(), Math.abs(l1 - l2) + .01, l1 + l2 - .005);
    dir.normalize();
    const pole = b.clone().sub(a).addScaledVector(dir, -b.clone().sub(a).dot(dir)); pole.y -= .15; pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const cos = THREE.MathUtils.clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
    const elbow = a.clone().addScaledVector(dir, l1 * cos).addScaledVector(pole, l1 * Math.sqrt(1 - cos * cos));
    turnWorld(up, q1.setFromUnitVectors(b.clone().sub(a).normalize(), elbow.sub(a).normalize()));
    fore.getWorldPosition(b); hand.getWorldPosition(c);
    turnWorld(fore, q1.setFromUnitVectors(c.sub(b).normalize(), goal.sub(b).normalize()));
    hand.parent.getWorldQuaternion(q2).invert(); hand.quaternion.copy(q2.multiply(keep)); hand.updateWorldMatrix(false, true);
  }
  #gaze(dt) { // look at something, within what a neck can do
    let want = 0;
    if (this.look) { const y = Math.atan2(this.look.x - this.pos.x, this.look.z - this.pos.z) - this.yaw, w = Math.atan2(Math.sin(y), Math.cos(y)); if (Math.abs(w) < 1.9) want = THREE.MathUtils.clamp(w, -1.1, 1.1); }
    this.gaze += (want - this.gaze) * Math.min(1, dt * 3.5);
    if (Math.abs(this.gaze) < .01) return;
    d.set(0, 1, 0);
    turnWorld(this.bones.Neck, q1.setFromAxisAngle(d, this.gaze * .4)); turnWorld(this.bones.Head, q1.setFromAxisAngle(d, this.gaze * .6));
  }
}
