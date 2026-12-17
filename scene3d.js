// «فاحص 4.0» 3D Engine: Realistic Draco 3D Car (X-Ray + Showroom Paint) + 6 Procedural Assemblies (67 Parts, 92 Faults)
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/* ---------------- materials ---------------- */
const M = {
  steel:  () => new THREE.MeshPhysicalMaterial({ color: 0x8ea3ba, metalness: 0.75, roughness: 0.32, clearcoat: 0.3 }),
  dark:   () => new THREE.MeshPhysicalMaterial({ color: 0x4b5a6e, metalness: 0.6, roughness: 0.45 }),
  cast:   () => new THREE.MeshPhysicalMaterial({ color: 0x5f7a9c, metalness: 0.45, roughness: 0.55 }),
  rubber: () => new THREE.MeshPhysicalMaterial({ color: 0x1d2738, metalness: 0.05, roughness: 0.62, clearcoat: 0.4, clearcoatRoughness: 0.5 }),
  tireGhost: () => new THREE.MeshPhysicalMaterial({ color: 0x222c3d, metalness: 0.05, roughness: 0.7, transparent: true, opacity: 0.09, depthWrite: false }),
  disc:   () => new THREE.MeshPhysicalMaterial({ color: 0xc3cbd4, metalness: 0.85, roughness: 0.28 }),
  chrome: () => new THREE.MeshPhysicalMaterial({ color: 0xf1f4f8, metalness: 1, roughness: 0.12 }),
  blue:   () => new THREE.MeshPhysicalMaterial({ color: 0x7f97b3, metalness: 0.7, roughness: 0.3 }),
  copper: () => new THREE.MeshPhysicalMaterial({ color: 0xc87d4b, metalness: 0.82, roughness: 0.28 }),
  belt:   () => new THREE.MeshPhysicalMaterial({ color: 0x23262d, metalness: 0, roughness: 0.8, side: THREE.DoubleSide }),
  block:  () => new THREE.MeshPhysicalMaterial({ color: 0x9aa7b6, metalness: 0.35, roughness: 0.55 }),
  glass:  () => new THREE.MeshPhysicalMaterial({ color: 0xb8c7d8, metalness: 0.1, roughness: 0.2, transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide }),
  hot:    () => new THREE.MeshPhysicalMaterial({ color: 0xff6a1c, metalness: 0.35, roughness: 0.32, clearcoat: 0.65, emissive: 0xff4a00, emissiveIntensity: 0.18 }),
};

/* ---------------- geometry helpers ---------------- */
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
  m.castShadow = !mat.transparent; m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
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

function beltPath(pulleys, step = 0.05) {
  const n = pulleys.length, tan = [];
  for (let i = 0; i < n; i++) {
    const A = pulleys[i], B = pulleys[(i + 1) % n];
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
    const a = (A.r - B.r) / L, b = Math.sqrt(Math.max(0, 1 - a * a));
    const nx = a * ux - b * uy, ny = a * uy + b * ux;
    tan.push({ p1: [A.x + A.r * nx, A.y + A.r * ny], p2: [B.x + B.r * nx, B.y + B.r * ny] });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const P = pulleys[i], inn = tan[(i - 1 + n) % n].p2, outp = tan[i].p1;
    let a0 = Math.atan2(inn[1] - P.y, inn[0] - P.x), a1 = Math.atan2(outp[1] - P.y, outp[0] - P.x);
    const R = Math.abs(P.r);
    let d = a1 - a0;
    if (P.r > 0) { while (d > 0) d -= Math.PI * 2; } else { while (d < 0) d += Math.PI * 2; }
    const k = Math.max(2, Math.ceil((Math.abs(d) * R) / step));
    for (let j = 0; j <= k; j++) { const a = a0 + (d * j) / k; out.push([P.x + R * Math.cos(a), P.y + R * Math.sin(a)]); }
    const [x0, y0] = outp, [x1, y1] = tan[i].p2, L = Math.hypot(x1 - x0, y1 - y0), m = Math.max(1, Math.ceil(L / step));
    for (let j = 1; j < m; j++) out.push([x0 + ((x1 - x0) * j) / m, y0 + ((y1 - y0) * j) / m]);
  }
  return out;
}
function ribbon(pts, z0, z1, th, mat, parent) {
  const pos = [], idx = [], n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    let tx = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const nx = ty, ny = -tx;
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

function part(reg, key, obj, explode = V(0, 0.8, 0), subs = []) {
  reg[key] = { obj, explode, subs };
  obj.userData.part = key;
  return obj;
}

/* ======================= ASSEMBLY 1 — Wheel Corner (13 fault parts) ======================= */
function buildCorner() {
  const root = new THREE.Group(), reg = {}, spin = [];
  const rot = group(root);
  spin.push({ obj: rot, axis: "x", speed: 1.6 });

  // Brake disc (vented rotor)
  const disc = group(rot, V(-0.42, 0, 0));
  mesh(cylX(1.38, 1.38, 0.06, 72), M.disc(), V(-0.06, 0, 0), disc);
  mesh(cylX(1.38, 1.38, 0.06, 72), M.disc(), V(0.06, 0, 0), disc);
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    mesh(new THREE.BoxGeometry(0.06, 0.5, 0.05), M.dark(), V(0, Math.cos(a) * 1.05, Math.sin(a) * 1.05), disc).rotation.x = -a;
  }
  mesh(latheX([[0, -0.3], [0.62, -0.3], [0.66, -0.25], [0.66, 0.02], [0.82, 0.08], [0, 0.08]], 56), M.disc(), V(0, 0, 0), disc);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    mesh(cylX(0.045, 0.045, 0.5, 14), M.chrome(), V(-0.48, Math.cos(a) * 0.42, Math.sin(a) * 0.42), disc);
  }
  part(reg, "disc", disc, V(-1.1, 0, 0));

  // Lug nuts (5 hex nuts on studs — for loose_lug)
  const lugG = group(rot, V(-0.98, 0, 0));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    mesh(cylX(0.09, 0.09, 0.18, 6), M.chrome(), V(0, Math.cos(a) * 0.42, Math.sin(a) * 0.42), lugG);
  }
  part(reg, "lugNuts", lugG, V(-1.2, 0, 0));

  // Translucent tire ghost ring (lights up solid orange for tire_cupping)
  const tireG = group(rot, V(-0.72, 0, 0));
  const tireMesh = mesh(new THREE.TorusGeometry(1.92, 0.36, 18, 56), M.tireGhost(), null, tireG);
  tireMesh.rotation.y = Math.PI / 2;
  tireMesh.scale.set(1, 1, 1.35);
  part(reg, "tire", tireG, V(-1.3, 0, 0));

  // Brake dust shield (thin backing plate directly behind disc)
  const shieldG = group(root, V(-0.22, 0, 0));
  const shieldGeo = latheX([[0.58, -0.02], [1.46, -0.02], [1.49, 0.04], [1.45, 0.05], [1.42, 0.01], [0.58, 0.01]], 56);
  mesh(shieldGeo, M.dark(), null, shieldG);
  part(reg, "dustShield", shieldG, V(-0.5, 0.5, -0.7));

  // Hub flange + Wheel bearing
  const hub = group(rot);
  mesh(latheX([[0, -0.4], [0.5, -0.4], [0.5, -0.32], [0.34, -0.28], [0.3, 0.2], [0, 0.2]], 48), M.steel(), null, hub);

  const bearing = group(root, V(0.12, 0, 0));
  mesh(latheX([[0.36, -0.16], [0.52, -0.16], [0.52, 0.16], [0.36, 0.16], [0.36, -0.16]], 48), M.chrome(), null, bearing);
  const inner = mesh(latheX([[0.2, -0.16], [0.3, -0.16], [0.3, 0.16], [0.2, 0.16], [0.2, -0.16]], 48), M.chrome(), null, bearing);
  const balls = group(bearing);
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; mesh(new THREE.SphereGeometry(0.055, 16, 12), M.chrome(), V(0, Math.cos(a) * 0.33, Math.sin(a) * 0.33), balls); }
  part(reg, "bearing", bearing, V(-1.6, 0.4, 0), [{ obj: inner, dir: V(-0.5, 0, 0) }, { obj: balls, dir: V(-0.25, 0, 0) }]);

  // Steering knuckle
  const kn = group(root);
  const s = new THREE.Shape();
  s.moveTo(-0.32, -1.08); s.quadraticCurveTo(0, -1.2, 0.3, -1.05); s.lineTo(0.56, -0.2); s.quadraticCurveTo(0.7, 0.2, 0.42, 0.62);
  s.lineTo(0.28, 1.15); s.lineTo(0.42, 1.38); s.lineTo(-0.1, 1.42); s.lineTo(-0.36, 0.7);
  s.quadraticCurveTo(-0.78, 0.25, -0.62, -0.3); s.lineTo(-1.15, -0.38); s.quadraticCurveTo(-1.25, -0.2, -1.12, -0.08); s.lineTo(-0.55, 0.05);
  s.quadraticCurveTo(-0.5, -0.6, -0.32, -1.08);
  const hole = new THREE.Path(); hole.absarc(0, 0, 0.53, 0, Math.PI * 2, true); s.holes.push(hole);
  const kg = new THREE.ExtrudeGeometry(s, { depth: 0.34, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 3, curveSegments: 24 });
  kg.rotateY(Math.PI / 2);
  mesh(kg, M.cast(), V(-0.05, 0, 0), kn);
  part(reg, "knuckle", kn, V(0, 0.6, 0));

  // Caliper + brake pads
  const calAng = 2.25;
  const calPos = (r) => V(-0.42, Math.cos(calAng) * r, -Math.sin(calAng) * r);
  const caliper = group(root, calPos(1.08));
  caliper.rotation.x = calAng;
  mesh(new RoundedBoxGeometry(0.62, 0.5, 0.95, 3, 0.12), M.blue(), V(0, 0.08, 0), caliper);
  mesh(cylX(0.2, 0.2, 0.3), M.blue(), V(0.32, 0.05, 0.22), caliper);
  mesh(cylX(0.2, 0.2, 0.3), M.blue(), V(0.32, 0.05, -0.22), caliper);
  part(reg, "caliper", caliper, V(0, 0.9, -0.9));
  const pads = group(caliper);
  const padL = mesh(new RoundedBoxGeometry(0.05, 0.42, 0.78, 2, 0.02), M.dark(), V(-0.12, -0.12, 0), pads);
  const padR = mesh(new RoundedBoxGeometry(0.05, 0.42, 0.78, 2, 0.02), M.dark(), V(0.12, -0.12, 0), pads);
  part(reg, "pads", pads, V(0, 0, 0), [{ obj: padL, dir: V(-0.9, 0.5, 0) }, { obj: padR, dir: V(0.9, 0.5, 0) }, { obj: caliper.children[0], dir: V(0, 0.9, 0) }]);

  // Strut: shock, spring, top mount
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

  // Lower control arm + ball joint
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

  // Tie rod
  const tie = group(root);
  const tA = V(0.15, -0.28, -1.12), tB = V(2.7, -0.22, -1.22);
  mesh(new THREE.SphereGeometry(0.12, 20, 14), M.chrome(), tA, tie);
  mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.24, 20), M.dark(), tA.clone().add(V(0.12, 0, 0)), tie);
  rod(tA.clone().add(V(0.2, 0, 0)), tB, 0.055, M.steel(), tie);
  mesh(bellows(0.1, 0.16, 0, 0.7, 6, 0.04), M.rubber(), tB, tie);
  part(reg, "tieRod", tie, V(0.3, 0.4, -0.7));

  // Sway bar + end link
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

  // Drive shaft: outer CV, boot, bar, inner boot, inner CV
  const outer = group(rot);
  const bell = mesh(latheX([[0, -0.1], [0.24, -0.1], [0.3, 0.05], [0.46, 0.28], [0.52, 0.5], [0.52, 0.78], [0.47, 0.8], [0.44, 0.52], [0.24, 0.3], [0, 0.3]], 56), M.steel(), V(0.38, 0, 0), outer);
  const stub = group(outer);
  mesh(cylX(0.14, 0.14, 0.75, 28), M.steel(), V(-0.05, 0, 0), stub);
  for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2; mesh(new THREE.BoxGeometry(0.55, 0.03, 0.03), M.steel(), V(-0.12, Math.cos(a) * 0.145, Math.sin(a) * 0.145), stub); }
  mesh(cylX(0.08, 0.08, 0.3, 16), M.steel(), V(-0.55, 0, 0), stub);
  const cage = group(outer, V(0.98, 0, 0));
  mesh(new THREE.TorusGeometry(0.37, 0.035, 10, 48), M.blue(), V(-0.12, 0, 0), cage).rotation.y = Math.PI / 2;
  mesh(new THREE.TorusGeometry(0.37, 0.035, 10, 48), M.blue(), V(0.12, 0, 0), cage).rotation.y = Math.PI / 2;
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + Math.PI / 6; mesh(new THREE.BoxGeometry(0.27, 0.07, 0.12), M.blue(), V(0, Math.cos(a) * 0.37, Math.sin(a) * 0.37), cage).rotation.x = -a; }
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
  mesh(cylX(0.12, 0.12, 0.05, 24), M.blue(), V(2.05, 0, 0), rot);
  mesh(cylX(0.5, 0.5, 0.06, 32), M.blue(), V(1.14, 0, 0), rot);
  part(reg, "shaft", shaft, V(0, -0.5, 0));
  const iBoot = mesh(bellows(0.13, 0.42, 3.9, 4.6, 5, 0.06), M.rubber(), null, rot);
  part(reg, "innerBoot", iBoot, V(0, 0, 0.6));
  const innerCV = group(rot);
  mesh(latheX([[0, 4.58], [0.46, 4.58], [0.48, 4.7], [0.48, 5.05], [0.3, 5.2], [0.17, 5.25], [0.17, 5.65], [0, 5.65]], 48), M.steel(), null, innerCV);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; mesh(new THREE.BoxGeometry(0.4, 0.14, 0.2), M.steel(), V(4.85, Math.cos(a) * 0.48, Math.sin(a) * 0.48), innerCV).rotation.x = -a; }
  part(reg, "innerCV", innerCV, V(0.7, 0.9, 0));

  return { root, reg, spin, view: { dir: V(-0.9, 0.55, 1.0), fit: 1.0 } };
}

/* ======================= ASSEMBLY 2 — Belt Drive & Cooling (7 fault parts) ======================= */
function buildBelt() {
  const root = new THREE.Group(), reg = {}, spin = [];
  const blk = mesh(new RoundedBoxGeometry(5.4, 4.6, 3.2, 4, 0.25), M.block(), V(0, -0.1, -1.95), root);
  mesh(new RoundedBoxGeometry(4.6, 0.6, 2.6, 3, 0.2), M.dark(), V(0, 2.45, -1.95), root);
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
  const ZB = 0.25;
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
  const crank = group(root); pulley(P.crank, crank, 6);
  mesh(cylZ(0.95, 0.3, 64), M.dark(), V(P.crank.x, P.crank.y, -0.15), crank);
  part(reg, "crankPulley", crank, V(0, -0.6, 1));

  const alt = group(root); pulley(P.alternator, alt, 6);
  const ab = group(alt, V(P.alternator.x, P.alternator.y, -0.5));
  mesh(cylZ(0.7, 0.8, 48), M.steel(), V(0, 0, -0.1), ab);
  for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; mesh(new THREE.BoxGeometry(0.05, 0.22, 0.3), M.dark(), V(Math.cos(a) * 0.6, Math.sin(a) * 0.6, 0.35), ab).rotation.z = a; }
  mesh(new THREE.BoxGeometry(0.4, 0.3, 0.3), M.dark(), V(0.6, 0.45, -0.2), ab);
  part(reg, "alternator", alt, V(1.4, 0.8, 1.2));

  const ac = group(root); pulley(P.ac, ac, 6);
  mesh(cylZ(0.62, 1.3, 48), M.steel(), V(P.ac.x, P.ac.y, -0.65), ac);
  mesh(cylZ(0.46, 0.08, 48), M.dark(), V(P.ac.x, P.ac.y, 0.5), ac);
  mesh(new THREE.BoxGeometry(0.5, 0.35, 0.5), M.dark(), V(P.ac.x + 0.55, P.ac.y + 0.4, -0.7), ac);
  part(reg, "ac", ac, V(1.4, -0.8, 1.2));

  const ps = group(root); pulley(P.psPump, ps, 5);
  mesh(cylZ(0.42, 0.9, 40), M.steel(), V(P.psPump.x, P.psPump.y, -0.45), ps);
  mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.55, 32), M.dark(), V(P.psPump.x - 0.35, P.psPump.y + 0.65, -0.55), ps);
  part(reg, "psPump", ps, V(-1.4, 0.8, 1.2));

  const wp = group(root); pulley(P.waterPump, wp, 5);
  mesh(cylZ(0.38, 0.5, 40), M.cast(), V(P.waterPump.x, P.waterPump.y, -0.25), wp);
  mesh(new RoundedBoxGeometry(0.9, 0.9, 0.2, 2, 0.08), M.cast(), V(P.waterPump.x, P.waterPump.y, -0.4), wp);
  part(reg, "waterPump", wp, V(0, 1.4, 1.2));

  const id = group(root); pulley({ ...P.idler }, id, 0);
  part(reg, "idler", id, V(0.6, 0.6, 1.2));

  const tn = group(root); pulley({ ...P.tensioner }, tn, 0);
  const piv = V(-1.5, -0.95, 0.05);
  beam(piv, V(P.tensioner.x, P.tensioner.y, 0.05), 0.32, 0.16, M.cast(), tn);
  mesh(cylZ(0.38, 0.3, 40), M.cast(), piv, tn);
  part(reg, "tensioner", tn, V(-1.4, -0.6, 1.2));

  const pts = beltPath(order.map((k) => P[k]));
  const beltG = group(root);
  ribbon(pts, ZB - 0.17, ZB + 0.17, 0.08, M.belt(), beltG);
  part(reg, "belt", beltG, V(0, 0, 1.3));

  // Cooling fan + clutch mounted slightly forward of radiator plane (subtle unless hot!)
  const fanG = group(root, V(0, 0.15, 1.55));
  const fanRot = group(fanG);
  mesh(cylZ(0.34, 0.22, 32), M.steel(), null, fanRot);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const blade = mesh(new RoundedBoxGeometry(0.28, 1.15, 0.04, 2, 0.015), M.tireGhost(), V(Math.cos(a) * 0.85, Math.sin(a) * 0.85, 0), fanRot);
    blade.rotation.z = a - Math.PI / 2;
    blade.rotation.y = 0.35;
  }
  const shroud = mesh(new THREE.TorusGeometry(1.55, 0.06, 10, 48), M.glass(), null, fanG);
  shroud.userData.nohot = true;
  spin.push({ obj: fanRot, axis: "z", speed: 3.4 });
  part(reg, "coolingFan", fanG, V(0, 0, 1.4));

  // Radiator core + coolant expansion tank (for overheating / radiator_boil)
  const radG = group(root, V(0, 0.25, 2.05));
  mesh(new RoundedBoxGeometry(3.4, 2.3, 0.2, 2, 0.05), M.glass(), null, radG);
  mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.18, 24), M.chrome(), V(1.3, 1.25, 0), radG);
  mesh(new RoundedBoxGeometry(0.65, 0.72, 0.52, 2, 0.08), M.steel(), V(-1.95, 0.7, -0.35), radG);
  part(reg, "radiator", radG, V(0, 0.7, 1.4));

  return { root, reg, spin, view: { dir: V(0.55, 0.35, 1.0), fit: 0.95 } };
}

/* ======================= ASSEMBLY 3 — Engine Internals, Air, Fuel & Starting (12 fault parts) ======================= */
function buildEngine() {
  const root = new THREE.Group(), reg = {}, spin = [], anim = [];
  const xs = [-1.8, -0.6, 0.6, 1.8], R = 0.45, L = 1.7;
  const blk = mesh(new RoundedBoxGeometry(5.0, 3.6, 2.2, 4, 0.2), M.glass(), V(0, 1.2, 0), root);
  mesh(new RoundedBoxGeometry(5.0, 1.2, 2.2, 3, 0.2), M.glass(), V(0, 3.7, 0), root);
  part(reg, "block", blk, V(0, 0, 0));

  // Crankshaft
  const crank = group(root);
  mesh(cylX(0.22, 0.22, 5.6, 32), M.steel(), V(0, 0, 0), crank);
  const pins = [0, Math.PI, Math.PI, 0];
  xs.forEach((x, i) => {
    const a = pins[i];
    for (const dx of [-0.3, 0.3]) {
      const w = mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.14, 32, 1, false, 0, Math.PI), M.dark(), V(x + dx, 0, 0), crank);
      w.rotation.z = Math.PI / 2; w.rotateY(a + Math.PI / 2);
    }
    mesh(cylX(0.17, 0.17, 0.48, 24), M.chrome(), V(x, Math.cos(a) * R, Math.sin(a) * R), crank);
  });
  spin.push({ obj: crank, axis: "x", speed: 2.2 });

  // Rods + Pistons
  const rods = [];
  xs.forEach((x, i) => {
    const rodG = group(root);
    mesh(cylX(0.26, 0.26, 0.3, 28), M.steel(), V(0, 0, 0), rodG);
    mesh(new RoundedBoxGeometry(0.18, L, 0.26, 2, 0.06), M.steel(), V(0, L / 2, 0), rodG);
    mesh(cylX(0.13, 0.13, 0.3, 20), M.steel(), V(0, L, 0), rodG);
    const piston = group(root);
    mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.6, 40), M.disc(), V(0, 0.15, 0), piston);
    for (const y of [0.33, 0.25, 0.17]) mesh(new THREE.TorusGeometry(0.5, 0.012, 6, 40), M.dark(), V(0, y, 0), piston).rotation.x = Math.PI / 2;
    rods.push({ rodG, piston, x, a0: pins[i] });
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
  part(reg, "rod", rods[1].rodG, V(0, 0, 1.4));
  part(reg, "piston", rods[2].piston, V(0, 1.2, 1.1));

  // Camshafts + Lifters
  const camY = 3.95;
  for (const z of [-0.45, 0.45]) {
    const cam = group(root, V(0, camY, z));
    mesh(cylX(0.1, 0.1, 5.4, 20), M.steel(), null, cam);
    xs.forEach((x, i) => {
      for (const dx of [-0.2, 0.2]) {
        const sh = new THREE.Shape(); sh.absellipse(0, 0.05, 0.17, 0.24, 0, Math.PI * 2, false, 0);
        const g = new THREE.ExtrudeGeometry(sh, { depth: 0.12, bevelEnabled: false, curveSegments: 24 }); g.translate(0, 0, -0.06); g.rotateY(Math.PI / 2);
        mesh(g, M.chrome(), V(x + dx, 0, 0), cam).rotation.x = i * 1.6 + (z > 0 ? 0.8 : 0);
      }
    });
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

  // Ignition coils + spark plugs (for misfire)
  const ignG = group(root, V(0, 4.45, 0));
  for (const x of xs) {
    mesh(new RoundedBoxGeometry(0.32, 0.22, 0.36, 2, 0.05), M.dark(), V(x, 0.16, 0), ignG);
    mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.72, 16), M.rubber(), V(x, -0.25, 0), ignG);
    mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.28, 12), M.chrome(), V(x, -0.65, 0), ignG);
  }
  part(reg, "ignition", ignG, V(0, 1.2, 0));

  // Fuel rail + injectors (for fuel_injector)
  const injG = group(root, V(0, 3.65, 1.32));
  mesh(cylX(0.09, 0.09, 4.5, 20), M.chrome(), V(0, 0.25, 0.12), injG);
  for (const x of xs) {
    const inj = mesh(new THREE.CylinderGeometry(0.08, 0.05, 0.52, 16), M.blue(), V(x, -0.02, 0), injG);
    inj.rotation.x = -0.35;
  }
  part(reg, "injectors", injG, V(0, 0.7, 1.1));

  // Intake manifold & vacuum hose (for vacuum_leak)
  const vacG = group(root, V(0, 2.75, 1.65));
  mesh(cylX(0.34, 0.34, 4.2, 24), M.dark(), V(0, 0, 0.2), vacG);
  for (const x of xs) {
    const c = new THREE.CatmullRomCurve3([V(x, 0.7, -0.45), V(x, 0.55, 0.18), V(x, 0.05, 0.2)]);
    mesh(new THREE.TubeGeometry(c, 20, 0.14, 12), M.dark(), null, vacG);
  }
  const vh = new THREE.CatmullRomCurve3([V(-2.1, 0, 0.2), V(-2.55, 0.2, 0.55), V(-2.3, 0.75, 0.65)]);
  mesh(new THREE.TubeGeometry(vh, 24, 0.06, 10), M.rubber(), null, vacG);
  part(reg, "vacuum", vacG, V(0, 0.4, 1.3));

  // Turbocharger snail assembly on exhaust side (for turbo_fault)
  const turboG = group(root, V(0.3, 2.4, -1.75));
  mesh(new THREE.TorusGeometry(0.45, 0.19, 16, 36), M.steel(), V(-0.22, 0, 0), turboG).rotation.y = Math.PI / 2;
  mesh(new THREE.TorusGeometry(0.4, 0.17, 16, 36), M.cast(), V(0.28, 0, 0), turboG).rotation.y = Math.PI / 2;
  mesh(cylX(0.18, 0.18, 0.55, 24), M.dark(), V(0.03, 0, 0), turboG);
  const chargeP = new THREE.CatmullRomCurve3([V(-0.22, 0.45, 0), V(-0.22, 1.05, -0.1), V(-0.8, 1.1, 0.4)]);
  mesh(new THREE.TubeGeometry(chargeP, 24, 0.13, 14), M.chrome(), null, turboG);
  part(reg, "turbo", turboG, V(0, 0.8, -1.2));

  // Timing chain at front
  const tc = group(root, V(-2.75, 0, 0));
  tc.rotation.y = -Math.PI / 2;
  const cpts = beltPath([{ x: 0, y: 0, r: 0.36 }, { x: -0.62, y: camY, r: 0.48 }, { x: 0.62, y: camY, r: 0.48 }]);
  const links = group(tc);
  for (let i = 0; i < cpts.length; i += 2) {
    const [x, y] = cpts[i], [x2, y2] = cpts[(i + 1) % cpts.length];
    mesh(new THREE.BoxGeometry(0.1, 0.05, 0.14), M.chrome(), V(x, y, 0), links).rotation.z = Math.atan2(y2 - y, x2 - x);
  }
  for (const s of [{ x: 0, y: 0, r: 0.33 }, { x: -0.62, y: camY, r: 0.45 }, { x: 0.62, y: camY, r: 0.45 }]) mesh(cylZ(s.r, 0.1, 30), M.steel(), V(s.x, s.y, 0), tc);
  const guide = new THREE.CatmullRomCurve3([V(-0.95, 0.6, 0.05), V(-1.15, 2.0, 0.05), V(-1.05, 3.4, 0.05)]);
  mesh(new THREE.TubeGeometry(guide, 30, 0.06, 8), M.dark(), null, tc);
  mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), M.dark(), V(-1.35, 1.6, 0.05), tc);
  part(reg, "chain", tc, V(-1.2, 0, 0));

  // Flywheel + Starter + 12V Battery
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

  const batG = group(root, V(3.6, 1.4, 1.55));
  mesh(new RoundedBoxGeometry(1.15, 0.95, 0.85, 3, 0.06), M.rubber(), null, batG);
  mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.18, 16), M.copper(), V(-0.32, 0.54, 0.22), batG);
  mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.18, 16), M.chrome(), V(0.32, 0.54, 0.22), batG);
  part(reg, "battery", batG, V(0.9, 0.8, 0.8));

  // Engine mount
  const em = group(root, V(-1.2, 0.7, 1.45));
  mesh(new RoundedBoxGeometry(0.8, 0.5, 0.2, 2, 0.05), M.dark(), V(0, 0, -0.2), em);
  mesh(cylZ(0.32, 0.4, 32), M.rubber(), V(0, 0, 0.12), em);
  mesh(new RoundedBoxGeometry(1.0, 0.25, 0.6, 2, 0.05), M.dark(), V(0, -0.38, 0.4), em);
  part(reg, "engMount", em, V(0, 0.5, 1.1));

  return { root, reg, spin, anim, view: { dir: V(-0.85, 0.45, 1.0), fit: 1.0 } };
}

/* ======================= ASSEMBLY 4 — Exhaust (4 fault parts) ======================= */
function buildExhaust() {
  const root = new THREE.Group(), reg = {}, spin = [];
  const head = mesh(new RoundedBoxGeometry(4.6, 1.4, 2.0, 3, 0.2), M.glass(), V(0, 0.2, -1.05), root);
  part(reg, "head", head, V(0, 0, 0));
  const ports = [-1.5, -0.5, 0.5, 1.5];
  const gs = new THREE.Shape(); gs.moveTo(-2.0, -0.35); gs.lineTo(2.0, -0.35); gs.lineTo(2.0, 0.35); gs.lineTo(-2.0, 0.35); gs.closePath();
  for (const x of ports) { const h = new THREE.Path(); h.absarc(x, 0, 0.2, 0, Math.PI * 2, true); gs.holes.push(h); }
  const gasket = mesh(new THREE.ExtrudeGeometry(gs, { depth: 0.04, bevelEnabled: false, curveSegments: 20 }), M.chrome(), V(0, 0.15, 0), root);
  part(reg, "gasket", gasket, V(0, 0.2, 1.4));
  const man = group(root);
  const col = V(0.3, -1.4, 1.2);
  for (const x of ports) {
    const c = new THREE.CatmullRomCurve3([V(x, 0.15, 0.05), V(x, 0.1, 0.6), V(x * 0.6 + 0.1, -0.6, 1.1), col]);
    mesh(new THREE.TubeGeometry(c, 40, 0.17, 16), M.steel(), null, man);
  }
  mesh(new THREE.BoxGeometry(4.0, 0.7, 0.08), M.dark(), V(0, 0.15, 0.1), man);
  part(reg, "manifold", man, V(0, 0, 0.8));
  const pipe = (pts, r, parent) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, r, 16), M.steel(), null, parent);
  const down = group(root); pipe([col, V(0.35, -1.9, 1.8), V(0.4, -2.1, 2.6)], 0.17, down);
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
  for (const z of [5.0, 8.2]) rod(V(0.5, -1.9, z), V(0.5, -1.2, z), 0.05, M.rubber(), root);
  return { root, reg, spin, view: { dir: V(1.0, 0.5, 0.35), fit: 0.85 } };
}

/* ======================= ASSEMBLY 5 — Drivetrain (Gearbox, Clutch, Driveshaft U-Joint, Differential) ======================= */
function buildDrivetrain() {
  const root = new THREE.Group(), reg = {}, spin = [];

  // Clutch & release bearing (front of gearbox)
  const clutchG = group(root, V(-3.6, 0, 0));
  const clRot = group(clutchG);
  mesh(cylX(1.05, 1.05, 0.16, 48), M.disc(), V(-0.2, 0, 0), clRot);
  mesh(cylX(0.95, 0.82, 0.24, 48), M.blue(), V(0.05, 0, 0), clRot);
  const relBear = mesh(latheX([[0.22, 0.24], [0.42, 0.24], [0.42, 0.45], [0.22, 0.45], [0.22, 0.24]], 36), M.chrome(), null, clutchG);
  spin.push({ obj: clRot, axis: "x", speed: 2.2 });
  part(reg, "clutch", clutchG, V(-0.9, 0.9, 0), [{ obj: relBear, dir: V(0.5, 0.4, 0) }]);

  // Transmission Gearbox
  const gbG = group(root, V(-1.8, 0, 0));
  mesh(latheX([[0.45, -1.2], [1.15, -1.2], [0.95, -0.4], [0.72, 0.9], [0.42, 1.45], [0.28, 1.45]], 40), M.cast(), null, gbG);
  for (let i = 0; i < 6; i++) mesh(new THREE.BoxGeometry(1.4, 0.06, 0.08), M.steel(), V(0.1, Math.cos((i / 6) * Math.PI * 2) * 0.78, Math.sin((i / 6) * Math.PI * 2) * 0.78), gbG);
  mesh(new RoundedBoxGeometry(1.3, 0.32, 0.95, 2, 0.06), M.dark(), V(0.05, -0.78, 0), gbG); // pan
  part(reg, "gearbox", gbG, V(0, 1.0, 0.6));

  // 4x4 Transfer Case attached to rear of gearbox (علبة الدبل)
  const tcG = group(root, V(-0.15, -0.22, 0.45));
  mesh(new RoundedBoxGeometry(0.95, 0.85, 0.78, 3, 0.14), M.cast(), null, tcG);
  mesh(cylX(0.24, 0.24, 0.65, 24), M.steel(), V(-0.55, -0.18, 0.22), tcG);
  part(reg, "transferCase", tcG, V(0, -0.8, 1.1));

  // Driveshaft + U-Joints + Center Support Bearing
  const dsRot = group(root);
  spin.push({ obj: dsRot, axis: "x", speed: 2.8 });
  const uG = group(dsRot);
  mesh(cylX(0.16, 0.16, 3.6, 28), M.steel(), V(1.6, 0, 0), uG);
  // Front & rear universal joint spiders (الصليب)
  for (const ux of [-0.25, 3.45]) {
    mesh(cylX(0.28, 0.28, 0.24, 16), M.dark(), V(ux, 0, 0), uG);
    mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.56, 14), M.chrome(), V(ux, 0, 0), uG);
    mesh(cylZ(0.08, 0.56, 14), M.chrome(), V(ux, 0, 0), uG);
  }
  // Center support bearing ring (static)
  const csb = group(root, V(1.6, 0, 0));
  mesh(new THREE.TorusGeometry(0.32, 0.09, 14, 32), M.rubber(), null, csb).rotation.y = Math.PI / 2;
  mesh(new RoundedBoxGeometry(0.16, 0.28, 1.1, 2, 0.04), M.dark(), V(0, 0.32, 0), csb);
  part(reg, "ujoint", uG, V(0, 0.95, 0.7));

  // Rear Differential (الدفرنس / الكارونة) + Axle tubes
  const diffG = group(root, V(4.25, 0, 0));
  mesh(new THREE.SphereGeometry(0.78, 36, 28), M.cast(), null, diffG);
  mesh(cylX(0.38, 0.28, 0.85, 32), M.cast(), V(-0.65, 0, 0), diffG); // pinion nose
  mesh(cylZ(0.22, 4.4, 28), M.dark(), V(0, 0, 0), diffG); // axle housing tubes
  mesh(cylZ(0.62, 0.16, 36), M.disc(), V(0, 0, -2.2), diffG);
  mesh(cylZ(0.62, 0.16, 36), M.disc(), V(0, 0, 2.2), diffG);
  part(reg, "diff", diffG, V(0.8, 0.8, 0));

  return { root, reg, spin, view: { dir: V(0.4, 0.55, 1.0), fit: 0.95 } };
}

/* ======================= ASSEMBLY 6 — Cabin, Fuel Tank, Brake Booster & Door Seal ======================= */
function buildCabin() {
  const root = new THREE.Group(), reg = {}, spin = [];
  // Translucent cabin shell + floor + dashboard
  const shell = mesh(new RoundedBoxGeometry(6.4, 2.6, 3.2, 4, 0.22), M.glass(), V(0, 1.1, 0), root);
  part(reg, "shell", shell, V(0, 0, 0));
  mesh(new RoundedBoxGeometry(6.2, 0.12, 3.0, 2, 0.04), M.block(), V(0, -0.15, 0), root);
  // Dashboard beam
  mesh(new RoundedBoxGeometry(0.95, 0.85, 2.85, 3, 0.12), M.dark(), V(2.1, 1.05, 0), root);
  // Steering column & steering wheel (left-hand drive: z = -0.75)
  const scG = group(root, V(1.75, 1.15, -0.72));
  const sw = mesh(new THREE.TorusGeometry(0.32, 0.045, 12, 32), M.rubber(), V(-0.25, 0.1, 0), scG);
  sw.rotation.y = Math.PI / 2; sw.rotation.z = -0.3;
  const colShaft = mesh(cylX(0.065, 0.065, 1.05, 18), M.steel(), V(0.25, -0.1, 0), scG);
  colShaft.rotation.z = -0.28;
  part(reg, "steeringCol", scG, V(-0.7, 0.8, -0.7));

  // Center-dash HVAC Blend Door Actuator (دينمو قسام هواء المكيف)
  const actG = group(root, V(2.05, 0.95, 0.05));
  mesh(new RoundedBoxGeometry(0.45, 0.42, 0.55, 2, 0.06), M.blue(), null, actG);
  mesh(cylZ(0.14, 0.14, 24), M.chrome(), V(-0.12, 0.12, 0.3), actG);
  part(reg, "blendActuator", actG, V(0.4, 0.95, 0.3));

  // Windshield Wiper assembly on front cowl
  const wpG = group(root, V(2.55, 1.55, 0));
  mesh(cylZ(0.045, 2.2, 16), M.dark(), null, wpG);
  mesh(new THREE.BoxGeometry(0.05, 0.05, 0.95), M.rubber(), V(0.06, 0.08, -0.55), wpG);
  mesh(new THREE.BoxGeometry(0.05, 0.05, 0.95), M.rubber(), V(0.06, 0.08, 0.55), wpG);
  part(reg, "wiper", wpG, V(0.8, 0.9, 0));

  // Sunroof glass & track panel on cabin roof
  const srG = group(root, V(0.35, 2.42, 0));
  mesh(new RoundedBoxGeometry(1.75, 0.09, 1.65, 2, 0.03), M.blue(), null, srG);
  part(reg, "sunroof", srG, V(0, 1.1, 0));

  // HVAC Cabin Blower Motor behind passenger dashboard (z = +0.75)
  const blG = group(root, V(2.15, 0.55, 0.82));
  const blFan = group(blG);
  mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.42, 32, 1, true), M.blue(), null, blFan);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    mesh(new THREE.BoxGeometry(0.03, 0.38, 0.09), M.chrome(), V(Math.cos(a) * 0.34, 0, Math.sin(a) * 0.34), blFan).rotation.y = -a;
  }
  mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.25, 24), M.dark(), V(0, -0.3, 0), blG);
  spin.push({ obj: blFan, axis: "y", speed: 4.5 });
  part(reg, "blower", blG, V(0.5, 0.8, 1.1));

  // Brake Booster & Master Cylinder on driver firewall (z = -0.72)
  const bstG = group(root, V(2.85, 0.72, -0.72));
  mesh(cylX(0.48, 0.48, 0.34, 40), M.dark(), null, bstG);
  mesh(cylX(0.14, 0.14, 0.65, 24), M.steel(), V(0.45, 0, 0), bstG);
  mesh(new RoundedBoxGeometry(0.38, 0.34, 0.26, 2, 0.05), M.chrome(), V(0.48, 0.28, 0), bstG);
  part(reg, "booster", bstG, V(1.0, 0.7, -0.7));

  // Rear In-Tank Electric Fuel Pump (under rear seat, x = -2.1)
  const fpG = group(root, V(-2.05, 0.05, 0.1));
  const tank = mesh(new RoundedBoxGeometry(1.5, 0.55, 2.0, 3, 0.12), M.glass(), V(0, -0.25, 0), fpG);
  tank.userData.nohot = true;
  mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.1, 32), M.chrome(), V(0, 0.06, 0), fpG);
  mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.45, 24), M.steel(), V(0, -0.22, 0), fpG);
  part(reg, "fuelPump", fpG, V(-0.6, 1.1, 0));

  // Door Weatherstrip Rubber Seal (driver door outline, z = -1.52)
  const dsG = group(root, V(0.3, 1.05, -1.52));
  const doorCurve = new THREE.CatmullRomCurve3([
    V(1.1, -0.95, 0), V(1.15, 0.1, 0), V(0.45, 1.05, 0), V(-0.95, 1.05, 0), V(-1.05, -0.95, 0),
  ], true);
  mesh(new THREE.TubeGeometry(doorCurve, 64, 0.065, 12, true), M.rubber(), null, dsG);
  part(reg, "doorSeal", dsG, V(0, 0.4, -1.0));

  return { root, reg, spin, view: { dir: V(0.6, 0.55, -1.0), fit: 0.95 } };
}

/* ======================= Realistic 3D Car + Detailed X-Ray Mechanical Chassis ======================= */
let _carGlbPromise = null;
function loadCarGlb() {
  if (!_carGlbPromise) {
    const draco = new DRACOLoader();
    draco.setDecoderPath("https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/");
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    _carGlbPromise = new Promise((resolve, reject) => {
      loader.load(
        "./models/car.glb?v=8",
        (gltf) => resolve(gltf.scene),
        undefined,
        (err) => { _carGlbPromise = null; reject(err); },
      );
    });
  }
  return _carGlbPromise;
}

function makeCarMaterials(xray = true) {
  return {
    car_body_paint: xray
      ? new THREE.MeshPhysicalMaterial({
          color: 0xb6c7dc, metalness: 0.42, roughness: 0.16,
          clearcoat: 1.0, clearcoatRoughness: 0.08,
          transparent: true, opacity: 0.46, depthWrite: false, side: THREE.FrontSide,
        })
      : new THREE.MeshPhysicalMaterial({
          color: 0xc8d5e5, metalness: 0.62, roughness: 0.16,
          clearcoat: 1.0, clearcoatRoughness: 0.06,
        }),
    car_body_accent: xray
      ? new THREE.MeshPhysicalMaterial({
          color: 0x1e2838, metalness: 0.35, roughness: 0.25, clearcoat: 0.7,
          transparent: true, opacity: 0.62, depthWrite: false,
        })
      : new THREE.MeshPhysicalMaterial({
          color: 0x161d29, metalness: 0.4, roughness: 0.24, clearcoat: 0.8,
        }),
    car_glass: new THREE.MeshPhysicalMaterial({
      color: 0x18283e, metalness: 0.1, roughness: 0.06, clearcoat: 1.0,
      transparent: true, opacity: xray ? 0.34 : 0.56, depthWrite: false,
    }),
    car_trim: new THREE.MeshPhysicalMaterial({
      color: 0x1a202c, metalness: 0.2, roughness: 0.48,
      transparent: xray, opacity: xray ? 0.78 : 1.0,
    }),
    car_headlight: new THREE.MeshPhysicalMaterial({
      color: 0xffffff, emissive: 0xdff2ff, emissiveIntensity: 1.9, roughness: 0.08, clearcoat: 1.0,
    }),
    car_taillight: new THREE.MeshPhysicalMaterial({
      color: 0xe61919, emissive: 0xff2218, emissiveIntensity: 2.2, roughness: 0.1, clearcoat: 1.0,
    }),
    car_tires: new THREE.MeshPhysicalMaterial({ color: 0x171a20, metalness: 0.02, roughness: 0.82 }),
    car_rims: new THREE.MeshPhysicalMaterial({ color: 0xcdd6e2, metalness: 0.92, roughness: 0.18, clearcoat: 0.4 }),
    car_brake_disc: new THREE.MeshPhysicalMaterial({ color: 0xb8c1cc, metalness: 0.88, roughness: 0.28 }),
    car_brake_caliper: new THREE.MeshPhysicalMaterial({ color: 0xe0281e, metalness: 0.35, roughness: 0.3, clearcoat: 0.6 }),
    car_interior: new THREE.MeshPhysicalMaterial({
      color: 0x222834, metalness: 0.06, roughness: 0.68,
      transparent: xray, opacity: xray ? 0.45 : 1.0, depthWrite: !xray,
    }),
    car_seats: new THREE.MeshPhysicalMaterial({
      color: 0x2a3140, metalness: 0.05, roughness: 0.62,
      transparent: xray, opacity: xray ? 0.52 : 1.0, depthWrite: !xray,
    }),
  };
}

// Detailed mechanical chassis mounted inside the real 3D car body (aligned to exact measured coordinates!)
function buildCarInternals() {
  const g = new THREE.Group();

  // 1) Detailed Front Engine Block + Valve Cover + 4 Intake Runners + Front Pulleys + Radiator (x = 1.35..2.12)
  const eng = group(g, V(1.62, 0.44, 0));
  mesh(new RoundedBoxGeometry(0.66, 0.42, 0.54, 3, 0.05), M.cast(), V(0, 0, 0), eng);
  mesh(new RoundedBoxGeometry(0.62, 0.12, 0.44, 2, 0.03), M.dark(), V(0, 0.26, 0), eng); // valve cover
  for (let i = 0; i < 4; i++) {
    const px = -0.21 + i * 0.14;
    mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.22, 14), M.steel(), V(px, 0.26, 0.24), eng).rotation.x = 0.6;
  }
  // Front accessory pulleys + serpentine belt loop
  for (const [py, pz, pr] of [[-0.08, 0, 0.09], [0.1, -0.15, 0.06], [0.1, 0.15, 0.065], [-0.05, 0.18, 0.065]]) {
    mesh(cylX(pr, pr, 0.045, 24), M.chrome(), V(0.36, py, pz), eng);
  }
  // Front radiator core
  mesh(new RoundedBoxGeometry(0.07, 0.36, 0.88, 2, 0.02), M.steel(), V(0.50, -0.02, 0), eng);

  // 2) Transmission Gearbox + Center Driveshaft + Rear Differential (x = 0.92 -> -1.71)
  mesh(cylX(0.16, 0.24, 0.56, 24), M.cast(), V(0.95, 0.34, 0), g);
  rod(V(0.68, 0.32, 0), V(-1.62, 0.36, 0), 0.042, M.steel(), g);
  mesh(new THREE.SphereGeometry(0.16, 22, 18), M.cast(), V(-1.71, 0.40, 0), g); // rear diff

  // 3) Front & Rear Axles + Suspension Struts & Coil Springs (exact wheel centers: FL/FR x=1.37, RL/RR x=-1.71)
  rod(V(1.37, 0.42, -0.98), V(1.37, 0.42, 0.98), 0.036, M.steel(), g);
  rod(V(-1.71, 0.42, -0.98), V(-1.71, 0.42, 0.98), 0.040, M.steel(), g);
  for (const [sx, sz] of [[1.37, -0.84], [1.37, 0.84], [-1.71, -0.84], [-1.71, 0.84]]) {
    mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.38, 16), M.blue(), V(sx, 0.58, sz), g);
    mesh(new THREE.TorusGeometry(0.065, 0.015, 8, 20), M.dark(), V(sx, 0.62, sz), g).rotation.x = Math.PI / 2;
  }

  // 4) Full Stainless Exhaust System (Manifold -> Catalytic Converter -> Mid Pipe -> Rear Muffler -> Twin Tips)
  const exhCurve = new THREE.CatmullRomCurve3([
    V(1.42, 0.34, 0.24), V(0.82, 0.22, 0.26), V(-0.15, 0.21, 0.24), V(-1.35, 0.24, 0.28), V(-2.08, 0.28, 0.34),
  ]);
  mesh(new THREE.TubeGeometry(exhCurve, 44, 0.034, 10), M.steel(), null, g);
  mesh(cylX(0.085, 0.085, 0.36, 20), M.chrome(), V(0.18, 0.21, 0.25), g); // catalytic converter
  mesh(new RoundedBoxGeometry(0.46, 0.16, 0.26, 2, 0.05), M.steel(), V(-1.82, 0.27, 0.32), g); // rear muffler
  mesh(cylX(0.042, 0.042, 0.18, 16), M.chrome(), V(-2.14, 0.28, 0.34), g);

  // 5) Under-seat Fuel Tank (x = -1.05)
  mesh(new RoundedBoxGeometry(0.55, 0.16, 0.85, 2, 0.04), M.dark(), V(-1.05, 0.26, -0.10), g);

  return g;
}

function buildCar(xray = true) {
  const root = new THREE.Group();
  const internals = buildCarInternals();
  root.add(internals);

  const shellHolder = new THREE.Group();
  root.add(shellHolder);

  const applyMode = (isXray) => {
    const mats = makeCarMaterials(isXray);
    shellHolder.traverse((m) => {
      if (!m.isMesh) return;
      const key = m.userData.carPart || m.name;
      if (mats[key]) m.material = mats[key];
      m.castShadow = !isXray || ["car_tires", "car_rims", "car_body_accent"].includes(key);
      m.receiveShadow = true;
    });
    internals.visible = isXray;
  };

  loadCarGlb().then((tpl) => {
    const clone = tpl.clone(true);
    clone.traverse((m) => {
      if (m.isMesh) m.userData.carPart = m.name;
    });
    shellHolder.add(clone);
    applyMode(root.userData.xray ?? xray);
  }).catch((e) => {
    console.warn("GLB car fallback:", e);
    // Clean fallback silhouette if offline
    const fb = mesh(new RoundedBoxGeometry(4.6, 0.9, 1.9, 4, 0.22), M.glass(), V(0, 0.65, 0), shellHolder);
    fb.userData.carPart = "car_body_paint";
  });

  root.userData.xray = xray;
  const spots = {
    front_left:  V(1.37, 0.42, -1.08),
    front_right: V(1.37, 0.42,  1.08),
    rear_left:   V(-1.71, 0.42, -1.09),
    rear_right:  V(-1.71, 0.42,  1.09),
    engine:      V(1.62, 0.56,  0),
    under:       V(0.05, 0.28,  0),
    rear_under:  V(-1.82, 0.34, 0.12),
    cabin:       V(0.18, 0.72, -0.22),
  };
  return { root, spots, applyMode };
}

function glowTex() {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d"), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,170,60,1)"); g.addColorStop(0.25, "rgba(255,120,30,.75)"); g.addColorStop(1, "rgba(255,90,0,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

const BUILDERS = {
  corner: buildCorner,
  belt: buildBelt,
  engine: buildEngine,
  exhaust: buildExhaust,
  drivetrain: buildDrivetrain,
  cabin: buildCabin,
};

export class Stage {
  constructor(canvas, labelEl, lineEl) {
    this.canvas = canvas; this.labelEl = labelEl; this.lineEl = lineEl;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.08;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeef1f5);
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.05, 200);
    const sun = new THREE.DirectionalLight(0xffffff, 1.65);
    sun.position.set(4, 9, 6); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 0.5, far: 40 }); sun.shadow.bias = -0.0005;
    this.scene.add(sun, new THREE.HemisphereLight(0xffffff, 0xc8d2de, 0.6));
    this.sun = sun;
    const rim = new THREE.DirectionalLight(0xd8e8ff, 0.75);
    rim.position.set(-6, 5, -5);
    this.scene.add(rim);
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.18 }));
    this.floor.rotation.x = -Math.PI / 2; this.floor.receiveShadow = true; this.scene.add(this.floor);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, rotateSpeed: 0.7, maxPolarAngle: Math.PI * 0.49 });
    this.controls.addEventListener("start", () => { this.userTouched = performance.now(); this.camAnim = null; });
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), blending: THREE.NormalBlending, depthWrite: false, depthTest: false, transparent: true }));
    this.glow.visible = false; this.scene.add(this.glow);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), new THREE.MeshBasicMaterial({ color: 0xff6a1c, transparent: true, depthTest: false, side: THREE.DoubleSide }));
    this.ring.visible = false; this.scene.add(this.ring);
    this.pulse = 0; this.mode = "assembled"; this.explodeT = 0; this.explodeTarget = 0; this.crankA = 0; this.spinOn = true; this.xrayOn = true;
    loadCarGlb().catch(() => {}); // Preload realistic 3D car silently in background!
    this.clock = new THREE.Clock();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    const loop = () => { requestAnimationFrame(loop); this.tick(); };
    loop();
  }
  resize() {
    const p = this.canvas.parentElement, w = p.clientWidth, h = p.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  clear() {
    for (const o of [this.asm?.root, this.car?.root]) if (o) this.scene.remove(o);
    this.asm = null; this.car = null; this.hotKey = null; this.glow.visible = false; this.ring.visible = false;
    this.labelEl.hidden = true; this.lineEl.style.opacity = 0;
  }
  bounds(obj) { const b = new THREE.Box3().setFromObject(obj); return { c: b.getCenter(V()), r: b.getSize(V()).length() / 2, b }; }
  fitTo(center, radius, dir, dur = 1.5) {
    const fov = (this.camera.fov * Math.PI) / 180, asp = Math.min(1, this.camera.aspect);
    const dist = (radius / Math.tan(fov / 2)) / Math.max(0.6, asp) * 0.6;
    const to = center.clone().add(dir.clone().normalize().multiplyScalar(dist));
    this.camAnim = { t: 0, dur, fromP: this.camera.position.clone(), fromT: this.controls.target.clone(), toP: to, toT: center.clone() };
    this.controls.minDistance = dist * 0.25; this.controls.maxDistance = dist * 2.5;
  }
  showCar(spot) {
    this.clear();
    this.car = buildCar(this.xrayOn); this.scene.add(this.car.root);
    this.floor.position.y = 0;
    const p = this.car.spots[spot] || this.car.spots.engine;
    this.glow.position.copy(p); this.glow.scale.setScalar(1.05); this.glow.visible = true;
    this.ring.position.copy(p); this.ring.rotation.x = -Math.PI / 2; this.ring.visible = true; this.ringBase = 0.24;
    const sideZ = p.z > 0.2 ? 1.45 : -1.45;
    const fitR = this.camera.aspect < 0.95 ? 3.85 : 2.85;
    this.camera.position.set(5.4, 2.8, sideZ * 4.2); this.controls.target.set(0, 0.52, 0);
    this.fitTo(V(0, 0.52, 0), fitR, V(1.35, 0.58, sideZ), 1.6);
    this.carSpot = p;
  }
  setXray(on) {
    this.xrayOn = !!on;
    if (this.car) {
      this.car.root.userData.xray = this.xrayOn;
      this.car.applyMode(this.xrayOn);
    }
  }
  zoomToSpot(dur = 1.0) { if (this.carSpot) this.fitTo(this.carSpot, 1.3, this.camera.position.clone().sub(this.carSpot), dur); }
  showAssembly(asmName, hotKey, side) {
    this.clear();
    const builder = BUILDERS[asmName] || BUILDERS.engine;
    this.asm = builder(); this.asmName = asmName;
    if (asmName === "corner" && (side === "front_right" || side === "rear_right")) this.asm.root.scale.z = -1;
    this.scene.add(this.asm.root);
    const { b, c, r } = this.bounds(this.asm.root);
    this.floor.position.y = b.min.y - 0.02;
    this.center = c; this.radius = r;
    this.setHot(hotKey);
    this.mode = "assembled"; this.explodeT = 0; this.explodeTarget = 0;
    for (const p of Object.values(this.asm.reg)) { p.home = p.obj.position.clone(); for (const s of p.subs) s.home = s.obj.position.clone(); }
    const d = this.asm.view.dir.clone(); if (this.asm.root.scale.z < 0) d.z *= -1;
    this.camera.position.copy(c.clone().add(d.clone().normalize().multiplyScalar(r * 6.5)));
    this.controls.target.copy(c);
    this.fitTo(c, r * this.asm.view.fit, d, 1.6);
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
  setMode(mode) {
    this.mode = mode; this.explodeTarget = mode === "isolate" ? 1 : 0;
    const p = this.asm?.reg[this.hotKey];
    if (!p) return;
    if (mode === "isolate") {
      const w = new THREE.Box3().setFromObject(p.obj);
      const c = w.getCenter(V()).add(this.worldExplode(p));
      const r = Math.max(1.15, w.getSize(V()).length() * 0.85);
      this.fitTo(c, r, this.camera.position.clone().sub(this.controls.target), 1.2);
    } else this.fitTo(this.center, this.radius * this.asm.view.fit, this.camera.position.clone().sub(this.controls.target), 1.2);
  }
  worldExplode(p) { const v = p.explode.clone(); if (this.asm.root.scale.z < 0) v.z *= -1; return v; }
  reset() { if (this.asm) { this.setMode("assembled"); this.fitTo(this.center, this.radius * this.asm.view.fit, this.viewDir, 1.3); } }
  hit(strength = 1) { this.pulse = Math.min(1.6, this.pulse + strength); }
  hotAnchor() {
    if (!this.asm || !this.hotKey || !this.asm.reg[this.hotKey]) return null;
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
      const off = this.camera.position.clone().sub(this.controls.target);
      off.applyAxisAngle(V(0, 1, 0), dt * 0.12);
      this.camera.position.copy(this.controls.target.clone().add(off));
    }
    this.controls.update();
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
          } else { m.material = base; m.castShadow = !base.transparent; }
        });
      }
      this.wasIso = iso;
      const spd = this.spinOn ? 1 : 0;
      this.crankA += dt * 2.2 * spd;
      for (const s of this.asm.spin) if (!(e > 0.5 && s.obj === this.asm.reg[this.hotKey]?.obj)) s.obj.rotation[s.axis] += dt * s.speed * spd * (1 - e * 0.85);
      if (this.asm.anim) for (const f of this.asm.anim) f(t, this.crankA);
      const a = this.hotAnchor();
      if (a) { this.glow.position.copy(a); const sc = (this.radius || 3) * 0.2 * (1 - e * 0.5); this.glow.scale.setScalar(sc * (0.7 + this.pulse * 0.8 + Math.sin(t * 3) * 0.05)); this.glow.material.opacity = 0.14 + this.pulse * 0.55; }
      const hm = this.asm.reg[this.hotKey];
      if (hm) hm.obj.traverse((m) => { if (m.isMesh && m.material.emissive && m.material !== m.userData.base) m.material.emissiveIntensity = 0.18 + this.pulse * 0.9 + Math.sin(t * 3) * 0.06; });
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
    if (!W || !H) return;
    const x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
    this.labelEl.hidden = false;
    const lw = this.labelEl.offsetWidth, lh = this.labelEl.offsetHeight;
    const lx = Math.min(W - lw - 10, Math.max(10, x + (x < W * 0.55 ? 40 : -lw - 40)));
    const ly = Math.min(H - lh - 10, Math.max(10, y - H * 0.22));
    this.labelEl.style.transform = `translate(${lx}px, ${ly}px)`;
    const ax = lx + lw / 2, ay = ly + lh;
    this.lineEl.setAttribute("viewBox", `0 0 ${W} ${H}`);
    this.lineEl.innerHTML = `<line x1="${ax}" y1="${ay}" x2="${x}" y2="${y}" stroke="#e5352b" stroke-width="1.5"/><circle cx="${x}" cy="${y}" r="5" fill="none" stroke="#e5352b" stroke-width="1.7"/><circle cx="${x}" cy="${y}" r="2" fill="#e5352b"/>`;
    this.lineEl.style.opacity = 1;
  }
  snapshot() { return this.canvas.toDataURL("image/jpeg", 0.92); }
}
