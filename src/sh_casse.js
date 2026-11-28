// Tout casser : morceaux d'objets en volume, particules (sable, eau, poussière, éclats, feuilles, étincelles), ornières dans le sable.
// Tout est calculé, aucune image.
import { HEAD, COMMON } from './sh_common.js';

// Morceaux : des boîtes orientées par un quaternion dans le repère de la route (x le long de la route, y en haut, z vers la mer),
// avec la matière de la boîte du décor dont elles viennent (même numéro de style que sh_objects.js).
export const MORCEAU_VS = HEAD + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec4 iPosTh;    // centre, cap de la route
layout(location=3) in vec4 iQuat;     // x, y, z, w
layout(location=4) in vec4 iDemi;     // demi-côtés, style
layout(location=5) in vec4 iCol;      // couleur, graine
layout(location=6) in vec4 iRoute;    // abscisse et écart du centre, échelle (fondu de fin), 0
uniform mat4 uViewProj;
out vec3 vN;
out vec3 vP;
out vec3 vL;
out vec2 vSD;
flat out vec4 vC;
flat out vec4 vH;
flat out float vTh;
vec3 rot(vec4 q, vec3 v){ return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main(){
  float th = iPosTh.w;
  vec3 fw = vec3(sin(th), 0.0, cos(th)), rt = vec3(cos(th), 0.0, -sin(th));
  vec3 l = aPos * iDemi.xyz * iRoute.z;
  if (iDemi.w > 8.5 && iDemi.w < 9.5) l.xz *= 0.5 - aPos.y * 0.5;      // toile de parasol, toit de paille : une pointe
  vL = l;
  vec3 r = rot(iQuat, l), n = rot(iQuat, aNrm);
  vec3 wp = iPosTh.xyz + fw * r.x + vec3(0.0, r.y, 0.0) + rt * r.z;
  vN = fw * n.x + vec3(0.0, n.y, 0.0) + rt * n.z;
  vP = wp;
  vSD = iRoute.xy + r.xz;
  vC = iCol;
  vH = iDemi;
  vTh = th;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const MORCEAU_FS = HEAD + COMMON + `
in vec3 vN;
in vec3 vP;
in vec3 vL;
in vec2 vSD;
flat in vec4 vC;
flat in vec4 vH;
flat in float vTh;
out vec4 o;
void main(){
  vec3 n = normalize(vN);
  vec3 toF = vP - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  if (dot(n, I) > 0.0) n = -n;
  // un morceau qui frôle la caméra s'efface au lieu de boucher la vue
  if (dist < 3.2 && hash21(gl_FragCoord.xy) > (dist - 1.7) / 1.5) discard;
  int style = int(vH.w + 0.5);
  vec3 base = vC.rgb, alb = base;
  float seed = vC.a, spec = 0.0;
  // la plus grande face sert de repère pour les motifs
  vec2 uv = vH.x >= vH.z ? (vH.y >= vH.z ? vL.xy : vL.xz) : (vH.y >= vH.x ? vL.zy : vL.xz);
  if (style == 7) {
    float n1 = vnoise(uv * 7.0 + seed * 31.0), n2 = vnoise(uv * 23.0 + seed * 11.0);
    alb = vec3(0.040, 0.078, 0.024) * (0.45 + 1.1 * n1) * (0.7 + 0.6 * n2);
  } else if (style == 8) {
    float st = abs(fract(vL.x / 0.62 + seed) - 0.5) * 2.0;
    alb = mix(base, vec3(0.80, 0.78, 0.74), smoothstep(0.42, 0.58, st));
  } else if (style == 9) {
    alb = mix(base, vec3(0.80, 0.78, 0.74), step(0.0, vL.x * vL.z) * 0.9);
  } else if (style == 10) {
    float per = max(0.13, fwidth(uv.x) * 5.0);
    float bar = 1.0 - smoothstep(0.10, 0.15, abs(fract(uv.x / per) - 0.5));
    float bord = step(max(vH.y, min(vH.x, vH.z)) - 0.07, abs(uv.y));
    if (max(bar, bord) < 0.5) discard;
  } else if (style == 5) {
    alb = vec3(0.10, 0.10, 0.11) + base * 0.12;        // une lampe cassée ne brille plus
    spec = 0.6;
  } else if (style == 12) {
    alb = base * (0.75 + 0.35 * vnoise(uv * vec2(3.0, 26.0) + seed * 9.0));          // bois de palmier, planche : veines
  } else if (style == 13) {
    alb = base; spec = 1.0;                                                           // métal peint, verni
  } else {
    alb = base * (0.86 + 0.24 * vnoise(uv * 2.5 + seed * 17.0));
  }
  float ndl = max(dot(n, uSunDir), 0.0);
  float vis = 1.0;
  if (ndl > 0.0 && vSD.y < 17.0) vis = 1.0 - palmShadow(vSD, max(vP.y, 0.0), sunLocal(vTh), sunTanEl());
  vec3 col = alb * (SUN_E * ndl * vis + ambient(n) * mix(0.72, 1.0, smoothstep(0.0, 0.6, vP.y + 1.3)));
  if (spec > 0.0) {
    vec3 R = reflect(I, n);
    float fr = pow(1.0 - max(dot(-I, n), 0.0), 5.0);
    col += (R.y > 0.0 ? skyBase(R) : vec3(0.10, 0.085, 0.07)) * (0.04 + 0.4 * fr) * spec + SUN_E * pow(max(dot(R, uSunDir), 0.0), 50.0) * 0.9 * spec * vis;
  }
  o = enc(applyHaze(col, I, dist), 1.0);
}
`;

// Particules instanciées. kind : 0 bouffée (sable, poussière, embruns), 1 trait étiré par la vitesse (grains, gouttes),
// 2 étincelle (trait additif), 3 éclat opaque qui tournoie (verre, feuille, copeau, caillou).
export const GRAIN_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iPosTaille;
layout(location=2) in vec4 iCol;
layout(location=3) in vec4 iVar;      // traits : vitesse ; bouffées et éclats : rotation, sol, graine
layout(location=4) in vec4 iKind;     // kind, brillance, 0, 0
uniform mat4 uViewProj;
uniform vec3 uCam;
uniform vec3 uCamR;
uniform vec3 uCamU;
out vec2 vQ;
out vec4 vCol;
out vec3 vPos;
flat out vec4 vVar;
flat out vec2 vKind;
void main(){
  vec3 c = iPosTaille.xyz;
  float s = iPosTaille.w, kind = iKind.x;
  vec3 wp;
  if (kind > 0.5 && kind < 2.5) {
    vec3 ax = iVar.xyz;
    float L = length(ax);
    vec3 dir = L > 1e-4 ? ax / L : vec3(0.0, 1.0, 0.0);
    vec3 side = cross(dir, c - uCam);
    side /= max(length(side), 1e-5);
    wp = c + dir * (aQ.y * (L * 0.5 + s)) + side * (aQ.x * s);
  } else {
    float a = iVar.x, ca = cos(a), sa = sin(a);
    vec2 q = vec2(aQ.x * ca - aQ.y * sa, aQ.x * sa + aQ.y * ca);
    wp = c + uCamR * (q.x * s) + uCamU * (q.y * s);
  }
  vQ = aQ;
  vCol = iCol;
  vPos = wp;
  vVar = iVar;
  vKind = iKind.xy;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const GRAIN_FS = HEAD + COMMON + `
in vec2 vQ;
in vec4 vCol;
in vec3 vPos;
flat in vec4 vVar;
flat in vec2 vKind;
out vec4 o;
void main(){
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  float kind = vKind.x;
  float back = pow(max(dot(I, uSunDir), 0.0), 3.0);
  if (kind < 0.5) {
    // bouffée : un nuage irrégulier, fondu au ras du sol et tout près de la caméra
    float r = length(vQ);
    float n = vnoise(vQ * 2.3 + vVar.z * 31.0 + vec2(uTime * 0.2, 0.0));
    float g = vnoise(vQ * 9.0 + vVar.z * 17.0);
    float a = (1.0 - smoothstep(0.25, 1.0, r + (n - 0.5) * 0.6)) * vCol.a * smoothstep(0.9, 3.2, dist) * smoothstep(-0.05, 0.30, vPos.y - vVar.y);
    a *= 0.75 + 0.5 * g;
    if (a < 0.012) discard;
    vec3 lit = vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) * 0.9 + SUN_E * (0.30 + back * (0.85 + 0.25 * vKind.y)));
    o = vec4(enc(applyHaze(lit, I, dist), 1.0).rgb, a);
  } else if (kind < 1.5) {
    float a = (1.0 - abs(vQ.x)) * (1.0 - vQ.y * vQ.y) * vCol.a;
    if (a < 0.02) discard;
    vec3 lit = vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) + SUN_E * (0.35 + (0.8 + 0.7 * vKind.y) * back));
    o = vec4(enc(applyHaze(lit, I, dist), 1.0).rgb, min(1.0, a * 1.6));
  } else if (kind < 2.5) {
    float a = (1.0 - abs(vQ.x)) * (1.0 - vQ.y * vQ.y);
    o = enc(vCol.rgb * a * a * vCol.a, 0.0);
  } else {
    if (abs(vQ.x) + abs(vQ.y) > 1.0 || dist < 0.8) discard;
    vec3 c;
    if (vKind.y > 0.5) {
      // verre : il brille quand il renvoie le soleil vers l'œil
      float ph = fract(vVar.z * 17.0 + dot(I.xz, vec2(3.1, 2.3)) * 1.7 + vVar.x * 0.6);
      c = mix(vec3(0.16, 0.22, 0.21), vec3(5.5, 5.6, 5.2) * max(dot(I, uSunDir) * 0.5 + 0.6, 0.2), smoothstep(0.80, 0.92, ph));
    } else {
      float f = 0.55 + 0.45 * abs(sin(vVar.x * 1.3 + vVar.z * 9.0));         // une face au soleil, l'autre non
      c = vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) + SUN_E * (0.15 + 0.55 * f + 0.3 * back));
    }
    o = enc(applyHaze(c, I, dist), 1.0);
  }
}
`;

// Ornières des pneus dans le sable : des rubans posés sur la pente.
export const ORNIERE_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iA;        // x, y, z du début, largeur
layout(location=2) in vec4 iB;        // x, y, z de la fin, force
uniform mat4 uViewProj;
out vec2 vQ;
out float vA;
out vec2 vW;
void main(){
  vec3 a = iA.xyz, b = iB.xyz;
  vec2 d = b.xz - a.xz;
  float L = max(length(d), 1e-4);
  vec2 t = d / L, n = vec2(-t.y, t.x);
  vec3 p = mix(a, b, aQ.y * 0.5 + 0.5);
  p.xz += t * (aQ.y * 0.05) + n * (aQ.x * iA.w * 0.5);
  vQ = aQ;
  vA = iB.w;
  vW = p.xz;
  gl_Position = uViewProj * vec4(p, 1.0);
}
`;

export const ORNIERE_FS = HEAD + COMMON + `
in vec2 vQ;
in float vA;
in vec2 vW;
out vec4 o;
void main(){
  float g = 0.7 + 0.3 * vnoise((vW + uOriginXZ) * 9.0);
  // un creux sombre, deux bourrelets clairs de sable repoussé sur les bords
  float creux = (1.0 - smoothstep(0.35, 0.75, abs(vQ.x))) * g;
  float bord = smoothstep(0.55, 0.80, abs(vQ.x)) * (1.0 - smoothstep(0.85, 1.0, abs(vQ.x)));
  float a = max(creux * 0.62, bord * 0.30) * vA;
  if (a < 0.01) discard;
  vec3 c = mix(vec3(0.050, 0.040, 0.031), vec3(0.36, 0.31, 0.26), step(creux * 0.62, bord * 0.30));
  o = vec4(enc(c, 1.0).rgb, a);
}
`;
