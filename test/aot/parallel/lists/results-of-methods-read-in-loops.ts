// Results of list methods that are made outside loops and read inside them: they are changed, replaced, given members of their own or another prototype while the loop runs.
const told = (v: unknown): string =>
  Object.is(v, -0)
    ? "-0"
    : Array.isArray(v)
      ? "[" + Array.from({ length: v.length }, (_, i) => (i in v ? told(v[i]) : "_")).join() + "]"
      : typeof v === "object" && v
        ? "{" +
          Object.entries(v)
            .map(([k, w]) => k + ":" + told(w))
            .join() +
          "}"
        : typeof v === "string"
          ? JSON.stringify(v)
          : typeof v === "function"
            ? "f"
            : String(v);
const out: string[] = [];
const say = (name: string, f: () => unknown) => {
  let r: string;
  try {
    r = told(f());
  } catch (e) {
    r = (e as Error).constructor.name + ": " + (e as Error).message;
  }
  out.push(name + " " + r);
};
const base = [...Array(9).keys()],
  words = "the cat and the dog saw a bird".split(" ");
class List extends Array<number> {
  get last() {
    return this[this.length - 1];
  }
}
let kept: any;
function objects(n: number) {
  const o = base.map(v => ({ v }));
  let s = 0;
  for (let i = 0; i < n; i++) {
    const r = o.filter(x => x.v > i % 9);
    s += r.length;
    kept = r;
  }
  return s;
}
function texts(n: number) {
  const t = words.map(w => w.toUpperCase());
  let s = 0;
  for (let i = 0; i < n; i++) {
    s += t.filter(w => w.length === (i & 3)).length + t[i % 8].length + t.length;
  }
  return s;
}
function chained(n: number) {
  const o = base
    .filter(v => v & 1)
    .map(v => v * 2)
    .concat([7]);
  let s = 0;
  for (let i = 0; i < n; i++) s += o[i % 5] + o.indexOf(i % 9) + o.length;
  return s;
}
function sorted(n: number) {
  const o = words.map(w => w).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    p = base.toSorted((a, b) => b - a),
    q = words.flatMap(w => w.split(""));
  let s = "";
  for (let i = 0; i < n; i++) s = o[i % 8] + p[i % 9] + q[i % q.length] + o.length;
  return s;
}
function outOfRange(n: number) {
  const o = base.map(v => v + 0.5);
  let s = "";
  for (let i = 0; i < n; i++) s = told(o[i]) + told(o[-1]) + told((o as any)["x"]) + o.length;
  return s;
}
function changed(n: number) {
  const o: any[] = base.map(v => v);
  let s = "";
  for (let i = 0; i < n; i++) {
    s = told(o[i % 12]) + o.length;
    if (i === 5) o[2] = "s";
    if (i === 8) o.push({ i });
    if (i === 11) o.length = 3;
    if (i === 14) delete o[1];
    if (i === 17) o[20] = 0.5;
    if (i === 20) Object.freeze(o);
    if (i < 24) out.push(s);
  }
  return s;
}
function ownMember(n: number) {
  const o: any = base.map(v => v);
  let s = "";
  for (let i = 0; i < n; i++) {
    if (i === 10) o.filter = () => ["own"];
    if (i === 15) o.map = 5;
    try {
      s = told(o.filter((x: number) => x > 6)) + told(o.map((x: number) => x + 1).length);
    } catch (e) {
      s = (e as Error).message;
    }
    if (i > 8 && i < 18) out.push(s);
  }
  return s;
}
function otherPrototype(n: number) {
  const o: any = base.map(v => v);
  let s = "";
  for (let i = 0; i < n; i++) {
    if (i === 12) Object.setPrototypeOf(o, List.prototype);
    if (i === 16) Object.setPrototypeOf(o, null);
    try {
      s = told(o.last) + o.length + told(o[3]) + o.filter((x: number) => x > 6).constructor.name;
    } catch (e) {
      s = (e as Error).constructor.name;
    }
    if (i > 10 && i < 20) out.push(s);
  }
  return s;
}
function heirs(n: number) {
  const l = List.from([3, 1, 2]) as List,
    o = l.map(x => x * 2) as List,
    p = l.filter(x => x > 1) as List;
  let s = "";
  for (let i = 0; i < n; i++) s = o.last + o.constructor.name + p.length + p.constructor.name + told(o[i % 4]);
  return s;
}
function species(n: number) {
  const l: any = [1, 2, 3];
  l.constructor = {
    [Symbol.species]: function (k: number) {
      return { k, odd: true, length: k };
    },
  };
  const o = l.map((x: number) => x + 1);
  let s = "";
  for (let i = 0; i < n; i++) s = told(o.odd) + told(o[0]) + told(o.length) + Array.isArray(o);
  return s;
}
function likes(n: number) {
  const o = Array.prototype.map.call({ length: 3, 0: "a", 2: "c" }, x => x + "!") as string[],
    p = Array.prototype.filter.call("text", x => x !== "e") as string[];
  let s = "";
  for (let i = 0; i < n; i++) s = told(o[i % 4]) + o.length + p.join("") + p[i % 4];
  return s;
}
function replaced(n: number) {
  let o: any = base.map(v => v);
  let s = "";
  for (let i = 0; i < n; i++) {
    if (i === 7) o = new Set(o);
    if (i === 9) o = { length: 4, 0: "z" };
    if (i === 12) o = "text";
    if (i === 15) o = base.filter(v => v > 4);
    s = told(o.length) + told(o[0]) + told(o.size);
    if (i < 18) out.push(s);
  }
  return s;
}
function captured(n: number) {
  const o = base.map(v => [v, v * 2]);
  const f = (i: number) => o[i % 9][1];
  let s = 0;
  for (let i = 0; i < n; i++) {
    s += f(i) + o[i % 9].length;
    if (i === 30) (o as any)[2] = ["x", 5];
  }
  return s;
}
function indexed(n: number) {
  const rows = words.map((w, k) => ({ w, k, l: w.split("") }));
  let s = "";
  for (let i = 0; i < n; i++)
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      s = r.w + r.k + r.l.length;
      if (i === 20 && k === 3) (rows as any)[4] = { w: 5, k: "q", l: "four" };
    }
  return s;
}
function nullish(n: number) {
  const o = (n > 100 ? null : base.map(v => v)) as number[],
    p = n > 5 ? base.filter(v => v > 7) : undefined;
  let s = 0;
  for (let i = 0; i < n; i++) s += (o?.[i % 9] ?? 1) + (p?.length ?? 0);
  return s;
}
function thrown(n: number) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    try {
      const o = base.map(v => {
        if (v === i % 12) throw v;
        return v;
      });
      for (let k = 0; k < o.length; k++) s += o[k];
    } catch (e) {
      s += 1000;
    }
  }
  return s;
}
for (let round = 0; round < 2; round++)
  for (const f of [
    objects,
    texts,
    chained,
    sorted,
    outOfRange,
    changed,
    ownMember,
    otherPrototype,
    heirs,
    species,
    likes,
    replaced,
    captured,
    indexed,
    nullish,
    thrown,
  ])
    say(f.name, () => f(40));
for (const line of out) console.log(line);
export {};
