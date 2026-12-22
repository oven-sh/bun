declare const console: any;
const O: any = Object;
interface HasM1 {
  m1(): number;
}
interface Data {
  zz?: number;
}
function describe(d: any): string {
  return d ? [typeof d.value, typeof d.get, typeof d.set, d.writable, d.enumerable, d.configurable].join() : "none";
}
function attempt(name: string, f: () => unknown): void {
  let r: string;
  try {
    r = JSON.stringify(f()) ?? "undefined";
  } catch (e: any) {
    r = "throws " + e.constructor.name;
  }
  console.log(name + ": " + r);
}
class K0 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("call", () => {
  const o = new K0(0);
  const u: any = o;
  const K = K0;
  return u.m1();
});
class K1 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("callWithArgument", () => {
  const o = new K1(1);
  const u: any = o;
  const K = K1;
  return u.m2(5);
});
class K2 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("getter", () => {
  const o = new K2(2);
  const u: any = o;
  const K = K2;
  return u.g;
});
class K3 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("setter", () => {
  const o = new K3(3);
  const u: any = o;
  const K = K3;
  return ((u.s = 9), o.v);
});
class K4 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("has", () => {
  const o = new K4(4);
  const u: any = o;
  const K = K4;
  return "m1" in u;
});
class K5 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("hasNot", () => {
  const o = new K5(5);
  const u: any = o;
  const K = K5;
  return ["zz" in u, u.m1()];
});
class K6 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("readsMissing", () => {
  const o = new K6(6);
  const u: any = o;
  const K = K6;
  return [u.zz, u.m1()];
});
class K7 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("typeOf", () => {
  const o = new K7(7);
  const u: any = o;
  const K = K7;
  return typeof u.m1;
});
class K8 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("optionalCall", () => {
  const o = new K8(8);
  const u: any = o;
  const K = K8;
  return [u.zz?.(), u.m1?.()];
});
class K9 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("constructorIs", () => {
  const o = new K9(9);
  const u: any = o;
  const K = K9;
  return [u.constructor === K, u.constructor.name];
});
class K10 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("names", () => {
  const o = new K10(10);
  const u: any = o;
  const K = K10;
  return O.getOwnPropertyNames(O.getPrototypeOf(u)).join();
});
class K11 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("ownKeys", () => {
  const o = new K11(11);
  const u: any = o;
  const K = K11;
  return Reflect.ownKeys(O.getPrototypeOf(u)).map(String).join();
});
class K12 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("descriptor", () => {
  const o = new K12(12);
  const u: any = o;
  const K = K12;
  return describe(O.getOwnPropertyDescriptor(O.getPrototypeOf(u), "m1"));
});
class K13 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("descriptorOfGetter", () => {
  const o = new K13(13);
  const u: any = o;
  const K = K13;
  return describe(O.getOwnPropertyDescriptor(O.getPrototypeOf(u), "g"));
});
class K14 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("descriptors", () => {
  const o = new K14(14);
  const u: any = o;
  const K = K14;
  return O.keys(O.getOwnPropertyDescriptors(O.getPrototypeOf(u))).join();
});
class K15 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("hasOwnProperty", () => {
  const o = new K15(15);
  const u: any = o;
  const K = K15;
  return [O.getPrototypeOf(u).hasOwnProperty("m1"), O.hasOwn(O.getPrototypeOf(u), "zz"), u.hasOwnProperty("m1")];
});
class K16 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("forIn", () => {
  const o = new K16(16);
  const u: any = o;
  const K = K16;
  return (() => {
    const k = [];
    for (const n in u) k.push(n);
    return k.join();
  })();
});
class K17 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("keysOfPrototype", () => {
  const o = new K17(17);
  const u: any = o;
  const K = K17;
  return O.keys(O.getPrototypeOf(u)).join();
});
class K18 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("stringify", () => {
  const o = new K18(18);
  const u: any = o;
  const K = K18;
  return JSON.stringify(u);
});
class K19 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("template", () => {
  const o = new K19(19);
  const u: any = o;
  const K = K19;
  return `${u}`;
});
class K20 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("toStringCall", () => {
  const o = new K20(20);
  const u: any = o;
  const K = K20;
  return [String(u), u + ""];
});
class K21 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("objectToString", () => {
  const o = new K21(21);
  const u: any = o;
  const K = K21;
  return O.prototype.toString.call(u);
});
class K22 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("entries", () => {
  const o = new K22(22);
  const u: any = o;
  const K = K22;
  return JSON.stringify(O.entries(u));
});
class K23 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("isFrozen", () => {
  const o = new K23(23);
  const u: any = o;
  const K = K23;
  return [O.isFrozen(O.getPrototypeOf(u)), O.isSealed(O.getPrototypeOf(u)), O.isExtensible(O.getPrototypeOf(u))];
});
class K24 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("isExtensible", () => {
  const o = new K24(24);
  const u: any = o;
  const K = K24;
  return Reflect.isExtensible(O.getPrototypeOf(u));
});
class K25 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("storesNew", () => {
  const o = new K25(25);
  const u: any = o;
  const K = K25;
  return ((O.getPrototypeOf(u).zz = 1), u.zz);
});
class K26 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("storesOverMethod", () => {
  const o = new K26(26);
  const u: any = o;
  const K = K26;
  return ((O.getPrototypeOf(u).m1 = 5), typeof u.m1);
});
class K27 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("deletesMethod", () => {
  const o = new K27(27);
  const u: any = o;
  const K = K27;
  return [delete O.getPrototypeOf(u).m1, typeof u.m1];
});
class K28 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("deletesMissing", () => {
  const o = new K28(28);
  const u: any = o;
  const K = K28;
  return [delete O.getPrototypeOf(u).zz, typeof u.m1];
});
class K29 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("definesNew", () => {
  const o = new K29(29);
  const u: any = o;
  const K = K29;
  return (O.defineProperty(O.getPrototypeOf(u), "zz", { value: 1 }), u.zz);
});
class K30 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("definesOverMethod", () => {
  const o = new K30(30);
  const u: any = o;
  const K = K30;
  return (O.defineProperty(O.getPrototypeOf(u), "m1", { value: 1 }), u.m1);
});
class K31 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("reflectDefine", () => {
  const o = new K31(31);
  const u: any = o;
  const K = K31;
  return [Reflect.defineProperty(O.getPrototypeOf(u), "zz", { value: 1 }), u.zz];
});
class K32 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("setsPrototype", () => {
  const o = new K32(32);
  const u: any = o;
  const K = K32;
  return (O.setPrototypeOf(O.getPrototypeOf(u), { zz: 2 }), u.zz);
});
class K33 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("reflectSetPrototype", () => {
  const o = new K33(33);
  const u: any = o;
  const K = K33;
  return [Reflect.setPrototypeOf(O.getPrototypeOf(u), { zz: 2 }), u.zz, u.m1()];
});
class K34 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("samePrototype", () => {
  const o = new K34(34);
  const u: any = o;
  const K = K34;
  return [Reflect.setPrototypeOf(O.getPrototypeOf(u), O.prototype), u.m1()];
});
class K35 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("preventsExtensions", () => {
  const o = new K35(35);
  const u: any = o;
  const K = K35;
  return [O.preventExtensions(O.getPrototypeOf(u)) === O.getPrototypeOf(u), u.m1()];
});
class K36 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("freezes", () => {
  const o = new K36(36);
  const u: any = o;
  const K = K36;
  return [O.isFrozen(O.freeze(O.getPrototypeOf(u))), u.m1()];
});
class K37 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("seals", () => {
  const o = new K37(37);
  const u: any = o;
  const K = K37;
  return [O.isSealed(O.seal(O.getPrototypeOf(u))), u.m1()];
});
class K38 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("storesIndex", () => {
  const o = new K38(38);
  const u: any = o;
  const K = K38;
  return ((O.getPrototypeOf(u)[0] = 1), [u[0], u.m1()]);
});
class K39 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("deletesIndex", () => {
  const o = new K39(39);
  const u: any = o;
  const K = K39;
  return [delete O.getPrototypeOf(u)[0], u.m1()];
});
class K40 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("readsIndex", () => {
  const o = new K40(40);
  const u: any = o;
  const K = K40;
  return [u[0], O.getPrototypeOf(u)[0], u.m1()];
});
class K41 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("assign", () => {
  const o = new K41(41);
  const u: any = o;
  const K = K41;
  return O.keys(O.assign({}, O.getPrototypeOf(u))).join();
});
class K42 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("spread", () => {
  const o = new K42(42);
  const u: any = o;
  const K = K42;
  return O.keys({ ...O.getPrototypeOf(u) }).join();
});
class K43 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("heirReads", () => {
  const o = new K43(43);
  const u: any = o;
  const K = K43;
  return typeof O.create(O.getPrototypeOf(u)).m1;
});
class K44 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("heirCalls", () => {
  const o = new K44(44);
  const u: any = o;
  const K = K44;
  return O.create(O.getPrototypeOf(u)).m2.call(u, 1);
});
class K45 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("heirStoresThroughSetter", () => {
  const o = new K45(45);
  const u: any = o;
  const K = K45;
  return (() => {
    const h = O.create(O.getPrototypeOf(u));
    h.s = 3;
    return O.keys(h).join() + h.v;
  })();
});
class K46 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("heirStoresNew", () => {
  const o = new K46(46);
  const u: any = o;
  const K = K46;
  return (() => {
    const h = O.create(O.getPrototypeOf(u));
    h.zz = 3;
    return O.keys(h).join() + typeof h.m1;
  })();
});
class K47 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("heirStoresOverMethod", () => {
  const o = new K47(47);
  const u: any = o;
  const K = K47;
  return (() => {
    const h = O.create(O.getPrototypeOf(u));
    h.m1 = 3;
    return O.keys(h).join() + h.m1;
  })();
});
class K48 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("instanceOfFirst", () => {
  const o = new K48(48);
  const u: any = o;
  const K = K48;
  return [u instanceof K, u.m1()];
});
class K49 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("isPrototypeOf", () => {
  const o = new K49(49);
  const u: any = o;
  const K = K49;
  return [K.prototype.isPrototypeOf(u), u.m1()];
});
class K50 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("prototypeIs", () => {
  const o = new K50(50);
  const u: any = o;
  const K = K50;
  return O.getPrototypeOf(u) === K.prototype;
});
class K51 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("prototypeOfPrototype", () => {
  const o = new K51(51);
  const u: any = o;
  const K = K51;
  return O.getPrototypeOf(O.getPrototypeOf(u)) === O.prototype;
});
class K52 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("protoAccessor", () => {
  const o = new K52(52);
  const u: any = o;
  const K = K52;
  return [u.__proto__ === K.prototype, u.__proto__.__proto__ === O.prototype];
});
class K53 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("staticCall", () => {
  const o = new K53(53);
  const u: any = o;
  const K = K53;
  return (K as any).st();
});
class K54 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("classAsValue", () => {
  const o = new K54(54);
  const u: any = o;
  const K = K54;
  return (() => {
    const C: any = K;
    return new C(3).m1();
  })();
});
class K55 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("namesOfClass", () => {
  const o = new K55(55);
  const u: any = o;
  const K = K55;
  return O.getOwnPropertyNames(K).join();
});
class K56 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("reflectConstruct", () => {
  const o = new K56(56);
  const u: any = o;
  const K = K56;
  return Reflect.construct(K, [4]).m1();
});
class K57 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("extraProperty", () => {
  const o = new K57(57);
  const u: any = o;
  const K = K57;
  return ((u.extra = 1), [u.extra, O.keys(u).join(), u.m1()]);
});
class K58 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("storeOverMethodOnObject", () => {
  const o = new K58(58);
  const u: any = o;
  const K = K58;
  return ((u.m1 = 5), typeof u.m1);
});
class K59 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("bindsItsMethod", () => {
  const o = new K59(59);
  const u: any = o;
  const K = K59;
  return ((u.m1 = u.m1.bind(u)), u.m1());
});
class K60 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("castOfPrototype", () => {
  const o = new K60(60);
  const u: any = o;
  const K = K60;
  return (() => {
    const p: unknown = O.getPrototypeOf(u);
    const t = p as HasM1;
    return typeof t.m1;
  })();
});
class K61 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("prototypeInATypedPlace", () => {
  const o = new K61(61);
  const u: any = o;
  const K = K61;
  return (() => {
    const t: HasM1 = O.getPrototypeOf(u);
    return typeof t.m1;
  })();
});
class K62 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("prototypeCastToData", () => {
  const o = new K62(62);
  const u: any = o;
  const K = K62;
  return (() => {
    const p: unknown = O.getPrototypeOf(u);
    const t = p as Data;
    return [typeof t.zz, O.getPrototypeOf(u) === t];
  })();
});
class K63 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("reflectGet", () => {
  const o = new K63(63);
  const u: any = o;
  const K = K63;
  return Reflect.get(O.getPrototypeOf(u), "g", u);
});
class K64 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("reflectSet", () => {
  const o = new K64(64);
  const u: any = o;
  const K = K64;
  return [Reflect.set(O.getPrototypeOf(u), "s", 4, u), o.v];
});
class K65 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("reflectHas", () => {
  const o = new K65(65);
  const u: any = o;
  const K = K65;
  return Reflect.has(O.getPrototypeOf(u), "m2");
});
class K66 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
attempt("typedThenUntyped", () => {
  const o = new K66(66);
  const u: any = o;
  const K = K66;
  return [o.m1(), o.g, u.m1()];
});
class B0 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D0 extends B0 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir ownMemberFirst", () => {
  const o = new D0(0);
  const u: any = o;
  const D = D0,
    B = B0;
  return [u.n1(), u.m1(), u.g];
});
class B1 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D1 extends B1 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir inheritedMemberFirst", () => {
  const o = new D1(1);
  const u: any = o;
  const D = D1,
    B = B1;
  return [u.m1(), u.n1()];
});
class B2 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D2 extends B2 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir missingFirst", () => {
  const o = new D2(2);
  const u: any = o;
  const D = D2,
    B = B2;
  return [u.zz, u.n1(), u.m1()];
});
class B3 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D3 extends B3 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir namesOfBoth", () => {
  const o = new D3(3);
  const u: any = o;
  const D = D3,
    B = B3;
  return [
    O.getOwnPropertyNames(O.getPrototypeOf(u)).join(),
    O.getOwnPropertyNames(O.getPrototypeOf(O.getPrototypeOf(u))).join(),
  ];
});
class B4 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D4 extends B4 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir baseLookedAtThroughItsOwnObject", () => {
  const o = new D4(4);
  const u: any = o;
  const D = D4,
    B = B4;
  return [(new B(1) as any).m1(), u.n1(), u.m1()];
});
class B5 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D5 extends B5 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir chain", () => {
  const o = new D5(5);
  const u: any = o;
  const D = D5,
    B = B5;
  return [
    O.getPrototypeOf(u) === D.prototype,
    O.getPrototypeOf(O.getPrototypeOf(u)) === B.prototype,
    O.getPrototypeOf(D) === B,
  ];
});
class B6 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D6 extends B6 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir overridden", () => {
  const o = new D6(6);
  const u: any = o;
  const D = D6,
    B = B6;
  return [u.m2(1), o.m2(1)];
});
class B7 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D7 extends B7 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir superCall", () => {
  const o = new D7(7);
  const u: any = o;
  const D = D7,
    B = B7;
  return [o.viaSuper(), u.viaSuper()];
});
class B8 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D8 extends B8 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir instanceOfBoth", () => {
  const o = new D8(8);
  const u: any = o;
  const D = D8,
    B = B8;
  return [u instanceof D, u instanceof B, u.n1()];
});
class B9 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D9 extends B9 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir setterOfBase", () => {
  const o = new D9(9);
  const u: any = o;
  const D = D9,
    B = B9;
  return ((u.s = 8), o.v);
});
class B10 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D10 extends B10 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir constructorOfHeir", () => {
  const o = new D10(10);
  const u: any = o;
  const D = D10,
    B = B10;
  return [u.constructor === D, u.constructor.name];
});
class B11 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D11 extends B11 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir baseClassAsValueOnly", () => {
  const o = new D11(11);
  const u: any = o;
  const D = D11,
    B = B11;
  return [typeof B, u.n1()];
});
class B12 {
  v = 1;
  constructor(public id: number) {}
  m1(): number {
    return this.id + 1;
  }
  m2(x: number): number {
    return x + this.v;
  }
  get g(): number {
    return this.id * 2;
  }
  set s(n: number) {
    this.v = n;
  }
  toString(): string {
    return "K" + this.id;
  }
  toJSON(): unknown {
    return { id: this.id };
  }
  static st(): number {
    return 7;
  }
}
class D12 extends B12 {
  n1(): number {
    return this.id + 100;
  }
  m2(x: number): number {
    return x + 1000;
  }
  viaSuper(): number {
    return super.m2(1) + super.m1();
  }
}
attempt("heir heirClassAsValueOnly", () => {
  const o = new D12(12);
  const u: any = o;
  const D = D12,
    B = B12;
  return [typeof D, (new B(2) as any).m1()];
});
class I0 {
  constructor(public n: number) {}
  *[Symbol.iterator](): Generator<number> {
    for (let i = 0; i < this.n; i++) yield i;
  }
  [Symbol.toPrimitive](): number {
    return this.n;
  }
  ["com" + "puted"](): number {
    return 5;
  }
  7(): number {
    return 77;
  }
}
attempt("computed names", () => {
  const o = new I0(3);
  const u: any = o;
  return [[...u].join(), +u, u.computed(), u[7]()];
});
class H0 {
  n = 0;
  constructor() {
    this.stop = this.stop.bind(this);
  }
  stop(): number {
    return ++this.n;
  }
}
attempt("binds in the constructor", () => {
  const o = new H0();
  const f = o.stop;
  return [f(), f(), o.n, Object.keys(o).join()];
});
class H1 {
  n = 0;
  constructor() {
    (this as any).extra = 1;
  }
  stop(): number {
    return ++this.n;
  }
}
attempt("an undeclared property in the constructor", () => {
  const o = new H1();
  return [(o as any).extra, o.stop(), Object.keys(o).join()];
});
class E0 {
  constructor(public id: number) {}
  m1(): number {
    return 1;
  }
}
interface Other {
  other: string;
}
attempt("the name of the class in an error", () => {
  const o: unknown = new E0(1);
  try {
    return (o as Other).other.length;
  } catch (e: any) {
    return String(e.message).includes("E0");
  }
});
export {};
