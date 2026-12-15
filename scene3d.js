// «سمّاعة» 3D: x-ray car overview + 4 procedural assemblies (wheel corner, belt drive, engine, exhaust)
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/* ---------------- materials ---------------- */
const M = {
  steel:  () => new THREE.MeshPhysicalMaterial({ color: 0x8ea3ba, metalness: 0.75, roughness: 0.32, clearcoat: 0.3 }),
  dark:   () => new THREE.MeshPhysicalMaterial({ color: 0x4b5a6e, metalness: 0.6, roughness: 0.45 }),
  cast:   () => new THREE.MeshPhysicalMaterial({ color: 0x5f7a9c, metalness: 0.45, roughness: 0.55 }),
  rubber: () => new THREE.MeshPhysicalMaterial({ color: 0x1d2738, metalness: 0.05, roughness: 0.62, clearcoat: 0.4, clearcoatRoughness: 0.5 }),
  disc:   () => new THREE.MeshPhysicalMaterial({ color: 0xc3cbd4, metalness: 0.85, roughness: 0.28 }),
  chrome: () => new THREE.MeshPhysicalMaterial({ color: 0xf1f4f8, metalness: 1, roughness: 0.12 }),
  blue:   () => new THREE.MeshPhysicalMaterial({ color: 0x7f97b3, metalness: 0.7, roughness: 0.3 }),
  belt:   () => new THREE.MeshPhysicalMaterial({ color: 0x23262d, metalness: 0, roughness: 0.8, side: THREE.DoubleSide }),
  block:  () => new THREE.MeshPhysicalMaterial({ color: 0x9aa7b6, metalness: 0.35, roughness: 0.55 }),
  glass:  () => new THREE.MeshPhysicalMaterial({ color: 0xb8c7d8, metalness: 0.1, roughness: 0.2, transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide }),
  hot:    () => new THREE.MeshPhysicalMaterial({ color: 0xff6a1c, metalness: 0.35, roughness: 0.35, clearcoat: 0.6, emissive: 0xff4a00, emissiveIntensity: 0.12 }),
};

/* ---------------- geometry helpers ---------------- */
// lathe around the X axis; pts = [[radius, x], ...]
function latheX(pts, seg = 48) {
  const g = new THREE.LatheGeometry(pts.map(([r, x]) => new THREE.Vector2(Math.max(r, 0.0001), x)), seg);
  g.rotateZ(-Math.PI / 2);
  return g;
}
function cylX(r1, r2, len, seg = 40, open = false) {
  const g = new THREE.CylinderGeometry(r2, r1, len, seg, 1, open);
  g.rotateZ(-Math.PI / 2);
  return g;
}
function cylZ(r, len, seg = 40) { const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateX(Math.PI / 2); return g; }
function bellows(r0, r1, x0, x1, folds, amp = 0.06) {
  const pts = [], n = folds * 2;
  for (let i = 0; i <= n; i++) {
    const t = i / n, r = r0 + (r1 - r0) * t + (i % 2 ? amp : -amp * 0.3);
    pts.push([r, x0 + (x1 - x0) * t]);
  }
  return latheX(pts, 40);
}
function mesh(geo, mat, pos, parent) {
  const m = new THREE.Mesh(geo, mat);
  if (pos) m.position.copy(pos);
  m.castShadow = true; m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
// box/beam between two points
function beam(a, b, w, h, mat, parent) {
  const d = b.clone().sub(a), L = d.length();
  const m = mesh(new RoundedBoxGeometry(w, L, h, 2, Math.min(w, h) * 0.35), mat, a.clone().add(b).multiplyScalar(0.5), parent);
  m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
  return m;
}
function rod(a, b, r, mat, parent, seg = 20) {
  const d = b.clone().sub(a), L = d.length();
  const m = mesh(new THREE.CylinderGeometry(r, r, L, seg), mat, a.clone().add(b).multiplyScalar(0.5), parent);
  m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
  return m;
}
function helix(r, x0, x1, turns, tube, mat, parent) {
  class H extends THREE.Curve { getPoint(t) { const a = t * turns * Math.PI * 2; return V(r * Math.cos(a), x0 + (x1 - x0) * t, r * Math.sin(a)); } }
  return mesh(new THREE.TubeGeometry(new H(), turns * 40, tube, 10), mat, null, parent);
}
function group(parent, pos) { const g = new THREE.Group(); if (pos) g.position.copy(pos); if (parent) parent.add(g); return g; }

// serpentine path around circles (2D), signed radius: + outer wrap, − back-side
function beltPath(pulleys, step = 0.05) {
  const n = pulleys.length, tan = [];
  for (let i = 0; i < n; i++) {
    const A = pulleys[i], B = pulleys[(i + 1) % n];
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
    const a = (A.r - B.r) / L, b = Math.sqrt(Math.max(0, 1 - a * a));
    const nx = a * ux - b * uy, ny = a * uy + b * ux; // left perp of travel
    tan.push({ p1: [A.x + A.r * nx, A.y + A.r * ny], p2: [B.x + B.r * nx, B.y + B.r * ny] });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const P = pulleys[i], inn = tan[(i - 1 + n) % n].p2, outp = tan[i].p1;
    let a0 = Math.atan2(inn[1] - P.y, inn[0] - P.x), a1 = Math.atan2(outp[1] - P.y, outp[0] - P.x);
    const R = Math.abs(P.r);
    let d = a1 - a0;
    if (P.r > 0) { while (d > 0) d -= Math.PI * 2; } else { while (d < 0) d += Math.PI * 2; }
    const k = Math.max(2, Math.ceil(Math.abs(d) * R / step));
    for (let j = 0; j <= k; j++) { const a = a0 + (d * j) / k; out.push([P.x + R * Math.cos(a), P.y + R * Math.sin(a)]); }
    const [x0, y0] = outp, [x1, y1] = tan[i].p2, L = Math.hypot(x1 - x0, y1 - y0), m = Math.max(1, Math.ceil(L / step));
    for (let j = 1; j < m; j++) out.push([x0 + ((x1 - x0) * j) / m, y0 + ((y1 - y0) * j) / m]);
  }
  return out;
}
// flat ribbon belt (in XY plane, width along z)
function ribbon(pts, z0, z1, th, mat, parent) {
  const pos = [], idx = [], n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    let tx = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const nx = ty, ny = -tx; // right of travel = outward for CW loop
    const [x, y] = pts[i];
    pos.push(x, y, z0, x, y, z1, x + nx * th, y + ny * th, z0, x + nx * th, y + ny * th, z1);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 4, b = ((i + 1) % n) * 4;
    idx.push(a, b, a + 1, b, b + 1, a + 1, a + 2, a + 3, b + 2, b + 2, a + 3, b + 3, a, a + 2, b, b, a + 2, b + 2, a + 1, b + 1, a + 3, b + 1, b + 3, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return mesh(g, mat, null, parent);
}

/* ---------------- part registry ---------------- */
// part: {obj, explode: Vector3 (whole-part move in isolate mode), subs:[{obj, dir}]}
function part(reg, key, obj, explode = V(0, 0.8, 0), subs = []) { reg[key] = { obj, explode, subs }; obj.userData.part = key; return obj; }

/* ======================= ASSEMBLY 1 — front wheel corner ======================= */
function buildCorner() {
  const root = new THREE.Group(), reg = {}, spin = [];
  // rotating group: hub flange, disc, studs, drive-shaft parts
  const rot = group(root);
  spin.push({ obj: rot, axis: "x", speed: 1.6 });

  // brake disc (vented, drilled look via 2 plates + vanes)
  const disc = group(rot, V(-0.42, 0, 0));
  mesh(cylX(1.38, 1.38, 0.06, 72), M.disc(), V(-0.06, 0, 0), disc);
  mesh(cylX(1.38, 1.38, 0.06, 72), M.disc(), V(0.06, 0, 0), disc);
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2, v = mesh(new THREE.BoxGeometry(0.06, 0.5, 0.05), M.dark(), V(0, Math.cos(a) * 1.05, Math.sin(a) * 1.05), disc);
    v.rotation.x = -a;
  }
  mesh(latheX([[0, -0.3], [0.62, -0.3], [0.66, -0.25], [0.66, 0.02], [0.82, 0.08], [0.0, 0.08]], 56), M.disc(), V(0, 0, 0), disc);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    mesh(cylX(0.05, 0.05, 0.5, 14), M.chrome(), V(-0.5, Math.cos(a) * 0.42, Math.sin(a) * 0.42), disc);
  }
  part(reg, "disc", disc, V(-1.1, 0, 0));

  // hub flange + bearing (bearing is static in knuckle, visible ring with balls)
  const hub = group(rot);
  mesh(latheX([[0, -0.4], [0.5, -0.4], [0.5, -0.32], [0.34, -0.28], [0.3, 0.2], [0, 0.2]], 48), M.steel(), null, hub);

  const bearing = group(root, V(0.12, 0, 0));
  mesh(latheX([[0.36, -0.16], [0.52, -0.16], [0.52, 0.16], [0.36, 0.16], [0.36, -0.16]], 48), M.chrome(), null, bearing);
  const inner = mesh(latheX([[0.2, -0.16], [0.3, -0.16], [0.3, 0.16], [0.2, 0.16], [0.2, -0.16]], 48), M.chrome(), null, bearing);
  const balls = group(bearing);
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; mesh(new THREE.SphereGeometry(0.055, 16, 12), M.chrome(), V(0, Math.cos(a) * 0.33, Math.sin(a) * 0.33), balls); }
  part(reg, "bearing", bearing, V(-1.6, 0.4, 0), [{ obj: inner, dir: V(-0.5, 0, 0) }, { obj: balls, dir: V(-0.25, 0, 0) }]);

  // knuckle (cast steering knuckle)
  const kn = group(root);
  const s = new THREE.Shape();
  s.moveTo(-0.32, -1.08); s.quadraticCurveTo(0, -1.2, 0.3, -1.05); s.lineTo(0.56, -0.2); s.quadraticCurveTo(0.7, 0.2, 0.42, 0.62);
  s.lineTo(0.28, 1.15); s.lineTo(0.42, 1.38); s.lineTo(-0.1, 1.42); s.lineTo(-0.36, 0.7);
  s.quadraticCurveTo(-0.78, 0.25, -0.62, -0.3); s.lineTo(-1.15, -0.38); s.quadraticCurveTo(-1.25, -0.2, -1.12, -0.08); s.lineTo(-0.55, 0.05);
  s.quadraticCurveTo(-0.5, -0.6, -0.32, -1.08);
  const hole = new THREE.Path(); hole.absarc(0, 0, 0.53, 0, Math.PI * 2, true); s.holes.push(hole);
  const kg = new THREE.ExtrudeGeometry(s, { depth: 0.34, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 3, curveSegments: 24 });
  kg.rotateY(Math.PI / 2); // shape x → world -z, extrude → +x
  mesh(kg, M.cast(), V(-0.05, 0, 0), kn);
  part(reg, "knuckle", kn, V(0, 0.6, 0));

  // caliper + pads (top rear of the disc)
  const calAng = 2.25; // angle around x from +y toward -z
  const calPos = (r) => V(-0.42, Math.cos(calAng) * r, -Math.sin(calAng) * r);
  const caliper = group(root, calPos(1.08));
  caliper.rotation.x = calAng;
  const cb = mesh(new RoundedBoxGeometry(0.62, 0.5, 0.95, 3, 0.12), M.blue(), V(0, 0.08, 0), caliper);
  mesh(cylX(0.2, 0.2, 0.3), M.blue(), V(0.32, 0.05, 0.22), caliper);
  mesh(cylX(0.2, 0.2, 0.3), M.blue(), V(0.32, 0.05, -0.22), caliper);
  part(reg, "caliper", caliper, V(0, 0.9, -0.9));
  const pads = group(caliper);
  const padL = mesh(new RoundedBoxGeometry(0.05, 0.42, 0.78, 2, 0.02), M.dark(), V(-0.12, -0.12, 0), pads);
  const padR = mesh(new RoundedBoxGeometry(0.05, 0.42, 0.78, 2, 0.02), M.dark(), V(0.12, -0.12, 0), pads);
  cb.material.transparent = false;
  part(reg, "pads", pads, V(0, 0, 0), [{ obj: padL, dir: V(-0.9, 0.5, 0) }, { obj: padR, dir: V(0.9, 0.5, 0) }, { obj: caliper.children[0], dir: V(0, 0.9, 0) }]);

  // strut: shock body, rod, spring, top mount
  const strut = group(root, V(0.2, 1.32, 0));
  strut.rotation.z = 0.12;
  const shockBody = group(strut);
  mesh(new THREE.CylinderGeometry(0.2, 0.22, 1.45, 32), M.dark(), V(0, 0.72, 0), shockBody);
  mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.06, 32), M.steel(), V(0, 0.95, 0), shockBody);
  mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.0, 16), M.chrome(), V(0, 1.9, 0), shockBody);
  part(reg, "strut", shockBody, V(0, 0, 0.9));
  const spring = helix(0.42, 1.0, 2.25, 5, 0.055, M.blue(), strut);
  part(reg, "spring", spring, V(0, 0, 1.4));
  const mount = group(strut, V(0, 2.42, 0));
  mesh(new THREE.CylinderGeometry(0.52, 0.55, 0.12, 40), M.steel(), V(0, -0.1, 0), mount);
  mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.2, 40), M.rubber(), V(0, 0.06, 0), mount);
  mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.05, 40), M.dark(), V(0, 0.18, 0), mount);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.3, 10), M.chrome(), V(Math.cos(a) * 0.45, 0.3, Math.sin(a) * 0.45), mount); }
  part(reg, "mount", mount, V(0, 1.1, 0));

  // lower control arm + ball joint
  const arm = group(root);
  const bj = V(0.15, -1.12, 0.02);
  beam(bj, V(2.4, -1.25, 0.75), 0.22, 0.12, M.dark(), arm);
  beam(bj, V(2.55, -1.25, -0.85), 0.22, 0.12, M.dark(), arm);
  for (const p of [V(2.4, -1.25, 0.75), V(2.55, -1.25, -0.85)]) mesh(cylX(0.16, 0.16, 0.36), M.rubber(), p, arm);
  part(reg, "arm", arm, V(0.8, -0.6, 0));
  const ballJoint = group(root, bj);
  mesh(new THREE.SphereGeometry(0.16, 24, 16), M.chrome(), null, ballJoint);
  mesh(new THREE.CylinderGeometry(0.1, 0.2, 0.22, 24), M.rubber(), V(0, 0.16, 0), ballJoint);
  mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.1, 24), M.dark(), V(0, -0.12, 0), ballJoint);
  part(reg, "ballJoint", ballJoint, V(0, -0.9, 0.3));

  // tie rod (steering arm tip → rack)
  const tie = group(root);
  const tA = V(0.15, -0.28, -1.12), tB = V(2.7, -0.22, -1.22);
  mesh(new THREE.SphereGeometry(0.12, 20, 14), M.chrome(), tA, tie);
  mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.24, 20), M.dark(), tA.clone().add(V(0.12, 0, 0)), tie);
  rod(tA.clone().add(V(0.2, 0, 0)), tB, 0.055, M.steel(), tie);
  const rb = mesh(bellows(0.1, 0.16, 0, 0.7, 6, 0.04), M.rubber(), tB, tie);
  part(reg, "tieRod", tie, V(0.3, 0.4, -0.7));

  // sway bar + end link
  const sl = group(root);
  const lA = V(0.62, 1.7, 0.38), lB = V(0.85, -0.55, 0.6);
  rod(lA, lB, 0.045, M.steel(), sl);
  mesh(new THREE.SphereGeometry(0.1, 16, 12), M.dark(), lA, sl);
  mesh(new THREE.SphereGeometry(0.1, 16, 12), M.dark(), lB, sl);
  part(reg, "swayLink", sl, V(-0.2, 0.3, 1.0));
  const bar = group(root);
  const curve = new THREE.CatmullRomCurve3([lB.clone().add(V(0, -0.05, 0)), V(1.5, -0.6, 0.95), V(2.6, -0.55, 1.2), V(4.0, -0.5, 1.2)]);
  mesh(new THREE.TubeGeometry(curve, 48, 0.07, 12), M.dark(), null, bar);
  part(reg, "swayBar", bar, V(0, -0.4, 0.5));

  // drive shaft: outer CV (bell + stub), boot, bar, inner boot, inner CV
  const outer = group(rot);
  const bell = mesh(latheX([[0, -0.1], [0.24, -0.1], [0.3, 0.05], [0.46, 0.28], [0.52, 0.5], [0.52, 0.78], [0.47, 0.8], [0.44, 0.52], [0.24, 0.3], [0, 0.3]], 56), M.steel(), V(0.38, 0, 0), outer);
  const stub = group(outer);
  mesh(cylX(0.14, 0.14, 0.75, 28), M.steel(), V(-0.05, 0, 0), stub);
  for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2; mesh(new THREE.BoxGeometry(0.55, 0.03, 0.03), M.steel(), V(-0.12, Math.cos(a) * 0.145, Math.sin(a) * 0.145), stub); }
  mesh(cylX(0.08, 0.08, 0.3, 16), M.steel(), V(-0.55, 0, 0), stub);
  // internals (inside the bell, explode out in isolate mode)
  const cage = group(outer, V(0.98, 0, 0));
  mesh(new THREE.TorusGeometry(0.37, 0.035, 10, 48), M.blue(), V(-0.12, 0, 0), cage).rotation.y = Math.PI / 2;
  mesh(new THREE.TorusGeometry(0.37, 0.035, 10, 48), M.blue(), V(0.12, 0, 0), cage).rotation.y = Math.PI / 2;
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + Math.PI / 6; const b = mesh(new THREE.BoxGeometry(0.27, 0.07, 0.12), M.blue(), V(0, Math.cos(a) * 0.37, Math.sin(a) * 0.37), cage); b.rotation.x = -a; }
  const cvBalls = group(outer, V(0.98, 0, 0));
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; mesh(new THREE.SphereGeometry(0.12, 24, 16), M.chrome(), V(0, Math.cos(a) * 0.37, Math.sin(a) * 0.37), cvBalls); }
  const race = mesh(latheX([[0.12, -0.15], [0.24, -0.15], [0.28, 0], [0.24, 0.15], [0.12, 0.15], [0.12, -0.15]], 6), M.steel(), V(0.98, 0, 0), outer);
  cage.userData.nohot = true; cvBalls.userData.nohot = true;
  part(reg, "outerCV", outer, V(-0.6, 0.9, 0), [
    { obj: cage, dir: V(1.25, 0, 0) }, { obj: cvBalls, dir: V(1.25, 0, 0) }, { obj: race, dir: V(2.0, 0, 0) },
  ]);
  reg.outerCV.anchor = bell;
  const oBoot = mesh(bellows(0.48, 0.13, 1.12, 2.0, 6, 0.07), M.rubber(), null, rot);
  part(reg, "outerBoot", oBoot, V(0, 0, 0.6));
  const shaft = mesh(cylX(0.095, 0.095, 2.0, 24), M.steel(), V(3.0, 0, 0), rot);
  // small blue band clips like the reference
  mesh(cylX(0.12, 0.12, 0.05, 24), M.blue(), V(2.05, 0, 0), rot);
  mesh(cylX(0.5, 0.5, 0.06, 32), M.blue(), V(1.14, 0, 0), rot);
  part(reg, "shaft", shaft, V(0, -0.5, 0));
  const iBoot = mesh(bellows(0.13, 0.42, 3.9, 4.6, 5, 0.06), M.rubber(), null, rot);
  part(reg, "innerBoot", iBoot, V(0, 0, 0.6));
  const innerCV = group(rot);
  mesh(latheX([[0, 4.58], [0.46, 4.58], [0.48, 4.7], [0.48, 5.05], [0.3, 5.2], [0.17, 5.25], [0.17, 5.65], [0, 5.65]], 48), M.steel(), null, innerCV);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; mesh(new THREE.BoxGeometry(0.4, 0.14, 0.2), M.steel(), V(4.85, Math.cos(a) * 0.48, Math.sin(a) * 0.48), innerCV).rotation.x = -a; }
  part(reg, "innerCV", innerCV, V(0.7, 0.9, 0));

  // the CV pulse anchor & labels
  return { root, reg, spin, view: { dir: V(-0.9, 0.55, 1.0), fit: 1.0 } };
}

/* ======================= ASSEMBLY 2 — accessory belt drive ======================= */
function buildBelt() {
  const root = new THREE.Group(), reg = {}, spin = [];
  // engine block behind
  const blk = mesh(new RoundedBoxGeometry(5.4, 4.6, 3.2, 4, 0.25), M.block(), V(0, -0.1, -1.95), root);
  mesh(new RoundedBoxGeometry(4.6, 0.6, 2.6, 3, 0.2), M.dark(), V(0, 2.45, -1.95), root); // valve cover
  part(reg, "block", blk, V(0, 0, -1));
  const P = {
    crank:      { x: 0, y: -1.6, r: 0.78 },
    ac:         { x: 1.75, y: -0.95, r: 0.5 },
    alternator: { x: 1.85, y: 1.35, r: 0.34 },
    idler:      { x: 1.0, y: 0.55, r: -0.27 },
    waterPump:  { x: 0.15, y: 1.0, r: 0.46 },
    psPump:     { x: -1.55, y: 1.25, r: 0.45 },
    tensioner:  { x: -0.85, y: -0.35, r: -0.3 },
  };
  const order = ["crank", "ac", "alternator", "idler", "waterPump", "psPump", "tensioner"];
  const ZB = 0.25; // belt plane centre
  const pulley = (p, parent, rings = 5) => {
    const g = group(parent, V(p.x, p.y, ZB));
    const R = Math.abs(p.r);
    const pts = [[0, -0.2], [R + 0.05, -0.2], [R + 0.05, -0.17]];
    for (let i = 0; i < rings; i++) { const z = -0.17 + (0.34 * (i + 0.5)) / rings; pts.push([R - 0.01, z - 0.02], [R + 0.01, z], [R - 0.01, z + 0.02]); }
    pts.push([R + 0.05, 0.17], [R + 0.05, 0.2], [0, 0.2]);
    const geo = new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), 56); geo.rotateX(Math.PI / 2);
    mesh(geo, M.steel(), null, g);
    mesh(cylZ(R * 0.45, 0.42), M.dark(), V(0, 0, 0.02), g);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; mesh(cylZ(R * 0.1, 0.44, 12), M.chrome(), V(Math.cos(a) * R * 0.66, Math.sin(a) * R * 0.66, 0.02), g); }
    spin.push({ obj: g, axis: "z", speed: -2.4 * (0.78 / R) * Math.sign(p.r) });
    return g;
  };
  // crank pulley + damper
  const crank = group(root); pulley(P.crank, crank, 6);
  mesh(cylZ(0.95, 0.3, 64), M.dark(), V(P.crank.x, P.crank.y, -0.15), crank);
  part(reg, "crankPulley", crank, V(0, -0.6, 1));
  // alternator body with fins
  const alt = group(root); pulley(P.alternator, alt, 6);
  const ab = group(alt, V(P.alternator.x, P.alternator.y, -0.5));
  mesh(cylZ(0.7, 0.8, 48), M.steel(), V(0, 0, -0.1), ab);
  for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; mesh(new THREE.BoxGeometry(0.05, 0.22, 0.3), M.dark(), V(Math.cos(a) * 0.6, Math.sin(a) * 0.6, 0.35), ab).rotation.z = a; }
  mesh(new THREE.BoxGeometry(0.4, 0.3, 0.3), M.dark(), V(0.6, 0.45, -0.2), ab);
  part(reg, "alternator", alt, V(1.4, 0.8, 1.2));
  // A/C compressor
  const ac = group(root); pulley(P.ac, ac, 6);
  mesh(cylZ(0.62, 1.3, 48), M.steel(), V(P.ac.x, P.ac.y, -0.65), ac);
  mesh(cylZ(0.46, 0.08, 48), M.dark(), V(P.ac.x, P.ac.y, 0.5), ac);
  mesh(new THREE.BoxGeometry(0.5, 0.35, 0.5), M.dark(), V(P.ac.x + 0.55, P.ac.y + 0.4, -0.7), ac);
  part(reg, "ac", ac, V(1.4, -0.8, 1.2));
  // power steering pump + reservoir
  const ps = group(root); pulley(P.psPump, ps, 5);
  mesh(cylZ(0.42, 0.9, 40), M.steel(), V(P.psPump.x, P.psPump.y, -0.45), ps);
  mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.55, 32), M.dark(), V(P.psPump.x - 0.35, P.psPump.y + 0.65, -0.55), ps);
  part(reg, "psPump", ps, V(-1.4, 0.8, 1.2));
  // water pump
  const wp = group(root); pulley(P.waterPump, wp, 5);
  mesh(cylZ(0.38, 0.5, 40), M.cast(), V(P.waterPump.x, P.waterPump.y, -0.25), wp);
  mesh(new RoundedBoxGeometry(0.9, 0.9, 0.2, 2, 0.08), M.cast(), V(P.waterPump.x, P.waterPump.y, -0.4), wp);
  part(reg, "waterPump", wp, V(0, 1.4, 1.2));
  // idler
  const id = group(root); pulley({ ...P.idler }, id, 0);
  part(reg, "idler", id, V(0.6, 0.6, 1.2));
  // tensioner: arm + spring housing + pulley
  const tn = group(root); pulley({ ...P.tensioner }, tn, 0);
  const piv = V(-1.5, -0.95, 0.05);
  beam(piv, V(P.tensioner.x, P.tensioner.y, 0.05), 0.32, 0.16, M.cast(), tn);
  mesh(cylZ(0.38, 0.3, 40), M.cast(), piv, tn);
  part(reg, "tensioner", tn, V(-1.4, -0.6, 1.2));
  // belt
  const pts = beltPath(order.map((k) => P[k]));
  const beltG = group(root);
  ribbon(pts, ZB - 0.17, ZB + 0.17, 0.08, M.belt(), beltG);
  part(reg, "belt", beltG, V(0, 0, 1.3));
  return { root, reg, spin, view: { dir: V(0.55, 0.35, 1.0), fit: 0.95 } };
}

/* ======================= ASSEMBLY 3 — engine internals ======================= */
function buildEngine() {
  const root = new THREE.Group(), reg = {}, spin = [], anim = [];
  const xs = [-1.8, -0.6, 0.6, 1.8], R = 0.45, L = 1.7;
  // ghost block + head
  const blk = mesh(new RoundedBoxGeometry(5.0, 3.6, 2.2, 4, 0.2), M.glass(), V(0, 1.2, 0), root);
  mesh(new RoundedBoxGeometry(5.0, 1.2, 2.2, 3, 0.2), M.glass(), V(0, 3.7, 0), root);
  blk.castShadow = false;
  part(reg, "block", blk, V(0, 0, 0));
  // crankshaft
  const crank = group(root);
  mesh(cylX(0.22, 0.22, 5.6, 32), M.steel(), V(0, 0, 0), crank);
  const pins = [0, Math.PI, Math.PI, 0];
  xs.forEach((x, i) => {
    const a = pins[i];
    for (const dx of [-0.3, 0.3]) {
      const w = mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.14, 32, 1, false, 0, Math.PI), M.dark(), V(x + dx, 0, 0), crank);
      w.rotation.z = Math.PI / 2; w.rotation.y = 0; w.rotateY(a + Math.PI / 2);
    }
    mesh(cylX(0.17, 0.17, 0.48, 24), M.chrome(), V(x, Math.cos(a) * R, Math.sin(a) * R), crank);
  });
  spin.push({ obj: crank, axis: "x", speed: 2.2 });
  // rods + pistons (animated slider-crank)
  const rods = [];
  xs.forEach((x, i) => {
    const rodG = group(root);
    const big = mesh(cylX(0.26, 0.26, 0.3, 28), M.steel(), V(0, 0, 0), rodG);
    const shank = mesh(new RoundedBoxGeometry(0.18, L, 0.26, 2, 0.06), M.steel(), V(0, L / 2, 0), rodG);
    mesh(cylX(0.13, 0.13, 0.3, 20), M.steel(), V(0, L, 0), rodG);
    const piston = group(root);
    mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.6, 40), M.disc(), V(0, 0.15, 0), piston);
    for (const y of [0.33, 0.25, 0.17]) mesh(new THREE.TorusGeometry(0.5, 0.012, 6, 40), M.dark(), V(0, y, 0), piston).rotation.x = Math.PI / 2;
    rods.push({ rodG, piston, x, a0: pins[i], big });
  });
  anim.push(() => {
    const crankAngle = crank.rotation.x;
    for (const r of rods) {
      const a = r.a0 + crankAngle;
      const py = Math.cos(a) * R, pz = Math.sin(a) * R;
      const yP = py + Math.sqrt(L * L - pz * pz);
      r.rodG.position.set(r.x, py, pz);
      r.rodG.rotation.set(Math.atan2(-pz, yP - py), 0, 0);
      r.piston.position.set(r.x, yP, 0);
    }
  });
  const rodPart = rods[1].rodG;
  part(reg, "rod", rodPart, V(0, 0, 1.4));
  // camshafts + lifters + valves
  const camY = 3.95, cams = [];
  for (const z of [-0.45, 0.45]) {
    const cam = group(root, V(0, camY, z));
    mesh(cylX(0.1, 0.1, 5.4, 20), M.steel(), null, cam);
    xs.forEach((x, i) => {
      for (const dx of [-0.2, 0.2]) {
        const sh = new THREE.Shape(); sh.absellipse(0, 0.05, 0.17, 0.24, 0, Math.PI * 2, false, 0);
        const g = new THREE.ExtrudeGeometry(sh, { depth: 0.12, bevelEnabled: false, curveSegments: 24 }); g.translate(0, 0, -0.06); g.rotateY(Math.PI / 2);
        const lobe = mesh(g, M.chrome(), V(x + dx, 0, 0), cam); lobe.rotation.x = i * 1.6 + (z > 0 ? 0.8 : 0);
      }
    });
    cams.push(cam);
    spin.push({ obj: cam, axis: "x", speed: 1.1 });
  }
  const lifters = [];
  xs.forEach((x, i) => {
    for (const z of [-0.45, 0.45]) for (const dx of [-0.2, 0.2]) {
      const g = group(root, V(x + dx, camY - 0.42, z));
      mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.2, 24), M.steel(), null, g);
      mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 10), M.chrome(), V(0, -0.55, 0), g);
      mesh(new THREE.CylinderGeometry(0.15, 0.04, 0.06, 24), M.chrome(), V(0, -1.0, 0), g);
      helix(0.09, -0.6, -0.15, 5, 0.012, M.dark(), g);
      lifters.push({ g, y0: camY - 0.42, ph: i * 1.6 + (z > 0 ? 0.8 : 0) });
    }
  });
  anim.push(() => {
    const crankAngle = crank.rotation.x;
    for (const l of lifters) { const a = crankAngle * 0.5 + l.ph; l.g.position.y = l.y0 - Math.max(0, Math.cos(a)) ** 3 * 0.09; }
  });
  part(reg, "lifter", lifters[2].g, V(0, 1.1, 0));
  // timing chain at front (x = -2.75), path in (z,y)
  const tc = group(root, V(-2.75, 0, 0));
  tc.rotation.y = -Math.PI / 2; // local x → world z
  const sprockets = [{ x: 0, y: 0, r: 0.36 }, { x: -0.45, y: camY, r: 0.48 }, { x: 0.45, y: camY, r: 0.48 }, { x: 0.95, y: 1.7, r: -0.18 }];
  // order clockwise: crank → (z−) guide ... keep simple: crank, camL, camR
  const cpts = beltPath([{ x: 0, y: 0, r: 0.36 }, { x: -0.62, y: camY, r: 0.48 }, { x: 0.62, y: camY, r: 0.48 }]);
  const links = group(tc);
  for (let i = 0; i < cpts.length; i += 2) {
    const [x, y] = cpts[i], [x2, y2] = cpts[(i + 1) % cpts.length];
    const l = mesh(new THREE.BoxGeometry(0.1, 0.05, 0.14), M.chrome(), V(x, y, 0), links);
    l.rotation.z = Math.atan2(y2 - y, x2 - x);
  }
  for (const s of [{ x: 0, y: 0, r: 0.33 }, { x: -0.62, y: camY, r: 0.45 }, { x: 0.62, y: camY, r: 0.45 }]) {
    const g = mesh(cylZ(s.r, 0.1, 30), M.steel(), V(s.x, s.y, 0), tc);
  }
  const guide = new THREE.CatmullRomCurve3([V(-0.95, 0.6, 0.05), V(-1.15, 2.0, 0.05), V(-1.05, 3.4, 0.05)]);
  mesh(new THREE.TubeGeometry(guide, 30, 0.06, 8), M.dark(), null, tc);
  mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), M.dark(), V(-1.35, 1.6, 0.05), tc);
  part(reg, "chain", tc, V(-1.2, 0, 0));
  // flywheel + starter
  const fw = group(root, V(2.95, 0, 0));
  mesh(cylX(1.3, 1.3, 0.16, 72), M.disc(), null, fw);
  for (let i = 0; i < 60; i++) { const a = (i / 60) * Math.PI * 2; mesh(new THREE.BoxGeometry(0.14, 0.08, 0.06), M.steel(), V(0, Math.cos(a) * 1.33, Math.sin(a) * 1.33), fw).rotation.x = -a; }
  spin.push({ obj: fw, axis: "x", speed: 2.2 });
  part(reg, "flywheel", fw, V(0.8, 0, 0));
  const st = group(root, V(3.1, -1.15, -1.25));
  mesh(cylX(0.32, 0.32, 1.2, 32), M.dark(), V(0.45, 0, 0), st);
  mesh(cylX(0.18, 0.18, 0.7, 24), M.steel(), V(0.4, 0.42, 0.05), st);
  mesh(cylX(0.1, 0.1, 0.3, 16), M.chrome(), V(-0.25, 0, 0), st);
  part(reg, "starter", st, V(0.8, -0.6, -0.8));
  // engine mount
  const em = group(root, V(-1.2, 1.4, 1.45));
  mesh(new RoundedBoxGeometry(0.8, 0.5, 0.2, 2, 0.05), M.dark(), V(0, 0, -0.2), em);
  mesh(cylZ(0.32, 0.4, 32), M.rubber(), V(0, 0, 0.12), em);
  mesh(new RoundedBoxGeometry(1.0, 0.25, 0.6, 2, 0.05), M.dark(), V(0, -0.38, 0.4), em);
  part(reg, "engMount", em, V(0, 0.5, 1.1));
  return { root, reg, spin, anim, view: { dir: V(-0.85, 0.45, 1.0), fit: 1.0 } };
}

/* ======================= ASSEMBLY 4 — exhaust ======================= */
function buildExhaust() {
  const root = new THREE.Group(), reg = {}, spin = [];
  const head = mesh(new RoundedBoxGeometry(4.6, 1.4, 2.0, 3, 0.2), M.glass(), V(0, 0.2, -1.05), root);
  part(reg, "head", head, V(0, 0, 0));
  const ports = [-1.5, -0.5, 0.5, 1.5];
  // gasket (flat plate with port holes)
  const gs = new THREE.Shape(); gs.moveTo(-2.0, -0.35); gs.lineTo(2.0, -0.35); gs.lineTo(2.0, 0.35); gs.lineTo(-2.0, 0.35); gs.closePath();
  for (const x of ports) { const h = new THREE.Path(); h.absarc(x, 0, 0.2, 0, Math.PI * 2, true); gs.holes.push(h); }
  const gasket = mesh(new THREE.ExtrudeGeometry(gs, { depth: 0.04, bevelEnabled: false, curveSegments: 20 }), M.chrome(), V(0, 0.15, 0), root);
  part(reg, "gasket", gasket, V(0, 0.2, 1.4));
  // manifold runners → collector
  const man = group(root);
  const col = V(0.3, -1.4, 1.2);
  for (const x of ports) {
    const c = new THREE.CatmullRomCurve3([V(x, 0.15, 0.05), V(x, 0.1, 0.6), V(x * 0.6 + 0.1, -0.6, 1.1), col]);
    mesh(new THREE.TubeGeometry(c, 40, 0.17, 16), M.steel(), null, man);
  }
  mesh(new THREE.BoxGeometry(4.0, 0.7, 0.08), M.dark(), V(0, 0.15, 0.1), man);
  part(reg, "manifold", man, V(0, 0, 0.8));
  // downpipe → cat → mid pipe → muffler → tail
  const pipe = (pts, r, parent) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, r, 16), M.steel(), null, parent);
  const down = group(root); pipe([col, V(0.35, -1.9, 1.8), V(0.4, -2.1, 2.6)], 0.17, down);
  // flex section
  mesh(cylZ(0.2, 0.5, 24), M.chrome(), V(0.4, -2.1, 2.85), down);
  part(reg, "down", down, V(0, -0.4, 0));
  const cat = group(root, V(0.4, -2.1, 4.0));
  const cs = new THREE.Shape(); cs.absellipse(0, 0, 0.55, 0.38, 0, Math.PI * 2, false, 0);
  const cg = new THREE.ExtrudeGeometry(cs, { depth: 1.3, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.2, bevelSegments: 6, curveSegments: 40 }); cg.translate(0, 0, -0.65);
  mesh(cg, M.steel(), null, cat);
  mesh(new THREE.CylinderGeometry(0.17, 0.4, 0.3, 24).rotateX(Math.PI / 2), M.steel(), V(0, 0, -0.95), cat);
  mesh(new THREE.CylinderGeometry(0.4, 0.17, 0.3, 24).rotateX(Math.PI / 2), M.steel(), V(0, 0, 0.95), cat);
  part(reg, "cat", cat, V(0, -0.8, 0));
  const mid = group(root); pipe([V(0.4, -2.1, 5.1), V(0.5, -2.15, 6.5), V(0.6, -2.1, 8.0)], 0.15, mid);
  part(reg, "mid", mid, V(0, -0.4, 0));
  // heat shield (curved plate over mid pipe)
  const shield = group(root);
  const sg = new THREE.CylinderGeometry(0.45, 0.45, 2.6, 32, 6, true, -Math.PI / 2, Math.PI); sg.rotateX(Math.PI / 2);
  const sh = mesh(sg, M.chrome(), V(0.5, -2.05, 6.5), shield); sh.material.side = THREE.DoubleSide;
  for (let i = 0; i < 8; i++) mesh(new THREE.TorusGeometry(0.45, 0.015, 6, 24, Math.PI), M.dark(), V(0.5, -2.05, 5.3 + i * 0.34), shield);
  part(reg, "shield", shield, V(0, 0.9, 0));
  const muff = group(root, V(0.8, -2.0, 9.0));
  const ms = new THREE.Shape(); ms.absellipse(0, 0, 0.9, 0.5, 0, Math.PI * 2, false, 0);
  const mg = new THREE.ExtrudeGeometry(ms, { depth: 1.8, bevelEnabled: true, bevelSize: 0.1, bevelThickness: 0.15, bevelSegments: 5, curveSegments: 40 }); mg.translate(0, 0, -0.9);
  mesh(mg, M.steel(), null, muff);
  pipe([V(0, 0, -1.1), V(-0.2, -0.1, -1.3)], 0.15, muff);
  pipe([V(0.3, 0, 1.0), V(0.4, 0.05, 1.8), V(0.45, 0.1, 2.2)], 0.14, muff);
  mesh(cylZ(0.2, 0.3, 28), M.chrome(), V(0.45, 0.1, 2.3), muff);
  part(reg, "muffler", muff, V(0, 0.8, 0));
  // hangers
  for (const z of [5.0, 8.2]) rod(V(0.5, -1.9, z), V(0.5, -1.2, z), 0.05, M.rubber(), root);
  return { root, reg, spin, view: { dir: V(1.0, 0.5, 0.35), fit: 0.85 } };
}

/* ======================= overview x-ray car ======================= */
function buildCar() {
  const root = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(2.32, 0.32); s.quadraticCurveTo(2.45, 0.55, 2.3, 0.78); s.quadraticCurveTo(1.8, 0.95, 1.05, 1.0);
  s.quadraticCurveTo(0.55, 1.35, 0.15, 1.45); s.lineTo(-0.95, 1.45); s.quadraticCurveTo(-1.55, 1.3, -1.9, 1.05);
  s.lineTo(-2.3, 0.98); s.quadraticCurveTo(-2.42, 0.6, -2.32, 0.35); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 1.62, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.18, bevelSegments: 6, curveSegments: 30 });
  g.translate(0, 0, -0.81);
  const body = mesh(g, M.glass(), null, root); body.castShadow = false;
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(g, 25), new THREE.LineBasicMaterial({ color: 0x7d93ad, transparent: true, opacity: 0.55 }));
  root.add(edges);
  const W = {};
  for (const [k, x, z] of [["front_left", 1.45, -0.86], ["front_right", 1.45, 0.86], ["rear_left", -1.45, -0.86], ["rear_right", -1.45, 0.86]]) {
    const w = group(root, V(x, 0.36, z));
    mesh(new THREE.TorusGeometry(0.28, 0.1, 16, 40), M.rubber(), null, w);
    mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.14, 32).rotateX(Math.PI / 2), M.steel(), null, w);
    W[k] = w;
  }
  // inner parts (grey)
  mesh(new RoundedBoxGeometry(0.9, 0.55, 0.95, 2, 0.08), M.block(), V(1.55, 0.72, 0), root);
  rod(V(1.45, 0.36, -0.8), V(1.45, 0.36, 0.8), 0.04, M.steel(), root);
  rod(V(-1.45, 0.36, -0.8), V(-1.45, 0.36, 0.8), 0.05, M.steel(), root);
  mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(1.3, 0.5, 0.25), V(0.8, 0.22, 0.3), V(-1.6, 0.24, 0.35), V(-2.4, 0.28, 0.4)]), 40, 0.04, 8), M.steel(), null, root);
  const spots = {
    front_left: V(1.45, 0.36, -0.86), front_right: V(1.45, 0.36, 0.86), rear_left: V(-1.45, 0.36, -0.86), rear_right: V(-1.45, 0.36, 0.86),
    engine: V(1.55, 0.75, 0), under: V(0.2, 0.25, 0.3), rear_under: V(-2.1, 0.28, 0.4),
  };
  return { root, spots };
}

/* ======================= glow sprite ======================= */
function glowTex() {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d"), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,170,60,1)"); g.addColorStop(0.25, "rgba(255,120,30,.75)"); g.addColorStop(1, "rgba(255,90,0,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/* ======================= stage ======================= */
const BUILDERS = { corner: buildCorner, belt: buildBelt, engine: buildEngine, exhaust: buildExhaust };

export class Stage {
  constructor(canvas, labelEl, lineEl) {
    this.canvas = canvas; this.labelEl = labelEl; this.lineEl = lineEl;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeef1f5);
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.05, 200);
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(4, 9, 6); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 0.5, far: 40 }); sun.shadow.bias = -0.0005;
    this.scene.add(sun, new THREE.HemisphereLight(0xffffff, 0xc8d2de, 0.55));
    this.sun = sun;
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.12 }));
    this.floor.rotation.x = -Math.PI / 2; this.floor.receiveShadow = true; this.scene.add(this.floor);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, rotateSpeed: 0.7 });
    this.controls.addEventListener("start", () => { this.userTouched = performance.now(); this.camAnim = null; });
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), blending: THREE.NormalBlending, depthWrite: false, depthTest: false, transparent: true }));
    this.glow.visible = false; this.scene.add(this.glow);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), new THREE.MeshBasicMaterial({ color: 0xff6a1c, transparent: true, depthTest: false, side: THREE.DoubleSide }));
    this.ring.visible = false; this.scene.add(this.ring);
    this.pulse = 0; this.mode = "assembled"; this.explodeT = 0; this.explodeTarget = 0; this.crankA = 0; this.spinOn = true;
    this.clock = new THREE.Clock();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    const loop = () => { requestAnimationFrame(loop); this.tick(); };
    loop();
  }
  resize() {
    const p = this.canvas.parentElement, w = p.clientWidth, h = p.clientHeight;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  clear() {
    for (const o of [this.asm?.root, this.car?.root]) if (o) this.scene.remove(o);
    this.asm = null; this.car = null; this.hotKey = null; this.glow.visible = false; this.ring.visible = false;
    this.labelEl.hidden = true; this.lineEl.style.opacity = 0;
  }
  bounds(obj) { const b = new THREE.Box3().setFromObject(obj); return { c: b.getCenter(V()), r: b.getSize(V()).length() / 2, b }; }
  fitTo(center, radius, dir, dur = 1.6) {
    const fov = (this.camera.fov * Math.PI) / 180, asp = Math.min(1, this.camera.aspect);
    const dist = (radius / Math.tan(fov / 2)) / Math.max(0.6, asp) * 0.6;
    const to = center.clone().add(dir.clone().normalize().multiplyScalar(dist));
    this.camAnim = { t: 0, dur, fromP: this.camera.position.clone(), fromT: this.controls.target.clone(), toP: to, toT: center.clone() };
    this.controls.minDistance = dist * 0.25; this.controls.maxDistance = dist * 2.5;
  }
  // phase 1: x-ray car with marker
  showCar(spot) {
    this.clear();
    this.car = buildCar(); this.scene.add(this.car.root);
    this.floor.position.y = 0;
    const p = this.car.spots[spot] || this.car.spots.engine;
    this.glow.position.copy(p); this.glow.scale.setScalar(1.1); this.glow.visible = true;
    this.ring.position.copy(p); this.ring.rotation.x = -Math.PI / 2; this.ring.visible = true; this.ringBase = 0.25;
    this.camera.position.set(6.5, 4.2, 8.5); this.controls.target.set(0, 0.6, 0);
    this.fitTo(V(0, 0.6, 0), 2.9, V(1.1, 0.7, -1.4).add(V(0, 0, p.z > 0 ? 2.4 : 0)), 2.2);
    this.carSpot = p;
  }
  zoomToSpot(dur = 1.1) { if (this.carSpot) this.fitTo(this.carSpot, 1.3, this.camera.position.clone().sub(this.carSpot), dur); }
  // phase 2: assembly with hot part
  showAssembly(asmName, hotKey, side) {
    this.clear();
    this.asm = BUILDERS[asmName](); this.asmName = asmName;
    if (side === "front_right" || side === "rear_right") this.asm.root.scale.z = -1;
    this.scene.add(this.asm.root);
    const { b, c, r } = this.bounds(this.asm.root);
    this.floor.position.y = b.min.y - 0.02;
    this.center = c; this.radius = r;
    this.setHot(hotKey);
    this.mode = "assembled"; this.explodeT = 0; this.explodeTarget = 0;
    for (const p of Object.values(this.asm.reg)) { p.home = p.obj.position.clone(); for (const s of p.subs) s.home = s.obj.position.clone(); }
    const d = this.asm.view.dir.clone(); if (this.asm.root.scale.z < 0) d.z *= -1;
    this.camera.position.copy(c.clone().add(d.clone().normalize().multiplyScalar(r * 7)));
    this.controls.target.copy(c);
    this.fitTo(c, r * this.asm.view.fit, d, 1.8);
    this.viewDir = d;
  }
  setHot(key) {
    this.hotKey = key;
    for (const [k, p] of Object.entries(this.asm.reg)) {
      p.obj.traverse((m) => {
        if (!m.isMesh) return;
        if (!m.userData.base) m.userData.base = m.material;
        let nohot = false; for (let o = m; o && o !== p.obj.parent; o = o.parent) if (o.userData.nohot) nohot = true;
        m.material = k === key && !nohot ? M.hot() : m.userData.base;
      });
    }
    this.hotSet = new Set(); if (key && this.asm.reg[key]) this.asm.reg[key].obj.traverse((m) => m.isMesh && this.hotSet.add(m));
    this.glow.visible = !!key; this.ring.visible = false;
  }
  setMode(mode) { // assembled | isolate
    this.mode = mode; this.explodeTarget = mode === "isolate" ? 1 : 0;
    const p = this.asm?.reg[this.hotKey];
    if (!p) return;
    if (mode === "isolate") {
      const w = new THREE.Box3().setFromObject(p.obj); const c = w.getCenter(V()).add(this.worldExplode(p)); const r = Math.max(0.9, w.getSize(V()).length() * 0.75);
      this.fitTo(c, r, this.camera.position.clone().sub(this.controls.target), 1.4);
    } else this.fitTo(this.center, this.radius * this.asm.view.fit, this.camera.position.clone().sub(this.controls.target), 1.4);
  }
  worldExplode(p) { const v = p.explode.clone(); if (this.asm.root.scale.z < 0) v.z *= -1; return v; }
  reset() { if (this.asm) { this.setMode("assembled"); this.fitTo(this.center, this.radius * this.asm.view.fit, this.viewDir, 1.4); } }
  hit(strength = 1) { this.pulse = Math.min(1.6, this.pulse + strength); }
  hotAnchor() {
    if (!this.asm || !this.hotKey) return null;
    const p = this.asm.reg[this.hotKey];
    return new THREE.Box3().setFromObject(p.anchor || p.obj).getCenter(V());
  }
  tick() {
    const dt = Math.min(0.05, this.clock.getDelta()), t = this.clock.elapsedTime;
    if (this.camAnim) {
      const a = this.camAnim; a.t += dt / a.dur; const k = ease(Math.min(1, a.t));
      this.camera.position.lerpVectors(a.fromP, a.toP, k); this.controls.target.lerpVectors(a.fromT, a.toT, k);
      if (a.t >= 1) this.camAnim = null;
    } else if (!this.userTouched || performance.now() - this.userTouched > 4000) {
      const off = this.camera.position.clone().sub(this.controls.target); off.applyAxisAngle(V(0, 1, 0), dt * 0.12); this.camera.position.copy(this.controls.target.clone().add(off));
    }
    this.controls.update();
    // explode / isolate
    this.explodeT += (this.explodeTarget - this.explodeT) * Math.min(1, dt * 4);
    const e = this.explodeT;
    if (this.asm) {
      const iso = e > 0.01;
      const hp = this.asm.reg[this.hotKey];
      if (hp) {
        hp.obj.position.copy(hp.home).addScaledVector(hp.explode, e);
        for (const sb of hp.subs) sb.obj.position.copy(sb.home).addScaledVector(sb.dir, e);
      }
      if (iso || this.wasIso) {
        this.asm.root.traverse((m) => {
          if (!m.isMesh || this.hotSet.has(m)) return;
          const base = m.userData.base || (m.userData.base = m.material);
          if (iso) {
            if (!m.userData.ghost) { const g = (m.userData.ghost = base.clone()); g.transparent = true; g.depthWrite = false; }
            m.userData.ghost.opacity = (base.transparent ? base.opacity : 1) * (1 - e) + 0.06 * e;
            m.material = m.userData.ghost; m.castShadow = e < 0.5;
          } else { m.material = base; m.castShadow = true; }
        });
      }
      this.wasIso = iso;
      // spinning parts (pause spin of hot part while isolated so it is readable)
      const spd = this.spinOn ? 1 : 0;
      this.crankA += dt * 2.2 * spd;
      for (const s of this.asm.spin) if (!(e > 0.5 && s.obj === this.asm.reg[this.hotKey]?.obj)) s.obj.rotation[s.axis] += dt * s.speed * spd * (1 - e * 0.85);
      if (this.asm.anim) for (const f of this.asm.anim) f(t, this.crankA);
      const a = this.hotAnchor();
      if (a) { this.glow.position.copy(a); const s = (this.radius || 3) * 0.2 * (1 - e * 0.5); this.glow.scale.setScalar(s * (0.7 + this.pulse * 0.8 + Math.sin(t * 3) * 0.05)); this.glow.material.opacity = 0.12 + this.pulse * 0.55; }
      const hm = this.asm.reg[this.hotKey];
      if (hm) hm.obj.traverse((m) => { if (m.isMesh && m.material.emissive && m.material !== m.userData.base) m.material.emissiveIntensity = 0.12 + this.pulse * 0.9 + Math.sin(t * 3) * 0.05; });
      this.updateLabel(a);
    } else if (this.car) {
      const k = (t * 0.7) % 1;
      this.ring.scale.setScalar(this.ringBase + k * 0.55); this.ring.material.opacity = 1 - k;
      this.glow.material.opacity = 0.65 + Math.sin(t * 5) * 0.2 + this.pulse * 0.4;
      this.glow.scale.setScalar(0.9 + this.pulse * 0.4);
    }
    this.pulse *= Math.pow(0.02, dt);
    this.renderer.render(this.scene, this.camera);
  }
  updateLabel(a) {
    if (!a || !this.labelText) { this.labelEl.hidden = true; this.lineEl.style.opacity = 0; return; }
    const v = a.clone().project(this.camera);
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
    this.labelEl.hidden = false;
    const lw = this.labelEl.offsetWidth, lh = this.labelEl.offsetHeight;
    const lx = Math.min(W - lw - 10, Math.max(10, x + (x < W * 0.55 ? 40 : -lw - 40)));
    const ly = Math.min(H - lh - 10, Math.max(10, y - H * 0.22));
    this.labelEl.style.transform = `translate(${lx}px, ${ly}px)`;
    const ax = lx + lw / 2, ay = ly + lh;
    this.lineEl.setAttribute("viewBox", `0 0 ${W} ${H}`);
    this.lineEl.innerHTML = `<line x1="${ax}" y1="${ay}" x2="${x}" y2="${y}" stroke="#e5352b" stroke-width="1.4"/><circle cx="${x}" cy="${y}" r="5" fill="none" stroke="#e5352b" stroke-width="1.6"/><circle cx="${x}" cy="${y}" r="1.8" fill="#e5352b"/>`;
    this.lineEl.style.opacity = 1;
  }
  snapshot() { return this.canvas.toDataURL("image/jpeg", 0.9); }
}
