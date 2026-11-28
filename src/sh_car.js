// Voiture tracée au rayon dans sa boîte englobante : un coupé fastback original.
import { HEAD, COMMON } from './sh_common.js';

export const CAR_VS = HEAD + `
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj;
uniform vec3 uCarPos;
uniform mat3 uCarRot;
uniform vec3 uBoxC;
uniform vec3 uBoxH;
out vec3 vWorld;
void main(){
  vec3 l = uBoxC + aPos * uBoxH;
  vWorld = uCarPos + uCarRot * l;
  gl_Position = uViewProj * vec4(vWorld, 1.0);
}
`;

export const CAR_FS = HEAD + COMMON + `
in vec3 vWorld;
uniform mat4 uViewProj;
uniform vec3 uCarPos;
uniform mat3 uCarRot;
uniform vec3 uBoxC;
uniform vec3 uBoxH;
uniform vec4 uCarRoad;    // s, d, cap de la route, angle des roues
uniform vec4 uCarState;   // frein, braquage, vitesse, 1 = voiture du joueur
uniform vec3 uPaint;
uniform vec3 uPaint2;
uniform float uStripes;
uniform vec3 uShape;
uniform highp samplerCube uEnv;
uniform float uEnvOn;
// >>> CRASH dégâts de la voiture, dans son repère : enfoncements, zones de froissement, pièces qui pendent ou arrachées
uniform float uDmgOn;     // 0 : voiture intacte, rien de ce qui suit n'est lu
uniform vec4 uDmgA;       // quatre enfoncements : position locale, profondeur
uniform vec4 uDmgB;
uniform vec4 uDmgC;
uniform vec4 uDmgD;
uniform vec4 uDmgR;       // leur étalement (1 / m²)
uniform vec4 uCrush;      // raccourcissement avant, arrière ; décalage du choc avant, arrière (-1 gauche … 1 droite)
uniform vec4 uCrush2;     // pavillon affaissé, capot gondolé, coffre gondolé
uniform vec4 uWheel;      // roue pliée : AVG, AVD, ARG, ARD
uniform vec4 uCrashC;     // pare-chocs arrière (0 en place, 0 à 1 il pend, 2 arraché), vitres (1 étoilées, 2 tombées), feux arrière cassés (1 gauche, 2 droit), pare-chocs avant
uniform vec4 uCrashD;     // feux de détresse, côté du pare-chocs avant qui pend, côté de l'arrière
uniform vec4 uParts;      // pièces parties : capot, coffre, portière gauche, portière droite
uniform vec4 uParts2;     // rétroviseur gauche, rétroviseur droit
uniform vec4 uWheelOff;   // roue arrachée : AVG, AVD, ARG, ARD
float gWz = 0.0, gShF = 0.0, gShR = 0.0, gStep = 1.0, gZo = 0.0, gYo = 0.0, gTrou = 0.0;
// <<< CRASH
float gEnvLod = 0.0;      // 0 fastback, 1 berline à coffre, 2 break ; hauteur en plus
out vec4 o;

float gMat;
float sdBox3(vec3 p, vec3 b, float r){
  vec3 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}
float smin(float a, float b, float k){
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float smax(float a, float b, float k){ return -smin(-a, -b, k); }

float map(vec3 p){
  // >>> CRASH zones de froissement : l'avant et l'arrière se raccourcissent, le pavillon s'affaisse
  gWz = p.z; gStep = 1.0; gShF = 0.0; gShR = 0.0;
  if (uDmgOn > 0.5) {
    const float ZF = 1.10, LF = 1.32, ZR = -1.68, LR = 0.74;   // devant le pare-brise ; derrière la lunette et les roues arrière
    float cf = uCrush.x * clamp(1.0 + uCrush.z * p.x * 0.8, 0.30, 1.0), cr = uCrush.y * clamp(1.0 + uCrush.w * p.x * 0.8, 0.30, 1.0);
    gShF = uCrush.x * clamp(1.0 + uCrush.z * sign(p.x) * 0.66, 0.30, 1.0) * (1.40 - ZF) / LF;
    gShR = 0.0;
    if (p.z > ZF && cf > 0.0) { float k = LF / (LF - cf); p.z = ZF + (p.z - ZF) * k; gStep = 1.0 / (k * (1.0 + 1.4 * abs(uCrush.z) * uCrush.x)); }
    else if (p.z < ZR && cr > 0.0) { float k = LR / (LR - cr); p.z = ZR + (p.z - ZR) * k; gStep = 1.0 / (k * (1.0 + 1.4 * abs(uCrush.w) * uCrush.y)); }
    if (uCrush2.x > 0.0 && p.y > 0.86) { float k = 0.46 / (0.46 - uCrush2.x); p.y = 0.86 + (p.y - 0.86) * k; gStep = min(gStep, 1.0 / k); }
  }
  gZo = p.z; gYo = p.y;
  // <<< CRASH
  float ax = abs(p.x);
  float taper = 1.0 - (p.z > 0.0 ? 0.09 : 0.035) * smoothstep(1.05, 2.4, abs(p.z));
  float hip = 0.045 * exp(-pow((p.z + 1.30) / 0.60, 2.0)) * smoothstep(0.35, 0.75, p.y);
  // épaule au-dessus de la ceinture de caisse, bas de caisse rentré, ailes renflées autour des roues, faces galbées
  float shoulder = 0.030 * smoothstep(0.70, 0.80, p.y) + 0.035 * smoothstep(0.42, 0.26, p.y);
  float zfw = min(abs(p.z - 1.40), abs(p.z + 1.42));
  float flare = 0.030 * exp(-pow(zfw / 0.50, 2.0)) * smoothstep(0.82, 0.55, p.y);
  float sx = ax / (taper + hip + flare - shoulder);
  float body = sdBox3(vec3(sx, p.y - 0.555 + 0.020 * ax * ax - 0.014 * exp(-pow(ax / 0.30, 2.0)) - 0.017 * exp(-pow((ax - 0.74) / 0.13, 2.0)), p.z + 0.01), vec3(0.950, 0.335, 2.365 - 0.055 * ax * ax), 0.165);
  float cab = p.y - (1.292 + uShape.y - 0.13 * ax * ax);
  cab = smax(cab, ((p.y - 0.90) + 0.62 * (p.z - 1.13) + 0.10 * ax * ax) * 0.850, 0.10);
  float rs = uShape.x < 0.5 ? 0.215 : (uShape.x < 1.5 ? 0.62 : 1.7);
  float rp = uShape.x < 0.5 ? -0.32 : (uShape.x < 1.5 ? -1.00 : -1.98);
  float rcurve = uShape.x < 0.5 ? 0.022 * (p.z + 1.25) * (p.z + 1.25) - 0.02 : 0.0;
  cab = smax(cab, ((p.y - 1.30 - uShape.y) - rs * (p.z - rp) + 0.11 * ax * ax + rcurve) / sqrt(1.0 + rs * rs), 0.14);
  cab = smax(cab, ((ax - 0.820) + 0.34 * (p.y - 0.90)) * 0.9468, 0.09);
  cab = smax(cab, 0.82 - p.y, 0.02);
  cab = smax(cab, -(p.z + 2.33), 0.04);
  float d = smin(body, cab, 0.075);
  float lip = sdBox3(vec3(ax, p.y - 0.905 + 0.050 * ax * ax, p.z + 2.250 - 0.055 * ax * ax), vec3(0.84 * taper, 0.018, 0.070), 0.016);
  d = smin(d, lip, 0.085);
  float rec = sdBox3(vec3(ax, p.y - 0.70, p.z + 2.405), vec3(0.74, 0.118, 0.05), 0.03);
  d = smax(d, -rec, 0.012);
  // feux arrière en relief : lentille bombée dans un cerclage chromé
  vec2 lc = vec2(min(abs(ax - 0.385), abs(ax - 0.600)), p.y - 0.70);
  float lrr = length(lc);
  float bez = length(vec2(lrr - 0.090, p.z + 2.368)) - 0.012;
  float lensD = (length(vec3(lc, (p.z + 2.352) * 2.4)) - 0.080) * 0.42;
  float zf = p.z - 1.40, zr = p.z + 1.42;
  // >>> CRASH les roues reculent d'un bloc, sans s'écraser avec la tôle
  if (uDmgOn > 0.5) { zf = gWz - 1.40 + gShF; zr = gWz + 1.42 - gShR; }
  // <<< CRASH
  bool front = abs(zf) < abs(zr);
  float zw = front ? zf : zr;
  vec2 wc = vec2(p.y - 0.335, zw);
  float arch = max(length(wc) - 0.405, 0.50 - ax);
  d = smax(d, -arch, 0.03);
  gMat = 1.0;
  if (bez < d) { d = bez; gMat = 3.0; }
  if (lensD < d) { d = lensD; gMat = 5.0; }
  float bump = sdBox3(vec3(sx, p.y - 0.455, abs(p.z + 0.01) - 2.385), vec3(0.960, 0.048, 0.055), 0.04);
  // >>> CRASH pare-chocs qui pend d'un côté, puis arraché
  if (uDmgOn > 0.5) {
    float hg = p.z < 0.0 ? uCrashC.x : uCrashC.w, sd = 0.5 + 0.5 * p.x * (p.z < 0.0 ? uCrashD.z : uCrashD.y) / 0.96;
    if (hg > 1.5) bump = 1e3;
    else if (hg > 0.0) bump = sdBox3(vec3(p.x, p.y - 0.455 + hg * 0.26 * sd, abs(p.z + 0.01) - 2.385 - hg * 0.05 * sd), vec3(0.960, 0.048, 0.055), 0.04) * 0.9;
  }
  // <<< CRASH
  if (bump < d) { d = bump; gMat = 3.0; }
  float st = front ? uCarState.y * 0.32 * sign(p.x) : 0.0;
  vec3 pw = vec3(ax - 0.830, wc.x, wc.y);
  float cs = cos(st), sn = sin(st);
  pw.xz = vec2(pw.x * cs - pw.z * sn, pw.x * sn + pw.z * cs);
  // >>> CRASH roue pliée : elle braque de travers et se couche
  if (uDmgOn > 0.5) {
    float wb = front ? (p.x < 0.0 ? uWheel.x : uWheel.y) : (p.x < 0.0 ? uWheel.z : uWheel.w);
    if ((front ? (p.x < 0.0 ? uWheelOff.x : uWheelOff.y) : (p.x < 0.0 ? uWheelOff.z : uWheelOff.w)) > 0.5) pw.x += 40.0;     // roue arrachée : il ne reste que le passage de roue
    if (wb > 0.0) {
      float c1 = cos(wb * 0.42), s1 = sin(wb * 0.42), c2 = cos(wb * 0.30), s2 = sin(wb * 0.30);
      pw.xz = vec2(pw.x * c1 - pw.z * s1, pw.x * s1 + pw.z * c1);
      pw.xy = vec2(pw.x * c2 - pw.y * s2, pw.x * s2 + pw.y * c2);
    }
  }
  // <<< CRASH
  float rw = length(pw.yz);
  float wheel = length(max(vec2(rw - 0.285, abs(pw.x) - 0.075), 0.0)) - 0.05;
  wheel = smax(wheel, -max(rw - 0.205, 0.082 - pw.x), 0.012);
  wheel = min(wheel, max(rw - 0.052, abs(pw.x - 0.090) - 0.028));
  if (wheel < d) { d = wheel; gMat = 2.0; }
  float mir = (length(vec3(ax - 1.000, p.y - 1.005, p.z - 0.62) / vec3(0.052, 0.046, 0.080)) - 1.0) * 0.046;
  mir = min(mir, sdBox3(vec3(ax - 0.955, p.y - 0.985, p.z - 0.62), vec3(0.045, 0.011, 0.011), 0.008));
  // >>> CRASH rétroviseur arraché
  if (uDmgOn > 0.5 && (p.x < 0.0 ? uParts2.x : uParts2.y) > 0.5) mir = 1e3;
  // <<< CRASH
  if (mir < d) { d = mir; gMat = 3.0; }
  float scoop = sdBox3(vec3(ax - 0.985, p.y - 0.665, p.z + 0.87), vec3(0.045, 0.060, 0.160), 0.022);
  if (uShape.x < 0.5) d = smax(d, -scoop, 0.014);
  float handle = sdBox3(vec3(ax - 0.948 + 0.030 * smoothstep(0.70, 0.80, p.y), p.y - 0.812, p.z + 0.30), vec3(0.014, 0.011, 0.062), 0.009);
  if (handle < d) { d = handle; gMat = 3.0; }
  float plateD = sdBox3(vec3(ax, p.y - 0.345, p.z + 2.372), vec3(0.165, 0.052, 0.007), 0.006);
  if (plateD < d) { d = plateD; gMat = 6.0; }
  float guard = sdBox3(vec3(ax - 0.40, p.y - 0.475, abs(p.z + 0.01) - 2.445), vec3(0.022, 0.062, 0.024), 0.018);
  // >>> CRASH
  if (uDmgOn > 0.5 && (p.z < 0.0 ? uCrashC.x : uCrashC.w) > 0.0) guard = 1e3;
  // <<< CRASH
  if (guard < d) { d = guard; gMat = 3.0; }
  float ex = max(length(vec2(ax - 0.50, p.y - 0.275)) - 0.036, abs(p.z + 2.33) - 0.075);
  if (ex < d) { d = ex; gMat = 4.0; }
  ex = 1e3;
  if (ex < d) { d = ex; gMat = 3.0; }
  // >>> CRASH tôle enfoncée, plis des zones froissées, capot et coffre qui gondolent ; ouvertures laissées par les pièces parties
  gTrou = 0.0;
  if (uDmgOn > 0.5 && uParts.x + uParts.y + uParts.z + uParts.w > 0.5) {
    // capot parti : la baie moteur à nu, avec le bloc au fond ; coffre parti : la malle ouverte ; portière partie : l'habitacle béant
    float trou = 1e3;
    if (uParts.x > 0.5) trou = sdBox3(vec3(p.x, p.y - 1.02, p.z - 1.66), vec3(0.70, 0.34, 0.50), 0.09);
    if (uParts.y > 0.5) trou = min(trou, sdBox3(vec3(p.x, p.y - 1.04, p.z + 2.02), vec3(0.66, 0.26, 0.26), 0.08));
    if ((p.x < 0.0 ? uParts.z : uParts.w) > 0.5) trou = min(trou, sdBox3(vec3(abs(p.x) - 1.02, p.y - 0.80, p.z + 0.02), vec3(0.30, 0.42, 0.52), 0.09));
    if (-trou > d) { d = -trou; gMat = 1.0; gTrou = 1.0; }
    if (uParts.x > 0.5) {
      float bloc = min(sdBox3(vec3(p.x, p.y - 0.70, p.z - 1.62), vec3(0.30, 0.10, 0.28), 0.04), sdBox3(vec3(abs(p.x) - 0.47, p.y - 0.72, p.z - 1.50), vec3(0.07, 0.07, 0.16), 0.05));
      if (bloc < d) { d = bloc; gMat = 3.0; gTrou = 0.0; }
    }
  }
  // loin de la tôle, pas besoin du détail des dégâts : on retire seulement ce que les plis et le capot soulevé peuvent ajouter,
  // AVANT de réduire le pas (sinon une fausse coque apparaît autour des zones froissées)
  if (uDmgOn > 0.5 && d > 0.18) d = (d - 0.07 * (uCrush2.y + uCrush2.z) - 0.035) * gStep;
  else if (uDmgOn > 0.5) {
    vec3 qa = p - uDmgA.xyz, qb = p - uDmgB.xyz, qc = p - uDmgC.xyz, qd = p - uDmgD.xyz;
    vec4 dq = vec4(dot(qa, qa), dot(qb, qb), dot(qc, qc), dot(qd, qd)) * uDmgR, dw = vec4(uDmgA.w, uDmgB.w, uDmgC.w, uDmgD.w);
    // une cuvette de tôle : fond plat, bord franc (même loi que la forme de collision, pour que les caisses s'emboîtent)
    vec4 e4 = exp(-dq * dq);
    float creux = dot(dw, e4);
    // plis à arêtes vives : en travers des zones froissées, en facettes dans les cuvettes. Ce sont eux qui cassent les reflets.
    float zf2 = smoothstep(1.10, 1.36, p.z) * uCrush.x, zr2 = smoothstep(-1.68, -1.90, p.z) * uCrush.y * 1.6, fr = zf2 + zr2;
    // des plis irréguliers : espacement et relief changent d'un endroit à l'autre, comme de la tôle chiffonnée et non un soufflet
    float pli = abs(fract(p.z * 3.0 + 0.85 * sin(p.x * 2.3 + p.y * 3.7 + 1.3) + 0.45 * sin(p.z * 7.1 + p.x * 5.0)) - 0.5) * 2.0;
    float relief = 0.55 + 0.45 * abs(sin(p.x * 2.9 + p.z * 1.7 + p.y * 2.1));
    float pli3 = abs(fract((p.z + p.y * 0.9) * 2.1 + 0.4 * sin(p.x * 3.3)) - 0.5) * 2.0;
    float pli2 = abs(fract((p.x * 0.8 + p.y) * 2.3 + 0.31 * sin(p.z * 5.0)) - 0.5) * 2.0;
    d += creux * (0.80 + 0.20 * pli2) + min(fr, 0.6) * (0.045 * relief * (pli - 0.5) + 0.022 * (pli3 - 0.5) + 0.012 * (pli2 - 0.5)) + min(creux * 4.0, 1.0) * 0.016 * (pli - 0.5);
    float top = smoothstep(0.74, 0.86, p.y) * (1.0 - smoothstep(0.55, 0.95, abs(p.x)));
    d -= top * (uCrush2.y * 0.070 * exp(-pow((p.z - 1.55) / 0.26, 2.0)) + uCrush2.z * 0.060 * exp(-pow((p.z + 1.95) / 0.22, 2.0)));
    // pas de marche réduit seulement là où la tôle est déformée, à la mesure de sa pente : ailleurs la distance reste exacte
    d *= gStep / (1.0 + dot(dw * sqrt(uDmgR), 6.6 * e4 * (1.0 - e4)) + 1.3 * creux + 2.2 * fr + 0.4 * (uCrush2.y + uCrush2.z) * top);
  }
  // <<< CRASH
  return d * 0.9;
}
vec3 calcNormal(vec3 p){
  const vec2 e = vec2(0.0022, -0.0022);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}

// Ce que la carrosserie reflète : ciel, sol, immeubles à gauche, palmiers à droite, qui défilent avec la route.
vec3 envCar(vec3 R){
  if (uEnvOn > 0.5) {
    vec3 e = textureLod(uEnv, R, gEnvLod).rgb;
    if (uLdr > 0.5) e = e * e * 16.0;
    return e;
  }
  float c = cos(uCarRoad.z), s = sin(uCarRoad.z);
  float Rl = R.x * c - R.z * s;
  float Rf = R.x * s + R.z * c;
  vec3 col;
  if (R.y > 0.0) {
    col = skyBase(R);
    vec2 uv = R.xz / (R.y + 0.16) * 2.3 + vec2(uTime * 0.0035, 3.7);
    float n = fbm2(uv) * 0.62 + vnoise(uv * 3.3 + 7.0) * 0.38;
    vec3 cc = mix(vec3(0.44, 0.40, 0.40), vec3(4.6, 3.9, 3.0), pow(max(dot(R, uSunDir), 0.0), 2.2));
    col = mix(col, cc, smoothstep(0.40, 0.62, n) * 0.85);
    // couronnes de palmiers qui glissent sur le toit, la lunette et les ailes
    if (Rl > 0.03) {
      float tC = 2.6 / Rl;
      float sC = uCarRoad.x + Rf * tC, hC = 0.8 + R.y * tC;
      float kc = floor(sC / 13.0 + 0.5);
      vec4 pc = palmInfo(kc, 0.0);
      vec2 c2 = vec2(sC - (kc * 13.0 + (pc.r - 0.5) * 4.0), hC - (9.5 + pc.g * 4.5) - 0.4);
      float fr = 0.45 + 0.55 * abs(sin(atan(c2.y, c2.x) * 5.5 + kc));
      float crownR = 1.0 - smoothstep(1.6 * fr, 3.5 * fr, length(c2));
      col = mix(col, vec3(0.055, 0.050, 0.030), crownR * 0.92 * smoothstep(0.03, 0.10, Rl));
    }
  } else {
    col = mix(vec3(0.040, 0.038, 0.036), vec3(0.34, 0.265, 0.20), smoothstep(0.25, 0.85, Rl));
    col = mix(col, hazeColor(R), smoothstep(-0.030, 0.0, R.y) * 0.55);
  }
  if (Rl < -0.04) {
    float tW = (21.0 + uCarRoad.y) / (-Rl);
    float sHit = uCarRoad.x + Rf * tW;
    float hHit = 0.8 + R.y * tW;
    float cell = floor(sHit / 26.0);
    float hB = 9.0 + 26.0 * hash11(cell * 1.7 + 3.0);
    float gap = smoothstep(0.40, 0.47, abs(fract(sHit / 26.0) - 0.5));
    if (hHit < hB && hHit > -1.0) {
      vec3 bc = 0.22 + 0.42 * hash32(vec2(cell, 7.0));
      bc = mix(bc, vec3(0.45), 0.35) * (0.60 + 0.30 * step(0.5, fract(hHit / 3.3)));
      col = mix(col, bc, 0.92 * (1.0 - gap * 0.7) * smoothstep(-0.04, -0.12, Rl));
    }
  } else if (Rl > 0.04) {
    float tW = max(9.4 - uCarRoad.y, 1.0) / Rl;
    float sHit = uCarRoad.x + Rf * tW;
    float hHit = 0.8 + R.y * tW;
    float k = floor(sHit / 13.0 + 0.5);
    vec4 pi = palmInfo(k, 0.0);
    float sk = k * 13.0 + (pi.r - 0.5) * 4.0;
    float Hp = 9.5 + pi.g * 4.5;
    float dx = abs(sHit - sk);
    float trunk = (1.0 - smoothstep(0.14, 0.42, dx)) * step(hHit, Hp) * step(0.0, hHit);
    float crown = 1.0 - smoothstep(1.1, 3.3, length(vec2(dx, hHit - Hp - 0.4)));
    col = mix(col, vec3(0.10, 0.085, 0.055), max(trunk, crown * 0.85));
  }
  return col;
}

vec3 interior(vec3 p, vec3 rd, vec3 rdW){
  vec3 dark = vec3(0.020, 0.020, 0.022);
  if (rd.z <= 0.02) return dark;
  // plage arrière
  if (rd.y < -0.01) {
    float th = (0.925 - p.y) / rd.y;
    vec3 q = p + rd * th;
    if (th > 0.0 && q.z > -1.66 && q.z < -0.96 && abs(q.x) < 0.66) return vec3(0.060, 0.058, 0.055) * (0.7 + 0.5 * smoothstep(-1.66, -0.96, q.z));
  }
  // dossier de la banquette
  float tb = (-0.96 - p.z) / rd.z;
  if (tb > 0.0) {
    vec3 q = p + rd * tb;
    if (q.y < 0.985 - 0.04 * smoothstep(0.3, 0.6, abs(q.x))) return vec3(0.17, 0.105, 0.060) * (0.22 + 0.50 * smoothstep(0.55, 0.985, q.y)) * (0.86 + 0.14 * step(0.5, fract(q.x * 6.0)));
  }
  // au-delà : pare-brise clair, sièges avant, appuie-tête et conducteur en silhouette
  vec3 col = dark;
  float den = rd.y + 0.62 * rd.z;
  float tw = abs(den) > 1e-4 ? -((p.y - 0.90) + 0.62 * (p.z - 1.13)) / den : -1.0;
  vec3 qw = p + rd * tw;
  if (tw > 0.0 && abs(qw.x) < 0.62 && qw.y > 0.92 && qw.y < 1.28)
    col = hazeColor(rdW) * 0.20 + skyBase(normalize(rdW + vec3(0.0, 0.3, 0.0))) * 0.05;
  // volant et haut de planche de bord, en silhouette devant le pare-brise
  float tv = (0.46 - p.z) / rd.z;
  if (tv > 0.0) {
    vec3 qv = p + rd * tv;
    float wheelR = abs(length(vec2(qv.x + 0.36, (qv.y - 1.00) * 1.25)) - 0.165) - 0.017;
    float spoke = max(abs(qv.y - 1.00) - 0.014, abs(qv.x + 0.36) - 0.16);
    float dash = qv.y - (0.945 + 0.012 * cos(qv.x * 4.0));
    col = mix(vec3(0.014), col, smoothstep(-0.003, 0.010, min(min(wheelR, spoke), dash)));
  }
  float ts = (-0.05 - p.z) / rd.z;
  if (ts > 0.0) {
    vec3 ps = p + rd * ts;
    float axs = abs(ps.x);
    float seat = max(abs(axs - 0.36) - 0.22, ps.y - 1.03);
    float rest = max(abs(axs - 0.36) - 0.095, abs(ps.y - 1.11) - 0.085) - 0.015;
    float head = length(vec2(ps.x + 0.36, (ps.y - 1.135) * 0.9)) - 0.105;
    col = mix(vec3(0.17, 0.105, 0.060) * 0.42, col, smoothstep(-0.004, 0.014, min(seat, rest)));
    col = mix(vec3(0.018, 0.015, 0.013), col, smoothstep(-0.004, 0.014, head));
  }
  return col;
}

void main(){
  vec3 rdW = normalize(vWorld - uCam);
  vec3 ro = (uCam - uCarPos) * uCarRot;
  vec3 rd = rdW * uCarRot;
  vec3 inv = 1.0 / rd;
  vec3 t0 = (uBoxC - uBoxH - ro) * inv, t1 = (uBoxC + uBoxH - ro) * inv;
  vec3 tn = min(t0, t1), tf = max(t0, t1);
  float tN = max(max(tn.x, tn.y), max(tn.z, 0.0));
  float tF = min(min(tf.x, tf.y), tf.z);
  if (tN >= tF) discard;
  float t = tN;
  bool hit = false;
  for (int i = 0; i < 64; i++) {
    float dd = map(ro + rd * t);
    if (dd < 0.0012 * (1.0 + t * 0.03)) { hit = true; break; }
    t += dd;
    if (t > tF) break;
  }
  if (!hit) discard;
  vec3 p = ro + rd * t;
  map(p);
  float m = gMat;
  // >>> CRASH ce que la forme sait du point touché : intérieur d'une ouverture, position dans la voiture intacte
  float mTrou = gTrou, mZo = gZo, mYo = gYo;
  // <<< CRASH
  vec3 n = calcNormal(p);
  vec3 nW = normalize(uCarRot * n);
  vec3 wp = uCarPos + uCarRot * p;
  float ax = abs(p.x);
  float hero = uCarState.w;

  vec3 V = -rdW;
  float ndv = max(dot(nW, V), 0.0);
  vec3 R = reflect(rdW, nW);
  float F = 0.065 + 0.935 * pow(1.0 - ndv, 5.0);
  vec2 sunL = sunLocal(uCarRoad.z);
  float tEl = sunTanEl();
  float vis = 1.0 - palmShadow(vec2(uCarRoad.x + p.z, uCarRoad.y + p.x), p.y, sunL, tEl);
  float ndl = max(dot(nW, uSunDir), 0.0);
  float aoY = mix(0.35, 1.0, smoothstep(0.18, 0.80, p.y));
  // occlusion ambiante : la forme elle-même bouche le ciel dans les creux
  float a1 = map(p + n * 0.035) / 0.9, a2 = map(p + n * 0.10) / 0.9, a3 = map(p + n * 0.22) / 0.9;
  float aoS = sat(1.0 - (max(0.035 - a1, 0.0) * 6.0 + max(0.10 - a2, 0.0) * 2.4 + max(0.22 - a3, 0.0) * 1.0));
  aoY *= mix(0.40, 1.0, aoS);
  // ombre que la voiture porte sur elle-même (becquet, rétroviseurs, pavillon), pour la voiture du joueur
  if (hero > 0.5 && ndl > 0.0) {
    vec3 sl = uSunDir * uCarRot;
    float ts = 0.06, sh = 1.0;
    for (int i = 0; i < 14; i++) {
      float hh = map(p + n * 0.014 + sl * ts) / 0.9;
      sh = min(sh, 9.0 * hh / ts);
      ts += clamp(hh, 0.035, 0.28);
      if (sh < 0.02 || ts > 2.6) break;
    }
    vis *= sat(sh);
  }
  float sunSpec = pow(max(dot(R, uSunDir), 0.0), 900.0) * 55.0 + pow(max(dot(R, uSunDir), 0.0), 60.0) * 1.1;
  // >>> CRASH la matière se lit dans le repère de la voiture intacte : calandre, feux, bandes et vitres suivent la tôle froissée
  if (uDmgOn > 0.5 && (m < 1.5 || m > 2.5)) { p.z = mZo; p.y = mYo; }
  // <<< CRASH
  vec3 col;

  if (m < 1.5) {
    // carrosserie, vitres, feux
    vec3 alb = uPaint;
    float up = smoothstep(0.30, 0.60, n.y);
    float st = smoothstep(0.075, 0.092, ax) * (1.0 - smoothstep(0.345, 0.362, ax)) * up * uStripes;
    st = max(st, smoothstep(0.075, 0.092, ax) * (1.0 - smoothstep(0.345, 0.362, ax)) * step(p.z, -2.20) * step(0.80, p.y) * uStripes);
    alb = mix(alb, uPaint2, st);
    float pin = max(1.0 - smoothstep(0.004, 0.009, abs(ax - 0.052)), 1.0 - smoothstep(0.004, 0.009, abs(ax - 0.385))) * up * uStripes;
    alb = mix(alb, uPaint2, pin * 0.9);
    float dust = smoothstep(0.66, 0.26, p.y) * (0.45 + 0.55 * vnoise(vec2(p.z * 5.0, p.y * 9.0))) * 0.40 + smoothstep(-2.05, -2.36, p.z) * 0.10;
    alb = mix(alb, vec3(0.19, 0.16, 0.125), dust * 0.55);
    // vitres
    float rsl = uShape.x < 0.5 ? 0.215 : (uShape.x < 1.5 ? 0.62 : 1.7);
    float rpv = uShape.x < 0.5 ? -0.32 : (uShape.x < 1.5 ? -1.00 : -1.98);
    float zfb = rpv + (p.y - 1.30 - uShape.y) / rsl;
    float zws = 1.13 - (p.y - 0.90) / 0.62;
    float rwin = smoothstep(-1.66, -1.62, p.z) * (1.0 - smoothstep(-0.52, -0.48, p.z)) * (1.0 - smoothstep(0.575, 0.605, ax)) * step(0.955, p.y) * smoothstep(0.5, 0.7, n.y);
    float wsh = smoothstep(0.50, 0.54, p.z) * (1.0 - smoothstep(1.04, 1.08, p.z)) * (1.0 - smoothstep(0.60, 0.63, ax)) * step(0.93, p.y) * smoothstep(0.2, 0.45, n.z);
    if (uShape.x > 0.5) {
      float rearP = (p.y - 1.30 - uShape.y) - rsl * (p.z - rpv);
      rwin = (1.0 - smoothstep(0.03, 0.06, abs(rearP))) * smoothstep(0.96, 0.99, p.y) * (1.0 - smoothstep(1.19 + uShape.y, 1.23 + uShape.y, p.y)) * (1.0 - smoothstep(0.60, 0.63, ax)) * step(p.z, rpv + 0.25);
    }
    float side = smoothstep(0.50, 0.62, abs(n.x)) * smoothstep(0.945, 0.965, p.y) * (1.0 - smoothstep(1.215 + uShape.y, 1.235 + uShape.y, p.y))
      * smoothstep(zfb + 0.42, zfb + 0.47, p.z) * (1.0 - smoothstep(zws - 0.19, zws - 0.14, p.z));
    side *= 1.0 - (1.0 - smoothstep(0.022, 0.032, abs(p.z + 0.27)));
    float gl = max(rwin, max(wsh, side));
    float trim = smoothstep(0.03, 0.30, gl) * (1.0 - smoothstep(0.70, 0.97, gl));
    // panneau arrière : feux ronds, plaque sans texte
    float tp = step(p.z, -2.345) * (1.0 - smoothstep(0.730, 0.742, ax)) * (1.0 - smoothstep(0.110, 0.120, abs(p.y - 0.70)));
    float lr = min(length(vec2(ax - 0.600, p.y - 0.70)), length(vec2(ax - 0.385, p.y - 0.70)));
    float lamp = tp * (1.0 - smoothstep(0.076, 0.084, lr));
    float ring = tp * smoothstep(0.078, 0.084, lr) * (1.0 - smoothstep(0.094, 0.100, lr));
    float plate = tp * (1.0 - smoothstep(0.165, 0.175, ax)) * (1.0 - smoothstep(0.070, 0.078, abs(p.y - 0.70)));
    // avant : calandre et phares
    float fp = step(2.30, p.z) * (1.0 - smoothstep(0.60, 0.62, ax)) * (1.0 - smoothstep(0.105, 0.115, abs(p.y - 0.63)));
    float hl = step(2.25, p.z) * (1.0 - smoothstep(0.085, 0.095, length(vec2(ax - 0.72, p.y - 0.64))));
    // joints de portes et bas de caisse
    float seam = (1.0 - smoothstep(0.004, 0.010, min(abs(p.z - 0.70), abs(p.z + 0.46)))) * smoothstep(0.6, 0.8, abs(n.x)) * step(p.y, 0.93) * step(0.34, p.y);
    float sill = 1.0 - smoothstep(0.27, 0.31, p.y);

    vec3 dif = alb * (SUN_E * ndl * vis + ambient(nW) * aoY) * (0.72 + 0.28 * ndv);
    gEnvLod = 1.0;
    vec3 env = envCar(R);
    env = env / (1.0 + 0.28 * max(env.r, max(env.g, env.b)));
    gEnvLod = 0.0;
    vec3 envN = envCar(R);
    envN = envN / (1.0 + 0.16 * max(envN.r, max(envN.g, envN.b)));
    col = dif + env * F * aoY * 1.15 + SUN_E * sunSpec * vis;
    // paillettes du vernis, visibles de près sur la voiture du joueur
    vec3 fc = floor(p * 380.0);
    float fk = hash21(fc.xz + fc.y * 17.0);
    vec3 fn = normalize(nW + (hash32(fc.xz + fc.y * 5.0) - 0.5) * 0.55);
    float flake = step(0.955, fk) * pow(max(dot(fn, normalize(V + uSunDir)), 0.0), 26.0);
    col += SUN_E * flake * 0.9 * vis * hero * (1.0 - st) * (1.0 - smoothstep(0.0025, 0.0060, fwidth(p.x) + fwidth(p.z)));
    col *= 1.0 - 0.75 * seam;
    col = mix(col, envN * 0.7, (1.0 - smoothstep(0.011, 0.016, length(vec2(p.x, p.z + 2.19)))) * up);
    col *= 1.0 - 0.80 * step(-1.03, p.z) * step(p.z, -0.71) * step(abs(p.y - 0.665), 0.062) * smoothstep(0.985, 0.955, ax) * step(0.9, ax) * (1.0 - step(0.5, uShape.x));
    float lidL = (1.0 - smoothstep(0.004, 0.010, abs(ax - 0.71))) * step(-2.26, p.z) * step(p.z, -1.74);
    float lidF = (1.0 - smoothstep(0.004, 0.010, abs(p.z + 1.74))) * step(ax, 0.71);
    col *= 1.0 - 0.62 * max(lidL, lidF) * up;
    float sideM = smoothstep(0.70, 0.90, abs(n.x));
    float crease = (1.0 - smoothstep(0.003, 0.011, abs(p.y - 0.775))) * sideM * step(abs(p.z), 2.1);
    col *= 1.0 - 0.35 * crease;
    float strip = (1.0 - smoothstep(0.012, 0.018, abs(p.y - 0.345))) * sideM * step(abs(p.z), 1.02);
    float handle = (1.0 - smoothstep(0.055, 0.062, abs(p.z + 0.30))) * (1.0 - smoothstep(0.013, 0.018, abs(p.y - 0.815))) * sideM;
    col = mix(col, env * 0.7, max(strip, handle));
    float vents = (1.0 - smoothstep(0.010, 0.016, abs(fract((p.z + 0.98) / 0.075) - 0.5) * 0.075)) * step(-0.98, p.z) * step(p.z, -0.755) * step(abs(p.y - 0.66), 0.055) * sideM;
    col *= 1.0 - 0.85 * vents;
    float mkR = step(p.z, -2.06) * step(-2.19, p.z) * step(abs(p.y - 0.640), 0.020) * sideM;
    col = mix(col, vec3(0.16, 0.012, 0.010) * (ambient(nW) + SUN_E * 0.4), mkR);
    col = mix(col, vec3(0.012) + env * 0.03, sill);
    col = mix(col, vec3(0.014) + env * 0.03, step(p.z, -2.22) * (1.0 - smoothstep(0.36, 0.40, p.y)));
    float zfa = p.z - 1.40, zra = p.z + 1.42;
    float inArch = step(length(vec2(p.y - 0.335, abs(zfa) < abs(zra) ? zfa : zra)), 0.430) * step(0.52, ax) * step(ax, 0.93);
    col = mix(col, vec3(0.006), inArch);
    float lipA = (1.0 - smoothstep(0.004, 0.013, abs(length(vec2(p.y - 0.335, abs(zfa) < abs(zra) ? zfa : zra)) - 0.418))) * step(0.90, ax) * step(0.30, p.y);
    col = mix(col, envN * 0.75, lipA * 0.85);
    if (tp > 0.5) {
      col = vec3(0.016, 0.016, 0.017) * (SUN_E * ndl + ambient(nW)) * (0.70 + 0.30 * mix(step(0.5, fract(p.x * 34.0)), 0.5, sat(fwidth(p.x * 34.0) * 1.3))) + env * 0.02;
      col = mix(col, env * 0.55, (1.0 - smoothstep(0.004, 0.008, abs(abs(p.y - 0.70) - 0.106))) * 0.9);
      vec3 lens = vec3(0.17, 0.009, 0.009) * (0.5 + 0.5 * smoothstep(0.084, 0.0, lr)) * (ambient(nW) + SUN_E * 0.3);
      lens *= 0.62 + 0.38 * mix(step(0.5, fract(lr * 46.0)), 0.5, sat(fwidth(lr * 46.0) * 1.3));
      lens += vec3(0.50, 0.03, 0.02) * (1.0 - smoothstep(0.0, 0.014, length(vec2(lr - 0.045, 0.0)))) * 0.10;
      lens += vec3(1.0, 0.07, 0.03) * (0.012 + 9.0 * uCarState.x) * (0.6 + 0.4 * smoothstep(0.084, 0.02, lr));
      float lcx = length(vec2(ax - 0.600, p.y - 0.70)) < length(vec2(ax - 0.385, p.y - 0.70)) ? 0.600 : 0.385;
      lens += vec3(1.0, 0.85, 0.75) * (1.0 - smoothstep(0.004, 0.016, length(vec2(ax - lcx - 0.024, p.y - 0.728)))) * 0.9;
      col = mix(col, lens + env * 0.10, lamp);
      col = mix(col, env * 0.55 + SUN_E * sunSpec * 0.4, ring);
      float cap = 1.0 - smoothstep(0.048, 0.054, length(vec2(p.x, p.y - 0.70)));
      plate *= 0.0;
      float rv = length(vec2(ax - 0.215, p.y - 0.70));
      col = mix(col, vec3(0.42, 0.42, 0.40) * (ambient(nW) + SUN_E * 0.3) * (0.7 + 0.3 * step(0.5, fract(rv * 60.0))) + env * 0.08, 1.0 - smoothstep(0.034, 0.039, rv));
      col = mix(col, env * 0.55, smoothstep(0.034, 0.039, rv) * (1.0 - smoothstep(0.044, 0.049, rv)));
      col = mix(col, env * 0.50 * (0.5 + 0.5 * smoothstep(0.050, 0.030, length(vec2(p.x, p.y - 0.70)))), cap);
      vec3 pl = vec3(0.52, 0.50, 0.40) * (SUN_E * ndl + ambient(nW));
      pl *= 1.0 - 0.55 * step(0.55, hash21(floor(vec2(p.x * 26.0, p.y * 14.0)))) * step(abs(p.y - 0.70), 0.042) * step(ax, 0.13);
      col = mix(col, pl, plate);
    }
    col = mix(col, mix(vec3(0.012, 0.012, 0.013), env * 0.55, mix(step(0.62, fract(p.y * 34.0)), 0.38, sat(fwidth(p.y * 34.0) * 1.3))) + env * 0.04, fp * (1.0 - hl));
    col = mix(col, env * 0.5 + vec3(0.9, 0.85, 0.7) * 0.35, hl);
    if (gl > 0.01) {
      float Fg = 0.115 + 0.885 * pow(1.0 - ndv, 5.0);
      vec3 eg = envN * envN / (envN + vec3(0.75));
      vec3 g = interior(p, rd, rdW) * (1.0 - Fg) * vec3(0.86, 0.96, 0.90) + eg * Fg + SUN_E * sunSpec * vis * 0.6;
      col = mix(col, g, smoothstep(0.5, 0.95, gl));
      col = mix(col, envN * 0.60, trim * 0.8);
    }
    // >>> CRASH tôle froissée et rayée, vitres étoilées ou tombées
    if (uDmgOn > 0.5) {
      vec3 qa = p - uDmgA.xyz, qb = p - uDmgB.xyz, qc = p - uDmgC.xyz, qd = p - uDmgD.xyz;
      vec4 dq = vec4(dot(qa, qa), dot(qb, qb), dot(qc, qc), dot(qd, qd)) * uDmgR * 0.75;
      float dz = dot(vec4(uDmgA.w, uDmgB.w, uDmgC.w, uDmgD.w), exp(-dq * dq));
      dz += 0.22 * (smoothstep(1.12, 1.5, p.z) * uCrush.x + smoothstep(-1.70, -1.95, p.z) * uCrush.y * 1.6);
      // là où la tôle a travaillé, le vernis a sauté : peinture ternie, quelques griffures jusqu'au métal. Pas de motif plaqué :
      // c'est la forme pliée qui se lit, par ses reflets cassés.
      float use = smoothstep(0.03, 0.20, dz) * (1.0 - smoothstep(0.5, 0.95, gl));
      vec3 lum = SUN_E * ndl * vis + ambient(nW);
      float grain = vnoise(vec2(p.x * 83.0 + p.y * 61.0, p.z * 79.0));
      float griffe = smoothstep(0.86, 0.97, vnoise(vec2((p.x + p.y * 0.7) * 140.0, p.z * 5.0 + p.y * 3.0)));
      col = mix(col, uPaint * lum * 0.9 + col * 0.25, use * 0.42);
      col = mix(col, vec3(0.40, 0.41, 0.43) * lum, use * griffe * 0.75);
      col *= 1.0 - 0.16 * use * grain;
      // intérieur mis à nu par une pièce partie : tôle brute sombre, éclairée comme le reste (pas un trou noir)
      if (mTrou > 0.5) col = vec3(0.050, 0.052, 0.056) * (0.55 + 0.75 * vnoise(vec2(p.x * 11.0 + p.y * 8.0, p.z * 11.0))) * (SUN_E * ndl * vis * 0.9 + ambient(nW) * 1.6);
      // dessous de caisse d'une voiture retournée : longerons et traverses, pas une face noire
      if (n.y < -0.6) col = vec3(0.034, 0.036, 0.040) * (0.65 + 0.35 * step(0.55, fract(p.z * 1.9)) + 0.5 * step(abs(abs(p.x) - 0.52), 0.07)) * (ambient(nW) * 2.2 + SUN_E * ndl * vis) / 0.12;
      if (uCrashC.y > 1.5 && side > 0.5 && side >= max(rwin, wsh)) col = interior(p, rd, rdW) * 0.5;
      else if (uCrashC.y > 0.5 && gl > 0.5) {
        vec2 gp = vec2(p.x + p.y * 0.6, p.z + p.y * 0.8) * 21.0;
        vec2 gi = floor(gp), gf = fract(gp);
        float d1 = 9.0, d2 = 9.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 oo = vec2(float(i), float(j));
          vec2 rr = oo + hash32(gi + oo).xy - gf;
          float dd = dot(rr, rr);
          if (dd < d1) { d2 = d1; d1 = dd; } else if (dd < d2) d2 = dd;
        }
        float crack = 1.0 - smoothstep(0.0, 0.085, sqrt(d2) - sqrt(d1));
        float givre = 0.16 + 0.22 * vnoise(gp * 0.21);
        col = mix(col, vec3(0.80, 0.86, 0.84) * (ambient(nW) + SUN_E * (0.25 + ndl * vis)) * 0.60, clamp(crack * 0.90 + givre, 0.0, 1.0));
      }
    }
    // <<< CRASH
  } else if (m < 2.5) {
    // roue
    float zf = p.z - 1.40, zr = p.z + 1.42;
    // >>> CRASH même recul pour le dessin de la jante
    if (uDmgOn > 0.5) { zf += gShF; zr -= gShR; }
    // <<< CRASH
    float zw = abs(zf) < abs(zr) ? zf : zr;
    vec2 q = vec2(p.y - 0.335, zw);
    float aoWheel = mix(0.30, 1.0, smoothstep(0.50, 0.20, p.y));
    float r = length(q);
    float ang = atan(q.x, q.y) + uCarRoad.w * sign(p.x);
    float a5 = abs(fract(ang * 0.79577) - 0.5) * 2.0;
    float spoke = 1.0 - smoothstep(0.26, 0.40, a5 * (0.55 + r * 2.6));
    spoke = mix(spoke, 0.42, sat(uCarState.z / 7.0));
    vec3 env = envCar(R);
    vec3 tire = vec3(0.016, 0.016, 0.017) * (SUN_E * ndl * vis + ambient(nW) * aoY) + env * 0.025 * F;
    tire *= 1.0 + 0.5 * (1.0 - smoothstep(0.004, 0.009, abs(r - 0.262)));
    vec3 chrome = vec3(0.40, 0.40, 0.42) * (SUN_E * ndl * vis + ambient(nW)) * 0.75 + env * 0.45 + SUN_E * sunSpec * 0.5;
    float still = 1.0 - sat(uCarState.z / 6.0);
    vec3 disc = vec3(0.16, 0.155, 0.15) * (SUN_E * ndl * vis + ambient(nW)) * (0.75 + 0.25 * step(0.5, fract(r * 70.0))) * step(0.062, r) * step(r, 0.175) + vec3(0.010);
    vec3 rim = mix(disc, chrome, spoke);
    float nut = (1.0 - smoothstep(0.009, 0.013, length(vec2(r - 0.088, a5 * 0.628 * r)))) * still;
    rim = mix(rim, vec3(0.02), nut);
    rim = mix(rim, chrome, smoothstep(0.180, 0.188, r));
    rim = mix(chrome * 0.9, rim, smoothstep(0.050, 0.058, r));
    float tread = (1.0 - smoothstep(0.004, 0.010, abs(abs(ax - 0.830) - 0.045))) * smoothstep(0.315, 0.330, r);
    tire *= 1.0 - 0.6 * tread;
    col = mix(rim, tire, smoothstep(0.208, 0.216, r));
    col *= mix(0.35, 1.0, smoothstep(0.84, 0.95, ax)) * mix(0.62, 1.0, aoWheel);
  } else if (m < 3.5) {
    vec3 env = envCar(R);
    col = env * 0.86 * aoY * mix(0.30, 1.0, smoothstep(0.430, 0.475, p.y)) + SUN_E * sunSpec * vis;
    float nl = min(abs(ax - 0.600), abs(ax - 0.385));
    col += vec3(0.30, 0.018, 0.012) * (1.0 - smoothstep(0.04, 0.22, nl)) * smoothstep(0.455, 0.50, p.y) * step(p.z, -2.0) * 0.22;
  } else if (m > 5.5) {
    vec3 env = envCar(R);
    vec2 pu = vec2(p.x, p.y - 0.345);
    float glyph = step(0.5, hash21(floor(vec2(pu.x * 22.0 + 40.0, pu.y * 12.0)))) * step(abs(pu.y), 0.030) * step(abs(pu.x), 0.130) * (1.0 - sat(fwidth(pu.x * 22.0) * 1.5));
    float edge = max(smoothstep(0.150, 0.158, abs(pu.x)), smoothstep(0.040, 0.046, abs(pu.y)));
    col = mix(vec3(0.50, 0.48, 0.38), vec3(0.05, 0.06, 0.09), glyph * 0.85) * (SUN_E * ndl * vis + ambient(nW) * aoY);
    col = mix(col, env * 0.6, edge) + env * 0.04;
  } else if (m > 4.5) {
    vec2 lc = vec2(min(abs(ax - 0.385), abs(ax - 0.600)), p.y - 0.70);
    float lr = length(lc);
    vec3 env = envCar(R);
    float rings = mix(step(0.5, fract(lr * 46.0)), 0.5, sat(fwidth(lr * 46.0) * 1.3));
    col = vec3(0.19, 0.010, 0.010) * (0.55 + 0.45 * rings) * (ambient(nW) + SUN_E * (0.25 + ndl * vis));
    col += vec3(1.0, 0.045, 0.02) * (0.015 + 5.5 * uCarState.x) * (0.55 + 0.45 * smoothstep(0.08, 0.01, lr));
    env = env / (1.0 + 0.3 * max(env.r, max(env.g, env.b)));
    col += env * (0.02 + 0.30 * pow(1.0 - ndv, 4.0)) + SUN_E * sunSpec * vis * 0.6;
    // >>> CRASH feux de détresse d'une épave ; feu arrière cassé : lentille éteinte et brisée
    if (uDmgOn > 0.5) {
      if (uCrashD.x > 0.0 && abs(ax - 0.600) < abs(ax - 0.385)) col += vec3(1.0, 0.36, 0.02) * 7.0 * uCrashD.x * (0.55 + 0.45 * smoothstep(0.08, 0.01, lr));
      if (mod(floor(uCrashC.z / (p.x < 0.0 ? 1.0 : 2.0)), 2.0) > 0.5) col = vec3(0.020, 0.012, 0.012) * (ambient(nW) + SUN_E * ndl) * (0.5 + 0.8 * hash21(floor(p.xy * 60.0)));
    }
    // <<< CRASH
  } else {
    float core = length(vec2(ax - 0.50, p.y - 0.275));
    col = mix(vec3(0.004), envCar(R) * 0.62, smoothstep(0.022, 0.028, core)) * (0.45 + 0.55 * aoY);
  }
  if (n.y < -0.6) col *= 0.12;

  vec4 cp = uViewProj * vec4(wp, 1.0);
  gl_FragDepth = clamp(cp.z / cp.w * 0.5 + 0.5, 0.0, 1.0);
  o = enc(applyHaze(col, rdW, length(wp - uCam)), 1.0 - hero);
}
`;
