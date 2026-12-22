// Fields, variables, parameters and results that bit operators fill, beside writers of other numbers: what reads them asks for signs, ranges and fractions.
declare const process: { readonly argv: readonly string[] };
const list: number[] = [1.5, 2, 3, 4],
  objects: unknown[] = [
    {
      valueOf() {
        return -3;
      },
    },
    {
      valueOf() {
        return 4294967295;
      },
    },
  ];
const show = (v: unknown): string => (Object.is(v, -0) ? "-0" : String(v));
function ask(x: number): string {
  return [
    x,
    x * 0,
    -x,
    x % 7,
    1 / x,
    (x * 3 + x * 5) % 64,
    x < 0,
    x === -1,
    list[x] ?? "none",
    list[x & 3],
    x - 1,
    Math.floor(x / 4),
    x * 4294967296,
  ]
    .map(show)
    .join(" ");
}
class P0 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = a & 255;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q0 {
  v = 0;
  set(a: number, b: number) {
    this.v = a & 255;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g0 = 0;
function set0(a: number, b: number) {
  g0 = a & 255;
}
function give0(a: number, b: number): number {
  return a & 255;
}
function all0(a: number, b: number): string {
  const p = new P0(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q0().set(a, b).v);
  set0(a, b);
  const y = g0;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give0(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P1 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = a & 0x80000000;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q1 {
  v = 0;
  set(a: number, b: number) {
    this.v = a & 0x80000000;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g1 = 0;
function set1(a: number, b: number) {
  g1 = a & 0x80000000;
}
function give1(a: number, b: number): number {
  return a & 0x80000000;
}
function all1(a: number, b: number): string {
  const p = new P1(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q1().set(a, b).v);
  set1(a, b);
  const y = g1;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give1(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P2 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = a & -2;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q2 {
  v = 0;
  set(a: number, b: number) {
    this.v = a & -2;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g2 = 0;
function set2(a: number, b: number) {
  g2 = a & -2;
}
function give2(a: number, b: number): number {
  return a & -2;
}
function all2(a: number, b: number): string {
  const p = new P2(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q2().set(a, b).v);
  set2(a, b);
  const y = g2;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give2(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P3 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (a >>> 0) & (b >>> 0);
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q3 {
  v = 0;
  set(a: number, b: number) {
    this.v = (a >>> 0) & (b >>> 0);
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g3 = 0;
function set3(a: number, b: number) {
  g3 = (a >>> 0) & (b >>> 0);
}
function give3(a: number, b: number): number {
  return (a >>> 0) & (b >>> 0);
}
function all3(a: number, b: number): string {
  const p = new P3(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q3().set(a, b).v);
  set3(a, b);
  const y = g3;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give3(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P4 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = a >>> 0;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q4 {
  v = 0;
  set(a: number, b: number) {
    this.v = a >>> 0;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g4 = 0;
function set4(a: number, b: number) {
  g4 = a >>> 0;
}
function give4(a: number, b: number): number {
  return a >>> 0;
}
function all4(a: number, b: number): string {
  const p = new P4(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q4().set(a, b).v);
  set4(a, b);
  const y = g4;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give4(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P5 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = a >>> 1;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q5 {
  v = 0;
  set(a: number, b: number) {
    this.v = a >>> 1;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g5 = 0;
function set5(a: number, b: number) {
  g5 = a >>> 1;
}
function give5(a: number, b: number): number {
  return a >>> 1;
}
function all5(a: number, b: number): string {
  const p = new P5(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q5().set(a, b).v);
  set5(a, b);
  const y = g5;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give5(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P6 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = a >>> 32;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q6 {
  v = 0;
  set(a: number, b: number) {
    this.v = a >>> 32;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g6 = 0;
function set6(a: number, b: number) {
  g6 = a >>> 32;
}
function give6(a: number, b: number): number {
  return a >>> 32;
}
function all6(a: number, b: number): string {
  const p = new P6(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q6().set(a, b).v);
  set6(a, b);
  const y = g6;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give6(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P7 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = a >>> b;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q7 {
  v = 0;
  set(a: number, b: number) {
    this.v = a >>> b;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g7 = 0;
function set7(a: number, b: number) {
  g7 = a >>> b;
}
function give7(a: number, b: number): number {
  return a >>> b;
}
function all7(a: number, b: number): string {
  const p = new P7(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q7().set(a, b).v);
  set7(a, b);
  const y = g7;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give7(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P8 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (a & 15) | (b & 3);
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q8 {
  v = 0;
  set(a: number, b: number) {
    this.v = (a & 15) | (b & 3);
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g8 = 0;
function set8(a: number, b: number) {
  g8 = (a & 15) | (b & 3);
}
function give8(a: number, b: number): number {
  return (a & 15) | (b & 3);
}
function all8(a: number, b: number): string {
  const p = new P8(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q8().set(a, b).v);
  set8(a, b);
  const y = g8;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give8(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P9 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (a & 15) | -64;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q9 {
  v = 0;
  set(a: number, b: number) {
    this.v = (a & 15) | -64;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g9 = 0;
function set9(a: number, b: number) {
  g9 = (a & 15) | -64;
}
function give9(a: number, b: number): number {
  return (a & 15) | -64;
}
function all9(a: number, b: number): string {
  const p = new P9(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q9().set(a, b).v);
  set9(a, b);
  const y = g9;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give9(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P10 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (a >>> 1) | (b >>> 0);
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q10 {
  v = 0;
  set(a: number, b: number) {
    this.v = (a >>> 1) | (b >>> 0);
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g10 = 0;
function set10(a: number, b: number) {
  g10 = (a >>> 1) | (b >>> 0);
}
function give10(a: number, b: number): number {
  return (a >>> 1) | (b >>> 0);
}
function all10(a: number, b: number): string {
  const p = new P10(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q10().set(a, b).v);
  set10(a, b);
  const y = g10;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give10(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P11 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (a & 255) ^ -1;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q11 {
  v = 0;
  set(a: number, b: number) {
    this.v = (a & 255) ^ -1;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g11 = 0;
function set11(a: number, b: number) {
  g11 = (a & 255) ^ -1;
}
function give11(a: number, b: number): number {
  return (a & 255) ^ -1;
}
function all11(a: number, b: number): string {
  const p = new P11(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q11().set(a, b).v);
  set11(a, b);
  const y = g11;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give11(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P12 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (a >>> 0) ^ (b & 7);
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q12 {
  v = 0;
  set(a: number, b: number) {
    this.v = (a >>> 0) ^ (b & 7);
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g12 = 0;
function set12(a: number, b: number) {
  g12 = (a >>> 0) ^ (b & 7);
}
function give12(a: number, b: number): number {
  return (a >>> 0) ^ (b & 7);
}
function all12(a: number, b: number): string {
  const p = new P12(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q12().set(a, b).v);
  set12(a, b);
  const y = g12;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give12(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P13 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (a & 255) >> 2;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q13 {
  v = 0;
  set(a: number, b: number) {
    this.v = (a & 255) >> 2;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g13 = 0;
function set13(a: number, b: number) {
  g13 = (a & 255) >> 2;
}
function give13(a: number, b: number): number {
  return (a & 255) >> 2;
}
function all13(a: number, b: number): string {
  const p = new P13(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q13().set(a, b).v);
  set13(a, b);
  const y = g13;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give13(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P14 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (a >>> 0) >> 1;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q14 {
  v = 0;
  set(a: number, b: number) {
    this.v = (a >>> 0) >> 1;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g14 = 0;
function set14(a: number, b: number) {
  g14 = (a >>> 0) >> 1;
}
function give14(a: number, b: number): number {
  return (a >>> 0) >> 1;
}
function all14(a: number, b: number): string {
  const p = new P14(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q14().set(a, b).v);
  set14(a, b);
  const y = g14;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give14(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P15 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (a & 255) << b;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q15 {
  v = 0;
  set(a: number, b: number) {
    this.v = (a & 255) << b;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g15 = 0;
function set15(a: number, b: number) {
  g15 = (a & 255) << b;
}
function give15(a: number, b: number): number {
  return (a & 255) << b;
}
function all15(a: number, b: number): string {
  const p = new P15(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q15().set(a, b).v);
  set15(a, b);
  const y = g15;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give15(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P16 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = ((a & 255) * 3 + (b & 7)) % 64;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q16 {
  v = 0;
  set(a: number, b: number) {
    this.v = ((a & 255) * 3 + (b & 7)) % 64;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g16 = 0;
function set16(a: number, b: number) {
  g16 = ((a & 255) * 3 + (b & 7)) % 64;
}
function give16(a: number, b: number): number {
  return ((a & 255) * 3 + (b & 7)) % 64;
}
function all16(a: number, b: number): string {
  const p = new P16(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q16().set(a, b).v);
  set16(a, b);
  const y = g16;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give16(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P17 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (objects[b & 1] as any) & 255;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q17 {
  v = 0;
  set(a: number, b: number) {
    this.v = (objects[b & 1] as any) & 255;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g17 = 0;
function set17(a: number, b: number) {
  g17 = (objects[b & 1] as any) & 255;
}
function give17(a: number, b: number): number {
  return (objects[b & 1] as any) & 255;
}
function all17(a: number, b: number): string {
  const p = new P17(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q17().set(a, b).v);
  set17(a, b);
  const y = g17;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give17(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P18 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = (objects[b & 1] as any) >>> 1;
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q18 {
  v = 0;
  set(a: number, b: number) {
    this.v = (objects[b & 1] as any) >>> 1;
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g18 = 0;
function set18(a: number, b: number) {
  g18 = (objects[b & 1] as any) >>> 1;
}
function give18(a: number, b: number): number {
  return (objects[b & 1] as any) >>> 1;
}
function all18(a: number, b: number): string {
  const p = new P18(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q18().set(a, b).v);
  set18(a, b);
  const y = g18;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give18(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
class P19 {
  v: number;
  w = 0;
  constructor(a: number, b: number) {
    this.v = -(a & 255);
  }
  spoil(n: number) {
    this.w = n;
  }
}
class Q19 {
  v = 0;
  set(a: number, b: number) {
    this.v = -(a & 255);
    if (b === 3) this.v = a / 2;
    return this;
  }
}
let g19 = 0;
function set19(a: number, b: number) {
  g19 = -(a & 255);
}
function give19(a: number, b: number): number {
  return -(a & 255);
}
function all19(a: number, b: number): string {
  const p = new P19(a, b);
  const x = p.v;
  let s = [x, x * 0, -x, x % 7, 1 / x, (x * 3 + x * 5) % 64, x < 0, x === -1, list[x] ?? "none", x - 1]
    .map(show)
    .join(" ");
  if (b === 5) Reflect.set(p, "v", a);
  s += " " + show(p.v * 0) + ask(new Q19().set(a, b).v);
  set19(a, b);
  const y = g19;
  s += [y, y * 0, -y, y % 7, y < 0, list[y & 3]].map(show).join(" ");
  const z = give19(a, b);
  return s + [z, z * 0, -z, (z * 3 + z * 5) % 64, z < 0, z - 1].map(show).join(" ");
}
const numbers: number[] = JSON.parse(process.argv[2] ?? "null") ?? [0, 5, -7, 2.5, 2147483648, 4294967295, 1e300];
numbers.push(-0, NaN);
for (const f of [
  all0,
  all1,
  all2,
  all3,
  all4,
  all5,
  all6,
  all7,
  all8,
  all9,
  all10,
  all11,
  all12,
  all13,
  all14,
  all15,
  all16,
  all17,
  all18,
  all19,
])
  for (const a of numbers) for (const b of [0, 3, 5, -5, 4294967295]) console.log(f(a, b));
