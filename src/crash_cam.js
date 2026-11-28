// Mode crash : la caméra qui coupe sur un angle dédié au moment du choc.
// Huit plans : travelling bas de côté, trois-quarts avant au ras du sol, hauteur de roue, poursuite basse, plan large en hauteur,
// drone qui tourne autour, caméra d'angle de carrefour, grue pour une épave sortie de la route.
// Tout se décide dans le repère de la route (s, d, hauteur) : la caméra reste au-dessus de la chaussée, jamais dans une voiture.
import { HC } from './crash_phys.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const D_MIN = -4.7, D_MAX = 7.15;        // couloir libre à hauteur d'homme : de la file des voitures garées à la bordure côté mer
const SERRE = 0.68;                        // CADRAGE : la caméra de crash était un peu loin ; tous les plans sont resserrés d'un quart
const CHARGE = 0.25;                      // part d'écran maximale occupée par les voitures tracées au rayon (celle du joueur, en maillage, ne compte pas)
const MARGE = 1.7;                        // distance minimale à toute carrosserie
const HAUTS = { haut: 1, drone: 1, carrefour: 1, grue: 1 };

// Distance d'un point au rectangle d'une voiture (négative dedans), et direction pour s'en écarter.
function distCar(ps, pd, c, out) {
  const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
  const dx = ps - c.cs, dy = pd - c.cd;
  const lx = dx * cs + dy * sn, ly = -dx * sn + dy * cs;
  const qx = Math.abs(lx) - c.eL, qy = Math.abs(ly) - c.eW;
  let dist, nx, ny;
  if (qx > 0 || qy > 0) {
    const ex = Math.max(qx, 0), ey = Math.max(qy, 0);
    dist = Math.hypot(ex, ey);
    nx = ex * Math.sign(lx) / (dist || 1); ny = ey * Math.sign(ly) / (dist || 1);
  } else if (qx > qy) { dist = qx; nx = Math.sign(lx) || 1; ny = 0; }
  else { dist = qy; nx = 0; ny = Math.sign(ly) || 1; }
  out.nx = nx * cs - ny * sn; out.ny = nx * sn + ny * cs;
  return dist;
}
// Le segment caméra → sujet traverse-t-il le rectangle d'une voiture ?
function segCar(as, ad, bs, bd, c) {
  const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
  const ax = (as - c.cs) * cs + (ad - c.cd) * sn, ay = -(as - c.cs) * sn + (ad - c.cd) * cs;
  const bx = (bs - c.cs) * cs + (bd - c.cd) * sn, by = -(bs - c.cs) * sn + (bd - c.cd) * cs;
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dy = by - ay, eL = c.eL + 0.1, eW = c.eW + 0.1;
  for (let k = 0; k < 2; k++) {
    const o = k ? ay : ax, d = k ? dy : dx, e = k ? eW : eL;
    if (Math.abs(d) < 1e-6) { if (Math.abs(o) > e) return false; continue; }
    let u = (-e - o) / d, v = (e - o) / d;
    if (u > v) { const w = u; u = v; v = w; }
    t0 = Math.max(t0, u); t1 = Math.min(t1, v);
    if (t0 > t1) return false;
  }
  return true;
}

export class CrashCam {
  constructor(crash) {
    this.c = crash;
    this.on = false; this.type = ''; this.t = 0; this.since = 9; this.cuts = 0; this.last = ''; this.last2 = '';
    this.ps = 0; this.pd = 0; this.py = 1; this.fs = 0; this.fd = 0; this.fy = 0.6;
    this.offS = 0; this.offD = 0; this.tau = 0.4; this.frameH = 4; this.tan = 0.2; this.dir = 1; this.fixe = false; this.ang = 0; this.vAng = 0;
    this.A = null; this.B = null; this.jolt = 0; this.ph = 0; this.lift = 0; this.blockT = 0; this.charge = 0;
    this.vus = {};                          // combien de fois chaque plan a servi (pour les essais)
    this._n = {}; this._cars = [];
  }

  // Toutes les carrosseries proches : épaves, joueur, circulation intacte, voitures qui traversent, voitures garées.
  cars(s) {
    const c = this.c, w = c.world, L = this._cars;
    L.length = 0; c.kinN = 0;
    L.push(c.pb);
    for (const b of c.bodies) if (Math.abs(b.s - s) < 60) L.push(b);
    for (const t of w.traffic) if (!t.body && Math.abs(t.s - s) < 60) L.push(c.kinOf(t));
    for (const t of w.cross) if (!t.body && Math.abs(t.s - s) < 40 && Math.abs(t.d) < 30) { const K = c.kin(c.kinN++); K.cs = K.s = t.s; K.cd = K.d = t.d; K.yaw = t.yaw; K.vs = 0; K.vd = t.cur * t.dir; L.push(K); }
    for (const k of c.parked()) if (Math.abs(k.s - s) < 30) L.push(c.kinOfParked(k));
    return L;
  }

  // Part de l'écran couverte par des voitures tracées au rayon : c'est elle qui fait le coût d'une image.
  // Au-delà d'un seuil on élargit le cadre, ce qui garde la cadence quel que soit le nombre d'épaves.
  load(tan, cars) {
    const cv = this.c.gl.canvas, asp = cv.width / cv.height, pb = this.c.pb;
    const ax = this.fs - this.ps, ay = this.fd - this.pd, al = Math.hypot(ax, ay) || 1;
    let L = 0;
    for (const b of cars) {
      if (b === pb) continue;
      const bx = b.cs - this.ps, by = b.cd - this.pd, dot = (bx * ax + by * ay) / al;
      if (dot < 1 || Math.abs(bx * ay - by * ax) / al > dot * tan * asp * 1.25 + 2.5) continue;
      const d = Math.max(2.5, Math.hypot(bx, by, b.cy - this.py));
      L += Math.min(0.55, 6.4 / (4 * d * d * tan * tan * asp));
    }
    return L;
  }

  // Une potence de feux (tous les 480 m, bras à 6 m de haut au-dessus de deux voies) passe-t-elle entre la caméra et le sujet ?
  potence(ps, pd, py, fs, fd, fy) {
    const c0 = Math.round(fs / 480) * 480;
    for (const side of [1, -1]) {
      const sa = c0 - 8.6 * side;
      if (Math.abs(ps - sa) < 0.9 && py > 4.4 && py < 7.2 && pd * side > 0.6) return true;      // la caméra dans le bras lui-même
      if ((ps - sa) * (fs - sa) >= 0) continue;
      const t = (sa - ps) / (fs - ps), dt = pd + (fd - pd) * t, yt = py + (fy - py) * t;
      if (dt * side > 0.7 && dt * side < 9.0 && yt > 4.5 && yt < 7.0) return true;
    }
    return false;
  }

  libre(ps, pd, py, fs, fd, cars) {
    if (py < 3 ? (pd < D_MIN || pd > D_MAX) : (pd < -5.2 || pd > 6.9)) return false;
    if (py > 2.5 && this.potence(ps, pd, py, fs, fd, 0.8)) return false;
    for (const b of cars) {
      if (py > 2.6 + (b.y - HC)) continue;
      if (distCar(ps, pd, b, this._n) < MARGE + 0.5) return false;
      // où sera cette voiture dans un tiers de seconde
      const vs = b.vs || 0, vd = b.vd || 0;
      if (vs || vd) { const d = distCar(ps - vs * 0.35, pd - vd * 0.35, b, this._n); if (d < MARGE) return false; }
      if (b !== this.A && b !== this.B && py < 1.6 && segCar(ps, pd, fs, fd, b)) return false;
      // une voiture qui arrive dans le couloir de la caméra finirait par boucher le cadre
      if (py < 2 && Math.abs(vs) > 2 && Math.abs(b.cd - pd) < 2.3) { const g = (ps - b.cs) * Math.sign(vs); if (g > 0 && g < 50) return false; }
    }
    return true;
  }
  // Le cadre est-il bouché par une voiture qui n'est pas le sujet ?
  bouche(cars) {
    if (this.py > 2.5) return false;
    const ax = this.fs - this.ps, ay = this.fd - this.pd, al = Math.hypot(ax, ay) || 1;
    const pb = this.c.pb;
    for (const b of cars) {
      if (b === this.A || b === this.B || b === pb) continue;
      if (segCar(this.ps, this.pd, this.fs, this.fd, b)) return true;
      const bx = b.cs - this.ps, by = b.cd - this.pd, dot = (bx * ax + by * ay) / al;
      if (dot > 0 && dot < 6.5 && Math.abs(bx * ay - by * ax) / al < dot * this.tan * 1.78 + 2.4) return true;
    }
    return false;
  }

  place(type, side, s0, d0, dir, sev) {
    const o = { type, ps: 0, pd: 0, py: 0, offS: 0, offD: 0, tau: 0.4, frameH: 4, fixe: false, ang: 0, vAng: 0 };
    if (type === 'cote') {
      o.pd = side > 0 ? Math.min(D_MAX - 0.15, d0 + 7.5) : Math.max(D_MIN + 0.1, d0 - 7.5);
      if (Math.abs(o.pd - d0) < 4.2) return null;
      o.offS = dir * 1.6; o.py = 0.55; o.tau = 0.32; o.frameH = 3.6;
    } else if (type === 'avant') {
      o.pd = clamp(d0 + side * 4.6, D_MIN + 0.1, D_MAX - 0.15);
      if (Math.abs(o.pd - d0) < 2.6) return null;
      o.offS = dir * clamp(10 + sev * 0.12, 10, 15); o.py = 0.42; o.tau = 0.95; o.frameH = 4.2;
    } else if (type === 'poursuite') {
      // derrière, bas, un peu décalée : on voit le choc par-dessus le coffre
      o.pd = clamp(d0 + side * 2.2, D_MIN + 0.1, D_MAX - 0.15);
      o.offS = -dir * 9.5; o.py = 0.75; o.tau = 0.40; o.frameH = 4.0;
    } else if (type === 'haut') {
      o.pd = clamp(d0 * 0.4 + side * 1.6, -3.0, 3.6);
      o.offS = -dir * 9.5; o.py = 7.4; o.tau = 1.1; o.frameH = 11.5;
    } else if (type === 'drone') {
      // elle tourne lentement autour du choc, à mi-hauteur
      o.ang = Math.atan2(side * 0.8, -dir) + (this.c.rnd() - 0.5) * 0.8; o.vAng = (this.c.rnd() < 0.5 ? 1 : -1) * (0.16 + this.c.rnd() * 0.10);
      o.offS = Math.cos(o.ang) * 11.5; o.offD = Math.sin(o.ang) * 6.0;
      o.pd = clamp(d0 * 0.5 + o.offD, -5.0, 6.6); o.py = 4.6 + this.c.rnd() * 1.4; o.tau = 0.6; o.frameH = 7.6;
    } else if (type === 'carrefour') {
      // caméra d'angle : en hauteur au coin du carrefour, fixe, elle panote sur le choc
      // du côté sans potence
      o.pd = dir * 6.5; o.offS = dir * (10.5 + this.c.rnd() * 3); o.py = 4.4 + this.c.rnd() * 0.8; o.fixe = true; o.frameH = 8.2;
    } else if (type === 'grue') {
      // épave sortie de la route : on la suit depuis le bord de la chaussée, en hauteur, en longue focale
      o.pd = d0 > 0 ? 6.7 : -5.0; o.offS = -dir * 7.5; o.py = 5.6; o.tau = 0.8; o.frameH = 7.0;
    } else {
      o.pd = clamp(d0 + side * 4.4, D_MIN + 0.1, D_MAX - 0.15);
      if (Math.abs(o.pd - d0) < 3.4) return null;
      o.offS = dir * 3.0; o.py = 0.36; o.tau = 0.28; o.frameH = 3.0;
    }
    o.ps = s0 + o.offS;
    return o;
  }

  prendre(o, info) {
    Object.assign(this, o);
    this.gel = false;
    this.on = true; this.t = 0; this.since = 0; this.cuts++; this.last2 = this.last; this.last = o.type; this.lift = 0; this.blockT = 0;
    this.vus[o.type] = (this.vus[o.type] || 0) + 1;
    if (info) {
      this.dir = info.dir;
      this.fs = info.s; this.fd = info.d; this.fy = clamp(info.y, 0.35, 1.4);
      this.jolt = clamp(info.sev * 0.0012, 0.006, 0.03);
      this.ph = this.c.rnd() * 20;
    }
    const dist = Math.hypot(this.ps - this.fs, this.pd - this.fd, this.py - this.fy);
    this.tan = clamp(this.frameH * SERRE / (2 * dist), 0.05, 0.42);
    const L0 = this.load(this.tan, this._cars);
    if (L0 > CHARGE) this.tan = Math.min(0.5, this.tan * Math.sqrt(L0 / CHARGE));
  }

  // Coupe franche vers un angle choisi selon le choc. Renvoie false si aucun angle sûr n'existe (on garde alors la caméra de conduite).
  cut(info) {
    const c = this.c;
    const ordre = { arriere: ['cote', 'poursuite', 'avant', 'drone', 'roue', 'haut'], file: ['cote', 'drone', 'poursuite', 'avant', 'haut', 'roue'],
      frontal: ['cote', 'roue', 'drone', 'avant', 'haut'], cote: ['avant', 'poursuite', 'drone', 'cote', 'haut'],
      carrefour: ['carrefour', 'drone', 'cote', 'haut', 'roue'], garee: ['roue', 'cote', 'poursuite', 'drone', 'haut'],
      fixe: ['roue', 'cote', 'drone', 'poursuite', 'haut'], suite: ['drone', 'haut', 'cote', 'avant', 'poursuite', 'roue'] }[info.kind] || ['cote', 'avant', 'drone', 'haut', 'roue'];
    this.A = info.A; this.B = info.B;
    const cars = this.cars(info.s);
    const side0 = info.side || (c.rnd() < 0.5 ? 1 : -1);
    // tous les plans sûrs, dans l'ordre de préférence ; on tire parmi les trois premiers, en évitant les deux derniers utilisés
    const ok = [];
    for (const type of ordre) {
      for (const side of [side0, -side0]) {
        const o = this.place(type, side, info.s, info.d, info.dir, info.sev);
        if (o && this.libre(o.ps, o.pd, o.py, info.s, info.d, cars)) { ok.push(o); break; }
      }
      if (ok.length >= 4) break;
    }
    if (!ok.length) return false;
    let pool = ok.filter(o => o.type !== this.last && o.type !== this.last2);
    if (!pool.length) pool = ok.filter(o => o.type !== this.last);
    if (!pool.length) pool = ok;
    pool = pool.slice(0, 3);
    const u = c.rnd(), pick = pool[u < 0.5 ? 0 : u < 0.8 ? Math.min(1, pool.length - 1) : pool.length - 1];
    this.prendre(pick, info);
    // AUTRES : quand le choc se passe entre deux autres voitures, loin de la nôtre, la caméra les suit elles, quelques secondes
    const pb = c.pb;
    this.temoin = info.kind === 'suite' && info.A && info.B && info.A !== pb && info.B !== pb && c.bodies.indexOf(info.A) >= 0 && c.bodies.indexOf(info.B) >= 0
      && Math.hypot(info.s - pb.s, info.d - pb.d) > 6.5 ? { A: info.A, B: info.B, t: 0 } : null;
    if (this.temoin) c.stats.temoins = (c.stats.temoins || 0) + 1;
    return true;
  }
  // AUTRES : fin du plan sur les autres voitures, on revient sur la nôtre par une coupe ; sans angle sûr, la caméra y revient d'elle-même.
  retour() {
    const c = this.c, pb = c.pb;
    this.temoin = null; this.A = pb; this.B = null;
    const cars = this.cars(pb.s), side0 = c.rnd() < 0.5 ? 1 : -1;
    for (const type of ['drone', 'cote', 'poursuite', 'haut']) {
      if (type === this.last) continue;
      for (const side of [side0, -side0]) {
        const o = this.place(type, side, pb.s, clamp(pb.d, -9, 9), this.dir, 10);
        if (o && this.libre(o.ps, o.pd, o.py, pb.s, pb.d, cars)) { this.prendre(o, { s: pb.s, d: pb.d, y: pb.y - HC + 0.6, dir: this.dir, sev: 6 }); c.stats.coupes++; return true; }
      }
    }
    return false;
  }
  // Coupe de secours vers un plan en hauteur, toujours dégagé : cadre bouché, caméra acculée, épave sortie de la route.
  versHaut(cars, type = 'haut') {
    for (const side of [1, -1]) {
      const o = this.place(type, side, this.fs, clamp(this.fd, -9, 9), this.dir, 10);
      if (o && this.libre(o.ps, o.pd, o.py, this.fs, this.fd, cars)) { this.prendre(o, null); this.c.stats.coupes++; return true; }
    }
    return false;
  }
  stop() { this.on = false; this.A = this.B = null; this.gel = false; this.temoin = null; }
  // Gros plan sur la tôle une fois tout arrêté : caméra fixe, à hauteur de capot, tout près du point (s, d) où les voitures sont encastrées.
  gros(s, d, y) {
    const c = this.c, cars = this.cars(s), a0 = c.rnd() * 6.283;
    this.A = this.B = null; this.temoin = null;
    for (let i = 0; i < 10; i++) {
      const an = a0 + i * 0.628 * (i & 1 ? 1 : -1), R = 4.4 + (i > 5 ? 1.0 : 0);
      const ps = s + Math.cos(an) * R, pd = d + Math.sin(an) * R, py = 0.95 + c.rnd() * 0.35;
      if (pd < D_MIN || pd > D_MAX) continue;
      let ok = !this.potence(ps, pd, py, s, d, 0.8);
      for (const b of cars) { if (!ok) break; if (distCar(ps, pd, b, this._n) < MARGE + 0.25) ok = false; else if (Math.hypot(b.cs - s, b.cd - d) > 3.6 && segCar(ps, pd, s, d, b)) ok = false; }
      if (!ok) continue;
      // la voiture du joueur, en maillage, coûte cher quand elle remplit l'image : ce cadre est le plus serré qui tienne le budget
      this.prendre({ type: 'gros', ps, pd, py, offS: ps - s, offD: 0, tau: 0.5, frameH: 3.75, fixe: true, ang: 0, vAng: 0 }, { s, d, y, dir: this.dir, sev: 4 });
      this.gel = true;
      return true;
    }
    return false;
  }

  update(dt) {
    this.since += dt;
    if (!this.on) return;
    this.t += dt;
    const c = this.c, pb = c.pb, B = this.B && c.bodies.indexOf(this.B) >= 0 ? this.B : null;
    // le sujet : la voiture du joueur, et l'autre tant qu'elle reste près
    if (this.gel) {
      // gros plan fixe : rien ne bouge, sauf si une voiture vient sur la caméra — alors on coupe vers un plan en hauteur
      this.jolt *= Math.exp(-dt * 3.2);
      const cars = this.cars(this.ps);
      this.charge = this.load(this.tan, cars);
      let libre = true;
      for (const b of cars) if (this.py < 2.6 + (b.y - HC) && distCar(this.ps, this.pd, b, this._n) < MARGE) { libre = false; break; }
      if (libre) return;
      this.gel = false;
      if (!this.versHaut(cars, 'haut') && !this.versHaut(cars, 'drone')) this.lift = 1;
      return;
    }
    let ts = pb.s, td = pb.d, ty = pb.y - HC + 0.6;
    const A = this.A && this.A !== pb && c.bodies.indexOf(this.A) >= 0 ? this.A : null;
    const O = B && B !== pb ? B : A;
    const T = this.temoin;
    if (T) {
      // AUTRES : le sujet, ce sont les deux voitures qui viennent de se percuter ; au bout de deux secondes et demie, ou quand elles sont calmées, on revient
      T.t += dt;
      const la = c.bodies.indexOf(T.A) >= 0 && c.bodies.indexOf(T.B) >= 0;
      if (!la || T.t > 2.5 || (T.t > 1.1 && Math.hypot(T.A.vs, T.A.vd) < 1.5 && Math.hypot(T.B.vs, T.B.vd) < 1.5)) { this.retour(); return; }
      ts = (T.A.s + T.B.s) * 0.5; td = (T.A.d + T.B.d) * 0.5; ty = (T.A.y + T.B.y) * 0.5 - HC + 0.6;
    } else if (O && Math.hypot(O.s - pb.s, O.d - pb.d) < 16) {
      const k = c.playerDyn ? 0.45 : 0.62;
      ts += (O.s - ts) * k; td += (O.d - td) * k; ty += (O.y - HC + 0.6 - ty) * k;
    }
    const kf = 1 - Math.exp(-dt / 0.22);
    this.fs += (ts - this.fs) * kf; this.fd += (td - this.fd) * kf; this.fy += (ty - this.fy) * kf;
    // la caméra suit, avec le retard d'un opérateur ; le drone tourne ; la caméra d'angle ne bouge pas
    if (this.type === 'drone') {
      this.ang += this.vAng * dt;
      this.offS = Math.cos(this.ang) * 11.5; this.offD = Math.sin(this.ang) * 6.0;
      this.pd += (clamp(this.fd * 0.5 + this.offD, -5.0, 6.6) - this.pd) * (1 - Math.exp(-dt / 0.6));
    }
    if (!this.fixe) this.ps += (this.fs + this.offS - this.ps) * (1 - Math.exp(-dt / this.tau));
    // jamais dans une voiture : si l'une approche, on recule, et si on est acculé on coupe vers un plan en hauteur
    const cars = this.cars(this.ps), n = this._n;
    let squeezed = false;
    for (let pass = 0; pass < 4; pass++) {
      let touch = false;
      for (const b of cars) {
        if (this.py > 2.6 + (b.y - HC)) continue;
        const d = distCar(this.ps, this.pd, b, n);
        if (d < MARGE) {
          touch = true;
          this.ps += n.nx * (MARGE - d + 0.02); this.pd += n.ny * (MARGE - d + 0.02);
          if (this.pd < D_MIN - 0.4 || this.pd > D_MAX + 0.4) squeezed = true;
          this.pd = clamp(this.pd, this.py < 3 ? D_MIN : -5.2, this.py < 3 ? D_MAX : 6.9);
        }
      }
      if (!touch) break;
      if (pass === 3) squeezed = true;
    }
    const haute = HAUTS[this.type] === 1;
    this.blockT = !haute && this.bouche(cars) ? this.blockT + dt : 0;
    // le sujet a quitté la route : on le suit à la grue
    const hors = Math.abs(this.fd) > 9.5 && this.type !== 'grue' && this.type !== 'drone';
    if (hors && this.since > 0.5) this.versHaut(cars, 'grue');
    else if ((squeezed || this.blockT > 0.22) && !this.lift && !haute) { if (!this.versHaut(cars, c.rnd() < 0.5 ? 'haut' : 'drone') && !this.versHaut(cars) && squeezed) this.lift = 1; }
    else if (squeezed && !this.lift) this.lift = 1;
    if (this.lift) {
      this.py += (3.4 - this.py) * (1 - Math.exp(-dt / 0.25));
      this.pd = clamp(this.pd, -4.0, 5.0);
      // en dernier recours la caméra passe au-dessus : on garantit la hauteur tout de suite
      for (const b of cars) if (distCar(this.ps, this.pd, b, n) < 0.9) this.py = Math.max(this.py, 2.7 + Math.max(0, b.y - HC));
    }
    const dist = Math.hypot(this.ps - this.fs, this.pd - this.fd, this.py - this.fy);
    let want = clamp(this.frameH * SERRE / (2 * Math.max(dist, 2)), 0.05, 0.42), tau = 0.9;
    const L = this.load(this.tan, cars);
    if (L > CHARGE) { want = Math.min(0.5, Math.max(want, this.tan * Math.sqrt(L / CHARGE))); tau = 0.15; }
    else { const Lw = this.load(want, cars); if (Lw > CHARGE) want = Math.min(0.5, want * Math.sqrt(Lw / CHARGE)); }
    this.tan += (want - this.tan) * (1 - Math.exp(-dt / tau));
    this.charge = L;
    // des carrosseries trop près d'une caméra basse alors que la focale est déjà au plus large : on coupe vers un plan en hauteur
    this.overT = !haute && L > CHARGE * 1.35 && this.tan > 0.46 ? (this.overT || 0) + dt : 0;
    if (this.overT > 0.05 && !this.lift) { this.overT = 0; if (!this.versHaut(cars, c.rnd() < 0.5 ? 'drone' : 'haut')) this.versHaut(cars); }
    this.jolt *= Math.exp(-dt * 3.2);
  }
  kick(a) { if (this.on) this.jolt = Math.max(this.jolt, a); }

  // Position et visée dans le repère de rendu.
  out() {
    const c = this.c, w = c.world, ox = w.origin.x, oz = w.origin.z;
    const a = c.toWorld(this.ps, this.pd, c._b);
    const t = this.t + this.ph;
    // tremblé d'épaule : lent, léger, en temps réel
    const hx = Math.sin(t * 4.1) * 0.5 + Math.sin(t * 6.7 + 1.3) * 0.3 + Math.sin(t * 11.3 + 0.4) * 0.2;
    const hy = Math.sin(t * 3.4 + 2.1) * 0.5 + Math.sin(t * 7.9 + 0.2) * 0.3 + Math.sin(t * 12.7 + 3.0) * 0.2;
    const amp = this.tan * 0.022 + this.jolt * (0.6 + 0.4 * Math.sin(t * 47));
    const px = a.x - ox + hx * 0.012, py = this.py + hy * 0.010, pz = a.z - oz;
    const b = c.toWorld(this.fs, this.fd, c._w);
    let fx = b.x - ox - px, fy = this.fy - py, fz = b.z - oz - pz;
    let L = Math.hypot(fx, fy, fz) || 1; fx /= L; fy /= L; fz /= L;
    let rx = fz, rz = -fx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
    const ux = fy * rz, uy = fz * rx - fx * rz, uz = -fy * rx;
    fx += (rx * hx + ux * hy) * amp; fy += uy * hy * amp; fz += (rz * hx + uz * hy) * amp;
    L = Math.hypot(fx, fy, fz) || 1;
    return { pos: [px, py, pz], f: [fx / L, fy / L, fz / L] };
  }
}
