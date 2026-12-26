/**
 * Generic 5'7" surfer for scale: one continuous sculpted body (not stacked primitives).
 * A posed skeleton is wrapped in a smooth-blended distance field and skinned with surface nets,
 * so shoulders, hips and knees flow together like a real figure in a wetsuit.
 *
 * Board space, feet: +X nose, +Y up, +Z right rail. The rider surfs frontside, chest toward
 * the wave (-Z), leading with the right foot.
 */
const SUIT = [0.018, 0.075, 0.092];
const PANEL = [0.055, 0.30, 0.38];
const SKIN = [0.50, 0.29, 0.19];
const HAIR = [0.045, 0.028, 0.02];

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** Key poses by eye height above the deck: tucked under a low roof, barrel crouch, upright trim. */
const KEYS = [
  { eye: 2.05, hips: [-0.70, 1.02, 0.42], chest: [-0.22, 1.52, -0.12], head: [0.24, 2.02, -0.22], front: [1.72, 1.30, -0.30], back: [-1.72, 1.62, -1.05] },
  { eye: 2.95, hips: [-0.62, 1.62, 0.38], chest: [-0.32, 2.42, -0.02], head: [0.04, 3.02, -0.10], front: [1.72, 2.10, -0.25], back: [-1.95, 2.55, -1.00] },
  { eye: 4.35, hips: [-0.55, 2.55, 0.22], chest: [-0.42, 3.55, 0.02], head: [-0.20, 4.42, -0.04], front: [1.62, 3.15, -0.35], back: [-2.05, 3.45, -0.70] }
];

function poseFor(eye) {
  const e = Math.max(KEYS[0].eye, Math.min(KEYS[2].eye, eye));
  const i = e < KEYS[1].eye ? 0 : 1;
  const t = (e - KEYS[i].eye) / (KEYS[i + 1].eye - KEYS[i].eye);
  const out = {};
  for (const k of ["hips", "chest", "head", "front", "back"]) out[k] = mix(KEYS[i][k], KEYS[i + 1][k], t);
  return out;
}

/** Two-bone IK: middle joint between a and b, bending toward pole. */
function joint(a, b, l1, l2, pole) {
  const ab = sub(b, a);
  const d = Math.min(len(ab), (l1 + l2) * 0.995);
  const dir = norm(ab);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const p = norm(sub(pole, mul(dir, dot(pole, dir))));
  return add(add(a, mul(dir, along)), mul(p, out));
}

function buildBones(eye) {
  const P = poseFor(eye);
  const chestDir = norm([0.55, 0, -0.84]);
  const side = [-chestDir[2], 0, chestDir[0]]; // rider's right, toward the nose
  const bones = [];
  // a -> b with radii ra, rb; k = blend softness; color
  const bone = (a, b, ra, rb, color, k = 0.10) => bones.push({ a, b, ra, rb, color, k });

  const spine = norm(sub(P.chest, P.hips));
  const belly = mix(P.hips, P.chest, 0.5);
  const shoulderMid = add(P.chest, mul(spine, 0.30));
  const shF = add(shoulderMid, mul(side, 0.56));
  const shB = add(shoulderMid, mul(side, -0.56));
  const hipF = add(P.hips, [0.27, 0, 0.06]);
  const hipB = add(P.hips, [-0.27, 0, -0.03]);

  // Torso: pelvis, waist, rib cage, shoulder girdle
  bone(hipF, hipB, 0.33, 0.33, SUIT, 0.16);
  bone(P.hips, belly, 0.34, 0.33, SUIT, 0.16);
  bone(add(belly, mul(side, 0.12)), add(P.chest, mul(side, 0.20)), 0.33, 0.37, SUIT, 0.16);
  bone(add(belly, mul(side, -0.12)), add(P.chest, mul(side, -0.20)), 0.33, 0.37, SUIT, 0.16);
  bone(shF, shB, 0.23, 0.23, PANEL, 0.16);

  // Neck and head (skull + jaw), looking down the line
  const neck = add(shoulderMid, mul(norm(sub(P.head, shoulderMid)), 0.18));
  bone(neck, P.head, 0.19, 0.18, SKIN, 0.07);
  bone(add(P.head, [-0.07, 0.07, 0.01]), add(P.head, [0.06, 0.09, -0.01]), 0.31, 0.29, SKIN, 0.06);
  bone(add(P.head, [0.08, -0.10, -0.02]), add(P.head, [0.18, -0.20, -0.03]), 0.21, 0.15, SKIN, 0.09);

  // Arms: leading hand points at the exit, trailing hand reaches for the wall
  const arm = (sh, hand, pole) => {
    const el = joint(sh, hand, 0.98, 0.88, pole);
    bone(sh, el, 0.215, 0.155, PANEL, 0.09);
    bone(el, hand, 0.155, 0.10, SUIT, 0.05);
    const d = norm(sub(hand, el));
    bone(hand, add(hand, mul(d, 0.20)), 0.10, 0.115, SKIN, 0.04);
    bone(add(hand, mul(d, 0.20)), add(hand, mul(d, 0.52)), 0.10, 0.055, SKIN, 0.05);
  };
  arm(shF, P.front, [0.1, -0.7, 0.75]);
  arm(shB, P.back, [-0.2, -0.8, 0.6]);

  // Legs: knees over toes, back knee tucked toward the nose
  const leg = (hip, ankle, pole, toeX) => {
    const kn = joint(hip, ankle, 1.42, 1.36, pole);
    bone(hip, kn, 0.335, 0.225, SUIT, 0.11);
    const calf = add(mix(kn, ankle, 0.32), [0, 0, 0.05]);
    bone(kn, calf, 0.215, 0.215, SUIT, 0.07);
    bone(calf, ankle, 0.205, 0.125, SUIT, 0.05);
    const heel = add(ankle, [-0.02, -0.17, 0.16]);
    const ball = add(ankle, [toeX, -0.19, -0.42]);
    bone(ankle, heel, 0.12, 0.11, SKIN, 0.06);
    bone(heel, ball, 0.115, 0.125, SKIN, 0.05);
    bone(ball, add(ball, [toeX * 0.4, -0.03, -0.22]), 0.115, 0.075, SKIN, 0.05);
  };
  leg(hipF, [0.62, 0.43, 0.10], [0.45, 0.35, -1], 0.14);
  leg(hipB, [-1.62, 0.43, 0.12], [0.55, 0.25, -1], 0.03);

  return { bones, head: P.head };
}

/** Distance to a tapered capsule. */
function boneDist(b, x, y, z) {
  const ex = b.b[0] - b.a[0], ey = b.b[1] - b.a[1], ez = b.b[2] - b.a[2];
  const px = x - b.a[0], py = y - b.a[1], pz = z - b.a[2];
  const t = Math.max(0, Math.min(1, (px * ex + py * ey + pz * ez) / (ex * ex + ey * ey + ez * ez || 1)));
  const dx = px - ex * t, dy = py - ey * t, dz = pz - ez * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (b.ra + (b.rb - b.ra) * t);
}

function bodyDist(bones, x, y, z) {
  let d = 1e3;
  for (const b of bones) {
    const e = boneDist(b, x, y, z);
    const h = Math.max(b.k - Math.abs(d - e), 0) / b.k;
    d = Math.min(d, e) - h * h * b.k * 0.25;
  }
  return d;
}

/** Skins the posed body with surface nets. Returns a BufferGeometry with vertex colors. */
export function buildSurferGeometry(THREE, eye) {
  const { bones, head } = buildBones(eye);
  const cell = 0.062;
  const lo = [1e9, 1e9, 1e9];
  const hi = [-1e9, -1e9, -1e9];
  for (const b of bones) {
    for (const [p, r] of [[b.a, b.ra], [b.b, b.rb]]) {
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], p[i] - r - 0.2);
        hi[i] = Math.max(hi[i], p[i] + r + 0.2);
      }
    }
  }
  const B = 4; // coarse block size used to skip empty space
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / cell / B) * B + 1);
  const at = (i, j, k) => i + n[0] * (j + n[1] * k);
  const field = new Float32Array(n[0] * n[1] * n[2]).fill(1);
  const reach = cell * B * 0.9 + 0.08;
  for (let k = 0; k < n[2]; k += B) {
    for (let j = 0; j < n[1]; j += B) {
      for (let i = 0; i < n[0]; i += B) {
        const mid = bodyDist(bones, lo[0] + (i + 1.5) * cell, lo[1] + (j + 1.5) * cell, lo[2] + (k + 1.5) * cell);
        const near = Math.abs(mid) < reach;
        for (let c = k; c < Math.min(k + B, n[2]); c++) {
          for (let b = j; b < Math.min(j + B, n[1]); b++) {
            for (let a = i; a < Math.min(i + B, n[0]); a++) {
              field[at(a, b, c)] = near ? bodyDist(bones, lo[0] + a * cell, lo[1] + b * cell, lo[2] + c * cell) : mid;
            }
          }
        }
      }
    }
  }

  const pos = [];
  const col = [];
  const nrm = [];
  const idx = [];
  const vert = new Int32Array(field.length).fill(-1);
  const corner = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => [c & 1, (c >> 1) & 1, (c >> 2) & 1]);
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < n[2] - 1; k++) {
    for (let j = 0; j < n[1] - 1; j++) {
      for (let i = 0; i < n[0] - 1; i++) {
        const v = corner.map(([a, b, c]) => field[at(i + a, j + b, k + c)]);
        let sx = 0, sy = 0, sz = 0, m = 0;
        for (const [p, q] of edges) {
          if (v[p] < 0 === v[q] < 0) continue;
          const t = v[p] / (v[p] - v[q]);
          sx += corner[p][0] + (corner[q][0] - corner[p][0]) * t;
          sy += corner[p][1] + (corner[q][1] - corner[p][1]) * t;
          sz += corner[p][2] + (corner[q][2] - corner[p][2]) * t;
          m++;
        }
        if (!m) continue;
        vert[at(i, j, k)] = pos.length / 3;
        const x = lo[0] + (i + sx / m) * cell;
        const y = lo[1] + (j + sy / m) * cell;
        const z = lo[2] + (k + sz / m) * cell;
        pos.push(x, y, z);
        const e = 0.03;
        const g = norm([
          bodyDist(bones, x + e, y, z) - bodyDist(bones, x - e, y, z),
          bodyDist(bones, x, y + e, z) - bodyDist(bones, x, y - e, z),
          bodyDist(bones, x, y, z + e) - bodyDist(bones, x, y, z - e)
        ]);
        nrm.push(...g);
        // Blend bone colors by proximity so suit seams stay clean
        let c = [0, 0, 0];
        let wSum = 0;
        let skin = 0;
        for (const b of bones) {
          const w = Math.exp(-Math.max(-0.3, boneDist(b, x, y, z)) / 0.022);
          wSum += w;
          if (b.color === SKIN) skin += w;
          c = add(c, mul(b.color, w));
        }
        c = mul(c, 1 / wSum);
        // Short hair: crown and back of the head
        const hx = x - head[0], hy = y - head[1];
        if (skin / wSum > 0.5 && Math.hypot(hx, hy, z - head[2]) < 0.6) {
          c = mix(c, HAIR, Math.max(0, Math.min(1, (hy - 0.13 - hx * 0.75) / 0.05)) * (hy > -0.14 ? 1 : 0));
        }
        col.push(...c);
      }
    }
  }
  const quad = (a, b, c, d, flip) => (flip ? idx.push(a, c, b, b, c, d) : idx.push(a, b, c, b, d, c));
  for (let k = 1; k < n[2] - 1; k++) {
    for (let j = 1; j < n[1] - 1; j++) {
      for (let i = 1; i < n[0] - 1; i++) {
        const s = field[at(i, j, k)] < 0;
        if (s !== field[at(i + 1, j, k)] < 0) quad(vert[at(i, j - 1, k - 1)], vert[at(i, j, k - 1)], vert[at(i, j - 1, k)], vert[at(i, j, k)], !s);
        if (s !== field[at(i, j + 1, k)] < 0) quad(vert[at(i - 1, j, k - 1)], vert[at(i - 1, j, k)], vert[at(i, j, k - 1)], vert[at(i, j, k)], !s);
        if (s !== field[at(i, j, k + 1)] < 0) quad(vert[at(i - 1, j - 1, k)], vert[at(i, j - 1, k)], vert[at(i - 1, j, k)], vert[at(i, j, k)], !s);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  return geo;
}
