// Live office: agents act out their real state, the boss walks around with the keyboard.
import * as THREE from 'three';
import { EffectComposer } from 'jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'jsm/postprocessing/OutputPass.js';
import { build, free, route, text, ROOM, INK } from './world.js';
import { Person, loadClips } from './people.js';

const $ = s => document.querySelector(s), el = (t, c, s) => { const e = document.createElement(t); if (c) e.className = c; if (s != null) e.textContent = s; return e; };
const ORDER = ['manager', 'engineering', 'software', 'research-business', 'reviewer', 'pcb-design', 'token-auditor', 'main-chat'];
const CAST = { manager: 'Business_Female_01', engineering: 'Male_Adult_08', software: 'Male_Adult_16', 'research-business': 'Business_Female_03', reviewer: 'Business_Male_06', 'pcb-design': 'Female_Adult_14', 'token-auditor': 'Male_Adult_14', 'main-chat': 'Female_Adult_09' };
const TITLE = { 'research-business': 'Research & business', 'pcb-design': 'PCB design', 'token-auditor': 'Token auditor', 'main-chat': 'Main chat', hr: 'HR' };
const title = n => TITLE[n] || n[0].toUpperCase() + n.slice(1).replace(/-/g, ' ');
const ago = (t, now) => { if (!t) return 'never'; const s = Math.max(0, now - t); return s < 10 ? 'now' : s < 60 ? `${s | 0} s ago` : s < 3600 ? `${s / 60 | 0} min ago` : s < 86400 ? `${s / 3600 | 0} h ago` : `${s / 86400 | 0} d ago`; };
const num = n => n == null ? 'unknown' : Number(n).toLocaleString('en-IN');
const at = t => new Date(t * 1000).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
async function post(path, body) { // talks to the dashboard on this PC
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(200000) }), d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `The dashboard answered with error ${r.status}.`); return d;
}
let hush; function say(s) { const b = $('#say'); b.textContent = s; b.hidden = false; clearTimeout(hush); hush = setTimeout(() => b.hidden = true, 9000); }

// ---- renderer ----
const canvas = $('#view'), renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .95;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(58, 1, .08, 200);
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
const ao = new GTAOPass(scene, camera, 1, 1); ao.updateGtaoMaterial({ radius: .35, distanceExponent: 1.4, thickness: 1, scale: 1.1 }); ao.blendIntensity = .9;
composer.addPass(new RenderPass(scene, camera)); composer.addPass(ao); composer.addPass(new OutputPass());
let ratio = Math.min(devicePixelRatio, 1.5);
function resize() { const w = innerWidth, h = innerHeight; renderer.setPixelRatio(ratio); composer.setPixelRatio(ratio); renderer.setSize(w, h, false); composer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

// ---- load ----
const bar = $('#load progress'); let done = 0; const step = () => { bar.value = ++done / 38; return new Promise(r => setTimeout(r)); };
let world, me, hr = null, shift = false, watch = null; const crew = [], all = () => hr ? [...crew, hr] : crew;
let data = null, open = null;

class Agent {
  constructor(name, person, desk, i) {
    Object.assign(this, { name, p: person, desk, i, path: null, mode: 'sit', info: null, rest: null, hold: 0, order: null, slot: 0 });
    person.root.position.set(desk.x, 0, desk.z); person.yaw = desk.yaw; person.play('sit', 0); scene.add(person.root);
    this.tag = el('button', 'tag'); this.tag.append(el('b', '', title(name)), el('span')); this.tag.onclick = () => show(name); $('#tags').append(this.tag);
  }
  get state() { return this.info?.state || 'idle'; }
  tell(order) { // the boss's order: 'desk', 'cabin', or null to follow the real status
    if (order === 'cabin' && this.order !== 'cabin') { this.slot = 0; if (this !== hr) do this.slot++; while (crew.some(a => a !== this && a.order === 'cabin' && a.slot === this.slot)); }
    this.order = order; if (this.path) { this.path = null; this.key = null; this.mode = 'stand'; } calls();
  }
  want() { // the boss's order first, then where the real status puts this person
    if (this.order === 'cabin') return { key: 'cabin', ...world.cabin[this.slot % world.cabin.length], act: 'idle' };
    if (this.order === 'desk' || this === hr) return { key: 'desk', seat: true };
    const s = this.state;
    if (s === 'waiting') { const q = crew.filter(a => a.state === 'waiting').indexOf(this); return { key: 'wait' + q, ...world.wait[q % world.wait.length], act: 'idle' }; }
    if (s === 'idle' || s === 'done') return { key: 'rest' + this.i, ...world.rest[this.i % world.rest.length] };
    return { key: 'desk', seat: true };
  }
  update(dt) {
    const p = this.p, w = this.want(), near = me && me.p.pos.distanceTo(p.pos) < 2.6;
    if (this.key !== w.key && !this.path) { // set off
      if (this.mode === 'sit') { p.typing = false; p.root.position.set(this.desk.out.x, 0, this.desk.out.z); }
      this.key = w.key; this.goal = w; this.mode = 'walk'; this.path = route(p.pos, w.seat ? this.desk.out : w); p.play('walk');
    }
    if (this.path) {
      const t = this.path[0], dx = t.x - p.pos.x, dz = t.z - p.pos.z, l = Math.hypot(dx, dz), speed = 1.25;
      p.look = null;
      if (l < .08) { this.path.shift(); if (!this.path.length) { this.path = null; this.arrive(); } }
      else {
        const off = p.turn(Math.atan2(dx, dz), dt), go = Math.min(l, speed * dt * (off > .9 ? .25 : 1));
        const blocked = near && me && me.p.pos.distanceTo(p.pos) < .6 && (me.p.pos.x - p.pos.x) * dx + (me.p.pos.z - p.pos.z) * dz > 0;
        if (!blocked) { p.pos.x += dx / l * go; p.pos.z += dz / l * go; }
        p.actions.walk.timeScale = blocked ? 0 : speed / p.stride;
      }
    } else if (this.mode === 'sit') {
      p.turn(this.desk.yaw, dt, 5);
      const act = this.info?.activity, now = Date.now() / 1000, fresh = act?.at && now - act.at < 45;
      p.typing = this.state === 'working' && (fresh || !act?.known);
      if ((this.hold -= dt) < 0) { this.hold = 9 + Math.random() * 9; p.play(p.typing ? 'sit' : this.state === 'working' ? 'think' : Math.random() < .5 ? 'breathe' : 'look', .8); }
      if (p.typing && p.now !== 'sit') p.play('sit', .6);
      p.look = near ? me.p.pos : null;
    } else {
      const face = near ? Math.atan2(me.p.pos.x - p.pos.x, me.p.pos.z - p.pos.z) : this.goal.face;
      p.turn(face, dt, 4); p.look = near || this.state === 'waiting' ? me.p.pos : null;
      p.play(near ? (this.state === 'waiting' || this === hr ? 'talk' : 'listen') : this.goal.act || 'idle', .5);
    }
    p.update(dt);
  }
  arrive() {
    if (this.goal.seat) { this.mode = 'sit'; this.p.root.position.set(this.desk.x, 0, this.desk.z); this.p.yaw = this.desk.yaw; this.p.play('sit', .3); this.hold = 6; } else this.mode = 'stand';
    if (this.goal.key === 'cabin') {
      if (all().some(a => a !== this && a.name === open && a.order === 'cabin' && !a.path)) say(this === hr ? 'HR is in your cabin. Press R for the report.' : `${title(this.name)} is in your cabin. Click the name to talk.`);
      else if (this === hr) report(); else show(this.name);
    }
  }
}

// ---- the boss ----
const keys = new Set(); let view = 'follow', yaw = -Math.PI / 2, pitch = .16, zoom = 2.9;
const boss = { p: null, sit: true, path: null, after: null, speed: 0,
  stand() { if (!this.sit) return; this.sit = false; const o = world.boss.out; this.p.pos.set(o.x, 0, o.z); this.p.play('idle'); },
  sitDown() { const b = world.boss; this.sit = true; this.path = null; this.p.pos.set(b.x, 0, b.z); this.p.yaw = b.yaw; yaw = b.yaw + Math.PI; pitch = .16; this.p.play('sit'); },
  goTo(t, after) { this.stand(); this.path = route(this.p.pos, t); this.after = after; if (view === 'map') view = 'follow'; },
  update(dt) {
    const p = this.p, f = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0), r = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
    let dx = 0, dz = 0;
    if (f || r) { // walk relative to where the camera looks
      this.stand(); this.path = null; if (view === 'map') { dx = r; dz = -f; } else { const s = Math.sin(yaw), c = Math.cos(yaw); dx = -s * f + c * r; dz = -c * f - s * r; }
    } else if (this.path) {
      const t = this.path[0]; dx = t.x - p.pos.x; dz = t.z - p.pos.z;
      if (Math.hypot(dx, dz) < .12) { this.path.shift(); dx = dz = 0; if (!this.path.length) { this.path = null; const a = this.after; this.after = null; a?.(); } }
    }
    const l = Math.hypot(dx, dz), top = keys.has('shift') || this.path ? 2.5 : 1.45;
    this.speed += ((l ? top : 0) - this.speed) * Math.min(1, dt * 9);
    if (l && !this.sit) {
      p.turn(Math.atan2(dx, dz), dt, 10); const m = this.speed * dt, nx = p.pos.x + dx / l * m, nz = p.pos.z + dz / l * m, bump = (x, z) => !free(x, z, .22) && !this.path;
      const crowd = (x, z) => !this.path && all().some(a => { const q = a.p.pos, n = Math.hypot(q.x - x, q.z - z); return n < .45 && n < Math.hypot(q.x - p.pos.x, q.z - p.pos.z); });
      if (!bump(nx, p.pos.z) && !crowd(nx, p.pos.z)) p.pos.x = nx; if (!bump(p.pos.x, nz) && !crowd(p.pos.x, nz)) p.pos.z = nz;
      if (this.path && view !== 'map' && !drag) { const want = p.yaw + Math.PI, dd = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw)); yaw += dd * Math.min(1, dt * 2); }
    }
    if (!this.sit) { p.play(this.speed > .25 ? 'walk' : 'idle', .22); p.actions.walk.timeScale = Math.max(.4, this.speed / p.stride); }
    p.update(dt);
  } };

const eye = new THREE.Vector3(), aim = new THREE.Vector3(), head = new THREE.Vector3(); let snap = true, fixed = null;
function moveCamera(dt) {
  const p = boss.p; if (fixed) { p.root.visible = true; camera.position.set(...fixed.slice(0, 3)); camera.lookAt(...fixed.slice(3)); snap = true; return; }
  if (watch) { // over the shoulder, on their screen
    const d = watch.desk, fx = Math.sin(d.yaw), fz = Math.cos(d.yaw); p.root.visible = world.roof.visible = true; if (moveCamera.off) { moveCamera.off = ''; camera.clearViewOffset(); }
    eye.set(d.x - fx * .5 + fz * .5, 1.62, d.z - fz * .5 - fx * .5); aim.set(d.x + fx * .92 + fz * .08, 1.08, d.z + fz * .92 - fx * .08);
    camera.position.lerp(eye, Math.min(1, dt * 4)); moveCamera.aim ??= aim.clone(); moveCamera.aim.lerp(aim, Math.min(1, dt * 4)); camera.lookAt(moveCamera.aim); return;
  }
  p.bones.Head.getWorldPosition(head); const first = view === 'eyes';
  p.root.visible = !first; world.roof.visible = view !== 'map';
  const slim = innerWidth < 700, away = Math.max(1, 1.6 / camera.aspect), off = view === 'map' ? (slim ? [0, innerHeight * .2] : [150, 0]) : open === 'hr' && innerWidth > 1100 ? [innerWidth / 2 - (16 + Math.min(900, innerWidth - (innerWidth > 1500 ? 332 : 580)) + innerWidth - 300) / 2, 0] : null, tag = off ? off.join() + innerWidth + 'x' + innerHeight : '';
  if (moveCamera.off !== tag) { moveCamera.off = tag; if (off) camera.setViewOffset(innerWidth, innerHeight, ...off, innerWidth, innerHeight); else camera.clearViewOffset(); }
  if (view === 'map') { eye.set(-1.5, 18.5 * away, 10.5 * away); aim.set(-1.5, 0, .6); }
  else if (first) { const c = Math.cos(pitch); eye.copy(head); eye.y += .08; aim.set(eye.x - Math.sin(yaw) * c, eye.y - Math.sin(pitch), eye.z - Math.cos(yaw) * c); }
  else {
    const y = boss.sit ? 1.25 : 1.5; aim.set(p.pos.x, y, p.pos.z); const c = Math.cos(pitch); let d = zoom;
    const at = k => eye.set(aim.x + Math.sin(yaw) * c * k + Math.cos(yaw) * .35, y + Math.sin(pitch) * k + .1, aim.z + Math.cos(yaw) * c * k - Math.sin(yaw) * .35);
    for (; d > .6; d -= .1) { at(d); if (eye.x > ROOM.x0 + .15 && eye.x < ROOM.x1 - .15 && eye.z > ROOM.z0 + .15 && eye.z < ROOM.z1 - .15 && eye.y < ROOM.h - .1 && eye.y > .25) break; }
    aim.x += Math.cos(yaw) * .35; aim.z -= Math.sin(yaw) * .35;
  }
  const k = snap || first ? 1 : Math.min(1, dt * 9); camera.position.lerp(eye, k); moveCamera.aim ??= aim.clone(); moveCamera.aim.lerp(aim, k); camera.lookAt(moveCamera.aim); snap = false;
}

// ---- input ----
let drag = null;
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, far: 0 }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); canvas.focus(); });
canvas.addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.far += Math.abs(dx) + Math.abs(dy); yaw -= dx * .005; pitch = THREE.MathUtils.clamp(pitch + dy * .004, -.6, 1.1); });
const drop = () => { drag = null; canvas.classList.remove('drag'); }; canvas.addEventListener('pointerup', drop); canvas.addEventListener('pointercancel', drop);
canvas.addEventListener('wheel', e => { e.preventDefault(); zoom = THREE.MathUtils.clamp(zoom + e.deltaY * .003, 1.2, 6); }, { passive: false });
function press(k) {
  if (watch && /^([wasdhcm1-9]|arrow.*|escape)$/.test(k)) { watch = null; snap = true; if (k === 'escape') return; }
  if (k === 'h') boss.sit || boss.goTo(world.boss.out, () => boss.sitDown());
  else if (k === 'c') { view = view === 'eyes' ? 'follow' : 'eyes'; snap = true; }
  else if (k === 'm') { view = view === 'map' ? 'follow' : 'map'; }
  else if (k === 'e') { const a = close(); if (a) show(a.name); else if (atChair()) boss.sitDown(); }
  else if (k === 'escape') show(null);
  else if (k === 'b') everyone();
  else if (k === 'r') callIn(hr);
  else if (k === 'n') nextIn();
  else if (/^[1-9]$/.test(k)) { const a = k === '9' ? hr : crew[k - 1]; if (a) visit(a); }
}
function callIn(a) { // to the boss's cabin
  if (!boss.sit) press('h'); watch = null; // standing in the doorway would block whoever is coming
  if (a.order === 'cabin' && !a.path) { if (a === hr) report(); else show(a.name); return; }
  a.tell('cabin'); say(a === hr ? 'HR is coming with the report.' : `${title(a.name)} is coming to your cabin.`);
}
function nextIn() { // whoever has a question; someone already called waits their turn
  const w = crew.filter(a => a.info?.asks?.length), a = w.find(a => a.order !== 'cabin') || w[0];
  if (a) callIn(a); else say('Nobody is waiting for you.');
}
function everyone() {
  shift = !shift; crew.forEach(a => a.tell(shift ? 'desk' : null)); $('#shift').firstChild.textContent = shift ? 'Let them leave their desks' : 'Everyone back to work';
  if (!shift) return say('Everyone can leave their desk again.');
  const on = crew.filter(a => a.state === 'working'), w = crew.filter(a => a.state === 'waiting');
  say(`Everyone is going to their desk. ${on.length ? `${on.map(a => title(a.name)).join(', ')} ${on.length > 1 ? 'have' : 'has'} live work.` : 'Nobody has live work right now.'}${w.length ? ` ${w.map(a => title(a.name)).join(', ')} cannot continue until you answer.` : ''}`);
}
addEventListener('keydown', e => { if (e.ctrlKey || e.metaKey || e.altKey || !boss.p) return; const k = e.key.toLowerCase(); if (e.target.closest?.('textarea')) { if (k === 'escape') canvas.focus(); return; } if (e.target.closest?.('button') && (k === 'enter' || k === ' ')) return; if (/^arrow/.test(k)) e.preventDefault(); if (!e.repeat) press(k); keys.add(k); });
addEventListener('keyup', e => { const k = e.key.toLowerCase(); keys.delete(k); }); addEventListener('blur', () => keys.clear());
document.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { press(b.dataset.k); canvas.focus(); });
const close = () => all().map(a => [a.p.pos.distanceTo(boss.p.pos), a]).filter(x => x[0] < 2.1).sort((x, y) => x[0] - y[0])[0]?.[1];
const atChair = () => !boss.sit && Math.hypot(boss.p.pos.x - world.boss.x, boss.p.pos.z - world.boss.z) < 1.3;
function roomiest(back) { // camera side with the most space behind the boss, close to over-the-shoulder
  const p = boss.p.pos; let best = back, top = -1;
  for (const o of [-.6, .6, -1.1, 1.1, -1.6, 1.6]) {
    let d = 0; for (; d < 2.9; d += .1) { const x = p.x + Math.sin(back + o) * d, z = p.z + Math.cos(back + o) * d; if (x < ROOM.x0 + .3 || x > ROOM.x1 - .3 || z < ROOM.z0 + .3 || z > ROOM.z1 - .3) break; }
    if (d - Math.abs(o) * .5 > top) { top = d - Math.abs(o) * .5; best = back + o; }
  }
  return best;
}
function visit(a) { // stop at arm's length, facing them
  const g = a.path ? a.path[a.path.length - 1] : a.p.pos, sit = a.mode === 'sit' && !a.path, fy = sit ? a.desk.yaw + Math.PI : a.goal?.face ?? a.p.yaw;
  let t = null; for (const off of [.5, -.5, 0, 1, -1, 1.6, -1.6, 2.4, -2.4, 3.1]) { const x = g.x + Math.sin(fy + off) * 1.15, z = g.z + Math.cos(fy + off) * 1.15; if (free(x, z, .28)) { t = { x, z }; break; } }
  boss.goTo(t || g, () => { boss.p.yaw = Math.atan2(a.p.pos.x - boss.p.pos.x, a.p.pos.z - boss.p.pos.z); yaw = roomiest(boss.p.yaw + Math.PI); show(a.name); });
}

// ---- panels ----
const doingNow = a => { if (a === hr) return 'Has the team report'; const i = a.info; if (!i) return ''; if (i.state === 'waiting') return i.task || 'Needs an answer from you'; const r = i.activity?.recent?.[0]; if (i.state === 'working') return r?.text || i.task || ''; return i.task || (r ? `Last: ${r.text}, ${ago(r.at, data.now)}` : 'No activity yet'); };
function show(name) { if (open === 'hr' && name !== 'hr' && hr.order) hr.tell(null); open = name; panel(); }
const button = (cls, s, fn) => { const b = el('button', cls, s); b.type = 'button'; b.onclick = fn; return b; };
const forms = {};
function answer(a, q) { // one waiting card; kept between refreshes so typed text is never lost
  if (forms[q.id]) return forms[q.id];
  const d = el('div', 'ask'), t = el('textarea'), lab = el('label', '', 'Your note or new instruction'), msg = el('p', 'msg'), row = el('div', 'row'); t.rows = 3; t.id = 'say-' + q.id; lab.htmlFor = t.id; msg.setAttribute('role', 'alert');
  const send = async what => {
    if (what === 'change' && !t.value.trim()) { msg.textContent = 'Type the new instruction first.'; t.focus(); return; }
    row.querySelectorAll('button').forEach(b => b.disabled = true); t.readOnly = true; msg.textContent = 'Sending...';
    try { await post('not-available', { card: q.id, answer: what, text: t.value }); delete forms[q.id]; a.tell(what === 'close' || what === 'done' ? null : 'desk'); say(what === 'done' ? `Done: ${q.title}. It will not start again.` : what === 'close' ? `Closed: ${q.title}. Nobody will work on it.` : `Your answer is on the card. ${title(a.name)} is going back to the desk and can continue.`); canvas.focus(); await refresh().catch(() => {}); }
    catch (e) { msg.textContent = e.message; row.querySelectorAll('button').forEach(b => b.disabled = false); t.readOnly = false; }
  };
  const shut = button('shut', 'Close the card', () => { if (shut.dataset.sure) return send('close'); shut.dataset.sure = 1; shut.textContent = q.after ? `Yes, close it and the ${q.after} waiting after it` : 'Yes, close it'; msg.textContent = 'Closing stops this work for good. Files already made are kept.'; });
  row.append(button('yes', 'Approve', () => send('go')), button('no', 'Reject', () => send('stop')), button('new', 'Send new instruction', () => send('change')), button('fin', 'Already finished', () => send('done')), shut);
  const hint = el('p', 'small', 'Approve: carry on as asked. Reject: finish the card without it. Already finished: mark it done, the agent does not start again. Close the card: stop this work completely.');
  d.append(el('h3', '', q.title), el('p', 'why', q.note || 'No reason was written on the card.'), lab, t, row, hint, msg); return forms[q.id] = d;
}
let rep = null;
async function report() {
  rep = null; show('hr');
  try { rep = await (await fetch('data/report.json', { cache: 'no-store' })).json(); try { const D = Object.entries(await (await fetch('data/days.json', { cache: 'no-store' })).json()).reverse().slice(0, 31), t = el('table'), h = el('tr');
      ['Day', 'Tokens', 'New tokens', 'Cards finished'].forEach((s, k) => { const c = el('th', k ? 'n' : '', s); c.scope = 'col'; h.append(c); }); const g = el('thead'), y = el('tbody'); g.append(h);
      for (const [d, v] of D) { const r = el('tr'); r.append(el('td', '', d), ...[v.tokens, v.new, v.finished].map(n => el('td', 'n', num(n)))); y.append(r); }
      t.append(g, y); const s = el('div', 'scroll'); s.append(t); rep.days = s; } catch { rep.days = null; } } catch (e) { rep = { error: e.message }; } if (open === 'hr') panel();
}
function hrPanel(f, x) {
  const kids = [x, el('h2', '', 'HR report')], back = button('go', hr.order ? 'Thank you, back to your desk' : 'Close', () => { show(null); canvas.focus(); });
  if (!rep) kids.push(el('p', '', 'Collecting the records...'));
  else if (rep.error) kids.push(el('p', 'msg', rep.error));
  else {
    const P = rep.people, T = rep.totals, n = s => P.filter(p => p.state === s).length, fin = P.reduce((s, p) => s + p.finished.length, 0);
    kids.push(el('p', 'lead', `At ${at(rep.now)}: ${n('working')} working, ${n('waiting')} waiting for you, ${fin} ${fin === 1 ? 'card' : 'cards'} finished today.`));
    const tb = el('table'), hd = el('tr'); ['Who', 'Now', 'Tokens today', 'New tokens', 'Last 7 days', 'Finished'].forEach((s, k) => { const h = el('th', k > 1 ? 'n' : '', s); h.scope = 'col'; hd.append(h); }); const th = el('thead'); th.append(hd); tb.append(th);
    const body = el('tbody'); tb.append(body);
    for (const p of P) {
      const r = el('tr'), who = el('td'), st = el('span', 'st', p.label), now = el('td'), more = el('tr', 'more'), cell = el('td'); st.style.setProperty('--c', INK[p.state] || INK.idle); now.append(st); if (p.task) now.append(el('div', 'task', p.task));
      const b = button('who', title(p.name), () => { more.hidden = !more.hidden; b.setAttribute('aria-expanded', !more.hidden); }); b.setAttribute('aria-expanded', 'false'); who.append(b);
      r.append(who, now, ...[p.today, p.new, p.week, p.finished.length].map(v => el('td', 'n', num(v)))); more.hidden = true; cell.colSpan = 6;
      if (p.asks) cell.append(el('p', 'why', p.asks)); if (p.taskTokens != null) cell.append(el('p', '', `Tokens on this task: ${num(p.taskTokens)}`));
      p.finished.forEach(c => cell.append(el('p', '', `Finished ${at(c.at)}: ${c.title}`)));
      const ol = el('ol'); p.log.forEach(l => { const li = el('li'); li.append(document.createTextNode(l.text), el('span', '', at(l.at))); ol.append(li); }); cell.append(p.log.length ? ol : el('p', '', p.last ? `No work today. Last active ${ago(p.last, rep.now)}.` : 'No work today.')); more.append(cell); body.append(r, more);
    }
    const foot = el('tr'); foot.append(el('th', '', 'Team'), el('td'), ...[T.today, T.new, T.week, fin].map(v => el('td', 'n', num(v)))); const tf = el('tfoot'); tf.append(foot); tb.append(tf); const wrap = el('div', 'scroll'); wrap.append(tb); kids.push(wrap);
    kids.push(el('p', 'small', 'Click a name to see the work log. "Tokens today" includes text the model reads again on every step; "New tokens" leaves that out. Work that runs past midnight is shared between the two days by number of steps, so those figures are approximate.'));
    if (rep.answers.length) { const ol = el('ol'); rep.answers.forEach(d => { const li = el('li'); li.append(document.createTextNode(`${title(d.agent || '')}: ${{ go: 'approved', stop: 'rejected', change: 'new instruction', close: 'closed the card' }[d.answer]}${d.text ? `, "${d.text}"` : ''}`), el('span', '', d.at.slice(11, 16))); ol.append(li); }); kids.push(el('h3', '', 'Your answers today'), ol); }
    if (rep.days) kids.push(el('h3', '', 'Daily log'), rep.days);
  }
  kids.push(back); f.replaceChildren(...kids);
}
function panel() {
  const f = $('#file'), a = all().find(x => x.name === open); f.hidden = !a; f.classList.toggle('wide', a === hr && !!a); if (!a || (a !== hr && !a.info)) return; const i = a.info, kids = [];
  const typing = document.activeElement; if (typing?.tagName === 'TEXTAREA' && f.contains(typing) && i?.asks?.some(q => 'say-' + q.id === typing.id)) return;
  const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Close'); x.onclick = () => { show(null); canvas.focus(); };
  if (a === hr) return hrPanel(f, x);
  const st = el('div', 'st', i.label); st.style.setProperty('--c', INK[i.state] || INK.idle); kids.push(x, el('h2', '', title(a.name)), st);
  const dl = el('dl'), row = (k, v) => dl.append(el('dt', '', k), el('dd', '', v)); if (i.task) row('Task', i.task); if (i.note && !i.asks?.length) row('Note', i.note);
  if (i.tokens != null) row('Tokens on task', num(i.tokens) + (i.estimate ? ` (planned ${Array.isArray(i.estimate) ? i.estimate.map(num).join('–') : i.estimate})` : '')); row('Tokens today', num(i.today)); row('Last active', ago(i.activity?.at || i.updated, data.now)); kids.push(dl); (i.asks || []).forEach(q => kids.push(answer(a, q)));
  const rec = i.activity?.recent || []; if (rec.length) { const ol = el('ol'); rec.forEach(r => { const li = el('li'); li.append(document.createTextNode(r.text), el('span', '', ago(r.at, data.now))); ol.append(li); }); kids.push(el('h3', '', 'What they did last'), ol); }
  const row2 = el('div', 'row'), here = a.order === 'cabin'; row2.append(button('go', 'Watch their screen', () => { if (a.order !== 'desk') a.tell('desk'); watch = a; canvas.focus(); panel(); }),
    button('call', here ? 'Back to your desk' : 'Call to my cabin', () => { if (here) { a.tell('desk'); panel(); } else callIn(a); canvas.focus(); }), button('walk', 'Walk over', () => { visit(a); canvas.focus(); })); kids.push(row2);
  const had = f.contains(document.activeElement) ? document.activeElement.className : null; f.replaceChildren(...kids); if (had) f.querySelector('.' + had)?.focus();
}
function calls() { // Call or Send back, beside each name in the list
  document.querySelectorAll('#roster .callin').forEach((b, i) => { const a = crew[i], here = a.order === 'cabin'; b.textContent = here ? 'Send back' : 'Call'; b.setAttribute('aria-label', here ? `Send ${title(a.name)} back to their desk` : `Call ${title(a.name)} to my cabin`); });
}
function roster() {
  const ul = $('#roster ul'); if (!ul.children.length) crew.forEach((a, i) => { const li = el('li'), b = el('button'); b.append(el('kbd', '', i + 1), el('b', '', title(a.name)), el('span', 'st'), el('span', 'do')); b.onclick = () => { show(a.name); canvas.focus(); };
    li.append(b, button('callin', 'Call', () => { if (a.order === 'cabin') a.tell('desk'); else callIn(a); if (open === a.name) panel(); canvas.focus(); })); ul.append(li); }); calls();
  crew.forEach((a, i) => { const li = ul.children[i], s = li.querySelector('.st'); s.textContent = a.info?.label.replace(/ \(.*/, '') || 'Unknown'; s.style.setProperty('--c', INK[a.state]); li.querySelector('.do').textContent = doingNow(a); });
  const n = crew.filter(a => a.state === 'working').length, w = crew.filter(a => a.state === 'waiting').length; $('#count').textContent = `${n} working${w ? `, ${w} waiting for you` : ''}`;
  const asks = crew.filter(a => a.info?.asks?.length).length; $('#next').firstChild.textContent = asks ? `Call in who is waiting (${asks})` : 'Nobody is waiting for you'; $('#next').disabled = !asks;
  document.title = w ? `(${w}) Agent office` : 'Agent office';
}
function screens() {
  for (const a of crew) {
    const i = a.info; if (!i) continue; const rec = i.activity?.recent || [];
    a.desk.screen.draw(JSON.stringify([i.state, i.label, i.task, rec.map(r => r.text)]), (g, w, h) => {
      const on = i.state === 'working'; g.fillStyle = on ? '#10212a' : '#1a2227'; g.fillRect(0, 0, w, h); g.fillStyle = INK[i.state]; g.fillRect(0, 0, w, 10);
      text(g, title(a.name), 32, 70, 42, '#fff', 430, 600); g.textAlign = 'right'; text(g, i.label, w - 32, 68, 28, '#c9d6db', 280); g.textAlign = 'left';
      text(g, i.task || 'No task on the board', 32, 118, 28, '#9fb4bd', w - 64); g.fillStyle = '#ffffff22'; g.fillRect(32, 140, w - 64, 2);
      rec.slice(0, 6).forEach((r, k) => text(g, r.text, 32, 184 + k * 42, 28, k ? '#8fa3ab' : '#7fe0a8', w - 64));
    });
  }
  const used = crew.some(a => a.info?.today == null) ? null : crew.reduce((s, a) => s + a.info.today, 0);
  hr.desk.screen.draw('hr' + used + crew.map(a => a.state), (g, w, h) => { g.fillStyle = '#f3f5f5'; g.fillRect(0, 0, w, h); g.fillStyle = '#7a2f3a'; g.fillRect(0, 0, w, 10); text(g, 'Team report', 32, 74, 42, '#1c2429', 0, 600); text(g, `Tokens today: ${num(used)}`, 32, 124, 30, '#5b6870');
    crew.forEach((a, k) => { g.fillStyle = INK[a.state]; g.fillRect(32, 152 + k * 34, 12, 20); text(g, title(a.name), 58, 170 + k * 34, 26, '#1c2429', 300); text(g, num(a.info?.today), 420, 170 + k * 34, 26, '#5b6870', 300); }); });
  const clock = new Date(data.now * 1000).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const paint = (g, w, h) => {
    const u = w / 1600; g.scale(u, u); g.fillStyle = '#0e2a33'; g.fillRect(0, 0, 1600, h / u); text(g, 'Agent team', 60, 96, 60, '#fff', 0, 600); g.textAlign = 'right'; text(g, clock, 1540, 96, 60, '#9fc3cd'); g.textAlign = 'left';
    crew.forEach((a, k) => { const y = 186 + k * 90; g.fillStyle = '#ffffff18'; g.fillRect(60, y - 54, 1480, 2); g.fillStyle = INK[a.state]; g.beginPath(); g.arc(76, y - 11, 13, 0, 7); g.fill(); text(g, title(a.name), 110, y, 38, '#fff', 400, 600); text(g, a.info?.label || '', 520, y, 34, '#c9dde3', 360); text(g, doingNow(a), 900, y, 32, '#8fb0ba', 640); });
  };
  const key = clock + JSON.stringify(crew.map(a => [a.state, a.info?.label, doingNow(a).replace(/, [^,]*ago$/, '')])); world.board.draw(key, paint); world.boss.screen.draw(key, paint);
}
let fails = 0;
async function refresh() {
  const r = await fetch('data/office.json', { cache: 'no-store', signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(r.status); data = await r.json(); fails = 0; $('#lost').hidden = true; $('#saved time').textContent = new Date(data.now * 1000).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
  for (const a of crew) {
    const was = a.state; a.info = data.agents.find(x => x.name === a.name) || null;
    if (a.order === 'desk' && a.state !== was && (a.state === 'waiting' || (!shift && was === 'working'))) a.tell(null); // a new question, or work finished
  }
  roster(); screens(); if (open && open !== 'hr') panel();
}
async function poll() {
  try { await refresh();
  } catch (e) { console.warn('office-data', e); if (++fails > 1) $('#lost').hidden = false; }
  setTimeout(poll, 600000);
}

const tip = new THREE.Vector3();
function tags() {
  const w = innerWidth, h = innerHeight, placed = [];
  for (const a of all().map(a => [a.p.pos.distanceTo(camera.position), a]).sort((x, y) => x[0] - y[0])) {
    const [dist, ag] = a, t = ag.tag; ag.p.bones.Head.getWorldPosition(tip); tip.y += .32; tip.project(camera);
    const off = tip.z > 1 || Math.abs(tip.x) > 1.05 || Math.abs(tip.y) > 1.05; t.hidden = off; if (off) continue;
    const far = view === 'map' ? false : dist > 7; t.classList.toggle('far', far); t.style.setProperty('--c', INK[ag.state]); const s = doingNow(ag); if (t.lastChild.textContent !== s) t.lastChild.textContent = s;
    const tw = t.offsetWidth, th = t.offsetHeight; let x = THREE.MathUtils.clamp((tip.x + 1) / 2 * w - tw / 2, 4, w - tw - 4), y = (1 - tip.y) / 2 * h - th;
    for (const p of placed) if (x < p[0] + p[2] && x + tw > p[0] && y < p[1] + p[3] && y + th > p[1]) y = p[1] - th - 3;
    placed.push([x, y, tw, th]); t.style.transform = `translate(${x | 0}px,${y | 0}px)`;
  }
  const a = !boss.path && close(), pr = $('#prompt'), s = a && open !== a.name ? `E  Check on ${title(a.name)}` : !a && atChair() ? 'E  Sit at your desk' : ''; pr.hidden = !s; if (pr.textContent !== s) pr.textContent = s;
}

// ---- main loop; steps quality down if the machine cannot keep up ----
let last = 0, slow = 0, frames = 0;
function frame(t) {
  const raw = (t - last) / 1000; last = t; const dt = Math.min(raw, .05); boss.update(dt); for (const a of all()) a.update(dt); moveCamera(dt); tags(); composer.render(dt);
  if (++frames > 90 && raw < .5) { slow += raw > .03 ? 1 : -1; slow = Math.max(0, slow); if (slow > 70) { slow = 0; if (ao.enabled) ao.enabled = false; else if (ratio > .8) { ratio = Math.max(.8, ratio - .25); resize(); } } }
}
try {
  const first = fetch('data/office.json').then(r => r.json()); await loadClips(); await step();
  world = await build(scene, renderer, step);
  const names = (await first).agents.map(a => a.name).sort((a, b) => (ORDER.indexOf(a) + 99) % 99 - (ORDER.indexOf(b) + 99) % 99).slice(0, 8);
  const folk = await Promise.all(['Business_Male_02', 'Business_Female_02', ...names.map((n, i) => CAST[n] || Object.values(CAST)[i])].map(async c => { const p = await Person.load(c); await step(); return p; }));
  boss.p = folk[0]; me = boss; scene.add(boss.p.root); boss.sitDown(); names.forEach((n, i) => crew.push(new Agent(n, folk[i + 2], world.desks[i], i))); hr = new Agent('hr', folk[1], world.hr, 8);
  await poll(); await renderer.compileAsync(scene, camera); renderer.setAnimationLoop(frame); canvas.focus();
  const l = $('#load'); l.style.opacity = 0; setTimeout(() => l.remove(), 600);
  window.office = { boss, crew, hr, all, everyone, callIn, visit, show, get watch() { return watch; }, world, camera, press, renderer, ao, get ratio() { return ratio; }, set cam(v) { fixed = v; }, set view(v) { view = v; snap = true; }, look(y, p, z) { yaw = y; pitch = p; if (z) zoom = z; snap = true; } };
} catch (e) { console.error(e); $('#load p').textContent = 'The office could not open: ' + e.message; bar.remove(); }
