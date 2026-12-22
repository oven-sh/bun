// A few of many objects are passed to a function that stores other names, or are the first of a long array: the many need no room for them.
const N = 50000,
  few = Number(process.env.FEW ?? 3);
function heap(): number {
  Bun.gc(true);
  return process.memoryUsage().heapUsed;
}
const kept: any[][] = [],
  said: string[] = [];
class C {
  a: number;
  constructor(a: number) {
    this.a = a;
  }
}
function fillPassed(o: any, i: number) {
  o.f0 = i;
  o.f1 = i;
  o.f2 = i;
  o.f3 = i;
  o.f4 = i;
  o.f5 = i;
  o.f6 = i;
  o.f7 = i;
  o.f8 = i;
  o.f9 = i;
  o.f10 = i;
  o.f11 = i;
  o.f12 = i;
  o.f13 = i;
  o.f14 = i;
  o.f15 = i;
  o.f16 = i;
  o.f17 = i;
  o.f18 = i;
  o.f19 = i;
  o.f20 = i;
  o.f21 = i;
  o.f22 = i;
  o.f23 = i;
  o.f24 = i;
  o.f25 = i;
  o.f26 = i;
  o.f27 = i;
  o.f28 = i;
  o.f29 = i;
  o.f30 = i;
  o.f31 = i;
  o.f32 = i;
  o.f33 = i;
  o.f34 = i;
  o.f35 = i;
  o.f36 = i;
  o.f37 = i;
  o.f38 = i;
  o.f39 = i;
}
function fillInstance(o: any, i: number) {
  o.f0 = i;
  o.f1 = i;
  o.f2 = i;
  o.f3 = i;
  o.f4 = i;
  o.f5 = i;
  o.f6 = i;
  o.f7 = i;
  o.f8 = i;
  o.f9 = i;
  o.f10 = i;
  o.f11 = i;
  o.f12 = i;
  o.f13 = i;
  o.f14 = i;
  o.f15 = i;
  o.f16 = i;
  o.f17 = i;
  o.f18 = i;
  o.f19 = i;
  o.f20 = i;
  o.f21 = i;
  o.f22 = i;
  o.f23 = i;
  o.f24 = i;
  o.f25 = i;
  o.f26 = i;
  o.f27 = i;
  o.f28 = i;
  o.f29 = i;
  o.f30 = i;
  o.f31 = i;
  o.f32 = i;
  o.f33 = i;
  o.f34 = i;
  o.f35 = i;
  o.f36 = i;
  o.f37 = i;
  o.f38 = i;
  o.f39 = i;
}
function fillBorn(o: any, i: number) {
  o.f0 = i;
  o.f1 = i;
  o.f2 = i;
  o.f3 = i;
  o.f4 = i;
  o.f5 = i;
  o.f6 = i;
  o.f7 = i;
  o.f8 = i;
  o.f9 = i;
  o.f10 = i;
  o.f11 = i;
  o.f12 = i;
  o.f13 = i;
  o.f14 = i;
  o.f15 = i;
  o.f16 = i;
  o.f17 = i;
  o.f18 = i;
  o.f19 = i;
  o.f20 = i;
  o.f21 = i;
  o.f22 = i;
  o.f23 = i;
  o.f24 = i;
  o.f25 = i;
  o.f26 = i;
  o.f27 = i;
  o.f28 = i;
  o.f29 = i;
  o.f30 = i;
  o.f31 = i;
  o.f32 = i;
  o.f33 = i;
  o.f34 = i;
  o.f35 = i;
  o.f36 = i;
  o.f37 = i;
  o.f38 = i;
  o.f39 = i;
  return o;
}
function fillSome(o: any, i: number) {
  o.f0 = i;
  o.f1 = i;
  o.f2 = i;
  o.f3 = i;
  o.f4 = i;
  o.f5 = i;
  o.f6 = i;
  o.f7 = i;
  o.f8 = i;
  o.f9 = i;
  o.f10 = i;
  o.f11 = i;
  o.f12 = i;
  o.f13 = i;
  o.f14 = i;
  o.f15 = i;
  o.f16 = i;
  o.f17 = i;
  o.f18 = i;
  o.f19 = i;
  o.f20 = i;
  o.f21 = i;
  o.f22 = i;
  o.f23 = i;
  o.f24 = i;
  o.f25 = i;
  o.f26 = i;
  o.f27 = i;
  o.f28 = i;
  o.f29 = i;
  o.f30 = i;
  o.f31 = i;
  o.f32 = i;
  o.f33 = i;
  o.f34 = i;
  o.f35 = i;
  o.f36 = i;
  o.f37 = i;
  o.f38 = i;
  o.f39 = i;
}
function fillFirst(list: any[], n: number) {
  for (let i = 0; i < n; i++) {
    const o = list[i];
    o.f0 = i;
    o.f1 = i;
    o.f2 = i;
    o.f3 = i;
    o.f4 = i;
    o.f5 = i;
    o.f6 = i;
    o.f7 = i;
    o.f8 = i;
    o.f9 = i;
    o.f10 = i;
    o.f11 = i;
    o.f12 = i;
    o.f13 = i;
    o.f14 = i;
    o.f15 = i;
    o.f16 = i;
    o.f17 = i;
    o.f18 = i;
    o.f19 = i;
    o.f20 = i;
    o.f21 = i;
    o.f22 = i;
    o.f23 = i;
    o.f24 = i;
    o.f25 = i;
    o.f26 = i;
    o.f27 = i;
    o.f28 = i;
    o.f29 = i;
    o.f30 = i;
    o.f31 = i;
    o.f32 = i;
    o.f33 = i;
    o.f34 = i;
    o.f35 = i;
    o.f36 = i;
    o.f37 = i;
    o.f38 = i;
    o.f39 = i;
  }
}
function fillEvery(list: any[]) {
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    o.f0 = i;
    o.f1 = i;
    o.f2 = i;
    o.f3 = i;
    o.f4 = i;
    o.f5 = i;
    o.f6 = i;
    o.f7 = i;
    o.f8 = i;
    o.f9 = i;
    o.f10 = i;
    o.f11 = i;
    o.f12 = i;
    o.f13 = i;
    o.f14 = i;
    o.f15 = i;
    o.f16 = i;
    o.f17 = i;
    o.f18 = i;
    o.f19 = i;
    o.f20 = i;
    o.f21 = i;
    o.f22 = i;
    o.f23 = i;
    o.f24 = i;
    o.f25 = i;
    o.f26 = i;
    o.f27 = i;
    o.f28 = i;
    o.f29 = i;
    o.f30 = i;
    o.f31 = i;
    o.f32 = i;
    o.f33 = i;
    o.f34 = i;
    o.f35 = i;
    o.f36 = i;
    o.f37 = i;
    o.f38 = i;
    o.f39 = i;
  }
}
function fillRare(list: any[]) {
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (i % 20000 === 1) {
      o.f0 = i;
      o.f1 = i;
      o.f2 = i;
      o.f3 = i;
      o.f4 = i;
      o.f5 = i;
      o.f6 = i;
      o.f7 = i;
      o.f8 = i;
      o.f9 = i;
      o.f10 = i;
      o.f11 = i;
      o.f12 = i;
      o.f13 = i;
      o.f14 = i;
      o.f15 = i;
      o.f16 = i;
      o.f17 = i;
      o.f18 = i;
      o.f19 = i;
      o.f20 = i;
      o.f21 = i;
      o.f22 = i;
      o.f23 = i;
      o.f24 = i;
      o.f25 = i;
      o.f26 = i;
      o.f27 = i;
      o.f28 = i;
      o.f29 = i;
      o.f30 = i;
      o.f31 = i;
      o.f32 = i;
      o.f33 = i;
      o.f34 = i;
      o.f35 = i;
      o.f36 = i;
      o.f37 = i;
      o.f38 = i;
      o.f39 = i;
    }
  }
}
function check(name: string, make: (list: any[]) => void, fill: (list: any[]) => void, isLarge = false) {
  const before = heap(),
    list: any[] = [];
  kept.push(list);
  make(list);
  fill(list);
  if (!isLarge) said.push(name + (heap() - before < 7e6 ? " small" : " large"));
}
check(
  "passed",
  l => {
    for (let i = 0; i < N; i++) l.push({ a: i });
  },
  l => {
    for (let i = 0; i < few; i++) fillPassed(l[i], i);
  },
);
check(
  "instances",
  l => {
    for (let i = 0; i < N; i++) l.push(new C(i));
  },
  l => {
    for (let i = 0; i < few; i++) fillInstance(l[i * 5], i);
  },
);
check(
  "first",
  l => {
    for (let i = 0; i < N; i++) l.push({ c: i });
  },
  l => fillFirst(l, few),
);
check(
  "rare",
  l => {
    for (let i = 0; i < N; i++) l.push({ d: i });
  },
  l => fillRare(l),
);
check(
  "some",
  l => {
    for (let i = 0; i < N; i++) {
      const o = { e: i };
      if (i < few) fillSome(o, i);
      l.push(o);
    }
  },
  () => {},
);
const before = kept.length;
check(
  "born",
  l => {
    for (let i = 0; i < N; i++) l.push(fillBorn({ g: i }, i));
  },
  () => {},
  true,
);
check(
  "every",
  l => {
    for (let i = 0; i < N; i++) l.push({ h: i });
  },
  l => fillEvery(l),
  true,
);
const sum = (list: any[]) => {
  let s = 0;
  for (const o of list) if (o.f39 !== undefined) s += o.f39 + o.f0;
  return s;
};
console.log(
  said.join(),
  kept.map(sum).join(),
  kept.map(l => l.length).join(),
  kept.map(l => Object.keys(l[2]).length).join(),
  before,
);
