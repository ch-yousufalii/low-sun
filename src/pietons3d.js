// Passants en volume : de vrais personnages générés (image puis modèle 3D avec squelette), allégés, dont la marche a été
// cuite sommet par sommet (seize poses + une pose debout par personnage, dans game/persos/<nom>.bin).
// Près de la caméra, chaque passant du décor est dessiné avec l'un des huit personnages ; au loin, les silhouettes plates restent.
// Les passants percutés (world.ragdolls) sont dessinés ici aussi, en vol puis couchés.
import { Program } from './glx.js';
import { HEAD, COMMON } from './sh_common.js';

const NOMS = ['lin', 'robe', 'coureur', 'blouse', 'chemise', 'sport', 'casquette', 'veste'];
export const PORTEE = 78;          // au-delà, les silhouettes plates prennent le relais
const MAXI = 96;                   // passants en volume par personnage, au plus

const VS = HEAD + `
layout(location = 0) in vec2 aUV;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec4 iPosTh;     // position du pied, cap
layout(location = 3) in vec4 iPar;       // taille, phase de marche (négatif : debout), angle de culbute, axe de culbute
uniform mat4 uViewProj;
uniform highp usampler2D uVat;           // une ligne par pose, une colonne par sommet
uniform vec3 uLo;
uniform vec3 uHi;
uniform float uPoses;
out vec3 vPos;
out vec3 vN;
out vec2 vUV;
vec3 pose(int ligne){ return uLo + vec3(texelFetch(uVat, ivec2(gl_VertexID, ligne), 0).rgb) / 65535.0 * (uHi - uLo); }
void main(){
  int n = int(uPoses);
  vec3 p;
  if (iPar.y < 0.0) p = pose(n);
  else { float f = fract(iPar.y) * uPoses; int a = int(f); p = mix(pose(a), pose(a + 1 == n ? 0 : a + 1), fract(f)); }
  p *= iPar.x;
  vec3 nr = aNrm;
  if (iPar.z != 0.0) {
    // culbute : rotation autour d'un axe horizontal passant par le milieu du corps
    vec3 c = vec3(0.0, 0.5 * iPar.x, 0.0), k = vec3(cos(iPar.w), 0.0, sin(iPar.w));
    float cs = cos(iPar.z), sn = sin(iPar.z);
    vec3 q = p - c;
    p = c + q * cs + cross(k, q) * sn + k * dot(k, q) * (1.0 - cs);
    nr = nr * cs + cross(k, nr) * sn + k * dot(k, nr) * (1.0 - cs);
  }
  float th = iPosTh.w;
  vec3 fw = vec3(sin(th), 0.0, cos(th)), rt = vec3(cos(th), 0.0, -sin(th));
  vec3 wp = iPosTh.xyz + rt * p.x + vec3(0.0, p.y, 0.0) + fw * p.z;
  vPos = wp;
  vN = rt * nr.x + vec3(0.0, nr.y, 0.0) + fw * nr.z;
  vUV = aUV;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

const FS = HEAD + COMMON + `
in vec3 vPos;
in vec3 vN;
in vec2 vUV;
uniform sampler2D uTex;
out vec4 o;
void main(){
  vec3 alb = texture(uTex, vUV).rgb;
  alb = alb * alb * (0.55 + 0.45 * alb);                 // la texture est en sRGB
  vec3 n = normalize(vN);
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  if (!gl_FrontFacing) n = -n;
  float ndl = max(dot(n, uSunDir), 0.0);
  // lumière rasante de fin de journée : soleil chaud d'un côté, ciel de l'autre, un peu de rebond du sol
  vec3 col = alb * (SUN_E * ndl * 0.92 + ambient(n) * 1.05 + vec3(0.050, 0.038, 0.026) * max(-n.y, 0.0));
  col *= 0.72 + 0.28 * smoothstep(0.0, 0.35, vPos.y - 0.02);   // pieds un peu assombris près du sol
  o = enc(applyHaze(col, toF / dist, dist), 0.30);
}
`;

export class Pietons3d {
  constructor(gl) {
    this.gl = gl;
    this.pret = false;
    this.prog = new Program(gl, VS, FS, 'passants en volume');
    this.types = [];
    this.n = 0;
  }

  async load(base = 'persos/') {
    await Promise.all(NOMS.map((nom, i) => this.charger(base, nom, i)));
    this.pret = this.types.filter(Boolean).length === NOMS.length;
    return this;
  }

  async charger(base, nom, i) {
    const gl = this.gl;
    const buf = await (await fetch(base + nom + '.bin')).arrayBuffer();
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x314f5350) throw new Error('passant illisible : ' + nom);
    const nV = dv.getUint32(4, true), nT = dv.getUint32(8, true), nP = dv.getUint32(12, true);
    const lo = new Float32Array(buf.slice(20, 32)), hi = new Float32Array(buf.slice(32, 44));
    let o = 44;
    const pos = new Uint16Array(buf.slice(o, o + (nP + 1) * nV * 6)); o += (nP + 1) * nV * 6;
    const nrm = new Int8Array(buf.slice(o, o + nV * 3)); o += nV * 3 + ((4 - (nV * 3) % 4) % 4);
    const uv = new Uint16Array(buf.slice(o, o + nV * 4)); o += nV * 4;
    const idx = new Uint16Array(buf.slice(o, o + nT * 6));
    const vat = gl.createTexture();
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, vat);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16UI, nV, nP + 1, 0, gl.RGB_INTEGER, gl.UNSIGNED_SHORT, pos);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const tex = gl.createTexture();
    const img = new Image();
    await new Promise((ok, ko) => { img.onload = ok; img.onerror = () => ko(new Error('texture du passant ' + nom)); img.src = base + nom + '.jpg'; });
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    const va = gl.createVertexArray();
    gl.bindVertexArray(va);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.UNSIGNED_SHORT, true, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, nrm, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.BYTE, true, 0, 0);
    const ib = gl.createBuffer(), inst = new Float32Array(MAXI * 8);
    gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(3, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.types[i] = { nom, va, ib, inst, n: 0, vat, tex, lo, hi, nP, nIdx: nT * 3 };
  }

  // Range les passants proches (et ceux qui volent) par personnage. cam : position de la caméra dans l'espace du rendu.
  update(world, time, cam) {
    if (!this.pret) return;
    for (const t of this.types) t.n = 0;
    const a = this._a || (this._a = {}), ox = world.origin.x, oz = world.origin.z;
    const pose = (perso, s, d, y, th, h, phase, rot, axe) => {
      const t = this.types[((perso % NOMS.length) + NOMS.length) % NOMS.length];
      if (t.n >= MAXI) return;
      world.road.at(s, a);
      const x = a.x + Math.cos(a.th) * d - ox, z = a.z - Math.sin(a.th) * d - oz;
      if (Math.hypot(x - cam[0], z - cam[2]) > PORTEE) return;
      const i = t.n++ * 8, I = t.inst;
      I[i] = x; I[i + 1] = y; I[i + 2] = z; I[i + 3] = a.th + th; I[i + 4] = h; I[i + 5] = phase; I[i + 6] = rot; I[i + 7] = axe;
    };
    for (const e of world.pietons) {
      if (e.plat) continue;
      const s = e.s + e.vel * (time - e.t0);
      pose(e.perso, s, e.d, e.y, e.vel < 0 ? Math.PI : 0, e.h, e.vel === 0 ? -1 : (e.seed * 7 + time * Math.abs(e.vel) / (0.80 * e.h)) % 1, 0, 0);
    }
    for (const r of world.ragdolls) pose(r.perso, r.s, r.d, r.y - (r.pose ? 0.40 * r.h : 0), Math.atan2(r.vd, r.vs || 1e-3), r.h, -1, r.rot || 1e-4, r.axe);
    this.n = 0;
    const gl = this.gl;
    for (const t of this.types) {
      this.n += t.n;
      if (!t.n) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, t.ib);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, t.inst, 0, t.n * 8);
    }
  }

  // setCommon : pose les uniformes communs (caméra, soleil…) sur le programme.
  draw(setCommon) {
    if (!this.pret || !this.n) return;
    const gl = this.gl, pr = this.prog;
    setCommon(pr);
    pr.set('uVat', 5); pr.set('uTex', 6);
    gl.disable(gl.CULL_FACE);
    for (const t of this.types) {
      if (!t.n) continue;
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, t.vat);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, t.tex);
      pr.set('uLo', t.lo); pr.set('uHi', t.hi); pr.set('uPoses', t.nP);
      gl.bindVertexArray(t.va);
      gl.drawElementsInstanced(gl.TRIANGLES, t.nIdx, gl.UNSIGNED_SHORT, 0, t.n);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null);
  }
}
