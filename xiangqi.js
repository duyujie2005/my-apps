/* 中国象棋引擎 v3（纯逻辑，不碰页面）
   棋盘 9×10，坐标 x 0..8（左→右），y 0..9（上→下）；黑方在上（y0-2 家），红方在下（y7-9 家）
   内部用整数表示棋子：红 1..7 = K A B N R C P；黑 -1..-7；0 空
   对外的 parseFEN / legalMoves / make 仍按字符数组工作，兼容旧页面与旧测试 */
(function (g) {
  "use strict";

  var START_FEN = "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR";

  // ---------------- 基础 ----------------
  function idx(x, y) { return y * 9 + x; }
  function inBoard(x, y) { return x >= 0 && x < 9 && y >= 0 && y < 10; }
  function other(s) { return s === "r" ? "b" : "r"; }

  var CHMAP = { K: 1, A: 2, B: 3, N: 4, R: 5, C: 6, P: 7, k: -1, a: -2, b: -3, n: -4, r: -5, c: -6, p: -7 };
  var CHARR = "KABNRCP", CHARRB = "kabnrcp";

  function codeOf(ch) { return CHMAP[ch] || 0; }
  function charOf(p) {
    if (!p) { return ""; }
    return p > 0 ? CHARR.charAt(p - 1) : CHARRB.charAt(-p - 1);
  }
  function pindex(p) { return p > 0 ? p - 1 : 6 - p; }

  function isRed(p) {
    if (typeof p === "number") { return p > 0; }
    return !!p && p >= "A" && p <= "Z";
  }
  function sideOf(p) { return isRed(p) ? "r" : "b"; }

  function parseFEN(fen) {
    var b = new Array(90).fill("");
    var rows = (fen || START_FEN).split(" ")[0].split("/");
    for (var y = 0; y < rows.length && y < 10; y++) {
      var x = 0, row = rows[y];
      for (var i = 0; i < row.length; i++) {
        var ch = row.charAt(i);
        if (ch >= "1" && ch <= "9") { x += parseInt(ch, 10); }
        else { if (x < 9) { b[idx(x, y)] = ch; } x++; }
      }
    }
    return b;
  }

  function toInt(bChar) {
    var a = new Int8Array(90);
    for (var i = 0; i < 90; i++) {
      var ch = bChar[i];
      a[i] = ch ? (CHMAP[ch] || 0) : 0;
    }
    return a;
  }

  function toFEN(b, side) {
    var rows = [], isInt = (typeof b[0] === "number");
    for (var y = 0; y < 10; y++) {
      var s = "", empty = 0;
      for (var x = 0; x < 9; x++) {
        var p = b[idx(x, y)];
        var ch = isInt ? charOf(p) : (p || "");
        if (!ch) { empty++; }
        else { if (empty) { s += empty; empty = 0; } s += ch; }
      }
      if (empty) { s += empty; }
      rows.push(s);
    }
    return rows.join("/") + " " + (side || "r") + " - - 0 1";
  }

  function findKing(bChar, side) {
    var k = side === "r" ? "K" : "k";
    for (var y = 0; y < 10; y++) { for (var x = 0; x < 9; x++) { if (bChar[idx(x, y)] === k) { return { x: x, y: y }; } } }
    return null;
  }

  function inPalace(x, y, red) {
    if (x < 3 || x > 5) { return false; }
    return red ? (y >= 7 && y <= 9) : (y >= 0 && y <= 2);
  }

  // 字符版 make/unmake（页面走棋用）
  function make(b, mv) {
    var cap = b[idx(mv.tx, mv.ty)];
    b[idx(mv.tx, mv.ty)] = b[idx(mv.fx, mv.fy)];
    b[idx(mv.fx, mv.fy)] = "";
    mv.cap = cap || "";
    return cap;
  }
  function unmake(b, mv) {
    b[idx(mv.fx, mv.fy)] = b[idx(mv.tx, mv.ty)];
    b[idx(mv.tx, mv.ty)] = mv.cap || "";
  }

  // ---------------- 局面状态（搜索用） ----------------
  var BB = new Int8Array(90);
  var KPOS = new Int32Array(2);          // [0]=红王格子, [1]=黑王格子
  var TURN = 1;
  var EV = 0;                            // 红方视角的静态评估，增量维护
  var XT = new Int8Array(90), YT = new Int8Array(90);
  (function () { for (var i = 0; i < 90; i++) { XT[i] = i % 9; YT[i] = (i - i % 9) / 9; } })();

  function kingIdx(b, sgn) {
    var t = sgn > 0 ? 1 : -1;
    for (var i = 0; i < 90; i++) { if (b[i] === t) { return i; } }
    return -1;
  }

  function loadPos(bi) {
    BB.set(bi);
    KPOS[0] = kingIdx(BB, 1);
    KPOS[1] = kingIdx(BB, -1);
    CNT.fill(0);
    var s = 0, i, p, pi, sg;
    for (i = 0; i < 90; i++) {
      p = BB[i];
      if (p !== 0) {
        pi = p > 0 ? p - 1 : 6 - p;
        sg = p > 0 ? 1 : -1;
        s += sg * (MAT[pi] + PST[i * 14 + pi]);
        CNT[p > 0 ? p : 8 - p]++;
      }
    }
    EV = s;
  }

  // 少士少象、被强子压着 → 家里不安全，扣分（红方视角）
  function kingSafe() {
    var rA = CNT[2], rB = CNT[3], bA = CNT[10], bB = CNT[11];
    var bHeavy = CNT[13] + CNT[14] + CNT[12];
    var rHeavy = CNT[5] + CNT[6] + CNT[4];
    var rp = (2 - rA) * 14 + (2 - rB) * 10;
    var bp = (2 - bA) * 14 + (2 - bB) * 10;
    rp = bHeavy > 1 ? rp : (rp >> 1);
    bp = rHeavy > 1 ? bp : (bp >> 1);
    return bp - rp;
  }

  function staticEval() { return EV; }

  function kingsFace() {
    var a = KPOS[0], c = KPOS[1];
    if (a < 0 || c < 0) { return false; }
    if ((a % 9) !== (c % 9)) { return false; }
    var lo = a < c ? a : c, hi = a < c ? c : a;
    for (var i = lo + 9; i < hi; i += 9) { if (BB[i] !== 0) { return false; } }
    return true;
  }

  // 着法编码：fx | fy<<4 | tx<<8 | ty<<12
  function enc(fx, fy, tx, ty) { return fx | (fy << 4) | (tx << 8) | (ty << 12); }

  // 走一步（int 棋盘），返回被吃子；hash / 王位置 / 评估同步更新，轮走方不切换
  var STK = new Int8Array(80);
  function makeI(ply, mv) {
    var fx = mv & 15, fy = (mv >> 4) & 15, tx = (mv >> 8) & 15, ty = (mv >> 12) & 15;
    var from = fy * 9 + fx, to = ty * 9 + tx;
    var pc = BB[from], cap = BB[to], pi = pc > 0 ? pc - 1 : 6 - pc;
    STK[ply] = cap;
    BB[to] = pc; BB[from] = 0;
    if (pc === 1) { KPOS[0] = to; } else if (pc === -1) { KPOS[1] = to; }
    var zf = from * 14 + pi, zt = to * 14 + pi;
    HLO ^= ZL[zf] ^ ZL[zt]; HHI ^= ZH[zf] ^ ZH[zt];
    var sg = pc > 0 ? 1 : -1;
    EV -= sg * (MAT[pi] + PST[from * 14 + pi]);
    EV += sg * (MAT[pi] + PST[to * 14 + pi]);
    if (cap) {
      var ci = cap > 0 ? cap - 1 : 6 - cap;
      var zc = to * 14 + ci;
      HLO ^= ZL[zc]; HHI ^= ZH[zc];
      EV -= (cap > 0 ? 1 : -1) * (MAT[ci] + PST[to * 14 + ci]);
      CNT[cap > 0 ? cap : 8 - cap]--;
    }
    return cap;
  }

  function unmakeI(ply, mv) {
    var fx = mv & 15, fy = (mv >> 4) & 15, tx = (mv >> 8) & 15, ty = (mv >> 12) & 15;
    var from = fy * 9 + fx, to = ty * 9 + tx;
    var pc = BB[to], cap = STK[ply], pi = pc > 0 ? pc - 1 : 6 - pc;
    BB[from] = pc; BB[to] = cap;
    if (pc === 1) { KPOS[0] = from; } else if (pc === -1) { KPOS[1] = from; }
    var zf = from * 14 + pi, zt = to * 14 + pi;
    HLO ^= ZL[zf] ^ ZL[zt]; HHI ^= ZH[zf] ^ ZH[zt];
    var sg = pc > 0 ? 1 : -1;
    EV += sg * (MAT[pi] + PST[from * 14 + pi]);
    EV -= sg * (MAT[pi] + PST[to * 14 + pi]);
    if (cap) {
      var ci = cap > 0 ? cap - 1 : 6 - cap;
      var zc = to * 14 + ci;
      HLO ^= ZL[zc]; HHI ^= ZH[zc];
      EV += (cap > 0 ? 1 : -1) * (MAT[ci] + PST[to * 14 + ci]);
      CNT[cap > 0 ? cap : 8 - cap]++;
    }
  }

  // ---------------- Zobrist --------------
  var ZL = new Int32Array(14 * 90), ZH = new Int32Array(14 * 90);
  var ZTL = 0, ZTH = 0, HLO = 0, HHI = 0;
  (function () {
    var seed = 20260101;
    function rnd() {
      seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5; seed = seed | 0;
      return seed;
    }
    for (var i = 0; i < ZL.length; i++) { ZL[i] = rnd(); ZH[i] = rnd(); }
    ZTL = rnd(); ZTH = rnd();
  })();

  function hashPos() {
    var lo = 0, hi = 0;
    for (var i = 0; i < 90; i++) {
      var p = BB[i];
      if (p) { var k = i * 14 + pindex(p); lo ^= ZL[k]; hi ^= ZH[k]; }
    }
    HLO = lo; HHI = hi;
  }

  // ---------------- 着法生成 ----------------
  var KD = [0, 0, -1, 1], KE = [-1, 1, 0, 0];
  var KAD = [-1, -1, 1, 1], KAE = [-1, 1, -1, 1];
  var KBD = [-2, -2, 2, 2], KBE = [-2, 2, -2, 2];
  var KND = [1, 2, 2, 1, -1, -2, -2, -1], KNE = [2, 1, -1, -2, -2, -1, 1, 2];

  function gen(side, buf, capsOnly) {
    var n = 0, red = side > 0, b = BB;
    for (var from = 0; from < 90; from++) {
      var pc = b[from];
      if (pc === 0) { continue; }
      if (red) { if (pc < 0) { continue; } } else { if (pc > 0) { continue; } }
      var x = XT[from], y = YT[from], t = pc > 0 ? pc : -pc, i, d, nx, ny, tp;

      if (t === 1) {
        var y0 = red ? 7 : 0, y1 = red ? 9 : 2;
        for (d = 0; d < 4; d++) {
          nx = x + KD[d]; ny = y + KE[d];
          if (nx < 3 || nx > 5 || ny < y0 || ny > y1) { continue; }
          tp = b[ny * 9 + nx];
          if (tp !== 0 && ((tp > 0) === red)) { continue; }
          if (capsOnly && tp === 0) { continue; }
          buf[n++] = enc(x, y, nx, ny);
        }
      } else if (t === 2) {
        for (d = 0; d < 4; d++) {
          nx = x + KAD[d]; ny = y + KAE[d];
          if (!inPalace(nx, ny, red)) { continue; }
          tp = b[ny * 9 + nx];
          if (tp !== 0 && ((tp > 0) === red)) { continue; }
          if (capsOnly && tp === 0) { continue; }
          buf[n++] = enc(x, y, nx, ny);
        }
      } else if (t === 3) {
        for (d = 0; d < 4; d++) {
          nx = x + KBD[d]; ny = y + KBE[d];
          if (!inBoard(nx, ny)) { continue; }
          if (red ? ny < 5 : ny > 4) { continue; }
          if (b[(y + KBE[d] / 2) * 9 + (x + KBD[d] / 2)] !== 0) { continue; }
          tp = b[ny * 9 + nx];
          if (tp !== 0 && ((tp > 0) === red)) { continue; }
          if (capsOnly && tp === 0) { continue; }
          buf[n++] = enc(x, y, nx, ny);
        }
      } else if (t === 4) {
        for (d = 0; d < 8; d++) {
          nx = x + KND[d]; ny = y + KNE[d];
          if (!inBoard(nx, ny)) { continue; }
          var lx = x + (KND[d] === 2 ? 1 : (KND[d] === -2 ? -1 : 0));
          var ly = y + (KNE[d] === 2 ? 1 : (KNE[d] === -2 ? -1 : 0));
          if (b[ly * 9 + lx] !== 0) { continue; }
          tp = b[ny * 9 + nx];
          if (tp !== 0 && ((tp > 0) === red)) { continue; }
          if (capsOnly && tp === 0) { continue; }
          buf[n++] = enc(x, y, nx, ny);
        }
      } else if (t === 5) {
        for (d = 0; d < 4; d++) {
          nx = x + KD[d]; ny = y + KE[d];
          while (inBoard(nx, ny)) {
            tp = b[ny * 9 + nx];
            if (tp === 0) { if (!capsOnly) { buf[n++] = enc(x, y, nx, ny); } }
            else {
              if ((tp > 0) !== red) { buf[n++] = enc(x, y, nx, ny); }
              break;
            }
            nx += KD[d]; ny += KE[d];
          }
        }
      } else if (t === 6) {
        for (d = 0; d < 4; d++) {
          nx = x + KD[d]; ny = y + KE[d];
          var screen = 0;
          while (inBoard(nx, ny)) {
            tp = b[ny * 9 + nx];
            if (!screen) {
              if (tp === 0) { if (!capsOnly) { buf[n++] = enc(x, y, nx, ny); } }
              else { screen = 1; }
            } else if (tp !== 0) {
              if ((tp > 0) !== red) { buf[n++] = enc(x, y, nx, ny); }
              break;
            }
            nx += KD[d]; ny += KE[d];
          }
        }
      } else {
        ny = y + (red ? -1 : 1);
        if (inBoard(x, ny)) {
          tp = b[ny * 9 + x];
          if (tp === 0 || (tp > 0) !== red) { if (!capsOnly || tp !== 0) { buf[n++] = enc(x, y, x, ny); } }
        }
        if (red ? y <= 4 : y >= 5) {
          if (x > 0) { tp = b[y * 9 + x - 1]; if ((tp === 0 || (tp > 0) !== red) && (!capsOnly || tp !== 0)) { buf[n++] = enc(x, y, x - 1, y); } }
          if (x < 8) { tp = b[y * 9 + x + 1]; if ((tp === 0 || (tp > 0) !== red) && (!capsOnly || tp !== 0)) { buf[n++] = enc(x, y, x + 1, y); } }
        }
      }
    }
    return n;
  }

  // ---------------- 将军检测 --------------
  function inCheckI(side) {
    var ki = side > 0 ? KPOS[0] : KPOS[1];
    if (ki < 0) { return false; }
    var kx = XT[ki], ky = YT[ki], b = BB, i, x, y, p;

    for (i = 0; i < 4; i++) {
      var dx = KD[i], dy = KE[i];
      x = kx + dx; y = ky + dy;
      var first = 0, fxi = 0, fyi = 0;
      while (inBoard(x, y)) {
        p = b[y * 9 + x];
        if (p !== 0) { first = p; fxi = x; fyi = y; break; }
        x += dx; y += dy;
      }
      if (first !== 0) {
        var ft = first > 0 ? first : -first;
        // 车/将 贴着这条线才算（将的照面另由 kingsFace 处理）
        if (((first > 0 ? 1 : -1) !== side) && (ft === 5 || ft === 1)) { return true; }
        // 炮：炮架可以是任何子（包括自己的士象），所以不管第一个子是谁，都要再看下一层
        x = fxi + dx; y = fyi + dy;
        while (inBoard(x, y)) {
          p = b[y * 9 + x];
          if (p !== 0) {
            if (((p > 0 ? 1 : -1) !== side) && (p > 0 ? p : -p) === 6) { return true; }
            break;
          }
          x += dx; y += dy;
        }
      }
    }

    for (i = 0; i < 8; i++) {
      x = kx + KND[i]; y = ky + KNE[i];
      if (!inBoard(x, y)) { continue; }
      var q = b[y * 9 + x];
      if (q === 0) { continue; }
      if ((q > 0 ? 1 : -1) === side) { continue; }
      if ((q > 0 ? q : -q) !== 4) { continue; }
      var legx = (KND[i] === 2 || KND[i] === -2) ? x - KND[i] / 2 : x;
      var legy = (KNE[i] === 2 || KNE[i] === -2) ? y - KNE[i] / 2 : y;
      if (b[legy * 9 + legx] === 0) { return true; }
    }

    if (side > 0) {
      if (ky > 0 && b[(ky - 1) * 9 + kx] === -7) { return true; }
      if (ky >= 5) {
        if (kx > 0 && b[ky * 9 + kx - 1] === -7) { return true; }
        if (kx < 8 && b[ky * 9 + kx + 1] === -7) { return true; }
      }
    } else {
      if (ky < 9 && b[(ky + 1) * 9 + kx] === 7) { return true; }
      if (ky <= 4) {
        if (kx > 0 && b[ky * 9 + kx - 1] === 7) { return true; }
        if (kx < 8 && b[ky * 9 + kx + 1] === 7) { return true; }
      }
    }
    return false;
  }

  function inCheck(bChar, side) {
    loadPos(toInt(bChar));
    return inCheckI(side === "r" ? 1 : -1) || kingsFace();
  }

  // ---------------- 评估 --------------
  // 子力：车1000 马440 炮500 士象220 兵118（这张表和位置表是上一版调好的，先沿用）
  var MAT = new Int32Array([0, 220, 220, 440, 1000, 500, 118, 0, 220, 220, 440, 1000, 500, 118]);
  var PST = new Int32Array(90 * 14);
  (function () {
    for (var p = -7; p <= 7; p++) {
      if (p === 0) { continue; }
      var pi = pindex(p), t = p > 0 ? p : -p, red = p > 0;
      for (var y = 0; y < 10; y++) {
        for (var x = 0; x < 9; x++) {
          var ry = red ? y : 9 - y;
          var cx = x < 4 ? 4 - x : x - 4;
          var v = 0;
          if (t === 7) {
            if (ry <= 4) { v = 14 + (4 - ry) * 9 + (4 - cx) * 7; }
            else if (ry === 5) { v = 6; }
            else if (ry === 6) { v = 2; }
          } else if (t === 4) {
            v = (4 - cx) * 9 + (ry <= 4 ? 10 : 0) + (ry <= 2 ? 6 : 0);
          } else if (t === 5) {
            v = (4 - cx) * 5 + (ry <= 4 ? 12 + (4 - ry) * 4 : 0);
          } else if (t === 6) {
            v = (4 - cx) * 8 + (ry <= 2 ? 8 : 0);
          } else if (t === 2 || t === 3) {
            v = ry >= 7 ? 8 : 0;
          }
          PST[idx(x, y) * 14 + pi] = v;
        }
      }
    }
  })();
  // 双方的士、象个数（王的安全要用，增量维护）
  var CNT = new Int32Array(16);   // CNT[1..7] 红士象兵马炮车兵；CNT[9..15] 黑

  function evalBoard(b) {
    var s = 0, i, p, pi, sg;
    for (i = 0; i < 90; i++) {
      p = b[i];
      if (p !== 0) {
        pi = p > 0 ? p - 1 : 6 - p;
        sg = p > 0 ? 1 : -1;
        s += sg * (MAT[pi] + PST[i * 14 + pi]);
      }
    }
    return s;
  }

  function evalRed(b) { return evalBoard(typeof b[0] === "number" ? b : toInt(b)); }

  // ---------------- 置换表 / 启发 --------------
  var TT_BITS = 20, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  var ttKey = new Int32Array(TT_SIZE);
  var ttDepth = new Int8Array(TT_SIZE);
  var ttFlag = new Int8Array(TT_SIZE);
  var ttVal = new Int32Array(TT_SIZE);
  var ttMv = new Int32Array(TT_SIZE);

  var MAXPLY = 80;
  var gbuf = [], gsbuf = [];
  for (var q = 0; q < MAXPLY; q++) { gbuf.push(new Int32Array(160)); gsbuf.push(new Int32Array(160)); }
  var lbuf = new Int32Array(160);

  var killer = new Int32Array(MAXPLY * 2);
  var hist = new Int32Array(90 * 90);
  var pathHash = new Int32Array(MAXPLY);

  var MATE = 100000, INF = 200000;
  var nodes = 0, deadline = 0, stopped = false;

  var scoreBuf = [];
  for (var qb = 0; qb < MAXPLY; qb++) { scoreBuf.push(new Int32Array(160)); }

  // 排序：TT 着法 → 杀手 → 吃子（大子吃小子的反着排，避免拿车换兵）→ 历史启发
  function orderMoves(size, mvTT, ply, capsOnly) {
    var buf = gbuf[ply], sc = scoreBuf[ply];
    var k0 = killer[ply * 2], k1 = killer[ply * 2 + 1];
    var i, mv, from, to, cap, s, cv, av;
    for (i = 0; i < size; i++) {
      mv = buf[i];
      if (capsOnly) {
        from = ((mv >> 4) & 15) * 9 + (mv & 15);
        to = ((mv >> 12) & 15) * 9 + ((mv >> 8) & 15);
        cap = BB[to];
        if (cap !== 0) {
          cv = MAT[cap > 0 ? cap - 1 : 6 - cap];
          av = MAT[BB[from] > 0 ? BB[from] - 1 : 6 - BB[from]];
          sc[i] = 0x30000000 + cv * 16 - av;
        } else { sc[i] = -1; }
        continue;
      }
      if (mv === mvTT) { s = 0x7fffffff; }
      else if (mv === k0) { s = 0x60000000; }
      else if (mv === k1) { s = 0x58000000; }
      else {
        from = ((mv >> 4) & 15) * 9 + (mv & 15);
        to = ((mv >> 12) & 15) * 9 + ((mv >> 8) & 15);
        cap = BB[to];
        if (cap !== 0) {
          cv = MAT[cap > 0 ? cap - 1 : 6 - cap];
          av = MAT[BB[from] > 0 ? BB[from] - 1 : 6 - BB[from]];
          s = 0x30000000 + cv * 16 - av;
        } else {
          s = hist[from * 90 + to];
        }
      }
      sc[i] = s;
    }
    // 插入排序：着法一般 30~40 个，比完整快排快且不用额外内存
    for (i = 1; i < size; i++) {
      var m2 = buf[i], v2 = sc[i], j = i - 1;
      while (j >= 0 && sc[j] < v2) { buf[j + 1] = buf[j]; sc[j + 1] = sc[j]; j--; }
      buf[j + 1] = m2; sc[j + 1] = v2;
    }
    return size;
  }

  // ---------------- 静态搜索 --------------
  function qsearch(alpha, beta, ply) {
    if (stopped) { return 0; }
    nodes++;
    if ((nodes & 2047) === 0 && Date.now() > deadline) { stopped = true; return 0; }
    if (ply >= MAXPLY - 2) { return TURN * staticEval(); }

    var stand = TURN * staticEval();
    if (stand >= beta) { return stand; }
    if (stand > alpha) { alpha = stand; }

    var size = gen(TURN, gbuf[ply], 1);
    orderMoves(size, 0, ply, 1);
    var any = 0;
    for (var k = 0; k < size; k++) {
      var mv = gbuf[ply][k];
      var to = ((mv >> 12) & 15) * 9 + ((mv >> 8) & 15);
      var cap = BB[to];
      if (cap === 0) { break; }
      if (cap === 1 || cap === -1) { return MATE - ply; }
      makeI(ply, mv);
      if (kingsFace()) { unmakeI(ply, mv); continue; }
      any = 1;
      TURN = -TURN; HLO ^= ZTL; HHI ^= ZTH;
      var v = -qsearch(-beta, -alpha, ply + 1);
      HLO ^= ZTL; HHI ^= ZTH; TURN = -TURN;
      unmakeI(ply, mv);
      if (stopped) { return 0; }
      if (v >= beta) { return v; }
      if (v > alpha) { alpha = v; }
    }
    // 没有任何吃子时，若正被将军，需要把全部着法搜完
    if (!any && inCheckI(TURN)) {
      var size2 = gen(TURN, gbuf[ply]);
      var legal = 0;
      for (var k2 = 0; k2 < size2; k2++) {
        var mv2 = gbuf[ply][k2];
        var to2 = ((mv2 >> 12) & 15) * 9 + ((mv2 >> 8) & 15);
        if (BB[to2] === 1 || BB[to2] === -1) { return MATE - ply; }
        makeI(ply, mv2);
        if (kingsFace()) { unmakeI(ply, mv2); continue; }
        legal++;
        TURN = -TURN; HLO ^= ZTL; HHI ^= ZTH;
        var v2 = -qsearch(-beta, -alpha, ply + 1);
        HLO ^= ZTL; HHI ^= ZTH; TURN = -TURN;
        unmakeI(ply, mv2);
        if (stopped) { return 0; }
        if (v2 >= beta) { return v2; }
        if (v2 > alpha) { alpha = v2; }
      }
      if (legal === 0) { return -MATE + ply; }
    }
    return alpha;
  }

  // ---------------- 主搜索 ----------------
  // 减少深度表：搜得越深、排得越靠后的安静着法，砍得越多
  var LM_TAB = new Int32Array(64 * 64);
  (function () {
    for (var d = 0; d < 64; d++) {
      for (var m = 0; m < 64; m++) {
        LM_TAB[d * 64 + m] = d < 3 ? 0 : Math.floor(0.75 + Math.log(d) * Math.log(m) / 2.1);
      }
    }
  })();

  function negamax(depth, alpha, beta, ply) {
    if (stopped) { return 0; }
    nodes++;
    if ((nodes & 2047) === 0 && Date.now() > deadline) { stopped = true; return 0; }
    if (ply >= MAXPLY - 6) { return TURN * staticEval(); }

    // 同一路线重复出现 → 和棋趋势
    pathHash[ply] = HLO;
    for (var r = ply - 2; r >= 0 && r >= ply - 18; r -= 2) {
      if (pathHash[r] === HLO) { return 0; }
    }

    var pv = (beta - alpha) > 1;
    var tti = HLO & TT_MASK, mvTT = 0;
    if (ttKey[tti] === HHI) {
      mvTT = ttMv[tti];
      if (ttDepth[tti] >= depth) {
        var tv = ttVal[tti], f = ttFlag[tti];
        if (tv > MATE - 1000) { tv -= ply; } else if (tv < -MATE + 1000) { tv += ply; }
        if (f === 1) { return tv; }
        if (f === 2 && tv >= beta) { return tv; }
        if (f === 3 && tv <= alpha) { return tv; }
      }
    }

    // 被将军就多算一手，避免漏看杀棋
    var inChk = inCheckI(TURN) ? 1 : 0;
    // 将军不额外加深度：静态搜索里已经会把吃子和应将算进去，加了反而炸树
    if (depth <= 0) { return qsearch(alpha, beta, ply); }

    // 空着裁剪：白白让一手对手都赢不了，说明这边已经够好
    if (!pv && !inChk && depth >= 5 && ply > 0 &&
        alpha > -MATE + 2000 && beta < MATE - 2000 &&
        (CNT[1] + CNT[2] + CNT[4] + CNT[5] + CNT[6]) > 2) {
      var R = 3;
      TURN = -TURN; HLO ^= ZTL; HHI ^= ZTH;
      var nv = -negamax(depth - 1 - R, -beta, -beta + 1, ply + 1);
      HLO ^= ZTL; HHI ^= ZTH; TURN = -TURN;
      if (stopped) { return 0; }
      if (nv >= beta) { return beta; }
    }

    var size = gen(TURN, gbuf[ply]);
    size = orderMoves(size, mvTT, ply);
    var buf = gbuf[ply], best = -INF, bestMv = 0, origAlpha = alpha, legal = 0;

    for (var k = 0; k < size; k++) {
      var mv = buf[k];
      var to = ((mv >> 12) & 15) * 9 + ((mv >> 8) & 15);
      var cap = BB[to];
      if (cap === 1 || cap === -1) { return MATE - ply; }

      makeI(ply, mv);
      if (kingsFace()) { unmakeI(ply, mv); continue; }
      legal++;
      TURN = -TURN; HLO ^= ZTL; HHI ^= ZTH;

      var v;
      if (legal === 1) {
        v = -negamax(depth - 1, -beta, -alpha, ply + 1);
      } else {
        var rr = 0;
        if (depth >= 4 && cap === 0 && legal > 3) {
          rr = 1;

        }
        if (rr > 0) {
          v = -negamax(depth - 1 - rr, -alpha - 1, -alpha, ply + 1);
          if (!stopped && v > alpha) { v = -negamax(depth - 1, -alpha - 1, -alpha, ply + 1); }
        } else {
          v = -negamax(depth - 1, -alpha - 1, -alpha, ply + 1);
        }
        if (!stopped && v > alpha && v < beta) {
          v = -negamax(depth - 1, -beta, -alpha, ply + 1);
        }
      }

      HLO ^= ZTL; HHI ^= ZTH; TURN = -TURN;
      unmakeI(ply, mv);
      if (stopped) { return 0; }

      if (v > best) {
        best = v; bestMv = mv;
        if (v > alpha) {
          alpha = v;
          if (alpha >= beta) {
            if (cap === 0) {
              if (killer[ply * 2] !== mv) { killer[ply * 2 + 1] = killer[ply * 2]; killer[ply * 2] = mv; }
              var f2 = ((mv >> 4) & 15) * 9 + (mv & 15);
              var hk = f2 * 90 + to;
              hist[hk] += depth * depth;
              if (hist[hk] > 800000) { hist[hk] = 800000; }
            }
            break;
          }
        }
      }
    }

    if (legal === 0) { return -MATE + ply; }

    if (best > -MATE + 1000 && best < MATE - 1000) {
      if (ttKey[tti] !== HHI || ttDepth[tti] <= depth) {
        ttKey[tti] = HHI;
        ttDepth[tti] = depth;
        ttFlag[tti] = best <= origAlpha ? 3 : (best >= beta ? 2 : 1);
        var sv = best;
        if (sv > MATE - 1000) { sv += ply; } else if (sv < -MATE + 1000) { sv -= ply; }
        ttVal[tti] = sv;
        ttMv[tti] = bestMv;
      }
    }
    return best;
  }
  // ---------------- 根节点 --------------
  function legalRootMoves(side) {
    var size = gen(side, lbuf), out = [], k;
    for (k = 0; k < size; k++) {
      var mv = lbuf[k];
      var to = ((mv >> 12) & 15) * 9 + ((mv >> 8) & 15);
      var tcap = BB[to];
      if (tcap === 1 || tcap === -1) { out.push(mv); continue; }
      makeI(0, mv);
      var bad = inCheckI(side) || kingsFace();
      unmakeI(0, mv);
      if (!bad) { out.push(mv); }
    }
    return out;
  }

  // 六档全部拉到很高：最弱一档也按 1 秒深算（约 8-10 层），最强档 9 秒
  var LEVELS = [
    null,
    { name: "入门", depth: 14, ms: 1500, noise: 0, spread: 0, bookP: 1 },
    { name: "简单", depth: 16, ms: 2200, noise: 0, spread: 0, bookP: 1 },
    { name: "普通", depth: 18, ms: 3000, noise: 0, spread: 0, bookP: 1 },
    { name: "困难", depth: 22, ms: 4200, noise: 0, spread: 0, bookP: 1 },
    { name: "大师", depth: 28, ms: 6000, noise: 0, spread: 0, bookP: 1 },
    { name: "超强", depth: 48, ms: 9000, noise: 0, spread: 0, bookP: 1 }
  ];

  // ---------------- 开局棋谱库 ----------------
  // 数据来自 xiangqi_book.js：每行 "fx fy tx ty" 四位一步，多条线用 | 分隔
  var _book = null;

  function posKey(bb, side) {
    var s = "", i;
    for (i = 0; i < 90; i++) { s += (bb[i] || "."); }
    return s + side;
  }

  function bookBuild() {
    if (_book) { return _book; }
    _book = Object.create(null);
    var raw = (typeof g.XQ_BOOK === "string") ? g.XQ_BOOK : "";
    if (!raw) { return _book; }
    var lines = raw.split("|"), k, i;
    for (k = 0; k < lines.length; k++) {
      var toks = lines[k].split(" "), b = parseFEN(START_FEN), side = "r";
      for (i = 0; i < toks.length; i++) {
        var t = toks[i];
        if (t.length < 4) { continue; }
        var fx = +t.charAt(0), fy = +t.charAt(1), tx = +t.charAt(2), ty = +t.charAt(3);
        if (fx > 8 || fy > 9 || tx > 8 || ty > 9) { continue; }
        var key = posKey(b, side);
        var code = enc(fx, fy, tx, ty);
        var slot = _book[key];
        if (!slot) { slot = _book[key] = []; }
        var hit = 0;
        for (var j = 0; j < slot.length; j++) { if (slot[j][0] === code) { slot[j][1]++; hit = 1; break; } }
        if (!hit) { slot.push([code, 1]); }
        var nb = b.slice();
        make(nb, { fx: fx, fy: fy, tx: tx, ty: ty });
        b = nb;
        side = other(side);
      }
    }
    return _book;
  }

  function bookInfo() {
    var bk = bookBuild(), pos = 0, mv = 0, br = 0;
    for (var k in bk) { pos++; mv += bk[k].length; if (bk[k].length > 1) { br++; } }
    return { positions: pos, moves: mv, branches: br, lines: (g.XQ_BOOK_INFO && g.XQ_BOOK_INFO.lines) || 0 };
  }

  // 从棋谱库里挑一步（按出现次数加权，随机挑，同一局面每局可能走不一样的）
  function bookPick(level, repList) {
    var bk = bookBuild(), cfg = LEVELS[level];
    if (!bk || !cfg) { return 0; }
    if (Math.random() > (cfg.bookP || 0)) { return 0; }
    var bb = new Array(90), i;
    for (i = 0; i < 90; i++) { bb[i] = charOf(BB[i]); }
    var slot = bk[posKey(bb, TURN > 0 ? "r" : "b")];
    if (!slot || !slot.length) { return 0; }
    var cands = [], total = 0;
    for (i = 0; i < slot.length; i++) {
      var code = slot[i][0], w = slot[i][1];
      if (repList && repList.length) {
        makeI(0, code);
        var f = toFEN(BB, TURN > 0 ? "b" : "r");
        unmakeI(0, code);
        if (repList.indexOf(f) >= 0) { continue; }
      }
      cands.push([code, w]);
      total += w;
    }
    if (!cands.length) { return 0; }
    var r = Math.random() * total, acc = 0;
    for (i = 0; i < cands.length; i++) {
      acc += cands[i][1];
      if (r <= acc) { return cands[i][0]; }
    }
    return cands[0][0];
  }

  function think(fen, side, level, onInfo, repList, msCap) {
    var cfg = LEVELS[level] || LEVELS[3];
    var bi = toInt(parseFEN(fen));
    loadPos(bi);
    TURN = side === "r" ? 1 : -1;
    hashPos();
    if (TURN < 0) { HLO ^= ZTL; HHI ^= ZTH; }
    nodes = 0; stopped = false;
    var budget = (msCap && msCap < cfg.ms) ? msCap : cfg.ms;
    deadline = Date.now() + budget;
    for (var i = 0; i < MAXPLY * 2; i++) { killer[i] = 0; }
    for (i = 0; i < hist.length; i++) { hist[i] = hist[i] >> 2; }   // 历史启发慢慢遗忘，避免一局越走越偏

    var t0 = Date.now();
    var list = legalRootMoves(TURN);
    if (!list.length) { return null; }

    // 开局先查棋谱库：按谱走，像人一样开局；同一局面按出现次数加权随机，所以每局可能不一样
    var bmv = bookPick(level, repList);
    if (bmv) {
      var bfx = bmv & 15, bfy = (bmv >> 4) & 15, btx = (bmv >> 8) & 15, bty = (bmv >> 12) & 15;
      return {
        fx: bfx, fy: bfy, tx: btx, ty: bty,
        cap: charOf(bi[bty * 9 + btx]),
        depth: 0, score: 0, nodes: 0, ms: Date.now() - t0, book: true
      };
    }
    var best = list[0], bestScore = 0, doneDepth = 0;
    var lastMoves = null, lastScores = null;
    var order = [];
    var oscore = [];
    for (i = 0; i < list.length; i++) {
      var mv = list[i];
      var to = ((mv >> 12) & 15) * 9 + ((mv >> 8) & 15);
      var cap = BB[to];
      order.push(i);
      oscore.push(cap ? MAT[cap > 0 ? cap - 1 : 6 - cap] : 0);
    }
    order.sort(function (a, b) { return oscore[b] - oscore[a]; });

    // 重复局面惩罚：避免 AI 在均势时反复走同一步
    var repPen = null;
    if (repList && repList.length) {
      repPen = new Int32Array(list.length);
      var oppSide = side === "r" ? "b" : "r";
      for (i = 0; i < list.length; i++) {
        makeI(0, list[i]);
        repPen[i] = repList.indexOf(toFEN(BB, oppSide)) >= 0 ? 30 : 0;
        unmakeI(0, list[i]);
      }
    }

    var prevScore = 0;
    for (var d = 1; d <= cfg.depth; d++) {
      // 窄窗试探：围绕上一层的分数开个 ±60 的窗，框不住再放开重算，省很多节点
      var wlo = -INF, whi = INF;
      if (d >= 5 && Math.abs(prevScore) < MATE - 2000) { wlo = prevScore - 60; whi = prevScore + 60; }
      var bm = 0, bs = -INF, bsv = 0, scores = null, oi, mvi, v, vv;
      for (var att = 0; att < 2; att++) {
        var alpha = wlo;
        scores = new Array(order.length);
        bm = 0; bs = -INF; bsv = 0;
        for (oi = 0; oi < order.length; oi++) {
          mvi = list[order[oi]];
          makeI(0, mvi);
          TURN = -TURN; HLO ^= ZTL; HHI ^= ZTH;
          if (oi === 0) {
            v = -negamax(d - 1, -whi, -alpha, 1);
          } else {
            v = -negamax(d - 1, -alpha - 1, -alpha, 1);
            if (!stopped && v > alpha) { v = -negamax(d - 1, -whi, -alpha, 1); }
          }
          HLO ^= ZTL; HHI ^= ZTH; TURN = -TURN;
          unmakeI(0, mvi);
          if (stopped) { break; }
          vv = v + (cfg.noise ? (Math.random() * cfg.noise - cfg.noise / 2) : 0);
          if (repPen) { vv -= repPen[order[oi]]; }
          scores[oi] = vv;
          if (vv > bs) { bs = vv; bm = mvi; bsv = v; if (v > alpha) { alpha = v; } }
        }
        if (stopped || bm === 0) { break; }
        if (bs <= wlo && wlo > -INF) { wlo = -INF; whi = INF; continue; }
        if (bs >= whi && whi < INF) { wlo = -INF; whi = INF; continue; }
        break;
      }
      if (stopped && bm === 0) { break; }

      if (bm) {
        prevScore = bsv;
        best = bm; bestScore = bs; doneDepth = d;
        lastMoves = [];
        lastScores = [];
        for (i = 0; i < order.length; i++) {
          if (typeof scores[i] === "number") { lastMoves.push(list[order[i]]); lastScores.push(scores[i]); }
        }
        for (i = 0; i < order.length; i++) { if (list[order[i]] === bm) { order.unshift(order[i]); order.splice(i + 1, 1); break; } }
        if (onInfo) { onInfo({ depth: d, score: bsv, nodes: nodes, ms: Date.now() - t0 }); }
        if (Math.abs(bsv) > MATE - 2000) { break; }
      }
      if (stopped || Date.now() > deadline) { break; }
    }

    // 走法多样化：在“最好的一群着法”里按分数加权随机挑，不再每次都走同一步
    var spread = cfg.spread || 0;
    if (lastMoves && spread > 0 && Math.abs(bestScore) < MATE - 2000) {
      var cMv = [], cW = [], cN = 0, tot = 0, lo = bestScore - spread;
      for (i = 0; i < lastMoves.length; i++) {
        if (lastScores[i] < lo) { continue; }
        var rel = (lastScores[i] - lo) / Math.max(1, spread);
        var wgt = 1 + 3 * rel * rel;
        cMv.push(lastMoves[i]); cW.push(wgt); tot += wgt; cN++;
      }
      if (cN > 1) {
        var rr = Math.random() * tot, acc = 0;
        for (i = 0; i < cN; i++) {
          acc += cW[i];
          if (rr <= acc) { best = cMv[i]; break; }
        }
      }
    }

    var fx = best & 15, fy = (best >> 4) & 15, tx = (best >> 8) & 15, ty = (best >> 12) & 15;
    return {
      fx: fx, fy: fy, tx: tx, ty: ty,
      cap: charOf(bi[ty * 9 + tx]),
      depth: doneDepth, score: bestScore, nodes: nodes, ms: Date.now() - t0
    };
  }

  function bestMove(fen, side, level) { return think(fen, side, level, null); }

  // ---------------- 对外包装（字符版，兼容旧调用） --------------
  function decObj(mv, bChar) {
    var fx = mv & 15, fy = (mv >> 4) & 15, tx = (mv >> 8) & 15, ty = (mv >> 12) & 15;
    return { fx: fx, fy: fy, tx: tx, ty: ty, cap: (bChar && bChar[idx(tx, ty)]) || "" };
  }

  function genMoves(bChar, side) {
    loadPos(toInt(bChar));
    var size = gen(side === "r" ? 1 : -1, lbuf), out = [], i;
    for (i = 0; i < size; i++) { out.push(decObj(lbuf[i], bChar)); }
    return out;
  }

  function legalMoves(bChar, side) {
    var bi = toInt(bChar);
    loadPos(bi);
    var list = legalRootMoves(side === "r" ? 1 : -1), out = [], i;
    for (i = 0; i < list.length; i++) { out.push(decObj(list[i], bChar)); }
    return out;
  }

  function gameOver(bChar, side) {
    var s = side === "r" ? 1 : -1;
    var list = legalMoves(bChar, side);
    if (!list.length) {
      loadPos(toInt(bChar));
      return { over: true, winner: other(side), reason: inCheckI(s) ? "将死" : "困毙" };
    }
    return { over: false };
  }

  // ---------------- 记谱 ----------
  var NAME = { K: "帅", A: "仕", B: "相", N: "马", R: "车", C: "炮", P: "兵" };
  var NAMEB = { K: "将", A: "士", B: "象", N: "马", R: "车", C: "炮", P: "卒" };
  function fileName(x, side) { return side === "r" ? 9 - x : x + 1; }
  var CN = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  function cn(n) { return CN[n] || String(n); }

  function moveText(b, mv) {
    var p = b[idx(mv.fx, mv.fy)];
    if (!p) { return "?"; }
    var side = sideOf(p), t = p.toUpperCase();
    var nm = side === "r" ? NAME[t] : NAMEB[t];
    var same = 0, isFront = false;
    for (var y = 0; y < 10; y++) {
      var q2 = b[idx(mv.fx, y)];
      if (q2 && sideOf(q2) === side && q2.toUpperCase() === t) {
        same++;
        if (side === "r" ? y < mv.fy : y > mv.fy) { isFront = true; }
      }
    }
    var head;
    if (same >= 2) { head = (isFront ? "前" : "后") + nm; }
    else { head = nm + cn(fileName(mv.fx, side)); }
    if (mv.fy === mv.ty) { return head + "平" + cn(fileName(mv.tx, side)); }
    var forward = side === "r" ? mv.ty < mv.fy : mv.ty > mv.fy;
    var act = forward ? "进" : "退";
    if (t === "N" || t === "B" || t === "A") { return head + act + cn(fileName(mv.tx, side)); }
    return head + act + cn(Math.abs(mv.ty - mv.fy));
  }

  g.XQ = {
    START_FEN: START_FEN,
    LEVELS: LEVELS,
    parseFEN: parseFEN,
    toFEN: toFEN,
    idx: idx,
    isRed: isRed,
    sideOf: sideOf,
    other: other,
    charOf: charOf,
    codeOf: codeOf,
    genMoves: genMoves,
    legalMoves: legalMoves,
    inCheck: inCheck,
    make: make,
    unmake: unmake,
    gameOver: gameOver,
    evalRed: evalRed,
    bestMove: bestMove,
    think: think,
    bookInfo: bookInfo,
    moveText: moveText,
    findKing: findKing
  };
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : globalThis));
