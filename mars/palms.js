(function () {
'use strict';

// ============================================================
//  Пальмы Утопии — прозрачный 2D-слой поверх шейдерного холста.
//  window.Palms.draw(ctx, W, H, cam):
//    cam: x, y, z, yaw, HORIZON, FOCAL, ground(x, z)
//  Вперёд — (sin yaw, cos yaw), вправо — (cos yaw, -sin yaw).
//  Точка в f метрах впереди, s вправо, dy выше камеры:
//    X = W/2 + s/f * FOCAL * H,  Y = HORIZON*H - dy/f * FOCAL * H
//  Мир разбит на клетки 14×14 м; в клетке не больше одной пальмы,
//  место и вид зависят только от номера клетки. Пальма растёт,
//  если ground от 0.5 до 5 м и клетка попала в ~60% таких мест.
//  Три вида рисуются один раз на спрятанных холстах, дальше
//  только drawImage. Дальние пальмы бледнее, заслонённые холмом
//  по лучу от камеры — не рисуются.
// ============================================================

const CELL = 14;          // размер клетки, м
const NEAR = 4;           // ближайшая граница показа, м
const FAR = 150;          // дальняя граница показа, м
const FOG_START = 40;     // с этого расстояния пальма бледнеет
const FOG_END = 150;
const FOG_MAX = 0.75;     // максимальная бледность вдали
const LEAVES = 8;         // длинных свисающих перистых листьев
const RAY_STEPS = 24;     // точек на луче до пальмы (проверка холмов)
const PX_PER_M = 34.4;    // метров в пиксель холста спрайта (10 м = CH - 40)

// ---------- хэш клетки (только номер клетки) ----------
function cellHash(n) {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// ---------- три спрятанных холста с пальмами ----------
// Пальма рисуется в холсте шириной CW и высотой CH, ствол у нижнего
// центра; при выводе масштабируется так, чтобы метры соответствовали метрам.
const CW = 384, CH = 384;

function makeSprite(variant) {
  const cv = document.createElement('canvas');
  cv.width = CW;
  cv.height = CH;
  const g = cv.getContext('2d');

  // параметры вида: наклон ствола, высота, изгиб, цвет
  const V = [
    { lean:  0.30, h: 8.5, bend: 1.6, trunk: '#8a6a44', trunkHi: '#a8875c', leaf: '#2f6b26', leafHi: '#4c8f33' },
    { lean: -0.22, h: 9.5, bend: 2.1, trunk: '#7d5f3e', trunkHi: '#9c7f56', leaf: '#356f2a', leafHi: '#57983a' },
    { lean:  0.12, h: 7.5, bend: 1.2, trunk: '#93714a', trunkHi: '#b08e60', leaf: '#2a6322', leafHi: '#468630' }
  ][variant];

  const trunkW = 14;                       // ширина ствола у основания, px
  const baseX = CW / 2, baseY = CH - 8;    // основание ствола
  const topX = baseX + V.lean * 60;        // снос вершины
  const topY = baseY - V.h * PX_PER_M;     // вершина: h метров вверх

  // изогнутый ствол: кривая Безье, рисуем полосой из сегментов
  const cx1 = baseX + V.lean * 10, cy1 = baseY - (baseY - topY) * 0.45;
  const cx2 = topX - V.bend * 18,  cy2 = baseY - (baseY - topY) * 0.8;

  function spine(t) {
    // кубическая кривая Безье 0..1
    const u = 1 - t;
    const x = u*u*u*baseX + 3*u*u*t*cx1 + 3*u*t*t*cx2 + t*t*t*topX;
    const y = u*u*u*baseY + 3*u*u*t*cy1 + 3*u*t*t*cy2 + t*t*t*topY;
    return [x, y];
  }

  // ствол: много сегментов, сужающихся кверху
  g.lineCap = 'round';
  const SEG = 24;
  for (let i = 0; i < SEG; i++) {
    const t0 = i / SEG, t1 = (i + 1) / SEG;
    const [x0, y0] = spine(t0), [x1, y1] = spine(t1);
    g.strokeStyle = i % 2 ? V.trunk : V.trunkHi;   // кольца ствола
    g.lineWidth = trunkW * (1 - t0 * 0.65);
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  }

  // крона: LEAVES длинных свисающих перистых листьев из вершины
  const [tx, ty] = spine(1);
  for (let k = 0; k < LEAVES; k++) {
    // угол: от -100° до +100° вокруг вертикали, все свисают вниз
    const a = (-1 + 2 * k / (LEAVES - 1)) * 1.75;
    const len = 95 + cellHash(variant * 31 + k) * 45;   // длина листа, px
    // лист: дуга, сначала вверх-вбок, потом свисает
    const ex = tx + Math.sin(a) * len;
    const ey = ty + Math.abs(Math.sin(a)) * len * 0.25 + len * 0.75; // конец ниже
    const mx = tx + Math.sin(a) * len * 0.55;
    const my = ty - len * 0.18 + Math.abs(Math.sin(a)) * len * 0.1;  // изгиб вверх
    // стебель листа
    g.strokeStyle = V.leaf;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(tx, ty);
    g.quadraticCurveTo(mx, my, ex, ey);
    g.stroke();
    // перья: короткие штрихи поперёк стебля
    g.lineWidth = 3;
    const NP = 34;
    for (let i = 2; i <= NP; i++) {
      const t = i / (NP + 1);
      const u = 1 - t;
      // точка на кривой Безье
      const px = u*u*tx + 2*u*t*mx + t*t*ex;
      const py = u*u*ty + 2*u*t*my + t*t*ey;
      // касательная
      const dx = 2*u*(mx - tx) + 2*t*(ex - mx);
      const dy = 2*u*(my - ty) + 2*t*(ey - my);
      const dl = Math.hypot(dx, dy) || 1;
      const nx = -dy / dl, ny = dx / dl;
      const pl = 22 * (1 - t * 0.6) + 5;   // перо длиннее у основания
      g.strokeStyle = (i % 2) ? V.leaf : V.leafHi;
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px + nx * pl, py + ny * pl + 3);
      g.moveTo(px, py);
      g.lineTo(px - nx * pl, py - ny * pl + 3);
      g.stroke();
    }
  }
  return cv;
}

const sprites = [makeSprite(0), makeSprite(1), makeSprite(2)];

// ---------- пальма в клетке ----------
// null, если не растёт; иначе {x, z, gy, variant, h}
function palmInCell(cx, cz, ground) {
  const n = cx * 73856093 ^ cz * 19349663;   // номер клетки
  const r1 = cellHash(n);
  const r2 = cellHash(n + 1013904223);
  // место в клетке
  const x = (cx + 0.15 + 0.7 * r1) * CELL;
  const z = (cz + 0.15 + 0.7 * r2) * CELL;
  const gy = ground(x, z);
  if (gy < 0.5 || gy > 5.0) return null;      // только от 0.5 до 5 м
  if (r1 > 0.6) return null;                  // ~60% подходящих клеток
  const variant = Math.floor(r2 * 3) % 3;
  const h = 7 + cellHash(n + 777) * 3;        // 7–10 м
  return { x, z, gy, variant, h };
}

// ---------- заслонён ли холмом ----------
function blockedByHill(cam, palm) {
  const dx = palm.x - cam.x, dz = palm.z - cam.z;
  const dist = Math.hypot(dx, dz);
  const baseY = cam.y;
  const topY = palm.gy + palm.h;
  for (let i = 1; i <= RAY_STEPS; i++) {
    const t = i / (RAY_STEPS + 1);
    const wx = cam.x + dx * t;
    const wz = cam.z + dz * t;
    const gh = cam.ground(wx, wz);
    // линия луча от камеры до вершины пальмы
    const rayY = baseY + (topY - baseY) * t;
    if (gh > rayY) return true;
  }
  return false;
}

// ---------- отладка: какие пальмы попали в кадр ----------
window.__palms = { last: [], sprites: sprites, cellHash: cellHash, palmInCell: palmInCell };

function draw(ctx, W, H, cam) {
  const HORIZON = cam.HORIZON, FOCAL = cam.FOCAL;
  const fx = Math.sin(cam.yaw), fz = Math.cos(cam.yaw);   // вперёд
  const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw); // вправо

  // клетки, которые могут пересекаться с сектором 4–150 м
  const reach = FAR + CELL;
  const ccx = Math.floor((cam.x - reach) / CELL), ccx2 = Math.floor((cam.x + reach) / CELL);
  const ccz = Math.floor((cam.z - reach) / CELL), ccz2 = Math.floor((cam.z + reach) / CELL);

  const found = [];
  for (let cx = ccx; cx <= ccx2; cx++) {
    for (let cz = ccz; cz <= ccz2; cz++) {
      const p = palmInCell(cx, cz, cam.ground);
      if (!p) continue;
      const dx = p.x - cam.x, dz = p.z - cam.z;
      const f = dx * fx + dz * fz;          // вперёд
      if (f < NEAR || f > FAR) continue;
      const s = dx * rx + dz * rz;          // вправо
      // грубая проверка по экрану с запасом
      const halfW = (p.h * 0.9) / f * FOCAL * H;
      const Xc = W / 2 + s / f * FOCAL * H;
      if (Xc + halfW < 0 || Xc - halfW > W) continue;
      found.push({ p, f, s });
    }
  }

  // от дальних к ближним
  found.sort((a, b) => b.f - a.f);

  const dbg = [];
  for (const { p, f, s } of found) {
    if (blockedByHill(cam, p)) { dbg.push({ x: p.x, z: p.z, why: 'hill' }); continue; }

    const img = sprites[p.variant];
    // пиксели пальмы в её холсте: ствол h метров
    const dh = p.h / f * FOCAL * H;
    const drawW = dh * CW / CH;

    // низ пальмы: ground в точке пальмы, на dy ниже камеры
    const dyBase = p.gy - cam.y;
    const X = W / 2 + s / f * FOCAL * H;
    const Y = HORIZON * H - dyBase / f * FOCAL * H;

    // бледность от дальности
    let fog = 0;
    if (f > FOG_START) {
      fog = FOG_MAX * Math.min(1, (f - FOG_START) / (FOG_END - FOG_START));
    }

    ctx.save();
    ctx.globalAlpha = 1 - fog;
    ctx.drawImage(img, X - drawW / 2, Y - dh, drawW, dh);
    if (fog > 0.01) {
      // дымка: тот же спрайт поверх с цветом неба/горизонта
      ctx.globalAlpha = fog;
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = '#b8c8d0';
      ctx.fillRect(X - drawW / 2, Y - dh, drawW, dh);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
    dbg.push({ x: p.x, z: p.z, f: +f.toFixed(1), s: +s.toFixed(1), v: p.variant, fog: +fog.toFixed(2) });
  }
  window.__palms.last = dbg;
}

window.Palms = { draw };
})();