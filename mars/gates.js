// gates.js — светящиеся ворота для марс/relief.html
// window.Gates.reset(), .update(cam), .draw(ctx, W, H, cam), .passed

(function () {
  'use strict';

  var W_HALF = 4;   // половина ширины (8 м)
  var H_HALF = 3;   // половина высоты (6 м)
  var MID_H  = 5;   // середина рамки над землёй (5 м)
  var MIN_D  = 45;
  var MAX_D  = 70;
  var MAX_ANG = 30 * Math.PI / 180;  // 30° в сторону от курса
  var MAX_DIST = 90;                  // дальше — ставим новые

  var gate = null;   // { x, z, nx, nz, prevD }
  var passed = 0;

  function spawn(cam) {
    var sinY = Math.sin(cam.yaw);
    var cosY = Math.cos(cam.yaw);
    // forward = (sinY, cosY), right = (cosY, -sinY)
    // случайное расстояние 45–70 м
    var dist = MIN_D + Math.random() * (MAX_D - MIN_D);
    // случайный угол в пределах ±30° от курса
    var ang = (Math.random() * 2 - 1) * MAX_ANG;
    // направление: forward повёрнутое на ang
    var fx = sinY * Math.cos(ang) + cosY * Math.sin(ang);
    var fz = cosY * Math.cos(ang) - sinY * Math.sin(ang);
    // нормализуем (на случай ошибок float)
    var len = Math.sqrt(fx * fx + fz * fz);
    fx /= len;
    fz /= len;

    var gx = cam.x + fx * dist;
    var gz = cam.z + fz * dist;

    // нормаль ворот — смотрит на игрока (от ворот к игроку)
    var nx = -fx;
    var nz = -fz;

    // расстояние до плоскости ворот вдоль нормали
    var prevD = (cam.x - gx) * nx + (cam.z - gz) * nz;

    // высота рамки: взвешенное среднее высот вдоль ворот, чтобы
    // рамка висела там, где её пролетит камера (иначе в яме не пройти)
    var wSum = 0, hSum = 0;
    for (var k = -8; k <= 8; k++) {
      var w = 1 + Math.cos(Math.PI * k / 9);
      wSum += w;
      hSum += w * cam.ground(gx + nx * k, gz + nz * k);
    }
    var y = hSum / wSum + MID_H;

    gate = { x: gx, z: gz, nx: nx, nz: nz, prevD: prevD, y: y };
  }

  function update(cam) {
    if (!gate) {
      spawn(cam);
      return;
    }

    var sinY = Math.sin(cam.yaw);
    var cosY = Math.cos(cam.yaw);

    // вектор от ворот к камере
    var dx = cam.x - gate.x;
    var dz = cam.z - gate.z;

    // расстояние вдоль нормали (перпендикулярно плоскости ворот)
    var d = dx * gate.nx + dz * gate.nz;

    // пересечение плоскости: prevD > 0 и d <= 0 (камера пересекла плоскость)
    var crossed = (gate.prevD > 0 && d <= 0);

    // проверка «сзади или далеко»
    // dx, dz — от ворот к камере, поэтому когда ворота впереди, fwd отрицателен
    var fwd = dx * sinY + dz * cosY;  // проекция на курс
    var dist = Math.sqrt(dx * dx + dz * dz);
    var behind = (fwd > 0 && dist > 10);
    var far = (dist > MAX_DIST);

    if (crossed) {
      // боковое смещение: right — по нормали ворот, (nz, -nx)
      var side = dx * gate.nz - dz * gate.nx;  // right = (nz, -nx)
      // вертикальное смещение: dy = camY - gate.y
      var camY = cam.y;
      var dy = camY - gate.y;

      if (Math.abs(side) <= W_HALF && Math.abs(dy) <= H_HALF) {
        passed++;
      }
      // в обоих случаях — новые ворота
      spawn(cam);
    } else if (behind || far) {
      spawn(cam);
    } else {
      // обнови prevD для следующего кадра
      gate.prevD = d;
    }
  }

  function draw(ctx, W, H, cam) {
    if (!gate) return;

    var sinY = Math.sin(cam.yaw);
    var cosY = Math.cos(cam.yaw);

    // вектор от камеры к воротам
    var dx = gate.x - cam.x;
    var dz = gate.z - cam.z;

    // координаты в системе «вперёд / вправо»
    var f = dx * sinY + dz * cosY;   // вперёд
    var s = dx * gate.nz - dz * gate.nx;  // вправо по нормали ворот

    if (f <= 0.1) return;  // позади или слишком близко

    var camY = cam.y;

    // четыре угла рамки (в мире)
    // right — по нормали ворот, (nz, -nx), чтобы рамка стояла на месте
    var rx = gate.nz, rz = -gate.nx;

    // нижний левый, нижний правый, верхний правый, верхний левый
    var corners = [
      { s: -W_HALF, dy: -H_HALF },
      { s:  W_HALF, dy: -H_HALF },
      { s:  W_HALF, dy:  H_HALF },
      { s: -W_HALF, dy:  H_HALF }
    ];

    // проецируем каждый угол
    var pts = [];
    for (var i = 0; i < 4; i++) {
      var c = corners[i];
      // мировые координаты угла
      var wx = gate.x + rx * c.s;
      var wz = gate.z + rz * c.s;
      var wy = gate.y + c.dy;

      // координаты в системе камеры
      var ddx = wx - cam.x;
      var ddz = wz - cam.z;
      var ff = ddx * sinY + ddz * cosY;
      var ss = ddx * cosY - ddz * sinY;  // вправо от курса камеры

      if (ff <= 0.1) return;  // угол позади — не рисуем

      var dy = wy - camY;
      var FOCAL = cam.FOCAL;
      var HORIZON = cam.HORIZON;

      var px = W / 2 + ss / ff * FOCAL * H;
      var py = HORIZON * H - dy / ff * FOCAL * H;
      pts.push({ x: px, y: py });
    }

    // рисуем рамку
    ctx.save();
    ctx.strokeStyle = '#00ffcc';
    ctx.lineWidth = 3;
    ctx.shadowColor = '#00ffcc';
    ctx.shadowBlur = 15;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  window.Gates = {
    get passed() { return passed; },
    reset: function () {
      passed = 0;
      gate = null;
    },
    update: update,
    draw: draw,
    // отладочный доступ
    get gate() { return gate; }
  };
})();