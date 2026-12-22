// Math.min and Math.max beside a constant, an integer, an element and any number: the sign of zero and NaN.
const xs = [0, -0, 1, -1, 2.5, -2.5, 254.9, 255, 256, NaN, Infinity, -Infinity, 3, 5e-324, -5e-324, 1e300];
const floats = new Float64Array(xs),
  small = new Float32Array(xs),
  bytes = new Uint8Array(16);
for (let i = 0; i < 16; i++) bytes[i] = i * 29;
function say(x: number): string {
  return Object.is(x, -0) ? "-0" : String(x);
}
function f0(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(0, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(0, x)) + " ";
  }
  return t + say(s);
}
function f1(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, 0);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, 0)) + " ";
  }
  return t + say(s);
}
function f2(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x * 0, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x * 0, x)) + " ";
  }
  return t + say(s);
}
function f3(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(-0, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(-0, x)) + " ";
  }
  return t + say(s);
}
function f4(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, -0);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, -0)) + " ";
  }
  return t + say(s);
}
function f5(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x * -0, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x * -0, x)) + " ";
  }
  return t + say(s);
}
function f18(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(255, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(255, x)) + " ";
  }
  return t + say(s);
}
function f19(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, 255);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, 255)) + " ";
  }
  return t + say(s);
}
function f20(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x * 255, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x * 255, x)) + " ";
  }
  return t + say(s);
}
function f21(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(NaN, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(NaN, x)) + " ";
  }
  return t + say(s);
}
function f22(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, NaN);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, NaN)) + " ";
  }
  return t + say(s);
}
function f23(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x * NaN, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x * NaN, x)) + " ";
  }
  return t + say(s);
}
function f36(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(i, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(i, x)) + " ";
  }
  return t + say(s);
}
function f37(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, i);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, i)) + " ";
  }
  return t + say(s);
}
function f38(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(i, j);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(i, j)) + " ";
  }
  return t + say(s);
}
function f39(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(v[i]!, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(v[i]!, x)) + " ";
  }
  return t + say(s);
}
function f40(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, v[i]!);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, v[i]!)) + " ";
  }
  return t + say(s);
}
function f41(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(b[i]!, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(b[i]!, x)) + " ";
  }
  return t + say(s);
}
function f42(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, b[i]! - 2);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, b[i]! - 2)) + " ";
  }
  return t + say(s);
}
function f43(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, y);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, y)) + " ";
  }
  return t + say(s);
}
function f44(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(i - j, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(i - j, x)) + " ";
  }
  return t + say(s);
}
function f45(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, -i);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, -i)) + " ";
  }
  return t + say(s);
}
function f46(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, i * j);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, i * j)) + " ";
  }
  return t + say(s);
}
function f47(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(x, (i * j) | 0);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(x, (i * j) | 0)) + " ";
  }
  return t + say(s);
}
function f48(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(0, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(0, x)) + " ";
  }
  return t + say(s);
}
function f49(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, 0);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, 0)) + " ";
  }
  return t + say(s);
}
function f50(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x * 0, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x * 0, x)) + " ";
  }
  return t + say(s);
}
function f51(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(-0, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(-0, x)) + " ";
  }
  return t + say(s);
}
function f52(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, -0);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, -0)) + " ";
  }
  return t + say(s);
}
function f53(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x * -0, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x * -0, x)) + " ";
  }
  return t + say(s);
}
function f66(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(255, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(255, x)) + " ";
  }
  return t + say(s);
}
function f67(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, 255);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, 255)) + " ";
  }
  return t + say(s);
}
function f68(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x * 255, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x * 255, x)) + " ";
  }
  return t + say(s);
}
function f69(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(NaN, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(NaN, x)) + " ";
  }
  return t + say(s);
}
function f70(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, NaN);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, NaN)) + " ";
  }
  return t + say(s);
}
function f71(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x * NaN, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x * NaN, x)) + " ";
  }
  return t + say(s);
}
function f84(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(i, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(i, x)) + " ";
  }
  return t + say(s);
}
function f85(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, i);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, i)) + " ";
  }
  return t + say(s);
}
function f86(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(i, j);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(i, j)) + " ";
  }
  return t + say(s);
}
function f87(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(v[i]!, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(v[i]!, x)) + " ";
  }
  return t + say(s);
}
function f88(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, v[i]!);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, v[i]!)) + " ";
  }
  return t + say(s);
}
function f89(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(b[i]!, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(b[i]!, x)) + " ";
  }
  return t + say(s);
}
function f90(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, b[i]! - 2);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, b[i]! - 2)) + " ";
  }
  return t + say(s);
}
function f91(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, y);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, y)) + " ";
  }
  return t + say(s);
}
function f92(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(i - j, x);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(i - j, x)) + " ";
  }
  return t + say(s);
}
function f93(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, -i);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, -i)) + " ";
  }
  return t + say(s);
}
function f94(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, i * j);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, i * j)) + " ";
  }
  return t + say(s);
}
function f95(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(x, (i * j) | 0);
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(x, (i * j) | 0)) + " ";
  }
  return t + say(s);
}
function f96(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(255, Math.max(0, x));
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(255, Math.max(0, x))) + " ";
  }
  return t + say(s);
}
function f97(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.max(0, Math.min(255, x));
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.max(0, Math.min(255, x))) + " ";
  }
  return t + say(s);
}
function f98(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(i, Math.max(0, x + j));
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(i, Math.max(0, x + j))) + " ";
  }
  return t + say(s);
}
function f99(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(i + 1, Math.max(-0, x));
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(i + 1, Math.max(-0, x))) + " ";
  }
  return t + say(s);
}
function f101(v: Float64Array, w: Float32Array, b: Uint8Array, y: number, j: number): string {
  let t = "",
    s = 0;
  for (let i = 0; i < 16; i++) {
    const x = v[(i * 7) & 15]!;
    const r = Math.min(Math.max(x, 0), Math.max(y, i));
    s += r;
    t += say(r) + " ";
  }
  for (let i = 0; i < 16; i++) {
    const x = w[(i * 5) & 15]!;
    t += say(Math.min(Math.max(x, 0), Math.max(y, i))) + " ";
  }
  return t + say(s);
}
const all = [
  f0,
  f1,
  f2,
  f3,
  f4,
  f5,
  f18,
  f19,
  f20,
  f21,
  f22,
  f23,
  f36,
  f37,
  f38,
  f39,
  f40,
  f41,
  f42,
  f43,
  f44,
  f45,
  f46,
  f47,
  f48,
  f49,
  f50,
  f51,
  f52,
  f53,
  f66,
  f67,
  f68,
  f69,
  f70,
  f71,
  f84,
  f85,
  f86,
  f87,
  f88,
  f89,
  f90,
  f91,
  f92,
  f93,
  f94,
  f95,
  f96,
  f97,
  f98,
  f99,
  f101,
];
for (const f of all) console.log(f(floats, small, bytes, -0, 3), "|", f(floats, small, bytes, 7.5, -2));
export {};
