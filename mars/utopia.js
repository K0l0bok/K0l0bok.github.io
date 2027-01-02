(function () {
'use strict';

// ============================================================
//  Летняя Утопия — один шейдерный холст.
//  window.Utopia = { init(canvas), ground(x, z), draw(cam, time) }
//
//  ground(x, z) — высота земли в метрах; над морем это уровень воды 0.
//  В шейдере та же формула (heightJS / heightGL), чтобы камера и картинка
//  совпадали: JS считает камеру, шейдер — цвет пикселя.
//
//  Камера: cam = { x, y, z, yaw }. Вперёд по курсу (sin yaw, cos yaw),
//  вправо (cos yaw, -sin yaw). Точка в f метрах впереди, s вправо и на dy
//  выше камеры видна на экране:
//    X = W/2 + s/f * FOCAL * H,  Y = HORIZON*H - dy/f * FOCAL * H (Y сверху).
//  HORIZON = 0.40, FOCAL = 1.1.
// ============================================================

// ---------- общий шум (одинаков в JS и GLSL) ----------
function hash21(x, z) {
  const f = v => v - Math.floor(v);
  const a = f(x * 0.1031), b = f(z * 0.1031);
  const d = a * (b + 33.33) + b * (a + 33.33) + a * (a + 33.33);
  return f((a + b + 2 * d) * (a + d));
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash21(ix, iz), b = hash21(ix + 1, iz);
  const c = hash21(ix, iz + 1), d = hash21(ix + 1, iz + 1);
  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uz;
}
function fbm(x, z) {
  let s = 0, amp = 0.5, fx = x, fz = z;
  for (let i = 0; i < 5; i++) {
    s += amp * vnoise(fx, fz);
    fx = fx * 2.02 + 11.3;
    fz = fz * 2.02 - 7.1;
    amp *= 0.5;
  }
  return s;
}

// ---------- рельеф Утопии ----------
// Остров с пологим шельфом, песчаным берегом, зелёным холмом и
// стеной высоких гор на горизонте (дальняя кромка острова).
function ground(x, z) {
  const h = (fbm(x * 0.012 + 40, z * 0.012 + 7) - 0.47) * 34;
  return Math.max(0, h < 3 ? h : 3 + (h - 3) * 1.6);
}

// ---------- GLSL: та же формула ----------
const GLSL_COMMON = `
float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, amp = 0.5;
  for (int i = 0; i < 5; i++) {
    s += amp * vnoise(p);
    p = p * 2.02 + vec2(11.3, -7.1);
    amp *= 0.5;
  }
  return s;
}
float ground(vec2 p) {
  float h = (fbm(p * 0.012 + vec2(40.0, 7.0)) - 0.47) * 34.0;
  return h < 3.0 ? h : 3.0 + (h - 3.0) * 1.6;
}
`;

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform vec3 uCam;      // x, y, z
uniform float uYaw;
uniform float uTime;
const float HORIZON = 0.40;
const float FOCAL = 1.1;
` + GLSL_COMMON + `
// трассировка луча по высоте: ro (xz), rd (xyz), camY
float traceGround(vec2 ro, vec3 rd, float camY, float tMax) {
  float t = 1.0;
  float prevT = 1.0;
  for (int i = 0; i < 90; i++) {
    vec2 p = ro + rd.xz * t;
    float h = ground(p);
    float gap = camY + rd.y * t - h;
    if (gap < 0.0) {
      float lo = prevT, hi = t;
      for (int k = 0; k < 8; k++) {
        float mid = 0.5 * (lo + hi);
        float g = camY + rd.y * mid - ground(ro + rd.xz * mid);
        if (g < 0.0) hi = mid; else lo = mid;
      }
      return hi;
    }
    prevT = t;
    float step = clamp(gap * 0.8, 0.1 + t * 0.02, 12.0);
    t += step;
    if (t > tMax) return -1.0;
  }
  return -1.0;
}
// пересечение с плоскостью моря y=0
float traceSea(vec2 ro, vec3 rd, float camY, float tMax) {
  if (rd.y >= 0.0) return -1.0;
  float t = -camY / rd.y;
  return (t > 0.0 && t < tMax) ? t : -1.0;
}
// цвет неба по направлению луча
const vec3 SUN     = vec3(0.5, 0.55, 0.66);
const vec3 SKY_TOP = vec3(0.20, 0.52, 0.86);
const vec3 SKY_HZ  = vec3(0.72, 0.86, 0.95);
vec3 skyCol(vec3 rd, vec2 frag) {
  float g = clamp((HORIZON * uRes.y - (uRes.y - frag.y)) / uRes.y, 0.0, 1.0);
  vec3 c = mix(SKY_HZ, SKY_TOP, pow(g, 0.7));
  float sd = dot(rd, SUN);
  c += vec3(1.0, 0.95, 0.8) * pow(max(sd, 0.0), 900.0) * 1.2;
  c += vec3(1.0, 0.9, 0.7) * pow(max(sd, 0.0), 40.0) * 0.18;
  if (rd.y > 0.01) {
    vec2 cp = rd.xz / rd.y * 0.02 + vec2(uTime * 0.004, 0.0);
    float cl = fbm(cp * 3.0);
    float cm = smoothstep(0.55, 0.75, cl) * smoothstep(0.01, 0.15, rd.y);
    c = mix(c, vec3(1.0), cm * 0.8);
  }
  return c;
}
void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 sc = vec2(frag.x, uRes.y - frag.y);   // Y сверху
  vec2 dir = vec2((sc.x - 0.5 * uRes.x) / uRes.y,
                  (HORIZON * uRes.y - sc.y) / uRes.y);
  vec3 rd = normalize(vec3(dir.x, dir.y, FOCAL));
  float cy = cos(uYaw), sy = sin(uYaw);
  rd.xz = vec2(rd.x * cy + rd.z * sy, rd.z * cy - rd.x * sy);

  vec2 ro = uCam.xz;
  float camY = uCam.y;

  vec3 SUN = normalize(vec3(0.5, 0.55, 0.66));
  vec3 SEA     = vec3(0.05, 0.32, 0.52);
  vec3 SEA_HI  = vec3(0.18, 0.55, 0.66);

  float tGround = traceGround(ro, rd, camY, 400.0);
  float tSea = traceSea(ro, rd, camY, 400.0);

  vec3 col;
  float hitY;   // высота точки попадания (для неба/гор)

  if (tGround > 0.0 && (tSea < 0.0 || tGround < tSea)) {
    // ----- суша -----
    vec2 p = ro + rd.xz * tGround;
    float h = ground(p);
    hitY = h;
    float hx = ground(p + vec2(2.0, 0.0));
    float hz = ground(p + vec2(0.0, 2.0));
    vec3 n = normalize(vec3(h - hx, 2.0, h - hz));
    float diff = max(dot(n, SUN), 0.0);
    // песок у воды, трава выше
    float sand = 1.0 - smoothstep(0.6, 2.0, h);
    vec3 grass = mix(vec3(0.16, 0.42, 0.14), vec3(0.30, 0.55, 0.20), fbm(p * 0.05));
    vec3 sandC = vec3(0.86, 0.78, 0.55);
    vec3 base = mix(grass, sandC, sand);
    // скалы и снег на горах
    float rock = smoothstep(90.0, 160.0, h);
    base = mix(base, vec3(0.42, 0.38, 0.34), rock);
    float snow = smoothstep(170.0, 210.0, h);
    base = mix(base, vec3(0.95, 0.97, 1.0), snow);
    col = base * (0.35 + 0.75 * diff);
    // дымка по расстоянию
    float fog = 1.0 - exp(-tGround / 220.0);
    col = mix(col, SKY_HZ, fog);
  } else if (tSea > 0.0) {
    // ----- море -----
    vec2 p = ro + rd.xz * tSea;
    hitY = 0.0;
    // блик-волны
    float w1 = fbm(p * 0.06 + vec2(uTime * 0.15, uTime * 0.1));
    float w2 = fbm(p * 0.18 - vec2(uTime * 0.2, 0.0));
    vec3 n = normalize(vec3((w1 - 0.5) * 0.4, 1.0, (w2 - 0.5) * 0.4));
    float diff = max(dot(n, SUN), 0.0);
    float spec = pow(max(dot(reflect(rd, n), SUN), 0.0), 60.0);
    float depthMix = smoothstep(0.0, 0.35, diff);
    col = mix(SEA, SEA_HI, w1 * 0.5) * (0.6 + 0.5 * diff);
    col += vec3(1.0, 0.98, 0.9) * spec * 0.8;
    // пена у берега: близко к суше
    float gh = ground(p);
    float shore = smoothstep(-3.0, 0.0, gh) * (1.0 - smoothstep(0.0, 6.0, -gh));
    col = mix(col, vec3(0.9, 0.95, 0.95), shore * 0.5);
    float fog = 1.0 - exp(-tSea / 220.0);
    col = mix(col, SKY_HZ, fog);
  } else {
    col = skyCol(rd, frag);
    hitY = 1e9;
  }

  // ----- далёкие горы-гребень на горизонте (рисуем поверх неба) -----
  if (tGround < 0.0 && tSea < 0.0) {
    float ang = atan(dir.x, FOCAL) + uYaw;
    vec2 q = vec2(cos(ang), sin(ang)) * 12.0;
    float ridge = fbm(q);
    float horizonY = HORIZON * uRes.y;
    float top = horizonY - (0.02 + 0.09 * (ridge - 0.3)) * uRes.y;
    float m = smoothstep(top - 1.5, top + 1.5, sc.y);
    vec3 rock = mix(SKY_HZ, vec3(0.36, 0.42, 0.5), 0.7);
    rock = mix(rock, vec3(0.95), smoothstep(top, top + 0.02 * uRes.y, sc.y) * 0.4);
    col = mix(col, rock, m * (tGround < 0.0 ? 1.0 : 0.0));
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

// ---------- init / draw ----------
function init(canvas) {
  const gl = canvas.getContext('webgl', { antialias: true }) ||
             canvas.getContext('experimental-webgl');
  if (!gl) throw new Error('нет WebGL');

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(s));
    }
    return s;
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog));
  }
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(prog, 'uRes');
  const uCam = gl.getUniformLocation(prog, 'uCam');
  const uYaw = gl.getUniformLocation(prog, 'uYaw');
  const uTime = gl.getUniformLocation(prog, 'uTime');

  return { gl, prog, uRes, uCam, uYaw, uTime };
}

function draw(ctx, cam, time) {
  const { gl, uRes, uCam, uYaw, uTime } = ctx;
  const cv = gl.canvas;
  gl.viewport(0, 0, cv.width, cv.height);
  gl.uniform2f(uRes, cv.width, cv.height);
  gl.uniform3f(uCam, cam.x, cam.y, cam.z);
  gl.uniform1f(uYaw, cam.yaw);
  gl.uniform1f(uTime, time);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

window.Utopia = { init, ground, draw };
})();