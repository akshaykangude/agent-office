// The building: rooms, light, furniture, live screens, collision and walking routes.
import * as THREE from 'three';
import { GLTFLoader } from 'jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'jsm/loaders/HDRLoader.js';
import { RoundedBoxGeometry } from 'jsm/geometries/RoundedBoxGeometry.js';

export const ROOM = { x0: -12, x1: 9, z0: -8, z1: 8, h: 3 };
export const INK = { working: '#1c8a4e', waiting: '#c77700', failed: '#c0352b', review: '#2f6db5', done: '#1c8a4e', idle: '#7d8990' };
const FONT = 'Bahnschrift, "Segoe UI", sans-serif';
const solids = [];
const block = (x, z, w, d) => solids.push([x - w / 2, z - d / 2, x + w / 2, z + d / 2]);
export const free = (x, z, r = .24) => x > ROOM.x0 + r && x < ROOM.x1 - r && z > ROOM.z0 + r && z < ROOM.z1 - r &&
  !solids.some(s => x > s[0] - r && x < s[2] + r && z > s[1] - r && z < s[3] + r);

// ---- routes: A* on a 20 cm grid, then pulled straight ----
const CELL = .2, W = Math.round((ROOM.x1 - ROOM.x0) / CELL), H = Math.round((ROOM.z1 - ROOM.z0) / CELL);
let grid;
const cx = i => ROOM.x0 + (i + .5) * CELL, cz = j => ROOM.z0 + (j + .5) * CELL;
function nearest(x, z) {
  let best = -1, bd = 1e9;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (grid[j * W + i]) { const d = (cx(i) - x) ** 2 + (cz(j) - z) ** 2; if (d < bd) { bd = d; best = j * W + i; } }
  return best;
}
function clear(ax, az, bx, bz) {
  const n = Math.ceil(Math.hypot(bx - ax, bz - az) / .08);
  for (let i = 1; i < n; i++) if (!free(ax + (bx - ax) * i / n, az + (bz - az) * i / n, .25)) return false;
  return true;
}
export function route(from, to) {
  const s = nearest(from.x, from.z), g = nearest(to.x, to.z), cost = new Float64Array(W * H).fill(1e9), shut = new Uint8Array(W * H), prev = new Int32Array(W * H).fill(-1), open = [[0, s]];
  cost[s] = 0;
  while (open.length) {
    let k = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[k][0]) k = i;
    const [, n] = open.splice(k, 1)[0]; if (n === g) break; if (shut[n]) continue; shut[n] = 1;
    const i = n % W, j = (n / W) | 0;
    for (let dj = -1; dj < 2; dj++) for (let di = -1; di < 2; di++) {
      const u = i + di, v = j + dj, m = v * W + u;
      if ((!di && !dj) || u < 0 || v < 0 || u >= W || v >= H || !grid[m] || shut[m] || (di && dj && (!grid[j * W + u] || !grid[v * W + i]))) continue;
      const c = cost[n] + Math.hypot(di, dj);
      if (c < cost[m]) { cost[m] = c; prev[m] = n; open.push([c + Math.hypot(u - g % W, v - ((g / W) | 0)), m]); }
    }
  }
  const raw = []; for (let n = g; n !== -1; n = prev[n]) raw.unshift([cx(n % W), cz((n / W) | 0)]);
  const out = []; let at = raw[0];
  for (let i = 1; i < raw.length;) { let k = raw.length - 1; while (k > i && !clear(at[0], at[1], raw[k][0], raw[k][1])) k--; at = raw[k]; out.push({ x: at[0], z: at[1] }); i = k + 1; }
  out.push({ x: to.x, z: to.z });
  return out;
}

// ---- materials and small builders ----
const loader = new THREE.TextureLoader();
function surface(name, rx, ry, opt = {}) {
  const t = (k, srgb) => { const m = loader.load(`office/tex/${name}_${k}.jpg`); m.wrapS = m.wrapT = THREE.RepeatWrapping; m.repeat.set(rx, ry); m.anisotropy = 8; if (srgb) m.colorSpace = THREE.SRGBColorSpace; return m; };
  return new THREE.MeshStandardMaterial({ map: t('Diffuse', 1), normalMap: t('nor_gl'), roughnessMap: t('Rough'), ...opt });
}
const std = (color, roughness = .6, metalness = 0, more = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more });
const M = { frame: std('#2b3236', .45, .6), black: std('#15181a', .5), fabric: std('#2c3a42', .95), chrome: std('#b9c0c4', .25, .9), white: std('#eef0ef', .5), cup: std('#f4f2ec', .3), paper: std('#fbfbf8', .9),
  glass: new THREE.MeshPhysicalMaterial({ color: '#dcebee', roughness: .04, transparent: true, opacity: .13, depthWrite: false, side: THREE.DoubleSide }) };
let scene;
function box(w, h, d, mat, x, y, z, { r = 0, parent = scene, shadow = true, ry = 0 } = {}) {
  const m = new THREE.Mesh(r ? new RoundedBoxGeometry(w, h, d, 3, r) : new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m;
}
function rod(r1, r2, h, mat, x, y, z, parent = scene) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, 20), mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; }

function chair(x, z, yaw) { // faces +z at yaw 0
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = yaw; scene.add(g);
  box(.5, .08, .48, M.fabric, 0, .455, 0, { r: .035, parent: g });
  const back = box(.46, .58, .06, M.fabric, 0, .86, -.27, { r: .028, parent: g }); back.rotation.x = -.12;
  box(.06, .34, .03, M.black, 0, .6, -.275, { parent: g });
  for (const s of [-1, 1]) { box(.05, .03, .24, M.black, s * .29, .665, -.03, { r: .012, parent: g }); box(.03, .2, .04, M.black, s * .29, .56, -.05, { parent: g }); }
  rod(.03, .03, .3, M.chrome, 0, .27, 0, g);
  for (let i = 0; i < 5; i++) { const t = i * Math.PI * .4, leg = box(.035, .03, .3, M.black, Math.sin(t) * .15, .1, Math.cos(t) * .15, { parent: g }); leg.rotation.y = t; const w = rod(.03, .03, .03, M.black, Math.sin(t) * .29, .035, Math.cos(t) * .29, g); w.rotation.z = Math.PI / 2; }
  return g;
}

export class Screen { // a canvas shown on a lit panel
  constructor(w, h, px) {
    this.c = document.createElement('canvas'); this.c.width = px; this.c.height = Math.round(px * h / w); this.g = this.c.getContext('2d');
    this.t = new THREE.CanvasTexture(this.c); this.t.colorSpace = THREE.SRGBColorSpace; this.t.anisotropy = 8;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: this.t, toneMapped: false }));
    this.key = null;
  }
  draw(key, fn) { if (key === this.key) return; this.key = key; this.g.setTransform(1, 0, 0, 1, 0, 0); fn(this.g, this.c.width, this.c.height); this.t.needsUpdate = true; }
}
export function text(g, s, x, y, size, color, max, weight = 400) {
  g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = color; s = String(s);
  if (max && g.measureText(s).width > max) { while (s.length > 1 && g.measureText(s + '…').width > max) s = s.slice(0, -1); s += '…'; }
  g.fillText(s, x, y);
}
function monitor(parent, x, y, z) { // screen faces -z (towards the sitter at z<0)
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = Math.PI; parent.add(g);
  box(.64, .385, .022, M.black, 0, .33, 0, { r: .008, parent: g }); box(.05, .22, .03, M.frame, 0, .14, -.04, { parent: g }); box(.24, .012, .17, M.frame, 0, .006, -.02, { r: .005, parent: g });
  const s = new Screen(.615, .355, 768); s.mesh.position.set(0, .332, .0125); g.add(s.mesh); return s;
}

function glassWall(ax, az, bx, bz) {
  const len = Math.hypot(bx - ax, bz - az), g = new THREE.Group(); g.position.set((ax + bx) / 2, 0, (az + bz) / 2); g.rotation.y = -Math.atan2(bz - az, bx - ax); scene.add(g);
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(len, 2.9), M.glass); pane.position.y = 1.5; g.add(pane);
  for (const y of [.03, 2.2, 2.97]) box(len, .06, .06, M.frame, 0, y, 0, { parent: g });
  const n = Math.max(1, Math.round(len / 1.3)); for (let i = 0; i <= n; i++) box(.045, 3, .06, M.frame, -len / 2 + len * i / n, 1.5, 0, { parent: g });
  const film = new THREE.Mesh(new THREE.PlaneGeometry(len, .28), new THREE.MeshStandardMaterial({ color: '#eef4f4', transparent: true, opacity: .42, side: THREE.DoubleSide, depthWrite: false })); film.position.y = 1.2; g.add(film);
  block((ax + bx) / 2, (az + bz) / 2, Math.abs(bx - ax) + .1, Math.abs(bz - az) + .1);
}

export async function build(sc, renderer, step) {
  scene = sc;
  const { x0, x1, z0, z1, h } = ROOM, w = x1 - x0, d = z1 - z0, mx = (x0 + x1) / 2;
  // light and sky
  const hdr = await new HDRLoader().loadAsync('office/tex/env.hdr'); hdr.mapping = THREE.EquirectangularReflectionMapping;
  const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromEquirectangular(hdr).texture; scene.environmentIntensity = .62; hdr.dispose(); pm.dispose();
  scene.background = new THREE.Color('#cfdfe8');
  const sky = await loader.loadAsync('office/tex/skyline.jpg'); sky.colorSpace = THREE.SRGBColorSpace; sky.wrapS = THREE.RepeatWrapping; sky.repeat.x = -1; sky.offset.x = .12;
  const dome = new THREE.Mesh(new THREE.CylinderGeometry(70, 70, 78, 64, 1, true), new THREE.MeshBasicMaterial({ map: sky, side: THREE.BackSide, toneMapped: false })); dome.position.set(mx, 27, 0); scene.add(dome);
  const sun = new THREE.DirectionalLight('#fff0d8', 2.6); sun.position.set(-9, 13, -19); sun.target.position.set(-1, 0, 0); sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096); Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 14, bottom: -14, near: 1, far: 50 }); sun.shadow.bias = -.0004; sun.shadow.normalBias = .025; scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight('#f4f8fa', '#a39a8e', 1.05));
  const roof = new THREE.Group(); scene.add(roof);
  const lit = new THREE.MeshBasicMaterial({ color: '#fffdf6' });
  for (const [x, z] of [[-9, -5], [-3.5, -5], [.2, -3.4], [4, -5], [-9, 5], [-3.5, 1.5], [.2, 2.8], [4, 0], [7, 5], [7, -5.5]]) box(1.5, .03, .3, lit, x, h - .012, z, { parent: roof, shadow: false });
  for (const [x, z, p] of [[-9, -5, 7], [.2, -3.4, 9], [.2, 2.8, 9], [7, -5, 6], [6.8, 5, 6], [-9, 5, 7]]) { const l = new THREE.PointLight('#fff4e2', p, 9, 1.7); l.position.set(x, 2.75, z); scene.add(l); }

  // shell
  const plane = (pw, pd, mat, x, y, z, rx = -Math.PI / 2) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(pw, pd), mat); m.rotation.x = rx; m.position.set(x, y, z); m.receiveShadow = true; scene.add(m); return m; };
  plane(w, d, surface('laminate_floor_02', 7, 5.4), mx, 0, 0);
  plane(5.8, 5.8, surface('herringbone_parquet', 3, 3), -9.1, .004, -5.1);
  plane(7.2, 10.6, surface('dirty_carpet', 4, 6, { color: '#8fa3ad' }), .2, .006, -.3);
  plane(5.8, 5.8, surface('dirty_carpet', 3, 3, { color: '#a89c8c' }), -9.1, .005, 5.1);
  const ceil = plane(w, d, std('#f4f4f0', .95, 0, { emissive: '#f4f4f0', emissiveIntensity: .34 }), mx, h, 0, Math.PI / 2); roof.attach(ceil); ceil.castShadow = true;
  const wall = surface('painted_plaster_wall', 5, 1, { color: new THREE.Color(1.75, 1.72, 1.64) }), dark = surface('black_walnut_veneer_01', 4, 1.4);
  box(w, h, .2, wall, mx, h / 2, z1 + .1); box(.2, h, d, wall, x1 + .1, h / 2, 0); box(.2, h, 10.2, wall, x0 - .1, h / 2, 2.9);
  const glazed = (len, x, z, ry) => { // window wall
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g);
    box(len, .45, .2, wall, 0, .225, 0, { parent: g }); box(len, .25, .2, wall, 0, h - .125, 0, { parent: g }); box(len, .04, .34, M.white, 0, .47, .06, { parent: g });
    const n = Math.round(len / 1.75); for (let i = 0; i <= n; i++) box(.07, 2.3, .1, M.frame, -len / 2 + len * i / n, 1.6, 0, { parent: g });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(len, 2.3), M.glass); p.position.y = 1.6; g.add(p);
  };
  glazed(w, mx, z0 - .1, 0); glazed(5.8, x0 - .1, -5.1, Math.PI / 2);
  for (const [len, x, z, ry] of [[w, mx, z1 - .01, 0], [d, x1 - .01, 0, Math.PI / 2]]) box(len, .09, .02, M.frame, x, .045, z, { ry });
  // cabin and meeting room
  glassWall(-6.2, -8, -6.2, -4.2); glassWall(-6.2, -3, -6.2, -2.2); glassWall(-12, -2.2, -6.2, -2.2);
  box(.06, .06, 1.2, M.frame, -6.2, 2.23, -3.6);
  glassWall(-12, 2.2, -7.7, 2.2); glassWall(-6.2, 3.7, -6.2, 8);
  await step('walls');

  // furniture
  const gl = new GLTFLoader(), bank = {};
  const names = 'metal_office_desk sofa_02 modern_coffee_table_01 mid_century_lounge_chair pachira_aquatica_01 potted_plant_02 potted_plant_04 calathea_orbifolia_01 desk_lamp_arm_01 book_encyclopedia_set_01 wooden_display_shelves_01 drawer_cabinet hanging_picture_frame_01 fancy_picture_frame_01 wall_clock CoffeeCart_01 vintage_electric_kettle korean_fire_extinguisher_01 security_camera_01 steel_frame_shelves_01 circuit_board retro_multimeter modern_ceiling_lamp_01 classic_laptop binder_notebook'.split(' ');
  await Promise.all(names.map(async n => {
    try { const o = (await gl.loadAsync(`office/furniture/${n}/${n}.gltf`)).scene; o.traverse(m => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; if (m.material.transparent) { m.material.transparent = false; m.material.alphaTest = .4; } } }); bank[n] = o; } catch (e) { console.warn('furniture', n, e); }
    await step('furniture');
  }));
  const bb = new THREE.Box3(), v = new THREE.Vector3();
  function put(n, x, y, z, { ry = 0, s = 1, pick, solid = false, parent = scene, hang = false } = {}) { // centred, standing on y
    if (!bank[n]) return null;
    const src = bank[n].clone(true); if (pick) src.children.filter(c => !pick.test(c.name)).forEach(c => src.remove(c));
    src.updateMatrixWorld(true); bb.setFromObject(src); bb.getCenter(v); src.position.sub(new THREE.Vector3(v.x, hang ? v.y : bb.min.y, hang ? bb.min.z : v.z));
    const size = bb.getSize(new THREE.Vector3()).multiplyScalar(s), g = new THREE.Group(); g.add(src); g.scale.setScalar(s); g.position.set(x, y, z); g.rotation.y = ry; parent.add(g);
    if (solid) { const c = Math.abs(Math.cos(ry)), k = Math.abs(Math.sin(ry)); block(x, z, size.x * c + size.z * k, size.x * k + size.z * c); }
    return g;
  }

  function desk(x, z, yaw, wood) { // x,z is the seat; the desk is in front of it
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = yaw; scene.add(g);
    put('metal_office_desk', 0, 0, .7, { ry: Math.PI, parent: g });
    if (wood) box(2.1, .035, 1.02, dark, 0, .8, .7, { parent: g, r: .01 });
    const y = wood ? .818 : .79;
    const s = monitor(g, 0, y, .92);
    box(.44, .016, .14, M.black, 0, y + .01, .4, { r: .006, parent: g }); for (let r = 0; r < 4; r++) box(.41, .006, .024, M.frame, 0, y + .021, .355 + r * .03, { parent: g, shadow: false });
    box(.06, .024, .1, M.black, -.33, y + .012, .46, { r: .01, parent: g });
    block(x, z, .4, .4);
    const seat = chair(x, z, yaw), fx = Math.sin(yaw), fz = Math.cos(yaw);
    block(x + fx * .7, z + fz * .7, Math.abs(fx) * .98 + Math.abs(fz) * 2, Math.abs(fx) * 2 + Math.abs(fz) * .98);
    return { x, z, yaw, g, y, screen: s, chair: seat, out: { x: x - fx * .75, z: z - fz * .75 } };
  }
  const desks = [], extra = ['potted_plant_04', 'binder_notebook', 'desk_lamp_arm_01', 'book_encyclopedia_set_01'];
  for (const zc of [-3.4, 2.8]) {
    for (const side of [-1, 1]) for (const sx of [-1, 1]) {
      const k = desks.length, dk = desk(.2 + sx * 1.02, zc + side * 1.19, side < 0 ? 0 : Math.PI); desks.push(dk);
      put(extra[k % 4], .74, dk.y, .75, { parent: dk.g, ry: k, s: extra[k % 4] === 'book_encyclopedia_set_01' ? .8 : 1 });
      rod(.04, .032, .095, M.cup, -.62, dk.y + .048, .62, dk.g); box(.21, .006, .297, M.paper, .5, dk.y + .004, .42, { parent: dk.g, ry: .2 + k, shadow: false });
    }
    box(4.1, .42, .03, M.fabric, .2, 1.0, zc, { r: .012 });
  }
  const hr = desk(-10.3, 0, Math.PI / 2); // HR, between the cabin and the meeting room
  put('potted_plant_04', .74, hr.y, .8, { parent: hr.g }); put('binder_notebook', -.7, hr.y, .5, { parent: hr.g, ry: .2 }); rod(.04, .032, .095, M.cup, .45, hr.y + .048, .5, hr.g);
  const boss = desk(-10.3, -5, Math.PI / 2, true);
  put('desk_lamp_arm_01', .8, boss.y, .8, { parent: boss.g, ry: 2.4 }); put('binder_notebook', -.7, boss.y, .5, { parent: boss.g, ry: .3 }); rod(.04, .032, .095, M.cup, .42, boss.y + .048, .5, boss.g);
  put('wooden_display_shelves_01', -11, 0, -2.45, { ry: Math.PI / 2, solid: true }); put('book_encyclopedia_set_01', -11, 1.57, -2.45);
  for (const z of [-6.3, -7.1]) put('mid_century_lounge_chair', -7.1, 0, z + .2, { ry: -Math.PI / 2, solid: z === -6.3, s: .9 });
  block(-7.1, -6.9, 1, .9);
  put('pachira_aquatica_01', -11.4, 0, -7.4, { pick: /_a$/, solid: true });

  // meeting room
  const table = surface('oak_veneer_01', 2, 1); box(2.9, .05, 1.2, table, -9.2, .74, 5.2, { r: .02 }); for (const s of [-1, 1]) box(.08, .72, .8, M.frame, -9.2 + s * 1.05, .36, 5.2);
  block(-9.2, 5.2, 2.9, 1.2);
  const seats = []; for (const s of [-1, 1]) for (const x of [-10.1, -9.2, -8.3]) { chair(x, 5.2 + s * .92, s < 0 ? 0 : Math.PI); block(x, 5.2 + s * .92, .5, .5); seats.push({ x, z: 5.2 + s * .92 }); }
  put('classic_laptop', -9.7, .765, 5.0, { s: .55, ry: Math.PI }); put('modern_ceiling_lamp_01', -9.2, 2.05, 5.2);
  put('hanging_picture_frame_01', -11.99, 1.7, 4.2, { ry: Math.PI / 2, hang: true, s: 1.3 }); put('hanging_picture_frame_01', -11.99, 1.7, 5.6, { ry: Math.PI / 2, hang: true, s: 1.3 });
  put('calathea_orbifolia_01', -11.4, 0, 7.4, { pick: /_a$/, solid: true, s: 1.6 });

  // lounge in front of the team board
  put('sofa_02', 5.9, 0, -.3, { ry: Math.PI / 2, solid: true }); put('modern_coffee_table_01', 7.2, 0, -.3, { solid: true });
  put('potted_plant_02', 8.4, 0, 2.1, { solid: true }); put('potted_plant_04', 7.2, .39, -.1);
  const board = new Screen(3.3, 1.86, 1600); board.mesh.position.set(8.925, 1.65, -.3); board.mesh.rotation.y = -Math.PI / 2; scene.add(board.mesh); box(.05, 1.94, 3.38, M.black, 8.96, 1.65, -.3);

  // pantry
  box(.65, .88, 3, M.white, 8.65, .44, -6, { r: .01 }); box(.7, .04, 3.05, surface('marble_01', 1, 2), 8.63, .9, -6); block(8.65, -6, .7, 3.05);
  box(.36, .7, 2.6, dark, 8.8, 2.05, -6); for (let i = -2; i < 3; i++) box(.012, .8, .008, M.frame, 8.322, .44, -6 + i * .58);
  put('vintage_electric_kettle', 8.6, .92, -5.2, { ry: 1 }); for (let i = 0; i < 5; i++) rod(.04, .032, .095, M.cup, 8.55 + (i % 2) * .12, .968, -6 - i * .11);
  box(.34, .4, .3, M.black, 8.65, 1.12, -6.9, { r: .03 }); box(.2, .05, .02, M.chrome, 8.47, 1.2, -6.9, { ry: Math.PI / 2 });
  put('CoffeeCart_01', 5.6, 0, -7.4, { solid: true, s: .9 });
  rod(.42, .42, .04, table, 6.4, 1.05, -5.3); rod(.04, .04, 1.05, M.frame, 6.4, .52, -5.3); rod(.28, .28, .02, M.frame, 6.4, .01, -5.3); block(6.4, -5.3, .6, .6);

  // lab
  box(2.8, .05, .8, table, 7.2, .9, 7.5); for (const s of [-1, 1]) box(.06, .9, .7, M.frame, 7.2 + s * 1.3, .45, 7.5); block(7.2, 7.5, 2.8, .8);
  put('circuit_board', 6.7, .925, 7.4, { ry: .3 }); put('retro_multimeter', 7.3, .925, 7.45, { ry: Math.PI }); put('circuit_board', 7.9, .925, 7.5, { ry: 1.2, s: .7 });
  put('steel_frame_shelves_01', 8.65, 0, 4.7, { ry: Math.PI / 2, s: .1, solid: true });
  put('drawer_cabinet', 3.6, 0, 7.7, { ry: Math.PI, solid: true }); put('drawer_cabinet', 2.3, 0, 7.7, { ry: Math.PI, solid: true });
  // corridor dressing
  put('pachira_aquatica_01', -5.6, 0, 7.4, { pick: /_b$/, solid: true }); put('pachira_aquatica_01', 4.6, 0, 5.4, { pick: /_c$/, solid: true }); put('calathea_orbifolia_01', -5.7, 0, -7.5, { pick: /_b$/, solid: true, s: 1.5 });
  put('fancy_picture_frame_01', -2.4, 1.65, 7.99, { ry: Math.PI, hang: true, s: 1.8 }); put('wall_clock', .2, 2.2, 7.99, { ry: Math.PI, hang: true, s: 1.3 });
  put('korean_fire_extinguisher_01', -4.3, 0, 7.75, { ry: Math.PI, solid: true }); put('security_camera_01', 8.7, 2.6, 7.7, { ry: Math.PI * 1.25 });

  grid = new Uint8Array(W * H); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) grid[j * W + i] = free(cx(i), cz(j), .27) ? 1 : 0;
  return { desks, hr, boss, board, roof, sun,
    cabin: [[-8.5, -5], [-8.5, -4.1], [-8.5, -5.9], [-7.6, -4.6], [-7.5, -3.4], [-8.4, -3.2], [-7.9, -5.4], [-9.4, -3.3], [-8.8, -7]].map(([x, z]) => ({ x, z, face: -Math.PI / 2 })),
    wait: [[-5.2, -3.6], [-5.2, -2.6], [-5.2, -4.6], [-4.4, -3.1], [-4.4, -4.1]].map(([x, z]) => ({ x, z, face: -Math.PI / 2 })),
    rest: [{ x: 5.75, z: -5.3, face: Math.PI / 2, act: 'talk' }, { x: 7.05, z: -5.3, face: -Math.PI / 2, act: 'listen' }, { x: 7.9, z: -4.4, face: -2.2, act: 'drink' }, { x: 3.6, z: -7.3, face: Math.PI, act: 'idle' },
      { x: -3.4, z: -7.3, face: Math.PI, act: 'idle2' }, { x: 7.2, z: 6.6, face: 0, act: 'papers' }, { x: 7.4, z: 1.6, face: 2.4, act: 'idle2' }, { x: -2.4, z: 7.1, face: 0, act: 'idle' }] };
}
