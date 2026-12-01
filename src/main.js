// Low Sun : boucle de jeu, rendu, commandes.
import { Program, makeTexture, makeTarget, freeTarget, perspective, viewFromBasis, mul4, v3 } from './glx.js';
import { STRIP_VS, ROAD_FS, RIGHT_FS, LEFT_FS, OCEAN_VS, OCEAN_FS, SKY_VS, SKY_FS } from './sh_world.js';
import { BOX_VS, BOX_FS, PALM_VS, PALM_FS, PEOPLE_VS, PEOPLE_FS, CARD_VS, CARD_FS, BIRD_VS, BIRD_FS } from './sh_objects.js';
import { CAR_VS, CAR_FS } from './sh_car.js';
import { FS_VS, DOWN_FS, UP_FS, COMPOSITE_FS, FINAL_FS } from './sh_post.js';
import { World, CAR_PAINTS, mulberry32, JCT } from './world.js';
import { boxMesh, cubeMesh, palmMesh } from './meshes.js';
import { Sound } from './audio.js';
// >>> MAILLAGE
import { CarMesh } from './carmesh.js';
// <<< MAILLAGE
// >>> POINTS
import { Score } from './score.js';
// <<< POINTS
// >>> PIETONS
import { Pietons3d, PORTEE } from './pietons3d.js';
// <<< PIETONS
// >>> CRASH mode crash
import { Crash } from './crash.js';
// <<< CRASH
// >>> CASSE rouler partout, tout casser
import { Casse } from './casse.js';
// <<< CASSE

const Q = new URLSearchParams(location.search);
const num = (k, d) => (Q.has(k) && !Number.isNaN(parseFloat(Q.get(k))) ? parseFloat(Q.get(k)) : d);
const CAP = Q.has('cap');
const canvas = document.getElementById('c');
const hint = document.getElementById('hint');
const errBox = document.getElementById('err');
const fail = (msg) => { errBox.textContent = msg; errBox.style.display = 'block'; console.error(msg); };

const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: CAP });
if (!gl) { fail('WebGL2 indisponible sur cet appareil.'); throw new Error('no webgl2'); }

let LDR = Q.has('ldr') || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
const hdrFmt = () => (LDR
  ? { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE }
  : { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT });
if (!LDR) { const t = makeTarget(gl, 4, 4, hdrFmt(), true); if (!t.ok) LDR = true; freeTarget(gl, t); }
const ldrFmt = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };

// --- monde et textures de données ---
const world = new World();
world.p.s = num('s0', 40);
world.p.d = num('d0', 1.95);
world.cruise = num('cruise', 21);
world.p.v = world.cruise;
const sound = new Sound();
// >>> CRASH
const crash = new Crash({ gl, world, sound, Q });
// >>> POINTS
const score = new Score({ crash, hud: Q.get('hud') !== '0' });
// <<< POINTS
// >>> SONS le son connaît la circulation (souffle des voitures croisées) ; l'IA de bord commente, avec sous-titres
sound.world = world;
sound.voixOn = Q.get('voix') !== '0';
let remisesVues = 0;
const subBox = document.getElementById('sub');
let subTimer = 0;
sound.onSub = (texte, duree) => {
  if (!subBox || Q.get('hud') === '0') return;
  subBox.innerHTML = '<b>Murphy</b>'; subBox.appendChild(document.createTextNode(texte));
  subBox.classList.add('on'); clearTimeout(subTimer); subTimer = setTimeout(() => subBox.classList.remove('on'), duree * 1000);
};
score.onEvent = (e) => { if (e) sound.say(e, e !== 'choc_leger'); };
// >>> POINTS fin de partie : on repart de zéro ailleurs sur la carte (le fondu au noir cache le saut) ; classement avec L ou en touchant le score
score.onFin = () => {
  const k = 1 + Math.floor(Math.random() * 14), ou = [-640, -330, 130, 470][Math.floor(Math.random() * 4)];
  world.p.s = k * JCT + ou; world.p.d = Math.random() < 0.5 ? 1.95 : 5.45;
  if (crash.pb) { crash.pb.s = world.p.s; crash.pb.d = world.p.d; }
  cam.d = world.p.d;
};
{
  const sb = document.getElementById('score'), tb = document.getElementById('top');
  if (sb) sb.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); score.classement(); });
  if (tb) tb.addEventListener('pointerdown', (e) => { if (e.target.closest('ol, .n')) { e.stopPropagation(); return; } e.preventDefault(); e.stopPropagation(); score.classement(false); });
  addEventListener('keydown', (e) => { if ((e.key === 'l' || e.key === 'L') && !e.repeat) score.classement(); });
}
// <<< POINTS
// radio de bord : titre affiché quelques secondes, bouton ou touche R pour changer de morceau
sound.radioOn = Q.get('radio') !== '0';
const radioBox = document.getElementById('radio'), radioBtn = document.getElementById('radiobtn');
let radioTimer = 0;
sound.onRadio = (titre, station) => {
  if (!radioBox || Q.get('hud') === '0') return;
  radioBox.innerHTML = '<span></span><b></b>'; radioBox.firstChild.textContent = station; radioBox.lastChild.textContent = titre;
  radioBox.classList.add('on'); clearTimeout(radioTimer); radioTimer = setTimeout(() => radioBox.classList.remove('on'), 5000);
};
if (radioBtn) {
  if (!sound.radioOn || Q.get('hud') === '0') radioBtn.style.display = 'none';
  radioBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); sound.start(); sound.radioSuivant(); });
}
// <<< SONS
// <<< CRASH
{
  const nd = new Uint8Array(256 * 256 * 4), r = mulberry32(12345);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.floor(r() * 256);
  var noiseTex = makeTexture(gl, 256, 256, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, wrap: gl.REPEAT, data: nd, mips: true });
  var palmTex = makeTexture(gl, 1024, 2, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, data: world.palmTable });
}
// >>> CASSE
const casse = new Casse({ gl, world, crash, score, sound, palmTex });
// <<< CASSE

// --- programmes ---
const P = {};
try {
  P.road = new Program(gl, STRIP_VS, ROAD_FS, 'route');
  P.right = new Program(gl, STRIP_VS, RIGHT_FS, 'plage');
  P.left = new Program(gl, STRIP_VS, LEFT_FS, 'ville');
  P.ocean = new Program(gl, OCEAN_VS, OCEAN_FS, 'mer');
  P.sky = new Program(gl, SKY_VS, SKY_FS, 'ciel');
  P.box = new Program(gl, BOX_VS, BOX_FS, 'boites');
  P.palm = new Program(gl, PALM_VS, PALM_FS, 'palmiers');
  P.people = new Program(gl, PEOPLE_VS, PEOPLE_FS, 'passants');
  P.card = new Program(gl, CARD_VS, CARD_FS, 'ombres');
  P.bird = new Program(gl, BIRD_VS, BIRD_FS, 'mouettes');
  P.car = new Program(gl, CAR_VS, CAR_FS, 'voiture');
  P.down = new Program(gl, FS_VS, DOWN_FS, 'halo-reduction');
  P.up = new Program(gl, FS_VS, UP_FS, 'halo-agrandissement');
  P.comp = new Program(gl, FS_VS, COMPOSITE_FS, 'composition');
  P.final = new Program(gl, FS_VS, FINAL_FS, 'final');
} catch (e) { fail(String(e.message || e)); throw e; }

// --- géométrie ---
const F = Float32Array.BYTES_PER_ELEMENT;
const mkVao = (fn) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); fn(); gl.bindVertexArray(null); return v; };
const attr = (loc, size, stride, off, div = 0) => {
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
  gl.vertexAttribDivisor(loc, div);
};
const staticBuf = (target, data) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
const dynBuf = (bytes) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW); return b; };

const strips = {};
for (const [name, arr, k] of [['road', world.roadV, 2], ['right', world.rightV, world.rightK], ['left', world.leftV, world.leftK]]) {
  const idx = World.stripIndices(world.ROWS, k);
  let vb;
  const va = mkVao(() => {
    vb = dynBuf(arr.byteLength);
    attr(0, 3, 6 * F, 0); attr(1, 3, 6 * F, 3 * F);
    staticBuf(gl.ELEMENT_ARRAY_BUFFER, idx);
  });
  strips[name] = { va, vb, arr, n: idx.length };
}
const inst = {};
{
  const m = boxMesh();
  let ib, vb, eb;
  const va = mkVao(() => {
    vb = staticBuf(gl.ARRAY_BUFFER, m.v);
    attr(0, 3, 6 * F, 0); attr(1, 3, 6 * F, 3 * F);
    ib = dynBuf(world.boxes.byteLength);
    for (let i = 0; i < 4; i++) attr(2 + i, 4, 16 * F, i * 4 * F, 1);
    eb = staticBuf(gl.ELEMENT_ARRAY_BUFFER, m.idx);
  });
  // GRAPPES : un second VAO sur les mêmes tampons, dont on déplace le début des instances pour dessiner une grappe à la fois
  const vaG = mkVao(() => {
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    attr(0, 3, 6 * F, 0); attr(1, 3, 6 * F, 3 * F);
    gl.bindBuffer(gl.ARRAY_BUFFER, ib);
    for (let i = 0; i < 4; i++) attr(2 + i, 4, 16 * F, i * 4 * F, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eb);
  });
  inst.box = { va, vaG, ib, n: m.idx.length };
  let ib2;
  const va2 = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, m.v);
    attr(0, 3, 6 * F, 0); attr(1, 3, 6 * F, 3 * F);
    ib2 = dynBuf(900 * 16 * F);
    for (let i = 0; i < 4; i++) attr(2 + i, 4, 16 * F, i * 4 * F, 1);
    staticBuf(gl.ELEMENT_ARRAY_BUFFER, m.idx);
  });
  inst.carbox = { va: va2, ib: ib2, n: m.idx.length };
  let ib3;
  const va3 = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, m.v);
    attr(0, 3, 6 * F, 0); attr(1, 3, 6 * F, 3 * F);
    ib3 = dynBuf(900 * 16 * F);
    for (let i = 0; i < 4; i++) attr(2 + i, 4, 16 * F, i * 4 * F, 1);
    staticBuf(gl.ELEMENT_ARRAY_BUFFER, m.idx);
  });
  inst.carboxAll = { va: va3, ib: ib3, n: m.idx.length };
}
{
  // LOD : les indices des trois niveaux de détail à la suite ; le début des instances se déplace pour dessiner une tranche ou une grappe
  const m = palmMesh();
  let ib;
  const va = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, m.v);
    attr(0, 3, 9 * F, 0); attr(1, 3, 9 * F, 3 * F); attr(2, 2, 9 * F, 6 * F); attr(3, 1, 9 * F, 8 * F);
    ib = dynBuf(world.palms.byteLength);
    attr(4, 4, 8 * F, 0, 1); attr(5, 4, 8 * F, 4 * F, 1);
    staticBuf(gl.ELEMENT_ARRAY_BUFFER, m.idxLod);
  });
  inst.palm = { va, ib, lod: m.lod };
}
{
  let ib;
  const va = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, 1, 1, -1, 1]));
    attr(0, 2, 2 * F, 0);
    ib = dynBuf(world.people.byteLength);
    attr(1, 4, 8 * F, 0, 1); attr(2, 4, 8 * F, 4 * F, 1);
  });
  inst.people = { va, ib };
}
{
  let ib;
  const va = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]));
    attr(0, 2, 2 * F, 0);
    ib = dynBuf(world.cards.byteLength);
    attr(1, 4, 8 * F, 0, 1); attr(2, 4, 8 * F, 4 * F, 1);
  });
  inst.card = { va, ib };
}
const carMesh = cubeMesh();
const carVao = mkVao(() => { staticBuf(gl.ARRAY_BUFFER, carMesh.v); attr(0, 3, 3 * F, 0); staticBuf(gl.ELEMENT_ARRAY_BUFFER, carMesh.idx); });
const birdVao = mkVao(() => { staticBuf(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1])); attr(0, 2, 2 * F, 0); });
const oceanVao = mkVao(() => { staticBuf(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1])); attr(0, 2, 2 * F, 0); });
const emptyVao = gl.createVertexArray();

// On redéclare chaque tampon au lieu de l'écraser : le GPU n'a pas à attendre l'image en cours.
const put = (buf, arr, n) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, n === undefined ? arr : arr.subarray(0, Math.max(n, 8)), gl.DYNAMIC_DRAW); };
// LOD GRAPPES : dessine les instances debut à debut + n d'un tampon d'instances (WebGL2 n'a pas d'instance de départ : on déplace les pointeurs)
function palmiers(debut, n, niveau) {
  if (n <= 0) return;
  const l = inst.palm.lod[niveau];
  gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 8 * F, debut * 8 * F); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 8 * F, debut * 8 * F + 4 * F);
  gl.drawElementsInstanced(gl.TRIANGLES, l.n, gl.UNSIGNED_SHORT, l.debut * 2, n);
}
// GRAPPES (l'équivalent des « meshlets » pour un décor instancié) : boîtes et palmiers sont rangés en paquets voisins, chacun avec sa
// sphère englobante (world.grB, world.grP). Une vue ne dessine que les paquets dont la sphère touche sa pyramide : la caméra du jeu
// (surtout dans les plans de crash, qui regardent de côté ou en arrière, loin des 1,6 km de décor devant), et chaque face du cube
// d'environnement (une pyramide à 90°). Les paquets voisins partent d'un seul appel. Résultat identique à « tout dessiner ».
const VUE = { pos: null, f: null, r: null, u: null, tx: 1, ty: 1, kx: 1.4143, ky: 1.4143 };
function viser(pos, f, r, u, tx, ty) { VUE.pos = pos; VUE.f = f; VUE.r = r; VUE.u = u; VUE.tx = tx; VUE.ty = ty; VUE.kx = Math.hypot(1, tx); VUE.ky = Math.hypot(1, ty); }
function voit(G, g) {
  const V = VUE, x = G[g + 2] - V.pos[0], y = G[g + 3] - V.pos[1], z = G[g + 4] - V.pos[2], r = G[g + 5];
  const zf = x * V.f[0] + y * V.f[1] + z * V.f[2];
  return zf > -r && Math.abs(x * V.r[0] + y * V.r[1] + z * V.r[2]) < zf * V.tx + r * V.kx && Math.abs(x * V.u[0] + y * V.u[1] + z * V.u[2]) < zf * V.ty + r * V.ky;
}
function drawBoxes() {
  const G = world.grB, n = world.nGrB;
  gl.bindVertexArray(inst.box.vaG); gl.bindBuffer(gl.ARRAY_BUFFER, inst.box.ib);
  for (let k = 0; k < n; k++) {
    if (!voit(G, k * 6)) continue;
    const debut = G[k * 6];
    let fin = debut + G[k * 6 + 1];
    while (k + 1 < n && voit(G, (k + 1) * 6)) { k++; fin = G[k * 6] + G[k * 6 + 1]; }
    for (let i = 0; i < 4; i++) gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, 16 * F, debut * 16 * F + i * 4 * F);
    gl.drawElementsInstanced(gl.TRIANGLES, inst.box.n, gl.UNSIGNED_SHORT, 0, fin - debut);
  }
}
// Les palmiers. Image du jeu : trois tranches de distance le long de la route (world.palmLod), chacune à son niveau de détail.
// Cube d'environnement : un niveau de moins (une face fait 256 px, un texel y couvre 6 mrad), choisi par la distance de la grappe.
function drawPalms(principal) {
  const G = world.grP, n = world.nGrP, L = world.palmLod, N = world.nPalms;
  gl.bindVertexArray(inst.palm.va); gl.bindBuffer(gl.ARRAY_BUFFER, inst.palm.ib);
  const proche = (g) => Math.hypot(G[g + 2] - ENV.pos[0], G[g + 4] - ENV.pos[2]) - G[g + 5] < 150;
  for (let k = 0; k < n; k++) {
    if (!voit(G, k * 6)) continue;
    const debut = G[k * 6], pr = principal || proche(k * 6);
    let fin = debut + G[k * 6 + 1];
    while (k + 1 < n && voit(G, (k + 1) * 6) && (principal || proche((k + 1) * 6) === pr)) { k++; fin = G[k * 6] + G[k * 6 + 1]; }
    if (!principal) { palmiers(debut, fin - debut, pr ? 1 : 2); continue; }
    // la suite de grappes visibles, découpée aux frontières des tranches de distance
    const a = Math.min(fin, Math.max(debut, L[0])), b = Math.min(fin, Math.max(debut, L[1]));
    palmiers(debut, a - debut, 0); palmiers(a, b - a, 1); palmiers(b, fin - b, 2);
  }
}
function uploadWorld(quoi = 'tout') {
  if (quoi === 'tout') {
    for (const k of ['road', 'right', 'left']) put(strips[k].vb, strips[k].arr);
    put(inst.box.ib, world.boxes, world.nBoxes * 16);
    put(inst.palm.ib, world.palms, world.nPalms * 8);
  }
  put(inst.people.ib, world.people, world.nPeople * 8);
  put(inst.card.ib, world.cards, world.nCards * 8);
}

// --- cibles de rendu et résolution ---
const SCALES = [1, 0.85, 0.72, 0.6, 0.5];
const fixedScale = num('scale', 0);
const isTouch = matchMedia('(pointer: coarse)').matches;
let scaleIdx = isTouch ? 2 : 1;
const T = { scene: null, ldr: null, down: [], up: [] };
let tirSuite = 0;      // DÉTAIL : compteur des tirages par voiture
const NB = 5;
function allocTargets() {
  freeTarget(gl, T.scene); freeTarget(gl, T.ldr);
  T.down.forEach(t => freeTarget(gl, t)); T.up.forEach(t => freeTarget(gl, t));
  const sc = fixedScale > 0 ? fixedScale : SCALES[scaleIdx];
  const w = Math.max(64, Math.round(canvas.width * sc / 2) * 2), h = Math.max(64, Math.round(canvas.height * sc / 2) * 2);
  T.scene = makeTarget(gl, w, h, hdrFmt(), 'tex');      // PROFONDEUR : la profondeur est lue par le flou de mise au point
  T.ldr = makeTarget(gl, w, h, ldrFmt);
  T.down = []; T.up = [];
  let bw = w, bh = h;
  for (let i = 0; i < NB; i++) {
    bw = Math.max(4, bw >> 1); bh = Math.max(4, bh >> 1);
    T.down.push(makeTarget(gl, bw, bh, hdrFmt()));
    T.up.push(makeTarget(gl, bw, bh, hdrFmt()));
  }
  crash.preparerProfondeur(T.scene.fb, w, h);       // À-COUP : la copie de profondeur des fumées est prête avant le premier choc
}
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, num('dpr', 2));
  let w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  const m = Math.max(w, h), cap = 1920;
  if (m > cap) { w = Math.round(w * cap / m); h = Math.round(h * cap / m); }
  w = Math.max(2, w); h = Math.max(2, h);
  if (canvas.width !== w || canvas.height !== h || !T.scene) { canvas.width = w; canvas.height = h; allocTargets(); }
}

// --- commandes ---
const input = { steer: 0, gas: 0, brake: 0 };
const keys = new Set();
const pointers = new Map();
const tilt = { on: false, raw: 0, asked: false, off: Q.get('tilt') === '0' };
let userActive = false, hintTimer = 0;
function onOrient(e) {
  if (e.beta == null || e.gamma == null) return;
  const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180;
  const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b);
  const ang = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0);
  const sx = ang === 90 ? -uy : (ang === 270 || ang === -90) ? uy : ang === 180 ? -ux : ux;
  tilt.raw = -sx;
  tilt.on = true;
}
function askTilt() {
  if (tilt.asked || tilt.off || typeof DeviceOrientationEvent === 'undefined') return;
  tilt.asked = true;
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    DeviceOrientationEvent.requestPermission().then(r => { if (r === 'granted') addEventListener('deviceorientation', onOrient); }).catch(() => { tilt.asked = false; });
  } else addEventListener('deviceorientation', onOrient);
}
function gesture() {
  sound.start();
  askTilt();
  if (!userActive) { userActive = true; hintTimer = 3.5; }
}
canvas.addEventListener('pointerdown', e => {
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  pointers.set(e.pointerId, { x0: e.clientX, x: e.clientX });
  gesture(); e.preventDefault();
});
canvas.addEventListener('pointermove', e => { const p = pointers.get(e.pointerId); if (p) p.x = e.clientX; });
const pUp = e => { pointers.delete(e.pointerId); };
canvas.addEventListener('pointerup', e => { pUp(e); askTilt(); });
canvas.addEventListener('pointercancel', pUp);
canvas.addEventListener('touchend', () => askTilt(), { passive: true });
canvas.addEventListener('contextmenu', e => e.preventDefault());
addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  keys.add(e.key.length === 1 ? e.key.toLowerCase() : e.key);
  if (e.key === 'm' || e.key === 'M') sound.setMuted(!sound.muted);
  if (e.key === 'r' || e.key === 'R') sound.radioSuivant();
  gesture();
});
addEventListener('keyup', e => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
addEventListener('blur', () => { keys.clear(); pointers.clear(); });

const BOT = Q.has('bot');
const bot = { lane: 1.95, t: 1, speed: num('speed', 0) };
function readInput(dt) {
  const p = world.p;
  if (window.__tilt !== undefined) { tilt.on = true; tilt.raw = window.__tilt; userActive = true; }
  if (window.__input) { input.steer = window.__input.steer || 0; input.gas = window.__input.gas || 0; input.brake = window.__input.brake || 0; return; }
  if (BOT || !userActive) {
    bot.t -= dt;
    // le pilote automatique double les voitures plus lentes quand l'autre file est libre
    const devant = (lane) => { let g = 1e9; for (const c of world.traffic) if (c.dir > 0 && Math.abs(c.d - lane) < 1 && c.s > p.s - 7) g = Math.min(g, c.s - p.s); return g; };
    const autre = bot.lane < 3 ? 5.45 : 1.95;
    if (bot.t < 0 && devant(bot.lane) < 24 + p.v * 1.2 && devant(autre) > devant(bot.lane) + 28) { bot.lane = autre; bot.t = 2.5; }
    input.steer = Math.max(-1, Math.min(1, (bot.lane - p.d) * 0.22 - p.yaw * 3.2));
    input.gas = bot.speed > 0 && p.v < bot.speed ? 1 : 0;
    input.brake = 0;
    return;
  }
  let st = 0;
  if (keys.has('ArrowLeft') || keys.has('a') || keys.has('q')) st -= 1;
  if (keys.has('ArrowRight') || keys.has('d')) st += 1;
  if (tilt.on) {
    let t = tilt.raw / 0.36;
    t = Math.sign(t) * Math.max(0, Math.abs(t) - 0.06) / 0.94;
    st += Math.max(-1, Math.min(1, t));
  } else if (pointers.size) {
    const first = pointers.values().next().value;
    st += Math.max(-1, Math.min(1, (first.x - first.x0) / Math.max(60, canvas.clientWidth * 0.13)));
  }
  input.steer = Math.max(-1, Math.min(1, st));
  const kb = keys.has('ArrowDown') || keys.has('s') || keys.has(' ');
  const kg = keys.has('ArrowUp') || keys.has('w') || keys.has('z');
  input.brake = (kb || pointers.size >= 2) ? 1 : 0;
  input.gas = (!input.brake && (kg || pointers.size === 1)) ? 1 : 0;
}

// --- caméra ---
const proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);
const cam = { heading: 0, d: world.p.d, pos: [0, 2.3, -7], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1], tanX: 1, tanY: 1, shake: 0 };
const tA = {};
const ORBIT = Q.has('orbit') ? num('orbit', 0) * Math.PI / 180 : null;
function updateCamera(dt) {
  const p = world.p, a = world.road.at(p.s, tA);
  const ox = world.origin.x, oz = world.origin.z;
  cam.heading += ((a.th + p.yaw * 0.30) - cam.heading) * (1 - Math.exp(-dt * 3.5));
  /* >>> CASSE hors chaussée, la caméra tourne avec la voiture */ cam.heading += casse.capCamera() * (1 - Math.exp(-dt * 3.5)); /* <<< CASSE */
  cam.d += (p.d - cam.d) * (1 - Math.exp(-dt * 6.5));
  const k = p.v / 72;
  cam.kick = (cam.kick || 0) + (Math.max(0, p.acc) / 17 - (cam.kick || 0)) * (1 - Math.exp(-dt * 3));
  const back = num('camb', 6.35) + k * 1.1 + cam.kick * 0.55, height = num('camh', 2.32), pitch = num('camp', 0.136);
  const fx = Math.sin(cam.heading), fz = Math.cos(cam.heading);
  const bx = a.x + Math.cos(a.th) * cam.d - ox, bz = a.z - Math.sin(a.th) * cam.d - oz;
  let pos = [bx - fx * back, height, bz - fz * back];
  let f = [fx * Math.cos(pitch), -Math.sin(pitch), fz * Math.cos(pitch)];
  if (ORBIT !== null) {
    const h = a.th + p.yaw + ORBIT + num('orbv', 0) * Math.PI / 180 * time, R = num('orbr', 6.5), H = num('orbh', 1.6);   // orbv : tour de la voiture, en degrés par seconde
    const od = p.d + num('orbd', 0);      // orbd : décale le centre de l'orbite sur le côté (pour regarder le trottoir ou la plage)
    const cx = a.x + Math.cos(a.th) * od - ox, cz = a.z - Math.sin(a.th) * od - oz;
    pos = [cx - Math.sin(h) * R, H, cz - Math.cos(h) * R];
    f = v3.norm([cx - pos[0], 0.7 - H, cz - pos[2]]);
  }
  /* >>> CASSE la caméra suit la hauteur du sol (trottoir, plage) */ pos[1] += casse.camY; /* <<< CASSE */
  // >>> CRASH caméra de crash pendant le ralenti
  { const cc = crash.camera(pos, f); if (cc) { pos = cc.pos; f = cc.f; } }
  // <<< CRASH
  // léger tremblement avec la vitesse
  const sh = 0.010 * k * k + cam.shake;
  cam.shake *= Math.exp(-dt * 6);
  pos[0] += Math.sin(time * 37.1) * sh; pos[1] += Math.sin(time * 51.7 + 1.3) * sh * 0.8;
  let r = v3.norm([f[2], 0, -f[0]]);
  let u = v3.cross(f, r);
  const roll = -p.steer * 0.010 * Math.min(1, k * 2);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const r2 = [r[0] * cr + u[0] * sr, r[1] * cr + u[1] * sr, r[2] * cr + u[2] * sr];
  u = [u[0] * cr - r[0] * sr, u[1] * cr - r[1] * sr, u[2] * cr - r[2] * sr];
  r = r2;
  cam.pos = pos; cam.f = f; cam.r = r; cam.u = u;
  const aspect = canvas.width / canvas.height;
  let tanY = Math.tan(32.5 * Math.PI / 180) / Math.max(aspect, 16 / 9) * (aspect >= 16 / 9 ? aspect / (16 / 9) : 1);
  tanY = Math.tan(32.5 * Math.PI / 180) * 9 / 16;
  if (aspect < 16 / 9) tanY = Math.min(Math.tan(37 * Math.PI / 180), Math.tan(32.5 * Math.PI / 180) / aspect);
  tanY *= num('fov', 1) * (1 + 0.20 * k * k + 0.035 * (cam.kick || 0));
  // >>> CRASH
  tanY *= crash.fovK;
  // <<< CRASH
  cam.tanY = tanY; cam.tanX = tanY * aspect;
  perspective(proj, 2 * Math.atan(tanY), aspect, 0.4, 26000);
  viewFromBasis(view, r, u, f, pos);
  mul4(vp, proj, view);
}
function project(x, y, z) {
  const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12], cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13], cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
  return [cx / cw * 0.5 + 0.5, cy / cw * 0.5 + 0.5, cw];
}

// >>> MAILLAGE voiture du joueur en vrai maillage ; tant qu'il n'est pas chargé (ou avec ?mesh=0), la voiture tracée au rayon reste
const heroMesh = new CarMesh(gl);
if (Q.get('mesh') !== '0') heroMesh.load(Q.get('glb') || 'car/coupe.glb').then(() => { window.__mesh = heroMesh.tris; }).catch(e => console.warn(String(e)));
// >>> PIETONS passants en volume près de la caméra ; sans leurs fichiers (ou avec ?pietons=0), les silhouettes plates restent partout
const pietons = new Pietons3d(gl);
if (Q.get('pietons') !== '0') pietons.load().catch(e => console.warn(String(e)));
// <<< PIETONS
const MESH_CULL = { front: gl.FRONT, back: gl.BACK }[Q.get('mcull')] || 0;
let heros = null;
const poseHero = { pos: [0, 0, 0], rot: new Float32Array(9) };
const piecesTmp = [];
const OMBRE_PROPRE = Q.get('ombre') !== '0';
function drawHeroMesh(c, pass) {
  const pr = heroMesh.prog, b = world.road.at(c.s, tA), ox = world.origin.x, oz = world.origin.z;
  setCommon(pr);
  pr.set('uEnv', 2); pr.set('uEnvOn', ENV.on ? 1 : 0);
  pr.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, 0, b.z - Math.sin(b.th) * c.d - oz);
  pr.set('uCarRot', carMatrix(c.heading, c.roll, c.pitch, carRot));
  /* >>> CASSE la voiture suit le sol */ if (c.y) pr.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, c.y, b.z - Math.sin(b.th) * c.d - oz); /* <<< CASSE */
  pr.set('uCarRoad', c.s, c.d, c.th, c.wheel % (Math.PI * 2));
  pr.set('uCarState', c.brake, c.steer, c.v, 1);
  pr.set('uPaint', c.paint); pr.set('uPaint2', c.paint2);
  pr.set('uShadowOn', heroMesh.shOk && OMBRE_PROPRE ? 1 : 0); pr.set('uShadowMat', heroMesh.shMat); pr.set('uShadow', 4);
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, heroMesh.shTex);
  crash.carUniforms(pr, c);
  if (MESH_CULL) { gl.enable(gl.CULL_FACE); gl.cullFace(MESH_CULL); } else gl.disable(gl.CULL_FACE);
  const dm = crash.on && crash.pb ? crash.pb.dm : null;
  if (pass === 0) {
    heroMesh.drawOpaque(c, dm);
    // les pièces arrachées à la voiture du joueur : les vraies pièces du maillage, à la pose donnée par le module de crash
    crash.piecesJoueurAilleurs = true;
    if (crash.on && crash.pieces) for (const e of crash.pieces(piecesTmp, true)) if (e.joueur) { pr.set('uCarRoad', e.s, e.d, c.th, 0); heroMesh.drawPiece(e); }
  } else { gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE); heroMesh.drawGlass(dm); }
  gl.disable(gl.CULL_FACE);
}
// <<< MAILLAGE

function carMatrix(heading, roll, pitch, out) {
  const ch = Math.cos(heading), sh = Math.sin(heading), cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const axes = [[cr, sr, 0], [-sr, cr, 0], [0, 0, 1]];
  for (let i = 0; i < 3; i++) {
    const a = axes[i];
    const y = a[1] * cp + a[2] * sp, z = -a[1] * sp + a[2] * cp, x = a[0];
    out[i * 3] = x * ch + z * sh; out[i * 3 + 1] = y; out[i * 3 + 2] = -x * sh + z * ch;
  }
  return out;
}

// --- rendu ---
// >>> PROFIL ?prof : temps GPU de chaque passe (requêtes de chronométrage), moyenné, affiché sous la cadence et lisible dans window.__prof.
// Sans ?prof, passe() ne fait rien. Les requêtes ne s'imbriquent pas : chaque appel ferme la passe en cours et ouvre la suivante.
const PROF = Q.has('prof') ? { ext: gl.getExtension('EXT_disjoint_timer_query_webgl2'), en: null, file: [], moy: {}, libres: [] } : null;
function passe(nom) {
  if (!PROF || !PROF.ext) return;
  if (PROF.en) { gl.endQuery(PROF.ext.TIME_ELAPSED_EXT); PROF.file.push(PROF.en); PROF.en = null; }
  // résultats arrivés (quelques images plus tard)
  while (PROF.file.length && gl.getQueryParameter(PROF.file[0].q, gl.QUERY_RESULT_AVAILABLE)) {
    const e = PROF.file.shift(), ms = gl.getQueryParameter(e.q, gl.QUERY_RESULT) / 1e6;
    PROF.moy[e.nom] = PROF.moy[e.nom] === undefined ? ms : PROF.moy[e.nom] * 0.95 + ms * 0.05;
    PROF.libres.push(e.q);
  }
  if (!nom || PROF.file.length > 240) return;
  const q = PROF.libres.pop() || gl.createQuery();
  gl.beginQuery(PROF.ext.TIME_ELAPSED_EXT, q);
  PROF.en = { q, nom };
}
if (PROF) window.__prof = PROF.moy;
// <<< PROFIL
let time = 0;
const carsA = new Float32Array(32), carsB = new Float32Array(32);
const carRot = new Float32Array(9);
const drawList = [];
const AUTRES = [];      // voitures à dessiner, liste réutilisée d'une image à l'autre
const parked = [];
const NSDF = num('nsdf', 18), MAXCARBOX = 900;
const carBoxes = new Float32Array(MAXCARBOX * 16), carBoxesAll = new Float32Array(MAXCARBOX * 16);
let nCarBox = 0, nCarBoxAll = 0;
const tB = {};
const CAB_OFF = [-0.45, -0.15, -0.55, -0.20], CAB_LEN = [2.5, 2.2, 3.1, 2.4], CAB_H = [0.42, 0.46, 0.60, 0.54];
const SHAPES = [[0, 0, 0], [1, 0.02, 0], [2, 0.17, 0], [1, 0.10, 0]];
const CULL = Q.get('cull') === 'back' ? gl.BACK : gl.FRONT;
const P_EXPOSURE = num('exp', 0.36), P_BLOOM = num('bloom', 0.09);

const VIEW = { vp, pos: [0, 0, 0], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1], tanX: 1, tanY: 1, sunDisk: 1 };
function setCommon(pr) {
  const p = world.p;
  pr.use();
  pr.set('uViewProj', VIEW.vp); pr.set('uCam', VIEW.pos); pr.set('uSunDir', world.sun); pr.set('uTime', time);
  pr.set('uSpeed', p.v); pr.set('uOriginXZ', ((world.origin.x % 1024) + 1024) % 1024, ((world.origin.z % 1024) + 1024) % 1024);
  pr.set('uCars', carsA); pr.set('uCarsB', carsB); pr.set('uLdr', LDR ? 1 : 0);
  pr.set('uNoise', 0); pr.set('uPalmTex', 1);
  pr.set('uCamR', VIEW.r); pr.set('uCamU', VIEW.u); pr.set('uCamF', VIEW.f); pr.set('uTanFov', VIEW.tanX, VIEW.tanY);
  pr.set('uBuildTime', world.builtT); pr.set('uHero', p.s, p.d, p.yaw, p.brake); pr.set('uSunDisk', VIEW.sunDisk);
  pr.set('uFeux', feux);       // CARREFOUR
  /* >>> CASSE hauteur de la voiture (ombre hors chaussée), trous des façades */ casse.communs(pr); /* <<< CASSE */
  // >>> MAILLAGE ombre de la vraie silhouette sur la route (unité 4), sauf quand la voiture part en tonneau
  pr.set('uHeroSh', 4); pr.set('uHeroShMat', heroMesh.shMat); pr.set('uHeroShOn', heroMesh.ready && heroMesh.shOk && OMBRE_PROPRE && !crash.playerDyn ? 1 : 0);
  // <<< MAILLAGE
}

// Le décor, dessiné pour l'image du jeu (principal) ou pour une face du cube d'environnement.
// FACES : chaque face du cube ne dessine que ce qu'elle peut voir. Le cube est à 1,05 m du sol : la face du dessus (2) ne regarde qu'à plus
// de 45° vers le haut, jamais le sol ni la mer ; celle du dessous (3) ne voit que le sol sous la voiture, ni immeubles ni palmiers.
function drawWorld(principal, face = -1) {
  const p = world.p, haut = face === 2, bas = face === 3;
  if (principal) viser(VIEW.pos, VIEW.f, VIEW.r, VIEW.u, VIEW.tanX, VIEW.tanY); else { const B = ENV.faces[face]; viser(ENV.pos, B.f, B.r, B.u, 1, 1); }
  if (principal) passe('sol');
  if (!haut) for (const [k, pr] of STRIPS) {
    setCommon(pr);
    gl.bindVertexArray(strips[k].va);
    gl.drawElements(gl.TRIANGLES, strips[k].n, gl.UNSIGNED_SHORT, 0);
  }
  if (!bas) {
    if (principal) passe('boites');
    setCommon(P.box);
    drawBoxes();
    const cb = principal ? inst.carbox : inst.carboxAll, ncb = principal ? nCarBox : nCarBoxAll;
    if (ncb > 0) {
      gl.bindVertexArray(cb.va);
      gl.drawElementsInstanced(gl.TRIANGLES, cb.n, gl.UNSIGNED_SHORT, 0, ncb);
    }
    if (principal || ENV.palms) {
      if (principal) passe('palmiers');
      setCommon(P.palm);
      drawPalms(principal);
    }
  }
  if (principal) {
    passe('passants');
    // >>> PIETONS
    pietons.draw(setCommon);
    // <<< PIETONS
    passe('silhouettes');
    setCommon(P.people);
    P.people.set('uVolume', pietons.pret ? PORTEE : 0);       // PIETONS : les silhouettes proches laissent la place aux personnages en volume
    gl.bindVertexArray(inst.people.va);
    gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, world.nPeople);
    passe('mouettes');
    setCommon(P.bird);
    P.bird.set('uHeading', world.road.at(p.s, tA).th);
    gl.bindVertexArray(birdVao);
    gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, 12);
  }
  if (principal) passe('mer-ciel');
  if (!haut) {
    setCommon(P.ocean);
    gl.bindVertexArray(oceanVao);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, 4);
  }
  gl.depthFunc(gl.LEQUAL);
  setCommon(P.sky);
  gl.bindVertexArray(emptyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.depthFunc(gl.LESS);
}
const STRIPS = [['road', P.road], ['right', P.right], ['left', P.left]];

// Cube d'environnement : la scène vue depuis la voiture, pour de vraies réflexions sur la carrosserie.
const ENV = { on: Q.get('env') !== '0', size: num('envsize', isTouch ? 128 : 256), palms: !isTouch, tex: null, fbs: [], tick: 0, pos: [0, 1, 0],
  faces: [
    { f: [1, 0, 0], r: [0, 0, -1], u: [0, -1, 0] }, { f: [-1, 0, 0], r: [0, 0, 1], u: [0, -1, 0] },
    { f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1] }, { f: [0, -1, 0], r: [1, 0, 0], u: [0, 0, -1] },
    { f: [0, 0, 1], r: [1, 0, 0], u: [0, -1, 0] }, { f: [0, 0, -1], r: [-1, 0, 0], u: [0, -1, 0] }],
  proj: new Float32Array(16), view: new Float32Array(16), vp: new Float32Array(16) };
const FACES_6 = [0, 1, 2, 3, 4, 5], FACES_5 = [0, 1, 2, 4, 5];
function initEnv() {
  if (!ENV.on) return;
  const f = hdrFmt(), t = gl.createTexture(), n = ENV.size;
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
  for (let i = 0; i < 6; i++) gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, 0, f.internal, n, n, 0, f.format, f.type, null);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // les carrosseries lisent le cube aux niveaux 0 à 4, jamais plus flou : inutile de recalculer à chaque image les niveaux suivants
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAX_LEVEL, Math.min(4, Math.round(Math.log2(n))));
  const rb = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, n, n);
  let ok = true;
  for (let i = 0; i < 6; i++) {
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, t, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    ok = ok && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    ENV.fbs.push(fb);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
  if (!ok) { ENV.on = false; return; }
  ENV.tex = t;
  perspective(ENV.proj, Math.PI / 2, 1, 0.3, 26000);
}
function renderEnv(cx, cz) {
  if (!ENV.on) return;
  ENV.tick++;
  // sur ordinateur, tout le cube à chaque image, sauf la face du dessous (le bitume qui défile sous la voiture, reflété seulement par
  // le dessous des pare-chocs) : une image sur deux
  const faces = isTouch ? (ENV.tick % 2 ? [0, 1, 4] : [5, 2, 3]) : (ENV.tick % 2 ? FACES_5 : FACES_6);
  ENV.pos = [cx, 1.05, cz];
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
  gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true);
  for (const i of (ENV.tick < 3 ? FACES_6 : faces)) {
    const B = ENV.faces[i];
    viewFromBasis(ENV.view, B.r, B.u, B.f, ENV.pos);
    mul4(ENV.vp, ENV.proj, ENV.view);
    VIEW.vp = ENV.vp; VIEW.pos = ENV.pos; VIEW.r = B.r; VIEW.u = B.u; VIEW.f = B.f; VIEW.tanX = 1; VIEW.tanY = 1; VIEW.sunDisk = 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, ENV.fbs[i]);
    gl.viewport(0, 0, ENV.size, ENV.size);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    drawWorld(false, i);
  }
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_CUBE_MAP, ENV.tex);
  gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
}

const feux = new Float32Array(12);
function gatherCars() {
  const p = world.p, a = world.road.at(p.s, tA);
  // >>> CARREFOUR état des feux des trois carrefours proches, pour le rendu
  { const j0 = Math.max(1, Math.round(p.s / JCT)); for (let i = 0; i < 3; i++) { const j = j0 - 1 + i, f = j >= 1 ? world.feu(j) : null; feux[i * 4] = j >= 1 ? j * JCT : -1e6; feux[i * 4 + 1] = f ? f.bd : 2; feux[i * 4 + 2] = f ? f.tr : 0; } }
  // <<< CARREFOUR
  drawList.length = 0;
  drawList.push({ s: p.s, d: p.d, heading: a.th + p.yaw, yawRel: p.yaw, roll: p.roll, pitch: -p.pitch, wheel: p.wheel, brake: p.brake, steer: p.steer, v: p.v, hero: 1, paint: [0.004, 0.165, 0.155], paint2: [0.80, 0.74, 0.60], stripes: 1, th: a.th, shape: SHAPES[0] });
  // >>> CRASH
  crash.decorateHero(drawList[0], a);
  // <<< CRASH
  /* >>> CASSE hauteur, tangage et roulis sur le terrain */ casse.decorer(drawList[0]); /* <<< CASSE */
  const autres = AUTRES;
  autres.length = 0;
  // DÉTAIL : un tirage par voiture (tir), pour que deux berlines de la même couleur n'aient ni la même plaque ni la même sellerie
  for (const c of world.traffic) if (c.s > p.s - 75 && c.s < p.s + 1480) autres.push({ s: c.s, d: c.d, dir: c.dir, wheel: c.wheel, v: c.cur, paint: c.paint, shape: c.shape, tir: c._tir || (c._tir = (++tirSuite * 0.6180339) % 1 + 0.001) });
  for (const c of world.parkedNear(parked)) autres.push({ s: c.s, d: c.d, dir: -1, wheel: 0, v: 0, paint: c.paint, shape: c.shape });      // garées : pas de tirage, pour qu'elles ne changent pas de plaque en devenant des épaves
  // >>> CARREFOUR voitures qui traversent
  for (const c of world.cross) {
    if (c.body) autres.push({ s: c.body.s, d: c.body.d, dir: 1, wheel: c.body.wheel, v: 0, paint: c.paint, shape: c.shape, body: c.body, tir: c._tir || (c._tir = (++tirSuite * 0.6180339) % 1 + 0.001) });
    else if (c.s > p.s - 75 && c.s < p.s + 1480) autres.push({ s: c.s, d: c.d, dir: 1, yaw: c.yaw, wheel: c.wheel, v: c.cur, paint: c.paint, shape: c.shape, tir: c._tir || (c._tir = (++tirSuite * 0.6180339) % 1 + 0.001) });
  }
  // <<< CARREFOUR
  // >>> CRASH épaves : leur orientation, et les voitures garées qui ont été déplacées
  crash.collect(autres);
  // <<< CRASH
  autres.sort((x, y) => Math.abs(x.s - p.s - 25) - Math.abs(y.s - p.s - 25));
  nCarBox = 0; nCarBoxAll = 0;
  const ox = world.origin.x, oz = world.origin.z;
  for (let i = 0; i < autres.length; i++) {
    const c = autres[i], b = world.road.at(c.s, tA);
    const cx = Math.cos(b.th), sn = Math.sin(b.th), col = CAR_PAINTS[c.paint];
    const boite = (arr, n, ds, y, sx, sy, sz, style, r, g, bl) => {
      const k = n * 16, s2 = c.s + ds, b2 = ds ? world.road.at(s2, tB) : b;
      arr[k] = b2.x + Math.cos(b2.th) * c.d - ox; arr[k + 1] = y; arr[k + 2] = b2.z - Math.sin(b2.th) * c.d - oz; arr[k + 3] = b.th + (c.yaw || 0);
      arr[k + 4] = sx; arr[k + 5] = sy; arr[k + 6] = sz; arr[k + 7] = style;
      arr[k + 8] = r; arr[k + 9] = g; arr[k + 10] = bl; arr[k + 11] = 0.5;
      arr[k + 12] = s2; arr[k + 13] = c.d; arr[k + 14] = 0; arr[k + 15] = 0;
    };
    if (i < NSDF) {
      drawList.push({ s: c.s, d: c.d, heading: b.th + (c.dir < 0 ? Math.PI : 0) + (c.yaw || 0), yawRel: c.yaw || 0, roll: 0, pitch: 0, wheel: c.wheel, brake: 0, steer: 0, v: c.v, hero: 0, paint: CAR_PAINTS[c.paint], paint2: CAR_PAINTS[c.paint], stripes: 0, th: b.th, shape: [SHAPES[c.shape][0], SHAPES[c.shape][1], c.tir || 0] });
      // >>> CRASH
      crash.decorate(drawList[drawList.length - 1], c, b);
      // <<< CRASH
    } else if (nCarBox < MAXCARBOX - 3) {
      boite(carBoxes, nCarBox++, 0, 0, 3.9, 0.26, 1.76, 6, 0.012, 0.012, 0.012);
      boite(carBoxes, nCarBox++, 0, 0.24, 4.6, 0.60, 1.84, 6, col[0], col[1], col[2]);
      boite(carBoxes, nCarBox++, CAB_OFF[c.shape] * c.dir, 0.84, CAB_LEN[c.shape], CAB_H[c.shape], 1.54, 11, col[0], col[1], col[2]);
    }
    if (Math.abs(c.s - p.s) < 420 && nCarBoxAll < MAXCARBOX - 3) {
      boite(carBoxesAll, nCarBoxAll++, 0, 0, 3.9, 0.26, 1.76, 6, 0.012, 0.012, 0.012);
      boite(carBoxesAll, nCarBoxAll++, 0, 0.24, 4.6, 0.60, 1.84, 6, col[0], col[1], col[2]);
      boite(carBoxesAll, nCarBoxAll++, CAB_OFF[c.shape] * c.dir, 0.84, CAB_LEN[c.shape], CAB_H[c.shape], 1.54, 11, col[0], col[1], col[2]);
    }
  }
  for (let i = 0; i < 8; i++) {
    const c = drawList[i];
    carsA[i * 4] = c ? c.s : 1e9; carsA[i * 4 + 1] = c ? c.d : 0; carsA[i * 4 + 2] = 2.30; carsA[i * 4 + 3] = 0.92;
    carsB[i * 4] = 1.24; carsB[i * 4 + 1] = c ? c.yawRel : 0; carsB[i * 4 + 2] = 0.20; carsB[i * 4 + 3] = 0;
  }
}

function fsPass(pr, target, w, h) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
  gl.viewport(0, 0, w, h);
  pr.use();
  pr.set('uLdr', LDR ? 1 : 0);
  return pr;
}
const tex = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };

function render() {
  const S = T.scene, p = world.p;
  const ox = world.origin.x, oz = world.origin.z;
  gatherCars();
  tex(0, noiseTex); tex(1, palmTex);
  put(inst.carbox.ib, carBoxes, nCarBox * 16);
  put(inst.carboxAll.ib, carBoxesAll, nCarBoxAll * 16);
  passe('ombre');
  // >>> MAILLAGE la voiture vue du soleil, pour ses ombres propres
  if (heroMesh.ready && OMBRE_PROPRE) {
    const c = drawList[0];
    // en plein tonneau, la voiture a une vraie orientation 3D : c'est elle qui donne le sens du soleil dans son repère
    const rot = c.dynPos && c.body ? crash.pose(c.body, poseHero).rot : carMatrix(c.heading, c.roll, c.pitch, carRot);
    heroMesh.renderShadow(c, world.sun, rot, (pr) => crash.carUniforms(pr, c), crash.on && crash.pb ? crash.pb.dm : null);
  }
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, heroMesh.shTex);
  // <<< MAILLAGE
  const h0 = world.road.at(p.s, tA);
  passe('cube');
  renderEnv(h0.x + Math.cos(h0.th) * p.d - ox, h0.z - Math.sin(h0.th) * p.d - oz);

  passe('voitures');
  // >>> PIETONS
  pietons.update(world, time, cam);
  // <<< PIETONS
  VIEW.vp = vp; VIEW.pos = cam.pos; VIEW.r = cam.r; VIEW.u = cam.u; VIEW.f = cam.f; VIEW.tanX = cam.tanX; VIEW.tanY = cam.tanY; VIEW.sunDisk = 1;
  gl.bindFramebuffer(gl.FRAMEBUFFER, S.fb);
  gl.viewport(0, 0, S.w, S.h);
  gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  // voitures, tracées au rayon
  gl.enable(gl.CULL_FACE); gl.cullFace(CULL);
  setCommon(P.car);
  gl.bindVertexArray(carVao);
  P.car.set('uEnv', 2); P.car.set('uEnvOn', ENV.on ? 1 : 0);
  P.car.set('uBoxC', 0, 0.78, 0); P.car.set('uBoxH', 1.09, 0.80, 2.50);
  heros = null;
  for (const c of drawList) {
    // >>> MAILLAGE
    if (c.hero && heroMesh.ready) { heros = c; continue; }
    // <<< MAILLAGE
    const b = world.road.at(c.s, tA);
    P.car.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, 0, b.z - Math.sin(b.th) * c.d - oz);
    P.car.set('uCarRot', carMatrix(c.heading, c.roll, c.pitch, carRot));
    /* >>> CASSE */ if (c.y) P.car.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, c.y, b.z - Math.sin(b.th) * c.d - oz); /* <<< CASSE */
    P.car.set('uCarRoad', c.s, c.d, c.th, c.wheel % (Math.PI * 2));
    P.car.set('uCarState', c.brake, c.steer, c.v, c.hero);
    P.car.set('uPaint', c.paint); P.car.set('uPaint2', c.paint2); P.car.set('uStripes', c.stripes); P.car.set('uShape', c.shape);
    // >>> CRASH position des épaves et dégâts
    crash.carUniforms(P.car, c);
    // <<< CRASH
    gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0);
  }
  gl.disable(gl.CULL_FACE);
  passe('joueur');
  // >>> MAILLAGE
  if (heros) drawHeroMesh(heros, 0);
  // <<< MAILLAGE

  drawWorld(true);
  /* >>> CASSE morceaux, palmiers couchés, éclats */ casse.dessinerOpaque(setCommon, P.palm); /* <<< CASSE */
  passe('effets');
  // ombres portées des passants
  gl.depthMask(false);
  gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
  setCommon(P.card);
  gl.bindVertexArray(inst.card.va);
  gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, world.nCards);
  // >>> MAILLAGE vitres de la voiture, par-dessus le décor
  if (heros) drawHeroMesh(heros, 1);
  // <<< MAILLAGE
  gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.DEPTH_TEST);
  /* >>> CASSE ornières, gerbes de sable et d'eau, étincelles */ casse.dessinerFx(setCommon); /* <<< CASSE */
  // >>> CRASH étincelles, verre, débris, fumée, traces de pneus
  crash.draw(setCommon);
  // <<< CRASH

  // halo lumineux
  passe('halo');
  gl.bindVertexArray(emptyVao);
  let src = S;
  for (let i = 0; i < NB; i++) {
    const d = T.down[i];
    fsPass(P.down, d, d.w, d.h).set('uTex', 0).set('uTexel', 0.5 / src.w, 0.5 / src.h).set('uFirst', i === 0 ? 1 : 0);
    tex(0, src.tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    src = d;
  }
  let low = T.down[NB - 1];
  for (let i = NB - 2; i >= 0; i--) {
    const u = T.up[i];
    fsPass(P.up, u, u.w, u.h).set('uTex', 0).set('uTex2', 1).set('uTexel', 1 / low.w, 1 / low.h).set('uSpread', 0.92);
    tex(0, low.tex); tex(1, T.down[i].tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    low = u;
  }
  // composition et étalonnage
  passe('composition');
  const a = world.road.at(p.s + 420, tA);
  const vpt = project(a.x + Math.cos(a.th) * p.d - ox, 1.0, a.z - Math.sin(a.th) * p.d - oz);
  const sun = project(cam.pos[0] + world.sun[0] * 1000, cam.pos[1] + world.sun[1] * 1000, cam.pos[2] + world.sun[2] * 1000);
  const aspect = canvas.width / canvas.height;
  const pr = fsPass(P.comp, T.ldr, T.ldr.w, T.ldr.h);
  pr.set('uScene', 0).set('uBloom', 1).set('uVP', vpt[2] > 0 ? vpt[0] : 0.5, vpt[2] > 0 ? vpt[1] : 0.6);
  pr.set('uBlur', num('blur', 1) * Math.min(0.125, 0.105 * Math.pow(p.v / 52, 1.1))).set('uSunUv', sun[0], sun[1], sun[2] > 0 ? 1 : 0);
  pr.set('uAspect', aspect).set('uExposure', P_EXPOSURE).set('uBloomK', P_BLOOM).set('uTime', time).set('uRays', num('rays', 0.045));
  // >>> CRASH fondu de remise sur la route, flou réduit pendant le ralenti
  pr.set('uExposure', P_EXPOSURE * crash.expo).set('uBlur', num('blur', 1) * Math.min(0.125, 0.105 * Math.pow(p.v / 52, 1.1)) * crash.blurK);
  // <<< CRASH
  // >>> PROFONDEUR de champ pendant les plans de crash : la mise au point suit le sujet de la caméra. Ouverture d'un objectif de cinéma
  // (capteur de 24 mm, f/1,8) : les plans serrés en longue focale ont peu de profondeur, les plans larges restent nets.
  { const cc = crash.cam, on = cc.on && Q.get('dof') !== '0';
    const zf = on ? Math.max(1.5, Math.hypot(cc.ps - cc.fs, cc.pd - cc.fd, cc.py - cc.fy)) : 10;
    pr.set('uDepth', 2).set('uDof', zf, on ? num('dof', 1) * 0.024 / (4 * 1.8 * cam.tanY * cam.tanY) : 0, 0.017);
    tex(2, S.depthTex); }
  // <<< PROFONDEUR
  tex(0, S.tex); tex(1, low.tex);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  passe('final');
  const fp = fsPass(P.final, null, canvas.width, canvas.height);
  fp.set('uTex', 0).set('uTexel', 1 / T.ldr.w, 1 / T.ldr.h).set('uTime', time).set('uAspect', aspect);
  tex(0, T.ldr.tex);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
  passe(null);
}

// --- boucle ---
function tick(dt) {
  resize();
  // >>> CRASH ralenti : le temps du jeu ralentit, pas l'horloge
  const dtReel = dt; dt = crash.scaleDt(dt);
  // <<< CRASH
  readInput(dt);
  let left = dt;
  while (left > 1e-5) { const h = Math.min(left, 1 / 120); world.step(h, input); /* >>> CRASH */ crash.step(h, input); /* <<< CRASH */ /* >>> CASSE */ casse.step(h, input, time); /* <<< CASSE */ left -= h; }
  time += dt;
  // >>> CRASH
  crash.frame(dtReel, dt, cam);
  // >>> POINTS
  score.frame(dtReel);
  // <<< POINTS
  // <<< CRASH
  // >>> CASSE effets par image ; ce qui vient de casser quitte les tampons du décor
  casse.frame(dtReel, dt, cam, time);
  { const q = casse.aEnvoyer(); if (q & 1) put(inst.box.ib, world.boxes, world.nBoxes * 16); if (q & 2) put(inst.palm.ib, world.palms, world.nPalms * 8); if (q & 4) put(inst.card.ib, world.cards, world.nCards * 8); }
  // <<< CASSE
  const quoi = world.needsBuild(time);
  if (quoi === 'tout') { world.build(time); uploadWorld('tout'); } else if (quoi) { world.buildPeople(time); uploadWorld('passants'); }
  else world.prevoir();       // PRÉVOYANCE : une image sans reconstruction prépare un morceau du décor à venir
  updateCamera(dt);
  sound.update(dt, world.p, input.gas, input.brake);
  // >>> SONS répliques liées aux crashs
  if (crash.stats.remises !== remisesVues) { remisesVues = crash.stats.remises; sound.say('remise', true); }
  // <<< SONS
  if (hintTimer > 0) { hintTimer -= dt; if (hintTimer <= 0) hint.classList.remove('on'); }
  render();
}

// résolution dynamique : on descend si la cadence chute, on retente de monter de temps en temps
const perf = { acc: 0, n: 0, cool: 4, retry: 8, slow: 0 };
function adapt(ms) {
  if (fixedScale > 0 || CAP) return;
  perf.acc += ms; perf.n++;
  if (perf.acc < 1000) return;
  const avg = perf.acc / perf.n;
  perf.acc = 0; perf.n = 0;
  perf.cool -= 1;
  perf.best = Math.min((perf.best || 16.7) * 1.01, avg);
  const target = perf.best < 10.5 ? 8.34 : 16.67;          // écran 120 Hz ou 60 Hz
  if (avg > target * 1.17) perf.slow++; else perf.slow = 0;
  if (perf.slow >= 2 && scaleIdx < SCALES.length - 1) { scaleIdx++; allocTargets(); perf.slow = 0; perf.cool = perf.retry; perf.retry = Math.min(60, perf.retry * 2); }
  else if (avg < target * 1.045 && perf.cool <= 0 && scaleIdx > 0) { scaleIdx--; allocTargets(); perf.cool = 6; }
}

const fpsBox = Q.has('fps') || PROF ? document.getElementById('fps') : null;
let last = 0, fAcc = 0, fN = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (document.hidden) { last = now; return; }
  const ms = last ? now - last : 16.7;
  last = now;
  adapt(ms);
  tick(Math.min(0.05, ms / 1000));
  if (fpsBox) { fAcc += ms; fN++; if (fAcc > 500) { fpsBox.textContent = `${(1000 * fN / fAcc).toFixed(0)} fps · ${T.scene.w}×${T.scene.h}${LDR ? ' · 8-bit' : ''}` + (PROF ? '\n' + Object.entries(PROF.moy).map(([k, v]) => `${k} ${v.toFixed(2)}`).join('\n') : ''); fAcc = 0; fN = 0; } }
}

document.addEventListener('visibilitychange', () => { if (document.hidden) sound.suspend(); else { sound.resume(); last = 0; } });
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); });
canvas.addEventListener('webglcontextrestored', () => location.reload());

hint.textContent = isTouch
  ? (window.isSecureContext && !tilt.off ? 'Tilt your phone to steer · one finger to accelerate · two to brake' : 'One finger to accelerate · swipe to steer · two fingers to brake')
  : 'Arrow keys to drive · Space to brake · R radio · L top 100';
if (Q.get('hud') !== '0' && !CAP) hint.classList.add('on');
if (fpsBox) fpsBox.style.display = 'block';

resize();
initEnv();
world.build(0);
uploadWorld();
cam.heading = world.road.at(world.p.s, tA).th;
window.game = { world, cam, gl, T, get time() { return time; }, input };
// >>> CRASH
window.game.crash = crash;
window.game.score = score;
window.game.sound = sound;
window.game.pietons = pietons;
// <<< CRASH
window.game.casse = casse;       // CASSE
if (CAP) {
  window.__frame = (ms) => { tick(ms / 1000); };
  window.__shot = (q = 0.92) => canvas.toDataURL('image/jpeg', q);
  window.__ready = true;
} else requestAnimationFrame(loop);
