const out: string[] = [];
let closed = 0;
let moduleSum = 0,
  moduleIndex = 0,
  peek: () => string = () => "";
let box = { sum: 0, at: 0 };
function state(): string {
  return moduleSum + "," + moduleIndex + "," + peek() + "," + box.sum + "," + box.at;
}
const lists: any[] = [[1, 2], new Set([1, 2]), "12"];
class Node2 {
  x = 1;
  y = 0;
  next: Node2 | null = null;
}
function may(x: number, i: number, at: number): number {
  if (i === at) throw new TypeError("may" + x);
  return i & 1;
}
function* steps(n: number): Generator<number> {
  try {
    for (let k = 0; k < n; k++) yield k;
  } finally {
    closed++;
  }
}
function show(l: any): string {
  let r = "";
  for (let k = 0; k < l.length && k < 30; k++) r += (k in l ? (Object.is(l[k], -0) ? "-0" : String(l[k])) : "_") + ",";
  return r;
}
function moveUp(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = a.length - 1; i > 0; i--) {
          if (i === at) throw new Error("at" + i);
          a[i] = a[i - 1]!;
          s += 1;
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function moveDown(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 0; i + 1 < a.length; i++) {
          a[i] = a[i + 1]!;
          if (i === at) throw new Error("at" + i);
          s = i;
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function sum(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 0; i < a.length; i++) {
          s += a[i]! * b[i]!;
          if (i === at) throw new Error("at" + i);
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function add(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 0; i < a.length; i++) {
          a[i] = a[i]! + b[i]!;
          if (i === at) throw new Error("at" + i);
          s ^= i;
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function call(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 1; i < a.length; i++) {
          a[i] = a[i - 1]!;
          s += may(a[i]!, i, at);
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function swap(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 0; i < a.length >> 1; i++) {
          const t = a[i]!;
          a[i] = a[a.length - 1 - i]!;
          if (i === at) throw new Error("at" + i);
          a[a.length - 1 - i] = t;
          s++;
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function field(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 0; i < a.length; i++) {
          o.x += a[i]!;
          if (i === at) o.next!.x++;
          o.y = i;
          s = o.x;
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function nothing(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 0; i < a.length; i++) {
          const c: any = i === at ? null : b;
          s += c[i] - a[i]!;
          a[i] = b[i]!;
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function grow(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 0; i < 9 && i < a.length; i++) {
          a.push(a[i]! + 1);
          if (i === at) throw new Error("at" + i);
          s++;
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function inner(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 0; i < a.length; i++) {
          for (let j = i; j > 0; j--) {
            a[j] = a[j - 1]!;
            s++;
            if (i === at && j === 2) throw new Error("at" + i);
          }
          a[0] = b[i]!;
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function early(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 0; i < a.length; i++) {
          if (i === at + 3) break;
          if (a[i]! > 12) continue;
          a[i] = a[i]! + 1;
          s += a[i]!;
          if (i === at) throw new Error("at" + i);
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function module(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 0; i < a.length; i++) {
          moduleSum += a[i]!;
          moduleIndex = i;
          if (i === at) throw new Error("at" + i);
          a[i] = a[i]! + 1;
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function captured(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        const see = () => i + "/" + s;
        peek = see;
        for (i = 1; i < a.length; i++) {
          s += a[i]!;
          if (i === at) throw new Error("at" + i);
          a[i] = a[i - 1]!;
          if (s < -1e15) out.push(see());
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function record(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        const r = { sum: 0, at: -1 };
        box = r;
        for (i = 0; i < a.length; i++) {
          r.sum += a[i]!;
          r.at = i;
          if (i === at) throw new Error("at" + i);
          a[i] = b[i]!;
        }
        s = r.sum;
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function text(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        for (i = 1; i < a.length; i++) {
          t += a[i]!;
          a[i] = a[i - 1]!;
          if (i === at) throw new Error("at" + i);
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function last(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        let top = -Infinity;
        for (i = 0; i < a.length; i++) {
          if (a[i]! > top) top = a[i]!;
          b[i] = a[i]!;
          if (i === at) throw new Error("at" + i);
        }
        s = top;
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
function whiles(a: number[], b: number[], at: number, turns: number): string {
  let done = 0;
  const o = new Node2();
  for (;;) {
    try {
      {
        let i = -1,
          s = 0,
          t = "";
        i = 0;
        while (i < a.length) {
          const x = a[i]! | 0;
          s += x * 3;
          if (x === at) throw new Error("at" + i);
          i++;
          a[i - 1] = b[i - 1]!;
        }
        out.push(i + " " + s + t);
      }
      break;
    } catch (e: any) {
      if (++done > 2) break;
    }
  }
  return done + " " + show(a) + show(b) + o.x + o.y + state();
}
const mk: Record<string, () => number[]> = {
  ints: () => Array.from({ length: 14 }, (_, k) => (k * 7) % 13),
  doubles: () => Array.from({ length: 14 }, (_, k) => k / 4),
  late: () => Array.from({ length: 14 }, (_, k) => (k === 9 ? 2.5 : k)),
  text: () => Array.from({ length: 14 }, (_, k) => (k === 8 ? ("x" as any) : k)),
  hole: () =>
    (() => {
      const l = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
      delete (l as any)[5];
      return l;
    })(),
  frozen: () => Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9]) as any,
  int32: () => new Int32Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 14, 13]) as any,
  float64: () => Float64Array.from([1, 2.5, 3, 4, 5, 6, 7, 8, 9, 10.25]) as any,
  big: () => Array.from({ length: 14 }, (_, k) => k * 3e8),
  undef: () => Array.from({ length: 12 }, (_, k) => (k === 6 ? (undefined as any) : k)),
  empty: () => [],
  literal: () => [5, 4, 3, 2, 1, 6, 7, 8],
};
for (let turns = 0; turns < 3; turns++)
  for (const kind of Object.keys(mk))
    for (const at of [-9, 0, 1, 4, 8]) {
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("moveUp " + kind + at + " " + moveUp(a, b, at, turns));
      } catch (e: any) {
        out.push("moveUp " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("moveDown " + kind + at + " " + moveDown(a, b, at, turns));
      } catch (e: any) {
        out.push("moveDown " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("sum " + kind + at + " " + sum(a, b, at, turns));
      } catch (e: any) {
        out.push("sum " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("add " + kind + at + " " + add(a, b, at, turns));
      } catch (e: any) {
        out.push("add " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("call " + kind + at + " " + call(a, b, at, turns));
      } catch (e: any) {
        out.push("call " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("swap " + kind + at + " " + swap(a, b, at, turns));
      } catch (e: any) {
        out.push("swap " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("field " + kind + at + " " + field(a, b, at, turns));
      } catch (e: any) {
        out.push("field " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("nothing " + kind + at + " " + nothing(a, b, at, turns));
      } catch (e: any) {
        out.push("nothing " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("grow " + kind + at + " " + grow(a, b, at, turns));
      } catch (e: any) {
        out.push("grow " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("inner " + kind + at + " " + inner(a, b, at, turns));
      } catch (e: any) {
        out.push("inner " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("early " + kind + at + " " + early(a, b, at, turns));
      } catch (e: any) {
        out.push("early " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("module " + kind + at + " " + module(a, b, at, turns));
      } catch (e: any) {
        out.push("module " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("captured " + kind + at + " " + captured(a, b, at, turns));
      } catch (e: any) {
        out.push("captured " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("record " + kind + at + " " + record(a, b, at, turns));
      } catch (e: any) {
        out.push("record " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("text " + kind + at + " " + text(a, b, at, turns));
      } catch (e: any) {
        out.push("text " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("last " + kind + at + " " + last(a, b, at, turns));
      } catch (e: any) {
        out.push("last " + kind + at + " threw " + e.name);
      }
      try {
        const a = mk[kind]!(),
          b = mk["ints"]!();
        out.push("whiles " + kind + at + " " + whiles(a, b, at, turns));
      } catch (e: any) {
        out.push("whiles " + kind + at + " threw " + e.name);
      }
    }
console.log(out.join("\n"));
export {};
