// Effets du mode crash : étincelles, éclats de verre, fumée et vapeur, pièces détachées en volume, traces de pneus et de liquide.
// Tout est calculé, aucune image.
import { HEAD, COMMON } from './sh_common.js';

// Particules instanciées. kind : 0 étincelle (trait étiré), 1 éclat de verre, 3 fumée, poussière ou vapeur.
export const FX_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iPosSize;
layout(location=2) in vec4 iCol;
layout(location=3) in vec4 iVelKind;
uniform mat4 uViewProj;
uniform vec3 uCam;
uniform vec3 uCamR;
uniform vec3 uCamU;
out vec2 vQ;
out vec4 vCol;
out float vKind;
out vec3 vPos;
void main(){
  vec3 c = iPosSize.xyz;
  float s = iPosSize.w, kind = iVelKind.w;
  vec3 wp;
  if (kind < 0.5) {
    vec3 ax = iVelKind.xyz;
    float L = length(ax);
    vec3 dir = L > 1e-4 ? ax / L : vec3(0.0, 1.0, 0.0);
    vec3 side = cross(dir, c - uCam);
    side /= max(length(side), 1e-5);
    wp = c + dir * (aQ.y * (L * 0.5 + s)) + side * (aQ.x * s);
  } else {
    float a = iVelKind.x, ca = cos(a), sa = sin(a);
    vec2 q = vec2(aQ.x * ca - aQ.y * sa, aQ.x * sa + aQ.y * ca);
    if (kind < 1.5) s *= iVelKind.y;          // un éclat posé sur la route s'efface en rétrécissant
    wp = c + uCamR * (q.x * s) + uCamU * (q.y * s);
  }
  vQ = aQ;
  vCol = iCol;
  vKind = kind;
  vPos = wp;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const FX_FS = HEAD + COMMON + `
in vec2 vQ;
in vec4 vCol;
in float vKind;
in vec3 vPos;
uniform highp sampler2D uDepth;   // profondeur de la scène, copiée juste avant la fumée
uniform vec3 uSoft;               // 1 / largeur, 1 / hauteur, 1 si la copie existe
// >>> CAMÉRAS
uniform vec3 uFum;                // fumée : opacité (1 en conduite, moins pendant un plan de crash), distances où elle commence à se voir et où elle est pleine
// <<< CAMÉRAS
out vec4 o;
float zLin(float d){ return 0.4 * 26000.0 / (26000.0 - d * (26000.0 - 0.4)); }
void main(){
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  if (vKind < 0.5) {
    float a = (1.0 - abs(vQ.x)) * (1.0 - vQ.y * vQ.y);
    o = enc(vCol.rgb * a * a * vCol.a, 0.0);
  } else if (vKind < 1.5) {
    if (abs(vQ.x) + abs(vQ.y) > 1.0 || dist < 1.0) discard;
    // un éclat brille quand il renvoie le soleil vers l'œil : ça dépend de lui et de l'angle de vue
    float ph = fract(vCol.a * 17.0 + dot(I.xz, vec2(3.1, 2.3)) * 1.7 + uTime * 0.6 * step(vPos.y, 0.03) + uTime * 6.0 * step(0.03, vPos.y));
    float glint = smoothstep(0.80, 0.92, ph);
    vec3 c = mix(vec3(0.16, 0.22, 0.21), vec3(5.5, 5.6, 5.2) * max(dot(I, uSunDir) * 0.5 + 0.6, 0.2), glint);
    o = enc(applyHaze(c, I, dist), 1.0);
  } else {
    float r = length(vQ);
    float n = vnoise(vQ * 2.1 + vCol.a * 31.0 + vec2(uTime * 0.15, 0.0));
    // >>> CAMÉRAS
    float a = (1.0 - smoothstep(0.30, 1.0, r + (n - 0.5) * 0.55)) * vCol.a * uFum.x * smoothstep(uFum.y, uFum.z, dist) * smoothstep(0.02, 0.5, vPos.y);
    // <<< CAMÉRAS
    // fondu contre la profondeur : plus de bord net là où la bouffée traverse une carrosserie ou le sol
    if (uSoft.z > 0.5) {
      float zs = zLin(texture(uDepth, gl_FragCoord.xy * uSoft.xy).r), zp = zLin(gl_FragCoord.z);
      a *= clamp((zs - zp) / 0.55, 0.0, 1.0);
    }
    if (a < 0.012) discard;
    float back = pow(max(dot(I, uSunDir), 0.0), 3.0);
    vec3 lit = vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) * 0.9 + SUN_E * (0.22 + 0.75 * back));
    o = vec4(enc(applyHaze(lit, I, dist), 1.0).rgb, a);
  }
}
`;

// Pièces détachées : de vraies boîtes, orientées par un quaternion, éclairées face par face.
export const DEB_VS = HEAD + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec4 iPosH;     // centre, demi-côté x
layout(location=3) in vec4 iQuat;     // x, y, z, w
layout(location=4) in vec4 iCol;      // couleur, matière (0 mat, 0,5 tôle peinte, 1 chrome, 2 roue)
layout(location=5) in vec4 iH;        // demi-côtés y, z ; sorte de pièce
uniform mat4 uViewProj;
out vec3 vN;
out vec3 vP;
out vec4 vC;
out vec3 vL;
out vec4 vNl;
vec3 rot(vec4 q, vec3 v){ return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main(){
  vec3 h = vec3(iPosH.w, iH.x, iH.y);
  vL = aPos * h;
  vec3 wp = iPosH.xyz + rot(iQuat, vL);
  vN = rot(iQuat, aNrm);
  vNl = vec4(aNrm, iH.z);
  vP = wp;
  vC = iCol;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const DEB_FS = HEAD + COMMON + `
in vec3 vN;
in vec3 vP;
in vec4 vC;
in vec3 vL;
in vec4 vNl;
out vec4 o;
void main(){
  vec3 n = normalize(vN);
  vec3 toF = vP - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 R = reflect(I, n);
  vec3 env = R.y > 0.0 ? skyBase(R) : vec3(0.10, 0.085, 0.07);
  float fr = pow(1.0 - max(dot(-I, n), 0.0), 5.0);
  float spec = pow(max(dot(R, uSunDir), 0.0), 60.0);
  vec3 alb = vC.rgb;
  float mat = vC.a;
  if (mat > 1.5) {
    // roue : pneu noir strié sur la bande de roulement, jante claire à cinq branches sur les flancs
    float r = length(vL.yz), th = atan(vL.z, vL.y);
    if (abs(vNl.x) > 0.5) {
      float jante = 1.0 - smoothstep(0.200, 0.208, r);
      float branche = smoothstep(0.30, 0.55, abs(sin(th * 2.5))) * smoothstep(0.050, 0.065, r);
      alb = mix(vec3(0.022, 0.022, 0.024), mix(vec3(0.62, 0.63, 0.65), vec3(0.03), branche * (1.0 - smoothstep(0.15, 0.19, r)) * 0.85), jante);
      mat = jante > 0.5 ? 0.9 : 0.0;
    } else { alb = vec3(0.020, 0.020, 0.022) * (0.75 + 0.25 * step(0.5, fract(vL.x * 38.0 + sin(th * 12.0) * 0.25))); mat = 0.0; }
  } else if (vNl.w > 3.5 && vNl.w < 4.5) {
    // portière : la vitre en haut, sombre et brillante
    if (vL.y > 0.10 && abs(vL.z) < 0.46) { alb = vec3(0.02, 0.03, 0.035); mat = 0.6; }
  }
  vec3 dif = alb * (ambient(n) + SUN_E * ndl);
  vec3 col;
  if (mat > 0.75) col = env * alb * 1.5 + SUN_E * spec * 6.0;                      // chrome
  else if (mat > 0.25) col = dif + env * (0.05 + 0.5 * fr) + SUN_E * spec * 1.2;   // tôle peinte, vernie
  else col = dif * (0.8 + 0.2 * vnoise(vL.xz * 40.0));                              // plastique mat, gomme
  o = enc(applyHaze(col, I, dist), 1.0);
}
`;

// Sur l'asphalte : traces de pneus (0), filet de liquide (1), flaque (2).
export const SKID_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iSeg;
layout(location=2) in vec4 iPar;
uniform mat4 uViewProj;
out vec2 vQ;
out vec2 vA;
out vec2 vW;
void main(){
  vec2 a = iSeg.xy, b = iSeg.zw;
  vec2 d = b - a;
  float L = max(length(d), 1e-4);
  vec2 t = d / L, n = vec2(-t.y, t.x);
  float cap = iPar.w > 1.5 ? 0.0 : 0.06;
  vec2 p = mix(a, b, aQ.y * 0.5 + 0.5) + t * (aQ.y * cap) + n * (aQ.x * iPar.x * 0.5);
  vQ = aQ;
  vA = vec2(iPar.y, iPar.w);
  vW = p;
  gl_Position = uViewProj * vec4(p.x, iPar.z, p.y, 1.0);
}
`;

export const SKID_FS = HEAD + COMMON + `
in vec2 vQ;
in vec2 vA;
in vec2 vW;
out vec4 o;
void main(){
  float a;
  vec3 c = vec3(0.0);
  if (vA.y < 0.5) {
    // gomme : deux bandes plus sombres sur les bords du pneu, grain irrégulier
    float g = 0.75 + 0.25 * vnoise(vW * 22.0);
    a = (1.0 - smoothstep(0.55, 1.0, abs(vQ.x))) * (0.72 + 0.28 * smoothstep(0.25, 0.7, abs(vQ.x))) * g * vA.x;
  } else if (vA.y < 1.5) {
    // un filet irrégulier, qui s'interrompt et s'élargit par endroits
    a = (1.0 - smoothstep(0.30, 1.0, abs(vQ.x) + (vnoise(vW * 7.0) - 0.5) * 0.9)) * vA.x * smoothstep(0.30, 0.55, vnoise(vW * 1.9 + 3.7));
    c = vec3(0.012, 0.016, 0.014);
  } else {
    float r = length(vQ) + (vnoise(vW * 5.0) - 0.5) * 0.35;
    a = (1.0 - smoothstep(0.55, 0.95, r)) * vA.x;
    c = vec3(0.012, 0.016, 0.014);
  }
  if (a < 0.01) discard;
  o = vec4(enc(c, 1.0).rgb, a);
}
`;
