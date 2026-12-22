/* Polywerx Hair: grow, comb and simulate hair and fur on any mesh.
   A few hundred "guide" hairs hold the style and the physics. Thousands of strands are drawn between them on the graphics card.
   Everything is stored with the mesh in api.data(o), in the mesh's own space, so it is saved with the scene and undo covers it. */
Polywerx.registerPlugin({
  id: 'hair', name: 'Hair', version: '1.1', author: 'Polywerx',
  description: 'Grow, comb and simulate hair and fur on any mesh, then turn it into a model for printing or games.',
  setup(api) {
    const { THREE, scene, camera, canvas, viewport } = api;
    const K = 9, W = 2 * K + 4;                       // points per guide; numbers per texture row
    const clamp = (x, a, b) => x < a ? a : x > b ? b : x, lerp = (a, b, t) => a + (b - a) * t;
    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
    const rngOf = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const touch = matchMedia('(pointer: coarse)').matches;

    /* ---------- looks ---------- */
    const BASE = { len: 1, lift: .3, droop: .5, flow: 'part', curl: 0, turns: 3, clump: .25, frizz: .15, rand: .25, width: 1, strands: touch ? 4000 : 9000, root: '#3b2416', tip: '#7a4a2a', sheen: .5, on: true, stiff: .5, grav: 1, bounce: .4, wind: 0, windDir: 0, cover: .5, area: 'scalp' };
    const LOOKS = {
      Short: { width: 1.4, strands: touch ? 6000 : 13000, len: .5, lift: .25, droop: .45, flow: 'crown', clump: .3, stiff: .75 },
      Long: { len: 2.3, lift: .18, droop: .85, flow: 'part', clump: .3, stiff: .3, width: 1.3, strands: touch ? 6000 : 14000 },
      Wavy: { width: 1.3, strands: touch ? 6000 : 14000, len: 2, lift: .25, droop: .8, flow: 'part', curl: .35, turns: 2.5, clump: .55, stiff: .35 },
      Curly: { width: 1.3, strands: touch ? 6000 : 14000, len: 1.3, lift: .5, droop: .6, flow: 'part', curl: .7, turns: 5, clump: .75, frizz: .3, stiff: .4, bounce: .7 },
      Afro: { len: .8, lift: 1, droop: 0, flow: 'up', curl: .55, turns: 7, clump: .35, frizz: .8, rand: .15, stiff: .85, strands: touch ? 7000 : 16000 },
      Slicked: { width: 1.4, strands: touch ? 6000 : 13000, len: 1, lift: .12, droop: .25, flow: 'back', clump: .35, rand: .12, sheen: .9, stiff: .8 },
      Mohawk: { len: .95, lift: 1, droop: 0, flow: 'up', clump: .6, rand: .15, stiff: .85, area: 'strip', cover: .6 },
      Cartoon: { len: .95, lift: .35, droop: .45, flow: 'crown', clump: 1, frizz: 0, rand: .1, width: 13, strands: 1300, stiff: .65, sheen: .35 },
      Fur: { len: .22, lift: .45, droop: .3, flow: 'down', clump: .35, rand: .35, stiff: .8, area: 'whole', strands: touch ? 12000 : 30000 }
    };
    const COLORS = [['Black', '#120f10', '#2c2629'], ['Brown', '#3b2416', '#7a4a2a'], ['Red', '#6e1f0c', '#d0592a'], ['Blond', '#8a6231', '#e6c884'], ['Grey', '#5c5c60', '#c9c9cc'], ['Blue', '#142a6b', '#46a0ff'], ['Pink', '#8c1f5c', '#ff8fc6'], ['Green', '#1c4d24', '#7fd069']];

    /* ---------- live hair, one record per mesh that has any ---------- */
    const live = new Map();   // object id -> H
    let cur = null;           // id of the mesh the panel is working on
    let brush = null, brushPx = 45, mirror = true, stroke = null, panel = null;

    /* ===== the mesh, as triangles in rest pose ===== */
    const sigOf = o => { const v = o.pm.verts, n = v.length; let h = n * 31 + o.pm.faces.length; const st = Math.max(1, Math.floor(n / 400)); for (let i = 0; i < n; i += st) { const p = v[i]; h = (Math.imul(h, 16777619) ^ Math.round((p[0] * 3.1 + p[1] * 7.7 + p[2] * 13.3) * 4096)) | 0; } return h + ':' + (o.hidden ? o.hidden.size : 0); };
    function surface(o) {
      const g = o.node.geometry, pos = g.attributes.position.array, cv = g.userData.cornerVert, nt = pos.length / 9;
      const cen = new Float32Array(nt * 4), nrm = new Float32Array(nt * 3), area = new Float32Array(nt), box = new THREE.Box3();
      for (let t = 0; t < nt; t++) {
        const i = t * 9, ax = pos[i], ay = pos[i + 1], az = pos[i + 2], bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5], cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
        const x = (ax + bx + cx) / 3, y = (ay + by + cy) / 3, z = (az + bz + cz) / 3;
        cen[t * 4] = x; cen[t * 4 + 1] = y; cen[t * 4 + 2] = z;
        cen[t * 4 + 3] = Math.sqrt(Math.max((ax - x) ** 2 + (ay - y) ** 2 + (az - z) ** 2, (bx - x) ** 2 + (by - y) ** 2 + (bz - z) ** 2, (cx - x) ** 2 + (cy - y) ** 2 + (cz - z) ** 2));
        const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1e-12;
        nrm[t * 3] = nx / l; nrm[t * 3 + 1] = ny / l; nrm[t * 3 + 2] = nz / l; area[t] = l / 2;
      }
      for (const p of o.pm.verts) { if (p[0] < box.min.x) box.min.x = p[0]; if (p[1] < box.min.y) box.min.y = p[1]; if (p[2] < box.min.z) box.min.z = p[2]; if (p[0] > box.max.x) box.max.x = p[0]; if (p[1] > box.max.y) box.max.y = p[1]; if (p[2] > box.max.z) box.max.z = p[2]; }
      return { pos, nor: g.attributes.normal.array, cv, nt, cen, nrm, area, box };
    }
    const cp = { x: 0, y: 0, z: 0, u: 0, v: 0, w: 0, d2: 0 };
    function closest(S, t, px, py, pz) {   // closest point on a triangle (Ericson), with its weights
      const P = S.pos, i = t * 9, ax = P[i], ay = P[i + 1], az = P[i + 2], abx = P[i + 3] - ax, aby = P[i + 4] - ay, abz = P[i + 5] - az, acx = P[i + 6] - ax, acy = P[i + 7] - ay, acz = P[i + 8] - az;
      const apx = px - ax, apy = py - ay, apz = pz - az, d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
      let v = 0, w = 0;
      if (!(d1 <= 0 && d2 <= 0)) {
        const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
        const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
        const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
        if (d3 >= 0 && d4 <= d3) v = 1;
        else if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
        else if (d6 >= 0 && d5 <= d6) w = 1;
        else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
        else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { w = (d4 - d3) / (d4 - d3 + d5 - d6); v = 1 - w; }
        else { const q = 1 / (va + vb + vc || 1e-20); v = vb * q; w = vc * q; }
      }
      cp.u = 1 - v - w; cp.v = v; cp.w = w; cp.x = ax + abx * v + acx * w; cp.y = ay + aby * v + acy * w; cp.z = az + abz * v + acz * w;
      cp.d2 = (cp.x - px) ** 2 + (cp.y - py) ** 2 + (cp.z - pz) ** 2; return cp.d2;
    }
    function nearestTri(S, p, n) {   // n (optional): prefer the side of the surface that faces the same way
      let best = Infinity, bt = -1; const C = S.cen;
      for (let t = 0; t < S.nt; t++) {
        const k = t * 4, lb = Math.sqrt((C[k] - p[0]) ** 2 + (C[k + 1] - p[1]) ** 2 + (C[k + 2] - p[2]) ** 2) - C[k + 3];
        if (lb > best) continue;
        let d = Math.sqrt(closest(S, t, p[0], p[1], p[2]));
        if (n && S.nrm[t * 3] * n[0] + S.nrm[t * 3 + 1] * n[1] + S.nrm[t * 3 + 2] * n[2] < 0) d = d * 1.5 + 1e-6;
        if (d < best) { best = d; bt = t; }
      }
      if (bt < 0) return null;
      closest(S, bt, p[0], p[1], p[2]);
      return { t: bt, b: [cp.u, cp.v, cp.w], p: [cp.x, cp.y, cp.z], n: triNormal(S, bt, cp.u, cp.v, cp.w), d: Math.sqrt(cp.d2) };
    }
    function triNormal(S, t, u, v, w) { const N = S.nor, i = t * 9; let x = N[i] * u + N[i + 3] * v + N[i + 6] * w, y = N[i + 1] * u + N[i + 4] * v + N[i + 7] * w, z = N[i + 2] * u + N[i + 5] * v + N[i + 8] * w; const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; }

    /* where is the head? From the rig when there is one, otherwise the narrowest slice near the top is taken as the neck */
    function findHead(o, S) {
      const vs = o.pm.verts; let use = null;
      if (o.skin) {
        const js = o.skin.jointIds.map((id, i) => [i, api.get(id)]).filter(([, j]) => j && /head|skull|jaw|eye|ear|hair|brow|nose/i.test(j.name) && !/end$/i.test(j.name)).map(([i]) => i);
        if (js.length) { const st = new Set(js), hit = []; vs.forEach((p, v) => { let w = 0; for (let k = 0; k < 4; k++) if (st.has(o.skin.idx[v * 4 + k])) w += o.skin.wts[v * 4 + k]; if (w > .5) hit.push(p); }); if (hit.length > 12) use = hit; }
      }
      if (!use) {
        const H = S.box.max.y - S.box.min.y, wide = Math.max(S.box.max.x - S.box.min.x, S.box.max.z - S.box.min.z), n = 40;
        let cut = S.box.min.y;
        if (H > 1.15 * wide || H > .7 * wide && vs.length > 200) {
          const lo = new Float32Array(n).fill(1e9), hi = new Float32Array(n).fill(-1e9), P = S.pos;
          for (let t = 0; t < S.nt; t++) for (let s = 0; s < 6; s++) {   // corners and edge middles, so tall thin triangles still count
            const a = t * 9 + (s % 3) * 3, b = s < 3 ? a : t * 9 + ((s + 1) % 3) * 3, y = (P[a + 1] + P[b + 1]) / 2, x = (P[a] + P[b]) / 2, k = Math.min(n - 1, Math.floor((S.box.max.y - y) / H * n));
            if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x;
          }
          const w = [...lo].map((l, i) => hi[i] > l ? hi[i] - l : NaN); let peak = 0, neck = -1, nv = Infinity;
          for (let i = 0; i < n * .6; i++) { if (Number.isNaN(w[i])) continue; if (neck < 0 && w[i] > peak) peak = w[i]; if (w[i] < peak * .72 && w[i] < nv && i > 1) { nv = w[i]; neck = i; } else if (neck >= 0 && w[i] > nv * 1.5) break; }
          if (neck > 0) cut = S.box.max.y - (neck + .5) / n * H;
        }
        use = vs.filter(p => p[1] >= cut); if (use.length < 4) use = vs;
      }
      const b = new THREE.Box3(); use.forEach(p => b.expandByPoint(V(...p)));
      const c = b.getCenter(V()), s = b.getSize(V());
      return { c: c.toArray(), h: [s.x / 2 || 1e-3, s.y / 2 || 1e-3, s.z / 2 || 1e-3], r: Math.max(1e-4, (s.x + s.y + s.z) / 6) };
    }

    /* ===== distance field: how far a point is from the skin, so hair stays outside it ===== */
    function buildField(H) {
      const S = H.S, hd = H.data.hd, L = Math.max(H.maxLen || 0, hd.r * .5), m = hd.r * .35, whole = H.data.p.area === 'whole';
      const b = whole ? S.box.clone().expandByScalar(m) : new THREE.Box3();
      if (!whole) { for (const g of H.data.guides) b.expandByPoint(V(...g.p)); b.expandByScalar(L + m); b.intersect(S.box.clone().expandByScalar(m)); }
      if (b.isEmpty()) { H.F = null; return; }
      const sz = b.getSize(V()), h = Math.max(sz.x, sz.y, sz.z) / 54, nx = Math.ceil(sz.x / h) + 2, ny = Math.ceil(sz.y / h) + 2, nz = Math.ceil(sz.z / h) + 2, N = nx * ny * nz;
      const D = new Float32Array(N).fill(1e9), A = new Float32Array(N), band = 1.8 * h, o = b.min, P = S.pos;
      for (let t = 0; t < S.nt; t++) {
        const k = t * 4, r = S.cen[k + 3] + band; if (S.cen[k] + r < o.x || S.cen[k] - r > b.max.x || S.cen[k + 1] + r < o.y || S.cen[k + 1] - r > b.max.y || S.cen[k + 2] + r < o.z || S.cen[k + 2] - r > b.max.z) continue;
        const i = t * 9, lo = [0, 0, 0], hi = [0, 0, 0], dim = [nx, ny, nz], oo = [o.x, o.y, o.z];
        for (let a = 0; a < 3; a++) { lo[a] = Math.max(0, Math.floor((Math.min(P[i + a], P[i + 3 + a], P[i + 6 + a]) - band - oo[a]) / h)); hi[a] = Math.min(dim[a] - 1, Math.ceil((Math.max(P[i + a], P[i + 3 + a], P[i + 6 + a]) + band - oo[a]) / h)); }
        const nX = S.nrm[t * 3], nY = S.nrm[t * 3 + 1], nZ = S.nrm[t * 3 + 2];
        for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
          const px = o.x + x * h, py = o.y + y * h, pz = o.z + z * h, pd = (px - P[i]) * nX + (py - P[i + 1]) * nY + (pz - P[i + 2]) * nZ; if (Math.abs(pd) > band) continue;
          const d = Math.sqrt(closest(S, t, px, py, pz)); if (d > band) continue;
          const q = x + nx * (y + ny * z), ap = Math.abs(pd), od = Math.abs(D[q]);
          if (d < od - 1e-4 * h || (d < od + 1e-4 * h && ap > A[q])) { D[q] = pd < 0 ? -d : d; A[q] = ap; }
        }
      }
      // carry the sign outward from the skin so the deep inside counts as inside
      let q = new Int32Array(N), qa = 0, qe = 0; for (let i = 0; i < N; i++) if (D[i] < 1e8) q[qe++] = i;
      while (qa < qe) { const i = q[qa++], x = i % nx, y = ((i / nx) | 0) % ny, z = (i / (nx * ny)) | 0, d = D[i], nd = d < 0 ? d - h : d + h; const go = j => { if (D[j] > 1e8) { D[j] = nd; q[qe++] = j; } }; if (x) go(i - 1); if (x < nx - 1) go(i + 1); if (y) go(i - nx); if (y < ny - 1) go(i + nx); if (z) go(i - nx * ny); if (z < nz - 1) go(i + nx * ny); }
      H.F = qe ? { D, h, nx, ny, nz, x: o.x, y: o.y, z: o.z, need: L } : null;
    }
    const gr = [0, 0, 0];
    function fieldAt(F, x, y, z) {   // distance, and its direction in gr
      const fx = (x - F.x) / F.h, fy = (y - F.y) / F.h, fz = (z - F.z) / F.h;
      if (fx < 0 || fy < 0 || fz < 0 || fx >= F.nx - 1 || fy >= F.ny - 1 || fz >= F.nz - 1) return 1e9;
      const i = fx | 0, j = fy | 0, k = fz | 0, a = fx - i, b = fy - j, c = fz - k, D = F.D, q = i + F.nx * (j + F.ny * k), X = 1, Y = F.nx, Z = F.nx * F.ny;
      const d000 = D[q], d100 = D[q + X], d010 = D[q + Y], d110 = D[q + X + Y], d001 = D[q + Z], d101 = D[q + X + Z], d011 = D[q + Y + Z], d111 = D[q + X + Y + Z];
      const x00 = d000 + (d100 - d000) * a, x10 = d010 + (d110 - d010) * a, x01 = d001 + (d101 - d001) * a, x11 = d011 + (d111 - d011) * a, y0 = x00 + (x10 - x00) * b, y1 = x01 + (x11 - x01) * b;
      gr[0] = lerp(lerp(d100 - d000, d110 - d010, b), lerp(d101 - d001, d111 - d011, b), c); gr[1] = lerp(x10 - x00, x11 - x01, c); gr[2] = y1 - y0;
      const l = Math.hypot(gr[0], gr[1], gr[2]) || 1; gr[0] /= l; gr[1] /= l; gr[2] /= l;
      return y0 + (y1 - y0) * c;
    }

    /* ===== styling ===== */
    const upLocal = o => { o.node.updateWorldMatrix(true, false); return V(0, 1, 0).transformDirection(o.node.matrixWorld.clone().invert()).toArray(); };
    function flowAt(H, p, n) {
      const hd = H.data.hd, f = H.data.p.flow, x = (p[0] - hd.c[0]) / hd.h[0], z = (p[2] - hd.c[2]) / hd.h[2];
      let v = f === 'up' ? n : f === 'back' ? [x * .25, -.15, -1] : f === 'down' ? [0, -1, -.25] : f === 'crown' ? [x, -.35, z + .35] : [(x >= 0 ? 1 : -1) * (.75 + .25 * Math.abs(x)), -.7, -.3 + z * .35];
      const d = v[0] * n[0] + v[1] * n[1] + v[2] * n[2]; if (f !== 'up') v = [v[0] - n[0] * d, v[1] - n[1] * d, v[2] - n[2] * d];
      const l = Math.hypot(...v); return l < 1e-3 ? n : [v[0] / l, v[1] / l, v[2] / l];
    }
    const lenOf = H => H.data.p.len * H.data.hd.r;
    function pushOut(H, a, i, margin) { if (!H.F) return; for (let k = 0; k < 2; k++) { const d = fieldAt(H.F, a[i], a[i + 1], a[i + 2]); if (d >= margin) return; const m = margin - d; a[i] += gr[0] * m; a[i + 1] += gr[1] * m; a[i + 2] += gr[2] * m; } }
    const marginAt = (H, k) => H.data.hd.r * (.03 + .045 * k / K);
    function growGuide(H, g, rnd) {   // lay one hair down from its root, following the look
      const p = H.data.p, L = lenOf(H) * (1 - .15 * (rnd ? rnd() : .5)), seg = L / (K - 1), n = g.n, f = flowAt(H, g.p, n), up = H.up, li = clamp(p.lift, .04, 1);
      let d = [0, 1, 2].map(i => n[i] * li + f[i] * (1 - li)); const T = new Float64Array(K * 3); T.set(g.p, 0);
      const pull = p.droop * Math.min(.9, .28 + .22 * p.len);
      for (let k = 1; k < K; k++) {
        for (let i = 0; i < 3; i++) d[i] -= up[i] * pull; let l = Math.hypot(...d) || 1; d = d.map(x => x / l);
        for (let i = 0; i < 3; i++) T[k * 3 + i] = T[k * 3 - 3 + i] + d[i] * seg;
        pushOut(H, T, k * 3, marginAt(H, k));
        d = [0, 1, 2].map(i => T[k * 3 + i] - T[k * 3 - 3 + i]); l = Math.hypot(...d) || 1; d = d.map(x => x / l);
        for (let i = 0; i < 3; i++) T[k * 3 + i] = T[k * 3 - 3 + i] + d[i] * seg;
      }
      g.T = T; return g;
    }
    const pack = g => { g.q = Array.from({ length: (K - 1) * 3 }, (_, i) => +(g.T[i + 3] - g.p[i % 3]).toPrecision(4)); };
    const unpack = g => { const T = new Float64Array(K * 3); T.set(g.p, 0); for (let i = 0; i < (K - 1) * 3; i++) T[i + 3] = g.q[i] + g.p[i % 3]; g.T = T; };
    const round = a => a.map(x => +x.toPrecision(6));
    function inArea(H, x, y, z, n) {
      const { p, hd } = H.data; if (p.area === 'whole') return true;
      const a = (x - hd.c[0]) / hd.h[0], b = (y - hd.c[1]) / hd.h[1], c = (z - hd.c[2]) / hd.h[2];
      if (b < -1.02 || Math.abs(a) > 1.05 || Math.abs(c) > 1.05) return false;
      if (n[0] * a + n[1] * b + n[2] * c <= .05) return false;                               // inside of the mouth, eye sockets
      if (p.area === 'strip' && Math.abs(a) > .2) return false;
      return b > lerp(-.45, .62, smooth(-.75, .95, c)) + (.5 - p.cover) * 1.5;                // the hairline: low at the back, high at the front
    }
    const grid = (sp) => { const m = new Map(), key = (x, y, z) => x + ',' + y + ',' + z, c = v => Math.floor(v / sp); return { add(p) { const k = key(c(p[0]), c(p[1]), c(p[2])); (m.get(k) || m.set(k, []).get(k)).push(p); }, near(p, r) { const X = c(p[0]), Y = c(p[1]), Z = c(p[2]); for (let x = X - 1; x <= X + 1; x++) for (let y = Y - 1; y <= Y + 1; y++) for (let z = Z - 1; z <= Z + 1; z++) { const a = m.get(key(x, y, z)); if (a) for (const q of a) if ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2 < r * r) return true; } return false; } }; };
    function cover(H, keep) {   // spread guide hairs evenly over the chosen area
      const S = H.S, d = H.data, rnd = rngOf(7), tris = [], cum = []; let A = 0;
      for (let t = 0; t < S.nt; t++) {
        const n = [S.nrm[t * 3], S.nrm[t * 3 + 1], S.nrm[t * 3 + 2]], i = t * 9; let ok = d.p.area === 'whole';
        for (let k = 0; k < 4 && !ok; k++) { const a = k < 3 ? [S.pos[i + k * 3], S.pos[i + k * 3 + 1], S.pos[i + k * 3 + 2]] : [S.cen[t * 4], S.cen[t * 4 + 1], S.cen[t * 4 + 2]]; ok = inArea(H, ...a, n); }
        if (!ok && S.cen[t * 4 + 3] < d.hd.r * .3) continue; tris.push(t); cum.push(A += S.area[t]);
      }
      const want = d.p.area === 'whole' ? 900 : 330;
      d.sp = Math.max(d.hd.r * .1, Math.sqrt((d.p.area === 'whole' ? A : 2.6 * Math.PI * d.hd.r ** 2 * .6) / want) * 1.05);
      const old = keep ? d.guides.filter(g => g.c && (g.a || inArea(H, ...g.p, g.n))) : [], G = grid(d.sp); d.guides = old; old.forEach(g => G.add(g.p));
      if (!tris.length) return;
      for (let tries = 0, miss = 0; tries < 60000 && miss < 5000 && d.guides.length < 1400; tries++, miss++) {
        const x = rnd() * A; let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < x) lo = m + 1; else hi = m; }
        const t = tris[lo]; let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const w = 1 - u - v, i = t * 9, P = S.pos, p = [0, 1, 2].map(k => P[i + k] * w + P[i + 3 + k] * u + P[i + 6 + k] * v);
        const n = triNormal(S, t, w, u, v); if (!inArea(H, ...p, n) || G.near(p, d.sp)) continue;
        G.add(p); d.guides.push({ p: round(p), n: round(n) }); miss = 0;
      }
    }
    function restyle(H) { H.up = upLocal(H.o); measure(H); if (!H.F || H.F.need < H.maxLen * .98) buildField(H); const r = rngOf(11); for (const g of H.data.guides) if (!g.c) { growGuide(H, g, r); pack(g); } H.fresh = true; children(H); }
    function measure(H) { let m = lenOf(H); for (const g of H.data.guides) if (g.c && g.T) { let l = 0; for (let k = 1; k < K; k++) l += Math.hypot(g.T[k * 3] - g.T[k * 3 - 3], g.T[k * 3 + 1] - g.T[k * 3 - 2], g.T[k * 3 + 2] - g.T[k * 3 - 1]); m = Math.max(m, l); } H.maxLen = m; }

    /* ===== drawing: one ribbon per strand, bent by the guides in the vertex shader ===== */
    const HEAD = `
uniform highp sampler2D hTex; uniform float uRand,uClump,uCurl,uTurns,uFrizz,uWidth,uSize,uPx;
attribute vec3 hG,hW,hR,hN; attribute vec4 hS; varying vec3 vHair; varying vec3 vTan;
vec3 hP,hNo;
void hairCalc(){
  float t=position.y, tt=t*(1.-uRand*hS.x), s=tt*${(K - 1).toFixed(1)}; int i=int(min(floor(s),${(K - 2).toFixed(1)})); float f=s-float(i), f2=f*f, f3=f2*f;
  vec3 w=mix(hW,vec3(1.,0.,0.),uClump*smoothstep(0.,.8,tt)), P=vec3(0.), D=vec3(0.), Fr=vec3(0.), Rn=vec3(0.);
  for(int j=0;j<3;j++){ float wj=w[j]; if(wj<.002) continue; int r=int(hG[j]+.5);
    vec3 b=texelFetch(hTex,ivec2(i,r),0).xyz, c=texelFetch(hTex,ivec2(i+1,r),0).xyz;
    vec3 a=i>0?texelFetch(hTex,ivec2(i-1,r),0).xyz:2.*b-c, d=i<${K - 2}?texelFetch(hTex,ivec2(i+2,r),0).xyz:2.*c-b;
    vec3 q=.5*(2.*b+(c-a)*f+(2.*a-5.*b+4.*c-d)*f2+(3.*b-a-3.*c+d)*f3), dq=.5*((c-a)+2.*(2.*a-5.*b+4.*c-d)*f+3.*(3.*b-a-3.*c+d)*f2);
    mat3 M=mat3(texelFetch(hTex,ivec2(${2 * K},r),0).xyz,texelFetch(hTex,ivec2(${2 * K + 1},r),0).xyz,texelFetch(hTex,ivec2(${2 * K + 2},r),0).xyz);
    vec3 o=M*hR+texelFetch(hTex,ivec2(${2 * K + 3},r),0).xyz-texelFetch(hTex,ivec2(0,r),0).xyz;
    P+=wj*(q+o*(1.-.93*uClump*pow(tt,.7))); D+=wj*dq; Fr+=wj*mix(texelFetch(hTex,ivec2(${K}+i,r),0).xyz,texelFetch(hTex,ivec2(${K + 1}+i,r),0).xyz,f); Rn+=wj*(M*hN); }
  vec3 T=normalize(D+vec3(1e-9)), N=normalize(Fr-T*dot(Fr,T)+vec3(1e-9)), B=cross(T,N);
  float ph=6.2832*mix(hS.y,fract(sin(hG.x*12.9898)*43758.5453),uClump), a=ph+6.2832*uTurns*tt, cr=uCurl*uSize*.2*smoothstep(0.,.3,tt), da=6.2832*uTurns/${(K - 1).toFixed(1)};
  P+=cr*(cos(a)*N+sin(a)*B-(1.-smoothstep(0.,.3,tt))*vec3(0.)); D+=cr*da*(cos(a)*B-sin(a)*N);
  float fz=uFrizz*uSize*.07*tt; P+=fz*(sin(tt*21.+hS.y*50.)*N+sin(tt*17.+hS.z*70.)*B)*(.4+hS.x);
  T=normalize(D+vec3(1e-9));
  vec3 vp=(modelViewMatrix*vec4(P,1.)).xyz, vT=mat3(modelViewMatrix)*T, vd=isOrthographic?vec3(0.,0.,1.):normalize(-vp);
  vec3 sd=cross(vT,vd); float sl=length(sd); sd=sl>1e-4?sd/sl:vec3(1.,0.,0.);
  vec3 side=sd*mat3(modelViewMatrix), face=vd*mat3(modelViewMatrix);
  float wd=uWidth*uSize*.0042*(1.-.88*t*t)*(.75+.5*hS.w); if(uWidth>4.) wd*=.7+.3*smoothstep(0.,.25,t); else wd*=1.+1.3*(1.-smoothstep(.05,.4,t)); wd=max(wd,uPx*(isOrthographic?1.:-vp.z)*.55*(1.-.5*t));
  float e=position.x; hP=P+side*wd*e;
  vec3 cy=normalize(face*sqrt(max(0.,1.-e*e*.8))+side*e*.9);
  hNo=normalize(mix(cy,normalize(Rn+vec3(1e-9)),uWidth>4.?.2:.6)); vHair=vec3(tt,hS.z,e); vTan=vT; }
`;
    const depthPatch = sh => { Object.assign(sh.uniforms, sh._u); sh.vertexShader = HEAD.replace('isOrthographic?1.:-vp.z', '0.') + sh.vertexShader.replace('#include <begin_vertex>', 'hairCalc(); vec3 transformed=hP;'); };
    function makeDraw(H) {
      const seg = 14, pos = [], idx = [], g = new THREE.InstancedBufferGeometry();
      for (let i = 0; i <= seg; i++) pos.push(-1, i / seg, 0, 1, i / seg, 0);
      for (let i = 0; i < seg; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.instanceCount = 0;
      const u = H.u = { hTex: { value: null }, uRand: { value: 0 }, uClump: { value: 0 }, uCurl: { value: 0 }, uTurns: { value: 0 }, uFrizz: { value: 0 }, uWidth: { value: 1 }, uSize: { value: 1 }, uPx: { value: 0 }, cRoot: { value: new THREE.Color() }, cTip: { value: new THREE.Color() }, uSheen: { value: .5 }, uShade: { value: .4 } };
      const m = new THREE.MeshStandardMaterial({ roughness: .55, metalness: 0, side: THREE.DoubleSide });
      m.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, u);
        sh.vertexShader = HEAD + sh.vertexShader.replace('#include <beginnormal_vertex>', 'hairCalc(); vec3 objectNormal=hNo;').replace('#include <begin_vertex>', 'vec3 transformed=hP;');
        sh.fragmentShader = 'uniform vec3 cRoot,cTip; uniform float uSheen,uShade; varying vec3 vHair; varying vec3 vTan;\n' + sh.fragmentShader
          .replace('#include <color_fragment>', 'diffuseColor.rgb=mix(cRoot,cTip,smoothstep(.05,1.,vHair.x))*(.72+.56*vHair.y)*mix(.45,1.,smoothstep(0.,uShade,vHair.x));')
          .replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;')
          .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'))
          .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n{ float th=dot(normalize(vTan),normalize(vViewPosition)); float st=sqrt(max(0.,1.-pow(th+.12*(vHair.y-.5)+.06,2.))); float lum=dot(reflectedLight.directDiffuse,vec3(.333))/max(.02,dot(diffuseColor.rgb,vec3(.333))); reflectedLight.directSpecular+=uSheen*lum*(.10*pow(st,90.)+.30*pow(st,24.)*diffuseColor.rgb)*(1.2-.5*vHair.x); }');
      };
      m.customProgramCacheKey = () => 'pwxHair1';
      const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), pm = new THREE.MeshDistanceMaterial({ side: THREE.DoubleSide });
      for (const [x, k] of [[dm, 'pwxHairD'], [pm, 'pwxHairP']]) { x.onBeforeCompile = sh => { sh._u = u; depthPatch(sh); }; x.customProgramCacheKey = () => k; }
      const mesh = H.mesh = new THREE.Mesh(g, m); mesh.customDepthMaterial = dm; mesh.customDistanceMaterial = pm;
      mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.raycast = () => { }; mesh.name = 'hair'; mesh.matrixAutoUpdate = false;
      scene.add(mesh);
    }
    function looks(H) { const p = H.data.p, u = H.u; u.uRand.value = p.rand; u.uClump.value = p.clump; u.uCurl.value = p.curl; u.uTurns.value = p.turns; u.uFrizz.value = p.frizz; u.uWidth.value = p.width; u.uSheen.value = p.sheen; u.uShade.value = .4 / Math.max(1, p.len * 1.4); u.cRoot.value.set(p.root); u.cTip.value.set(p.tip); H.wake = 0; }

    /* where each drawn strand grows, and which guides bend it */
    function children(H) {
      const S = H.S, d = H.data, gs = d.guides, n = Math.round(d.p.strands), G = gs.length, g = H.mesh.geometry;
      if (!G) { g.instanceCount = 0; H.N = 0; return; }
      const R = d.sp * 1.25, rnd = rngOf(3), gp = new Float32Array(G * 3), gd = new Float32Array(G * 3);
      gs.forEach((q, i) => { gp.set(q.p, i * 3); const x = q.T[K * 3 - 3] - q.p[0], y = q.T[K * 3 - 2] - q.p[1], z = q.T[K * 3 - 1] - q.p[2], l = Math.hypot(x, y, z) || 1; gd.set([x / l, y / l, z / l], i * 3); });
      const key = H.sig + '|' + G + '|' + n + '|' + d.sp + '|' + gp[0] + gp[G * 3 - 1] + (H.rootVer || 0);
      if (H.cKey !== key) {   // new roots
        const cells = new Map(), c = v => Math.floor(v / R), put = (x, y, z, i) => { const k = x + ',' + y + ',' + z; (cells.get(k) || cells.set(k, []).get(k)).push(i); };
        for (let i = 0; i < G; i++) { const X = c(gp[i * 3]), Y = c(gp[i * 3 + 1]), Z = c(gp[i * 3 + 2]); for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) put(X + x, Y + y, Z + z, i); }
        const near = (x, y, z) => cells.get(c(x) + ',' + c(y) + ',' + c(z)), tris = [], cum = []; let A = 0;
        for (let t = 0; t < S.nt; t++) {
          const r = S.cen[t * 4 + 3]; let ok = r > R * .5; const x = S.cen[t * 4], y = S.cen[t * 4 + 1], z = S.cen[t * 4 + 2];
          if (ok) { ok = false; for (let i = 0; i < G && !ok; i++) ok = (gp[i * 3] - x) ** 2 + (gp[i * 3 + 1] - y) ** 2 + (gp[i * 3 + 2] - z) ** 2 < (r + R) ** 2; } else ok = !!near(x, y, z);
          if (ok) { tris.push(t); cum.push(A += S.area[t]); }
        }
        const rt = new Float32Array(n * 3), rn = new Float32Array(n * 3), gi = new Float32Array(n * 3), dist = new Float32Array(n * 3), rs = new Float32Array(n * 4); let m = 0;
        for (let tries = 0; tries < n * 14 && m < n && tris.length; tries++) {
          const x = rnd() * A; let lo = 0, hi = cum.length - 1; while (lo < hi) { const q = (lo + hi) >> 1; if (cum[q] < x) lo = q + 1; else hi = q; }
          const t = tris[lo]; let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const w = 1 - u - v, i = t * 9, P = S.pos, px = P[i] * w + P[i + 3] * u + P[i + 6] * v, py = P[i + 1] * w + P[i + 4] * u + P[i + 7] * v, pz = P[i + 2] * w + P[i + 5] * u + P[i + 8] * v;
          const cs = near(px, py, pz); if (!cs) continue; const nn = triNormal(S, t, w, u, v); let b0 = -1, b1 = -1, b2 = -1, d0 = 1e9, d1 = 1e9, d2 = 1e9;
          for (const j of cs) { const gn = gs[j].n; if (gn[0] * nn[0] + gn[1] * nn[1] + gn[2] * nn[2] < .2) continue; const e = Math.sqrt((gp[j * 3] - px) ** 2 + (gp[j * 3 + 1] - py) ** 2 + (gp[j * 3 + 2] - pz) ** 2); if (e < d0) { b2 = b1; d2 = d1; b1 = b0; d1 = d0; b0 = j; d0 = e; } else if (e < d1) { b2 = b1; d2 = d1; b1 = j; d1 = e; } else if (e < d2) { b2 = j; d2 = e; } }
          if (b0 < 0 || d0 > R * .8) continue;
          rt.set([px, py, pz], m * 3); rn.set(nn, m * 3); gi.set([b0, b1 < 0 ? b0 : b1, b2 < 0 ? b0 : b2], m * 3); dist.set([d0, b1 < 0 ? 1e6 : d1, b2 < 0 ? 1e6 : d2], m * 3); rs.set([rnd(), rnd(), rnd(), rnd()], m * 4); m++;
        }
        H.N = m; H.kids = { rt, rn, gi, dist, rs }; H.cKey = key;
        const at = (nm, a, k) => { g.deleteAttribute(nm); g.setAttribute(nm, new THREE.InstancedBufferAttribute(a, k)); };
        g.dispose(); at('hR', rt, 3); at('hN', rn, 3); at('hG', gi, 3); at('hS', rs, 4); at('hW', new Float32Array(n * 3), 3);
      }
      // weights: closer guides count more, and guides combed another way (across a parting) do not blend
      const { gi, dist } = H.kids, wa = g.attributes.hW, w = wa.array, e = d.sp * .25;
      for (let i = 0; i < H.N; i++) { const a = gi[i * 3]; let s = 0; for (let j = 0; j < 3; j++) { const b = gi[i * 3 + j], dt = gd[a * 3] * gd[b * 3] + gd[a * 3 + 1] * gd[b * 3 + 1] + gd[a * 3 + 2] * gd[b * 3 + 2]; const v = smooth(.35, .8, dt) / (dist[i * 3 + j] + e) ** 2; w[i * 3 + j] = j && b === a ? 0 : v; s += w[i * 3 + j]; } for (let j = 0; j < 3; j++) w[i * 3 + j] /= s || 1; }
      wa.needsUpdate = true; g.instanceCount = H.N;
    }

    /* ===== tie the guides to the mesh ===== */
    function bind(H) {   // which triangle each root sits on; roots slide back onto the skin if the mesh changed
      const S = H.S; H.data.guides.forEach(g => bindOne(H, g)); H.rootVer = (H.rootVer || 0) + 1;
      if (!S) return;
    }
    function bindOne(H, g) {
      const S = H.S, r = nearestTri(S, g.p, g.n); if (!r) return; const c = r.t * 3; g.tri = r.t; g.b = r.b; g.v = [S.cv[c], S.cv[c + 1], S.cv[c + 2]];
      if (r.d > H.data.hd.r * 1e-3) { for (let k = 0; k < K; k++) for (let i = 0; i < 3; i++) g.T[k * 3 + i] += r.p[i] - g.p[i]; g.p = round(r.p); pack(g); } g.n = round(r.n);
      g.rf = frame(...[0, 1, 2].map(k => V().fromArray(S.pos, r.t * 9 + k * 3)));
    }
    const frame = (a, b, c) => { const x = b.clone().sub(a), z = V().crossVectors(x, c.clone().sub(a)); if (z.lengthSq() < 1e-24) return new THREE.Matrix4(); x.normalize(); z.normalize(); return new THREE.Matrix4().makeBasis(x, V().crossVectors(z, x), z); };
    /* the mesh was edited (moved verts, frozen transform, sculpted): carry the style along on the same triangles */
    function follow(H) {
      const o = H.o, vs = o.pm.verts, same = vs.length === H.nv && o.pm.faces.length === H.nf, old = H.S;
      H.S = surface(o); H.sig = sigOf(o); H.nv = vs.length; H.nf = o.pm.faces.length;
      if (same) {
        let sc = 0, cnt = 0;
        for (const g of H.data.guides) {
          if (!g.v) continue; const A = g.v.map(i => V(...vs[i])), O = [0, 1, 2].map(k => V().fromArray(old.pos, g.tri * 9 + k * 3));
          const p = V().addScaledVector(A[0], g.b[0]).addScaledVector(A[1], g.b[1]).addScaledVector(A[2], g.b[2]);
          const ar = t => V().crossVectors(t[1].clone().sub(t[0]), t[2].clone().sub(t[0])).length(), s = Math.sqrt(ar(A) / (ar(O) || 1)) || 1, M = frame(...A).multiply(g.rf.clone().transpose()); sc += s; cnt++;
          for (let k = 0; k < K; k++) { const q = V().fromArray(g.T, k * 3).sub(V(...g.p)).applyMatrix4(M).multiplyScalar(clamp(s, .2, 5)).add(p); q.toArray(g.T, k * 3); }
          g.n = round(V(...g.n).applyMatrix4(M).toArray()); g.p = round(p.toArray()); pack(g);
        }
        H.data.sp *= cnt ? clamp(sc / cnt, .02, 50) : 1; const hd = findHead(o, H.S); if (Math.abs(hd.r / H.data.hd.r - sc / (cnt || 1)) < .4 * hd.r / H.data.hd.r) H.data.hd = hd; else { const q = cnt ? sc / cnt : 1; H.data.hd.r *= q; H.data.hd.h = H.data.hd.h.map(x => x * q); }
      }
      H.up = upLocal(o); bind(H); measure(H); buildField(H); H.fresh = true; children(H);
    }
    function attach(o, data) {
      drop(o.id);
      const H = { o, id: o.id, data, S: surface(o), sig: sigOf(o), nv: o.pm.verts.length, nf: o.pm.faces.length, fresh: true, wake: 0, acc: 0, time: 0, gust: 0, N: 0 };
      live.set(o.id, H); H.up = upLocal(o); data.p = { ...BASE, ...data.p }; data.hd = data.hd || findHead(o, H.S);
      for (const g of data.guides) if (!g.T) unpack(g);
      makeDraw(H); bind(H); measure(H); buildField(H); looks(H); children(H); return H;
    }
    function drop(id) { const H = live.get(id); if (!H) return; scene.remove(H.mesh); H.mesh.geometry.dispose(); H.mesh.material.dispose(); H.mesh.customDepthMaterial.dispose(); H.mesh.customDistanceMaterial.dispose(); if (H.u.hTex.value) H.u.hTex.value.dispose(); live.delete(id); }
    const store = H => { api.setData(H.o, { v: 1, look: H.data.look, off: H.data.off, p: H.data.p, sp: +H.data.sp.toPrecision(5), hd: H.data.hd, guides: H.data.guides.map(g => { const r = { p: g.p, n: g.n, q: g.q }; if (g.c) r.c = 1; if (g.a) r.a = 1; return r; }) }); };
    const save = (H, label) => { store(H); api.commit(label); };
    function sync() {   // after opening a scene or undo, rebuild from what is stored with each mesh
      const want = new Map(api.objects().filter(o => o.kind === 'mesh' && api.data(o)).map(o => [o.id, o]));
      for (const id of [...live.keys()]) if (!want.has(id) || live.get(id).o !== want.get(id)) drop(id);
      for (const [id, o] of want) if (!live.has(id)) attach(o, JSON.parse(JSON.stringify(api.data(o))));
      pickTarget(); render();
    }

    /* ===== movement ===== */
    const m4 = new THREE.Matrix4(), m4b = new THREE.Matrix4(), tv = [V(), V(), V()];
    function place(H) {   // where every root is right now, following the object, its rig and its blend shapes
      const { o, data } = H, gs = data.guides, G = gs.length; o.node.updateWorldMatrix(true, false);
      const Mw = o.node.matrixWorld, mi = o.node.morphTargetInfluences, bends = o.node.isSkinnedMesh || (mi && mi.some(x => x)), M = H.M;
      let moved = 0; const put = (i, e) => { for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) { const k = i * 12 + c * 3 + r, v = e[c * 4 + r]; moved = Math.max(moved, Math.abs(M[k] - v)); M[k] = v; } };
      if (!bends) for (let i = 0; i < G; i++) put(i, Mw.elements);
      else {
        if (o.node.skeleton) o.node.skeleton.bones.forEach(b => b.updateWorldMatrix(true, false));
        for (let i = 0; i < G; i++) {
          const g = gs[i]; if (g.tri == null) { put(i, Mw.elements); continue; }
          for (let k = 0; k < 3; k++) o.node.getVertexPosition(g.tri * 3 + k, tv[k]);
          const px = V().addScaledVector(tv[0], g.b[0]).addScaledVector(tv[1], g.b[1]).addScaledVector(tv[2], g.b[2]);
          m4.copy(frame(...tv)).multiply(m4b.copy(g.rf).transpose()); const q = V(...g.p).applyMatrix4(m4); m4.setPosition(px.sub(q)); put(i, m4.premultiply(Mw).elements);
        }
      }
      return moved;
    }
    function ensure(H) {
      const G = H.data.guides.length; if (H.M && H.M.length === G * 12 && H.u.hTex.value) return;
      H.M = new Float64Array(G * 12); H.P = new Float64Array(G * K * 3); H.Q = new Float64Array(G * K * 3); H.R = new Float64Array(G * K * 3); H.L = new Float64Array(G * K);
      if (H.u.hTex.value) H.u.hTex.value.dispose();
      const t = new THREE.DataTexture(new Float32Array(W * Math.max(1, G) * 4), W, Math.max(1, G), THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; H.u.hTex.value = t; H.fresh = true;
    }
    function targets(H) {   // the style, carried to where the roots are
      const { M, R, L } = H, gs = H.data.guides;
      for (let i = 0; i < gs.length; i++) { const T = gs[i].T, m = i * 12; for (let k = 0; k < K; k++) { const a = T[k * 3], b = T[k * 3 + 1], c = T[k * 3 + 2], j = (i * K + k) * 3; R[j] = M[m] * a + M[m + 3] * b + M[m + 6] * c + M[m + 9]; R[j + 1] = M[m + 1] * a + M[m + 4] * b + M[m + 7] * c + M[m + 10]; R[j + 2] = M[m + 2] * a + M[m + 5] * b + M[m + 8] * c + M[m + 11]; if (k) L[i * K + k] = Math.hypot(R[j] - R[j - 3], R[j + 1] - R[j - 2], R[j + 2] - R[j - 1]); } }
    }
    function step(H, h, sz) {   // one physics step: gravity, wind, springing back to the style, constant length, collision
      const { M, P, Q, R, L, F } = H, p = H.data.p, G = H.data.guides.length, hd = H.data.hd, damp = 1 - lerp(.09, .012, p.bounce), s0 = .004 + .5 * p.stiff * p.stiff, g = 45 * sz * p.grav * h * h;
      const wa = p.windDir * Math.PI / 180, t = H.time, gust = H.gust, ws = (p.wind * 60 + gust * 130) * sz * h * h, wx = Math.sin(wa), wz = Math.cos(wa); let most = 0;
      for (let i = 0; i < G; i++) {
        const o = i * K * 3, m = i * 12; P[o] = R[o]; P[o + 1] = R[o + 1]; P[o + 2] = R[o + 2];
        const a = M[m], b = M[m + 1], c = M[m + 2], d = M[m + 3], e = M[m + 4], f = M[m + 5], q = M[m + 6], r = M[m + 7], u = M[m + 8], det = a * (e * u - f * r) - d * (b * u - c * r) + q * (b * f - c * e) || 1e-12, iv = 1 / det, sc = Math.cbrt(Math.abs(det));
        const i0 = (e * u - f * r) * iv, i1 = (c * r - b * u) * iv, i2 = (b * f - c * e) * iv, i3 = (f * q - d * u) * iv, i4 = (a * u - c * q) * iv, i5 = (c * d - a * f) * iv, i6 = (d * r - e * q) * iv, i7 = (b * q - a * r) * iv, i8 = (a * e - b * d) * iv;
        const nz = Math.sin(t * 2.3 + R[o] * 3 / sz) * .5 + Math.sin(t * 5.1 + R[o + 2] * 4 / sz + R[o + 1] * 2 / sz) * .35, wk = ws * (.65 + nz), lift = ws * .25 * nz;
        for (let k = 1; k < K; k++) {
          const j = o + k * 3; let x = P[j], y = P[j + 1], z = P[j + 2]; const x0 = x, y0 = y, z0 = z, kt = k / (K - 1);
          x += (x - Q[j]) * damp + wx * wk * kt; y += (y - Q[j + 1]) * damp - g + lift * kt; z += (z - Q[j + 2]) * damp + wz * wk * kt;
          const s = k === 1 ? Math.max(.35, s0) : s0 * (1 - .55 * kt), tx = P[j - 3] + R[j] - R[j - 3], ty = P[j - 2] + R[j + 1] - R[j - 2], tz = P[j - 1] + R[j + 2] - R[j - 1];
          x += (tx - x) * s; y += (ty - y) * s; z += (tz - z) * s; const hs = s0 * .25; x += (R[j] - x) * hs; y += (R[j + 1] - y) * hs; z += (R[j + 2] - z) * hs;
          let dx = x - P[j - 3], dy = y - P[j - 2], dz = z - P[j - 1], l = L[i * K + k] / (Math.hypot(dx, dy, dz) || 1e-9); x = P[j - 3] + dx * l; y = P[j - 2] + dy * l; z = P[j - 1] + dz * l;
          let hit = false;
          if (F) {
            const wxp = x - M[m + 9], wyp = y - M[m + 10], wzp = z - M[m + 11], lx = i0 * wxp + i3 * wyp + i6 * wzp, ly = i1 * wxp + i4 * wyp + i7 * wzp, lz = i2 * wxp + i5 * wyp + i8 * wzp, mg = hd.r * (.03 + .045 * k / K) * .9, dd = fieldAt(F, lx, ly, lz);
            if (dd < mg) { const n = Math.min(mg - dd, hd.r * .5); x += (a * gr[0] + d * gr[1] + q * gr[2]) * n; y += (b * gr[0] + e * gr[1] + r * gr[2]) * n; z += (c * gr[0] + f * gr[1] + u * gr[2]) * n; hit = true; }
          }
          const fr = hit ? .55 : 0; Q[j] = x0 + (x - x0) * fr; Q[j + 1] = y0 + (y - y0) * fr; Q[j + 2] = z0 + (z - z0) * fr; P[j] = x; P[j + 1] = y; P[j + 2] = z;
          most = Math.max(most, Math.abs(x - x0) + Math.abs(y - y0) + Math.abs(z - z0));
        }
        Q[o] = P[o]; Q[o + 1] = P[o + 1]; Q[o + 2] = P[o + 2];
      }
      return most;
    }
    function upload(H) {
      const { P, M } = H, a = H.u.hTex.value.image.data, G = H.data.guides.length, n = [0, 0, 0];
      for (let i = 0; i < G; i++) {
        const o = i * K * 3, w = i * W * 4, m = i * 12; let px = 0, py = 0, pz = 0;
        for (let k = 0; k < K; k++) {
          const j = o + k * 3, q = w + k * 4; a[q] = P[j]; a[q + 1] = P[j + 1]; a[q + 2] = P[j + 2];
          const u = k < K - 1 ? j : j - 3; let tx = P[u + 3] - P[u], ty = P[u + 4] - P[u + 1], tz = P[u + 5] - P[u + 2]; const tl = Math.hypot(tx, ty, tz) || 1e-9; tx /= tl; ty /= tl; tz /= tl;
          if (!k) { const c = Math.abs(M[m] * tx + M[m + 1] * ty + M[m + 2] * tz) < .8 * Math.hypot(M[m], M[m + 1], M[m + 2]) ? 0 : 6; n[0] = M[m + c]; n[1] = M[m + c + 1]; n[2] = M[m + c + 2]; }
          const d = n[0] * tx + n[1] * ty + n[2] * tz; n[0] -= tx * d; n[1] -= ty * d; n[2] -= tz * d; const nl = Math.hypot(n[0], n[1], n[2]) || 1e-9; n[0] /= nl; n[1] /= nl; n[2] /= nl;
          const s = w + (K + k) * 4; a[s] = n[0]; a[s + 1] = n[1]; a[s + 2] = n[2];
        }
        for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) a[w + (2 * K + c) * 4 + r] = M[m + c * 3 + r];
      }
      H.u.hTex.value.needsUpdate = true;
    }
    function tick(H, dt) {
      const o = H.o, vis = !H.data.off && api.isShown(o) && H.data.guides.length > 0 && !document.body.classList.contains('sf'); H.mesh.visible = vis; if (!vis) { H.fresh = true; return; }
      ensure(H); const moved = place(H), p = H.data.p, m = H.M, sc = Math.cbrt(Math.abs(o.node.matrixWorld.determinant())) || 1, sz = H.data.hd.r * sc;
      H.u.uSize.value = sz; H.u.uPx.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, canvas.height);
      const phys = p.on && !brush && !H.still; H.gust = Math.max(0, H.gust - dt * 1.1);
      if (H.fresh || moved > 1e-7 * (1 + sz)) H.wake = 0;
      if (H.fresh || !phys) {
        if (!H.fresh && H.wake > 2) return; targets(H);
        if (H.fresh || !p.on) { H.P.set(H.R); H.Q.set(H.R); } else { for (let i = 0; i < H.P.length; i++) H.P[i] += (H.R[i] - H.P[i]) * .35; H.Q.set(H.P); H.wake = Math.min(H.wake, 1); }   // ease back to the style while brushing
        H.fresh = false; H.acc = 0; if (!phys) H.wake++; upload(H); return;
      }
      if (p.wind || H.gust) H.wake = 0; if (H.wake > 45) return;
      const x0 = H.R[0], y0 = H.R[1], z0 = H.R[2]; targets(H);
      if (Math.hypot(H.R[0] - x0, H.R[1] - y0, H.R[2] - z0) > 6 * sz) { H.P.set(H.R); H.Q.set(H.R); }     // jumped (new frame, moved far): start again from the style
      H.acc = Math.min(H.acc + dt, .05); const h = 1 / 120; let most = 0, n = 0;
      while (H.acc >= h) { H.acc -= h; H.time += h; most = Math.max(most, step(H, h, sz)); n++; }
      if (n && most < 2e-4 * sz) H.wake++; else if (n) H.wake = 0;
      upload(H);
    }

    /* ===== brushes ===== */
    const BR = { add: ['Add', 'Paint where hair grows'], remove: ['Remove', 'Rub hair away'], comb: ['Comb', 'Drag the way hair should lie'], grow: ['Longer', 'Hold and drag to grow it'], cut: ['Shorter', 'Trim it down'], puff: ['Puff', 'Lift it off the head'], flat: ['Flatten', 'Press it down'], smooth: ['Smooth', 'Even out neighbours'] };
    const ring = document.createElement('div'); ring.style.cssText = 'position:absolute;display:none;border:1.5px solid #ffd27a;box-shadow:0 0 0 1px rgba(0,0,0,.6);border-radius:50%;pointer-events:none;z-index:5;transform:translate(-50%,-50%)'; viewport.appendChild(ring);
    const at = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const pv = V();
    function brushWeight(H, i, k, c, mir) {   // how much the brush covers point k of guide i (mir: seen in the mirror)
      const T = H.data.guides[i].T, n = H.data.guides[i].n, M = H.o.node.matrixWorld, cx = H.data.hd.c[0]; let x = T[k * 3], nx = n[0]; if (mir) { x = 2 * cx - x; nx = -nx; }
      pv.set(mir ? 2 * cx - T[0] : T[0], T[1], T[2]).applyMatrix4(M); const cam = camera.position, L = pv.distanceTo(cam); const nw = V(nx, n[1], n[2]).transformDirection(M), face = ((cam.x - pv.x) * nw.x + (cam.y - pv.y) * nw.y + (cam.z - pv.z) * nw.z) / L; if (face < -.12) return 0;
      pv.set(x, T[k * 3 + 1], T[k * 3 + 2]).applyMatrix4(M).project(camera); if (pv.z > 1) return 0;
      const d = Math.hypot((pv.x + 1) / 2 * canvas.clientWidth - c.x, (1 - pv.y) / 2 * canvas.clientHeight - c.y); return d >= brushPx ? 0 : (1 - (d / brushPx) ** 2) ** 1.5;
    }
    function relength(H, g, len) { const T = g.T; for (let k = 1; k < K; k++) { const j = k * 3; for (let r = 0; r < 2; r++) { const dx = T[j] - T[j - 3], dy = T[j + 1] - T[j - 2], dz = T[j + 2] - T[j - 1], l = len / (Math.hypot(dx, dy, dz) || 1e-9); T[j] = T[j - 3] + dx * l; T[j + 1] = T[j - 2] + dy * l; T[j + 2] = T[j - 1] + dz * l; if (!r) pushOut(H, T, j, marginAt(H, k) * .8); } } }
    const segOf = g => { let l = 0; for (let k = 1; k < K; k++) l += Math.hypot(g.T[k * 3] - g.T[k * 3 - 3], g.T[k * 3 + 1] - g.T[k * 3 - 2], g.T[k * 3 + 2] - g.T[k * 3 - 1]); return l / (K - 1); };
    function addRoot(H, p, n) {
      const d = H.data; if (d.guides.length > 2000 || d.guides.some(g => (g.p[0] - p[0]) ** 2 + (g.p[1] - p[1]) ** 2 + (g.p[2] - p[2]) ** 2 < d.sp * d.sp)) return false;
      const g = { p: round(p), n: round(n), a: 1, c: 1 }, nb = d.guides.filter(q => (q.p[0] - p[0]) ** 2 + (q.p[1] - p[1]) ** 2 + (q.p[2] - p[2]) ** 2 < (d.sp * 2.2) ** 2 && q.n[0] * n[0] + q.n[1] * n[1] + q.n[2] * n[2] > .5);
      if (nb.length > 1) { g.T = new Float64Array(K * 3); for (let k = 0; k < K * 3; k++) g.T[k] = p[k % 3] + nb.reduce((s, q) => s + q.T[k] - q.p[k % 3], 0) / nb.length; relength(H, g, segOf(nb[0])); } else growGuide(H, g, Math.random);
      pack(g); d.guides.push(g); bindOne(H, g); return true;
    }
    function paint(H, c, dx, dy) {
      const d = H.data, gs = d.guides, both = mirror ? [false, true] : [false], hr = d.hd.r, cx = d.hd.c[0]; let hit = false;
      if (brush === 'add') {
        const r = canvas.getBoundingClientRect(), S = H.S;
        for (let i = 0; i < 7; i++) {
          const a = Math.random() * 6.283, q = i ? Math.sqrt(Math.random()) * brushPx : 0, h = api.pick({ clientX: r.left + c.x + Math.cos(a) * q, clientY: r.top + c.y + Math.sin(a) * q }, H.o); if (!h) continue; hit = true;
          const t = h.faceIndex, lp = h.point.clone(); let b; if (H.o.skin || (H.o.shapes || []).length) { const A = [0, 1, 2].map(k => H.o.node.getVertexPosition(t * 3 + k, V())), bc = THREE.Triangle.getBarycoord(H.o.node.worldToLocal(lp), ...A, V()); b = bc ? bc.toArray() : [.34, .33, .33]; } else { H.o.node.worldToLocal(lp); closest(S, t, lp.x, lp.y, lp.z); b = [cp.u, cp.v, cp.w]; }
          const p = [0, 1, 2].map(k => S.pos[t * 9 + k] * b[0] + S.pos[t * 9 + 3 + k] * b[1] + S.pos[t * 9 + 6 + k] * b[2]), n = triNormal(S, t, ...b);
          if (addRoot(H, p, n)) stroke.roots = true;
          if (mirror) { const mr = nearestTri(S, [2 * cx - p[0], p[1], p[2]], [-n[0], n[1], n[2]]); if (mr && mr.d < d.sp && addRoot(H, mr.p, mr.n)) stroke.roots = true; }
        }
        return hit;
      }
      if (brush === 'remove') { const n = gs.length; d.guides = gs.filter((g, i) => { for (const m of both) if (brushWeight(H, i, 0, c, m) > .05) { hit = true; return false; } return true; }); if (d.guides.length !== n) stroke.roots = true; return hit; }
      const inv = H.o.node.matrixWorld.clone().invert(), right = V().setFromMatrixColumn(camera.matrixWorld, 0), up = V().setFromMatrixColumn(camera.matrixWorld, 1), px = H.u.uPx.value * canvas.height / canvas.clientHeight;
      const src = brush === 'smooth' ? gs.map(g => Float64Array.from(g.T)) : null;
      for (let i = 0; i < gs.length; i++) {
        const g = gs[i], T = g.T; let any = 0; const seg = segOf(g);
        for (const m of both) {
          if (brush === 'comb') {
            if (!dx && !dy) { for (let k = 0; k < K && !hit; k++) hit = brushWeight(H, i, k, c, m) > 0; continue; }
            for (let k = 1; k < K; k++) { const w = brushWeight(H, i, k, c, m) * Math.min(1, k / 3); if (!w) continue; const dist = pv.set(T[k * 3], T[k * 3 + 1], T[k * 3 + 2]).applyMatrix4(H.o.node.matrixWorld).distanceTo(camera.position), mv = V().addScaledVector(right, dx * px * dist).addScaledVector(up, -dy * px * dist).transformDirection(inv).multiplyScalar(Math.hypot(dx, dy) * px * dist / (Math.cbrt(Math.abs(H.o.node.matrixWorld.determinant())) || 1)); T[k * 3] += (m ? -mv.x : mv.x) * w; T[k * 3 + 1] += mv.y * w; T[k * 3 + 2] += mv.z * w; any = 1; }
          } else {
            let w = 0; for (let k = 0; k < K; k += 2) w = Math.max(w, brushWeight(H, i, k, c, m)); if (!w) continue; any = Math.max(any, w);
            if (brush === 'puff' || brush === 'flat') for (let k = 1; k < K; k++) { const s = (brush === 'puff' ? .05 : -.05) * hr * w * k / (K - 1); T[k * 3] += g.n[0] * s; T[k * 3 + 1] += g.n[1] * s; T[k * 3 + 2] += g.n[2] * s; }
            if (brush === 'smooth') { const nb = []; for (let j = 0; j < gs.length; j++) if (j !== i && (gs[j].p[0] - g.p[0]) ** 2 + (gs[j].p[1] - g.p[1]) ** 2 + (gs[j].p[2] - g.p[2]) ** 2 < (d.sp * 2.2) ** 2) nb.push(j); if (nb.length) for (let k = 3; k < K * 3; k++) { let s = 0; for (const j of nb) s += src[j][k] - gs[j].p[k % 3]; T[k] += (g.p[k % 3] + s / nb.length - T[k]) * .25 * w; } }
          }
        }
        if (!any) continue; hit = true; g.c = 1; relength(H, g, clamp(seg * (brush === 'grow' ? 1 + .05 * any : brush === 'cut' ? 1 - .06 * any : 1), hr * .008, hr * 1.5)); pack(g); stroke && (stroke.changed = true);
      }
      return hit;
    }
    function strokeFlush(H, end) { const now = performance.now(); if (!end && now - (stroke.last || 0) < 90) return; stroke.last = now; if (stroke.roots) { H.rootVer = (H.rootVer || 0) + 1; H.M = null; stroke.dirty = true; } if (stroke.roots || stroke.changed) children(H); stroke.roots = stroke.changed = false; }
    const tool = {
      name: 'Hair', hint: 'Drag on the hair to brush it. Drag the background to turn around. [ and ] change the size. Esc finishes.',
      down(e) { const H = live.get(cur); if (!H) return false; const c = at(e); if (H.M == null) ensure(H); stroke = { x: c.x, y: c.y }; const hit = paint(H, c, 0, 0) || !!api.pick(e, H.o); if (!hit) { stroke = null; return false; } H.wake = 0; strokeFlush(H); return true; },
      move(e, busy) { const c = at(e); ring.style.display = 'block'; ring.style.left = c.x + 'px'; ring.style.top = c.y + 'px'; ring.style.width = ring.style.height = brushPx * 2 + 'px'; const H = live.get(cur); if (!busy || !stroke || !H) return; paint(H, c, c.x - stroke.x, c.y - stroke.y); stroke.x = c.x; stroke.y = c.y; H.wake = 0; strokeFlush(H); },
      up() { const H = live.get(cur); if (!H || !stroke) return; strokeFlush(H, true); stroke = null; measure(H); if (H.F && H.F.need < H.maxLen * .9) buildField(H); H.fresh = false; save(H, 'Hair: ' + BR[brush][0]); render(); },
      leave() { ring.style.display = 'none'; },
      key(e) { if (e.key === '[' || e.key === ']') { brushPx = clamp(brushPx * (e.key === '[' ? .8 : 1.25), 8, 250); ring.style.width = ring.style.height = brushPx * 2 + 'px'; render(); return true; } return false; },
      exit() { brush = null; stroke = null; ring.style.display = 'none'; for (const H of live.values()) H.wake = 0; render(); }
    };
    function setBrush(b) { if (!b || brush === b) { api.stopTool(); return; } const was = brush; brush = b; if (!was) { api.useTool(tool); brush = b; } render(); }

    /* ===== turn it into a normal mesh ===== */
    function toMesh(H, kind, thick) {
      const d = H.data, p = d.p, gs = d.guides, hr = d.hd.r, verts = [], faces = [], colors = [], sI = [], sW = [], c0 = new THREE.Color(p.root), c1 = new THREE.Color(p.tip), sk = H.o.skin; ensure(H);
      const shape = gs.map((g, i) => {   // what is on screen now, brought back to the mesh's rest pose
        if (!H.P || H.fresh) return g.T; const m = new THREE.Matrix4(), M = H.M, k = i * 12; m.set(M[k], M[k + 3], M[k + 6], M[k + 9], M[k + 1], M[k + 4], M[k + 7], M[k + 10], M[k + 2], M[k + 5], M[k + 8], M[k + 11], 0, 0, 0, 1); m.invert(); const T = new Float64Array(K * 3); for (let q = 0; q < K; q++) V().fromArray(H.P, (i * K + q) * 3).applyMatrix4(m).toArray(T, q * 3); return T;
      });
      const curve = (T, t, out) => { const s = t * (K - 1), i = Math.min(K - 2, Math.floor(s)), f = s - i; for (let a = 0; a < 3; a++) { const b = T[i * 3 + a], c = T[i * 3 + 3 + a], x = i ? T[i * 3 - 3 + a] : 2 * b - c, y = i < K - 2 ? T[i * 3 + 6 + a] : 2 * c - b; out.setComponent(a, .5 * (2 * b + (c - x) * f + (2 * x - 5 * b + 4 * c - y) * f * f + (3 * b - x - 3 * c + y) * f ** 3)); } return out; };
      const lock = (get, g, phase, rad, sides, rings, flat) => {
        const pts = []; for (let r = 0; r <= rings; r++) pts.push(get(r / rings, V()));
        let N = V(1, 0, 0); if (Math.abs(N.dot(pts[1].clone().sub(pts[0]).normalize())) > .8) N.set(0, 0, 1);
        const fr = pts.map((_, r) => { const T = pts[Math.min(rings, r + 1)].clone().sub(pts[Math.max(0, r - 1)]).normalize(); N = N.clone().addScaledVector(T, -N.dot(T)).normalize(); return { T, N, B: V().crossVectors(T, N) }; });
        const cp2 = pts.map((q, r) => { const t = r / rings, a = phase + 6.2832 * p.turns * t, cr = p.curl * hr * .2 * smooth(0, .3, t); return q.clone().addScaledVector(fr[r].N, Math.cos(a) * cr).addScaledVector(fr[r].B, Math.sin(a) * cr); });
        if (!flat) cp2[0].addScaledVector(V(...g.n), -rad * .5);
        let n0 = V(...g.n); const base = verts.length, n = sides;
        for (let r = 0; r <= rings; r++) {
          const t = r / rings, T = cp2[Math.min(rings, r + 1)].clone().sub(cp2[Math.max(0, r - 1)]).normalize(); if (Math.abs(n0.dot(T)) > .98) n0 = fr[r].N.clone(); n0 = n0.clone().addScaledVector(T, -n0.dot(T)).normalize(); const B = V().crossVectors(T, n0), w = rad * (flat ? 1 - .85 * t * t : (.7 + .3 * smooth(0, .25, t)) * (1 - t ** 2.4) + .07);
          for (let s = 0; s < n; s++) { const a = flat ? (s ? 0 : Math.PI) : 6.2832 * s / n; const v = cp2[r].clone().addScaledVector(B, Math.cos(a) * w).addScaledVector(n0, flat ? 0 : Math.sin(a) * w * .75); verts.push(v.toArray()); const c = c0.clone().lerp(c1, smooth(.05, 1, t)); colors.push([c.r, c.g, c.b]); if (sk) for (let k = 0; k < 4; k++) { sI.push(sk.idx[g.v[0] * 4 + k]); sW.push(sk.wts[g.v[0] * 4 + k]); } }
          if (r) { const a = base + (r - 1) * n, b = base + r * n; if (flat) faces.push([a, a + 1, b + 1, b]); else for (let s = 0; s < n; s++) { const q = (s + 1) % n; faces.push([a + s, b + s, b + q, a + q]); } }
        }
        if (!flat) { faces.push(Array.from({ length: n }, (_, s) => base + s)); faces.push(Array.from({ length: n }, (_, s) => base + rings * n + n - 1 - s)); }
      };
      const ph = i => { const x = Math.sin(i * 12.9898) * 43758.5453; return 6.2832 * (x - Math.floor(x)); }, rings = p.curl > .05 ? Math.min(40, Math.round(8 + p.turns * 6)) : 10;
      if (kind === 'locks') gs.forEach((g, i) => lock((t, o) => curve(shape[i], t, o), g, ph(i), d.sp * .72 * thick, 7, rings, false));
      else {
        const { rt, gi, rs } = H.kids, w = H.mesh.geometry.attributes.hW.array, n = Math.min(H.N, 2500), a = V();
        for (let q = 0; q < n; q++) {
          const g0 = gs[gi[q * 3]]; lock((t, o) => { const tt = t * (1 - p.rand * rs[q * 4]), cl = p.clump * smooth(0, .8, tt), k = 1 - .93 * p.clump * tt ** .7; o.set(0, 0, 0); for (let j = 0; j < 3; j++) { const wj = lerp(w[q * 3 + j], j ? 0 : 1, cl); if (!wj) continue; const i = gi[q * 3 + j]; curve(shape[i], tt, a); a.x += (rt[q * 3] - gs[i].p[0]) * k; a.y += (rt[q * 3 + 1] - gs[i].p[1]) * k; a.z += (rt[q * 3 + 2] - gs[i].p[2]) * k; o.addScaledVector(a, wj); } return o; }, g0, lerp(6.2832 * rs[q * 4 + 1], ph(gi[q * 3]), p.clump), hr * .03 * thick, 2, Math.min(rings, 16), true);
        }
      }
      const m = api.addMesh({ name: H.o.name.replace(/\d+$/, '') + '_hair', verts, faces, colors, roughness: .55, smoothAngle: 80, doubleSided: kind !== 'locks', like: H.o, skinIndex: sk ? sI : null, skinWeight: sW });
      d.off = true; store(H); api.stopTool(); api.select(m.id); api.commit('Hair to mesh');
      api.toast(`Made ${m.name} with ${faces.length.toLocaleString()} faces. The live hair is hidden so you do not see both.`); return m;
    }
    /* ===== for Nomad and other paint-on-the-points sculpting apps: every strand becomes a thin solid, and the look is baked into the point colors ===== */
    function bakeHair(H, budget, thick) {
      const d = H.data, p = d.p, gs = d.guides, G = gs.length; ensure(H); if (H.fresh || !H.P) { place(H); targets(H); H.P.set(H.R); H.Q.set(H.R); }
      const { P, M } = H, { rt, gi, rs } = H.kids, W3 = H.mesh.geometry.attributes.hW.array, sc = Math.cbrt(Math.abs(H.o.node.matrixWorld.determinant())) || 1, hr = d.hd.r * sc, sides = p.width > 4 ? 5 : 4;
      const c0 = new THREE.Color(p.root), c1 = new THREE.Color(p.tip), shade = .4 / Math.max(1, p.len * 1.4), rings = p.curl > .05 ? Math.min(36, Math.round(8 + p.turns * 4)) : p.len < .4 ? 5 : 11;
      const nU = p.width > 4 ? 0 : G, uS = 8, uR = Math.min(rings, 14), n = Math.max(1, Math.min(H.N, Math.floor((budget - nU * uS * (uR + 1)) / (sides * (rings + 1)))));
      const pos = [], col = [], idx = [], ph = i => { const x = Math.sin(i * 12.9898) * 43758.5453; return 6.2832 * (x - Math.floor(x)); };
      const curve = (g, t, o) => { const s = t * (K - 1), i = Math.min(K - 2, Math.floor(s)), f = s - i, b0 = (g * K + i) * 3; for (let a = 0; a < 3; a++) { const b = P[b0 + a], c = P[b0 + 3 + a], x = i ? P[b0 - 3 + a] : 2 * b - c, y = i < K - 2 ? P[b0 + 6 + a] : 2 * c - b; o[a] = .5 * (2 * b + (c - x) * f + (2 * x - 5 * b + 4 * c - y) * f * f + (3 * b - x - 3 * c + y) * f * f * f); } return o; };
      const T = V(), N = V(), B = V(), q = [0, 0, 0];
      const tube = (get, ns, nr, rad, tt1, phase, tone, up, fz, chunky) => {
        const pts = [], base = pos.length / 3; for (let r = 0; r <= nr; r++) pts.push(V(...get(r / nr * tt1)));
        N.set(1, 0, 0); if (Math.abs(N.dot(T.copy(pts[1]).sub(pts[0]).normalize())) > .8) N.set(0, 0, 1);
        const line = pts.map((a, r) => {   // the same curl and frizz as on screen
          T.copy(pts[Math.min(nr, r + 1)]).sub(pts[Math.max(0, r - 1)]).normalize(); N.addScaledVector(T, -N.dot(T)).normalize(); B.crossVectors(T, N);
          const tt = r / nr * tt1, an = phase + 6.2832 * p.turns * tt, cr = !fz ? 0 : p.curl * hr * .2 * smooth(0, .3, tt), f = fz ? p.frizz * hr * .07 * tt * (.4 + fz[0]) : 0;
          return a.clone().addScaledVector(N, Math.cos(an) * cr + (f && f * Math.sin(tt * 21 + fz[1] * 50))).addScaledVector(B, Math.sin(an) * cr + (f && f * Math.sin(tt * 17 + fz[2] * 70)));
        });
        N.copy(up);
        for (let r = 0; r <= nr; r++) {
          T.copy(line[Math.min(nr, r + 1)]).sub(line[Math.max(0, r - 1)]).normalize(); if (Math.abs(N.dot(T)) > .98) N.set(T.y, T.z, T.x); N.addScaledVector(T, -N.dot(T)).normalize(); B.crossVectors(T, N);
          const t = r / nr, tt = t * tt1, w = rad * (chunky ? (.7 + .3 * smooth(0, .25, t)) * (1 - .9 * t ** 2.4) : 1 - .8 * t * t), k = smooth(.05, 1, tt), l = tone * lerp(.45, 1, smooth(0, shade, tt)), c = line[r]; if (!r) c.addScaledVector(up, -hr * .03); if (!fz) c.addScaledVector(up, -rad * .75);   // rooted just under the skin, and the body sits behind the strands
          for (let s = 0; s < ns; s++) { const a = 6.2832 * s / ns, x = Math.cos(a) * w, y = Math.sin(a) * w * (chunky ? .7 : 1); pos.push(c.x + B.x * x + N.x * y, c.y + B.y * x + N.y * y, c.z + B.z * x + N.z * y); col.push(Math.min(1, lerp(c0.r, c1.r, k) * l), Math.min(1, lerp(c0.g, c1.g, k) * l), Math.min(1, lerp(c0.b, c1.b, k) * l)); }
          if (r) { const a = base + (r - 1) * ns, b = base + r * ns; for (let s = 0; s < ns; s++) { const e = (s + 1) % ns; idx.push(a + s, b + s, b + e, a + s, b + e, a + e); } }
        }
        const z = base + nr * ns; for (let s = 1; s < ns - 1; s++) { idx.push(base, base + s, base + s + 1); idx.push(z, z + s + 1, z + s); }
      };
      const upOf = i => { const m = i * 12, g = gs[i].n; return V(M[m] * g[0] + M[m + 3] * g[1] + M[m + 6] * g[2], M[m + 1] * g[0] + M[m + 4] * g[1] + M[m + 7] * g[2], M[m + 2] * g[0] + M[m + 5] * g[1] + M[m + 8] * g[2]).normalize(); };
      for (let i = 0; i < nU; i++) tube(t => curve(i, t, [0, 0, 0]), uS, uR, d.sp * sc * .42, .9, ph(i), .72, upOf(i), null, true);   // darker body underneath, so no skin shows through
      const rad = p.width * hr * .0042 * (p.width > 4 ? .8 : Math.sqrt(H.N / n) * 1.25) * thick;
      for (let s = 0; s < n; s++) {
        const g0 = gi[s * 3];
        tube(tt => {
          const cl = p.clump * smooth(0, .8, tt), k = 1 - .93 * p.clump * tt ** .7, o = [0, 0, 0];
          for (let j = 0; j < 3; j++) { const wj = lerp(W3[s * 3 + j], j ? 0 : 1, cl); if (wj < .002) continue; const i = gi[s * 3 + j], m = i * 12, x = rt[s * 3], y = rt[s * 3 + 1], z = rt[s * 3 + 2]; curve(i, tt, q); for (let a = 0; a < 3; a++) o[a] += wj * (q[a] + (M[m + a] * x + M[m + 3 + a] * y + M[m + 6 + a] * z + M[m + 9 + a] - P[i * K * 3 + a]) * k); }
          return o;
        }, sides, rings, rad, 1 - p.rand * rs[s * 4], lerp(6.2832 * rs[s * 4 + 1], ph(g0), p.clump), (.72 + .56 * rs[s * 4 + 2]) * (p.width > 4 ? 1.05 : 1.3), upOf(g0), [rs[s * 4], rs[s * 4 + 1], rs[s * 4 + 2]], p.width > 4);
      }
      return solid(H.o.name.replace(/\d+$/, '') + '_hair', pos, col, idx, .55);
    }
    function solid(name, pos, col, idx, rough) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: rough, metalness: 0 })); m.name = name; m.material.name = name; return m;
    }
    function bakeModel(o, H) {   // the model as posed right now, with its color and texture baked into the points
      const g = o.node.geometry, cv = g.userData.cornerVert, uv = g.attributes.uv, vc = g.attributes.color, mat = [].concat(o.node.material)[0], n = o.pm.verts.length, map = new Int32Array(n).fill(-1), pos = [], col = [], cnt = [], idx = [], v = V(), base = new THREE.Color(o.mat && o.mat.color || '#ffffff'), c = new THREE.Color();
      let px = null, iw = 0, ih = 0; const im = mat && mat.map && mat.map.image;
      if (im && uv) try { const k = Math.min(1, 2048 / Math.max(im.width, im.height)), cn = document.createElement('canvas'); iw = cn.width = Math.max(1, Math.round(im.width * k)); ih = cn.height = Math.max(1, Math.round(im.height * k)); const x = cn.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, iw, ih); px = x.getImageData(0, 0, iw, ih).data; } catch (e) { px = null; }
      const rep = mat && mat.map ? mat.map.repeat : { x: 1, y: 1 }, flip = !(mat && mat.map) || mat.map.flipY, wrap = x => x - Math.floor(x); o.node.updateWorldMatrix(true, false); if (o.node.skeleton) o.node.skeleton.bones.forEach(b => b.updateWorldMatrix(true, false));
      for (let k = 0; k < cv.length; k++) {
        const i = cv[k]; let j = map[i]; if (j < 0) { j = map[i] = cnt.length; o.node.getVertexPosition(k, v).applyMatrix4(o.node.matrixWorld); pos.push(v.x, v.y, v.z); col.push(0, 0, 0); cnt.push(0); }
        c.copy(base); if (vc && o.vcol) { c.r *= vc.getX(k); c.g *= vc.getY(k); c.b *= vc.getZ(k); }
        if (px) { const x = Math.min(iw - 1, Math.floor(wrap(uv.getX(k) * rep.x) * iw)), t = wrap(uv.getY(k) * rep.y), y = Math.min(ih - 1, Math.floor((flip ? 1 - t : t) * ih)), q = (Math.max(0, y) * iw + x) * 4, tc = new THREE.Color().setRGB(px[q] / 255, px[q + 1] / 255, px[q + 2] / 255, THREE.SRGBColorSpace); c.multiply(tc); }
        col[j * 3] += c.r; col[j * 3 + 1] += c.g; col[j * 3 + 2] += c.b; cnt[j]++; idx.push(j);
      }
      for (let j = 0; j < cnt.length; j++) for (let a = 0; a < 3; a++) col[j * 3 + a] /= cnt[j];
      if (H) {   // tint the skin under the hair, so gaps between strands do not flash bare
        const rc = new THREE.Color(H.data.p.root).multiplyScalar(.8), R = H.data.sp * 1.15, vs = o.pm.verts;
        for (let i = 0; i < n; i++) { const j = map[i]; if (j < 0) continue; let m = 1e9; for (const g of H.data.guides) { const e = (g.p[0] - vs[i][0]) ** 2 + (g.p[1] - vs[i][1]) ** 2 + (g.p[2] - vs[i][2]) ** 2; if (e < m) m = e; } const k = 1 - smooth(.55, 1, Math.sqrt(m) / R); if (k) { col[j * 3] = lerp(col[j * 3], rc.r, k); col[j * 3 + 1] = lerp(col[j * 3 + 1], rc.g, k); col[j * 3 + 2] = lerp(col[j * 3 + 2], rc.b, k); } }
      }
      return solid(o.name, pos, col, idx, o.mat && o.mat.roughness != null ? o.mat.roughness : .6);
    }
    async function toNomad(H, budget, thick, withModel) {
      const list = [bakeHair(H, budget, thick)]; if (withModel) list.unshift(bakeModel(H.o, H));
      const tris = list.reduce((s, m) => s + m.geometry.index.count / 3, 0), bytes = await api.saveGLB(list[list.length - 1].name, list);
      list.forEach(m => { m.geometry.dispose(); m.material.dispose(); }); return { tris, bytes };
    }
    function nomadDialog(H) {
      api.modal('Save hair for Nomad', `<p>Saves a <b>.glb</b> file where the strands are real shapes and their colors and shading are baked in, so it looks close to what you see here. The skin under the hair is tinted to match. It is saved the way it hangs right now.</p>
<div class="row"><label>Detail</label><select id="hairDet"><option value="90000">Light, for a phone</option><option value="260000" selected>Normal</option><option value="600000">High</option></select></div><div class="row"><label>Thickness</label><input id="hairThick" type="range" min="0.5" max="3" step="0.05" value="1"></div><div class="row"><label>Add model too</label><input id="hairWith" type="checkbox" checked style="justify-self:start"></div>
<p style="color:var(--muted)">With the model included, the hair lines up with it. It does not move by itself in Nomad.</p>`,
        [{ label: 'Cancel' }, { label: 'Save file', primary: true, fn: () => { const q = x => document.querySelector(x), a = [+q('#hairDet').value, +q('#hairThick').value, q('#hairWith').checked]; api.toast('Baking the hair…'); setTimeout(() => toNomad(H, ...a).catch(e => { console.error(e); api.toast('Could not save the hair: ' + e.message); }), 60); } }]);
    }
    function meshDialog(H) {
      api.modal('Turn hair into a model', `<p>Makes an ordinary mesh you can sculpt, print or export. The live hair is hidden but kept, so you can come back to it.</p><p><b>Solid locks</b> are thick and closed, for 3D printing and cartoon hair.<br><b>Thin strips</b> are flat ribbons, for games and renders. They are too thin to print.</p><label>Thickness <input id="hairThick" type="range" min="0.4" max="2" step="0.05" value="1"></label>${H.o.skin ? '<p>It will follow the same rig as your character.</p>' : ''}`,
        [{ label: 'Cancel' }, { label: 'Thin strips', fn: () => { toMesh(H, 'strips', +document.querySelector('#hairThick').value); } }, { label: 'Solid locks', primary: true, fn: () => { toMesh(H, 'locks', +document.querySelector('#hairThick').value); } }]);
    }

    /* ===== the panel ===== */
    const okMesh = o => o && o.kind === 'mesh' && !o.ref && !o.draw2d;
    function pickTarget() { const s = api.selection().filter(okMesh).pop(); if (s && /_hair\d*$/.test(s.name) && !live.has(s.id) && live.has(cur)) return; const all = api.objects().filter(okMesh); if (s) { cur = s.id; return; } if (!okMesh(api.get(cur))) cur = all.length === 1 ? all[0].id : live.size === 1 ? [...live.keys()][0] : null; }
    function applyLook(name) {
      const o = api.get(cur); if (!o) return; const H0 = live.get(cur), keep = H0 ? { root: H0.data.p.root, tip: H0.data.p.tip, on: H0.data.p.on, wind: H0.data.p.wind, windDir: H0.data.p.windDir } : {};
      const L = LOOKS[name], same = H0 && !H0.data.off && H0.data.guides.length && (L.area || 'scalp') === H0.data.p.area && !L.cover;
      const data = { v: 1, look: name, p: { ...BASE, ...keep, ...L, ...(same ? { cover: H0.data.p.cover } : {}) }, guides: same ? H0.data.guides.map(g => ({ p: g.p, n: g.n, q: g.q, ...(g.a ? { a: 1 } : {}) })) : [], sp: same ? H0.data.sp : 1, hd: H0 ? H0.data.hd : null };
      const H = attach(o, data); if (!same) { cover(H); H.data.guides.forEach(g => growGuide(H, g)); bind(H); } if (data.p.area === 'whole') H.F = null; restyle(H); save(H, 'Hair: ' + name); render();
      if (!data.guides.length) api.toast('No good spot was found by itself. Pick the Add brush and paint where hair should grow.');
    }
    const row = (k, l, a, b, s, tip) => { const H = live.get(cur); return `<div class="row" title="${tip || ''}"><label>${l}</label><input type="range" data-h="${k}" min="${a}" max="${b}" step="${s}" value="${H.data.p[k]}"></div>`; };
    const B = (a, l, on, tip) => `<button class="btn sm ${on ? 'primary' : ''}" data-hb="${a}" title="${tip || ''}">${l}</button>`;
    function render() {
      if (!panel || !panel.isOpen) return; const o = api.get(cur), H = live.get(cur), el = panel.el, top = el.scrollTop;
      if (!o) { el.innerHTML = '<div class="note" style="padding-top:10px">Click the model that should have hair.</div>'; return; }
      let h = `<div class="note" style="padding-top:8px">Hair on <b>${api.escape(o.name)}</b></div><div class="sec"><h4>1. Pick a look</h4><div class="btns">${Object.keys(LOOKS).map(k => B('look:' + k, k, H && H.data.look === k)).join('')}</div>`;
      if (H) {
        const p = H.data.p;
        if (p.area !== 'whole') h += row('cover', 'Covers', 0, 1, .01, 'How far down the hairline comes') + `<div class="note">If it landed in the wrong place, use Remove and Add below.</div>`;
        h += `</div><div class="sec"><h4>2. Shape it</h4><div class="btns">${Object.entries(BR).map(([k, [l, t]]) => B('br:' + k, l, brush === k, t)).join('')}</div><div class="row"><label>Brush size</label><input type="range" data-hs="size" min="8" max="250" value="${brushPx}"></div><div class="row"><label>Mirror sides</label><input type="checkbox" data-hs="mirror" ${mirror ? 'checked' : ''} style="justify-self:start"></div>${brush ? `<div class="note">${BR[brush][1]}. Press Esc or click it again when you are done.</div>` : ''}</div>
<div class="sec"><h4>3. Adjust</h4>${row('len', 'Length', .05, 4, .01)}${row('lift', 'Volume', 0, 1, .01)}${row('droop', 'Hang', 0, 1, .01)}${row('curl', 'Curl', 0, 1.5, .01)}${row('turns', 'Curl tightness', .5, 12, .1)}${row('clump', 'Clumping', 0, 1, .01)}${row('frizz', 'Frizz', 0, 1.5, .01)}${row('rand', 'Uneven ends', 0, .8, .01)}${row('width', 'Thickness', .4, 16, .1)}${row('strands', 'Amount', 200, 40000, 100, 'More strands look fuller and need a faster computer')}${row('sheen', 'Shine', 0, 1.5, .01)}
<div class="note">Length, Volume and Hang leave hair you have brushed alone.</div></div>
<div class="sec"><h4>Color</h4><div class="btns">${COLORS.map(([n, a, b], i) => `<button class="btn sm" data-hb="col:${i}" title="${n}" aria-label="${n}" style="width:30px;background:linear-gradient(${a},${b})"></button>`).join('')}</div><div class="row"><label>Roots / tips</label><div class="duo"><input type="color" data-h="root" value="${p.root}"><input type="color" data-h="tip" value="${p.tip}"></div></div></div>
<div class="sec"><h4>4. Movement</h4><div class="row"><label>Physics</label><input type="checkbox" data-h="on" ${p.on ? 'checked' : ''} style="justify-self:start"></div>${p.on ? row('stiff', 'Stiffness', 0, 1, .01, 'High keeps the style, low swings freely') + row('bounce', 'Bounce', 0, 1, .01) + row('grav', 'Gravity', 0, 3, .05) + row('wind', 'Wind', 0, 1, .01) + row('windDir', 'Wind from', 0, 360, 5) + `<div class="btns">${B('gust', 'Gust of wind')}${B('keep', 'Keep this shape', 0, 'Make the way it hangs right now the new style')}</div><div class="note">Move the model or play its animation to see it swing.${brush ? ' Physics waits while a brush is on.' : ''}</div>` : ''}</div>
<div class="sec"><h4>Finish</h4><div class="btns">${B('mesh', 'Turn into a model…', 1, 'For printing, sculpting, OBJ, STL and GLB')}${B('nomad', 'Save for Nomad…', 1, 'A .glb with the strands and colors baked in')}${B('hide', H.data.off ? 'Show live hair' : 'Hide live hair')}${B('del', 'Remove hair')}</div><div class="note">Live hair is saved in your scene. Exports only include it after you turn it into a model.</div></div>`;
      } else h += `</div><div class="note">One click grows it on top of the head. You can comb, cut and move it afterwards.</div>`;
      el.innerHTML = h; el.scrollTop = top;
    }
    panel = api.addPanel({ title: 'Hair', width: 300, onClose: () => api.stopTool() });
    panel.root.style.right = 'auto'; panel.root.style.left = '8px';
    panel.el.addEventListener('click', e => {
      const b = e.target.closest('[data-hb]'); if (!b) return; const [a, v] = b.dataset.hb.split(':'), H = live.get(cur);
      if (a === 'look') { api.stopTool(); applyLook(v); }
      else if (!H) return;
      else if (a === 'br') { if (H.data.off) { H.data.off = false; H.fresh = true; } setBrush(v); }
      else if (a === 'col') { H.data.p.root = COLORS[v][1]; H.data.p.tip = COLORS[v][2]; looks(H); save(H, 'Hair color'); render(); }
      else if (a === 'gust') { H.gust = 1; H.wake = 0; }
      else if (a === 'keep') { if (!H.P) return; const M = H.M; H.data.guides.forEach((g, i) => { const k = i * 12, m = new THREE.Matrix4().set(M[k], M[k + 3], M[k + 6], M[k + 9], M[k + 1], M[k + 4], M[k + 7], M[k + 10], M[k + 2], M[k + 5], M[k + 8], M[k + 11], 0, 0, 0, 1).invert(); for (let q = 1; q < K; q++) V().fromArray(H.P, (i * K + q) * 3).applyMatrix4(m).toArray(g.T, q * 3); g.c = 1; pack(g); }); H.fresh = true; children(H); save(H, 'Hair: keep shape'); api.toast('Kept. This is the new style.'); }
      else if (a === 'mesh') meshDialog(H);
      else if (a === 'nomad') nomadDialog(H);
      else if (a === 'hide') { H.data.off = !H.data.off; H.fresh = true; save(H, H.data.off ? 'Hide hair' : 'Show hair'); render(); }
      else if (a === 'del') { api.stopTool(); const o = H.o; drop(o.id); api.setData(o, null); api.commit('Remove hair'); render(); }
    });
    let pend = 0;
    const change = (e, done) => {
      const t = e.target, s = t.dataset.hs, k = t.dataset.h, H = live.get(cur);
      if (s === 'size') { brushPx = +t.value; return; } if (s === 'mirror') { mirror = t.checked; return; }
      if (!k || !H) return; const v = t.type === 'checkbox' ? t.checked : t.type === 'color' ? t.value : +t.value; H.data.p[k] = v; looks(H);
      const heavy = { cover: () => { cover(H, true); H.data.guides.forEach(g => { if (!g.T) growGuide(H, g); }); bind(H); restyle(H); H.M = null; }, strands: () => children(H), len: () => restyle(H), lift: () => restyle(H), droop: () => restyle(H) }[k];
      if (heavy) { if (done) { clearTimeout(pend); pend = 0; heavy(); } else if (!pend) pend = setTimeout(() => { pend = 0; if (live.get(H.id) === H) heavy(); }, 40); }
      if (done) { if (k === 'on') { H.fresh = true; render(); } save(H, 'Hair: ' + (t.closest('.row').firstChild.textContent || k)); }
    };
    panel.el.addEventListener('input', e => { if (e.target.type !== 'checkbox') change(e, false); });
    panel.el.addEventListener('change', e => change(e, true));

    api.addAction({ id: 'open', label: 'Hair…', icon: '<path d="M5 20c-1-7 0-15 7-16s8 6 7 16"/><path d="M8.5 20c-1-6 0-11 3.500-12M12 20c0-5 .5-9 0-12M15.500 20c1-6 0-10-3.500-12"/>', check: () => panel.isOpen, run: () => { if (panel.isOpen) panel.close(); else { pickTarget(); panel.open(); render(); } } });
    api.on('select', () => { const was = cur; pickTarget(); if (was !== cur && brush) api.stopTool(); render(); });
    api.on('load', sync);
    api.on('beforeCommit', () => {   // the mesh may have been edited, copied or deleted
      for (const H of [...live.values()]) { if (api.get(H.id) !== H.o) { drop(H.id); continue; } if (sigOf(H.o) !== H.sig) { follow(H); store(H); } }
      for (const o of api.objects()) if (o.kind === 'mesh' && api.data(o) && !live.has(o.id)) attach(o, JSON.parse(JSON.stringify(api.data(o))));
    });
    let hid = null;   // the green selection wires would show through the hair, so they are put away while this panel is open
    const wires = () => { const H = panel.isOpen && live.get(cur), n = H && !H.data.off ? H.o.node : null; if (hid && hid !== n) hid.children.forEach(c => { if (c.userData.overlay) c.visible = true; }); hid = n; if (n) n.children.forEach(c => { if (c.userData.overlay) c.visible = false; }); };
    api.on('frame', dt => { wires(); for (const H of live.values()) if (api.get(H.id) === H.o) tick(H, dt); else drop(H.id); });
    this.debug = { live, toNomad, bakeHair, bakeModel, applyLook, toMesh, setBrush, tick, LOOKS, setCur: id => { cur = id; }, panel, tool, change };
    window.__pwxHair = this.debug;
    return () => { for (const id of [...live.keys()]) drop(id); ring.remove(); delete window.__pwxHair; };
  }
});
