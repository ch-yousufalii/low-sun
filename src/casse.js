// Rouler partout et tout casser (mode crash).
// - La voiture du joueur quitte la chaussée : trottoir, promenade, plage, eau, jetées. Elle suit le sol (hauteur, tangage, roulis),
//   saute les bordures et le muret, s'enlise dans l'eau, bute contre les façades et les garde-corps.
// - Chaque objet du décor est un groupe de boîtes sous une clé stable (world.objet) : percuté, il quitte le décor pour de bon,
//   ses morceaux volent avec une vraie trajectoire, un son part, des points tombent. Les palmiers basculent et restent couchés.
// - Les passants percutés sont confiés à world.projeter. Le rez-de-chaussée des immeubles casse : vitrines, murs éventrés, auvents.
// Tout vit dans le repère de la route (abscisse s, écart d, hauteur y). Les fichiers existants n'appellent ce module que par des blocs « CASSE ».
import { Program } from './glx.js';
import { MORCEAU_VS, MORCEAU_FS, GRAIN_VS, GRAIN_FS, ORNIERE_VS, ORNIERE_FS } from './sh_casse.js';
import { palmMesh } from './meshes.js';
import { jctDist } from './world.js';
import { HC } from './crash_phys.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const G = 9.81;
const DL = 2.30, DW = 0.92;                                   // demi-longueur et demi-largeur de la voiture
const ROUES = [[-0.83, 1.40], [0.83, 1.40], [-0.83, -1.42], [0.83, -1.42]];      // AVG, AVD, ARG, ARD (droite, avant)
const CONTACT = [[0, DL], [-DW, DL - 0.25], [DW, DL - 0.25], [-DW, -DL + 0.3], [DW, -DL + 0.3], [-DW, 0], [DW, 0]];
const V_SAUT = 19;                                            // vitesse à partir de laquelle on saute le muret de la promenade
const MURET_HAUT = 0.54;                                      // dessus du muret
const MAXM = 460, MSTR = 20, MAXG = 1500, GSTR = 16, MAXO = 640, MAXCHUS = 28;
const SABLE = [0.52, 0.44, 0.365], MOUILLE = [0.30, 0.25, 0.20];

// Barème. pts : points ; nom : libellé affiché ; m : masse (kg), un objet de 300 kg ou plus freine et abîme la voiture ;
// vMin : en dessous de cette vitesse l'objet résiste ; perte : part de vitesse perdue ; mat : matière (éclats et bruit).
const TYPES = {
  palmier:      { id: 1,  nom: 'Palm tree',       pts: 400, m: 900, vMin: 7,   perte: 0.14, mat: 'bois' },
  lampadaire:   { id: 2,  nom: 'Street lamp',     pts: 300, m: 320, vMin: 5,   perte: 0.08, mat: 'metal', elec: 1 },
  lampe:        { id: 3,  nom: 'Lamp post',       pts: 200, m: 120, vMin: 3,   perte: 0.04, mat: 'metal', elec: 1 },
  banc:         { id: 4,  nom: 'Bench',           pts: 150, m: 60,  vMin: 2,   perte: 0.02, mat: 'bois' },
  corbeille:    { id: 5,  nom: 'Trash bin',       pts: 80,  m: 20,  vMin: 1,   perte: 0.01, mat: 'metal' },
  jardiniere:   { id: 6,  nom: 'Planter',         pts: 120, m: 140, vMin: 3,   perte: 0.03, mat: 'pierre' },
  parasol:      { id: 7,  nom: 'Parasol',         pts: 100, m: 8,   vMin: 1,   perte: 0.005, mat: 'toile' },
  parasolT:     { id: 8,  nom: 'Parasol',         pts: 100, m: 12,  vMin: 1,   perte: 0.005, mat: 'toile' },
  transat:      { id: 9,  nom: 'Sunbed',          pts: 60,  m: 10,  vMin: 1,   perte: 0.005, mat: 'toile' },
  serviette:    { id: 10, nom: 'Towel',           pts: 20,  m: 1,   vMin: 3,   perte: 0,    mat: 'toile' },
  table:        { id: 11, nom: 'Table',           pts: 80,  m: 25,  vMin: 1,   perte: 0.01, mat: 'bois' },
  chaise:       { id: 12, nom: 'Chair',           pts: 40,  m: 6,   vMin: 1,   perte: 0.004, mat: 'bois' },
  bac:          { id: 13, nom: 'Planter',         pts: 120, m: 150, vMin: 3,   perte: 0.03, mat: 'plante' },
  muretJ:       { id: 14, nom: 'Garden wall',     pts: 150, m: 260, vMin: 4,   perte: 0.05, mat: 'pierre' },
  haie:         { id: 15, nom: 'Hedge',           pts: 60,  m: 40,  vMin: 1,   perte: 0.01, mat: 'plante' },
  parcmetre:    { id: 16, nom: 'Parking meter',   pts: 120, m: 35,  vMin: 2,   perte: 0.01, mat: 'metal' },
  borne:        { id: 17, nom: 'Fire hydrant',    pts: 350, m: 300, vMin: 4,   perte: 0.06, mat: 'metal', geyser: 1 },
  feu:          { id: 18, nom: 'Traffic light',   pts: 500, m: 380, vMin: 6,   perte: 0.10, mat: 'metal', elec: 1 },
  abribus:      { id: 19, nom: 'Bus shelter',     pts: 600, m: 450, vMin: 2.5, perte: 0.12, mat: 'verre' },
  boiteLettres: { id: 20, nom: 'Mailbox',         pts: 180, m: 90,  vMin: 2,   perte: 0.03, mat: 'metal' },
  poste:        { id: 21, nom: 'Lifeguard tower', pts: 700, m: 700, vMin: 2.5, perte: 0.16, mat: 'bois' },
  kiosque:      { id: 22, nom: 'Kiosk',           pts: 800, m: 800, vMin: 2.5, perte: 0.18, mat: 'bois' },
  planches:     { id: 23, nom: 'Surfboards',      pts: 300, m: 70,  vMin: 2,   perte: 0.02, mat: 'bois' },
  mat:          { id: 24, nom: 'Flagpole',        pts: 150, m: 40,  vMin: 2,   perte: 0.02, mat: 'metal' },
  volley:       { id: 25, nom: 'Volleyball net',  pts: 250, m: 30,  vMin: 2,   perte: 0.02, mat: 'toile' },
  catamaran:    { id: 26, nom: 'Catamaran',       pts: 700, m: 350, vMin: 2.5, perte: 0.12, mat: 'bois' },
  bar:          { id: 27, nom: 'Beach bar',       pts: 900, m: 900, vMin: 2.5, perte: 0.20, mat: 'bois' },
  guirlande:    { id: 28, nom: 'String lights',   pts: 50,  m: 1,   vMin: 0,   perte: 0,    mat: 'verre', elec: 1 },
  // rez-de-chaussée des immeubles : le bâtiment lui-même sert de mur, ce qui y est accroché tombe quand on percute la façade
  immeuble:     { id: 30, nom: '',                pts: 0,   m: 1e6, mur: 1, mat: 'pierre' },
  marquise:     { id: 31, nom: 'Canopy',          pts: 200, m: 200, accroche: 1, mat: 'pierre' },
  auvent:       { id: 32, nom: 'Awning',          pts: 150, m: 30,  accroche: 1, mat: 'toile' },
  auventT:      { id: 33, nom: 'Awning',          pts: 150, m: 30,  accroche: 1, mat: 'toile' },
  neon:         { id: 34, nom: 'Neon sign',       pts: 250, m: 20,  accroche: 1, mat: 'verre', elec: 1 },
  enseigne:     { id: 35, nom: 'Shop sign',       pts: 200, m: 20,  accroche: 1, mat: 'verre', elec: 1 },
};
const VITRINE = { pts: 500, nom: 'Storefront' }, EVENTRE = { pts: 800, nom: 'Wall smash' }, SAUT = { pts: 250, nom: 'Wall jump' };
const cle = (id, s, d) => id * 1099511627776 + Math.round(s * 8) * 4096 + Math.round((d + 250) * 8);

export class Casse {
  constructor({ gl, world, crash, score, sound, palmTex }) {
    this.gl = gl; this.world = world; this.crash = crash; this.score = score; this.sound = sound; this.palmTex = palmTex;
    world.casse = this;
    this.seed = 20261128;
    // registre du décor proche, refait à chaque reconstruction
    this.objs = new Map(); this.liste = []; this.palms = []; this.poses = []; this.immeubles = []; this.aFinir = false;
    this.partis = new Map();              // clé d'un objet cassé → son abscisse (pour l'oublier loin derrière)
    this.marques = new Map();             // palmiers marqués « abattus » dans la table : clé → { i, v, s }
    this.trousL = []; this.trous = new Float32Array(32);      // rez-de-chaussée cassés : abscisse, demi-largeur, haut, bas
    this.sale = 0;                        // tampons du décor à renvoyer au GPU : 1 boîtes, 2 palmiers, 4 ombres
    // voiture
    this.y = 0; this.vy = 0; this.air = false; this.tAir = 0; this.gPrev = 0; this.sol0 = 0;
    this.pitch = 0; this.pw = 0; this.roll = 0; this.rw = 0; this.derape = 0; this.yawPrev = 0; this.vLacet = 0;
    this.surf = 0; this.hors = 0; this.ombre = 0; this.enlise = 0; this.noye = 0; this.sautT = 0; this.coince = 0;
    this.tBloc = 9; this.tFrotte = 9; this.tSec = 9; this.tSon = 9; this.tEau = 9;
    this.tenu = 0; this.tenuSg = 0; this.camY = 0; this.secousse = 0; this.time = 0; this.vAir = 0; this.dansEau = 0;
    this.eSable = 0; this.eEau = 0; this.orn = [NaN, NaN, NaN, NaN, NaN, NaN];
    this.sPrev = world.p.s; this.dPrev = world.p.d;
    this.stats = { parEpave: 0, casses: 0, passants: 0, palmiers: 0, sauts: 0, vitrines: 0, eventres: 0, remises: 0, invalide: 0, sousSol: 0, gardeFou: 0, enlise: 0, parType: {} };
    this._a = {}; this._pp = [];
    // morceaux : des boîtes qui tournent, rebondissent et se couchent
    this.M = { n: 0, s: new Float64Array(MAXM), d: new Float32Array(MAXM), y: new Float32Array(MAXM), v: new Float32Array(MAXM * 3), q: new Float32Array(MAXM * 4),
      w: new Float32Array(MAXM * 3), h: new Float32Array(MAXM * 3), col: new Float32Array(MAXM * 4), style: new Uint8Array(MAXM), life: new Float32Array(MAXM), rest: new Uint8Array(MAXM) };
    // particules
    const Gr = this.Gr = { n: 0, s: new Float64Array(MAXG), kind: new Uint8Array(MAXG), pose: new Uint8Array(MAXG) };
    for (const k of ['d', 'y', 'vs', 'vd', 'vy', 'life', 'max', 'size', 'grow', 'r', 'g', 'b', 'a', 'rot', 'vrot', 'gy', 'lum']) Gr[k] = new Float32Array(MAXG);
    this.GF = ['s', 'kind', 'pose', 'd', 'y', 'vs', 'vd', 'vy', 'life', 'max', 'size', 'grow', 'r', 'g', 'b', 'a', 'rot', 'vrot', 'gy', 'lum'];
    this.Or = new Float64Array(MAXO * 8); this.nOr = 0; this.orTete = 0;
    this.chus = [];                       // palmiers abattus
    this.jets = [];                       // geysers des bornes à incendie
    this.mBuf = new Float32Array(MAXM * MSTR); this.gBuf = new Float32Array(MAXG * GSTR); this.oBuf = new Float32Array(MAXO * 8); this.pBuf = new Float32Array(MAXCHUS * 12);
    this.initGL();
  }

  rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0; return (this.seed >>> 0) / 4294967296; }
  get libre() { const c = this.crash; return c.on && !c.playerDyn; }

  // ---------- terrain : le socle de world.js, complété ----------
  // Hauteur du sol. Ajoute la jetée de bois sur pilotis (tous les 1200 m), absente de world.sol.
  sol(s, d) {
    if (d > 19.3 && d < 180) {
      const b = Math.floor(s / 120);
      if (((b % 10) + 10) % 10 === 4 && Math.abs(s - b * 120 - 60) < 2.5) return 0;
    }
    return this.world.sol(s, d);
  }
  // Obstacle plein : hauteur au-dessus du sol, 0 s'il n'y en a pas. Côté ville, là où un immeuble est connu, le mur est sa vraie façade.
  mur(s, d) {
    const w = this.world;
    if (d < -13.4) {
      const im = this.immeubleEn(s);
      return im ? (d < im.face ? 12 : 0) : w.mur(s, d);
    }
    if (d < 19) return 0;
    let m = w.mur(s, d);
    const jd = jctDist(s);
    if (jd < 16) {
      // jetée du carrefour : garde-corps du tablier et de la plate-forme, pavillon (son emprise réelle)
      if (d > 19.6 && d < 143.3 && jd > 4.95 && jd < 5.35) m = Math.max(m, 1.1);
      if (d >= 143.1 && d < 165.3) {
        if (jd > 14.7 && jd < 15.1) m = Math.max(m, 1.0);
        if (d < 143.5 && jd > 5.35 && jd < 15.1) m = Math.max(m, 1.0);
        if (d > 164.9 && jd < 15.1) m = Math.max(m, 1.0);
        if (d > 156.2 && d < 163.2 && jd < 6) m = Math.max(m, 3.4);
      }
    }
    if (d > 19.6 && d < 180) {
      const b = Math.floor(s / 120);
      if (((b % 10) + 10) % 10 === 4) {
        const u = Math.abs(s - b * 120 - 60);
        if (u > 2.3 && u < 2.7) m = Math.max(m, 1.0);                 // garde-corps de la jetée de bois
        if (d > 165 && u < 4.5) m = Math.max(m, 3.2);                 // son pavillon
      }
    }
    return m;
  }
  immeubleEn(s) { for (const o of this.immeubles) if (s >= o.s0 && s <= o.s1) return o; return null; }
  // La voiture ne peut pas aller en (s, d) : mur, ou marche trop haute (flanc d'une jetée vu du sable).
  bloque(s, d) {
    const m = this.mur(s, d);
    if (m > 0) return m < 0.5 ? !(this.sautT > 0 || this.y > MURET_HAUT - 0.05) : true;
    return this.sol(s, d) - this.y > 0.5;
  }
  rivage(s) { const t = this.time; return 73 + 2.6 * Math.sin(s * 0.021) + 1.6 * Math.sin(s * 0.057 + 1.3) + 1.6 * Math.sin(t * 0.6 + s * 0.035) + 0.6 * Math.sin(t * 1.1 + s * 0.11); }
  // 0 sol dur (chaussée, trottoir, promenade, jetée), 1 sable sec, 2 sable mouillé, 3 eau
  surface(s, d) {
    if (d < 19.3 || this.sol(s, d) === 0) return 0;
    const wl = this.rivage(s);
    return d > wl + 0.3 ? 3 : d > wl - 6 ? 2 : 1;
  }

  // ---------- registre des objets (appelé par world.js pendant la construction du décor) ----------
  debut() {
    const p = this.world.p;
    this.objs.clear(); this.liste.length = 0; this.palms.length = 0; this.poses.length = 0; this.immeubles.length = 0;
    this.aFinir = true; this.sale = 0;
    for (const [k, s] of this.partis) if (s < p.s - 400) this.partis.delete(k);
    let chg = false;
    for (const [k, m] of this.marques) if (m.s < p.s - 400) { this.world.palmTable[m.i] = m.v; this.marques.delete(k); chg = true; }
    if (chg) this.majTable();
    this.trousL = this.trousL.filter(t => t.s > p.s - 300);
    this.majTrous();
  }
  // Ouvre un objet : renvoie son groupe, 0 s'il a déjà été cassé (ses boîtes sont alors ignorées), null s'il est trop loin pour compter.
  objet(type, s, d) {
    const T = TYPES[type], p = this.world.p;
    if (!T || s < p.s - 110 || s > p.s + 160) return null;
    const k = cle(T.id, s, d);
    if (this.partis.has(k)) return 0;
    let o = this.objs.get(k);
    if (!o) { o = { k, T, type, s, d, b: [], c: [], occ: null, bas: null, parti: false, cs: s, cd: d, hs: 0, hd: 0 }; this.objs.set(k, o); this.liste.push(o); }
    return o;
  }
  boite(o, i) { o.b.push(i); }
  carte(o, i) { o.c.push(i); }
  // Un palmier du décor : faux s'il a été abattu. Les palmiers à portée de voiture sont notés.
  palmier(idx, s, d, y, h, rot, lx, lz, sc) {
    const p = this.world.p;
    if (d < -14 || s < p.s - 110 || s > p.s + 160) return true;
    const k = cle(1, s, d);
    if (this.partis.has(k)) return false;
    this.palms.push({ k, idx, s, d, y, h, rot, lx, lz, sc, parti: false });
    return true;
  }
  // Une personne posée par le décor (cliente d'une terrasse, joueur de volley…) : elle sera rendue avec les passants, sous une clé stable.
  poser(o, s, d, y, h, seed) {
    const k = cle(40, s, d);
    this.poses.push({ k, s, d, y, h, seed });
    if (o) (o.occ || (o.occ = [])).push(k);
  }
  occupants() {
    if (this.aFinir) this.finir();
    const w = this.world;
    for (const q of this.poses) w.addPieton(q.k, q.s, q.d, q.y, q.h, q.seed, 0);
  }
  // Fin de construction : emprise au sol de chaque objet (ses boîtes basses), groupes vides écartés.
  finir() {
    this.aFinir = false;
    const B = this.world.boxes, L = this.liste;
    let n = 0;
    for (const o of L) {
      if (!o.b.length) { this.objs.delete(o.k); continue; }
      let s0 = 1e12, s1 = -1e12, d0 = 1e12, d1 = -1e12;
      o.bas = [];
      for (const i of o.b) {
        const bs = B[i + 12], bd = B[i + 13], hs = B[i + 4] * 0.5, hd = B[i + 6] * 0.5, g = this.sol(bs, bd);
        s0 = Math.min(s0, bs - hs); s1 = Math.max(s1, bs + hs); d0 = Math.min(d0, bd - hd); d1 = Math.max(d1, bd + hd);
        if (B[i + 1] - g < 1.5 && B[i + 1] + B[i + 5] - g > 0.02) o.bas.push(bs, bd, hs + 0.02, hd + 0.02);
      }
      o.cs = (s0 + s1) * 0.5; o.cd = (d0 + d1) * 0.5; o.hs = (s1 - s0) * 0.5; o.hd = (d1 - d0) * 0.5;
      if (o.T.mur) { const i = o.b[0]; o.s0 = s0; o.s1 = s1; o.face = d1; o.style = Math.round(B[i + 7]); o.col = [B[i + 8], B[i + 9], B[i + 10]]; this.immeubles.push(o); }
      L[n++] = o;
    }
    L.length = n;
  }
  majTable() {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.palmTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 2, gl.RGBA, gl.UNSIGNED_BYTE, this.world.palmTable);
  }
  // Les huit trous de façade les plus proches, pour le shader des immeubles.
  majTrous() {
    const p = this.world.p, T = this.trous, L = this.trousL;
    L.sort((a, b) => Math.abs(a.s - p.s - 25) - Math.abs(b.s - p.s - 25));
    for (let i = 0; i < 8; i++) { const t = L[i]; T[i * 4] = t ? t.s : 0; T[i * 4 + 1] = t ? t.hw : 0; T[i * 4 + 2] = t ? t.y1 : 0; T[i * 4 + 3] = t ? t.y0 : 0; }
  }
  // Ce que main.js doit renvoyer au GPU après une casse (et remise à zéro).
  aEnvoyer() { const s = this.sale; this.sale = 0; return s; }

  // ---------- conduite : appelé par world.step ----------
  // Volant tenu hors de la chaussée (ou à un carrefour, à allure modérée) : le braquage possible grandit, jusqu'à rouler en travers.
  // Une impulsion brève se comporte comme avant.
  lacet(yawT, yawMax, dt) {
    const p = this.world.p, st = p.steer, sg = st > 0.55 ? 1 : st < -0.55 ? -1 : 0;
    const ou = Math.max(this.hors, jctDist(p.s) < 34 && p.v < 27 ? 1 : 0);
    if (sg && sg === this.tenuSg) this.tenu = Math.min(1, this.tenu + dt * 1.5 * ou);
    else this.tenu = Math.max(0, this.tenu - dt * 3.5);
    if (sg) this.tenuSg = sg;
    const mou = this.surf && !this.air ? 0.6 : 1;                 // sur le sable, la voiture répond plus mollement
    if (this.tenu <= 0) return p.yaw + (yawT - p.yaw) * mou;
    const lat = Math.min(5.2, 1.2 + p.v * 0.16) + this.tenu * (this.surf ? 10 : 12.5);
    const ym = Math.asin(Math.min(1, lat / Math.max(p.v, 3)));
    return p.yaw + (st * Math.max(yawMax, ym) * Math.min(1, p.v / 3) - p.yaw) * mou;
  }

  // ---------- un pas de simulation (après world.step et crash.step) ----------
  step(dt, input, time) {
    const w = this.world, p = w.p, c = this.crash;
    this.time = time;
    this.tBloc += dt; this.tFrotte += dt; this.tSec += dt; this.tSon += dt; this.tEau += dt;
    if (this.sautT > 0) this.sautT -= dt;
    this.epaves();
    if (c.playerDyn) {
      // voiture en perdition : c'est le module crash qui la tient. Sa physique suppose un sol plat et une bordure infranchissable à 7,55 m :
      // si la perdition commence hors chaussée, la voiture est renvoyée à une vitesse absurde. Garde-fou : on la calme et on la remet sur la route.
      const pb = c.pb, sp = Math.hypot(pb.vs, pb.vd, pb.vy);
      if (sp > 95 || (Math.abs(pb.d) > 7.75 && (Math.abs(pb.vd) > 22 || sp > 80))) {
        const k = Math.min(1, 12 / sp); pb.vs *= k; pb.vd *= k; pb.vy *= k;
        if (!c.fadePhase) { c.fadePhase = 1; this.stats.gardeFou++; }
      }
      this.y = 0; this.vy = 0; this.air = false; this.pitch = this.roll = this.pw = this.rw = 0; this.derape = 0; this.enlise = 0; this.hors = 0; this.ombre = 0; this.surf = 0;
      this.gPrev = 0; this.sol0 = 0; this.sPrev = p.s; this.dPrev = p.d; this.yawPrev = 0;
      return;
    }
    // remise sur la route (ou saut de position) : on repart à plat
    if (Math.abs(p.d - this.dPrev) > 3 || Math.abs(p.s - this.sPrev) > 8) {
      this.y = this.gPrev = this.sol(p.s, p.d); this.vy = 0; this.air = false; this.pitch = this.roll = this.pw = this.rw = 0; this.enlise = 0; this.noye = 0; this.dansEau = 0; this.coince = 0; this.tenu = 0;
      this.orn.fill(NaN);
    }
    if (!c.on) {
      // mode normal : rien ne change sur la chaussée ; si l'on a quitté le mode crash loin dehors, on revient doucement
      if (Math.abs(p.d) < 6.6) { this.y = 0; this.vy = 0; this.air = false; this.pitch = this.roll = 0; this.hors = 0; this.ombre = 0; this.surf = 0; this.gPrev = 0; this.sPrev = p.s; this.dPrev = p.d; return; }
      p.d += clamp((p.d > 0 ? 6.4 : -6.4) - p.d, -6 * dt, 6 * dt);
    }
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    this.vLacet = (p.yaw - this.yawPrev) / dt; this.yawPrev = p.yaw;
    this.hors = smooth(7.0, 9.5, Math.abs(p.d));
    this.ombre = Math.abs(p.d) > 5 ? 1 : 0;
    if (c.on && !c.fadePhase) {
      this.muret(cy, sy);
      this.murs(dt);
      this.heurts(cy, sy);
      this.pietons(cy, sy);
    }
    this.terrain(dt, input);
    // loin de tout, ou coincé contre un mur : remise sur la route
    if (c.on && !c.fadePhase) {
      this.coince = this.tBloc < 0.3 && p.v < 1.2 ? this.coince + dt : Math.max(0, this.coince - dt * 0.5);
      if (this.coince > 1.4 || p.d < -60 || p.d > 260 || this.noye > 0.9) this.remettre();
    }
    if (!(Number.isFinite(this.y) && Number.isFinite(this.vy) && Number.isFinite(this.pitch) && Number.isFinite(this.roll) && Number.isFinite(p.s) && Number.isFinite(p.d) && Number.isFinite(p.v) && Number.isFinite(p.yaw))) {
      this.stats.invalide++;
      this.y = this.vy = this.pitch = this.roll = this.pw = this.rw = 0; this.air = false;
      if (!Number.isFinite(p.yaw)) p.yaw = 0;
      if (!Number.isFinite(p.v)) p.v = 0;
    }
    this.sPrev = p.s; this.dPrev = p.d;
  }
  // Fondu puis remise sur la route, par le module crash (même chemin que « coincée contre une épave »).
  remettre() {
    const c = this.crash;
    if (c.fadePhase) return;
    c.fadePhase = 1; this.stats.remises++;
    this.coince = 0; this.noye = 0;
  }

  // La voiture suit le sol : hauteur, tangage, roulis ; cahot et petit saut sur une bordure, envol sur une marche, enlisement dans l'eau.
  terrain(dt, input) {
    const p = this.world.p, cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    let hF = 0, hR = 0, hG = 0, hD = 0;
    const haut = this.y + 0.5;
    for (let i = 0; i < 4; i++) {
      const lx = ROUES[i][0], lz = ROUES[i][1];
      const h = Math.min(this.sol(p.s + lz * cy - lx * sy, p.d + lz * sy + lx * cy), haut);
      if (i < 2) hF += h * 0.5; else hR += h * 0.5;
      if (lx < 0) hG += h * 0.5; else hD += h * 0.5;
    }
    const surf = this.surf = this.surface(p.s, p.d);
    this.sol0 = (hF + hR) * 0.5;
    // adhérence et enlisement
    if (!this.air) {
      if (surf === 1) p.v = Math.max(0, p.v - 0.019 * p.v * p.v * dt);
      else if (surf === 2) p.v = Math.max(0, p.v - 0.014 * p.v * p.v * dt);
    }
    if (surf === 3 && this.y < this.sol0 + 0.3) {
      if (this.tEau > 1.5 && p.v > 4) this.plouf(p.v);
      this.tEau = 0;
      // l'eau freine, puis la voiture s'enlise pour de bon : plus elle y reste, moins le moteur peut quelque chose
      this.dansEau += dt;
      p.v = Math.min(Math.max(0, p.v - (5 + 1.4 * p.v) * dt), Math.max(0, 16 * (1 - this.dansEau / 1.3)));
      this.enlise = Math.min(0.42, this.enlise + dt * 0.5);       // les roues disparaissent sous la surface
      if (p.v < 1.5) this.noye += dt;
    } else { this.enlise = Math.max(0, this.enlise - dt * 0.6); this.noye = 0; this.dansEau = Math.max(0, this.dansEau - dt * 2); }
    const gy = this.sol0 - this.enlise;
    const vg = (gy - this.gPrev) / dt;
    this.gPrev = gy;
    this.vy -= G * dt; this.y += this.vy * dt;
    if (this.y <= gy) {
      const vin = vg - this.vy, enAir = this.air;
      this.y = gy;
      this.vy = vg > 0 ? Math.min(vg * 0.55, 1.0 + 0.05 * p.v) : Math.max(vg, -4);
      if (enAir && this.tAir > 0.10 && vin > 2.0) this.atterrir(vin);
      else if (!enAir && vg > 1.1 && this.tSec > 0.14) this.cahot(vg);
      this.air = false;
    } else if (this.y > gy + 0.03) {
      if (!this.air) { this.air = true; this.tAir = 0; this.vAir = p.v; }
      this.tAir += dt;
      if (p.v > this.vAir) p.v = this.vAir;                       // roues en l'air : le moteur ne pousse plus
    }
    // tangage et roulis : des ressorts vers la pente du sol, libres en l'air
    if (!this.air) {
      const pT = clamp(Math.atan2(hF - hR, 2.82), -0.3, 0.3), rT = clamp(Math.atan2(hD - hG, 1.66), -0.3, 0.3);
      this.pw += ((pT - this.pitch) * 190 - this.pw * 15) * dt;
      this.rw += ((rT - this.roll) * 190 - this.rw * 15) * dt;
    } else { this.pw += (-0.35 - this.pw) * Math.min(1, dt * 2.5); this.rw *= Math.exp(-dt * 2); }
    const pm = this.air ? 0.22 : 0.4;
    this.pitch = clamp(this.pitch + this.pw * dt, -pm, pm); this.roll = clamp(this.roll + this.rw * dt, -0.4, 0.4);
    // sur le sable l'arrière chasse quand on tourne
    const cible = this.air ? 0 : clamp(this.vLacet * (surf ? 0.24 : 0.07 * this.hors) * Math.min(1, p.v / 14), -0.5, 0.5);
    this.derape += (cible - this.derape) * (1 - Math.exp(-dt * 5));
  }
  cahot(vg) {
    this.tSec = 0;
    this.secousse = Math.max(this.secousse, clamp(vg * 0.011, 0.006, 0.045));
    this.sound.play('choc_leger_2', { gain: clamp(vg * 0.12, 0.1, 0.4), rate: 0.7 });
  }
  atterrir(vin) {
    const p = this.world.p, surf = this.surf, g = this.sol0;
    p.v *= 1 - Math.min(0.08, vin * 0.012);
    this.secousse = Math.max(this.secousse, clamp(vin * 0.022, 0.02, 0.16));
    this.pw -= vin * 0.28;
    this.sound.event('choc', clamp(vin / 14, 0.12, 0.5));
    if (surf === 3) { this.plouf(p.v + vin * 3); return; }
    const C = surf === 2 ? MOUILLE : surf === 1 ? SABLE : [0.42, 0.39, 0.35], n = Math.floor(clamp(vin * (surf ? 5 : 1.6), 3, 26));
    for (let i = 0; i < n; i++) {
      const an = this.rnd() * 6.283, r = 0.6 + this.rnd() * 1.6, k = 0.85 + this.rnd() * 0.3;
      this.grain(0, p.s + Math.cos(an) * r, g + 0.15, p.d + Math.sin(an) * r, Math.cos(an) * (1 + this.rnd() * 3) + p.v * 0.2, 0.5 + this.rnd() * 1.5, Math.sin(an) * (1 + this.rnd() * 3),
        0.7 + this.rnd() * 0.8, 0.35 + this.rnd() * 0.4, C[0] * k, C[1] * k, C[2] * k, surf ? 0.5 : 0.22, 1.6 + this.rnd(), 0.3);
      if (surf) this.grain(1, p.s + Math.cos(an) * r, g + 0.1, p.d + Math.sin(an) * r, Math.cos(an) * (2 + this.rnd() * 5) + p.v * 0.3, 2 + this.rnd() * 4, Math.sin(an) * (2 + this.rnd() * 5),
        0.4 + this.rnd() * 0.5, 0.02 + this.rnd() * 0.02, C[0] * 1.1, C[1] * 1.1, C[2] * 1.1, 0.9, 0, 0.2);
    }
  }
  // Entrée dans l'eau : une grande gerbe.
  plouf(v) {
    const p = this.world.p, cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), g = this.sol(p.s, p.d), n = Math.floor(clamp(v * 1.7, 14, 52));
    for (let i = 0; i < n; i++) {
      const an = this.rnd() * 6.283, sp = 1.5 + this.rnd() * (3 + v * 0.22), lz = 1.2 + this.rnd() * 1.4, lx = (this.rnd() - 0.5) * 2;
      this.grain(1, p.s + lz * cy - lx * sy, g + 0.1, p.d + lz * sy + lx * cy, p.v * cy * 0.35 + Math.cos(an) * sp, 3 + this.rnd() * (3 + v * 0.22), p.v * sy * 0.35 + Math.sin(an) * sp,
        0.6 + this.rnd() * 0.7, 0.03 + this.rnd() * 0.05, 0.85, 0.92, 0.96, 0.85, 0, 1);
      if (i % 5 === 0) this.grain(0, p.s + lz * cy - lx * sy, g + 0.3, p.d + lz * sy + lx * cy, p.v * cy * 0.3 + Math.cos(an) * sp * 0.5, 2 + this.rnd() * 3, p.v * sy * 0.3 + Math.sin(an) * sp * 0.5,
        0.7 + this.rnd() * 0.6, 0.45 + this.rnd() * 0.5, 0.80, 0.86, 0.90, 0.26, 1.5, 0.6);
    }
    this.secousse = Math.max(this.secousse, 0.06);
    this.sound.play('passage_2', { gain: clamp(v / 30, 0.3, 0.9), rate: 0.55 });
    this.sound.play('choc_leger_1', { gain: 0.4, rate: 0.6 });
    this.stats.enlise++;
  }

  // Le muret de la promenade : à vive allure et pas trop de biais, la voiture le saute.
  muret(cy, sy) {
    const p = this.world.p, w = this.world;
    if (this.sautT > 0 || p.v < V_SAUT || sy < 0.12 || p.d > 19.4 || this.y < 0.05) return;
    for (let i = 0; i < 3; i++) {
      const lx = CONTACT[i][0], lz = CONTACT[i][1], s = p.s + lz * cy - lx * sy, d = p.d + lz * sy + lx * cy, m = w.mur(s, d);
      if (!(m > 0 && m < 0.5)) continue;
      this.sautT = 1.15; this.vy = Math.max(this.vy, 2.5 + 0.012 * p.v); this.y += 0.02; this.air = true; this.tAir = 0; this.vAir = p.v; this.pw += 0.9;
      p.v *= 0.97;
      for (let k = 0; k < 14; k++) {
        this.etincelle(s, 0.5, d, p.v * cy * 0.6, p.v * sy * 0.6, 4);
        const g = 0.5 + this.rnd() * 0.2;
        this.grain(3, s + (this.rnd() - 0.5), 0.55, d, p.v * cy * (0.3 + this.rnd() * 0.5), 1.5 + this.rnd() * 3, 1 + this.rnd() * 4, 6, 0.03 + this.rnd() * 0.04, g, g * 0.94, g * 0.86, 1, 0, 0);
      }
      this.secousse = Math.max(this.secousse, 0.07);
      this.sound.event('choc', 0.3);
      this.score.casse(SAUT.pts, SAUT.nom); this.stats.sauts++;
      return;
    }
  }

  // Murs : façades, garde-corps, pavillons, flancs des jetées. On glisse le long d'un mur pris de biais, on s'arrête net de face.
  murs(dt) {
    const p = this.world.p, c = this.crash;
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    for (let i = 0; i < CONTACT.length; i++) {
      const lx = CONTACT[i][0], lz = CONTACT[i][1];
      let s = p.s + lz * cy - lx * sy, d = p.d + lz * sy + lx * cy;
      if (!this.bloque(s, d)) continue;
      const e = 0.42;
      const bs = (this.bloque(s - e, d) ? 1 : 0) + (this.bloque(s + e, d) ? 1 : 0), bd = (this.bloque(s, d - e) ? 1 : 0) + (this.bloque(s, d + e) ? 1 : 0);
      let ns = 0, nd = 0;
      if (bs > bd) nd = p.d >= d ? 1 : -1; else if (bd > bs) ns = p.s >= s ? 1 : -1; else { ns = -cy; nd = -sy; }
      const im = d < -13.4 ? this.immeubleEn(s) : null;
      const doux = d < -13.4 && !im;                                // côté ville sans immeuble : une limite sans choc, qui ramène vers la rue
      if (doux) { ns = 0; nd = 1; }
      const s0 = s, d0 = d;
      for (let k = 0; k < (doux ? 3 : 28) && this.bloque(s, d); k++) { p.s += ns * 0.04; p.d += nd * 0.04; s += ns * 0.04; d += nd * 0.04; }
      const vS = p.v * cy, vD = p.v * sy, vn = -(vS * ns + vD * nd), v0 = p.v;
      this.tBloc = 0;
      if (vn <= 0.05) return;
      if (vn / Math.max(v0, 0.1) > 0.80 && !doux) {
        // de face : arrêt net, la voiture encaisse
        p.v = 0;
        if (v0 > 2) {
          if (c.percuteFixe) c.percuteFixe(s0, d0, 1.2, 1e6);
          else c.crush(c.pb, p.d + sy * DL, 0.55, p.s + cy * DL, -sy, 0, -cy, 0.5 * 1450 * v0 * v0 * 0.3, Math.min(30, v0 * 0.9));
          this.sound.event('choc', clamp(v0 / 26, 0.25, 1));
          this.secousse = Math.max(this.secousse, clamp(v0 * 0.012, 0.04, 0.30));
          this.poussiere(s0, this.y + 0.5, d0, 4 + Math.floor(v0 * 0.4), [0.5, 0.47, 0.43], vS * 0.1, vD * 0.1);
          for (let k = 0; k < 6 + v0 * 0.6; k++) this.etincelle(s0, this.y + 0.3 + this.rnd() * 0.5, d0, 0, 0, 3 + v0 * 0.2);
        }
      } else {
        // de biais : la vitesse garde sa part le long du mur
        const ts = vS + vn * ns, td = vD + vn * nd;
        p.yaw = clamp(Math.atan2(td, Math.max(ts, 1e-6)) + nd * 0.02, -1.57, 1.57);
        p.v = Math.hypot(ts, td) * (1 - Math.min(0.25, 0.02 * vn)) * (doux ? 1 : Math.exp(-dt * 0.8));
        if (!doux && v0 > 3 && this.tFrotte > (vn > 1.2 ? 0.12 : 0.05)) {
          this.tFrotte = 0;
          const n = vn > 1.2 ? 4 + Math.floor(vn * 1.5) : 1 + Math.floor(v0 * 0.05);
          for (let k = 0; k < n; k++) this.etincelle(s0, this.y + 0.3 + this.rnd() * 0.4, d0, vS * 0.7, vD * 0.7, 2.5 + vn * 0.6);
          this.sound.event('frotte', clamp(0.15 + vn / 8, 0.15, 1));
          if (vn > 1.2) {
            this.secousse = Math.max(this.secousse, clamp(vn * 0.012, 0.012, 0.12));
            if (c.percuteFixe && vn > 6) c.percuteFixe(s0, d0, 1.2, 1e6);
            else c.dent(c.pb, lx >= 0 ? 0.95 : -0.95, 0.6, clamp(lz, -2.2, 2.2), clamp(0.008 * vn, 0.01, 0.10), 0.35, 0.16);
            p.v = Math.max(0, p.v - vn * 0.25);
          }
        }
      }
      if (im && Math.max(vn, 0) > 3 && v0 > 3) this.facade(im, s0, vn, vS, vD);
      return;
    }
  }

  // Rez-de-chaussée d'un immeuble percuté : la vitrine explose ; un choc fort éventre le mur. Ce qui est accroché au-dessus tombe.
  facade(im, s, vn, vS, vD) {
    const larg = im.s1 - im.s0, u = s - im.s0, fort = vn >= 9;
    const moyen = im.style === 1, nb = Math.max(1, Math.floor(larg / (moyen ? 4.2 : 3.5) + 0.5)), bw = larg / nb;
    const baie = im.s0 + (clamp(Math.floor(u / bw), 0, nb - 1) + 0.5) * bw;
    let t = null;
    for (const x of this.trousL) if (x.im === im.k && Math.abs(x.s - (x.fort ? s : baie)) < x.hw + (fort ? 1.2 : 0.3)) t = x;
    if (t && (t.fort || !fort)) return;
    const face = im.face, C = im.col;
    if (fort) {
      const hw = 1.5 + this.rnd() * 0.5, cs = clamp(s, im.s0 + hw + 0.5, im.s1 - hw - 0.5), haut = 2.75 + this.rnd() * 0.3;
      if (t) { t.s = cs; t.hw = hw; t.y1 = haut; t.y0 = -1; t.fort = true; } else this.trousL.push({ im: im.k, s: cs, hw, y1: haut, y0: -1, fort: true });
      // gravats : la couleur du mur et du béton brut, projetés vers la rue
      for (let i = 0; i < 16; i++) {
        const g = 0.30 + this.rnd() * 0.12, mur = i % 3 !== 0, hx = 0.12 + this.rnd() * 0.26, hy = 0.08 + this.rnd() * 0.2, hz = 0.06 + this.rnd() * 0.12;
        this.morceau(cs + (this.rnd() - 0.5) * hw * 2, 0.3 + this.rnd() * haut * 0.85, face + 0.1 + this.rnd() * 0.3, hx, hy, hz, 6, mur ? C[0] : g, mur ? C[1] : g * 0.96, mur ? C[2] : g * 0.9, this.rnd(),
          vS * (0.15 + this.rnd() * 0.35) + (this.rnd() - 0.5) * 5, 1 + this.rnd() * 4.5, 1.5 + this.rnd() * 5.5, 10);
      }
      this.poussiere(cs, 1.3, face + 0.4, 14, [0.55, 0.50, 0.45], vS * 0.15, 2.5, 1.3);
      this.verre(cs, 1.4, face + 0.3, 46, vS * 0.3, 3);
      this.sound.event('choc', 0.85);
      this.score.casse(EVENTRE.pts, EVENTRE.nom); this.stats.eventres++;
    } else {
      const hw = moyen ? bw * 0.5 - 0.22 : bw * 0.30 + 0.05;
      this.trousL.push({ im: im.k, s: baie, hw, y1: 2.58, y0: moyen ? 0.92 : 0.27, fort: false });
      this.verre(baie, 1.5, face + 0.15, 70, vS * 0.3, 3.5);
      this.sound.play(this.rnd() < 0.5 ? 'verre_1' : 'verre_2', { gain: 0.9, rate: 0.9 + this.rnd() * 0.15 });
      this.score.casse(VITRINE.pts, VITRINE.nom); this.stats.vitrines++;
    }
    if (this.trousL.length > 24) this.trousL.shift();
    this.majTrous();
    // auvents, marquises, enseignes au-dessus du choc
    const portee = fort ? 2.6 : 0.9;
    for (const o of this.liste) if (!o.parti && o.T.accroche && Math.abs(o.cs - s) < o.hs + portee && Math.abs(o.cd - face) < 4) this.casser(o, vS * 0.25, 2 + this.rnd() * 2, s, face);
  }

  // Objets du décor et palmiers sous la voiture.
  heurts(cy, sy) {
    const p = this.world.p, L = this.liste;
    if (p.v < 0.3 || this.y > this.sol0 + 1.3) return;
    for (let j = 0; j < L.length; j++) {
      const o = L[j];
      if (o.parti || o.T.mur || o.T.accroche) continue;
      const ds = o.cs - p.s, dd = o.cd - p.d;
      if (Math.abs(ds) > o.hs + 3.4 || Math.abs(dd) > o.hd + 3.4) continue;
      const A = o.bas;
      for (let k = 0; k < A.length; k += 4) {
        if (!this.touche(A[k] - p.s, A[k + 1] - p.d, A[k + 2], A[k + 3], cy, sy)) continue;
        if (p.v < o.T.vMin) this.resister(A[k], A[k + 1], cy, sy);
        else { const v = p.v; this.casser(o, v * cy, v * sy, p.s + cy * DL * 0.8, p.d + sy * DL * 0.8); this.choc(o.T, v, A[k], A[k + 1], cy, sy); }
        break;
      }
    }
    for (const q of this.palms) {
      if (q.parti) continue;
      const ds = q.s - p.s, dd = q.d - p.d;
      if (ds > 4 || ds < -4 || dd > 4 || dd < -4 || !this.touche(ds, dd, 0.26, 0.26, cy, sy)) continue;
      if (p.v < TYPES.palmier.vMin) this.resister(q.s, q.d, cy, sy);
      else { const v = p.v; this.abattre(q, cy, sy, v); this.choc(TYPES.palmier, v, q.s, q.d, cy, sy); }
    }
  }
  // Rectangle de la voiture contre une boîte alignée sur la route (axes séparateurs).
  touche(ds, dd, hs, hd, cy, sy) {
    const ac = Math.abs(cy), as = Math.abs(sy);
    if (Math.abs(ds) > hs + DL * ac + DW * as || Math.abs(dd) > hd + DL * as + DW * ac) return false;
    if (Math.abs(ds * cy + dd * sy) > DL + hs * ac + hd * as) return false;
    return Math.abs(-ds * sy + dd * cy) <= DW + hs * as + hd * ac;
  }
  // Trop lent pour casser : l'objet tient, la voiture le contourne ou s'arrête contre lui.
  resister(bs, bd, cy, sy) {
    const p = this.world.p, ds = bs - p.s, dd = bd - p.d, r = -ds * sy + dd * cy;
    if (Math.abs(r) > 0.4) { const k = (r > 0 ? -1 : 1) * 0.03; p.s += -sy * k; p.d += cy * k; p.v *= 0.985; }
    else { if (p.v > 1.5 && this.tSon > 0.3) { this.tSon = 0; this.sound.event('choc', clamp(p.v / 20, 0.1, 0.3)); this.secousse = Math.max(this.secousse, 0.03); } p.v = 0; p.s -= cy * 0.04; p.d -= sy * 0.04; p.d += cy * (r > 0 ? -0.015 : 0.015); this.tBloc = 0; }
  }
  // Ce que l'objet fait à la voiture : un objet lourd la freine et l'abîme.
  choc(T, v, bs, bd, cy, sy) {
    const p = this.world.p, c = this.crash, lourd = T.m >= 300;
    // AU PASSAGE : un objet cassable, même lourd comme un palmier, se brise sans envoyer la voiture en perdition ;
    // elle prend une bosse et perd de la vitesse. Seuls les murs restent des obstacles pleins.
    if (lourd && c.percuteFixe) { c.percuteFixe(bs, bd, 0.4, Math.min(T.m, 380)); p.v = Math.max(0, p.v * (1 - T.perte * 0.6)); }
    else {
      p.v = Math.max(0, p.v * (1 - T.perte) - (lourd ? 1.2 : 0));
      if (lourd && v > 5) c.crush(c.pb, bd, 0.55, bs, -sy, 0, -cy, 0.5 * T.m * v * v * 0.04, Math.min(26, v * 0.3 * (T.m / 900 + 0.5)));
      else if (T.m >= 60 && v > 8) c.dent(c.pb, clamp(-(bs - p.s) * sy + (bd - p.d) * cy, -0.9, 0.9), 0.45, 2.2, 0.012, 0.25, 0.08);
    }
    this.secousse = Math.max(this.secousse, lourd ? clamp(v * 0.006 * (T.m / 600), 0.03, 0.22) : 0.012);
  }

  // ÉPAVES : une voiture en perdition — la nôtre ou une autre, qu'elle glisse, se retourne ou vole bas —
  // renverse les passants et casse le mobilier qu'elle rencontre, palmiers compris. Avant, elle passait au travers.
  epaves() {
    const w = this.world, c = this.crash, p = w.p;
    if (!c.on || c.fadePhase) return;
    let L = null;
    const une = (b) => {
      if (b.sleep || Math.abs(b.s - p.s) > 90) return;
      const v = Math.hypot(b.vs, b.vd);
      if (!(v >= 2.5)) return;
      if (!(b.y - HC - this.sol(b.s, b.d) < 2.2)) return;             // elle passe au-dessus des têtes
      const cy = Math.cos(b.yaw), sy = Math.sin(b.yaw);
      if (!L) L = w.pietonsProches(this.time, this._pp);
      for (let i = L.length - 1; i >= 0; i--) {
        const e = L[i], ds = e.sn - b.s, dd = e.d - b.d;
        if (ds > 4 || ds < -4 || dd > 4 || dd < -4) continue;
        const lat = -ds * sy + dd * cy;
        if (Math.abs(ds * cy + dd * sy) > DL + 0.3 || Math.abs(lat) > DW + 0.3) continue;
        this.renverser(e, b.vs, b.vd, lat, false);
        this.stats.parEpave++;
      }
      if (v < 4) return;
      for (const o of this.liste) {
        if (o.parti || o.T.mur || o.T.accroche || v < Math.max(o.T.vMin, 4)) continue;
        if (Math.abs(o.cs - b.s) > o.hs + 3.4 || Math.abs(o.cd - b.d) > o.hd + 3.4) continue;
        const A = o.bas;
        for (let k = 0; k < A.length; k += 4) {
          if (!this.touche(A[k] - b.s, A[k + 1] - b.d, A[k + 2], A[k + 3], cy, sy)) continue;
          this.casser(o, b.vs, b.vd, b.s, b.d);
          const f = 1 - Math.min(0.5, o.T.perte * 1.5); b.vs *= f; b.vd *= f;
          this.stats.parEpave++;
          break;
        }
      }
      if (v < TYPES.palmier.vMin + 2) return;
      for (const q of this.palms) {
        if (q.parti) continue;
        const ds = q.s - b.s, dd = q.d - b.d;
        if (ds > 4 || ds < -4 || dd > 4 || dd < -4 || !this.touche(ds, dd, 0.26, 0.26, cy, sy)) continue;
        this.abattre(q, b.vs / v, b.vd / v, v, b);
        b.vs *= 0.7; b.vd *= 0.7;
        this.stats.parEpave++;
      }
    };
    for (const b of c.bodies) une(b);
    if (c.playerDyn) une(c.pb);
  }

  // Passants : contact avec la voiture → world.projeter, avec une vitesse cohérente avec le choc.
  pietons(cy, sy) {
    const w = this.world, p = w.p;
    if (p.v < 2) return;
    const L = w.pietonsProches(this.time, this._pp);
    for (let i = L.length - 1; i >= 0; i--) {
      const e = L[i], ds = e.sn - p.s, dd = e.d - p.d;
      if (ds > 5 || ds < -5 || dd > 5 || dd < -5) continue;
      const r = -ds * sy + dd * cy;
      if (Math.abs(ds * cy + dd * sy) > DL + 0.22 || Math.abs(r) > DW + 0.22 || Math.abs(e.y - this.y) > 1.3) continue;
      this.renverser(e, p.v * cy, p.v * sy, r, true);
    }
  }
  renverser(e, vs, vd, r, voiture) {
    const w = this.world, p = w.p, v = Math.hypot(vs, vd), ux = v > 0.1 ? vs / v : 1, uy = v > 0.1 ? vd / v : 0;
    const cote = (r >= 0 ? 1 : -1) * (1.2 + this.rnd() * 2.2 + v * 0.04), k = 0.95 + this.rnd() * 0.25;
    const s = e.sn === undefined ? e.s : e.sn, d = e.d, y = e.y, vel = e.vel || 0;
    if (!w.projeter(e.k, vs * k - uy * cote, vd * k + ux * cote, clamp(2.6 + v * 0.11, 3, 7.5))) return;
    this.stats.passants++;
    const coureur = Math.abs(vel) > 2.2;
    this.score.casse(coureur ? 600 : d > 21 && !vel ? 400 : 500, coureur ? 'Jogger' : d > 21 && !vel ? 'Sunbather' : 'Pedestrian');
    if (voiture) { p.v *= 0.985; this.secousse = Math.max(this.secousse, 0.02); }
    if (this.tSon > 0.06) { this.tSon = 0; this.sound.play('choc_leger_1', { gain: 0.55, rate: 0.72 + this.rnd() * 0.1 }); }
    // ce qu'il tenait s'envole : chapeau, sac, sandales
    for (let i = 0; i < 3; i++) {
      const c = [[0.70, 0.62, 0.42], [0.10, 0.10, 0.12], [0.55, 0.12, 0.10], [0.15, 0.30, 0.45]][Math.floor(this.rnd() * 4)];
      this.morceau(s, y + 0.3 + this.rnd() * 1.3, d, i ? 0.12 : 0.16, i ? 0.03 : 0.07, i ? 0.05 : 0.16, 6, c[0], c[1], c[2], this.rnd(),
        vs * (0.5 + this.rnd() * 0.6) + (this.rnd() - 0.5) * 4, 3 + this.rnd() * 4, vd * (0.5 + this.rnd() * 0.6) + (this.rnd() - 0.5) * 4, 14);
    }
  }

  // ---------- un objet casse ----------
  // (vs, vd) : vitesse de ce qui le frappe ; (cs, cd) : point du choc.
  casser(o, vs, vd, cs, cd) {
    if (o.parti) return;
    o.parti = true;
    const w = this.world, B = w.boxes, T = o.T;
    this.partis.set(o.k, o.s);
    const part = o.b.length > 12 ? 0.6 : 1;
    for (const i of o.b) { this.eclater(i, T, vs, vd, cs, cd, part); B[i + 4] = B[i + 5] = B[i + 6] = 0; }
    this.sale |= 1;
    if (o.c.length) { for (const i of o.c) w.cards[i + 5] = 0; this.sale |= 4; }
    if (o.occ) {
      const L = w.pietonsProches(this.time, this._pp);
      for (const k of o.occ) { const e = L.find(x => x.k === k); if (e) this.renverser(e, vs * 0.6 + (this.rnd() - 0.5) * 3, vd * 0.6 + (this.rnd() - 0.5) * 3, this.rnd() - 0.5, false); }
    }
    this.effets(o, vs, vd);
    if (T.pts) this.score.casse(T.pts, T.nom);
    this.stats.casses++; this.stats.parType[o.type] = (this.stats.parType[o.type] || 0) + 1;
  }
  // Une boîte du décor devient des morceaux : planches pour ce qui est long, panneaux pour ce qui est creux (kiosque, cabine), éclats pour le verre.
  eclater(i, T, vs, vd, cs, cd, part) {
    const B = this.world.boxes;
    const bs = B[i + 12], bd = B[i + 13], y0 = B[i + 1], sx = B[i + 4], sy = B[i + 5], sz = B[i + 6], st = Math.round(B[i + 7]);
    if (!(sx * sy * sz > 0)) return;
    const col = [B[i + 8], B[i + 9], B[i + 10]], seed = B[i + 11];
    if (st === 11) { this.verre(bs, y0 + sy * 0.5, bd, Math.floor(clamp(sx * sy * 9, 14, 70)), vs * 0.5, 3, vd * 0.5); return; }
    const style = st === 6 ? (T.mat === 'bois' ? 12 : T.mat === 'metal' ? 13 : 6) : st;
    const leger = clamp(40 / (T.m + 10), 0.25, 1), V = Math.hypot(vs, vd);
    const lance = (ps, py, pd, hs, hy, hd) => {
      const haut = py - this.sol(ps, pd);
      const toile = st === 9 || st === 8;
      const tr = (0.45 + 0.75 * this.rnd()) * (0.35 + 0.65 * leger) * clamp(1.5 - haut / 2.6, 0.12, 1) * (toile ? 0.55 : 1);
      let rs = ps - cs, rd = pd - cd;
      const rl = Math.hypot(rs, rd) || 1, ec = 0.8 + this.rnd() * 2.6;
      rs /= rl; rd /= rl;
      // tout s'écarte de l'axe de la voiture : rien ne reste dans le champ de la caméra qui suit
      const co = V > 1 ? ((-(ps - cs) * vd + (pd - cd) * vs) / V >= 0 ? 1 : -1) * (1 + this.rnd() * 3.5) * Math.min(1, V / 12) : 0;
      const ux = V > 1 ? vs / V : 0, uy = V > 1 ? vd / V : 0;
      this.morceau(ps, py, pd, hs, hy, hd, style, col[0], col[1], col[2], seed, vs * tr + rs * ec - uy * co,
        toile ? 3.5 + this.rnd() * 3 + V * 0.05 : (1.0 + this.rnd() * 2.6 + V * 0.07 * leger) * clamp(1.3 - haut / 4, 0.2, 1), vd * tr + rd * ec + ux * co, 24);
    };
    const parts = (L) => (L > 1.7 ? Math.min(4, Math.ceil(L / 1.25 * part)) : 1);
    if (st === 9 || st === 5) { lance(bs, y0 + sy * 0.5, bd, sx * 0.5, sy * 0.5, sz * 0.5); if (st === 5 && this.rnd() < 0.5) this.etincelle(bs, y0, bd, 0, 0, 3); return; }
    if (Math.min(sx, sy, sz) > 0.9) {
      // une coque : quatre murs et un toit
      const e = 0.07, nx = parts(sx), nz = parts(sz), ny = sy > 3 ? 2 : 1;
      for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) for (const sg of [-1, 1]) lance(bs - sx * 0.5 + (a + 0.5) * sx / nx, y0 + (b + 0.5) * sy / ny, bd + sg * (sz * 0.5 - e), sx / nx * 0.5, sy / ny * 0.5, e);
      for (let a = 0; a < nz; a++) for (let b = 0; b < ny; b++) for (const sg of [-1, 1]) lance(bs + sg * (sx * 0.5 - e), y0 + (b + 0.5) * sy / ny, bd - sz * 0.5 + (a + 0.5) * sz / nz, e, sy / ny * 0.5, sz / nz * 0.5);
      for (let a = 0; a < nx; a++) for (let b = 0; b < Math.min(nz, 2); b++) lance(bs - sx * 0.5 + (a + 0.5) * sx / nx, y0 + sy - e, bd - sz * 0.5 + (b + 0.5) * sz / Math.min(nz, 2), sx / nx * 0.5, e, sz / Math.min(nz, 2) * 0.5);
      return;
    }
    const nx = parts(sx), ny = parts(sy), nz = Math.min(parts(sz), nx > 1 ? 2 : 4);
    for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) for (let c = 0; c < nz; c++)
      lance(bs - sx * 0.5 + (a + 0.5) * sx / nx, y0 + (b + 0.5) * sy / ny, bd - sz * 0.5 + (c + 0.5) * sz / nz, sx / nx * 0.5, sy / ny * 0.5, sz / nz * 0.5);
  }
  // Éclats, poussière, étincelles et bruit selon la matière.
  effets(o, vs, vd) {
    const T = o.T, s = o.cs, d = o.cd, g = this.sol(s, d), V = Math.hypot(vs, vd), k = clamp(V / 30, 0.15, 1), snd = this.sound;
    const gros = clamp((o.hs + o.hd) * 0.6, 0.4, 2.5);
    if (T.mat === 'bois') { this.copeaux(s, g + 0.6, d, Math.floor(6 + gros * 6), [0.36, 0.26, 0.17], vs, vd); this.poussiere(s, g + 0.4, d, Math.floor(2 + gros * 2), [0.50, 0.44, 0.36], vs * 0.2, vd * 0.2); }
    else if (T.mat === 'pierre') { this.copeaux(s, g + 0.4, d, 10, [0.42, 0.39, 0.35], vs, vd); this.poussiere(s, g + 0.4, d, 4, [0.55, 0.51, 0.46], vs * 0.2, vd * 0.2); }
    else if (T.mat === 'plante') this.copeaux(s, g + 0.6, d, 18, [0.06, 0.11, 0.03], vs, vd, 2.5);
    else if (T.mat === 'verre') this.verre(s, g + 1.2, d, 24, vs * 0.4, 3, vd * 0.4);
    else if (T.mat === 'metal') for (let i = 0; i < 8; i++) this.etincelle(s, g + 0.3 + this.rnd() * 0.5, d, vs * 0.6, vd * 0.6, 3 + V * 0.1);
    if (T.elec) for (let i = 0; i < 26; i++) this.etincelle(s + (this.rnd() - 0.5) * o.hs * 2, g + 0.5 + this.rnd() * 4, d, vs * 0.3, vd * 0.3, 5);
    if (d > 19.6 && g < -0.1) this.poussiere(s, g + 0.3, d, Math.floor(3 + gros * 2), SABLE, vs * 0.3, vd * 0.3);
    if (T.geyser) { this.jets.push({ s, d, y: g, t: 0, dur: 7.5 }); snd.play('vapeur', { gain: 0.55, rate: 0.75 }); }
    // bruit
    if (T.m >= 300) snd.event('choc', clamp(0.3 + k * 0.5 * Math.min(1, T.m / 700), 0.3, 0.9));
    else if (this.tSon > 0.05) {
      this.tSon = 0;
      if (T.mat === 'verre') snd.play(this.rnd() < 0.5 ? 'verre_1' : 'verre_2', { gain: 0.4 + 0.4 * k, rate: 0.95 + this.rnd() * 0.2 });
      else snd.play(this.rnd() < 0.5 ? 'choc_leger_1' : 'choc_leger_2', { gain: 0.3 + 0.5 * k, rate: (T.mat === 'metal' ? 1.2 : T.mat === 'toile' ? 0.6 : 0.85) + this.rnd() * 0.15 });
      if (T.m >= 40) snd.play('debris', { gain: 0.2 + 0.3 * k, rate: 0.9 + this.rnd() * 0.3, dans: 0.12 });
    }
    if (T.mat === 'verre' && T.m >= 300) snd.play('verre_1', { gain: 0.8, rate: 0.9, dans: 0.03 });
  }

  // Un palmier percuté : il quitte le décor (et la table des ombres), bascule dans le sens du choc et reste couché.
  abattre(q, cy, sy, v, de = null) {      // de : ce qui le frappe (une épave), sinon la voiture du joueur
    const w = this.world;
    q.parti = true;
    this.partis.set(q.k, q.s);
    w.palms[q.idx * 8 + 1] = -1e4; this.sale |= 2;
    // rangées de la promenade : l'ombre et la jardinière se lisent dans la table, octet 3 à 0 = abattu
    if (q.d === 9.4 || q.d === 17.2) {
      const row = q.d === 9.4 ? 0 : 1, kk = Math.round(q.s / (row ? 21 : 13)), i = (row * 1024 + (((kk % 1024) + 1024) % 1024)) * 4 + 3;
      if (!this.marques.has(q.k)) { this.marques.set(q.k, { i, v: w.palmTable[i], s: q.s }); w.palmTable[i] = 0; this.majTable(); }
      if (row === 0) for (const o of this.liste) if (!o.parti && o.type === 'guirlande' && Math.abs(o.cs - q.s) < 9) this.casser(o, 0, 0, q.s, q.d);
    }
    // il tombe vers l'avant, un peu du côté opposé au point touché
    const p = de || w.p, r = -(q.s - p.s) * sy + (q.d - p.d) * cy, an = Math.atan2(sy, cy) + clamp(r, -1, 1) * 0.5 + (this.rnd() - 0.5) * 0.3;
    const ds = Math.cos(an), dd = Math.sin(an), gb = this.sol(q.s + ds * q.h, q.d + dd * q.h);
    if (this.chus.length >= MAXCHUS) this.chus.shift();
    this.chus.push({ s: q.s, d: q.d, y: q.y, h: q.h, rot: q.rot, lx: q.lx, lz: q.lz, sc: q.sc, ds, dd, ang: 0.02, w: clamp(v * 0.035, 0.35, 1.5), max: Math.acos(clamp((gb - q.y + 0.35) / q.h, -0.4, 0.4)), gb, pose: false, rebond: false });
    this.copeaux(q.s, q.y + 0.5, q.d, 12, [0.30, 0.25, 0.19], v * cy, v * sy);
    this.copeaux(q.s, q.y + q.h, q.d, 14, [0.07, 0.12, 0.03], v * cy * 0.2, v * sy * 0.2, 2.2);
    this.score.casse(TYPES.palmier.pts, TYPES.palmier.nom);
    this.sound.event('choc', clamp(0.35 + v / 60, 0.4, 0.8));
    this.stats.casses++; this.stats.palmiers++; this.stats.parType.palmier = (this.stats.parType.palmier || 0) + 1;
  }
  stepChus(dt) {
    const p = this.world.p, L = this.chus;
    for (let i = L.length - 1; i >= 0; i--) {
      const q = L[i];
      if (q.s < p.s - 170) { L.splice(i, 1); continue; }
      if (q.pose) continue;
      q.w += 1.55 * Math.sin(Math.max(q.ang, 0.05)) * dt;
      q.ang += q.w * dt;
      if (q.ang < q.max) continue;
      q.ang = q.max;
      if (!q.rebond) {
        // il touche le sol : poussière, feuilles, et ce qui se trouvait dessous casse aussi
        q.rebond = true;
        const vt = q.w * q.h, loin = Math.abs(q.s - p.s) > 90;
        q.w = q.w > 0.7 ? -q.w * 0.2 : 0;
        if (!loin) {
          for (let k = 1; k <= 6; k++) this.poussiere(q.s + q.ds * q.h * k / 6, q.gb + 0.3, q.d + q.dd * q.h * k / 6, 2, q.d > 19.6 ? SABLE : [0.5, 0.46, 0.4], 0, 0);
          this.copeaux(q.s + q.ds * q.h, q.gb + 0.8, q.d + q.dd * q.h, 22, [0.07, 0.12, 0.03], q.ds * 3, q.dd * 3, 2.2);
          this.sound.play('choc_moyen_1', { gain: clamp(1.1 - Math.abs(q.s - p.s) / 70, 0.15, 0.8), rate: 0.6 });
          this.sound.play('debris', { gain: 0.3, rate: 0.7, dans: 0.08 });
          if (Math.abs(q.s - p.s) < 30) this.secousse = Math.max(this.secousse, 0.05);
        }
        for (const o of this.liste) {
          if (o.parti || o.T.mur || o.T.accroche || !o.bas.length) continue;
          const t = (o.cs - q.s) * q.ds + (o.cd - q.d) * q.dd, perp = Math.abs(-(o.cs - q.s) * q.dd + (o.cd - q.d) * q.ds);
          if (t > 1.5 && t < q.h + 2 && perp < 0.6 + Math.min(o.hs, o.hd) + (t > q.h - 2.5 ? 1.8 : 0)) this.casser(o, q.ds * vt * 0.4, q.dd * vt * 0.4, o.cs - q.ds, o.cd - q.dd);
        }
      } else if (q.w >= 0) { q.pose = true; q.w = 0; }
    }
  }

  // ---------- morceaux ----------
  // Une boîte de demi-côtés (hs le long de la route, hy en hauteur, hd en travers), lancée à (vs, vy, vd).
  morceau(s, y, d, hs, hy, hd, style, r, g, b, seed, vs, vy, vd, life) {
    const M = this.M;
    let i = M.n;
    if (i >= MAXM) { i = -1; let lo = 1e9; for (let k = 0; k < MAXM; k++) if (M.rest[k] && M.life[k] < lo) { lo = M.life[k]; i = k; } if (i < 0) return; }
    else M.n++;
    M.s[i] = s; M.y[i] = y; M.d[i] = d; M.v[i * 3] = vs; M.v[i * 3 + 1] = vy; M.v[i * 3 + 2] = vd;
    M.q[i * 4] = 1; M.q[i * 4 + 1] = 0; M.q[i * 4 + 2] = 0; M.q[i * 4 + 3] = 0;
    const k = clamp(4 / Math.max(hs, hy, hd, 0.25), 2, 16) * (0.4 + Math.hypot(vs, vd) / 20);
    for (let j = 0; j < 3; j++) M.w[i * 3 + j] = (this.rnd() - 0.5) * k;
    M.h[i * 3] = hs; M.h[i * 3 + 1] = hy; M.h[i * 3 + 2] = hd;
    M.col[i * 4] = r; M.col[i * 4 + 1] = g; M.col[i * 4 + 2] = b; M.col[i * 4 + 3] = seed;
    M.style[i] = style; M.life[i] = life + this.rnd() * 10; M.rest[i] = 0;
  }
  stepMorceaux(dt) {
    const M = this.M, p = this.world.p;
    for (let i = M.n - 1; i >= 0; i--) {
      M.life[i] -= dt * (M.rest[i] ? 1 : 0.25);
      if (M.life[i] <= 0 || M.s[i] < p.s - 80) {
        const j = --M.n;
        if (i !== j) {
          M.s[i] = M.s[j]; M.d[i] = M.d[j]; M.y[i] = M.y[j]; M.life[i] = M.life[j]; M.rest[i] = M.rest[j]; M.style[i] = M.style[j];
          for (let k = 0; k < 3; k++) { M.v[i * 3 + k] = M.v[j * 3 + k]; M.w[i * 3 + k] = M.w[j * 3 + k]; M.h[i * 3 + k] = M.h[j * 3 + k]; }
          for (let k = 0; k < 4; k++) { M.q[i * 4 + k] = M.q[j * 4 + k]; M.col[i * 4 + k] = M.col[j * 4 + k]; }
        }
        continue;
      }
      if (M.rest[i]) continue;
      const v = i * 3, q = i * 4;
      M.v[v + 1] -= G * dt;
      M.s[i] += M.v[v] * dt; M.y[i] += M.v[v + 1] * dt; M.d[i] += M.v[v + 2] * dt;
      let qw = M.q[q], qx = M.q[q + 1], qy = M.q[q + 2], qz = M.q[q + 3];
      const wx = M.w[v], wy = M.w[v + 1], wz = M.w[v + 2], hw = 0.5 * dt;
      const nw = qw - hw * (wx * qx + wy * qy + wz * qz), nx = qx + hw * (wx * qw + wy * qz - wz * qy), ny = qy + hw * (wy * qw + wz * qx - wx * qz), nz = qz + hw * (wz * qw + wx * qy - wy * qx);
      const nl = 1 / (Math.hypot(nw, nx, ny, nz) || 1);
      qw = M.q[q] = nw * nl; qx = M.q[q + 1] = nx * nl; qy = M.q[q + 2] = ny * nl; qz = M.q[q + 3] = nz * nl;
      // hauteur d'appui de la boîte dans cette orientation
      const r0 = 2 * (qx * qy + qw * qz), r1 = 1 - 2 * (qx * qx + qz * qz), r2 = 2 * (qy * qz - qw * qx);
      const hx = M.h[v], hy = M.h[v + 1], hz = M.h[v + 2];
      const g = this.sol(M.s[i], M.d[i]), sup = g + Math.abs(r0) * hx + Math.abs(r1) * hy + Math.abs(r2) * hz;
      if (M.y[i] >= sup) continue;
      M.y[i] = sup;
      const vin = -M.v[v + 1];
      if (vin > 0) {
        M.v[v + 1] = vin > 0.9 ? vin * 0.28 : 0;
        M.v[v] *= 0.72; M.v[v + 2] *= 0.72;
        if (vin > 0.9) { M.w[v] = M.w[v] * 0.6 + (this.rnd() - 0.5) * vin * 2; M.w[v + 2] = M.w[v + 2] * 0.6 + (this.rnd() - 0.5) * vin * 2; M.w[v + 1] *= 0.8; }
      }
      if (Math.abs(M.v[v + 1]) < 0.4) {
        // elle se couche : son axe le plus fin finit vertical
        const f = Math.exp(-dt * 5); M.v[v] *= f; M.v[v + 2] *= f;
        const k = hx <= hy && hx <= hz ? 0 : hy <= hz ? 1 : 2;
        const ax = k === 0 ? 1 - 2 * (qy * qy + qz * qz) : k === 1 ? 2 * (qx * qy - qw * qz) : 2 * (qx * qz + qw * qy);
        const ay = k === 0 ? r0 : k === 1 ? r1 : r2;
        const az = k === 0 ? 2 * (qx * qz - qw * qy) : k === 1 ? 2 * (qy * qz + qw * qx) : 1 - 2 * (qx * qx + qy * qy);
        const sg = ay >= 0 ? 1 : -1;
        M.w[v] = -az * sg * 9; M.w[v + 1] *= 0.9; M.w[v + 2] = ax * sg * 9;
        if (Math.abs(ay) > 0.996 && Math.hypot(M.v[v], M.v[v + 2]) < 0.2) { M.rest[i] = 1; M.y[i] = g + Math.min(hx, hy, hz); }
      }
    }
  }

  // ---------- particules ----------
  // kind 0 bouffée, 1 trait (grain, goutte), 2 étincelle, 3 éclat. grow : croissance (bouffée) ou vitesse de chute limite (éclat). lum : éclat au soleil.
  grain(kind, s, y, d, vs, vy, vd, life, size, r, g, b, a, grow = 0, lum = 0) {
    const P = this.Gr;
    if (P.n >= MAXG || (kind === 0 && P.n > MAXG - 300)) return;
    const i = P.n++;
    P.kind[i] = kind; P.pose[i] = 0; P.s[i] = s; P.y[i] = y; P.d[i] = d; P.vs[i] = vs; P.vy[i] = vy; P.vd[i] = vd;
    P.life[i] = P.max[i] = life; P.size[i] = size; P.grow[i] = grow; P.r[i] = r; P.g[i] = g; P.b[i] = b; P.a[i] = a;
    P.rot[i] = this.rnd() * 6.283; P.vrot[i] = (this.rnd() - 0.5) * (kind === 3 ? 18 : 1.2); P.gy[i] = kind === 0 ? this.sol(s, d) : 0; P.lum[i] = lum;
  }
  etincelle(s, y, d, bvs, bvd, sp) {
    const an = this.rnd() * 6.283, el = this.rnd() * 1.2, v = sp * (0.35 + this.rnd() * 0.9), hot = 0.5 + this.rnd() * 0.5;
    this.grain(2, s, y, d, bvs * (0.3 + this.rnd() * 0.5) + Math.cos(an) * Math.cos(el) * v, Math.sin(el) * v * 0.9 + 0.6, bvd * (0.3 + this.rnd() * 0.5) + Math.sin(an) * Math.cos(el) * v,
      0.25 + this.rnd() * 0.7, 0.010 + this.rnd() * 0.016, 16 * hot, 7.5 * hot * hot, 1.6 * hot * hot * hot, 1);
  }
  verre(s, y, d, n, vs, sp, vd = 0) {
    for (let i = 0; i < n; i++) {
      const an = this.rnd() * 6.283, v = 0.5 + this.rnd() * sp;
      this.grain(3, s + (this.rnd() - 0.5) * 1.6, y + (this.rnd() - 0.5) * 1.4, d + (this.rnd() - 0.5) * 0.5, vs * (0.6 + this.rnd() * 0.5) + Math.cos(an) * v, 0.5 + this.rnd() * 3.5, vd + Math.abs(Math.sin(an)) * v,
        7 + this.rnd() * 6, 0.016 + this.rnd() * 0.03, 1, 1, 1, 1, 0, 1);
    }
  }
  // feuilles (chute lente) ou copeaux, cailloux
  copeaux(s, y, d, n, c, vs, vd, chute = 0) {
    for (let i = 0; i < n; i++) {
      const an = this.rnd() * 6.283, v = 0.5 + this.rnd() * 3.5, k = 0.7 + this.rnd() * 0.6;
      this.grain(3, s + (this.rnd() - 0.5) * 1.2, y + (this.rnd() - 0.5) * 0.8, d + (this.rnd() - 0.5) * 1.2, vs * (0.2 + this.rnd() * 0.6) + Math.cos(an) * v, 1 + this.rnd() * 4, vd * (0.2 + this.rnd() * 0.6) + Math.sin(an) * v,
        6 + this.rnd() * 6, chute ? 0.07 + this.rnd() * 0.09 : 0.025 + this.rnd() * 0.045, c[0] * k, c[1] * k, c[2] * k, 1, chute, 0);
    }
  }
  poussiere(s, y, d, n, c, vs, vd, taille = 1) {
    for (let i = 0; i < n; i++) {
      const k = 0.85 + this.rnd() * 0.3;
      this.grain(0, s + (this.rnd() - 0.5) * 1.6 * taille, y + this.rnd() * 0.6 * taille, d + (this.rnd() - 0.5) * 1.6 * taille, vs + (this.rnd() - 0.5) * 3, 0.5 + this.rnd() * 1.6, vd + (this.rnd() - 0.5) * 3,
        0.8 + this.rnd() * 0.8, (0.3 + this.rnd() * 0.35) * taille, c[0] * k, c[1] * k, c[2] * k, 0.20, 0.9 + this.rnd() * 0.7, 0.3);
    }
  }
  stepGrains(dt) {
    const P = this.Gr, F = this.GF;
    for (let i = P.n - 1; i >= 0; i--) {
      P.life[i] -= dt;
      if (P.life[i] <= 0) {
        const j = --P.n;
        if (i !== j) for (let f = 0; f < F.length; f++) { const A = P[F[f]]; A[i] = A[j]; }
        continue;
      }
      if (P.pose[i]) continue;
      const k = P.kind[i];
      if (k === 0) {
        const dr = Math.exp(-dt * 2.2);
        P.vs[i] *= dr; P.vd[i] *= dr; P.vy[i] += (0.25 - P.vy[i]) * (1 - Math.exp(-dt * 1.6));
        P.size[i] += P.grow[i] * dt * (0.35 + 0.65 * P.life[i] / P.max[i]);
        P.s[i] += P.vs[i] * dt; P.y[i] += P.vy[i] * dt; P.d[i] += P.vd[i] * dt;
        continue;
      }
      P.vy[i] -= G * dt * (k === 2 ? 0.75 : 1);
      if (k === 3 && P.grow[i] > 0 && P.vy[i] < -P.grow[i]) { P.vy[i] = -P.grow[i]; const dr = Math.exp(-dt * 1.5); P.vs[i] *= dr; P.vd[i] *= dr; }
      P.s[i] += P.vs[i] * dt; P.y[i] += P.vy[i] * dt; P.d[i] += P.vd[i] * dt; P.rot[i] += P.vrot[i] * dt;
      if (P.vy[i] > 0) continue;
      const g = this.sol(P.s[i], P.d[i]);
      if (P.y[i] > g + 0.015) continue;
      if (k === 3) { P.y[i] = g + 0.015; P.pose[i] = 1; P.life[i] = Math.min(P.life[i], 9); P.max[i] = P.life[i]; }
      else if (k === 2 && P.vy[i] < -1.5 && P.life[i] > 0.15) { P.y[i] = g + 0.015; P.vy[i] *= -0.4; P.vs[i] *= 0.7; P.vd[i] *= 0.7; P.life[i] *= 0.5; }
      else P.life[i] = 0.0001;
    }
  }

  // ---------- par image ----------
  frame(dtReel, dt, cam, time) {
    const w = this.world, p = w.p, c = this.crash;
    this.time = time;
    if (this.secousse > 0) { if (cam && !c.cam.on) cam.shake = Math.max(cam.shake, this.secousse); this.secousse = 0; }
    this.camY += ((c.playerDyn ? 0 : this.air ? this.sol0 : this.y) - this.camY) * (1 - Math.exp(-dtReel * 5));
    if (!c.playerDyn && this.y < this.sol0 - this.enlise - 0.02) this.stats.sousSol++;
    if (!c.playerDyn) this.gerbes(dt);
    this.stepChus(dt); this.stepMorceaux(dt); this.stepGrains(dt);
    // geysers des bornes à incendie
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      j.t += dt;
      if (j.t > j.dur || j.s < p.s - 120) { this.jets.splice(i, 1); continue; }
      const k = Math.min(1, (j.dur - j.t) / 1.6);
      j.e = (j.e || 0) + dt * 90 * k;
      while (j.e >= 1) {
        j.e -= 1;
        const an = this.rnd() * 6.283, sp = this.rnd() * 1.3;
        this.grain(1, j.s, j.y + 0.3, j.d, Math.cos(an) * sp, (8.5 + this.rnd() * 3.5) * (0.5 + 0.5 * k), Math.sin(an) * sp, 1.5 + this.rnd() * 0.8, 0.035 + this.rnd() * 0.05, 0.85, 0.92, 0.96, 0.8, 0, 1);
        if (this.rnd() < 0.22) this.grain(0, j.s + Math.cos(an) * 0.4, j.y + 1 + this.rnd() * 4 * k, j.d + Math.sin(an) * 0.4, Math.cos(an) * 1.5, 1 + this.rnd() * 2, Math.sin(an) * 1.5, 1.0 + this.rnd() * 0.8, 0.5 + this.rnd() * 0.5, 0.80, 0.86, 0.90, 0.32, 1.8, 0.6);
      }
    }
  }
  // Gerbes de sable derrière les roues, éclaboussures dans l'eau, ornières.
  gerbes(dt) {
    const p = this.world.p, v = p.v, surf = this.surf, road = this.world.road;
    if (!surf || this.air || v < 2) { this.orn.fill(NaN); return; }
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), g = this.sol0;
    if (surf === 3) {
      this.orn.fill(NaN);
      this.eEau += dt * clamp(v * 5, 8, 90);
      while (this.eEau >= 1) {
        this.eEau -= 1;
        const i = Math.floor(this.rnd() * 4), lx = ROUES[i][0], lz = ROUES[i][1], s = p.s + lz * cy - lx * sy, d = p.d + lz * sy + lx * cy, co = (lx > 0 ? 1 : -1) * (2 + this.rnd() * 5);
        this.grain(1, s, g + 0.1, d, v * cy * (0.3 + this.rnd() * 0.5) - sy * co, 3 + this.rnd() * (4 + v * 0.25), v * sy * (0.3 + this.rnd() * 0.5) + cy * co, 0.5 + this.rnd() * 0.6, 0.03 + this.rnd() * 0.05, 0.85, 0.92, 0.96, 0.8, 0, 1);
        if (this.rnd() < 0.15) this.grain(0, s, g + 0.3, d, v * cy * 0.3 - sy * co * 0.4, 1.5 + this.rnd() * 2.5, v * sy * 0.3 + cy * co * 0.4, 0.6 + this.rnd() * 0.5, 0.4 + this.rnd() * 0.4, 0.80, 0.86, 0.90, 0.24, 1.4, 0.6);
      }
      return;
    }
    const C = surf === 2 ? MOUILLE : SABLE;
    this.eSable += dt * 46 * clamp(v / 22, 0.15, 1) * (1 + Math.min(1.5, Math.abs(this.vLacet) * 1.2));
    while (this.eSable >= 1) {
      this.eSable -= 1;
      const i = Math.abs(this.derape) > 0.1 && this.rnd() < 0.35 ? Math.floor(this.rnd() * 2) : 2 + Math.floor(this.rnd() * 2);
      const lx = ROUES[i][0], lz = ROUES[i][1], s = p.s + lz * cy - lx * sy, d = p.d + lz * sy + lx * cy, k = 0.85 + this.rnd() * 0.3, co = this.derape * 9;
      this.grain(0, s, g + 0.12, d, v * cy * 0.18 + (this.rnd() - 0.5) * 1.5 + sy * co, 0.8 + this.rnd() * 1.8, v * sy * 0.18 + (this.rnd() - 0.5) * 1.5 - cy * co,
        0.55 + this.rnd() * 0.6, 0.22 + this.rnd() * 0.25, C[0] * k, C[1] * k, C[2] * k, 0.42, 1.6 + this.rnd(), 0.3);
      for (let j = 0; j < 2; j++) this.grain(1, s, g + 0.08, d, v * cy * (0.05 + this.rnd() * 0.3) + (this.rnd() - 0.5) * 3 + sy * co, 1.5 + this.rnd() * (2.5 + v * 0.08), v * sy * (0.05 + this.rnd() * 0.3) + (this.rnd() - 0.5) * 3 - cy * co,
        0.35 + this.rnd() * 0.4, 0.018 + this.rnd() * 0.02, C[0] * 1.1, C[1] * 1.1, C[2] * 1.1, 0.9, 0, 0.2);
    }
    // ornières des roues arrière (coordonnées absolues : elles ne bougent pas quand le décor se reconstruit)
    for (let i = 2; i < 4; i++) {
      const lx = ROUES[i][0], lz = ROUES[i][1], s = p.s + lz * cy - lx * sy, d = p.d + lz * sy + lx * cy, a = road.at(s, this._a);
      const x = a.x + Math.cos(a.th) * d, z = a.z - Math.sin(a.th) * d, y = this.sol(s, d) + 0.012, o = (i - 2) * 3, O = this.orn;
      const dd = Math.hypot(x - O[o], z - O[o + 2]);
      if (!(dd < 4)) { O[o] = x; O[o + 1] = y; O[o + 2] = z; continue; }
      if (dd < 0.8) continue;
      const q = this.orTete * 8, R = this.Or;
      R[q] = O[o]; R[q + 1] = O[o + 1]; R[q + 2] = O[o + 2]; R[q + 3] = 0.25; R[q + 4] = x; R[q + 5] = y; R[q + 6] = z; R[q + 7] = surf === 2 ? 0.8 : 0.62;
      this.orTete = (this.orTete + 1) % MAXO; if (this.nOr < MAXO) this.nOr++;
      O[o] = x; O[o + 1] = y; O[o + 2] = z;
    }
  }

  // ---------- rendu : la voiture ----------
  // Hauteur et inclinaison de la voiture du joueur (entrée de la liste de dessin de main.js).
  decorer(e) {
    if (this.crash.playerDyn) return;
    e.y = this.y; e.pitch += this.pitch; e.roll += this.roll; e.heading += this.derape; e.yawRel += this.derape;
  }
  // Supplément de cap pour la caméra : au-delà du braquage habituel, elle tourne avec la voiture.
  capCamera() { const y = this.world.p.yaw, e = Math.abs(y) - 0.30; return this.crash.playerDyn || e <= 0 ? 0 : Math.sign(y) * e * 0.62; }
  communs(pr) { pr.set('uCasse', this.crash.playerDyn ? 0 : this.y, this.crash.playerDyn ? 0 : this.ombre, 0, 0); pr.set('uTrous', this.trous); }

  // ---------- rendu : morceaux, palmiers couchés, particules ----------
  initGL() {
    const gl = this.gl;
    this.pM = new Program(gl, MORCEAU_VS, MORCEAU_FS, 'morceaux');
    this.pG = new Program(gl, GRAIN_VS, GRAIN_FS, 'gerbes et éclats');
    this.pO = new Program(gl, ORNIERE_VS, ORNIERE_FS, 'ornières');
    const inst = (first, n, stride) => { const ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
      for (let i = 0; i < n; i++) { gl.enableVertexAttribArray(first + i); gl.vertexAttribPointer(first + i, 4, gl.FLOAT, false, stride * 4, i * 16); gl.vertexAttribDivisor(first + i, 1); } return ib; };
    // cube : 6 faces, position et normale
    const cv = [], F = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const n of F) {
      const u = n[0] ? [0, 1, 0] : [1, 0, 0], v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) cv.push(n[0] + u[0] * a + v[0] * b, n[1] + u[1] * a + v[1] * b, n[2] + u[2] * a + v[2] * b, n[0], n[1], n[2]);
    }
    let va = gl.createVertexArray();
    gl.bindVertexArray(va);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cv), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    this.mVao = { va, ib: inst(2, 5, MSTR) };
    const quad = (n, stride) => {
      const v = gl.createVertexArray();
      gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      return { va: v, ib: inst(1, n, stride) };
    };
    this.gVao = quad(4, GSTR);
    this.oVao = quad(2, 8);
    // palmiers couchés : le maillage des palmiers du décor, avec un attribut de chute en plus
    const m = palmMesh(), FL = 4;
    va = gl.createVertexArray();
    gl.bindVertexArray(va);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
    for (const [loc, size, off] of [[0, 3, 0], [1, 3, 3], [2, 2, 6], [3, 1, 8]]) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 9 * FL, off * FL); }
    const pib = inst(4, 3, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    this.pVao = { va, ib: pib, n: m.idx.length };
    gl.bindVertexArray(null);
  }
  // Remplit le tampon des particules pour un groupe : 0 éclats opaques, 1 bouffées et traits, 2 étincelles.
  remplir(grp) {
    const P = this.Gr, B = this.gBuf, road = this.world.road, a = this._a, ox = this.world.origin.x, oz = this.world.origin.z;
    let n = 0;
    for (let i = 0; i < P.n; i++) {
      const k = P.kind[i];
      if ((grp === 0 && k !== 3) || (grp === 1 && k > 1) || (grp === 2 && k !== 2)) continue;
      road.at(P.s[i], a);
      const ct = Math.cos(a.th), st = Math.sin(a.th), o = n++ * GSTR, lf = P.life[i] / P.max[i];
      B[o] = a.x + ct * P.d[i] - ox; B[o + 1] = P.y[i]; B[o + 2] = a.z - st * P.d[i] - oz;
      B[o + 3] = k === 3 ? P.size[i] * Math.min(1, P.life[i]) : P.size[i];
      B[o + 4] = P.r[i]; B[o + 5] = P.g[i]; B[o + 6] = P.b[i];
      B[o + 7] = k === 0 ? P.a[i] * Math.min(1, lf * 2.5) * Math.min(1, (1 - lf) * 8 + 0.2) : k === 3 ? 1 : P.a[i] * Math.min(1, lf * 3);
      if (k === 1 || k === 2) { const f = k === 2 ? 0.030 : 0.022; B[o + 8] = (st * P.vs[i] + ct * P.vd[i]) * f; B[o + 9] = P.vy[i] * f; B[o + 10] = (ct * P.vs[i] - st * P.vd[i]) * f; }
      else { B[o + 8] = P.rot[i]; B[o + 9] = P.gy[i]; B[o + 10] = (i * 0.618) % 1; }
      B[o + 11] = 0; B[o + 12] = k; B[o + 13] = P.lum[i]; B[o + 14] = 0; B[o + 15] = 0;
    }
    return n;
  }
  // Passe opaque, juste après le décor : morceaux, palmiers couchés, éclats.
  dessinerOpaque(setCommon, pPalm) {
    const gl = this.gl, M = this.M, w = this.world, road = w.road, a = this._a, ox = w.origin.x, oz = w.origin.z;
    if (M.n) {
      const B = this.mBuf;
      for (let i = 0; i < M.n; i++) {
        const o = i * MSTR;
        road.at(M.s[i], a);
        B[o] = a.x + Math.cos(a.th) * M.d[i] - ox; B[o + 1] = M.y[i]; B[o + 2] = a.z - Math.sin(a.th) * M.d[i] - oz; B[o + 3] = a.th;
        B[o + 4] = M.q[i * 4 + 1]; B[o + 5] = M.q[i * 4 + 2]; B[o + 6] = M.q[i * 4 + 3]; B[o + 7] = M.q[i * 4];
        B[o + 8] = M.h[i * 3]; B[o + 9] = M.h[i * 3 + 1]; B[o + 10] = M.h[i * 3 + 2]; B[o + 11] = M.style[i];
        B[o + 12] = M.col[i * 4]; B[o + 13] = M.col[i * 4 + 1]; B[o + 14] = M.col[i * 4 + 2]; B[o + 15] = M.col[i * 4 + 3];
        B[o + 16] = M.s[i]; B[o + 17] = M.d[i]; B[o + 18] = M.rest[i] ? Math.min(1, M.life[i] / 0.6) : 1; B[o + 19] = 0;
      }
      setCommon(this.pM);
      gl.bindVertexArray(this.mVao.va);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.mVao.ib); gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, M.n * MSTR), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, M.n);
    }
    if (this.chus.length) {
      const B = this.pBuf, L = this.chus;
      for (let i = 0; i < L.length; i++) {
        const q = L[i], o = i * 12;
        road.at(q.s, a);
        const ct = Math.cos(a.th), st = Math.sin(a.th);
        B[o] = a.x + ct * q.d - ox; B[o + 1] = q.y; B[o + 2] = a.z - st * q.d - oz; B[o + 3] = q.h;
        B[o + 4] = q.rot; B[o + 5] = q.lx; B[o + 6] = q.lz; B[o + 7] = q.sc;
        B[o + 8] = st * q.ds + ct * q.dd; B[o + 9] = ct * q.ds - st * q.dd; B[o + 10] = q.ang; B[o + 11] = q.gb;
      }
      setCommon(pPalm);
      gl.bindVertexArray(this.pVao.va);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.pVao.ib); gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, L.length * 12), gl.DYNAMIC_DRAW);
      gl.drawElementsInstanced(gl.TRIANGLES, this.pVao.n, gl.UNSIGNED_SHORT, 0, L.length);
    }
    if (this.Gr.n) {
      const n = this.remplir(0);
      if (n) {
        setCommon(this.pG);
        gl.bindVertexArray(this.gVao.va);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.gVao.ib); gl.bufferData(gl.ARRAY_BUFFER, this.gBuf.subarray(0, n * GSTR), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, n);
      }
    }
    gl.bindVertexArray(null);
  }
  // Passe des effets, avant ceux du crash : ornières, bouffées et traits, étincelles. Rend l'état GL comme il l'a trouvé.
  dessinerFx(setCommon) {
    const gl = this.gl, P = this.Gr;
    if (!this.nOr && !P.n) return;
    const ox = this.world.origin.x, oz = this.world.origin.z;
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(false);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    if (this.nOr) {
      const R = this.Or, B = this.oBuf;
      for (let i = 0; i < this.nOr; i++) { const k = i * 8; B[k] = R[k] - ox; B[k + 1] = R[k + 1]; B[k + 2] = R[k + 2] - oz; B[k + 3] = R[k + 3]; B[k + 4] = R[k + 4] - ox; B[k + 5] = R[k + 5]; B[k + 6] = R[k + 6] - oz; B[k + 7] = R[k + 7]; }
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2);
      setCommon(this.pO);
      gl.bindVertexArray(this.oVao.va);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.oVao.ib); gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, this.nOr * 8), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, this.nOr);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    if (P.n) {
      let lie = false;
      for (let grp = 1; grp < 3; grp++) {
        const n = this.remplir(grp);
        if (!n) continue;
        if (!lie) { setCommon(this.pG); gl.bindVertexArray(this.gVao.va); gl.bindBuffer(gl.ARRAY_BUFFER, this.gVao.ib); lie = true; }
        if (grp === 2) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
        gl.bufferData(gl.ARRAY_BUFFER, this.gBuf.subarray(0, n * GSTR), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, n);
      }
    }
    gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
  }
}
