// Loops of a few turns whose branches ask the counter: neighbors, switches, breaks, labels, closures, a counter that the body moves.
const log = [];
const grid = [];
for (let y = 0; y < 8; y++) {
  const row = [];
  for (let x = 0; x < 8; x++) row.push((y * 7 + x * 3) % 11);
  grid.push(row);
}
const flat = [];
for (let i = 0; i < 64; i++) flat.push((i * 7) % 13);
const DX = [1, -1, 0, 0, 2, -2, 1, 3],
  DY = [0, 0, 1, -1, 1, 2, -2, 0];
const any = JSON.parse("[1, 2, 3, 4, 5, 6, 7, 8]");
function attempt(name, f) {
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      s = String(f());
    } catch (e) {
      s = "threw " + (e && e.constructor && e.constructor.name);
    }
    log.push(name + " " + s);
  }
}

function f0() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (var d = -1; d <= 2; d++) {
        fs.push(() => d * 2 + s);
        const x1 = kk + -1,
          y1 = jj + (3 === d ? d : DY[d]);
        if (y1 >= 0 && y1 < 8 && x1 >= 0 && x1 < 8) s += flat[y1 * 8 + x1];
        if (d === 0) s += d !== 2 ? DX[d] : d > 3 ? (d < 1 ? 1 : d) : d > 2 ? -1 : 1;
        else
          s -=
            d === 3 ? (0 === d ? DX[d] : 2 === d ? DY[d] : any[d]) : 2 === d ? (d > 3 ? -1 : i & 3) : d > 2 ? 1 : i & 3;
        if (d % 2 === 1 && s > 4) break;
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c0", f0);
function f1() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 4; d > 0; d--) {
      if (i === 9 && d < 2) continue outer;
      if (d === 1 && i === 5) throw new RangeError("x");
      if (i === 9 && d !== 3) continue outer;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c1", f1);
function f2() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d < 4; ++d) {
      if (d > 3) d++;
      if (i === 9 && d % 2 === 1) continue outer;
      const x2 =
          kk +
          (d === 3
            ? (d & 1) === 0
              ? d < 0
                ? d
                : any[d]
              : any[d]
            : d === 2
              ? d === 0
                ? d
                : 2
              : d > 3
                ? 1
                : any[d]),
        y2 = jj + 0;
      if (y2 >= 0 && y2 < 8 && x2 >= 0 && x2 < 8) s += flat[y2 * 8 + x2];
      const x3 = kk + (d === 0 ? DY[d] : d >= 2 ? (d < 2 ? i & 3 : any[d]) : d > 1 ? -1 : d),
        y3 =
          jj +
          ((d & 1) === 0
            ? d >= 3
              ? d % 2 === 1
                ? DX[d]
                : 2
              : d !== 2
                ? d
                : d
            : d !== 0
              ? d == 2
                ? DX[d]
                : 0
              : d > 0
                ? d
                : any[d]);
      if (y3 >= 0 && y3 < 8 && x3 >= 0 && x3 < 8) s += grid[y3][x3];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c2", f2);
attempt("c3", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 8; d >= 0; d--) {
      if (d === 2) s += d === 3 ? (d == 2 ? any[d] : d < 1 ? 0 : -1) : d % 2 === 1 ? any[d] : i & 3;
      else
        s -=
          d >= 3
            ? d !== 6
              ? d !== 4
                ? DY[d]
                : d
              : d < 0
                ? d
                : -1
            : d !== 7
              ? d < 6
                ? 0
                : DX[d]
              : d === 7
                ? -1
                : any[d];
      const x1 =
          kk +
          (d > 6
            ? d > 8
              ? d < 0
                ? 1
                : DX[d]
              : d < 1
                ? i & 3
                : DY[d]
            : d !== 6
              ? d == 3
                ? 2
                : 1
              : d !== 3
                ? i & 3
                : DY[d]),
        y1 = jj + (d % 2 === 1 ? DY[d] : d);
      if (y1 >= 0 && y1 < 8 && x1 >= 0 && x1 < 8) s += grid[y1][x1];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c4", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 2; d++) {
      const x0 = kk + (d !== 2 ? DY[d] : d !== 1 ? (2 === d ? any[d] : 2) : d !== 1 ? any[d] : 0),
        y0 =
          jj + (d === 0 ? (d < 1 ? DY[d] : d === 0 ? DX[d] : i & 3) : d == 0 ? (d == 2 ? 1 : -1) : d >= 2 ? DX[d] : 0);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += flat[y0 * 8 + x0];
      if (d !== 2) {
        if ((d & 1) === 0) s += 2;
        else {
          if (0 === d) s -= 4;
          else s += i;
        }
      }
      s = s > 1e5 ? s % 1000 : s;
      s += +(0 === d);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c5", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 4; d++) {
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += d !== 4 ? (d > 3 ? 2 : 0) : d < 4 ? 1 : d;
        case 2:
          s -= 2;
          break;
        case 7:
          s ^= 5;
          break;
        default:
          s += d;
      }
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c6", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 3; d > 0; d--) {
      if ((d & 1) === 0) {
        if (d < 3) s += 2;
        else {
          if (d === 2) s -= 4;
          else s += i;
        }
      }
      if (d == 2) grid[jj][kk] = (grid[jj][kk] + d) % 17;
      s = s > 1e5 ? s % 1000 : s;
      s +=
        (d > 0 ? (d === 1 ? (0 === d ? 0 : 1) : -1) : -1) *
        (d === 1
          ? d === 0
            ? (d & 1) === 0
              ? 1
              : d
            : d < 3
              ? any[d]
              : any[d]
          : d === 0
            ? d === 1
              ? i & 3
              : i & 3
            : d < 3
              ? i & 3
              : 0);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f7() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 4; d >= 0; d--) {
      if (i === 9 && d === 3) continue outer;
      if (d < 2 && i === 5) throw new RangeError("x");
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c7", f7);
attempt("c8", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; ++d) {
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += d >= 4 ? 1 : 0 === d ? (d < 0 ? d : d) : d === 1 ? any[d] : i & 3;
        case 2:
          s -= 2;
          break;
        case 3:
          s ^= 5;
          break;
        default:
          s += d;
      }
      if (d == 0) s ^= 35;
      const x2 = kk + (d > 3 ? DX[d] : d < 0 ? (d !== 4 ? i & 3 : DY[d]) : d % 2 === 1 ? DY[d] : d),
        y2 = jj + (d < 3 ? (d === 3 ? (d === 3 ? 0 : DY[d]) : d !== 4 ? 2 : i & 3) : DX[d]);
      if (y2 >= 0 && y2 < 8 && x2 >= 0 && x2 < 8) s += flat[y2 * 8 + x2];
      if (d === 4)
        s +=
          0 === d
            ? d == 0
              ? d !== 3
                ? 1
                : 1
              : d % 2 === 1
                ? -1
                : -1
            : d > 2
              ? d < 2
                ? -1
                : 2
              : 3 === d
                ? i & 3
                : d;
      else s -= (d & 1) === 0 ? ((d & 1) === 0 ? -1 : d === 3 ? any[d] : 0) : DX[d];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c9", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 8; d += 1) {
      s +=
        (d === 5 ? (d > 2 ? (d % 2 === 1 ? 0 : -1) : d === 6 ? d : i & 3) : DY[d]) *
        (0 === d
          ? (d & 1) === 0
            ? d >= 5
              ? DX[d]
              : any[d]
            : d % 2 === 1
              ? 0
              : 0
          : d == 5
            ? d % 2 === 1
              ? DX[d]
              : 1
            : d < 7
              ? i & 3
              : d);
      const x1 =
          kk + ((d & 1) === 0 ? ((d & 1) === 0 ? DY[d] : d >= 0 ? any[d] : any[d]) : 8 === d ? -1 : d < 3 ? d : 0),
        y1 = jj + (d > 2 ? (0 === d ? (d !== 2 ? any[d] : d) : d === 0 ? any[d] : any[d]) : DY[d]);
      if (y1 >= 0 && y1 < 8 && x1 >= 0 && x1 < 8) s += flat[y1 * 8 + x1];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c10", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; d += 2) {
      const x0 = kk + -1,
        y0 = jj + (0 === d ? (1 === d ? (d > 2 ? d : DY[d]) : d > 2 ? 0 : 2) : 0);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f11() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 2; d > 0; d--) {
      const x0 = kk + DY[d],
        y0 = jj + (d >= 2 ? (d < 0 ? 2 : d !== 0 ? DX[d] : 2) : d == 1 ? (d === 1 ? 2 : d) : d >= 1 ? 2 : 2);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += flat[y0 * 8 + x0];
      s +=
        (d < 2 ? (d == 2 ? 0 : d == 0 ? any[d] : -1) : d == 1 ? 1 : d == 2 ? 2 : any[d]) *
        (d < 0 ? (d % 2 === 1 ? DY[d] : d === 2 ? DX[d] : i & 3) : d % 2 === 1 ? DY[d] : 2 === d ? d : 2);
      s = s > 1e5 ? s % 1000 : s;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c11", f11);
function f12() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; d += 1) {
      s +=
        DY[d] *
        (d < 2 ? (d === 1 ? (d == 2 ? DY[d] : 1) : d % 2 === 1 ? 2 : 1) : d !== 3 ? (d > 0 ? 1 : any[d]) : DX[d]);
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += DX[d];
        case 2:
          s -= 2;
          break;
        case 6:
          s ^= 5;
          break;
        default:
          s += d;
      }
      if (d % 2 === 1) s ^= 15;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c12", f12);
attempt("c13", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 3; d += 1) {
      t += d >= 1 ? "a" : "bc";
      s = s > 1e5 ? s % 1000 : s;
      if (d < 0) s += d == 0 ? 1 : d >= 0 ? (d < 2 ? i & 3 : DY[d]) : 0 === d ? any[d] : i & 3;
      else s -= DX[d];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f14() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = -1; d < 4; d++) {
      const x0 = kk + DX[d],
        y0 = jj + DY[d];
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
      if (i === 9 && d < 3) continue outer;
      if (d !== 5) grid[jj][kk] = (grid[jj][kk] + d) % 17;
      if (2 === d && i === 5) throw new RangeError("x");
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c14", f14);
attempt("c15", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; d += 1) {
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += (d & 1) === 0 ? (d === 4 ? (1 === d ? 2 : d) : d > 0 ? DX[d] : i & 3) : d < 0 ? any[d] : 1;
        case 2:
          s -= 2;
          break;
        case 3:
          s ^= 5;
          break;
        default:
          s += d;
      }
      if (d !== 3) s ^= 42;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f16() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d <= 8; d += 2) {
      const x0 =
          kk +
          (d % 2 === 1
            ? d === 6
              ? d !== 0
                ? DY[d]
                : -1
              : d % 2 === 1
                ? DX[d]
                : DY[d]
            : 5 === d
              ? d >= 2
                ? 0
                : any[d]
              : d === 0
                ? d
                : 2),
        y0 =
          jj + (d >= 6 ? (d >= 0 ? (d < 2 ? 2 : -1) : 2) : (d & 1) === 0 ? (d >= 8 ? i & 3 : DX[d]) : d == 2 ? d : -1);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
      const x1 = kk + DX[d],
        y1 = jj + (d > 6 ? any[d] : (d & 1) === 0 ? (d >= 8 ? DX[d] : DX[d]) : any[d]);
      if (y1 >= 0 && y1 < 8 && x1 >= 0 && x1 < 8) s += grid[y1][x1];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c16", f16);
attempt("c17", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d <= 2; d += 2) {
      s +=
        (d !== 1 ? (2 === d ? (d >= 0 ? 1 : d) : 1 === d ? 1 : 1) : 1) *
        (d % 2 === 1
          ? d < 2
            ? -1
            : d % 2 === 1
              ? DY[d]
              : i & 3
          : d >= 2
            ? d >= 1
              ? DY[d]
              : any[d]
            : d > 0
              ? 0
              : -1);
      t += d >= 1 ? "a" : "bc";
      s +=
        (d < 1
          ? d > 1
            ? d > 0
              ? any[d]
              : any[d]
            : d < 0
              ? DY[d]
              : 1
          : (d & 1) === 0
            ? d === 1
              ? 2
              : 1
            : d > 1
              ? i & 3
              : d) * (0 === d ? -1 : d > 2 ? (d === 0 ? d : DX[d]) : d % 2 === 1 ? DX[d] : 1);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c18", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 3; d += 1) {
      if (d === 0 && s > 22) break;
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += d !== 3 ? (d !== 1 ? any[d] : 1) : d >= 0 ? (d % 2 === 1 ? d : i & 3) : (d & 1) === 0 ? 0 : d;
        case 2:
          s -= 2;
          break;
        case 4:
          s ^= 5;
          break;
        default:
          s += d;
      }
      if (d >= 3) s += d;
      else s -= (d & 1) === 0 ? (d >= 2 ? (d >= 3 ? d : 0) : (d & 1) === 0 ? 0 : 2) : d % 2 === 1 ? 0 : 2;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f19() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (let d = 0; d < 8; d += 1) {
        if (d === 6) continue;
        if (d % 2 === 1) grid[jj][kk] = (grid[jj][kk] + d) % 17;
        const x2 = kk + (d !== 6 ? (d == 1 ? DY[d] : d >= 6 ? DX[d] : 2) : any[d]),
          y2 =
            jj +
            (0 === d
              ? d >= 0
                ? d % 2 === 1
                  ? i & 3
                  : 0
                : 0 === d
                  ? DX[d]
                  : 0
              : d === 2
                ? d % 2 === 1
                  ? any[d]
                  : 2
                : (d & 1) === 0
                  ? 0
                  : -1);
        if (y2 >= 0 && y2 < 8 && x2 >= 0 && x2 < 8) s += grid[y2][x2];
        const x3 = kk + 2,
          y3 =
            jj +
            (d % 2 === 1
              ? d === 5
                ? 8 === d
                  ? i & 3
                  : -1
                : d >= 8
                  ? -1
                  : 2
              : d < 8
                ? d == 0
                  ? d
                  : 1
                : 8 === d
                  ? i & 3
                  : i & 3);
        if (y3 >= 0 && y3 < 8 && x3 >= 0 && x3 < 8) s += flat[y3 * 8 + x3];
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c19", f19);
function f20() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 5; d >= 0; d--) {
      if (d % 2 === 1) {
        if (d > 3) s += 2;
        else {
          if (d !== 3) s -= 4;
          else s += i;
        }
      }
      if (i === 9 && d < 4) continue outer;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c20", f20);
function f21() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d <= 5; d++) {
      const x0 = kk + (d == 2 ? (d < 1 ? 0 : 4 === d ? 2 : DY[d]) : DX[d]),
        y0 =
          jj +
          (d === 2 ? (d < 0 ? (d < 2 ? any[d] : DY[d]) : 2) : d >= 4 ? (d >= 3 ? -1 : any[d]) : (d & 1) === 0 ? d : 0);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c21", f21);
attempt("c22", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 5; d >= 0; d--) {
      const x0 = kk + 1,
        y0 = jj + (0 === d ? (5 === d ? (d === 3 ? 1 : i & 3) : d !== 2 ? -1 : 0) : d == 4 ? 0 : DX[d]);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
      if (3 === d) continue;
      if (d !== 4) s += any[d];
      else
        s -= d == 3 ? (d >= 4 ? DX[d] : d > 1 ? 1 : d) : d % 2 === 1 ? (1 === d ? i & 3 : DY[d]) : d < 3 ? 1 : any[d];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f23() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d < 5; ++d) {
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s +=
            (d & 1) === 0 ? (d < 1 ? (d < 4 ? d : DY[d]) : d === 1 ? 0 : 2) : d < 2 ? DX[d] : 1 === d ? DX[d] : any[d];
        case 2:
          s -= 2;
          break;
        case 3:
          s ^= 5;
          break;
        default:
          s += d;
      }
      if ((d & 1) === 0) {
        if (d > 1) s += 2;
        else {
          if (d < 2) s -= 4;
          else s += i;
        }
      }
      fs.push(() => d * 2 + s);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c23", f23);
function f24() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d <= 8; ++d) {
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s +=
            d >= 4
              ? d >= 7
                ? d !== 7
                  ? DX[d]
                  : -1
                : 2 === d
                  ? DY[d]
                  : 2
              : d !== 4
                ? d !== 1
                  ? 1
                  : DY[d]
                : d < 7
                  ? 0
                  : 1;
        case 2:
          s -= 2;
          break;
        case 11:
          s ^= 5;
          break;
        default:
          s += d;
      }
      if (d == 1) s ^= 20;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c24", f24);
attempt("c25", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (var d = 0; d < 4; d += 2) {
        s = s > 1e5 ? s % 1000 : s;
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c26", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d <= 4; d++) {
      fs.push(() => d * 2 + s);
      if (d == 1) continue;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f27() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d <= 5; d++) {
      s += +(d >= 1);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c27", f27);
attempt("c28", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d <= 3; d += 2) {
      if (d == 1) continue;
      if (i === 9 && d === 1) continue outer;
      if (d > 0) continue;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c29", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 2; d >= 0; d--) {
      fs.push(() => d * 2 + s);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c30", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 3; d >= 0; d--) {
      t += d == 0 ? "a" : "bc";
      if (d === 2) s ^= 77;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c31", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 5; d > 0; d--) {
      fs.push(() => d * 2 + s);
      const x1 = kk + any[d],
        y1 = jj + (d > 4 ? DY[d] : d >= 2 ? DY[d] : 0 === d ? any[d] : any[d]);
      if (y1 >= 0 && y1 < 8 && x1 >= 0 && x1 < 8) s += grid[y1][x1];
      s += +(d !== 2);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c32", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; d++) {
      if ((d & 1) === 0)
        s +=
          d >= 4
            ? (d & 1) === 0
              ? (d & 1) === 0
                ? 2
                : DX[d]
              : d % 2 === 1
                ? DY[d]
                : DX[d]
            : d % 2 === 1
              ? d >= 2
                ? DY[d]
                : any[d]
              : 0;
      else s -= d % 2 === 1 ? (d === 3 ? (d % 2 === 1 ? i & 3 : any[d]) : d === 0 ? 2 : 1) : d === 2 ? -1 : -1;
      if (d === 2) s += d < 3 ? DY[d] : d == 1 ? 0 : DY[d];
      else s -= (d & 1) === 0 ? DX[d] : d === 2 ? (4 === d ? -1 : d) : DY[d];
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += 0;
        case 2:
          s -= 2;
          break;
        case 7:
          s ^= 5;
          break;
        default:
          s += d;
      }
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c33", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = -1; d <= 4; d += 1) {
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += 2;
        case 2:
          s -= 2;
          break;
        case 4:
          s ^= 5;
          break;
        default:
          s += d;
      }
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f34() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = -1; d < 3; d++) {
      t += 1 === d ? "a" : "bc";
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c34", f34);
function f35() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; d++) {
      if (d !== 3 && s > 55) break;
      const x1 =
          kk + (d > 1 ? (d !== 4 ? 2 : d !== 3 ? d : d) : d < 3 ? (d >= 2 ? any[d] : 2) : d !== 2 ? any[d] : i & 3),
        y1 = jj + (4 === d ? (d !== 4 ? DY[d] : d % 2 === 1 ? 0 : 2) : d >= 4 ? (d === 4 ? d : d) : d);
      if (y1 >= 0 && y1 < 8 && x1 >= 0 && x1 < 8) s += grid[y1][x1];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c35", f35);
function f36() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (var d = 1; d < 3; d++) {
        if (d < 1) {
          if (d !== 2) s += 2;
          else {
            if (d == 2) s -= 4;
            else s += i;
          }
        }
        if ((d & 1) === 0) s += d < 2 ? (d !== 2 ? (d === 1 ? 2 : i & 3) : d === 1 ? 0 : 1) : d;
        else s -= any[d];
        if (d === 1)
          s +=
            d !== 0 ? (d == 0 ? (d > 2 ? DY[d] : 2) : 1) : (d & 1) === 0 ? (d < 0 ? any[d] : d) : d !== 1 ? i & 3 : 2;
        else s -= 0;
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c36", f36);
function f37() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = -1; d < 4; d++) {
      if (d >= 2) s ^= 10;
      s += +(4 === d);
      s +=
        (d > 1 ? (d > 5 ? (d === 5 ? DX[d] : 0) : any[d]) : i & 3) *
        (d < 4 ? (d === 5 ? (d == 4 ? any[d] : i & 3) : 2) : DY[d]);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c37", f37);
function f38() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = -1; d < 1; d++) {
      t += 0 === d ? "a" : "bc";
      if (d !== 0) continue;
      if (d === 2)
        s +=
          0 === d ? (d >= 2 ? i & 3 : d >= 0 ? DY[d] : i & 3) : d === 0 ? (1 === d ? any[d] : DX[d]) : d !== 1 ? -1 : 1;
      else s -= 2;
      const x3 = kk + (d >= 1 ? 0 : 0),
        y3 = jj + (d < 0 ? (d !== 2 ? 2 : 1) : d >= 2 ? (d % 2 === 1 ? any[d] : DY[d]) : (d & 1) === 0 ? DX[d] : d);
      if (y3 >= 0 && y3 < 8 && x3 >= 0 && x3 < 8) s += grid[y3][x3];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c38", f38);
attempt("c39", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 8; ++d) {
      if (d == 7 && i === 5) throw new RangeError("x");
      if (i === 9 && d === 2) continue outer;
      if (d > 3 && s > 30) break;
      if (d == 4) s ^= 44;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c40", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 1; d < 3; d += 2) {
      s = s > 1e5 ? s % 1000 : s;
      s += (d === 2 ? (d >= 2 ? d : 0) : DX[d]) * (d === 0 ? 1 : -1);
      s = s > 1e5 ? s % 1000 : s;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c41", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (var d = -1; d < 3; d++) {
        if (d % 2 === 1)
          s +=
            d % 2 === 1
              ? d % 2 === 1
                ? (d & 1) === 0
                  ? DY[d]
                  : d
                : d !== 0
                  ? DY[d]
                  : 1
              : (d & 1) === 0
                ? d !== 3
                  ? -1
                  : i & 3
                : d === 1
                  ? 2
                  : DX[d];
        else
          s -=
            d < 4
              ? d == 4
                ? d % 2 === 1
                  ? -1
                  : DY[d]
                : d > 2
                  ? i & 3
                  : 0
              : d !== 3
                ? d !== 4
                  ? 2
                  : i & 3
                : d !== 1
                  ? DY[d]
                  : i & 3;
        t += d > 2 ? "a" : "bc";
        if (d !== 1) s ^= 37;
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c42", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; d += 2) {
      if (d < 4) s += d == 0 ? 2 : d > 1 ? (d == 0 ? 1 : d) : i & 3;
      else s -= d === 0 ? 0 : d < 1 ? (d === 0 ? d : 2) : (d & 1) === 0 ? DX[d] : DX[d];
      if (i === 9 && d === 4) continue outer;
      if (d === 3) {
        if (d % 2 === 1) s += 2;
        else {
          if (d === 1) s -= 4;
          else s += i;
        }
      }
      if (i === 9 && d !== 1) continue outer;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c43", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d <= 5; d++) {
      if (d >= 1 && i === 5) throw new RangeError("x");
      s += +(d >= 3);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f44() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 3; d >= 0; d--) {
      if (d % 2 === 1 && s > 42) break;
      if (d % 2 === 1 && i === 5) throw new RangeError("x");
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c44", f44);
attempt("c45", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 5; d += 2) {
      fs.push(() => d * 2 + s);
      if (d !== 2) grid[jj][kk] = (grid[jj][kk] + d) % 17;
      if (d === 0) d++;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c46", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; ++d) {
      if (d !== 2) grid[jj][kk] = (grid[jj][kk] + d) % 17;
      fs.push(() => d * 2 + s);
      s = s > 1e5 ? s % 1000 : s;
      if (d === 4) s ^= 43;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c47", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 3; d += 2) {
      if (d % 2 === 1) {
        if (2 === d) s += 2;
        else {
          if (d > 0) s -= 4;
          else s += i;
        }
      }
      const x1 =
          kk + (d !== 0 ? (d >= 0 ? (d === 3 ? DY[d] : DY[d]) : d !== 2 ? 0 : -1) : d === 3 ? 2 : d > 1 ? i & 3 : 2),
        y1 =
          jj +
          (d !== 2
            ? d == 3
              ? (d & 1) === 0
                ? DY[d]
                : 1
              : d % 2 === 1
                ? -1
                : 0
            : d % 2 === 1
              ? d % 2 === 1
                ? d
                : -1
              : 2 === d
                ? -1
                : 1);
      if (y1 >= 0 && y1 < 8 && x1 >= 0 && x1 < 8) s += grid[y1][x1];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f48() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 4; d++) {
      if (i === 9 && d > 2) continue outer;
      if (i === 9 && (d & 1) === 0) continue outer;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c48", f48);
function f49() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 3; d++) {
      if (d === 0 && i === 5) throw new RangeError("x");
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c49", f49);
function f50() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 3; d += 1) {
      const x0 = kk + (d === 1 ? (d !== 1 ? 0 : 2 === d ? d : i & 3) : 1),
        y0 = jj + 0;
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
      const x1 =
          kk +
          (d > 0
            ? d >= 2
              ? d >= 0
                ? any[d]
                : 0
              : (d & 1) === 0
                ? 0
                : DY[d]
            : d % 2 === 1
              ? d >= 1
                ? any[d]
                : DY[d]
              : d === 2
                ? DY[d]
                : i & 3),
        y1 = jj + (d === 1 ? (d % 2 === 1 ? (d == 2 ? DX[d] : any[d]) : DY[d]) : i & 3);
      if (y1 >= 0 && y1 < 8 && x1 >= 0 && x1 < 8) s += flat[y1 * 8 + x1];
      const x2 = kk + (d > 3 ? (d < 3 ? (d == 0 ? DX[d] : 1) : d % 2 === 1 ? -1 : 1) : DX[d]),
        y2 = jj + (d !== 1 ? (d === 1 ? (d >= 1 ? DY[d] : 2) : d === 0 ? d : 2) : DX[d]);
      if (y2 >= 0 && y2 < 8 && x2 >= 0 && x2 < 8) s += grid[y2][x2];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c50", f50);
function f51() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = -1; d < 4; d++) {
      if (d > 0) {
        if (d >= 1) s += 2;
        else {
          if (d === 2) s -= 4;
          else s += i;
        }
      }
      s = s > 1e5 ? s % 1000 : s;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c51", f51);
function f52() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 3; d > 0; d--) {
      if (0 === d) s ^= 39;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c52", f52);
function f53() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d <= 4; d++) {
      t += (d & 1) === 0 ? "a" : "bc";
      t += d < 1 ? "a" : "bc";
      if (d < 3) s += DX[d];
      else s -= d > 2 ? 1 : 1 === d ? (d < 4 ? d : 1) : d > 0 ? 2 : i & 3;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c53", f53);
function f54() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (let d = 4; d > 0; d--) {
        s += +(4 === d);
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c54", f54);
function f55() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (let d = 1; d < 5; d++) {
        if (d >= 3) grid[jj][kk] = (grid[jj][kk] + d) % 17;
        if (i === 9 && d >= 1) continue outer;
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c55", f55);
attempt("c56", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (let d = -1; d <= 7; ++d) {
        const x0 = kk + (d !== 6 ? -1 : (d & 1) === 0 ? DX[d] : d === 4 ? -1 : DY[d]),
          y0 = jj + (d > 3 ? (d == 8 ? (d > 7 ? DX[d] : DY[d]) : 2) : 0);
        if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f57() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 4; d++) {
      if (d == 3 && s > 55) break;
      if ((d & 1) === 0 && s > 11) break;
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += d < 3 ? ((d & 1) === 0 ? (d !== 4 ? any[d] : i & 3) : d % 2 === 1 ? d : -1) : any[d];
        case 2:
          s -= 2;
          break;
        case 4:
          s ^= 5;
          break;
        default:
          s += d;
      }
      if (d >= 3) d++;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c57", f57);
function f58() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d <= 2; d += 2) {
      if (d % 2 === 1 && s > 34) break;
      t += d % 2 === 1 ? "a" : "bc";
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c58", f58);
attempt("c59", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = -1; d < 3; d++) {
      fs.push(() => d * 2 + s);
      s +=
        (d == 2 ? -1 : any[d]) *
        (d !== 2
          ? d !== 4
            ? d > 4
              ? d
              : DY[d]
            : 4 === d
              ? -1
              : 1
          : d !== 1
            ? d > 0
              ? d
              : any[d]
            : d === 3
              ? DY[d]
              : -1);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c60", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 8; d += 1) {
      if ((d & 1) === 0) grid[jj][kk] = (grid[jj][kk] + d) % 17;
      if (d == 6 && s > 42) break;
      if (d < 6) s ^= 80;
      t += d !== 2 ? "a" : "bc";
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c61", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d < 5; d++) {
      if (d === 1) s ^= 70;
      s += +(d >= 0);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c62", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; d++) {
      s += any[d] * ((d & 1) === 0 ? (d !== 3 ? d : DY[d]) : 0 === d ? (d < 3 ? d : DY[d]) : d === 4 ? d : DY[d]);
      if (i === 9 && (d & 1) === 0) continue outer;
      const x2 = kk + (d > 1 ? d : d == 1 ? (d == 1 ? DX[d] : -1) : d == 4 ? 2 : 2),
        y2 = jj + 2;
      if (y2 >= 0 && y2 < 8 && x2 >= 0 && x2 < 8) s += flat[y2 * 8 + x2];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f63() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 8; d++) {
      t += d % 2 === 1 ? "a" : "bc";
      s = s > 1e5 ? s % 1000 : s;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c63", f63);
function f64() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d < 5; d++) {
      if (i === 9 && d >= 2) continue outer;
      if (d < 0 && i === 5) throw new RangeError("x");
      if ((d & 1) === 0) s ^= 24;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c64", f64);
function f65() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 3; d++) {
      if (d >= 3) continue;
      if ((d & 1) === 0 && i === 5) throw new RangeError("x");
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c65", f65);
attempt("c66", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 1; d < 5; d++) {
      s = s > 1e5 ? s % 1000 : s;
      if (d % 2 === 1) grid[jj][kk] = (grid[jj][kk] + d) % 17;
      if (d > 1 && i === 5) throw new RangeError("x");
      if (d < 4) s += 1;
      else s -= d < 0 ? (d > 1 ? (d === 4 ? i & 3 : d) : DX[d]) : d >= 1 ? 1 : (d & 1) === 0 ? -1 : -1;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f67() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d < 9; d += 2) {
      if (i === 9 && 0 === d) continue outer;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c67", f67);
attempt("c68", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = -1; d < 3; d += 1) {
      if (d < 4) {
        if (d % 2 === 1) s += 2;
        else {
          if (d == 4) s -= 4;
          else s += i;
        }
      }
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f69() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = -1; d < 4; d += 1) {
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += d < 5 ? (d > 5 ? 2 : DX[d]) : any[d];
        case 2:
          s -= 2;
          break;
        case 4:
          s ^= 5;
          break;
        default:
          s += d;
      }
      s = s > 1e5 ? s % 1000 : s;
      if (d % 2 === 1) s ^= 62;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c69", f69);
attempt("c70", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d <= 4; ++d) {
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s +=
            d === 0
              ? 2 === d
                ? d == 3
                  ? 0
                  : d
                : (d & 1) === 0
                  ? d
                  : -1
              : d % 2 === 1
                ? d % 2 === 1
                  ? 2
                  : d
                : d !== 4
                  ? 1
                  : 2;
        case 2:
          s -= 2;
          break;
        case 7:
          s ^= 5;
          break;
        default:
          s += d;
      }
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c71", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (let d = 0; d < 4; d += 2) {
        s += (d === 3 ? any[d] : 1) * (d == 3 ? 0 : d % 2 === 1 ? (d < 4 ? DX[d] : d) : d > 0 ? 2 : d);
        if (d >= 2) {
          if (d !== 1) s += 2;
          else {
            if (d < 0) s -= 4;
            else s += i;
          }
        }
        if (d % 2 === 1) d++;
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f72() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d <= 5; d++) {
      s += +(d == 2);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c72", f72);
function f73() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = -1; d <= 4; d++) {
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += DX[d];
        case 2:
          s -= 2;
          break;
        case 6:
          s ^= 5;
          break;
        default:
          s += d;
      }
      if (d > 3) grid[jj][kk] = (grid[jj][kk] + d) % 17;
      s += +(d === 2);
      if (d < 5) s ^= 52;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c73", f73);
attempt("c74", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d <= 5; d += 2) {
      if (d === 2) s ^= 25;
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += 0 === d ? DY[d] : DY[d];
        case 2:
          s -= 2;
          break;
        case 7:
          s ^= 5;
          break;
        default:
          s += d;
      }
      if (0 === d) s ^= 56;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f75() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d <= 4; d += 1) {
      if (d == 3) s ^= 22;
      if (i === 9 && d === 2) continue outer;
      if ((d & 1) === 0) s += d % 2 === 1 ? (1 === d ? (d >= 3 ? 0 : DY[d]) : d < 1 ? i & 3 : DY[d]) : any[d];
      else s -= d < 0 ? (d % 2 === 1 ? 0 : d === 2 ? DY[d] : 1) : -1;
      if (d >= 3) continue;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c75", f75);
attempt("c76", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (let d = 0; d < 3; d++) {
        s = s > 1e5 ? s % 1000 : s;
        if (d !== 0) {
          if (d >= 2) s += 2;
          else {
            if (0 === d) s -= 4;
            else s += i;
          }
        }
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c77", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = -1; d < 2; d++) {
      t += 0 === d ? "a" : "bc";
      if (d >= 1 && s > 29) break;
      if (d < 0) continue;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c78", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; d += 1) {
      if (d == 0) {
        if (d !== 4) s += 2;
        else {
          if (2 === d) s -= 4;
          else s += i;
        }
      }
      s +=
        (3 === d ? ((d & 1) === 0 ? (d == 0 ? 2 : any[d]) : d !== 2 ? 2 : 2) : d > 2 ? DY[d] : d < 4 ? 2 : 0) *
        (d % 2 === 1 ? 1 : 1 === d ? (d === 4 ? any[d] : any[d]) : d > 4 ? 0 : i & 3);
      s += +(d !== 3);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c79", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = -1; d < 3; d += 1) {
      if (i === 9 && d == 3) continue outer;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f80() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 2; d > 0; d--) {
      s = s > 1e5 ? s % 1000 : s;
      if ((d & 1) === 0 && s > 33) break;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c80", f80);
function f81() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; d++) {
      fs.push(() => d * 2 + s);
      if (d == 3)
        s +=
          d > 4
            ? d !== 2
              ? d === 3
                ? -1
                : d
              : d !== 3
                ? d
                : DY[d]
            : d < 1
              ? d !== 1
                ? 2
                : any[d]
              : (d & 1) === 0
                ? any[d]
                : -1;
      else
        s -=
          d === 4
            ? d === 2
              ? d > 4
                ? -1
                : 0
              : d !== 0
                ? i & 3
                : d
            : d === 2
              ? d % 2 === 1
                ? -1
                : -1
              : d === 0
                ? d
                : DY[d];
      if (i === 9 && d < 3) continue outer;
      fs.push(() => d * 2 + s);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c81", f81);
attempt("c82", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 1; d < 6; d++) {
      if (d > 1) grid[jj][kk] = (grid[jj][kk] + d) % 17;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f83() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = -1; d < 3; d++) {
      const x0 =
          kk +
          (d % 2 === 1
            ? d % 2 === 1
              ? d === 4
                ? i & 3
                : DY[d]
              : i & 3
            : d !== 2
              ? d > 1
                ? 2
                : any[d]
              : d !== 4
                ? i & 3
                : d),
        y0 =
          jj +
          (d >= 1
            ? d === 1
              ? d == 1
                ? any[d]
                : i & 3
              : 1
            : d % 2 === 1
              ? (d & 1) === 0
                ? 1
                : i & 3
              : d !== 4
                ? DY[d]
                : d);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
      s = s > 1e5 ? s % 1000 : s;
      fs.push(() => d * 2 + s);
      fs.push(() => d * 2 + s);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c83", f83);
function f84() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = -1; d < 3; d += 2) {
      if (d == 0 && i === 5) throw new RangeError("x");
      if (d !== 4 && i === 5) throw new RangeError("x");
      if (i === 9 && d % 2 === 1) continue outer;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c84", f84);
function f85() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 4; d >= 0; d--) {
      if (d > 4) continue;
      if (d % 2 === 1) continue;
      const x2 =
          kk +
          ((d & 1) === 0 ? (d === 0 ? (d === 0 ? DX[d] : 1) : d >= 0 ? d : d) : d === 0 ? (d >= 3 ? DY[d] : 1) : d),
        y2 = jj + ((d & 1) === 0 ? i & 3 : d > 0 ? 2 : d < 4 ? DY[d] : 2);
      if (y2 >= 0 && y2 < 8 && x2 >= 0 && x2 < 8) s += grid[y2][x2];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c85", f85);
attempt("c86", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d <= 8; ++d) {
      s += +(d !== 5);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c87", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (var d = 0; d < 5; d++) {
        s = s > 1e5 ? s % 1000 : s;
        if (i === 9 && 5 === d) continue outer;
        if (d < 1) s += d === 0 ? 1 : 0;
        else
          s -=
            5 === d
              ? d % 2 === 1
                ? d > 3
                  ? any[d]
                  : DX[d]
                : d >= 2
                  ? any[d]
                  : DX[d]
              : (d & 1) === 0
                ? d == 5
                  ? 0
                  : -1
                : d < 5
                  ? d
                  : 2;
        s = s > 1e5 ? s % 1000 : s;
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c88", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d < 6; d += 1) {
      const x0 = kk + ((d & 1) === 0 ? i & 3 : d !== 4 ? (d % 2 === 1 ? 0 : 1) : d % 2 === 1 ? 2 : 1),
        y0 =
          jj +
          (d % 2 === 1
            ? d % 2 === 1
              ? 1 === d
                ? i & 3
                : 1
              : 0 === d
                ? 0
                : any[d]
            : d === 1
              ? d > 2
                ? d
                : 1
              : d < 3
                ? -1
                : -1);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f89() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (let d = 1; d <= 9; ++d) {
        const x0 = kk + DY[d],
          y0 = jj + DY[d];
        if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
        const x1 = kk + 1,
          y1 =
            jj +
            (2 === d
              ? d === 8
                ? d === 1
                  ? 1
                  : d
                : d === 8
                  ? -1
                  : DX[d]
              : 0 === d
                ? d === 0
                  ? 2
                  : any[d]
                : d !== 0
                  ? -1
                  : DX[d]);
        if (y1 >= 0 && y1 < 8 && x1 >= 0 && x1 < 8) s += grid[y1][x1];
        const x2 = kk + d,
          y2 = jj + (d === 0 ? (d === 7 ? (d == 5 ? 1 : -1) : 2) : d !== 0 ? (d >= 6 ? any[d] : 2) : DY[d]);
        if (y2 >= 0 && y2 < 8 && x2 >= 0 && x2 < 8) s += grid[y2][x2];
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c89", f89);
attempt("c90", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (var d = 0; d < 4; ++d) {
        if (1 === d) grid[jj][kk] = (grid[jj][kk] + d) % 17;
        if ((d & 1) === 0) grid[jj][kk] = (grid[jj][kk] + d) % 17;
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c91", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = -1; d <= 4; ++d) {
      t += d === 1 ? "a" : "bc";
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c92", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 4; d += 2) {
      const x0 =
          kk +
          (d === 3
            ? d === 2
              ? (d & 1) === 0
                ? -1
                : DY[d]
              : 1
            : 1 === d
              ? d === 1
                ? 1
                : any[d]
              : d > 2
                ? 0
                : DY[d]),
        y0 = jj + d;
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c93", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 4; d++) {
      fs.push(() => d * 2 + s);
      if (d == 4) s += any[d];
      else
        s -=
          d >= 2
            ? (d & 1) === 0
              ? d >= 4
                ? DX[d]
                : -1
              : d !== 1
                ? DX[d]
                : d
            : d % 2 === 1
              ? 0 === d
                ? 1
                : DX[d]
              : 1;
      fs.push(() => d * 2 + s);
      if (d === 0) s += d === 2 ? (d >= 3 ? (d == 3 ? d : -1) : d) : d === 1 ? (d == 3 ? 1 : 1) : 1;
      else s -= any[d];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f94() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (var d = 0; d <= 8; d++) {
        fs.push(() => d * 2 + s);
        if ((d & 1) === 0) grid[jj][kk] = (grid[jj][kk] + d) % 17;
        t += d >= 0 ? "a" : "bc";
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c94", f94);
attempt("c95", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = -1; d < 3; d++) {
      switch (d) {
        case 0:
          s += 3;
          break;
        case 1:
          s += d === 0 ? (d >= 2 ? (d == 3 ? 0 : -1) : d > 4 ? DY[d] : DY[d]) : i & 3;
        case 2:
          s -= 2;
          break;
        case 4:
          s ^= 5;
          break;
        default:
          s += d;
      }
      const x1 = kk + (2 === d ? (d > 0 ? (0 === d ? 2 : 2) : 1) : d === 3 ? (d === 3 ? 1 : 0) : d !== 0 ? 2 : 0),
        y1 = (jj + i) & 3;
      if (y1 >= 0 && y1 < 8 && x1 >= 0 && x1 < 8) s += flat[y1 * 8 + x1];
      if (d === 3) grid[jj][kk] = (grid[jj][kk] + d) % 17;
      const x3 = kk + -1,
        y3 =
          jj +
          (d == 4 ? (d !== 1 ? (d == 3 ? DX[d] : d) : d < 0 ? DY[d] : DX[d]) : d === 3 ? -1 : (d & 1) === 0 ? -1 : d);
      if (y3 >= 0 && y3 < 8 && x3 >= 0 && x3 < 8) s += flat[y3 * 8 + x3];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f96() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 5; d >= 0; d--) {
      s +=
        (d == 2 ? i & 3 : d < 1 ? (d === 0 ? 2 : d) : -1) *
        (d == 2
          ? d % 2 === 1
            ? 2 === d
              ? 1
              : -1
            : d !== 5
              ? i & 3
              : d
          : d === 5
            ? d !== 3
              ? 0
              : d
            : d >= 4
              ? 1
              : DX[d]);
      s += +(d == 3);
      if (d === 0) grid[jj][kk] = (grid[jj][kk] + d) % 17;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c96", f96);
attempt("c97", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d < 4; ++d) {
      const x0 =
          kk + (d < 1 ? (d > 3 ? any[d] : d === 1 ? 2 : -1) : 2 === d ? (d === 1 ? -1 : d) : 2 === d ? any[d] : 1),
        y0 = jj + (d === 0 ? (d == 2 ? (d === 4 ? DY[d] : 0) : d == 4 ? any[d] : -1) : d >= 1 ? d : d);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += flat[y0 * 8 + x0];
      if (d > 1) continue;
      s +=
        (d !== 4 ? (0 === d ? DY[d] : d > 2 ? DY[d] : 0) : 0) *
        (d % 2 === 1 ? ((d & 1) === 0 ? (d === 3 ? DX[d] : DY[d]) : d == 0 ? DY[d] : any[d]) : d !== 1 ? DX[d] : 2);
      t += d === 0 ? "a" : "bc";
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f98() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (let d = 4; d > 0; d--) {
        if (d == 1 && s > 38) break;
        if (2 === d) grid[jj][kk] = (grid[jj][kk] + d) % 17;
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c98", f98);
attempt("c99", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 8; d > 0; d--) {
      t += d == 5 ? "a" : "bc";
      if (i === 9 && d > 1) continue outer;
      s += +(d !== 5);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c100", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (var d = 0; d < 2; d += 1) {
        if (1 === d)
          s +=
            d < 2
              ? d === 1
                ? d > 0
                  ? 0
                  : DX[d]
                : d == 2
                  ? DX[d]
                  : d
              : d < 0
                ? (d & 1) === 0
                  ? 0
                  : i & 3
                : (d & 1) === 0
                  ? 2
                  : DX[d];
        else
          s -= d > 0 ? (d % 2 === 1 ? (d == 0 ? i & 3 : any[d]) : d === 2 ? d : d) : d < 1 ? (1 === d ? i & 3 : -1) : d;
        s +=
          (d === 0 ? (0 === d ? i & 3 : d >= 1 ? 0 : any[d]) : d >= 2 ? (1 === d ? 0 : -1) : d !== 2 ? DY[d] : -1) *
          ((d & 1) === 0
            ? 0 === d
              ? -1
              : (d & 1) === 0
                ? i & 3
                : DY[d]
            : d == 1
              ? d === 1
                ? i & 3
                : 0
              : (d & 1) === 0
                ? 1
                : DX[d]);
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f101() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d <= 8; d += 2) {
      if (8 === d && s > 2) break;
      if (d === 1) grid[jj][kk] = (grid[jj][kk] + d) % 17;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c101", f101);
attempt("c102", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d <= 4; ++d) {
      if (d % 2 === 1) continue;
      if ((d & 1) === 0) {
        if (d !== 3) s += 2;
        else {
          if (d >= 0) s -= 4;
          else s += i;
        }
      }
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c103", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (var d = 0; d <= 4; ++d) {
      fs.push(() => d * 2 + s);
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c104", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 5; ++d) {
      const x0 =
          kk +
          (d === 0 ? (d !== 0 ? (d % 2 === 1 ? any[d] : d) : d > 2 ? 2 : i & 3) : 3 === d ? i & 3 : 4 === d ? 0 : -1),
        y0 = jj + (d === 4 ? ((d & 1) === 0 ? (d < 1 ? 0 : -1) : -1) : d === 1 ? d : d % 2 === 1 ? 0 : any[d]);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += grid[y0][x0];
      s = s > 1e5 ? s % 1000 : s;
      if (d !== 3 && i === 5) throw new RangeError("x");
      if (d > 4) {
        if (2 === d) s += 2;
        else {
          if (d >= 5) s -= 4;
          else s += i;
        }
      }
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
attempt("c105", () => {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (var d = 1; d <= 9; d += 2) {
        fs.push(() => d * 2 + s);
        t += d === 5 ? "a" : "bc";
        if (i === 9 && d === 4) continue outer;
        if (0 === d && s > 24) break;
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
});
function f106() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let e = -1; e <= 1; e++) {
      if (e === 0) continue;
      for (var d = 0; d <= 5; d += 1) {
        fs.push(() => d * 2 + s);
      }
      s += e;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c106", f106);
function f107() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 4; d > 0; d--) {
      s +=
        i &
        (3 * (d == 4 ? ((d & 1) === 0 ? d : d < 4 ? 2 : d) : 2 === d ? (3 === d ? any[d] : 2) : d === 1 ? 2 : i & 3));
      t += d % 2 === 1 ? "a" : "bc";
      s = s > 1e5 ? s % 1000 : s;
      const x3 =
          kk +
          (d === 2
            ? d === 2
              ? d == 2
                ? d
                : d
              : d === 3
                ? i & 3
                : i & 3
            : 2 === d
              ? d !== 4
                ? i & 3
                : i & 3
              : (d & 1) === 0
                ? d
                : i & 3),
        y3 = jj + d;
      if (y3 >= 0 && y3 < 8 && x3 >= 0 && x3 < 8) s += flat[y3 * 8 + x3];
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c107", f107);
function f108() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 1; d <= 6; ++d) {
      s = s > 1e5 ? s % 1000 : s;
      if (d % 2 === 1) continue;
      if (d === 1) grid[jj][kk] = (grid[jj][kk] + d) % 17;
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c108", f108);
function f109() {
  let s = 0,
    t = "";
  const fs = [];
  outer: for (let i = 0; i < 14; i++) {
    const kk = (i * 5 + 3) % 8,
      jj = (i * 3 + 1) % 8;
    for (let d = 0; d < 4; d++) {
      const x0 =
          kk +
          (d >= 2
            ? d === 1
              ? d === 2
                ? d
                : -1
              : 3 === d
                ? d
                : DY[d]
            : d >= 4
              ? d < 4
                ? DX[d]
                : 0
              : d === 1
                ? 1
                : DX[d]),
        y0 = jj + (3 === d ? (d === 0 ? (d >= 3 ? 2 : 0) : i & 3) : d);
      if (y0 >= 0 && y0 < 8 && x0 >= 0 && x0 < 8) s += flat[y0 * 8 + x0];
      if (d === 2) s += DY[d];
      else
        s -=
          d % 2 === 1
            ? d < 2
              ? d > 3
                ? i & 3
                : 1
              : (d & 1) === 0
                ? 2
                : 2
            : d < 0
              ? d >= 0
                ? d
                : 2
              : d === 3
                ? 1
                : -1;
      t += d < 1 ? "a" : "bc";
      if (d !== 0 && i === 5) throw new RangeError("x");
    }
  }
  for (const f of fs.slice(0, 40)) s += f() % 7;
  return s + " " + t.length + " " + t.slice(-9) + " " + fs.length;
}
attempt("c109", f109);
log.push(String(grid));
let digest = 0;
for (const line of log) for (let i = 0; i < line.length; i++) digest = (Math.imul(digest, 31) + line.charCodeAt(i)) | 0;
if (process.argv[2] === "all") for (const line of log) console.log(line);
console.log(log.length, digest);
for (let i = 0; i < log.length; i += 17) console.log(log[i].slice(0, 160));
