// Mode crash : collisions réelles, voitures accidentées en corps rigides, tôle froissée, effets, ralenti et caméra de crash.
// Tout vit ici (et dans crash_phys.js, crash_cam.js, sh_fx.js) ; les fichiers existants n'appellent ce module que par de petits blocs « CRASH ».
import { Program } from './glx.js';
import { FX_VS, FX_FS, SKID_VS, SKID_FS, DEB_VS, DEB_FS } from './sh_fx.js';
import { CAR_PAINTS, CFG, JCT, jctDist } from './world.js';
import { G, HL, HW, FL, FW, HC, BOXY, BOXH, WALL, WHEELS, mkRigid, derive, setUpright, integrate, resolve, resolveFixe, obb, energy, lowest, contacts, overlap } from './crash_phys.js';
import { CrashCam } from './crash_cam.js';

const SERIEUX = 4.0;                             // vitesse de rapprochement (m/s) à partir de laquelle c'est un vrai choc
const RALENTI = 6.5;                             // à partir de là : ralenti et coupe de caméra
const KF = 1.0e6, KR = 0.8e6, KSIDE = 1.6e6;     // raideur des zones de froissement (N/m)
const MAXP = 3200, PSTR = 12, MAXSK = 1700, MAXD = 190, DSTR = 16;
const PF = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'life', 'max', 'size', 'r', 'g', 'b', 'a', 'rot', 'vrot', 'aux', 'kind', 'hits', 'gy'];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const laneD = (lane) => (lane === 0 ? 1.95 : lane === 1 ? 5.45 : -1.95);

// État des dégâts d'une voiture, dans son propre repère (x à droite, y en haut, z vers l'avant, origine au sol sous le centre).
// C'est la seule source : le shader des voitures tracées au rayon le lit par carUniforms(), un autre rendu peut le lire par damageOf().
const mkDamage = () => ({
  any: false,
  front: 0, rear: 0,            // raccourcissement de l'avant (0 à 0,60 m, zone z > 1,10) et de l'arrière (0 à 0,34 m, zone z < -1,68)
  fBias: 0, rBias: 0,           // -1 choc décalé à gauche … +1 à droite
  roof: 0,                      // affaissement du pavillon (m)
  hood: 0, trunk: 0,            // capot et coffre qui gondolent, 0 à 1
  dents: [],                    // jusqu'à 4 enfoncements { x, y, z, w profondeur (m), r étalement (m²) }
  glass: 0,                     // 0 intactes, 1 étoilées, 2 vitres latérales tombées
  lamps: 0,                     // feux arrière cassés : 1 gauche, 2 droit
  bumpF: 0, bumpR: 0,           // pare-chocs : 0 en place, 0 à 1 il pend, 2 arraché
  hangF: 1, hangR: 1,           // côté qui pend : -1 gauche, +1 droit
  tF: 0, tR: 0,                 // temps avant qu'un pare-chocs qui pend ne tombe
  wheels: [0, 0, 0, 0],         // roue pliée, 0 à 1 : AVG, AVD, ARG, ARD
  steam: 0, leak: 0, puddles: 0, // secondes de vapeur et de fuite restantes
  // pièces parties pour de bon (1 = arrachée) ; les pare-chocs arrachés sont bumpF et bumpR à 2
  parts: { wheels: [0, 0, 0, 0], hood: 0, trunk: 0, doors: [0, 0], mirrors: [0, 0] }      // roues AVG, AVD, ARG, ARD ; portes et rétroviseurs gauche, droite
});

// Sortes de pièces détachées, et leur boîte dans le repère de la voiture : centre (origine au sol sous le centre de la voiture) et demi-côtés.
// Pour une pièce à deux exemplaires, le centre donné est celui de droite ou d'avant : x (ou z) change de signe pour l'autre.
export const PIECES = [
  { nom: 'eclat' },
  { nom: 'roue', c: [0.83, 0.335, 1.40], h: [0.11, 0.335, 0.335] },          // l'essieu est l'axe x ; centres exacts dans WHEELS
  { nom: 'capot', c: [0, 0.88, 1.62], h: [0.74, 0.02, 0.62] },
  { nom: 'coffre', c: [0, 0.90, -2.02], h: [0.70, 0.02, 0.30] },
  { nom: 'porte', c: [0.93, 0.70, -0.02], h: [0.03, 0.42, 0.55] },
  { nom: 'parechoc', c: [0, 0.455, 2.38], h: [0.93, 0.05, 0.055] },
  { nom: 'retro', c: [1.0, 1.0, 0.62], h: [0.06, 0.05, 0.08] },
];

export class Crash {
  constructor({ gl, world, sound, Q }) {
    this.gl = gl; this.world = world; this.sound = sound;
    this.bot = Q.get('crashbot') || '';
    this.dense = Q.get('trafic') === 'dense';      // essai seulement, voir denseTraffic()
    this.on = Q.get('mode') !== 'normal' || !!this.bot;
    this.seed = 20261128;
    this.nextId = 1;
    this.pb = this.mkBody('joueur');
    this.bodies = [];
    this.parkedGone = new Set();
    this.playerDyn = false;
    this.ts = 1; this.slowHold = 0; this.slowTarget = 0.2; this.slowRun = 0;
    this.fade = 0; this.fadePhase = 0;
    this.tDyn = 0; this.tReal = 0; this.calm = 0; this.softT = 0; this.sndT = 0; this.tSim = 0;
    this.shakeReq = 0; this.dtCur = 1 / 120;
    this.botT = 0; this.botD = 1.95; this.botGas = 1;
    this.scrapeLvl = 0; this.skidLvl = 0; this.steamLvl = 0; this.nSmoke = 0; this.nCuts = 0; this.hs = false;
    this.stats = { chocs: 0, serieux: 0, remises: 0, reprises: 0, maxSev: 0, invalide: 0, ralentis: 0, coupes: 0, camDansVoiture: 0, sousLeSol: 0, tonneaux: 0, ecarts: 0, carambolages: 0, yMax: 0, pieces: 0, roues: 0, horsRoute: 0, fixes: 0, piecesPercutees: 0 };
    this._hit = {}; this._a = {}; this._b = {}; this._park = []; this._park2 = []; this._lead = { gap: 0, v: 0 }; this._v = {}; this._w = {};
    this._c = { nx: 0, ny: 0, nz: 0, px: 0, py: 0, pz: 0, depth: 0 };
    this._cl = []; for (let i = 0; i < 6; i++) this._cl.push({ nx: 0, ny: 0, nz: 0, px: 0, py: 0, pz: 0, depth: 0 });
    this._cn = 0;
    this._kin = []; this.kinN = 0; this.parkList = []; this.parkS = -1e9;
    this._m9 = new Float32Array(9);
    const P = this.P = { n: 0 };
    for (const k of ['x', 'z']) P[k] = new Float64Array(MAXP);
    for (const k of ['y', 'vx', 'vy', 'vz', 'life', 'max', 'size', 'r', 'g', 'b', 'a', 'rot', 'vrot', 'aux']) P[k] = new Float32Array(MAXP);
    P.kind = new Uint8Array(MAXP); P.hits = new Uint8Array(MAXP); P.gy = new Float32Array(MAXP);
    this.gNow = 0;                                // hauteur du sol là où naissent les particules
    // pièces détachées : de vraies boîtes qui tournent, rebondissent et se couchent
    // Repère de la route : s, d, hauteur ; vitesse (d, y, s) ; orientation comme celle des voitures.
    const D = this.D = { n: 0, s: new Float64Array(MAXD), d: new Float64Array(MAXD), y: new Float32Array(MAXD), v: new Float32Array(MAXD * 3), q: new Float32Array(MAXD * 4), w: new Float32Array(MAXD * 3),
      h: new Float32Array(MAXD * 3), col: new Float32Array(MAXD * 4), life: new Float32Array(MAXD), rest: new Uint8Array(MAXD),
      kind: new Uint8Array(MAXD), idx: new Uint8Array(MAXD), own: new Int32Array(MAXD), hero: new Uint8Array(MAXD), ctr: new Float32Array(MAXD * 3), tHit: new Float32Array(MAXD), g: new Float32Array(MAXD) };
    this.piecesJoueurAilleurs = false;            // vrai : un autre rendu dessine les pièces de la voiture du joueur (voir pieces())
    this.sk = new Float64Array(MAXSK * 8); this.nSk = 0; this.skHead = 0;
    this.fxBuf = new Float32Array(MAXP * PSTR);
    this.skBuf = new Float32Array(MAXSK * 8);
    this.dbBuf = new Float32Array(MAXD * DSTR);
    this.cam = new CrashCam(this);
    this.overlap = overlap;                       // mesure d'essai : de combien deux carrosseries se traversent
    this.initGL();
    this.initUI();
    world.crash = this;
  }

  rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0; return (this.seed >>> 0) / 4294967296; }
  get camK() { return this.cam.on ? 1 : 0; }

  mkBody(kind, shape = 0) {
    const b = { id: this.nextId++, kind, s: 0, d: 0, y: HC, vs: 0, vd: 0, vy: 0, yaw: 0, roll: 0, pitch: 0,
      sleep: false, still: 0, dig: 0, air: false, wasAir: false, vyMin: 0, age: 0, dm: mkDamage(), crF: 0, crR: 0, smoke: 0, eSm: 0, eSp: 0, eSt: 0, tWall: 0, tLand: 0, flip: 0,
      ref: null, parkK: null, paint: 0, shape, wheel: 0, wPrev: new Float64Array(8).fill(NaN), lkX: NaN, lkZ: NaN, lkT: 0, free: false };
    // >>> CARAMBOLAGE les gros breaks (carrosserie 2, la plus haute) pèsent bien plus lourd : lancés, ils poussent le tas au lieu de s'y arrêter
    if (kind !== 'joueur' && shape % 4 === 2) return mkRigid(b, 2350);
    // <<< CARAMBOLAGE
    return mkRigid(b, kind === 'joueur' ? 1450 : 1250 + 170 * (shape % 4));
  }

  // ---------- interface ----------
  initUI() {
    addEventListener('keydown', (e) => { if ((e.key === 'c' || e.key === 'C') && !e.repeat) this.setMode(!this.on); });
    this.btn = document.getElementById('crashbtn');
    if (this.btn) {
      this.btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.setMode(!this.on); });
      this.btn.classList.toggle('on', this.on);
    }
  }
  setMode(on) {
    this.on = on;
    if (this.btn) this.btn.classList.toggle('on', on);
    if (!on) this.clearAll();
  }
  // En quittant le mode : plus d'épaves, la circulation normale reprend.
  clearAll() {
    const T = this.world.traffic;
    for (let i = T.length - 1; i >= 0; i--) if (T[i].body) T.splice(i, 1);
    this.bodies.length = 0; this.parkedGone.clear(); this.parkS = -1e9;
    this.P.n = 0; this.D.n = 0; this.nSk = 0; this.skHead = 0;
    this.pb.dm = mkDamage(); this.pb.crF = this.pb.crR = 0; this.pb.smoke = 0; this.pb.wOff.fill(0);
    if (this.playerDyn) this.replace();
    this.cam.stop();
    this.slowHold = 0; this.fadePhase = 0; this.fade = 0;
  }

  // ---------- temps ----------
  scaleDt(dt) {
    this.tReal += dt;
    // >>> CAMÉRAS rythme du ralenti : entrée en rampe (elle commence un instant avant le choc, voir guette()), sortie en rampe longue,
    // d'abord douce puis franche ; entre deux chocs d'un carambolage le temps reprend, et replonge au choc suivant
    if (this.slowHold > 0 && this.slowRun < 7.5) {      // DURÉE : des crashs qui durent un peu plus longtemps
      this.ts += (this.slowTarget - this.ts) * (1 - Math.exp(-dt / 0.085));
      this.slowHold -= dt; this.slowRun += dt;
    } else {
      this.slowHold = 0;
      this.ts += (1 - this.ts) * (1 - Math.exp(-dt / (0.62 - 0.30 * clamp((this.ts - 0.2) / 0.6, 0, 1))));
      this.slowRun = Math.max(0, this.slowRun - dt * 0.7);
      if (this.ts > 0.985) { this.ts = 1; this.slowRun = 0; }
    }
    return dt * this.ts;
    // <<< CAMÉRAS
  }
  get expo() { const k = 1 - this.fade; return k * k; }
  // focale de la caméra de crash : on impose l'angle de champ voulu, quel que soit celui de la caméra de conduite
  get fovK() {
    if (!this.cam.on) return 1;
    const c = this.gl.canvas, aspect = c.width / c.height, cm = this.camRef, k = this.world.p.v / 72;
    let base = Math.tan(32.5 * Math.PI / 180) * 9 / 16;
    if (aspect < 16 / 9) base = Math.min(Math.tan(37 * Math.PI / 180), Math.tan(32.5 * Math.PI / 180) / aspect);
    base *= 1 + 0.20 * k * k + 0.035 * ((cm && cm.kick) || 0);
    return this.cam.tan * (aspect < 1.2 ? 1.5 : 1) / base;
  }
  get blurK() { return this.cam.on ? 0 : 0.25 + 0.75 * this.ts; }

  // ---------- repères ----------
  toWorld(s, d, out) {
    const a = this.world.road.at(s, this._a);
    out.x = a.x + Math.cos(a.th) * d; out.z = a.z - Math.sin(a.th) * d; out.th = a.th;
    return out;
  }
  velWorld(th, vs, vd, out) { out.vx = Math.sin(th) * vs + Math.cos(th) * vd; out.vz = Math.cos(th) * vs - Math.sin(th) * vd; return out; }
  // voiture intacte ou garée, vue comme un obstacle fixe dans sa file
  kin(i) { return this._kin[i] || (this._kin[i] = { cs: 0, cd: 0, s: 0, d: 0, yaw: 0, eL: FL, eW: FW, y: HC, cy: BOXY, eY: BOXH, vs: 0, vd: 0, upY: 1, shape: 0, dm: this.dm0 || (this.dm0 = mkDamage()), R: new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]) }); }
  kinOf(t) { const k = this.kin(this.kinN++), f = t.dir > 0 ? 1 : -1; k.cs = k.s = t.s; k.cd = k.d = t.d; k.yaw = f > 0 ? 0 : Math.PI; k.vs = t.cur * t.dir; k.shape = t.shape; k.R[0] = k.R[8] = f; k.R[2] = k.R[6] = 0; return k; }
  kinOfParked(p) { const k = this.kin(this.kinN++); k.cs = k.s = p.s; k.cd = k.d = p.d; k.yaw = Math.PI; k.vs = 0; k.shape = p.shape; k.R[0] = k.R[8] = -1; k.R[2] = k.R[6] = 0; return k; }
  // les formes de deux voitures se touchent-elles vraiment (et pas seulement leurs emprises au sol) ?
  touch(A, B) { return contacts(A, B, this._cl, 6) > 0; }
  parked() {
    const p = this.world.p;
    if (Math.abs(p.s - this.parkS) > 8) { this.world.parkedNear(this.parkList); this.parkS = p.s; }
    return this.parkList;
  }

  // ---------- pas de simulation ----------
  step(dt, input) {
    this.dtCur = dt;
    if (!this.on) return;
    this.tSim += dt; this.kinN = 0;
    const w = this.world, p = w.p, pb = this.pb;
    if (this.bot) this.botInput(dt);
    if (this.dense) this.denseTraffic();
    // >>> CARAMBOLAGE début d'un accident : les conducteurs qui arrivent sont pris par surprise
    if (this.playerDyn && !this.accVu) this.surprise();
    this.accVu = this.playerDyn;
    // <<< CARAMBOLAGE
    if (!this.playerDyn) {
      pb.s = p.s; pb.d = p.d; pb.y = HC; pb.vs = p.v * Math.cos(p.yaw); pb.vd = p.v * Math.sin(p.yaw); pb.vy = 0;
      pb.sleep = false; pb.wheel = p.wheel; pb.air = false;
      setUpright(pb, p.yaw);
    }
    // les conducteurs intacts : ils s'écartent d'une épave (autre file, ou serrage dans la leur), puis reviennent au centre
    for (const c of w.traffic) {
      if (c.body) continue;
      // >>> CARAMBOLAGE coup de volant de panique (voir attention()) : roues bloquées, la voiture part en travers et arrive sur le tas en toupie
      if (c.perte) {
        const sg = c.perte; c.perte = 0;
        if (Math.abs(c.s - pb.s) < 140) {
          const X = this.bodyOf(c);
          X.w[1] = sg * c.dir * (1.2 + this.rnd() * 1.3); X.vd += sg * (0.8 + this.rnd() * 1.6); X.age = 0.3;
          this.stats.pertes = (this.stats.pertes || 0) + 1;
          continue;
        }
      }
      // <<< CARAMBOLAGE
      let ctr = laneD(c.lane);
      const og = c.obsGap || 1e9;
      if (c.laneT > 0) c.laneT -= dt;
      if (c.dir > 0) {
        // une fois déboîté on ne revient pas tout de suite : pas de va-et-vient entre les files
        if (!(c.laneT > 0) && ((og < 46 && c.cur > 2) || (c.blockT || 0) > 1.0)) {
          const other = c.lane === 0 ? 1 : 0;
          if (this.laneFree(c.s + 6, laneD(other), 15, c)) { c.lane = other; c.blockT = 0; c.obsGap = 1e9; c.laneT = 5; ctr = laneD(other); this.stats.ecarts++; }
        }
      } else if (og < 42 && Math.abs(c.obsD - c.d) > 0.75) ctr += c.obsD > c.d ? -1.25 : 1.25;
      // on ne se décale vite qu'en roulant
      const lat = Math.min(2.6, 0.8 + c.cur * 0.2) * dt;
      if (Math.abs(c.d - ctr) > 0.005) c.d += clamp(ctr - c.d, -lat, lat);
    }
    // >>> CARAMBOLAGE le même coup de volant de panique pour ceux qui traversaient le carrefour (voir surprise())
    for (const c of w.cross) {
      if (c.body || !c.perte || this.tSim < c.perteT) continue;
      const sg = c.perte; c.perte = 0;
      const X = this.bodyOfCross(c);
      X.w[1] = sg * (1.0 + this.rnd() * 1.3); X.vs += sg * c.dir * (0.6 + this.rnd() * 1.6); X.age = 0.3;
      this.stats.pertes = (this.stats.pertes || 0) + 1;
    }
    // <<< CARAMBOLAGE
    for (const b of this.bodies) if (!b.sleep) this.stepBody(b, dt);
    if (this.playerDyn && !pb.sleep) this.stepBody(pb, dt);
    this.collide();
    // >>> CARAMBOLAGE dans un tas, une caisse poussée par une autre ne s'enfonce pas dans la chaussée (même garde-fou que dans stepBody, après les chocs)
    for (let i = -1; i < this.bodies.length; i++) {
      const b = i < 0 ? pb : this.bodies[i];
      if (b.sleep || (i < 0 && !this.playerDyn)) continue;
      const lo = lowest(b, w);
      if (lo < -0.12) { b.y += -0.12 - lo; if (b.vy < 0) b.vy *= 0.5; derive(b); }
    }
    // <<< CARAMBOLAGE
    for (const b of this.bodies) if (b.ref) { b.ref.s = b.s; b.ref.d = b.d; b.ref.cur = Math.hypot(b.vs, b.vd); b.ref.wheel = b.wheel; }
    if (this.playerDyn) {
      p.s = pb.s; p.d = pb.d; p.v = Math.hypot(pb.vs, pb.vd); p.yaw = 0; p.steer = 0; p.acc = 0; p.brake = 1; p.roll = 0; p.pitch = 0;
      this.tDyn += dt;
    }
    if (!(Number.isFinite(pb.s) && Number.isFinite(pb.d) && Number.isFinite(pb.y) && Number.isFinite(pb.q[0] + pb.w[0] + pb.w[1] + pb.w[2]))) { this.stats.invalide++; this.replace(); }
    // ménage : épaves sorties de la circulation ou trop loin
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i];
      const bad = !Number.isFinite(b.s + b.d + b.y + b.q[0] + b.w[0] + b.w[1] + b.w[2]);
      if (bad) this.stats.invalide++;
      const gone = bad || (b.ref && w.traffic.indexOf(b.ref) < 0) || b.s < p.s - 170 || b.s > p.s + 1500;
      if (gone) { if (b.ref) { const k = w.traffic.indexOf(b.ref); if (k >= 0) w.traffic.splice(k, 1); } this.bodies.splice(i, 1); }
    }
    if (this.parkedGone.size > 40 && Math.abs(p.s - (this.pgS || 0)) > 500) { this.pgS = p.s; for (const k of this.parkedGone) if (Math.abs(k * 6.6 + 3.3 - p.s) > 3000) this.parkedGone.delete(k); this.parkS = -1e9; }
    if (this.bodies.length > 44) {
      let far = -1, fd = 0;
      for (let i = 0; i < this.bodies.length; i++) { const b = this.bodies[i]; const dd = Math.abs(b.s - p.s); if (b.sleep && dd > fd) { fd = dd; far = i; } }
      if (far >= 0) { const b = this.bodies[far]; if (b.ref) { const k = w.traffic.indexOf(b.ref); if (k >= 0) w.traffic.splice(k, 1); } this.bodies.splice(far, 1); }
    }
  }

  // Essai seulement (?trafic=dense) : reproduit, dans une copie du jeu qui ne l'a pas encore, la circulation du bloc TRAFIC de game/
  // (deux fois plus dense, files à 16-28 m/s, sens inverse à 18-27 m/s, traversée à 12-18 m/s). À ne pas utiliser une fois ce bloc présent.
  denseTraffic() {
    const w = this.world, T = w.traffic, n = T.length;
    for (let i = 0; i < n; i++) {
      const c = T[i];
      if (c._t || c.body) continue;
      c._t = 1;
      c.v = c.cur = c.dir > 0 ? (c.lane === 0 ? 20 + this.rnd() * 8 : 16 + this.rnd() * 6) : 18 + this.rnd() * 9;
      if (Math.abs(c.s - w.p.s) < 150) continue;
      const lane = c.dir > 0 ? (this.rnd() < 0.5 ? 0 : 1) : -1, s2 = c.s + c.dir * (24 + this.rnd() * 20), d2 = laneD(lane);
      let libre = true;
      for (const o of T) if (Math.abs(o.s - s2) < 14 && Math.abs(o.d - d2) < 1.9) { libre = false; break; }
      if (!libre) continue;
      const v = c.dir > 0 ? (lane === 0 ? 20 + this.rnd() * 8 : 16 + this.rnd() * 6) : 18 + this.rnd() * 9;
      T.push({ s: s2, d: d2, lane, v, cur: v, dir: c.dir, paint: Math.floor(this.rnd() * CAR_PAINTS.length), shape: Math.floor(this.rnd() * 4), wheel: 0, _t: 1 });
    }
    for (const c of w.cross) if (!c._t) { c._t = 1; if (!c.body) c.v = c.cur = 12.5 + this.rnd() * 6; }
  }

  laneFree(s, d, range, self) {
    const w = this.world, p = w.p;
    for (const c of w.traffic) if (c !== self && Math.abs(c.s - s) < range && Math.abs(c.d - d) < 1.9) return false;
    for (const b of this.bodies) if (Math.abs(b.s - s) < range + 8 && Math.abs(b.d - d) < 2.4 + b.eW - HW) return false;
    if (Math.abs(p.s - s) < range && Math.abs(p.d - d) < 1.9) return false;
    return true;
  }

  // Obstacle devant une voiture intacte : épave, voiture en perdition, ou le joueur à contresens.
  // Un conducteur ne réagit qu'après son temps de réaction : c'est ce qui rend les carambolages possibles.
  leadFor(c, lead) {
    let g0 = lead, best = null, bd0 = 0;
    // >>> CARAMBOLAGE ce n'est plus l'âge de l'épave qui compte mais ce que le conducteur voit, et quand : voir attention()
    let hz = null;
    const p = this.world.p, pb = this.pb;
    // le joueur en perdition n'est plus une voiture qu'on suit sagement : c'est une épave comme les autres, qu'il faut avoir vue à temps
    const duJoueur = this.playerDyn && c.dir > 0 && Math.abs(lead - (p.s - c.s)) < 1e-4;
    if (duJoueur) g0 += 0.01;
    const chk = (bs, bd, bv, ext, X) => {
      const g = (bs - c.s) * c.dir;
      if (g > 0.5 && g < 75 && g < g0 && Math.abs(bd - c.d) < 1.95 + ext) { g0 = g; best = bv; bd0 = bd; hz = X; }
    };
    for (const b of this.bodies) chk(b.s, b.d, b.vs * c.dir, b.eW - HW, b);
    if (this.playerDyn) chk(pb.s, pb.d, pb.vs * c.dir, pb.eW - HW, pb);
    // la voiture de devant, intacte, qui pile devant l'accident : même danger, et celui qui la suit de trop près la percute
    let meneur = false;
    if (this.urgT > this.tSim - 4) for (const o of this.world.traffic) {
      if (o === c || o.body || o.lane !== c.lane || !(o.urg > this.tSim - 1.2)) continue;
      const g = (o.s - c.s) * c.dir;
      if (g > 0.5 && g < 75 && g <= g0 + 0.01) { g0 = g; best = o.cur; bd0 = o.d; meneur = true; hz = o; }
    }
    // ce qu'il a devant lui et dans combien de temps il le touche : la caméra s'en sert pour être en place avant le choc
    c.obs = hz; c.ttc = best !== null && c.cur - best > 0.5 ? Math.max(0, g0 - 4.9) / (c.cur - best) : 1e9; c.obsT = this.tSim;
    if (best !== null && !this.attention(c, g0, best, bd0)) {
      best = null;
      // il n'a encore rien vu : il garde sa vitesse, même derrière une voiture qui freine à fond
      if (meneur || duJoueur) { c.blockT = 0; c.obsGap = 1e9; this._lead.gap = 1e9; this._lead.v = c.v; this._lead.dec = 8.5; return this._lead; }
    }
    this._lead.dec = 8.5;
    // <<< CARAMBOLAGE
    // ÉVITEMENT : les voitures évitaient trop le joueur ; face au joueur à contresens, plus personne ne freine ni ne s'écarte
    if (best === null) {
      c.blockT = 0; c.obsGap = 1e9;
      // Feu rouge et file d'attente. La consigne de vitesse du jeu fait glisser les voitures au-delà de la ligne d'arrêt (puis elles
      // repartent au rouge) et, en mode crash, plus rien ne les empêche de se chevaucher à l'arrêt : ici la ligne et la voiture de devant
      // deviennent des butées franches. C'est ce qui fait tenir la file arrêtée au feu.
      let cap = 1e9;
      const j = c.dir > 0 ? Math.ceil((c.s + 9.5) / JCT) : Math.floor((c.s - 9.5) / JCT);
      if (j >= 1) {
        const g = (j * JCT - 9.5 * c.dir - c.s) * c.dir, e = this.world.feu(j).bd;
        if (g > -0.3 && g < 40 && (e === 0 || (e === 1 && g > c.cur * 1.1))) cap = Math.max(0, g) * 1.6;
      }
      if (lead < 8.5) cap = Math.min(cap, Math.max(0, lead - 5.2) * 3.5);
      if (cap > 30) return null;
      this._lead.gap = 7.5 + cap / 1.1; this._lead.v = 0;
      return this._lead;
    }
    if (g0 < 17 && c.cur < 1.5) c.blockT = (c.blockT || 0) + this.dtCur; else c.blockT = 0;
    c.obsGap = g0; c.obsD = bd0;
    this._lead.gap = g0; this._lead.v = Math.max(-6, best);
    // >>> CARAMBOLAGE chacun freine comme il peut ; celui qui pile devient à son tour un danger pour celui qui le suit
    // la distance est traduite pour la loi de freinage de la circulation : celui qui a vu à temps s'arrête à trois mètres de l'épave, quel que soit son freinage
    const dec = this._lead.dec = c.dec || 8.5;
    this._lead.gap = 7.5 + Math.min(g0 - 7.5, Math.sqrt(1.5 * dec * Math.max(0, g0 - 8.2)) / 1.1);
    if (this._lead.v + (this._lead.gap - 7.5) * 1.1 < c.cur - 1 && c.cur > 3) { c.urg = this.tSim; this.urgT = this.tSim; }
    // <<< CARAMBOLAGE
    return this._lead;
  }

  // >>> CARAMBOLAGE
  // Le conducteur c a-t-il vu le danger qui est devant lui, à la distance gap, et qui roule à bv dans son sens (épave, voiture qui pile) ?
  // Dans les premières secondes d'un accident, plus d'un conducteur sur deux regardait ailleurs : il ne réagit que lorsque le choc est à une
  // seconde, trop tard pour s'arrêter, et il s'encastre dans le tas. Les autres freinent après leur temps de réaction. Une fois les épaves
  // posées, feux de détresse allumés, presque tout le monde les voit : la réaction en chaîne s'éteint d'elle-même.
  attention(c, gap, bv, bd) {
    if (!(c.vuT > 0) || this.tSim - c.vuDer > 1.0) {
      c.vuT = 0; c.alerte = false;
      // ceux qui étaient là au moment du choc ont déjà leur profil (surprise()) ; ceux qui arrivent plus tard voient les épaves de loin
      if (!(this.tSim - c.profT < 14)) this.profil(c, 0.03);
    }
    c.vuT += this.dtCur; c.vuDer = this.tSim;
    if (c.alerte) return true;
    const clos = c.cur - bv;
    if (c.inatt) {
      if (clos > 0.5 && (gap - 5.2) / clos < c.tauR) {
        c.alerte = true;
        // coup de volant de panique : la voiture décroche et part en toupie vers le tas
        if (!c.cross && c.cur > 14 && this.rnd() < 0.40) c.perte = bd !== undefined && Math.abs(c.d - bd) > 0.3 ? Math.sign(c.d - bd) : (this.rnd() < 0.5 ? 1 : -1);
      }
    } else if (c.vuT > c.react) c.alerte = true;
    return c.alerte;
  }
  // Profil d'un conducteur devant un danger : inattentif avec la probabilité p, et comment il freine.
  profil(c, p) {
    const lourd = (c.shape & 3) === 2;
    c.inatt = this.rnd() < p;
    c.tauR = 0.45 + this.rnd() * 0.8;                               // l'inattentif réagit quand le choc est à moins de tauR secondes
    c.react = 0.45 + this.rnd() * 0.6;                              // l'attentif, après son temps de réaction
    c.dec = c.inatt ? (6.0 + this.rnd() * 2.8) * (lourd ? 0.78 : 1) : 7.4 + this.rnd() * 1.4;      // freinage (m/s²) : surpris, on freine mal, et un gros break encore moins bien
    c.profT = this.tSim;
  }
  // Le premier gros choc vient d'avoir lieu : tous ceux qui roulent vers lui, à quelques secondes de là, sont pris par surprise.
  // Plus d'un sur deux parmi les plus proches ne réagira qu'au dernier moment ; ceux qui arriveront après verront les épaves de loin.
  surprise() {
    const pb = this.pb, w = this.world;
    for (const c of w.traffic) {
      if (c.body) continue;
      const g = (pb.s - c.s) * c.dir;                               // distance qui lui reste jusqu'au lieu du choc
      if (g > -12 && g < 230) this.profil(c, g < 120 ? 0.58 : 0.30);
    }
    // au carrefour, ceux qui traversent : même surprise ; et ceux qui s'engageaient voient le choc sous leur nez — plus d'un sur deux pile,
    // part en travers et s'immobilise au milieu du carrefour, en plein passage des autres
    const carrefour = jctDist(pb.s) < 30;
    for (const c of w.cross) {
      if (c.body || Math.abs(c.s - pb.s) > 120) continue;
      const g = (0 - c.d) * c.dir;                                  // distance qui lui reste jusqu'à l'axe du boulevard
      if (g > -8 && g < 90) this.profil(c, 0.55);
      if (carrefour && g > 2 && g < 44 && c.cur > 6 && this.rnd() < 0.62) { c.perte = this.rnd() < 0.5 ? 1 : -1; c.perteT = this.tSim + 0.12 + this.rnd() * 0.5; }
    }
  }
  // <<< CARAMBOLAGE

  // ---------- une voiture hors de contrôle : un pas ----------
  stepBody(b, dt) {
    b.age += dt;
    const dm = b.dm, L = b.lock;
    // le conducteur écrase le frein après son temps de réaction ; une voiture garée a le frein à main ; une roue pliée ne tourne plus
    // le joueur, lui, dose : il ne bloque les roues que si la voiture est perdue (trop abîmée, ou en travers)
    const perdu = b === this.pb && (this.hs || Math.abs(b.yaw) > 0.6);
    const br = b.free ? 0 : b.kind === 'garee' ? -1 : b === this.pb ? (perdu ? 1 : 0.30) : (b.age > 0.25 ? 1 : 0.15);
    for (let i = 0; i < 4; i++) L[i] = dm.wheels[i] > 0.3 ? 1 : br < 0 ? (i > 1 ? 1 : 0.05) : br;
    // jante qui accroche le bitume en pleine glissade : rare, et seulement très vite
    if (b.dig > 0) b.dig -= dt;
    else {
      const sl = Math.max(b.wSlip[0], b.wSlip[1], b.wSlip[2], b.wSlip[3]);
      const fw = Math.abs(b.vs * Math.cos(b.yaw) + b.vd * Math.sin(b.yaw)), sp = Math.hypot(b.vs, b.vd);
      if (sl > 13 && sp > 17 && fw < sp * 0.55 && this.rnd() < dt * 0.9 * (sl - 13) / 10) b.dig = 0.32;
    }
    b.scr = 0; b.wallHit = 0;
    const vy0 = b.vy, up0 = b.upY;
    const T = this.world;
    integrate(b, dt * 0.5, T); integrate(b, dt * 0.5, T);
    // garde-fou : jamais plus d'une douzaine de centimètres dans le sol, même au pire choc
    { const lo = lowest(b, T); if (lo < -0.12) { b.y += -0.12 - lo; if (b.vy < 0) b.vy *= 0.5; derive(b); } }
    if (b.vy > 13) b.vy = 13;
    if (Math.abs(b.d) > 8.2 && !b.hors) { b.hors = true; if (Math.abs(b.s - this.pb.s) < 90) this.stats.horsRoute++; }
    b.crashT = (b.crashT || 0) + dt;
    if (b.y > this.stats.yMax) this.stats.yMax = b.y;
    const fwd = b.vs * Math.cos(b.yaw) + b.vd * Math.sin(b.yaw);
    b.wheel += fwd / 0.335 * dt * (1 - L[0]);
    if (up0 > 0 && b.upY <= 0 && !b.flipped) { b.flipped = true; if (b === this.pb || Math.abs(b.s - this.pb.s) < 60) this.stats.tonneaux++; }
    // réception au sol
    if (b.air) { b.wasAir = true; b.vyMin = Math.min(b.vyMin, b.vy); }
    else if (b.wasAir) { if (b.vyMin < -2.6 && b.tLand <= 0) this.landing(b, -b.vyMin); b.wasAir = false; b.vyMin = 0; }
    if (!b.air && vy0 < -3.5 && b.vy > vy0 + 2.5 && b.tLand <= 0 && !b.wasAir) { this.landing(b, -vy0); }
    if (b.d > 5.5 && b.d < 21.5 && b.y < 2.2) this.palms(b);
    if (b.tLand > 0) b.tLand -= dt;
    if (b.tFix > 0) b.tFix -= dt;
    if (b.tWall > 0) b.tWall -= dt;
    else if (b.wallHit > 2.5) { this.curbHit(b, b.wallHit); b.tWall = 0.25; }
    this.trails(b, dt);
    // pare-chocs qui pend : il finit par tomber
    if (dm.bumpF > 0 && dm.bumpF < 1.5) { dm.tF -= dt * (0.3 + Math.min(1, Math.hypot(b.vs, b.vd) / 8)); if (dm.tF <= 0) this.dropBumper(b, 1); }
    if (dm.bumpR > 0 && dm.bumpR < 1.5) { dm.tR -= dt * (0.3 + Math.min(1, Math.hypot(b.vs, b.vd) / 8)); if (dm.tR <= 0) this.dropBumper(b, -1); }
    const sp = Math.hypot(b.vs, b.vd, b.vy), wm = Math.hypot(b.w[0], b.w[1], b.w[2]);
    // >>> CARAMBOLAGE presque immobile contre une autre carrosserie, la caisse se dégage des derniers centimètres (voir desserre())
    if (sp < 0.8 && wm < 1.0 && this.tSim > (b.tDes || 0) && (b.nDes || 0) < 20) {      // (même sans appui au sol : une caisse retenue par une autre)
      const reste = this.desserre(b);
      if (reste > 0) {
        b.nDes = (b.nDes || 0) + 1; b.still = Math.min(b.still, 0.3); b.tDes = this.tSim + 0.012;
        // elle tremblote contre l'autre et y retourne à chaque fois : on l'immobilise là, une fois dégagée
        if (b.nDes >= 6 && reste < 0.03) { b.sleep = true; b.gele = true; b.vs = b.vd = b.vy = 0; b.w[0] = b.w[1] = b.w[2] = 0; }
      } else b.tDes = this.tSim + 0.25;
    }
    // <<< CARAMBOLAGE
    if (!b.air && sp < 0.30 && wm < 0.22) {
      b.still += dt;
      if (b.still > 0.6) { b.sleep = true; b.vs = b.vd = b.vy = 0; b.w[0] = b.w[1] = b.w[2] = 0; }
    } else b.still = 0;
  }

  // >>> CARAMBOLAGE
  // Dernier garde-fou avant le repos, pour les tas : les points de contact de la physique sont un échantillonnage, et dans un tas serré il
  // peut rester quelques centimètres de tôle l'une dans l'autre. On reprend la mesure fine des essais (overlap), en plus léger, et la caisse
  // s'écarte d'autant — à l'horizontale, ou vers le haut si elle est posée sur l'autre. Renvoie 0 si rien n'a bougé, sinon ce qui reste
  // de pénétration après coup (en mètres, jamais nul).
  desserre(b) {
    const pb = this.pb;
    let bouge = false, reste = 0;
    for (let i = -1; i < this.bodies.length; i++) {
      const B = i < 0 ? pb : this.bodies[i];
      if (B === b || (i < 0 && !this.playerDyn) || Math.hypot(B.cs - b.cs, B.cd - b.cd) > 5.3) continue;
      const o = overlap(b, B, 2);
      if (o < 0.02) continue;
      const pas = Math.min(o * 1.15, 0.14) + 0.004;
      if (Math.abs(b.cy - B.cy) > 0.45) {
        // l'une sur l'autre : celle du dessus remonte
        if (b.cy > B.cy) { b.y += pas; derive(b); } else { B.y += pas; derive(B); }
      } else {
        // quatre directions possibles : la ligne des centres, le travers de l'autre voiture, son axe, et vers le haut si elle s'appuie
        // dessus ; on garde celle qui dégage le mieux
        const es = b.cs - B.cs, ed = b.cd - B.cd, l = Math.hypot(es, ed), cb = Math.cos(B.yaw), sb = Math.sin(B.yaw);
        const lat = (-es * sb + ed * cb) >= 0 ? 1 : -1, lon = (es * cb + ed * sb) >= 0 ? 1 : -1;
        const D = [l < 0.3 ? 0 : es / l, l < 0.3 ? (b.d >= B.d ? 1 : -1) : ed / l, -sb * lat, cb * lat, cb * lon, sb * lon];
        const s0 = b.s, d0 = b.d, y0 = b.y, nq = b.cy > B.cy - 0.12 ? 4 : 3;
        let best = 0, bo = 1e9;
        for (let q = 0; q < nq; q++) {
          if (q < 3) { b.s = s0 + D[q * 2] * pas; b.d = d0 + D[q * 2 + 1] * pas; b.y = y0; } else { b.s = s0; b.d = d0; b.y = y0 + pas; }
          derive(b);
          const o2 = overlap(b, B, 2);
          if (o2 < bo - 0.004) { bo = o2; best = q; }
          if (o2 < 0.01) break;
        }
        reste = Math.max(reste, bo);
        if (best === 3) {
          // posée sur l'autre : elle reste là où elle ne la traverse plus, immobile
          b.s = s0; b.d = d0; b.y = y0 + pas; derive(b);
          if (bo < 0.03) { b.sleep = true; b.gele = true; b.vs = b.vd = b.vy = 0; b.w[0] = b.w[1] = b.w[2] = 0; }
        } else {
          // l'autre dort déjà : on s'écarte seule ; sinon chacune fait la moitié du chemin. Coincée (s'écarter seule ne suffit pas, une
          // troisième voiture la retient) : l'autre fait sa moitié aussi et se réveille, le tas se desserre de proche en proche.
          const coince = B.sleep && !B.gele && bo > 0.03;
          if (coince) { B.sleep = false; B.still = 0.3; }
          const k = B.sleep ? 1 : 0.5, ns = D[best * 2], nd = D[best * 2 + 1];
          b.s = s0 + ns * pas * k; b.d = d0 + nd * pas * k; b.y = y0; derive(b);
          if (!B.sleep) { B.s -= ns * pas * 0.5; B.d -= nd * pas * 0.5; derive(B); }
        }
      }
      bouge = true;
    }
    return bouge ? Math.max(reste, 0.001) : 0;
  }
  // <<< CARAMBOLAGE

  // Choc de la voiture X contre un obstacle rond, fixe ou lourd, planté en (s, d). Renvoie la violence (m/s), 0 s'il n'y a pas contact.
  fixe(X, s, d, rayon, masse) {
    const pb = this.pb, p = this.world.p;
    const c = Math.cos(X.yaw), sn = Math.sin(X.yaw), dx = s - X.cs, dy = d - X.cd;
    if (dx * dx + dy * dy > 16) return 0;
    const lx = dx * c + dy * sn, ly = -dx * sn + dy * c;
    const qx = clamp(lx, -X.eL, X.eL), qy = clamp(ly, -X.eW, X.eW);
    let ex = lx - qx, ey = ly - qy, dist = Math.hypot(ex, ey);
    if (dist > rayon) return 0;
    if (dist < 1e-4) { const ax = X.eL - Math.abs(lx), ay = X.eW - Math.abs(ly); if (ax < ay) { ex = Math.sign(lx) || 1; ey = 0; dist = -ax; } else { ex = 0; ey = Math.sign(ly) || 1; dist = -ay; } }
    else { ex /= dist; ey /= dist; }
    const ns = ex * c - ey * sn, nd = ex * sn + ey * c, pen = rayon - dist;
    const ps = X.cs + qx * c - qy * sn, pd = X.cd + qx * sn + qy * c;
    const vn = X.vs * ns + X.vd * nd;
    if (vn <= 0.2) return 0;
    const kin = X === pb && !this.playerDyn, leger = Number.isFinite(masse) && masse < 400;
    const py = X.y - HC + 0.30 + this.rnd() * 0.3;
    this.gNow = this.gAt(ps, pd);
    const gerbe = (n, k) => { const a = this.toWorld(ps, pd, this._b), v = this.velWorld(a.th, X.vs, X.vd, this._v); for (let i = 0; i < n; i++) this.spark(a.x, py + this.rnd() * 0.3, a.z, v.vx * 0.5, v.vz * 0.5, k); return a; };
    if (kin && (leger || vn < SERIEUX)) {
      // petit obstacle, ou choc lent : on garde la main, la voiture encaisse et ralentit
      const dv = leger ? (1.2 * vn * masse / (X.m + masse)) : vn * 0.9;
      p.v = Math.max(0, p.v - dv);
      if (!leger) { p.s -= ns * (pen + 0.02); p.d -= nd * (pen + 0.02); p.yaw = clamp(p.yaw - nd * 0.04, -0.3, 0.3); }
      this.dent(X, clamp(ly, -0.95, 0.95), 0.55, clamp(lx, -2.3, 2.3), clamp(vn * (leger ? 0.004 : 0.012), 0.01, 0.08), 0.12, 0.12);
      if (Math.abs(lx) > 1.6 && vn > 9 && lx > 0 && X.dm.bumpF === 0) { X.dm.bumpF = 0.6; X.dm.hangF = ly >= 0 ? 1 : -1; X.dm.tF = 1 + this.rnd() * 2; }
      gerbe(4 + Math.min(10, vn * 0.4), 3 + vn * 0.1);
      this.shakeReq = Math.max(this.shakeReq, clamp(vn * 0.008, 0.02, 0.12));
      this.noise('choc', clamp(vn / 40, 0.12, 0.4));
      this.softT = this.tReal;
      return vn;
    }
    if (kin) { this.playerDyn = true; this.tDyn = 0; }
    X.sleep = false; X.still = 0;
    X.s -= ns * (pen + 0.01); X.d -= nd * (pen + 0.01);
    const e0 = energy(X);
    const sev = resolveFixe(X, nd, 0, ns, pd, py, ps, 0.08, 0.35, masse);
    derive(X);
    if (sev <= 0) return 0;
    // tant que la tôle reste appuyée contre l'obstacle, c'est le même choc : dégâts et effets une seule fois
    if (X.tFix > 0 && sev < 6) { X.tFix = 0.25; return sev; }
    X.tFix = 0.25;
    const dE = Math.max(0, e0 - energy(X)) * (leger ? 0.5 : 0.85);
    this.stats.fixes++; this.stats.chocs++;
    X.crashT = 0;
    const gain = this.crush(X, pd, py, ps, -nd, 0, -ns, dE, sev);
    if (gain > 0) { X.d += nd * gain; X.s += ns * gain; derive(X); }
    // un poteau marque profond et étroit
    if (!leger && sev > 5) this.dent(X, clamp(ly, -0.95, 0.95), 0.6, clamp(lx, -2.3, 2.3), clamp(sev * 0.012, 0.05, 0.30), 0.09, 0.30);
    if (Math.abs(X.s - pb.s) < 70) {
      const a = gerbe(Math.floor(clamp(sev * 0.8, 3, 30)), 2.5 + sev * 0.25), v = this._v;
      if (sev > 6) this.glassBurst(a.x, py + 0.35, a.z, v.vx, v.vz, Math.floor(clamp(sev * 3, 16, 90)), 3 + sev * 0.2);
      for (let i = 0; i < clamp(sev * 0.4, 2, 9); i++) { const an = this.rnd() * 6.283, sp = 1 + this.rnd() * (2 + sev * 0.2), col = this.rnd() < 0.5 ? [0.035, 0.035, 0.04] : this.paintOf(X);
        this.piece(0, ps, pd, py + this.rnd() * 0.3, X.vs * 0.5 + Math.cos(an) * sp, 1.2 + this.rnd() * 3, X.vd * 0.5 + Math.sin(an) * sp, 0.04 + this.rnd() * 0.12, 0.01 + this.rnd() * 0.02, 0.04 + this.rnd() * 0.1, col[0], col[1], col[2], 0.5, 14 + this.rnd() * 8); }
      this.shakeReq = Math.max(this.shakeReq, clamp(sev * 0.012, 0.03, 0.30));
      this.noise('choc', clamp(sev / 28, 0.2, 1));
    }
    if (this.onImpact) this.onImpact(X, null, sev, true);                       // POINTS : choc contre le décor (B = null)
    if (sev >= SERIEUX) this.stats.serieux++;
    if (X === pb && sev >= RALENTI) {
      this.slowTarget = sev > 20 ? 0.16 : 0.21;
      this.slowHold = Math.max(this.slowHold, clamp(1.2 + sev * 0.06, 1.5, 3.6));
      this.calm = 0; this.redresse = false; pb.free = false;
      this.shot({ s: ps, d: pd, y: py, A: pb, B: null, kind: 'fixe', dir: pb.vs >= 0 ? 1 : -1, sev, side: pd > pb.d ? -1 : 1 }, 0.9);
    }
    return sev;
  }
  // Point d'entrée public : la voiture du joueur percute un obstacle fixe ou lourd planté en (s, d) (palmier, lampadaire, borne…).
  // rayon en mètres ; masse en kg, Infinity (défaut) pour un obstacle qui ne bouge pas. Dégâts, perte de vitesse, et passage en perdition
  // si le choc est violent. Renvoie la violence (vitesse de rapprochement en m/s), 0 s'il n'y a pas contact. À appeler à chaque pas tant
  // que l'obstacle est proche : sans contact, rien ne se passe.
  percuteFixe(s, d, rayon = 0.25, masse = Infinity) {
    if (!this.on || this.fadePhase) return 0;
    return this.fixe(this.pb, s, d, rayon, masse);
  }
  // Une épave sortie de la route rencontre les palmiers des deux rangées.
  palms(b) {
    const w = this.world;
    for (let row = 0; row < 2; row++) {
      const c = row === 0 ? CFG.palmA : CFG.palmB;
      if (Math.abs(b.d - c.d) > 3.6) continue;
      const k0 = Math.round(b.s / c.sp);
      for (let k = k0 - 1; k <= k0 + 1; k++) {
        const p = w.palm(row, k);
        if (Math.abs(p.s - b.s) > 3.6 || jctDist(p.s) < 12) continue;
        this.fixe(b, p.s, c.d, 0.24, Infinity);
      }
    }
  }

  // Effets continus d'une voiture qui glisse : traces et fumée des pneus bloqués, étincelles de la tôle qui racle, liquide qui fuit.
  trails(b, dt) {
    const dm = b.dm, pb = this.pb, near = Math.abs(b.s - pb.s) < 70;
    let slip = 0;
    // segments longs en ligne droite, courts quand la voiture tourne sur elle-même
    const pas = clamp(Math.hypot(b.vs, b.vd) * 0.035 / (1 + Math.abs(b.w[1]) * 0.8), 0.22, 1.1);
    for (let i = 0; i < 4; i++) {
      const sl = b.wOn[i] ? b.wSlip[i] : 0;
      if (sl > 2.2) {
        const a = this.toWorld(b.wS[i], b.wD[i], this._b);
        this.gNow = b.wG[i];
        const px = b.wPrev[i * 2], pz = b.wPrev[i * 2 + 1], dd = Math.hypot(a.x - px, a.z - pz);
        if (!(dd < 3)) { b.wPrev[i * 2] = a.x; b.wPrev[i * 2 + 1] = a.z; }
        else if (dd > pas) { this.addSkid(px, pz, a.x, a.z, 0.20, Math.min(0.66, 0.16 + sl * 0.045), 0); b.wPrev[i * 2] = a.x; b.wPrev[i * 2 + 1] = a.z; }
        slip += sl;
        if (near && sl > 4.5) {
          b.eSm += dt * Math.min(11, sl * 0.9);
          if (b.eSm > 1) {
            b.eSm -= 1;
            const v = this.velWorld(a.th, b.vs, b.vd, this._v), g = 0.60 + this.rnd() * 0.22;
            this.emit(3, a.x, this.gNow + 0.12, a.z, v.vx * 0.22 + (this.rnd() - 0.5), 0.4 + this.rnd() * 0.8, v.vz * 0.22 + (this.rnd() - 0.5),
              0.9 + this.rnd() * 1.0, 0.30 + this.rnd() * 0.25, g, g, g * 1.02, 0.26, this.rnd() * 6, this.rnd() - 0.5, 1.5);
          }
        }
      } else { b.wPrev[i * 2] = NaN; }
    }
    if (near) this.skidLvl = Math.max(this.skidLvl, Math.min(1, slip / 30));
    // la tôle racle : c'est là, et seulement là, que naissent les étincelles
    this.gNow = Math.abs(b.d) < 7 ? 0 : this.gAt(b.s, b.d);
    if (b.scr > 3 && near) {
      b.eSp += dt * Math.min(130, b.scr * 7);
      const a = this.toWorld(b.scrS, b.scrD, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v);
      while (b.eSp > 1) { b.eSp -= 1; this.spark(a.x + (this.rnd() - 0.5) * 0.5, b.scrY + 0.02, a.z + (this.rnd() - 0.5) * 0.5, v.vx * 0.6, v.vz * 0.6, 2.5 + b.scr * 0.12); }
      this.scrapeLvl = Math.max(this.scrapeLvl, Math.min(1, b.scr / 22));
      if (b.upY < 0.2) { dm.roof = Math.min(0.24, dm.roof + dt * b.scr * 0.004); dm.any = true; if (dm.glass < 2 && b.scr > 6) { dm.glass = 2; this.glassBurst(a.x, 0.5, a.z, v.vx, v.vz, 40, 3); } }
    }
    // fuite : un filet sombre tant que ça roule, une flaque qui s'étale à l'arrêt
    if (dm.leak > 0 && !b.air && b.upY > 0.3) {
      dm.leak -= dt;
      const R = b.R, lz = dm.front >= dm.rear * 0.8 ? 1.55 - dm.front : -1.75 + dm.rear;
      const a = this.toWorld(b.s + R[8] * lz, b.d + R[2] * lz, this._b);
      const dd = Math.hypot(a.x - b.lkX, a.z - b.lkZ);
      if (!(dd < 3)) { b.lkX = a.x; b.lkZ = a.z; }
      else if (dd > 0.30) { this.addSkid(b.lkX, b.lkZ, a.x, a.z, 0.13 + this.rnd() * 0.12, 0.40, 1); b.lkX = a.x; b.lkZ = a.z; b.lkT = 0; }
      else { b.lkT += dt; if (b.lkT > 0.55 && dm.puddles < 7) { b.lkT = 0; dm.puddles++; const r = 0.16 + dm.puddles * 0.075; this.addSkid(a.x - r, a.z + (this.rnd() - 0.5) * 0.2, a.x + r, a.z + (this.rnd() - 0.5) * 0.2, r * 2, 0.50, 2); } }
    }
  }

  // ---------- collisions ----------
  // Emprises qui se recouvrent → normale et point de contact en trois dimensions (X = d, Y = hauteur, Z = s).
  contact(A, B) {
    const L = this._cl, n = this._cn = contacts(A, B, L, 6);
    if (!n) return null;
    const c = this._c, m = L[0];
    c.px = m.px; c.py = m.py; c.pz = m.pz; c.nx = m.nx; c.ny = m.ny; c.nz = m.nz; c.depth = m.depth;
    // entre deux voitures sur leurs roues, l'effort passe à hauteur de pare-chocs, sous le centre de gravité : le nez plonge, l'arrière se déleste
    if (Math.abs(c.ny) < 0.35 && A.upY > 0.85 && B.upY > 0.85 && Math.abs(A.y - B.y) < 0.3) c.py = Math.min(A.y, B.y) - HC + 0.27 + this.rnd() * 0.27;
    return c;
  }

  collide() {
    const w = this.world, pb = this.pb, h = this._hit;
    const act = [pb];
    for (const b of this.bodies) if (!b.sleep) act.push(b);
    const park = this.parked();
    for (let ai = 0; ai < act.length; ai++) {
      const A = act[ai];
      const kinA = A === pb && !this.playerDyn;
      if (kinA && this.fadePhase) continue;
      for (let bi = 0; bi < this.bodies.length; bi++) {
        const B = this.bodies[bi];
        if (B === A || (A !== pb && !B.sleep && B.id < A.id)) continue;
        if (Math.abs(A.s - B.s) > 6 || Math.abs(A.d - B.d) > 6) continue;
        if (kinA) {
          const c = this.contact(A, B);
          if (!c) continue;
          const hn = Math.hypot(c.nz, c.nx);
          if (hn < 0.2) continue;
          h.nx = c.nz / hn; h.ny = c.nx / hn; h.depth = c.depth * hn; h.px = c.pz; h.py = c.px;
          const sev = (A.vs - B.vs) * h.nx + (A.vd - B.vd) * h.ny;
          if (sev < SERIEUX) { this.soft(null, h, sev, B); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        this.impact(A, B, h);
      }
      if (A.cy - A.eY > 1.5) continue;
      for (let ci = 0; ci < w.traffic.length; ci++) {
        const c = w.traffic[ci];
        if (c.body || Math.abs(c.s - A.s) > 6 || Math.abs(c.d - A.d) > 6) continue;
        const K = this.kinOf(c); this.kinN--;
        if (!obb(A, K, h) || !this.touch(A, K)) continue;
        if (kinA) {
          const sev = (A.vs - c.cur * c.dir) * h.nx + A.vd * h.ny;
          if (sev < SERIEUX) { this.soft(c, h, sev, null); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        if (A !== pb) this.stats.carambolages++;
        this.impact(A, this.bodyOf(c), h);
      }
      // >>> CARREFOUR voitures qui traversent le boulevard
      for (let ci = 0; ci < w.cross.length; ci++) {
        const c = w.cross[ci];
        if (c.body || Math.abs(c.s - A.s) > 6 || Math.abs(c.d - A.d) > 6) continue;
        const K = this.kin(this.kinN++); this.kinN--;
        K.cs = K.s = c.s; K.cd = K.d = c.d; K.yaw = c.yaw; K.vs = 0; K.vd = c.cur * c.dir;
        const touche = obb(A, K, h);
        K.vd = 0;
        if (!touche) continue;
        if (kinA) {
          const sev = A.vs * h.nx + (A.vd - c.cur * c.dir) * h.ny;
          if (sev < SERIEUX) { this.soft(null, h, sev, null); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        if (A !== pb) this.stats.carambolages++;
        this.impact(A, this.bodyOfCross(c), h);
      }
      // <<< CARREFOUR
      for (let pi = 0; pi < park.length; pi++) {
        const k = park[pi];
        if (Math.abs(k.s - A.s) > 6 || Math.abs(k.d - A.d) > 6 || this.parkedGone.has(Math.round((k.s - 3.3) / 6.6))) continue;
        const K = this.kinOfParked(k); this.kinN--;
        if (!obb(A, K, h) || !this.touch(A, K)) continue;
        if (kinA) {
          const sev = A.vs * h.nx + A.vd * h.ny;
          if (sev < SERIEUX) { this.soft(null, h, sev, null); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        this.impact(A, this.bodyOfParked(k), h);
      }
    }
    // un conducteur qui n'a pas pu s'arrêter percute une épave immobile, ou la voiture du joueur à l'arrêt
    for (let ci = 0; ci < w.traffic.length; ci++) {
      const c = w.traffic[ci];
      if (c.body || c.cur < 0.6) continue;
      for (let bi = -1; bi < this.bodies.length; bi++) {
        const B = bi < 0 ? (this.playerDyn && pb.sleep ? pb : null) : this.bodies[bi];
        if (!B || !B.sleep || Math.abs(c.s - B.s) > 6 || Math.abs(c.d - B.d) > 6 || B.cy - B.eY > 1.5) continue;
        const K = this.kinOf(c); this.kinN--;
        if (!obb(K, B, h) || !this.touch(K, B)) continue;
        this.impact(this.bodyOf(c), B, h);
        this.stats.carambolages++;
        break;
      }
    }
    // >>> CARAMBOLAGE
    // deux voitures encore intactes : celle qui n'a pas vu la file piler percute celle de devant, et la réaction en chaîne remonte la file.
    // Sans élan (file à l'arrêt derrière une épave ou à un feu), celle de derrière bute simplement : deux voitures intactes ne se chevauchent jamais.
    {
      const T = w.traffic, accident = this.playerDyn || this.urgT > this.tSim - 6;
      for (let i = 0; i < T.length; i++) {
        const c = T[i];
        if (c.body || Math.abs(c.s - pb.s) > 260) continue;
        for (let k = i + 1; k < T.length; k++) {
          const o = T[k];
          if (o.body || o.dir !== c.dir || Math.abs(o.s - c.s) > 4.95 || Math.abs(o.d - c.d) > 1.7) continue;
          const derriere = (c.s - o.s) * c.dir > 0 ? o : c, devant = derriere === o ? c : o;
          if (accident && derriere.cur - devant.cur >= 1.5) {
            const K1 = this.kinOf(derriere), K2 = this.kinOf(devant); this.kinN -= 2;
            if (!obb(K1, K2, h) || !this.touch(K1, K2)) continue;
            this.impact(this.bodyOf(derriere), this.bodyOf(devant), h);
            this.stats.carambolages++;
            break;
          }
          // (dans la même file seulement, et sans saut visible : la voiture de derrière recule de quelques centimètres par pas)
          if (Math.abs(o.d - c.d) < 1.0) { derriere.s -= Math.min(4.95 - Math.abs(o.s - c.s), 8 * this.dtCur) * derriere.dir; derriere.cur = Math.min(derriere.cur, devant.cur); }
        }
      }
    }
    // une voiture qui traverse le carrefour n'a pas pu s'arrêter : elle percute une épave immobile, ou la voiture du joueur à l'arrêt
    for (let ci = 0; ci < w.cross.length; ci++) {
      const c = w.cross[ci];
      if (c.body || c.cur < 0.6) continue;
      for (let bi = -1; bi < this.bodies.length; bi++) {
        const B = bi < 0 ? (this.playerDyn && pb.sleep ? pb : null) : this.bodies[bi];
        if (!B || !B.sleep || Math.abs(c.s - B.s) > 6 || Math.abs(c.d - B.d) > 6 || B.cy - B.eY > 1.5) continue;
        const K = this.kin(this.kinN++), f = c.dir > 0 ? 1 : -1; this.kinN--;
        K.cs = K.s = c.s; K.cd = K.d = c.d; K.yaw = c.yaw; K.vs = 0; K.vd = 0; K.shape = c.shape; K.R[0] = K.R[8] = 0; K.R[2] = f; K.R[6] = -f;
        if (!obb(K, B, h) || !this.touch(K, B)) continue;
        this.impact(this.bodyOfCross(c), B, h);
        this.stats.carambolages++;
        break;
      }
    }
    // <<< CARAMBOLAGE
  }

  bodyOf(c) {
    const b = this.mkBody('trafic', c.shape);
    b.s = c.s; b.d = c.d; b.vs = c.cur * c.dir; b.ref = c; b.paint = c.paint; b.wheel = c.wheel;
    setUpright(b, c.dir > 0 ? 0 : Math.PI);
    c.body = b; c.lane = 99; this.bodies.push(b);
    return b;
  }
  // >>> CARREFOUR
  bodyOfCross(c) {
    const b = this.mkBody('trafic', c.shape);
    b.s = c.s; b.d = c.d; b.vs = 0; b.vd = c.cur * c.dir; b.paint = c.paint; b.wheel = c.wheel;
    setUpright(b, c.yaw);
    c.body = b; this.bodies.push(b);
    return b;
  }
  // <<< CARREFOUR
  bodyOfParked(k) {
    const b = this.mkBody('garee', k.shape);
    b.s = k.s; b.d = k.d; b.paint = k.paint; b.parkK = Math.round((k.s - 3.3) / 6.6);
    setUpright(b, Math.PI);
    this.parkedGone.add(b.parkK); this.parkS = -1e9; this.bodies.push(b);
    return b;
  }

  // Frôlement : on reste aux commandes, les deux voitures se repoussent dans une gerbe d'étincelles.
  soft(c, h, sev, B) {
    const p = this.world.p, pb = this.pb;
    p.s -= h.nx * (h.depth + 0.01); p.d -= h.ny * (h.depth + 0.01);
    const s = Math.max(0, sev);
    p.v = Math.max(0, p.v - s * 0.5 * Math.abs(h.nx) - 0.6 * this.dtCur * p.v * 0.2);
    p.yaw = clamp(p.yaw - h.ny * Math.min(0.05, 0.012 + s * 0.01), -0.3, 0.3);
    if (c && c.dir > 0 && Math.abs(h.ny) > 0.7 && s > 0.9 && p.v > 12) {
      // accrochage appuyé à grande vitesse : l'autre voiture décroche et part en tête-à-queue
      const X = this.bodyOf(c), off = clamp(h.px - c.s, -2, 2);
      X.vd += h.ny * (1.6 + s * 0.8);
      X.w[1] += (off * h.ny || (this.rnd() - 0.5)) * (0.75 + s * 0.22);
      X.age = 0.2;
      this.dent(X, h.py > X.d ? 0.95 : -0.95, 0.62, clamp(h.px - X.s, -2, 2), 0.05 + s * 0.012, 0.45);
      this.dent(pb, h.ny > 0 ? 0.95 : -0.95, 0.62, clamp(h.px - pb.s, -2, 2), 0.03 + s * 0.008, 0.40);
      this.stats.serieux++;
      if (this.onImpact) this.onImpact(pb, X, 5 + s * 2.5, true);              // POINTS
      this.slowTarget = 0.24; this.slowHold = Math.max(this.slowHold, 2.4);
      this.noise('choc', 0.35);
      this.shot({ s: h.px, d: h.py, y: 0.6, A: pb, B: X, kind: 'cote', dir: 1, sev: 9, side: h.ny > 0 ? -1 : 1 }, 0.05);
      { const a = this.toWorld(h.px, h.py, this._b), v = this.velWorld(a.th, pb.vs, pb.vd, this._v);
        for (let i = 0; i < 26; i++) this.spark(a.x, 0.40 + this.rnd() * 0.45, a.z, v.vx * 0.8, v.vz * 0.8, 5 + s * 1.5); }
      c = null;
    }
    if (c) { c.cur = Math.max(0, c.cur + s * 0.35 * h.nx * c.dir); c.d += h.ny * 0.03; }
    if (B && !B.sleep) { B.vs += h.nx * s * 0.3; B.vd += h.ny * s * 0.3; }
    if (this.tReal - this.softT > 0.035) {
      this.softT = this.tReal;
      const a = this.toWorld(h.px, h.py, this._b), v = this.velWorld(a.th, pb.vs, pb.vd, this._v);
      const n = 2 + Math.floor(Math.min(6, p.v * 0.12));
      for (let i = 0; i < n; i++) this.spark(a.x, 0.45 + this.rnd() * 0.35, a.z, v.vx * 0.6, v.vz * 0.6, 3 + s);
      this.shakeReq = Math.max(this.shakeReq, 0.012 + s * 0.006);
      const c0 = Math.cos(pb.yaw), s0 = Math.sin(pb.yaw);
      this.dent(pb, clamp(-(h.px - pb.s) * s0 + (h.py - pb.d) * c0, -0.95, 0.95), 0.62, clamp((h.px - pb.s) * c0 + (h.py - pb.d) * s0, -2.3, 2.3), 0.010 + s * 0.005, 0.30, 0.07);
      this.scrapeLvl = Math.max(this.scrapeLvl, 0.35 + s * 0.1);
    }
  }

  impact(A, B, h) {
    const c = this.contact(A, B);
    if (!c) return;
    const pb = this.pb, L = this._cl, nc = this._cn;
    let nx = c.nx, ny = c.ny, nz = c.nz;
    const rvs = B.vs - A.vs, rvd = B.vd - A.vd, sev0 = -(rvd * nx + (B.vy - A.vy) * ny + rvs * nz);
    // une épave immobile qu'on touche doucement sert d'appui sans se réveiller : c'est ce qui laisse un tas de tôle se poser pour de bon
    const appui = B.sleep && sev0 < 1.2;
    // >>> CARAMBOLAGE une caisse immobilisée par le garde-fou de repos (desserre) ne se réveille que sur un vrai choc ; c'est l'autre qui s'écarte
    if (sev0 >= 1.2) { A.gele = false; B.gele = false; }
    else if (A.gele && A.sleep) { if (!B.sleep) this.impact(B, A, h); return; }
    // <<< CARAMBOLAGE
    A.sleep = false;
    if (!appui) B.sleep = false;
    if (sev0 > 0.6) { A.still = 0; B.still = 0; }
    // on sépare les deux caisses jusqu'à ce que les tôles se touchent sans se traverser, chacune selon sa masse
    const corr = c.depth + 0.003, ka = appui ? 1 : B.m / (A.m + B.m), kb = 1 - ka;
    A.d -= c.nx * corr * ka; A.y -= c.ny * corr * ka; A.s -= c.nz * corr * ka;
    B.d += c.nx * corr * kb; B.y += c.ny * corr * kb; B.s += c.nz * corr * kb;
    if (appui) {
      let sv = resolveFixe(A, nx, ny, nz, c.px, c.py, c.pz, 0, 0.5, Infinity);
      for (let i = 1; i < nc; i++) { const q = L[i]; sv = Math.max(sv, resolveFixe(A, q.nx, q.ny, q.nz, q.px, q.py, q.pz, 0, 0.5, Infinity)); }
      derive(A);
      return;
    }
    // un nez plonge sous l'autre caisse, ou lui monte dessus : la normale s'incline, plus ou moins selon le hasard du contact.
    // C'est ce qui soulève une voiture, la fait monter sur l'autre, ou la laisse à plat : deux chocs de suite ne se ressemblent pas.
    if (Math.abs(ny) < 0.2 && sev0 > 8 && A.upY > 0.85 && B.upY > 0.85) {
      const k = Math.min(0.46, 0.05 + (sev0 - 8) * 0.012), u = this.rnd();
      ny = (u < 0.58 ? 1 : u < 0.86 ? -1 : 0) * k * (0.30 + this.rnd() * 0.70);
      const q = 1 / Math.hypot(nx, ny, nz); nx *= q; ny *= q; nz *= q;
    }
    // >>> CARAMBOLAGE une voiture lancée qui arrive sur une épave presque arrêtée : plus d'une fois sur trois son nez grimpe sur la tôle, et elle monte sur le tas
    if (Math.abs(c.ny) < 0.2 && sev0 > 9 && A.upY > 0.85 && B.upY > 0.85) {
      const va = Math.hypot(A.vs, A.vd), vb = Math.hypot(B.vs, B.vd);
      const X = va > vb + 7 && vb < 5 ? A : vb > va + 7 && va < 5 ? B : null;
      if (X && this.rnd() < 0.40) {
        ny = (X === A ? -1 : 1) * (0.30 + this.rnd() * 0.24); nx = c.nx; nz = c.nz;
        const q = Math.sqrt(1 - ny * ny) / (Math.hypot(nx, nz) || 1); nx *= q; nz *= q;
        this.stats.montees = (this.stats.montees || 0) + 1;
      }
    }
    // <<< CARAMBOLAGE
    const e0 = energy(A) + energy(B), vyA = A.vy, vyB = B.vy;
    const sev = resolve(A, B, nx, ny, nz, c.px, c.py, c.pz, 0.05 + 0.22 * Math.exp(-Math.max(sev0, 0) / 5), 0.45);
    // les autres points de contact : là aussi les tôles cessent de se rapprocher
    for (let i = 1; i < nc; i++) { const q = L[i]; resolve(A, B, q.nx, q.ny, q.nz, q.px, q.py, q.pz, 0, 0.45); }
    derive(A); derive(B);
    if (sev <= 0) return;
    // le gain de vitesse verticale suit la violence du choc : rien à 30 km/h, un vrai envol à 200
    { const cap = Math.abs(c.ny) > 0.8 ? clamp(sev * 0.12, 1.5, 5) : clamp(sev * 0.19 - 0.4, 1.0, 10.5);
      if (A.vy > Math.max(vyA, 0) + cap) A.vy = Math.max(vyA, 0) + cap;
      if (B.vy > Math.max(vyB, 0) + cap) B.vy = Math.max(vyB, 0) + cap; }
    // frappée de côté, une voiture part en glissade : ses pneus peuvent accrocher et la coucher, ou la laisser partir en toupie
    if (sev > 7) for (const X of [A, B]) {
      const vl = Math.abs(-X.vs * Math.sin(X.yaw) + X.vd * Math.cos(X.yaw));
      if (vl > 5.5 && X.upY > 0.8 && this.rnd() < clamp((vl - 5.5) / 13, 0.12, 0.8)) X.dig = Math.max(X.dig, 0.22 + this.rnd() * 0.33);
    }
    const dE = Math.max(0, e0 - energy(A) - energy(B));
    const near = Math.abs(A.s - pb.s) < 60;
    this.stats.chocs++; this.stats.maxSev = Math.max(this.stats.maxSev, sev);
    if (this.onImpact) this.onImpact(A, B, sev, near);                      // POINTS
    if (sev < 1.2) return;
    A.crashT = 0; B.crashT = 0;
    A.nDes = 0; B.nDes = 0;      // CARAMBOLAGE : un vrai choc, le garde-fou de repos (desserre) repart de zéro
    // l'énergie perdue froisse la tôle des deux voitures
    const sa = this.crush(A, c.px, c.py, c.pz, -nx, -ny, -nz, dE * 0.5, sev), sb = this.crush(B, c.px, c.py, c.pz, nx, ny, nz, dE * 0.5, sev);
    // la tôle marque aussi aux autres points de contact
    if (sev > 4) for (let i = 1; i < nc && i < 4; i++) { const q = L[i]; if (Math.hypot(q.px - c.px, q.py - c.py, q.pz - c.pz) < 0.7) continue; this.dentAt(A, q.px, q.py, q.pz, clamp(sev * 0.004, 0.02, 0.09)); this.dentAt(B, q.px, q.py, q.pz, clamp(sev * 0.004, 0.02, 0.09)); }
    // les caisses écrasées se rapprochent d'autant : la tôle enfoncée laisse entrer ce qui l'a enfoncée, sans vide ni traversée
    if (sa > 0) { A.d += nx * sa; A.s += nz * sa; derive(A); }
    if (sb > 0) { B.d -= nx * sb; B.s -= nz * sb; derive(B); }
    if (!near) return;
    // effets au point de contact
    const a = this.toWorld(c.pz, c.px, this._b);
    const v = this.velWorld(a.th, (A.vs + B.vs) * 0.5, (A.vd + B.vd) * 0.5, this._v);
    const cx = a.x, cz = a.z, cy = c.py;
    this.gNow = this.gAt(c.pz, c.px);
    const vt = Math.hypot(rvs - (-sev0) * nz, rvd - (-sev0) * nx);
    const ns = Math.floor(clamp(sev * 0.45 + (vt > 5 ? vt * 1.2 : 0), 2, 46));
    for (let i = 0; i < ns; i++) this.spark(cx, cy + (this.rnd() - 0.5) * 0.3, cz, v.vx, v.vz, 2.5 + sev * 0.3);
    if (sev > 6) this.glassBurst(cx, cy + 0.35, cz, v.vx, v.vz, Math.floor(clamp(sev * 3.2, 18, 120)), 3 + sev * 0.2);
    const nd = Math.floor(clamp(sev * 0.5, 2, 12)), vms = (A.vs + B.vs) * 0.5, vmd = (A.vd + B.vd) * 0.5;
    for (let i = 0; i < nd; i++) {
      const an = this.rnd() * 6.283, sp = 1 + this.rnd() * (2.5 + sev * 0.22), r = this.rnd();
      const X = this.rnd() < 0.5 ? A : B, col = r < 0.45 ? [0.035, 0.035, 0.04] : this.paintOf(X);
      const thin = r >= 0.45;
      this.piece(0, c.pz + (this.rnd() - 0.5) * 0.8, c.px + (this.rnd() - 0.5) * 0.8, cy + this.rnd() * 0.3, vms + Math.cos(an) * sp, 1.2 + this.rnd() * (2 + sev * 0.12), vmd + Math.sin(an) * sp,
        thin ? 0.06 + this.rnd() * 0.16 : 0.03 + this.rnd() * 0.05, thin ? 0.008 + this.rnd() * 0.01 : 0.02 + this.rnd() * 0.03, thin ? 0.05 + this.rnd() * 0.12 : 0.03 + this.rnd() * 0.06, col[0], col[1], col[2], thin ? 0.5 : 0, 16 + this.rnd() * 10);
    }
    for (let i = 0; i < 3 + Math.min(8, sev * 0.3); i++) {
      const g = 0.62 + this.rnd() * 0.2;
      this.emit(3, cx + (this.rnd() - 0.5) * 1.5, 0.4 + this.rnd() * 0.6, cz + (this.rnd() - 0.5) * 1.5, v.vx * 0.3 + (this.rnd() - 0.5) * 3, 0.6 + this.rnd() * 1.6, v.vz * 0.3 + (this.rnd() - 0.5) * 3,
        1.2 + this.rnd() * 1.4, 0.5 + this.rnd() * 0.5, g, g, g, 0.24, this.rnd() * 6, this.rnd() - 0.5, 2.2);
    }
    this.shakeReq = Math.max(this.shakeReq, clamp(sev * 0.012, 0.03, 0.30));
    this.noise('choc', clamp(sev / 28, 0.2, 1));
    if (sev >= SERIEUX) this.stats.serieux++;
    // >>> CARAMBOLAGE tant que ça tape encore autour du joueur, l'accident n'est pas fini (voir chaineVive())
    if (sev >= SERIEUX) this.tChoc = this.tReal;
    // <<< CARAMBOLAGE
    const joueur = A === pb || B === pb;
    if (sev >= RALENTI && (joueur || this.cam.on)) {
      this.slowTarget = sev > 20 ? 0.16 : 0.21;
      this.slowHold = Math.max(this.slowHold, clamp(1.2 + sev * 0.06, 1.5, 3.6));
      // >>> CAMÉRAS les gros chocs sont tenus plus longtemps, et plus profond ; un choc entre deux autres voitures, moins
      if (sev > 30) this.slowTarget = 0.135;
      if (joueur) this.slowHold = Math.max(this.slowHold, clamp(1.2 + sev * 0.078, 1.5, 4.5));
      else if (this.slowHold < 1.0 + sev * 0.045) this.slowHold = Math.min(this.slowHold + 0.6, clamp(1.0 + sev * 0.045, 1.2, 2.6));
      // <<< CAMÉRAS
      this.calm = 0; this.redresse = false; pb.free = false;
      if (joueur || (this.cam.on && sev >= 7)) {      // AUTRES : seuil abaissé de 9 à 7, la caméra va voir plus souvent les chocs des autres voitures
        const O = A === pb ? B : A;
        let kind = 'suite';
        if (joueur && !this.cam.on) {
          const lz = (c.pz - pb.s) * Math.cos(pb.yaw) + (c.px - pb.d) * Math.sin(pb.yaw);
          kind = (!O.ref && O.kind === 'trafic' && jctDist(c.pz) < 20) ? 'carrefour' : Math.abs(lz) < 1.2 ? 'cote' : O.kind === 'garee' ? 'garee' : (O.ref && O.ref.dir < 0 && lz > 0) ? 'frontal' : (O.ref && O.ref.cur < 2 && lz > 0) ? 'file' : 'arriere';
        }
        // >>> CAMÉRAS un choc entre deux autres voitures se filme dans leur sens de marche à elles
        if (!joueur) { this.shot({ s: c.pz, d: c.px, y: c.py, A, B, kind, dir: A.vs + B.vs >= 0 ? 1 : -1, sev, side: c.px > 1.2 ? -1 : 1 }, Math.hypot(pb.vs, pb.vd) < 4 ? 1.2 : 1.6); return; }
        // <<< CAMÉRAS
        this.shot({ s: c.pz, d: c.px, y: c.py, A, B, kind, dir: pb.vs + this.world.p.v >= 0 ? 1 : -1, sev, side: c.px > 1.2 ? -1 : 1 }, joueur ? 0.9 : 1.2);
      }
    }
  }

  // Coupe de caméra : un angle dédié au choc. minGap : temps réel minimal depuis la coupe précédente.
  shot(info, minGap) {
    // >>> CAMÉRAS le plus gros choc de la séquence a droit à son angle, même juste après une coupe ; un long carambolage a droit à plus de plans ;
    // on ne quitte pas un plan pris en avance avant son choc, ni les deux voitures qu'on regarde déjà, ni une pièce qu'on vient de prendre
    const C = this.cam, gros = C.on && info.sev >= 13 && info.sev > C.sevMax * 1.15 && !C.heroVu && info.kind !== 'arrivee';
    if (C.on && (C.since < (gros ? 0.5 : Math.max(minGap, 0.9)) || this.nCuts >= (gros ? 14 : 10))) return;
    if (C.on && !gros) {
      const T = C.temoin;
      if (T) { const a = T.A.body || T.A, b = T.B.body || T.B; if ((T.avant && !T.choc) || ((info.A === a || info.A === b || info.B === a || info.B === b) && T.t < 2.2)) return; }
      if (C.suit && C.suit.on && C.suit.t < 0.7) return;
    }
    // <<< CAMÉRAS
    const was = this.cam.on;
    if (!was) this.nCuts = 0;
    this.nCuts++;
    if (this.cam.cut(info)) { this.stats.coupes++; if (!was) this.stats.ralentis++; }
    else if (!was && this.slowHold > 0 && this.ts > 0.9) this.stats.ralentis++;
  }

  paintOf(b) { return b === this.pb ? [0.004, 0.165, 0.155] : (CAR_PAINTS[b.paint] || [0.2, 0.2, 0.2]); }

  // Enfoncement local (repère de la voiture) : au plus quatre, les plus proches fusionnent.
  dent(X, lx, ly, lz, depth, r, cap = 0.36) {
    const dm = X.dm;
    let hit = null;
    for (const d of dm.dents) if (Math.hypot(d.x - lx, d.z - lz) < 0.8 && Math.abs(d.y - ly) < 0.5) hit = d;
    if (hit) { hit.w = Math.min(cap, Math.max(hit.w, depth) + depth * 0.3); hit.x = (hit.x + lx) * 0.5; hit.z = (hit.z + lz) * 0.5; hit.r = Math.max(hit.r, r); }
    else {
      dm.dents.push({ x: lx, y: ly, z: lz, w: Math.min(cap, depth), r });
      if (dm.dents.length > 4) { dm.dents.sort((u, v) => v.w - u.w); dm.dents.length = 4; }
    }
    dm.any = true;
  }

  // Petit enfoncement au point P (repère de la route) de la voiture X.
  dentAt(X, px, py, pz, depth) {
    const R = X.R, dx = px - X.d, dy = py - X.y, dz = pz - X.s;
    this.dent(X, clamp(R[0] * dx + R[3] * dy + R[6] * dz, -0.95, 0.95), clamp(R[1] * dx + R[4] * dy + R[7] * dz + HC, 0.2, 1.3), clamp(R[2] * dx + R[5] * dy + R[8] * dz, -2.3, 2.3), depth, 0.14, 0.14);
  }
  // L'énergie E (joules) absorbée par la voiture X, frappée au point P dans la direction (fx, fy, fz).
  // Renvoie le raccourcissement gagné le long de son axe (pour rapprocher les caisses).
  crush(X, px, py, pz, fx, fy, fz, E, sev) {
    const R = X.R, dm = X.dm;
    const dx = px - X.d, dy = py - X.y, dz = pz - X.s;
    const lx = clamp(R[0] * dx + R[3] * dy + R[6] * dz, -0.95, 0.95), ly = clamp(R[1] * dx + R[4] * dy + R[7] * dz + HC, 0.15, 1.3), lz = clamp(R[2] * dx + R[5] * dy + R[8] * dz, -2.3, 2.3);
    const nlx = R[0] * fx + R[3] * fy + R[6] * fz, nly = R[1] * fx + R[4] * fy + R[7] * fz, nlz = R[2] * fx + R[5] * fy + R[8] * fz;
    let gain = 0;
    dm.any = true;
    if (Math.abs(nlz) > 0.55 && Math.abs(lz) > 1.2 && lz * nlz < 0) {
      if (lz > 0) {
        const f0 = dm.front;
        dm.front = Math.min(0.60, Math.sqrt(f0 * f0 + 2 * E / KF));
        dm.fBias += (clamp(lx / 0.6, -1, 1) - dm.fBias) * (f0 > 0.05 ? 0.4 : 1);
        dm.hood = clamp(dm.front / 0.30, 0, 1);
        gain = dm.front - f0; X.crF = dm.front;
        if (dm.front > 0.20) dm.steam = Math.max(dm.steam, 7 + this.rnd() * 7);
        if (dm.front > 0.13) dm.leak = Math.max(dm.leak, 14);
        if (dm.front > 0.45) X.smoke = Math.max(X.smoke, 8 + this.rnd() * 6);
      } else {
        const r0 = dm.rear;
        dm.rear = Math.min(0.34, Math.sqrt(r0 * r0 + 2 * E / KR));
        dm.rBias += (clamp(lx / 0.6, -1, 1) - dm.rBias) * (r0 > 0.05 ? 0.4 : 1);
        dm.trunk = clamp(dm.rear / 0.22, 0, 1);
        gain = dm.rear - r0; X.crR = dm.rear;
        if (dm.rear > 0.22) dm.leak = Math.max(dm.leak, 10);
        if (sev > 3) dm.lamps |= lx < -0.25 ? 1 : lx > 0.25 ? 2 : 3;
      }
      gain *= Math.abs(nlz);
    } else if (Math.abs(nly) > 0.7) {
      if (ly > 0.9) dm.roof = Math.min(0.24, dm.roof + Math.sqrt(2 * E / 2.5e6));
    } else {
      // enfoncement latéral : large, à hauteur de portière
      const side = lx >= 0 ? 0.95 : -0.95;
      let w0 = 0;
      for (const q of dm.dents) if (Math.abs(q.x - side) < 0.1 && Math.abs(q.z - lz) < 0.8) w0 = Math.max(w0, q.w);
      const w1 = Math.min(0.34, Math.sqrt(w0 * w0 + 2 * E / KSIDE));
      this.dent(X, side, clamp(ly, 0.45, 0.80), lz, w1, 1.15, 0.34);
      gain = (w1 - w0) * Math.abs(nlx) * 0.8;
    }
    // un coup local en plus, pour le détail
    if (sev > 2.5) this.dent(X, lx, ly, lz, clamp(sev * 0.005, 0.02, 0.11), 0.16, 0.16);
    for (let i = 0; i < 4; i++) if (sev > 8 && Math.hypot(lx - WHEELS[i][0], lz - WHEELS[i][1]) < 0.85) dm.wheels[i] = Math.max(dm.wheels[i], clamp((sev - 8) / 13, 0.25, 1));
    if (sev > 7) dm.glass = Math.max(dm.glass, 1);
    if (sev > 19 && dm.glass < 2) dm.glass = 2;
    if (sev > 6.5 && lz > 1.7 && dm.bumpF === 0) { dm.bumpF = clamp(0.3 + sev * 0.03, 0.4, 1); dm.hangF = lx >= 0 ? 1 : -1; dm.tF = 0.5 + this.rnd() * 2.4; if (sev > 20) this.dropBumper(X, 1); }
    // ce qui part pour de bon : une roue prise dans le choc, le capot d'un nez enfoncé, le coffre, une portière, un rétroviseur
    { const P = dm.parts, lat = Math.abs(nlx) > 0.6 && Math.abs(nlz) <= 0.55;
      if (sev > 11) for (let i = 0; i < 4; i++) if (!P.wheels[i] && Math.hypot(lx - WHEELS[i][0], lz - WHEELS[i][1]) < 1.0 && this.rnd() < clamp((sev - 11) / 24, 0.12, 0.7)) this.detach(X, 1, i);
      if (lz > 1.2 && dm.front > 0.28 && !P.hood && this.rnd() < 0.5) this.detach(X, 2, 0);
      if (lz < -1.2 && dm.rear > 0.17 && !P.trunk && this.rnd() < 0.45) this.detach(X, 3, 0);
      if (lat) { const sd = lx >= 0 ? 1 : 0; if (sev > 8.5 && Math.abs(lz) < 1.2 && this.rnd() < 0.5) this.detach(X, 4, sd); if (sev > 2.5 && this.rnd() < 0.7) this.detach(X, 6, sd); }
      else if (sev > 14 && this.rnd() < 0.35) this.detach(X, 6, this.rnd() < 0.5 ? 0 : 1); }
    if (sev > 6.5 && lz < -1.7 && dm.bumpR === 0) { dm.bumpR = clamp(0.3 + sev * 0.03, 0.4, 1); dm.hangR = lx >= 0 ? 1 : -1; dm.tR = 0.5 + this.rnd() * 2.4; if (sev > 20) this.dropBumper(X, -1); }
    return Math.max(0, gain) * 0.9;
  }

  // Le pare-chocs se détache : une vraie pièce chromée qui tournoie et retombe.
  dropBumper(X, end) {
    if (end > 0) X.dm.bumpF = 2; else X.dm.bumpR = 2;
    this.detach(X, 5, end > 0 ? 0 : 1, true);
  }
  // Une pièce quitte la voiture X : roue (1), capot (2), coffre (3), porte (4), pare-chocs (5), rétroviseur (6). idx : laquelle.
  detach(X, kind, idx, deja = false) {
    const dm = X.dm, P = dm.parts, R = X.R, pb = this.pb;
    dm.any = true;
    if (kind === 1) { if (P.wheels[idx]) return; P.wheels[idx] = 1; X.wOff[idx] = 1; this.stats.roues++; }
    else if (kind === 2) { if (P.hood) return; P.hood = 1; }
    else if (kind === 3) { if (P.trunk) return; P.trunk = 1; }
    else if (kind === 4) { if (P.doors[idx]) return; P.doors[idx] = 1; }
    else if (kind === 6) { if (P.mirrors[idx]) return; P.mirrors[idx] = 1; }
    else if (kind === 5 && !deja) { if ((idx ? dm.bumpR : dm.bumpF) > 1.5) return; if (idx) dm.bumpR = 2; else dm.bumpF = 2; }
    this.stats.pieces++;
    if (Math.abs(X.s - pb.s) > 110) return;
    // centre de la pièce dans le repère de la voiture
    const def = PIECES[kind];
    let cx = def.c[0], cy = def.c[1], cz = def.c[2];
    if (kind === 1) { cx = WHEELS[idx][0]; cz = WHEELS[idx][1]; }
    else if (kind === 4 || kind === 6) cx *= idx ? 1 : -1;
    else if (kind === 5) cz = idx ? -2.38 + dm.rear : 2.38 - dm.front;
    else if (kind === 2) cz -= dm.front * 0.5;
    else if (kind === 3) cz += dm.rear * 0.5;
    const lx = cx, ly = cy - HC, lz = cz;
    const rx = R[0] * lx + R[1] * ly + R[2] * lz, ry = R[3] * lx + R[4] * ly + R[5] * lz, rz = R[6] * lx + R[7] * ly + R[8] * lz;
    const w = X.w;
    // vitesse du point d'attache, plus l'élan qui l'arrache : vers l'extérieur, et vers le haut pour un capot pris par le vent
    let vd = X.vd + w[1] * rz - w[2] * ry, vy = X.vy + w[2] * rx - w[0] * rz, vs = X.vs + w[0] * ry - w[1] * rx;
    const ox = kind === 2 || kind === 3 || kind === 5 ? 0 : Math.sign(cx), sp = Math.hypot(X.vs, X.vd);
    const out = (kind === 1 ? 2.5 + this.rnd() * 4.5 : 1 + this.rnd() * 2.5), up = kind === 2 ? 2.5 + Math.min(6, sp * 0.16) * this.rnd() : kind === 3 ? 2 + this.rnd() * 2.5 : 1 + this.rnd() * 3;
    vd += R[0] * ox * out + R[1] * up + (this.rnd() - 0.5) * 2; vy += R[3] * ox * out + Math.abs(R[4]) * up + 0.5; vs += R[6] * ox * out + R[7] * up + (this.rnd() - 0.5) * 2;
    if (kind === 2) { vs *= 0.72; vd *= 0.72; }                 // un capot arraché reste en arrière, il plane
    const col = kind === 1 ? [0.03, 0.03, 0.032] : kind === 5 || kind === 6 ? [0.55, 0.56, 0.58] : this.paintOf(X);
    const i = this.piece(kind, X.s + rz, X.d + rx, X.y + ry, vs, vy, vd, def.h[0], def.h[1], def.h[2], col[0], col[1], col[2], kind === 1 ? 2 : kind === 5 || kind === 6 ? 1 : 0.5, 40);
    if (i < 0) return;
    const D = this.D, q = X.q;
    D.q[i * 4] = q[0]; D.q[i * 4 + 1] = q[1]; D.q[i * 4 + 2] = q[2]; D.q[i * 4 + 3] = q[3];
    const sw = kind === 1 ? 4 : kind === 2 ? 5 : 7;
    D.w[i * 3] = w[0] + (this.rnd() - 0.5) * sw; D.w[i * 3 + 1] = w[1] + (this.rnd() - 0.5) * sw; D.w[i * 3 + 2] = w[2] + (this.rnd() - 0.5) * sw;
    D.idx[i] = idx; D.own[i] = X.id; D.hero[i] = X === pb ? 1 : 0;
    D.ctr[i * 3] = cx; D.ctr[i * 3 + 1] = cy; D.ctr[i * 3 + 2] = cz;
    // >>> CAMÉRAS une roue, un capot ou un pare-chocs qui s'envole : la caméra le suivra peut-être un instant
    this.cam.pieceVue(kind, D.s[i], D.d[i], D.y[i]);
    // <<< CAMÉRAS
    if (Math.abs(X.s - pb.s) < 60) this.noise('piece', kind === 1 ? 0.3 : 0.22);
  }
  // Hauteur du sol en (s, d) : plat sur la chaussée, terrain ailleurs.
  gAt(s, d) { return d < 7.45 && d > -7.45 ? 0 : this.world.sol(s, d); }
  glassBurst(x, y, z, vx, vz, n, sp) {
    for (let i = 0; i < n; i++) {
      const an = this.rnd() * 6.283, s = 0.5 + this.rnd() * sp;
      this.emit(1, x + (this.rnd() - 0.5) * 1.3, y + this.rnd() * 0.5, z + (this.rnd() - 0.5) * 1.3, vx * (0.7 + this.rnd() * 0.3) + Math.cos(an) * s, 0.5 + this.rnd() * 4, vz * (0.7 + this.rnd() * 0.3) + Math.sin(an) * s,
        3, 0.014 + this.rnd() * 0.026, 1, 1, 1, this.rnd(), this.rnd() * 6, (this.rnd() - 0.5) * 20, 1);
    }
    this.tGlass = this.tReal;
  }
  landing(b, vin) {
    b.tLand = 0.3;
    const a = this.toWorld(b.s, b.d, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v), dm = b.dm;
    const g0 = this.gNow = this.gAt(b.s, b.d);
    // une réception violente arrache ce qui dépasse : une roue, une portière, un rétroviseur, le capot
    if (vin > 4.5) {
      const P = dm.parts, k = clamp((vin - 4.5) / 9, 0.08, 0.7);
      if (b.upY > 0.5) { for (let i = 0; i < 4; i++) if (this.rnd() < k * 0.45) { dm.wheels[i] = Math.max(dm.wheels[i], 0.5); if (this.rnd() < 0.5) this.detach(b, 1, i); } }
      else {
        const sd = b.R[3] < 0 ? 1 : 0;
        if (this.rnd() < k) this.detach(b, 6, sd);
        if (this.rnd() < k * 0.6) this.detach(b, 4, sd);
        if (!P.hood && dm.front > 0.15 && this.rnd() < k * 0.7) this.detach(b, 2, 0);
        if (this.rnd() < k * 0.35) this.detach(b, 1, Math.floor(this.rnd() * 4));
      }
    }
    if (Math.abs(b.s - this.pb.s) > 70) return;
    for (let i = 0; i < 4 + vin * 1.5; i++) {
      const g = 0.58 + this.rnd() * 0.15;
      this.emit(3, a.x + (this.rnd() - 0.5) * 3, g0 + 0.2, a.z + (this.rnd() - 0.5) * 3, v.vx * 0.2 + (this.rnd() - 0.5) * 4, 0.4 + this.rnd(), v.vz * 0.2 + (this.rnd() - 0.5) * 4,
        1.0 + this.rnd(), 0.5 + this.rnd() * 0.4, g * 1.05, g, g * 0.92, 0.28, this.rnd() * 6, this.rnd() - 0.5, 2.0);
    }
    if (b.upY < 0.5) {
      dm.any = true; dm.glass = 2;
      if (b.upY < 0) dm.roof = Math.min(0.24, dm.roof + vin * 0.022);
      else this.dent(b, b.R[3] < 0 ? 0.95 : -0.95, 0.75, 0, clamp(vin * 0.03, 0.05, 0.22), 0.6);
      this.glassBurst(a.x, g0 + 0.4, a.z, v.vx, v.vz, Math.floor(clamp(vin * 9, 16, 70)), 2 + vin * 0.3);
    }
    this.shakeReq = Math.max(this.shakeReq, clamp(vin * 0.02, 0.02, 0.16)); this.noise('choc', clamp(vin / 14, 0.15, 0.6));
  }
  curbHit(b, vin) {
    const side = b.hitD > b.d ? 1 : -1, dm = b.dm;
    // bordure, muret ou façade pris de travers : une roue plie, parfois elle part
    if (vin > 6) { dm.any = true; for (let i = 0; i < 4; i++) if (WHEELS[i][0] * b.R[0] * side > 0 && this.rnd() < 0.6) { dm.wheels[i] = Math.max(dm.wheels[i], clamp(vin / 16, 0.25, 1)); if (vin > 9 && this.rnd() < 0.4) this.detach(b, 1, i); } }
    if (Math.abs(b.s - this.pb.s) > 60) return;
    const a = this.toWorld(b.s, b.hitD, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v);
    this.gNow = this.gAt(b.s, b.hitD);
    for (let i = 0; i < 4 + vin * 1.5; i++) this.spark(a.x, b.hitY + 0.08 + this.rnd() * 0.15, a.z, v.vx * 0.6, v.vz * 0.6, 2.5 + vin * 0.5);
    this.shakeReq = Math.max(this.shakeReq, clamp(vin * 0.012, 0.02, 0.12)); this.noise('choc', clamp(vin / 16, 0.12, 0.5));
  }

  // ---------- particules, pièces et traces ----------
  emit(kind, x, y, z, vx, vy, vz, life, size, r, g, b, a = 1, rot = 0, vrot = 0, aux = 1) {
    const P = this.P;
    if (P.n >= MAXP) return;
    // la fumée coûte cher en surface d'écran : on n'en garde qu'une bouffée sur deux
    // et jamais plus d'une centaine à la fois : un carambolage ne doit pas noyer l'écran
    if (kind === 3 && ((this.skipSm = ((this.skipSm || 0) + 1) % 10) < 5 || this.nSmoke > 100)) return;
    if (kind === 3) this.nSmoke++;
    const i = P.n++;
    P.kind[i] = kind; P.x[i] = x; P.y[i] = y; P.z[i] = z; P.vx[i] = vx; P.vy[i] = vy; P.vz[i] = vz;
    P.life[i] = life; P.max[i] = life; P.size[i] = size; P.r[i] = r; P.g[i] = g; P.b[i] = b; P.a[i] = a; P.rot[i] = rot; P.vrot[i] = vrot; P.aux[i] = aux; P.hits[i] = 0; P.gy[i] = this.gNow;
    if (y < this.gNow + 0.02) P.y[i] = this.gNow + 0.02;
  }
  spark(x, y, z, bvx, bvz, sp) {
    const an = this.rnd() * 6.283, el = this.rnd() * 1.2, v = sp * (0.35 + this.rnd() * 0.9);
    const hot = 0.5 + this.rnd() * 0.5;
    this.emit(0, x, y, z, bvx * (0.3 + this.rnd() * 0.5) + Math.cos(an) * Math.cos(el) * v, Math.sin(el) * v * 0.9 + 0.6, bvz * (0.3 + this.rnd() * 0.5) + Math.sin(an) * Math.cos(el) * v,
      0.25 + this.rnd() * 0.75, 0.010 + this.rnd() * 0.016, 16 * hot, 7.5 * hot * hot, 1.6 * hot * hot * hot, 1);
  }
  // Une pièce détachée, dans le repère de la route : boîte de demi-côtés (hx, hy, hz), ou cylindre d'axe x pour une roue.
  // mat : 0 mat, 0,5 tôle peinte, 1 chrome, 2 roue. Renvoie son rang, ou -1.
  piece(kind, s, d, y, vs, vy, vd, hx, hy, hz, r, g, b, mat, life) {
    const D = this.D;
    let i = D.n;
    if (i >= MAXD) { i = -1; let lo = 1e9; for (let k = 0; k < MAXD; k++) if (D.rest[k] && D.kind[k] === 0 && D.life[k] < lo) { lo = D.life[k]; i = k; } if (i < 0) { if (kind === 0) return -1; for (let k = 0; k < MAXD; k++) if (D.kind[k] === 0) { i = k; break; } if (i < 0) return -1; } }
    else D.n++;
    D.s[i] = s; D.d[i] = d; D.y[i] = y; D.v[i * 3] = vd; D.v[i * 3 + 1] = vy; D.v[i * 3 + 2] = vs;
    const q = [this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5], ql = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    for (let k = 0; k < 4; k++) D.q[i * 4 + k] = q[k] / ql;
    for (let k = 0; k < 3; k++) D.w[i * 3 + k] = (this.rnd() - 0.5) * 22;
    D.h[i * 3] = hx; D.h[i * 3 + 1] = hy; D.h[i * 3 + 2] = hz;
    D.col[i * 4] = r; D.col[i * 4 + 1] = g; D.col[i * 4 + 2] = b; D.col[i * 4 + 3] = mat;
    D.life[i] = life; D.rest[i] = 0; D.kind[i] = kind; D.idx[i] = 0; D.own[i] = 0; D.hero[i] = 0; D.tHit[i] = 0.25; D.g[i] = this.gAt(s, d);
    D.ctr[i * 3] = D.ctr[i * 3 + 1] = D.ctr[i * 3 + 2] = 0;
    return i;
  }
  // Les pièces détachées, pour un autre rendu : sorte, rang (quelle roue, quel côté), pose dans le repère de rendu.
  // pos : centre de la pièce ; rot : matrice 3×3 en colonnes (droite, haut, avant de la voiture d'origine) ; centre : ce même point dans le
  // repère de la voiture (origine au sol sous son centre). Un sommet v du maillage de la voiture se dessine en pos + rot · (v - centre).
  pieces(out = []) {
    const D = this.D, w = this.world, L = this._pl || (this._pl = []);
    out.length = 0;
    for (let i = 0; i < D.n; i++) {
      const k = D.kind[i];
      if (k === 0) continue;
      const e = L[out.length] || (L[out.length] = { pos: [0, 0, 0], rot: new Float32Array(9), centre: [0, 0, 0], demi: [0, 0, 0] });
      const a = this.toWorld(D.s[i], D.d[i], this._b), ct = Math.cos(a.th), st = Math.sin(a.th);
      const qw = D.q[i * 4], qx = D.q[i * 4 + 1], qy = D.q[i * 4 + 2], qz = D.q[i * 4 + 3];
      const R = [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qw * qz), 2 * (qx * qz + qw * qy), 2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qw * qx), 2 * (qx * qz - qw * qy), 2 * (qy * qz + qw * qx), 1 - 2 * (qx * qx + qy * qy)];
      for (let c = 0; c < 3; c++) { const ax = R[c], ay = R[3 + c], az = R[6 + c]; e.rot[c * 3] = ct * ax + st * az; e.rot[c * 3 + 1] = ay; e.rot[c * 3 + 2] = -st * ax + ct * az; }
      e.pos[0] = a.x - w.origin.x; e.pos[1] = D.y[i]; e.pos[2] = a.z - w.origin.z;
      e.sorte = PIECES[k].nom; e.rang = D.idx[i]; e.joueur = D.hero[i] === 1; e.voiture = D.own[i]; e.repos = D.rest[i] === 1;
      e.centre[0] = D.ctr[i * 3]; e.centre[1] = D.ctr[i * 3 + 1]; e.centre[2] = D.ctr[i * 3 + 2];
      e.demi[0] = D.h[i * 3]; e.demi[1] = D.h[i * 3 + 1]; e.demi[2] = D.h[i * 3 + 2];
      e.s = D.s[i]; e.d = D.d[i];
      out.push(e);
    }
    return out;
  }
  addSkid(x0, z0, x1, z1, w, a, kind) {
    const i = this.skHead * 8, S = this.sk;
    S[i] = x0; S[i + 1] = z0; S[i + 2] = x1; S[i + 3] = z1; S[i + 4] = w; S[i + 5] = a; S[i + 6] = kind; S[i + 7] = this.gNow;
    this.skHead = (this.skHead + 1) % MAXSK;
    if (this.nSk < MAXSK) this.nSk++;
  }
  stepParticles(dt) {
    const P = this.P;
    let ns = 0;
    for (let i = P.n - 1; i >= 0; i--) {
      P.life[i] -= dt;
      const k = P.kind[i];
      if (k === 3) ns++;
      if (P.life[i] <= 0) {
        const j = --P.n;
        if (i !== j) for (let f = 0; f < PF.length; f++) { const A = P[PF[f]]; A[i] = A[j]; }
        continue;
      }
      if (k === 1 && P.hits[i] > 200) continue;                 // éclat de verre posé sur la route : il ne bouge plus
      if (k === 3) {
        const dr = Math.exp(-dt * 1.3);
        P.vx[i] *= dr; P.vz[i] *= dr; P.vy[i] += (0.55 * P.aux[i] / 2 - P.vy[i]) * (1 - Math.exp(-dt * 1.2));
        // >>> CAMÉRAS pendant un plan de crash les bouffées s'étalent deux fois moins : des panaches, pas une nappe qui noie l'image
        P.size[i] += P.aux[i] * dt * (0.4 + 0.6 * P.life[i] / P.max[i]) * (this.cam.on ? 0.5 : 1);
        // <<< CAMÉRAS
      } else P.vy[i] -= G * dt * (k === 0 ? 0.75 : 1);
      P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt; P.z[i] += P.vz[i] * dt; P.rot[i] += P.vrot[i] * dt;
      const floor = P.gy[i] + (k === 3 ? P.size[i] * 0.3 : 0.012);
      if (P.y[i] < floor) {
        P.y[i] = floor;
        if (k === 3) P.vy[i] = Math.abs(P.vy[i]) * 0.2;
        else {
          P.vy[i] = -P.vy[i] * (k === 0 ? 0.42 : 0.30); P.vx[i] *= 0.72; P.vz[i] *= 0.72; P.vrot[i] *= 0.6;
          if (++P.hits[i] > (k === 0 ? 1 : 5) || Math.abs(P.vy[i]) < 0.35) {
            P.vy[i] = 0;
            if (k === 0) P.life[i] = Math.min(P.life[i], 0.08);
            else if (Math.hypot(P.vx[i], P.vz[i]) < 0.25) { P.vx[i] = P.vz[i] = 0; P.vrot[i] = 0; P.hits[i] = 255; P.life[i] = P.max[i] = 16 + (i % 9); }
            else { const f = Math.exp(-dt * 5); P.vx[i] *= f; P.vz[i] *= f; }
          }
        }
      }
    }
    this.nSmoke = ns;
  }
  stepDebris(dt) {
    const D = this.D, T = this.world;
    for (let i = D.n - 1; i >= 0; i--) {
      D.life[i] -= dt * (D.rest[i] ? 1 : 0.2);
      if (D.tHit[i] > 0) D.tHit[i] -= dt;
      if (D.life[i] <= 0 || D.s[i] < T.p.s - 170 || D.s[i] > T.p.s + 1500) {
        const j = --D.n;
        if (i !== j) {
          D.s[i] = D.s[j]; D.d[i] = D.d[j]; D.y[i] = D.y[j]; D.life[i] = D.life[j]; D.rest[i] = D.rest[j];
          D.kind[i] = D.kind[j]; D.idx[i] = D.idx[j]; D.own[i] = D.own[j]; D.hero[i] = D.hero[j]; D.tHit[i] = D.tHit[j]; D.g[i] = D.g[j];
          for (let k = 0; k < 3; k++) { D.v[i * 3 + k] = D.v[j * 3 + k]; D.w[i * 3 + k] = D.w[j * 3 + k]; D.h[i * 3 + k] = D.h[j * 3 + k]; D.ctr[i * 3 + k] = D.ctr[j * 3 + k]; }
          for (let k = 0; k < 4; k++) { D.q[i * 4 + k] = D.q[j * 4 + k]; D.col[i * 4 + k] = D.col[j * 4 + k]; }
        }
        continue;
      }
      if (D.rest[i]) continue;
      const v = i * 3, q = i * 4, roue = D.kind[i] === 1;
      D.v[v + 1] -= G * dt;
      D.d[i] += D.v[v] * dt; D.y[i] += D.v[v + 1] * dt; D.s[i] += D.v[v + 2] * dt;
      let qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
      const wx = D.w[v], wy = D.w[v + 1], wz = D.w[v + 2], hw = 0.5 * dt;
      const nw = qw - hw * (wx * qx + wy * qy + wz * qz), nx = qx + hw * (wx * qw + wy * qz - wz * qy), ny = qy + hw * (wy * qw + wz * qx - wx * qz), nz = qz + hw * (wz * qw + wx * qy - wy * qx);
      const nl = 1 / (Math.hypot(nw, nx, ny, nz) || 1);
      qw = D.q[q] = nw * nl; qx = D.q[q + 1] = nx * nl; qy = D.q[q + 2] = ny * nl; qz = D.q[q + 3] = nz * nl;
      // sol sous la pièce (terrain hors de la chaussée), murets et façades
      const dd = D.d[i];
      let g = 0;
      if (dd > 7.45 || dd < -7.45) {
        g = T.sol(D.s[i], dd);
        if ((dd < -13.4 || dd > 18.9) && D.y[i] < g + T.mur(D.s[i], dd)) { D.d[i] -= D.v[v] * dt * 1.5; D.v[v] *= -0.35; D.v[v + 2] *= 0.7; }
      }
      D.g[i] = g;
      // hauteur d'appui dans cette orientation : boîte, ou cylindre d'axe x
      const r0 = 2 * (qx * qy + qw * qz), r1 = 1 - 2 * (qx * qx + qz * qz), r2 = 2 * (qy * qz - qw * qx);
      const hx = D.h[v], hy = D.h[v + 1], hz = D.h[v + 2];
      const sup = roue ? Math.abs(r0) * hx + Math.sqrt(Math.max(0, 1 - r0 * r0)) * hy : Math.abs(r0) * hx + Math.abs(r1) * hy + Math.abs(r2) * hz;
      if (D.y[i] < g + sup) {
        D.y[i] = g + sup;
        const vin = -D.v[v + 1], sable = g < -0.15;
        if (vin > 0) {
          const e = roue ? 0.52 : 0.30;
          D.v[v + 1] = vin > 0.9 ? vin * (sable ? 0.15 : e) : 0;
          const f = sable ? 0.5 : roue ? 0.93 : 0.74;
          D.v[v] *= f; D.v[v + 2] *= f;
          if (vin > 0.9 && !roue) { D.w[v] = D.w[v] * 0.6 + (this.rnd() - 0.5) * vin * 2; D.w[v + 2] = D.w[v + 2] * 0.6 + (this.rnd() - 0.5) * vin * 2; D.w[v + 1] *= 0.8; }
          if (vin > 2.2 && D.kind[i] > 0 && Math.abs(D.s[i] - T.p.s) < 45) this.noise(roue ? 'roue' : 'piece', clamp(vin / 14, 0.12, 0.4));
        }
        const sp = Math.hypot(D.v[v], D.v[v + 2]);
        // l'axe x de la pièce dans le repère de la route
        const ax = 1 - 2 * (qy * qy + qz * qz), ay = r0, az = 2 * (qx * qz - qw * qy);
        if (roue && sp > 1.3 && !sable) {
          // la roue roule : son essieu se remet à l'horizontale, en travers de sa course, et elle tourne à la vitesse du sol
          let tx = D.v[v + 2] / sp, tz = -D.v[v] / sp;
          if (tx * ax + tz * az < 0) { tx = -tx; tz = -tz; }
          const cxx = ay * tz, cyy = az * tx - ax * tz, czz = -ay * tx;           // essieu × cible
          D.w[v] = D.v[v + 2] / hy + cxx * 9; D.w[v + 1] = cyy * 9; D.w[v + 2] = -D.v[v] / hy + czz * 9;
          const fr = Math.max(0, 1 - 0.55 * dt / sp * (1 + 2.5 * Math.abs(ay))); D.v[v] *= fr; D.v[v + 2] *= fr;
        } else if (Math.abs(D.v[v + 1]) < 0.4) {
          // elle se couche : l'axe le plus fin finit vertical
          const f = Math.exp(-dt * (sable ? 9 : 5)); D.v[v] *= f; D.v[v + 2] *= f;
          const k = hx <= hy && hx <= hz ? 0 : hy <= hz ? 1 : 2;
          const kx = k === 0 ? ax : k === 1 ? 2 * (qx * qy - qw * qz) : 2 * (qx * qz + qw * qy);
          const ky = k === 0 ? r0 : k === 1 ? r1 : r2;
          const kz = k === 0 ? az : k === 1 ? 2 * (qy * qz + qw * qx) : 1 - 2 * (qx * qx + qy * qy);
          const sg = ky >= 0 ? 1 : -1;
          D.w[v] = -kz * sg * 9; D.w[v + 1] *= 0.9; D.w[v + 2] = kx * sg * 9;
          if (Math.abs(ky) > 0.996 && Math.hypot(D.v[v], D.v[v + 2]) < 0.2) { D.rest[i] = 1; D.y[i] = g + Math.min(hx, hy, hz); D.v[v] = D.v[v + 1] = D.v[v + 2] = 0; }
        }
      }
    }
  }
  // Une voiture qui roule sur une pièce posée ou qui la croise en vol l'envoie valser.
  hitPieces(dtReal) {
    const D = this.D, w = this.world, pb = this.pb, M = this._mv || (this._mv = []);
    if (!D.n) return;
    M.length = 0; this.kinN = 0;
    M.push(pb);
    for (const b of this.bodies) if (!b.sleep && Math.abs(b.s - pb.s) < 120) M.push(b);
    for (const t of w.traffic) if (!t.body && t.cur > 1.5 && Math.abs(t.s - pb.s) < 110) M.push(this.kinOf(t));
    for (const t of w.cross) if (!t.body && t.cur > 1.5 && Math.abs(t.s - pb.s) < 110) { const K = this.kin(this.kinN++); K.cs = K.s = t.s; K.cd = K.d = t.d; K.yaw = t.yaw; K.vs = 0; K.vd = t.cur * t.dir; M.push(K); }
    for (let i = 0; i < D.n; i++) {
      if (D.kind[i] === 0 || D.tHit[i] > 0 || D.y[i] - D.g[i] > 1.3) continue;
      const ps = D.s[i], pd = D.d[i];
      for (const b of M) {
        if (b.id !== undefined && b.id === D.own[i] && D.life[i] > 38.5) continue;
        const ds = ps - b.cs, dd = pd - b.cd;
        if (ds > 4 || ds < -4 || dd > 4 || dd < -4) continue;
        const vs = b.vs || 0, vd = b.vd || 0, sp = Math.hypot(vs, vd);
        const c = Math.cos(b.yaw), sn = Math.sin(b.yaw), lx = ds * c + dd * sn, ly = -ds * sn + dd * c;
        if (Math.abs(lx) > b.eL + 0.25 || Math.abs(ly) > b.eW + 0.25) continue;
        if (sp < 1.5) {
          // voiture à l'arrêt : la pièce glisse dehors par le côté le plus proche, elle ne reste pas plantée dans la tôle
          if (D.y[i] - D.g[i] < 1.5 && (b.id === undefined || b.id !== D.own[i] || D.life[i] < 39.4)) {
            const ex = b.eL + 0.3 - Math.abs(lx), ey = b.eW + 0.3 - Math.abs(ly), k = Math.min(1, dtReal * 6);
            if (ex < ey) { const m = (lx >= 0 ? 1 : -1) * ex * k; D.s[i] += c * m; D.d[i] += sn * m; } else { const m = (ly >= 0 ? 1 : -1) * ey * k; D.s[i] += -sn * m; D.d[i] += c * m; }
            if (D.rest[i]) { D.rest[i] = 0; D.v[i * 3] = D.v[i * 3 + 1] = D.v[i * 3 + 2] = 0; }
          }
          continue;
        }
        const v = i * 3, k = 0.7 + this.rnd() * 0.5, lat = (ly >= 0 ? 1 : -1) * (1 + this.rnd() * 3);
        D.v[v + 2] = vs * k - sn * lat; D.v[v] = vd * k + c * lat; D.v[v + 1] = 1.2 + this.rnd() * Math.min(5, 1 + sp * 0.12);
        for (let q = 0; q < 3; q++) D.w[v + q] = (this.rnd() - 0.5) * (D.kind[i] === 1 ? 6 : 16);
        D.rest[i] = 0; D.tHit[i] = 0.6; D.life[i] = Math.max(D.life[i], 18);
        if (D.y[i] < D.g[i] + 0.3) D.y[i] = D.g[i] + 0.3;
        this.stats.piecesPercutees++;
        if (Math.abs(ps - pb.s) < 50) {
          const a = this.toWorld(ps, pd, this._b), vw = this.velWorld(a.th, vs, vd, this._v);
          this.gNow = D.g[i];
          for (let q = 0; q < 5; q++) this.spark(a.x, D.g[i] + 0.1, a.z, vw.vx * 0.6, vw.vz * 0.6, 3 + sp * 0.1);
          this.noise('piece', clamp(sp / 40, 0.15, 0.45));
        }
        if (b === pb && !this.playerDyn) { w.p.v *= D.kind[i] === 1 ? 0.975 : 0.99; this.shakeReq = Math.max(this.shakeReq, 0.03); }
        break;
      }
    }
  }

  // ---------- par image ----------
  frame(dtReal, dt, cam) {
    const w = this.world, p = w.p, pb = this.pb;
    this.camRef = cam;
    if (this.sound) this.sound.slow = this.ts;
    // caméra de crash : elle tient tant qu'on n'a pas repris la main ; retour par coupe franche
    const C = this.cam;
    if (C.on && !this.playerDyn && this.slowHold <= 0 && this.ts > 0.6) C.stop();
    if (C.on && !this.on) C.stop();
    C.update(dtReal);
    // >>> CAMÉRAS
    if (this.on && !this.fadePhase) this.guette();
    // <<< CAMÉRAS
    if (this.shakeReq > 0) {
      if (C.on) C.kick(this.shakeReq * 0.09); else if (cam) cam.shake = Math.max(cam.shake, this.shakeReq);
      this.shakeReq = 0;
    }
    if (C.on) {
      // garde-fou mesuré : la caméra ne doit jamais se trouver dans une carrosserie
      const cs = C.cars(C.ps);
      for (const b of cs) {
        if (C.py > 2.2 + (b.y - HC)) continue;
        const lx = (C.ps - b.cs) * Math.cos(b.yaw) + (C.pd - b.cd) * Math.sin(b.yaw), ly = -(C.ps - b.cs) * Math.sin(b.yaw) + (C.pd - b.cd) * Math.cos(b.yaw);
        if (Math.abs(lx) < b.eL + 0.3 && Math.abs(ly) < b.eW + 0.3) this.stats.camDansVoiture++;
      }
    }
    // le joueur vient d'être déplacé loin (nouvelle partie) : éclats, fumée et traces restés là-bas ne servent plus à rien
    if (Math.abs(p.s - (this.sVu === undefined ? p.s : this.sVu)) > 400) { this.P.n = 0; this.nSmoke = 0; this.nSk = 0; this.skHead = 0; }
    this.sVu = p.s;
    this.stepParticles(dt);
    this.stepDebris(dt);
    if (this.on) this.hitPieces(dtReal);
    // fumée des moteurs touchés, vapeur du radiateur crevé
    let steam = 0;
    const fumee = (b) => {
      const dm = b.dm;
      if (b.smoke <= 0 && dm.steam <= 0) return;
      if (Math.abs(b.s - pb.s) > 80) { b.smoke -= dt; dm.steam -= dt; return; }
      const R = b.R, lz = 1.75 - dm.front * 0.8;
      const a = this.toWorld(b.s + R[8] * lz, b.d + R[2] * lz, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v);
      const y = Math.max(0.25, b.y + R[5] * lz + R[4] * 0.3);
      if (b.smoke > 0) {
        b.smoke -= dt; b.eSm += dt * 14;
        if (b.eSm >= 1) {
          b.eSm -= 1;
          const g = 0.09 + this.rnd() * 0.10;
          this.emit(3, a.x, y, a.z, v.vx * 0.5 + (this.rnd() - 0.5) * 0.6, 1.0 + this.rnd(), v.vz * 0.5 + (this.rnd() - 0.5) * 0.6, 1.8 + this.rnd() * 1.6, 0.28 + this.rnd() * 0.2, g, g, g, 0.32, this.rnd() * 6, this.rnd() - 0.5, 1.5);
        }
      }
      if (dm.steam > 0) {
        dm.steam -= dt; b.eSt += dt * (this.cam.on ? 15 : 26) * Math.min(1, dm.steam / 3);      // CAMÉRAS : vapeur moins fournie pendant un plan de crash
        steam = Math.max(steam, Math.min(1, dm.steam / 3));
        while (b.eSt >= 1) {
          b.eSt -= 1;
          const g = 0.86 + this.rnd() * 0.10, an = this.rnd() * 6.283;
          this.emit(3, a.x + (this.rnd() - 0.5) * 0.7, y, a.z + (this.rnd() - 0.5) * 0.7, v.vx * 0.6 + Math.cos(an) * 0.8, 1.4 + this.rnd() * 1.4, v.vz * 0.6 + Math.sin(an) * 0.8, 0.9 + this.rnd() * 0.9, 0.14 + this.rnd() * 0.12, g, g, g * 1.02, 0.22, this.rnd() * 6, this.rnd() - 0.5, 3.4);
        }
      }
    };
    for (const b of this.bodies) fumee(b);
    fumee(pb);
    this.steamLvl = steam;
    this.sounds(dtReal);
    // mesure : rien ne doit se dessiner sous la route
    if (this.on) { for (const b of this.bodies) if (!b.sleep && lowest(b, w) < -0.30) this.stats.sousLeSol++; if (this.playerDyn && lowest(pb, w) < -0.30) this.stats.sousLeSol++; }
    // fondu de remise sur la route
    if (this.fadePhase === 1) { this.fade = Math.min(1, this.fade + dtReal / 0.30); if (this.fade >= 1) { this.replace(); this.fadePhase = 2; } }
    else if (this.fadePhase === 2) { this.fade = Math.max(0, this.fade - dtReal / 0.45); if (this.fade <= 0) this.fadePhase = 0; }
    // coincée contre une épave sans élan : même remise en douceur
    if (this.on && !this.playerDyn && !this.fadePhase) {
      this.coince = (this.tReal - this.softT < 0.4 && p.v < 2.5) ? (this.coince || 0) + dtReal : Math.max(0, (this.coince || 0) - dtReal * 0.5);
      if (this.coince > 1.5) { this.coince = 0; this.fadePhase = 1; }
    }
    if (!this.on || !this.playerDyn || this.fadePhase) return;
    // retour aux commandes : dès que la voiture roule droit ; remise sur la route si elle est sur le toit ou arrêtée trop longtemps
    const cy = Math.cos(pb.yaw), sy = Math.sin(pb.yaw), vf = pb.vs * cy + pb.vd * sy, vl = -pb.vs * sy + pb.vd * cy;
    const wm = Math.hypot(pb.w[0], pb.w[1], pb.w[2]);
    const roues = pb.wOn[0] + pb.wOn[1] + pb.wOn[2] + pb.wOn[3] >= 3;
    const dm = pb.dm, hs = this.hs = dm.front > 0.40 || dm.rear > 0.30 || dm.roof > 0.08 || Math.max(dm.wheels[0], dm.wheels[1], dm.wheels[2], dm.wheels[3]) > 0.55 || dm.parts.wheels[0] + dm.parts.wheels[1] + dm.parts.wheels[2] + dm.parts.wheels[3] > 0 || Math.abs(pb.d) > 7.3;
    // une voiture trop abîmée (moteur enfoncé, roue pliée, pavillon écrasé) ne repart pas : elle s'arrête, puis on est remis sur la route
    const droit = !hs && pb.upY > 0.992 && wm < 0.45 && Math.abs(pb.yaw) < 0.28 && roues && Math.abs(vl) < 1.6 && vf > -0.5;
    this.calm = droit ? this.calm + dt : 0;
    if (droit && this.calm > 0.35 && this.tDyn > 0.5 && this.slowHold <= 0) {
      this.playerDyn = false; this.redresse = false; pb.free = false; this.stats.reprises++;
      p.s = pb.s; p.d = clamp(pb.d, -6.5, 6.5); p.yaw = clamp(pb.yaw, -0.3, 0.3); p.v = Math.max(0, vf); p.brake = 0;
      return;
    }
    const arret = pb.sleep || (Math.hypot(pb.vs, pb.vd) < 0.8 && wm < 0.4 && !pb.air);
    // arrêtée sur ses roues mais de travers : le pilote redresse sur place et repart, sans fondu
    const debout = pb.upY > 0.97 && roues;
    if (!debout) this.redresse = false;
    else if (arret && !hs && this.slowHold <= 0 && this.tDyn < 7.5) this.redresse = true;
    if (this.redresse) {
      pb.sleep = false; pb.still = 0; this.stopT = 0; pb.free = true;
      const ay = Math.abs(pb.yaw), v0 = Math.hypot(pb.vs, pb.vd);
      const yaw = pb.yaw - Math.sign(pb.yaw) * Math.min(ay, 1.7 * dtReal);
      const v = ay < 1.0 ? Math.min(4, v0 + 6 * dtReal) : v0 * 0.9;
      pb.y = HC; pb.vy = 0; setUpright(pb, yaw);
      pb.vs = v * Math.cos(yaw); pb.vd = v * Math.sin(yaw);
      if (this.tDyn > 9) { this.redresse = false; this.fadePhase = 1; }
      return;
    }
    this.stopT = arret ? (this.stopT || 0) + dtReal : 0;
    // tout est arrêté : avant le fondu, un gros plan fixe sur la tôle, là où les voitures sont encastrées
    // >>> CARAMBOLAGE l'accident n'est pas fini tant que la réaction en chaîne continue autour de l'épave du joueur ; une fois notre voiture
    // arrêtée depuis quatre secondes, seul un choc certain et tout proche le prolonge encore
    const vive = this.chaineVive(arret && this.stopT > 4.0);
    // <<< CARAMBOLAGE
    // >>> CAMÉRAS notre voiture est arrêtée mais ça tape encore ailleurs : la caméra y va ; le gros plan final attend que tout soit calme
    if (this.cam.gel) this.grosT = (this.grosT || 0) + dtReal;
    if (arret && vive && this.stopT > 0.5 && this.cam.on && !this.cam.temoin && !this.cam.suit && this.cam.since > 1.5 && this.nCuts < 12 && this.cam.ailleurs()) this.nCuts++;
    if (this.grosVu && !this.cam.gel && this.grosT < 1.2 && this.cam.since > 1.2 && (this.nGros || 0) < 2) this.grosVu = false;      // gros plan interrompu aussitôt : il reviendra, une fois
    if (arret && this.stopT > 0.35 && !this.grosVu && this.cam.on && this.slowHold <= 0 && !vive && !this.cam.gel && !this.cam.suit && !(this.cam.temoin && this.cam.since < 1.2)) {
      this.grosT = 0; this.nGros = (this.nGros || 0) + 1;
    // <<< CAMÉRAS
      this.grosVu = true;
      let O = null, best = 4.6;
      for (const b of this.bodies) { const g = Math.hypot(b.s - pb.s, b.d - pb.d); if (g < best && Math.abs(b.y - pb.y) < 1.2) { best = g; O = b; } }
      const R = pb.R, lz = pb.dm.front >= pb.dm.rear ? 1.5 : -1.6;
      const fs = O ? (pb.s + O.s) * 0.5 : pb.s + R[8] * lz, fd = O ? (pb.d + O.d) * 0.5 : pb.d + R[2] * lz;
      if (Math.abs(fd) < 7 && this.cam.gros(fs, fd, pb.y - HC + 0.7)) this.stats.coupes++;
      else if (Math.abs(fd) >= 7 && Math.abs(fd) < 16 && this.cam.travelling(fs, fd, pb.y - HC + 0.7)) this.stats.coupes++;      // CAMÉRAS : épave sortie de la route, travelling depuis le bord de la chaussée
      else { this.grosT = 9; if (this.cam.since > 1.5 && !this.cam.temoin && this.cam.relance()) this.nCuts++; }      // CAMÉRAS : pas de gros plan possible ici, on change au moins d'angle pour finir
    }
    if (!arret) this.grosVu = this.grosVu && this.stopT > 0;
    // >>> CARAMBOLAGE tant que la chaîne continue, pas de fondu (vive, calculé plus haut) ; et le gros plan final a le temps de tourner
    const grosFini = !this.cam.on || (this.grosVu && (this.grosT > 2.5 || (!this.cam.gel && this.grosT >= 1.2))) || (this.stopT > 7 && !this.cam.gel);
    if ((arret && this.stopT > (hs ? 2.7 : 1.3) && this.slowHold <= 0 && !vive && grosFini) || this.tDyn > (vive ? 13 : 11)) { this.fadePhase = 1; this.stopT = 0; }
    // <<< CARAMBOLAGE
  }

  // >>> CARAMBOLAGE
  // La réaction en chaîne continue-t-elle près du joueur ? Un choc sérieux tout récent, une épave qui glisse encore vite,
  // ou une voiture qui arrive sur le tas sans pouvoir s'arrêter.
  // strict : on ne compte plus que ce qui est certain et tout proche (une voiture qui tapera dans la seconde, même en freinant à fond).
  chaineVive(strict) {
    if (this.tReal - (this.tChoc === undefined ? -9 : this.tChoc) < (strict ? 0.9 : 1.4)) return true;
    const pb = this.pb;
    if (!strict) for (const b of this.bodies) if (!b.sleep && Math.abs(b.s - pb.s) < 60 && Math.hypot(b.vs, b.vd) > 5) return true;
    for (const c of this.world.traffic) {
      if (c.body || c.cur < 7 || !(c.ttc < (strict ? 1.1 : 2.2)) || this.tSim - c.obsT > 0.1 || Math.abs(c.s - pb.s) > 90) continue;
      if (!strict) return true;
      const hz = c.obs && (c.obs.body || c.obs), clos = c.cur - (hz && hz.q ? hz.vs * c.dir : 0);
      if (clos > 5 && clos * clos - 17 * c.ttc * clos > 16) return true;
    }
    return false;
  }
  // <<< CARAMBOLAGE

  // >>> CAMÉRAS
  // La caméra devance les chocs. Une voiture arrive sur le tas et ne pourra pas s'arrêter : on coupe sur elle un instant avant qu'elle
  // ne tape, et le ralenti s'installe en rampe juste avant le choc. Même rampe pour le tout premier choc du joueur, encore au volant.
  guette() {
    const C = this.cam, pb = this.pb, w = this.world, p = w.p;
    if (!this.playerDyn) {
      if (p.v < 18 || this.slowHold > 0.1) return;
      // le joueur va percuter l'arrière ou l'avant d'une voiture dans son couloir : le temps commence à ralentir quelques images avant
      for (const c of w.traffic) {
        const g = c.s - p.s, clos = p.v - c.cur * c.dir;
        if (g < 4.9 || g > 16 || Math.abs(c.d - p.d) > 1.25 || clos < 9 || (g - 4.9) / clos > 0.13) continue;
        this.slowHold = 0.2; this.slowTarget = 0.42;
        return;
      }
      return;
    }
    if (!C.on) return;
    let X = null, tb = 1e9, sv = 0;
    for (const c of w.traffic) {
      if (c.body || !(c.ttc < 0.8) || this.tSim - c.obsT > 0.05 || !c.obs || Math.abs(c.s - pb.s) > 75) continue;
      const hz = c.obs.body || c.obs;
      if (!hz.q) continue;                                   // ce qu'il a devant lui doit être une épave, ou notre voiture
      const clos = c.cur - hz.vs * c.dir;
      // il ne s'arrêtera pas : même en freinant à fond il arrive à plus de 25 km/h
      if (clos < 9 || clos * clos - 18 * c.ttc * clos < 49) continue;
      if (c.ttc < tb) { tb = c.ttc; X = c; sv = clos; }
    }
    if (!X) return;
    const hz = X.obs.body || X.obs, T = C.temoin, reel = tb / Math.max(this.ts, 0.15);
    // rampe d'entrée du ralenti : à un cinquième de seconde du choc, si c'est ce choc-là que la caméra regarde
    const regarde = T ? (T.A === X || T.B === X || (T.A.body || T.A) === hz || (T.B.body || T.B) === hz) : (hz === pb || Math.hypot(hz.s - pb.s, hz.d - pb.d) < 9);
    if (regarde && reel < 0.22 && this.slowHold < 0.3 && this.slowRun < 6.5) { this.slowHold = 0.3; this.slowTarget = 0.36; }
    // coupe en avance : entre une demi-seconde et une seconde avant le choc
    if (reel < 0.4 || reel > 1.0 || C.since < 1.4 || this.nCuts >= 12 || this.tReal - (this.tAvant || -9) < 2.0) return;
    if ((T && T.avant && !T.choc) || (C.suit && C.suit.on && C.suit.t < 0.7) || Math.abs(hz.d) > 8) return;
    if (C.devancer(X, hz, tb)) { this.nCuts++; this.stats.coupes++; this.stats.anticipes = (this.stats.anticipes || 0) + 1; this.tAvant = this.tReal; }
  }
  // <<< CAMÉRAS

  // Remet la voiture du joueur sur ses roues, dans une file libre.
  replace() {
    const w = this.world, p = w.p, pb = this.pb;
    let s = Number.isFinite(pb.s) ? pb.s : p.s, d = 1.95;
    if (!Number.isFinite(s)) s = 40;
    let ok = false;
    for (let t = 0; t < 14 && !ok; t++) {
      for (const dd of [Math.abs(pb.d - 5.45) < Math.abs(pb.d - 1.95) ? 5.45 : 1.95, 1.95, 5.45]) {
        if (this.laneFree2(s, dd, 9) && this.laneFree2(s + 17, dd, 9)) { d = dd; ok = true; break; }
      }
      if (!ok) s += 10;
    }
    this.playerDyn = false; this.stats.remises++;
    p.s = s; p.d = d; p.yaw = 0; p.v = 9; p.steer = 0; p.roll = 0; p.pitch = 0; p.brake = 0; p.acc = 0;
    Object.assign(pb, { s, d, y: HC, vs: 9, vd: 0, vy: 0, sleep: false, still: 0, air: false, wasAir: false, vyMin: 0, smoke: 0, crF: 0, crR: 0, dig: 0, free: false, flipped: false, dm: mkDamage() });
    setUpright(pb, 0);
    pb.wPrev.fill(NaN); pb.lkX = NaN; pb.wOff.fill(0); pb.hors = false;
    this.tDyn = 0; this.calm = 0; this.stopT = 0; this.redresse = false; this.hs = false; this.grosVu = false;
    this.nGros = 0;      // CAMÉRAS
    pb.gele = false; pb.nDes = 0;      // CARAMBOLAGE
    this.cam.stop();
    // la fumée du crash se dissipe vite pour que la voiture reparte dans un air dégagé
    { const P = this.P; for (let i = 0; i < P.n; i++) if (P.kind[i] === 3) { const k = Math.min(1, 0.55 / Math.max(P.life[i], 1e-3)); P.life[i] *= k; P.max[i] *= k; } }
  }
  laneFree2(s, d, range) {
    for (const c of this.world.traffic) if (Math.abs(c.s - s) < range && Math.abs(c.d - d) < 2.2) return false;
    for (const b of this.bodies) if (Math.abs(b.s - s) < range && Math.abs(b.d - d) < 2.6) return false;
    return true;
  }

  // ---------- caméra ----------
  camera(pos, f) { return this.cam.on ? this.cam.out() : null; }

  // ---------- liste des voitures à dessiner ----------
  collect(autres) {
    if (!this.bodies.length) return;
    let map = null;
    for (const c of this.world.traffic) if (c.body) { if (!map) map = new Map(); map.set(c.s, c); }
    if (map) for (const e of autres) { const c = map.get(e.s); if (c && c.d === e.d) e.body = c.body; }
    for (const b of this.bodies) if (b.parkK !== null) autres.push({ s: b.s, d: b.d, dir: -1, wheel: b.wheel, v: 0, paint: b.paint, shape: b.shape, body: b });
  }
  decorate(entry, c, road) {
    const X = c.body;
    if (!X) return;
    entry.heading = road.th + X.yaw; entry.roll = 0; entry.pitch = 0; entry.yawRel = X.yaw; entry.body = X; entry.dynPos = true;
  }
  decorateHero(entry, road) {
    const X = this.pb;
    entry.body = X;
    // en plan rapproché, la voiture du joueur se passe de son ombre portée sur elle-même (quatorze évaluations par pixel)
    if (this.cam.on) entry.hero = 0.45;
    if (!this.playerDyn) return;
    entry.heading = road.th + X.yaw; entry.roll = 0; entry.pitch = 0; entry.yawRel = X.yaw; entry.brake = 1; entry.steer = 0; entry.dynPos = true;
  }
  // Position et orientation complètes d'une épave dans le repère de rendu (pour tout rendu, tracé au rayon ou maillage).
  // out.pos : origine de la voiture (au sol sous le centre) ; out.rot : matrice 3×3 en colonnes (droite, haut, avant).
  pose(X, out) {
    const a = this.toWorld(X.s, X.d, this._b), w = this.world, R = X.R, M = out.rot;
    const ct = Math.cos(a.th), st = Math.sin(a.th);
    for (let i = 0; i < 3; i++) { const ax = R[i], ay = R[3 + i], az = R[6 + i]; M[i * 3] = ct * ax + st * az; M[i * 3 + 1] = ay; M[i * 3 + 2] = -st * ax + ct * az; }
    const lift = Math.max(0, -lowest(X, w));
    out.pos[0] = a.x - w.origin.x - M[3] * HC; out.pos[1] = X.y + lift - M[4] * HC; out.pos[2] = a.z - w.origin.z - M[5] * HC;
    return out;
  }
  // Dégâts d'une voiture, prêts pour un shader : voir mkDamage() pour le sens de chaque champ.
  damageOf(X) {
    const dm = X.dm, o = this._dmg || (this._dmg = { dents: new Float32Array(16), spread: new Float32Array(4), crush: new Float32Array(4), crush2: new Float32Array(4), wheels: new Float32Array(4), flags: new Float32Array(4), flags2: new Float32Array(4) });
    for (let i = 0; i < 4; i++) {
      const d = dm.dents[i];
      o.dents[i * 4] = d ? d.x : 0; o.dents[i * 4 + 1] = d ? d.y : 0; o.dents[i * 4 + 2] = d ? d.z : 0; o.dents[i * 4 + 3] = d ? d.w : 0;
      o.spread[i] = d ? 1 / d.r : 1; o.wheels[i] = dm.wheels[i];
    }
    o.crush[0] = dm.front; o.crush[1] = dm.rear; o.crush[2] = dm.fBias; o.crush[3] = dm.rBias;
    o.crush2[0] = dm.roof; o.crush2[1] = dm.hood; o.crush2[2] = dm.trunk; o.crush2[3] = 0;
    o.flags[0] = dm.bumpR; o.flags[1] = dm.glass; o.flags[2] = dm.lamps; o.flags[3] = dm.bumpF;
    // feux de détresse : une épave qui n'est pas celle du joueur clignote une fois arrêtée ou presque
    const haz = X !== this.pb && X.kind !== 'garee' && X.age > 1.0 && X.upY > 0.3 ? (Math.floor(this.tSim * 2.6 + X.id * 0.37) % 2 ? 1 : 0.02) : 0;
    o.flags2[0] = haz; o.flags2[1] = dm.hangF; o.flags2[2] = dm.hangR; o.flags2[3] = 0;
    const P = dm.parts;
    if (!o.parts) { o.parts = new Float32Array(4); o.parts2 = new Float32Array(4); o.roues = new Float32Array(4); }
    o.parts[0] = P.hood; o.parts[1] = P.trunk; o.parts[2] = P.doors[0]; o.parts[3] = P.doors[1];
    o.parts2[0] = P.mirrors[0]; o.parts2[1] = P.mirrors[1]; o.parts2[2] = 0; o.parts2[3] = 0;
    for (let i = 0; i < 4; i++) o.roues[i] = P.wheels[i];
    return o;
  }
  carUniforms(prog, c) {
    const X = c.body;
    if (X && c.dynPos) {
      const o = this.pose(X, this._pose || (this._pose = { pos: [0, 0, 0], rot: this._m9 }));
      prog.set('uCarRot', o.rot);
      prog.set('uCarPos', o.pos[0], o.pos[1], o.pos[2]);
    }
    if (!X || !(X.dm.any || (X !== this.pb && X.age > 1.0))) { prog.set('uDmgOn', 0); return; }
    const o = this.damageOf(X), D = o.dents;
    prog.set('uDmgOn', 1);
    prog.set('uDmgA', D[0], D[1], D[2], D[3]); prog.set('uDmgB', D[4], D[5], D[6], D[7]);
    prog.set('uDmgC', D[8], D[9], D[10], D[11]); prog.set('uDmgD', D[12], D[13], D[14], D[15]);
    prog.set('uDmgR', o.spread[0], o.spread[1], o.spread[2], o.spread[3]);
    prog.set('uCrush', o.crush[0], o.crush[1], o.crush[2], o.crush[3]);
    prog.set('uCrush2', o.crush2[0], o.crush2[1], o.crush2[2], o.crush2[3]);
    prog.set('uWheel', o.wheels[0], o.wheels[1], o.wheels[2], o.wheels[3]);
    prog.set('uCrashC', o.flags[0], o.flags[1], o.flags[2], o.flags[3]);
    prog.set('uCrashD', o.flags2[0], o.flags2[1], o.flags2[2], o.flags2[3]);
    prog.set('uParts', o.parts[0], o.parts[1], o.parts[2], o.parts[3]);
    prog.set('uParts2', o.parts2[0], o.parts2[1], o.parts2[2], o.parts2[3]);
    prog.set('uWheelOff', o.roues[0], o.roues[1], o.roues[2], o.roues[3]);
  }

  // ---------- rendu des effets ----------
  initGL() {
    const gl = this.gl;
    this.pFx = new Program(gl, FX_VS, FX_FS, 'effets de crash');
    this.pSk = new Program(gl, SKID_VS, SKID_FS, 'traces de pneus');
    this.pDb = new Program(gl, DEB_VS, DEB_FS, 'pièces détachées');
    const quad = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
    const mk = (stride, n) => {
      const va = gl.createVertexArray();
      gl.bindVertexArray(va);
      const qb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, qb); gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      const ib = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
      for (let i = 0; i < n; i++) { gl.enableVertexAttribArray(1 + i); gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, stride * 4, i * 16); gl.vertexAttribDivisor(1 + i, 1); }
      gl.bindVertexArray(null);
      return { va, ib };
    };
    this.fxVao = mk(PSTR, 3);
    this.skVao = mk(8, 2);
    // cube : 6 faces, position et normale
    const cv = [];
    const F = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const n of F) {
      const u = n[0] ? [0, 1, 0] : [1, 0, 0], v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) cv.push(n[0] + u[0] * a + v[0] * b, n[1] + u[1] * a + v[1] * b, n[2] + u[2] * a + v[2] * b, n[0], n[1], n[2]);
    }
    const va = gl.createVertexArray();
    gl.bindVertexArray(va);
    const cb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cv), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(2 + i); gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, DSTR * 4, i * 16); gl.vertexAttribDivisor(2 + i, 1); }
    gl.bindVertexArray(null);
    this.dbVao = { va, ib };
    // roue : un vrai cylindre d'axe x (24 pans), flancs et bande de roulement
    const wv = [], NS = 24;
    for (let i = 0; i < NS; i++) {
      const a0 = i / NS * 6.2831853, a1 = (i + 1) / NS * 6.2831853, c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      wv.push(-1, c0, s0, 0, c0, s0, 1, c0, s0, 0, c0, s0, 1, c1, s1, 0, c1, s1, -1, c0, s0, 0, c0, s0, 1, c1, s1, 0, c1, s1, -1, c1, s1, 0, c1, s1);
      for (const sx of [1, -1]) wv.push(sx, 0, 0, sx, 0, 0, sx, c0, s0, sx, 0, 0, sx, c1, s1, sx, 0, 0);
    }
    this.whN = wv.length / 6;
    const va2 = gl.createVertexArray();
    gl.bindVertexArray(va2);
    const wb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, wb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(wv), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    const ib2 = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ib2); gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(2 + i); gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, DSTR * 4, i * 16); gl.vertexAttribDivisor(2 + i, 1); }
    gl.bindVertexArray(null);
    this.whVao = { va: va2, ib: ib2 };
    this.dcp = null; this.softOk = true;
  }
  // Copie de la profondeur de la scène dans une texture : la fumée s'y fond au lieu de couper net les carrosseries.
  depthCopy() {
    const gl = this.gl;
    if (!this.softOk) return null;
    const fb = gl.getParameter(gl.FRAMEBUFFER_BINDING), vp = gl.getParameter(gl.VIEWPORT), w = vp[2], h = vp[3];
    let S = this.dcp;
    if (!S || S.w !== w || S.h !== h) {
      if (S) { gl.deleteTexture(S.tex); gl.deleteFramebuffer(S.fb); }
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const f2 = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f2);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      S = this.dcp = { tex, fb: f2, w, h };
      if (!ok) { this.softOk = false; return null; }
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, S.fb);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    if (!this.softChecked) { this.softChecked = true; if (gl.getError() !== gl.NO_ERROR) { this.softOk = false; return null; } }
    return S;
  }
  draw(setCommon) {
    const gl = this.gl, P = this.P, D = this.D;
    if (!P.n && !this.nSk && !D.n) return;
    const ox = this.world.origin.x, oz = this.world.origin.z;
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS);
    if (this.nSk) {
      const S = this.sk, B = this.skBuf;
      for (let i = 0; i < this.nSk; i++) {
        const k = i * 8, o = i * 8;
        B[o] = S[k] - ox; B[o + 1] = S[k + 1] - oz; B[o + 2] = S[k + 2] - ox; B[o + 3] = S[k + 3] - oz; B[o + 4] = S[k + 4]; B[o + 5] = S[k + 5]; B[o + 6] = S[k + 7] + 0.016; B[o + 7] = S[k + 6];
      }
      gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2);
      setCommon(this.pSk);
      gl.bindVertexArray(this.skVao.va);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.skVao.ib); gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, this.nSk * 8), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, this.nSk);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    if (D.n) {
      // deux passes sur le même tampon : les boîtes, puis les roues (cylindres)
      const B = this.dbBuf;
      gl.disable(gl.BLEND); gl.depthMask(true);
      let pret = false;
      for (let pass = 0; pass < 2; pass++) {
        let n = 0;
        for (let i = 0; i < D.n; i++) {
          if ((D.kind[i] === 1) !== (pass === 1) || (D.hero[i] && this.piecesJoueurAilleurs)) continue;
          const o = n++ * DSTR, a = this.toWorld(D.s[i], D.d[i], this._b), c1 = Math.cos(a.th * 0.5), s1 = Math.sin(a.th * 0.5);
          const qw = D.q[i * 4], qx = D.q[i * 4 + 1], qy = D.q[i * 4 + 2], qz = D.q[i * 4 + 3];
          B[o] = a.x - ox; B[o + 1] = D.y[i]; B[o + 2] = a.z - oz; B[o + 3] = D.h[i * 3];
          B[o + 4] = c1 * qx + s1 * qz; B[o + 5] = c1 * qy + s1 * qw; B[o + 6] = c1 * qz - s1 * qx; B[o + 7] = c1 * qw - s1 * qy;
          B[o + 8] = D.col[i * 4]; B[o + 9] = D.col[i * 4 + 1]; B[o + 10] = D.col[i * 4 + 2]; B[o + 11] = D.col[i * 4 + 3];
          B[o + 12] = D.h[i * 3 + 1]; B[o + 13] = D.h[i * 3 + 2]; B[o + 14] = D.kind[i]; B[o + 15] = 0;
        }
        if (!n) continue;
        if (!pret) { setCommon(this.pDb); pret = true; }
        const V = pass ? this.whVao : this.dbVao;
        gl.bindVertexArray(V.va);
        gl.bindBuffer(gl.ARRAY_BUFFER, V.ib); gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, n * DSTR), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, pass ? this.whN : 36, n);
      }
    }
    if (P.n) {
      const B = this.fxBuf;
      let soft = null, bound = false;
      // trois groupes : verre (opaque), fumée, étincelles
      for (let grp = 0; grp < 3; grp++) {
        let n = 0;
        for (let i = 0; i < P.n; i++) {
          const k = P.kind[i];
          if ((grp === 0 && k !== 1) || (grp === 1 && k !== 3) || (grp === 2 && k !== 0)) continue;
          const o = n++ * PSTR, lf = P.life[i] / P.max[i];
          B[o] = P.x[i] - ox; B[o + 1] = P.y[i]; B[o + 2] = P.z[i] - oz; B[o + 3] = P.size[i];
          B[o + 4] = P.r[i]; B[o + 5] = P.g[i]; B[o + 6] = P.b[i];
          B[o + 7] = k === 3 ? P.a[i] * Math.min(1, lf * 2.2) * Math.min(1, (1 - lf) * 9 + 0.15) : k === 0 ? Math.min(1, lf * 3) : P.a[i];
          if (k === 0) { B[o + 8] = P.vx[i] * 0.030; B[o + 9] = P.vy[i] * 0.030; B[o + 10] = P.vz[i] * 0.030; } else { B[o + 8] = P.rot[i]; B[o + 9] = P.hits[i] > 200 ? Math.min(1, P.life[i]) : 1; B[o + 10] = 0; }
          B[o + 11] = k;
        }
        if (!n) continue;
        if (grp === 1 && !soft) soft = this.depthCopy();
        if (!bound) { setCommon(this.pFx); gl.bindVertexArray(this.fxVao.va); gl.bindBuffer(gl.ARRAY_BUFFER, this.fxVao.ib); bound = true; }
        // >>> CAMÉRAS pendant un plan de crash la fumée est plus légère, et s'efface de plus loin devant l'objectif : on voit la tôle à travers
        if (grp === 1) this.pFx.set('uFum', this.cam.on ? 0.66 : 1, this.cam.on ? 2.0 : 1.2, this.cam.on ? 7.5 : 5.5);
        // <<< CAMÉRAS
        if (grp === 1 && soft) {
          gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, soft.tex);
          this.pFx.set('uDepth', 7); this.pFx.set('uSoft', 1 / soft.w, 1 / soft.h, 1);
        } else this.pFx.set('uSoft', 1, 1, 0);
        if (grp === 0) { gl.disable(gl.BLEND); gl.depthMask(true); }
        else if (grp === 1) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false); }
        else { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); gl.depthMask(false); }
        gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, n * PSTR), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, n);
      }
      if (soft) { gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); }
    }
    gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
  }

  // ---------- son : tout est synthétisé ----------
  audio() {
    const snd = this.sound, ctx = snd && snd.ctx;
    if (!ctx || ctx.state !== 'running' || !snd.master) return null;
    if (!this.nb) {
      this.nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = this.nb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return ctx;
  }
  // Sons continus : tôle qui racle, pneus qui crissent, vapeur qui siffle. Leur volume suit ce qui se passe à l'image.
  sounds(dt) {
    const k = Math.exp(-dt * 7);
    if (this.sound && this.sound.event) {                                           // SONS : les boucles enregistrées suivent ces niveaux
      this.sound.grind = this.scrapeLvl; this.sound.skid = this.skidLvl; this.sound.steam = this.steamLvl;
      this.scrapeLvl *= k; this.skidLvl *= k;
      return;
    }
    const ctx = this.audio();
    if (ctx) {
      if (!this.loops) {
        const mk = (type, f, q, rate) => {
          const s = ctx.createBufferSource(); s.buffer = this.nb; s.loop = true; s.playbackRate.value = rate;
          const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q;
          const g = ctx.createGain(); g.gain.value = 0;
          s.connect(b); b.connect(g); g.connect(this.sound.master); s.start();
          return { s, b, g, f };
        };
        this.loops = { racle: mk('bandpass', 1900, 1.6, 1.3), racle2: mk('bandpass', 420, 2.2, 0.7), crisse: mk('bandpass', 1150, 9, 1.0), vapeur: mk('highpass', 4200, 0.7, 1.6) };
        // le crissement : un bruit étroit, modulé pour vibrer comme une gomme qui broute
        const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 31; lg.gain.value = 140; lfo.connect(lg); lg.connect(this.loops.crisse.b.frequency); lfo.start();
      }
      const t = ctx.currentTime, L = this.loops, q = 0.5 + 0.5 * this.ts;
      L.racle.g.gain.setTargetAtTime(0.16 * this.scrapeLvl, t, 0.04); L.racle2.g.gain.setTargetAtTime(0.20 * this.scrapeLvl, t, 0.04);
      L.crisse.g.gain.setTargetAtTime(0.11 * this.skidLvl, t, 0.05); L.vapeur.g.gain.setTargetAtTime(0.035 * this.steamLvl, t, 0.2);
      L.racle.b.frequency.setTargetAtTime(L.racle.f * q, t, 0.05); L.racle2.b.frequency.setTargetAtTime(L.racle2.f * q, t, 0.05); L.crisse.b.frequency.setTargetAtTime(L.crisse.f * q, t, 0.05);
    }
    this.scrapeLvl *= k; this.skidLvl *= k;
  }
  // Un choc, en couches : coup sourd, tôle qui se froisse par à-coups, résonance du métal, pluie de verre. Étiré et grave pendant le ralenti.
  noise(kind, k) {
    if (this.sound && this.sound.event) { this.sound.event(kind, k); return; }      // SONS : vrais bruitages
    const ctx = this.audio();
    if (!ctx) return;
    const snd = this.sound, t = ctx.currentTime;
    if (t - this.sndT < 0.05) return;
    this.sndT = t;
    const q = 0.55 + 0.45 * this.ts, st = 1 / q;
    const src = (rate) => { const s = ctx.createBufferSource(); s.buffer = this.nb; s.playbackRate.value = rate * q; s.loop = true; return s; };
    const env = (g0, t0, dur) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(g0, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur * st); g.connect(snd.master); return g; };
    const band = (type, f, qq) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f * q; b.Q.value = qq; return b; };
    // coup sourd
    const s1 = src(0.5), lp = band('lowpass', 180, 0.7), g1 = env(1.5 * k, t, 0.9 + k * 0.7);
    s1.connect(lp); lp.connect(g1); s1.start(t); s1.stop(t + 3 * st);
    const sub = ctx.createOscillator(); sub.type = 'sine';
    sub.frequency.setValueAtTime(84 * q, t); sub.frequency.exponentialRampToValueAtTime(28 * q, t + 1.3 * st);
    const gs = env(0.75 * k, t, 1.5); sub.connect(gs); sub.start(t); sub.stop(t + 2.5 * st);
    // tôle froissée : une rafale de courts à-coups, de plus en plus espacés
    const ng = Math.floor(4 + k * 10);
    let tg = t + 0.01;
    for (let i = 0; i < ng; i++) {
      const s = src(0.7 + Math.random() * 0.9), b = band('bandpass', 500 + Math.random() * 1900, 1.2 + Math.random() * 2), g = env((0.30 + Math.random() * 0.35) * k, tg, 0.05 + Math.random() * 0.09);
      s.connect(b); b.connect(g); s.start(tg); s.stop(tg + 0.4 * st);
      tg += (0.012 + Math.random() * 0.05 * (1 + i * 0.35)) * st;
    }
    // résonance métallique
    for (const f of [96, 173, 311, 540]) {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f * q * (0.95 + Math.random() * 0.1), t);
      o.frequency.exponentialRampToValueAtTime(f * q * 0.55, t + 1.4 * st);
      const g = env(0.13 * k, t, 0.9 + Math.random() * 0.8);
      o.connect(g); o.start(t); o.stop(t + 3 * st);
    }
    // verre : un souffle aigu puis des tintements qui s'égrènent
    if (k > 0.3 && this.tReal - (this.tGlass || -9) < 0.3) {
      const s3 = src(1.8), hp = band('highpass', 5200, 0.8), g3 = env(0.22 * k, t + 0.02, 0.35);
      s3.connect(hp); hp.connect(g3); s3.start(t); s3.stop(t + 1.2 * st);
      for (let i = 0; i < 18; i++) {
        const t0 = t + (0.05 + Math.random() * 1.1) * st, o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'triangle'; o.frequency.value = (2600 + Math.random() * 4600) * q;
        g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.045 * k, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0006, t0 + 0.09 + Math.random() * 0.1);
        o.connect(g); g.connect(snd.master); o.start(t0); o.stop(t0 + 0.3);
      }
    }
  }

  // Pour les pilotes d'essai : la file (1,95 ou 5,45) où la prochaine voiture plus lente est la plus loin, avec un peu d'inertie.
  voieLibre(sMax) {
    const w = this.world, p = w.p;
    let g0 = 1e9, g1 = 1e9;
    for (const c of w.traffic) {
      if (c.dir <= 0 || c.s < p.s - 4 || c.s > Math.min(sMax, p.s + 140) || c.cur > p.v - 1) continue;
      const g = c.s - p.s;
      if (c.d < 3.7) g0 = Math.min(g0, g); else g1 = Math.min(g1, g);
    }
    const cur = this.botVoie || (p.d > 3.7 ? 5.45 : 1.95), gc = cur < 3.7 ? g0 : g1, go = cur < 3.7 ? g1 : g0;
    if (go > gc + 12 && gc < 75) this.botVoie = cur < 3.7 ? 5.45 : 1.95; else this.botVoie = cur;
    return this.botVoie;
  }

  // ---------- pilotes d'essai : ?crashbot=rear|side|parked|head|clumsy ----------
  botInput(dt) {
    const w = this.world, p = w.p;
    if (this.playerDyn || this.fadePhase) { window.__input = { steer: 0, gas: 0, brake: 0 }; return; }
    const to = (d, k = 0.30) => clamp((d - p.d) * k - p.yaw * 3.0, -1, 1);
    let steer = 0, gas = 1, brake = 0;
    let T = null;
    for (const c of w.traffic) if (c.dir > 0 && !c.body && c.s > p.s + 5.5 && (!T || c.s < T.s)) T = c;
    if (this.bot === 'rear') steer = T ? to(T.d) : 0;
    else if (this.bot === 'head') steer = to(-1.95);
    else if (this.bot === 'parked') steer = to(-6.25, 0.34);
    else if (this.bot === 'feu') {
      // percussion dans la file arrêtée au feu : l'horloge du carrefour est réglée pour qu'il passe au rouge au départ, la file a le temps de se former
      const j = Math.max(1, Math.ceil((p.s + 12) / JCT));
      if (!this.botSet) { this.botSet = true; w.tFeu += ((14.3 - (w.tFeu + j * 7.3)) % 26 + 26) % 26; }
      // on laisse la file se former, puis à fond : on se faufile dans la file la plus dégagée, et on vise la dernière voiture arrêtée
      let Q = null;
      for (const c of w.traffic) if (c.dir > 0 && !c.body && c.s > p.s + 5.5 && c.s < j * JCT && c.cur < 3 && c.s > j * JCT - 130 && (!Q || c.s < Q.s)) Q = c;
      if (this.tSim < 4.8 && j * JCT - p.s > 150) { gas = 0; brake = p.v > 1 ? 1 : 0; steer = to(this.botLane || (this.botLane = 1.95)); }
      else steer = Q && Q.s - p.s < 120 ? to(Q.d + (this.botOff || (this.botOff = (this.rnd() - 0.5) * 1.2)), 0.5) : to(this.voieLibre(j * JCT - 125), 0.55);
    } else if (this.bot === 'croix') {
      // choc de côté au carrefour : on grille le feu pendant que la rue transversale passe, en visant une voiture qui traverse
      const j = Math.max(1, Math.ceil((p.s + 6) / JCT)), S = j * JCT;
      if (!this.botSet) { this.botSet = true; w.tFeu += ((15.5 - (w.tFeu + j * 7.3)) % 26 + 26) % 26; }
      // la file la plus dégagée, sans voiture arrêtée à la ligne ; si les deux sont prises, la voie d'en face sur les soixante derniers mètres
      if (!this.botX) {
        let l0 = true, l1 = true;
        for (const c of w.traffic) if (!c.body && c.dir > 0 && c.s > p.s + 3 && c.s < S && c.cur < 4 && c.s > S - 110) { if (c.d < 3.5) l0 = false; else l1 = false; }
        const v = this.voieLibre(S);
        this.botLane = (v < 3.5 ? l0 : l1) ? v : l0 ? 1.95 : l1 ? 5.45 : (S - p.s < 60 ? -1.95 : v);
      }
      steer = to(this.botLane, 0.5);
      // essai seulement : à deux secondes du carrefour, la voiture qui traverse la plus proche est calée pour passer devant nous à l'arrivée
      gas = 1;
      const tp = (S - p.s) / Math.max(p.v, 5);
      if (!this.botX && tp < 2.0 && tp > 1.2) {
        let X = null, best = 1e9;
        for (const c of w.cross) { if (c.body || c.j !== j || c.cur < 4) continue; const e = Math.abs(p.d - c.dir * c.cur * tp - c.d); if (e < best) { best = e; X = c; } }
        if (X) { X.d = this.botLane - X.dir * X.cur * ((X.s - 2.5 - p.s) / Math.max(p.v, 5)); this.botX = X; }
      }
    } else if (this.bot === 'side') {
      let S = null;
      for (const c of w.traffic) if (c.dir > 0 && !c.body && c.s > p.s - 1.5 && (!S || c.s < S.s)) S = c;
      if (S) {
        const other = S.d > 3.5 ? 1.95 : 5.45, gap = S.s - p.s, dv = p.v - S.cur;
        if (gap > 4.2) { steer = to(other); const want = S.cur + clamp((gap - 3.2) * 0.9, 0.8, 30); gas = p.v < want ? 1 : 0; brake = p.v > want + 2 ? 0.6 : 0; }
        else { steer = Math.sign(S.d - p.d) || 1; gas = dv < 2.5 ? 1 : 0; brake = dv > 5 ? 0.5 : 0; }
      }
    } else {
      this.botT -= dt;
      if (this.botT <= 0) { this.botT = 1.0 + this.rnd() * 2.4; this.botD = -6.3 + this.rnd() * 12.6; this.botGas = this.rnd() < 0.85 ? 1 : 0; }
      steer = to(this.botD, 0.4); gas = this.botGas;
    }
    window.__input = { steer, gas, brake };
  }
}
