// The flow graph. Every value is defined once. "Ghost" values and operands exist for the proofs only and never reach the machine.
import { type Effect, type Pos, show } from "./syntax.ts";

export type Ty = "int" | "word" | "bool" | "v16" | "v32" | "ghost" | "none";
/** What an access can touch: a byte range of a layout, or a kind of buffer. */
export type Place = { family: string; lo: number; hi: number; weak?: boolean };
/** What ends the validity of a reference or a view. */
export type Life = "thread" | "tick" | "gc" | "scope" | "js" | "alloc";
/** The layouts that can describe the same object. */
export const kin = new Map<string, Set<string>>();
/** Where objects have bytes in them. */
export const insides: Place[] = [];
export const overlap = (a: Place, b: Place) =>
  (a.family === b.family || !!kin.get(a.family)?.has(b.family)) && a.lo < b.hi && b.lo < a.hi;
export const M64 = (1n << 64n) - 1n,
  MAXI = (1n << 63n) - 1n,
  MINI = -(1n << 63n),
  MAXPTR = (1n << 56n) - 1n;
export const signed = (v: bigint) => BigInt.asIntN(64, v),
  unsigned = (v: bigint) => BigInt.asUintN(64, v);

let ids = 0;
export const numberFrom = (n = ids) => (ids = n);
export class Val {
  id = ids++;
  block!: Block;
  g: Val[] = [];
  imm = 0n;
  aux: any;
  to?: Val;
  constructor(
    public op: string,
    public ty: Ty,
    public args: Val[],
    public pos: Pos,
  ) {}
  get isConst() {
    return this.op === "const";
  }
}
export type Term =
  | { t: "jmp"; to: Block }
  | { t: "br"; c: Val; a: Block; b: Block; pos: Pos }
  | { t: "switch"; v: Val; cases: [bigint, Block][]; def: Block }
  | { t: "ret"; v?: Val; more?: Val; pos: Pos }
  | { t: "tail"; symbol: string; args: Val[]; pos: Pos; own?: boolean }
  | { t: "trap"; pos: Pos }
  | { t: "none" };
export class Block {
  id = ids++;
  phis: Val[] = [];
  ins: Val[] = [];
  term: Term = { t: "none" };
  preds: Block[] = [];
  cold = false;
  idom?: Block;
  order = -1;
  loop?: Loop;
  weight = 1;
  sealed = false;
  pos?: Pos;
  get succs(): Block[] {
    const t = this.term;
    return t.t === "jmp"
      ? [t.to]
      : t.t === "br"
        ? t.a === t.b
          ? [t.a]
          : [t.a, t.b]
        : t.t === "switch"
          ? [...new Set([...t.cases.map(c => c[1]), t.def])]
          : [];
  }
  get depth() {
    let d = 0;
    for (let l = this.loop; l; l = l.outer) d++;
    return d;
  }
}
export type Loop = { head: Block; blocks: Set<Block>; outer?: Loop; backs: Block[] };
export type FrameObject = { name: string; size: number; align: number; offset?: number; perishes?: boolean };
export type Data = { name: string; bytes: Uint8Array; align: number; relocs?: { at: number; block: Block }[] };
export class Func {
  blocks: Block[] = [];
  params: Val[] = [];
  frames: FrameObject[] = [];
  loops: Loop[] = [];
  reserve = 0;
  dirty = false;
  old = false;
  arm = false;
  backing: string[] = [];
  leadsInto?: Place[];
  throws = false;
  borrows = false;
  told: import("./prove.ts").Told = new Map();
  owners = new Map<Val, Set<Val>>();
  gone = new Map<number, Uint32Array>();
  constructor(
    public name: string,
    public symbol: string,
    public entry: Block,
    public base = symbol,
  ) {}
}
export type CallInfo = { symbol?: string; effect: Effect; writes: Place[]; name: string };

const EFFECTFUL = new Set([
  "keep",
  "store",
  "vstore",
  "putlit",
  "call",
  "sys",
  "jsenter",
  "barrier",
  "assert",
  "assume",
  "pin",
  "unpin",
  "linnew",
  "linuse",
  "linneed",
  "linnone",
  "use",
  "cold",
  "changed",
  "escape",
  "lend",
  "end",
  "hold",
  "fits",
  "calm",
]);
export const GHOST_STATEMENTS = new Set([
  "assert",
  "assume",
  "pin",
  "unpin",
  "linnew",
  "linuse",
  "linneed",
  "linnone",
  "use",
  "cold",
  "changed",
  "escape",
  "lend",
  "end",
  "hold",
  "fits",
  "calm",
]);
export const hasEffect = (v: Val) =>
  EFFECTFUL.has(v.op) && !(v.op === "call" && (v.aux.effect === "pure" || v.aux.effect === "reads"));
export const effectOf = (v: Val): Effect | undefined =>
  v.op === "call" || v.op === "sys" ? v.aux.effect : v.op === "jsenter" ? "js" : undefined;
/** The value the machine holds: narrowing and casts change what is known, not the bits. */
export const same = (v: Val): Val => {
  while (v.op === "narrow" || v.op === "cast") v = v.args[0];
  return v;
};
export const termUses = (t: Term): Val[] =>
  t.t === "br"
    ? [t.c]
    : t.t === "switch"
      ? [t.v]
      : t.t === "ret"
        ? t.more
          ? [t.v!, t.more]
          : t.v
            ? [t.v]
            : []
        : t.t === "tail"
          ? t.args
          : [];

export function retarget(from: Block, old: Block, to: Block) {
  const t = from.term;
  if (t.t === "jmp") t.to = to;
  else if (t.t === "br") {
    if (t.a === old) t.a = to;
    if (t.b === old) t.b = to;
  } else if (t.t === "switch") {
    for (const c of t.cases) if (c[1] === old) c[1] = to;
    if (t.def === old) t.def = to;
  }
}
export function dropEdge(from: Block, to: Block) {
  const k = to.preds.indexOf(from);
  to.preds.splice(k, 1);
  for (const p of to.phis) p.args.splice(k, 1);
}
export function splitEdge(from: Block, to: Block): Block {
  const mid = new Block();
  mid.term = { t: "jmp", to };
  mid.preds = [from];
  mid.cold = from.cold || to.cold;
  mid.pos = from.pos;
  retarget(from, to, mid);
  to.preds[to.preds.indexOf(from)] = mid;
  return mid;
}
export const find = (v: Val): Val => {
  while (v.to) v = v.to;
  return v;
};
/** Applies the replacements recorded in `to`. */
export function resolve(f: Func) {
  for (const b of f.blocks) {
    b.phis = b.phis.filter(v => !v.to);
    b.ins = b.ins.filter(v => !v.to);
    for (const v of [...b.phis, ...b.ins]) {
      v.args = v.args.map(find);
      v.g = v.g.map(find);
    }
    const t = b.term;
    if (t.t === "br") t.c = find(t.c);
    else if (t.t === "switch") t.v = find(t.v);
    else if (t.t === "ret" && t.v) {
      t.v = find(t.v);
      t.more &&= find(t.more);
    } else if (t.t === "tail") t.args = t.args.map(find);
  }
}

/** Reverse postorder with the hot successor first, dominators and loops. Drops what cannot be reached. */
export function analyze(f: Func) {
  const seen = new Set<Block>(),
    post: Block[] = [];
  const stack: [Block, Block[]][] = [];
  const open = (b: Block) => {
    seen.add(b);
    stack.push([b, b.succs.toSorted((x, y) => +x.cold - +y.cold || y.weight - x.weight)]);
  };
  open(f.entry);
  while (stack.length) {
    const [b, rest] = stack.at(-1)!,
      s = rest.pop();
    if (!s) {
      post.push(b);
      stack.pop();
    } else if (!seen.has(s)) open(s);
  }
  f.blocks = post.reverse();
  f.blocks.forEach((b, i) => {
    b.order = i;
    b.idom = undefined;
    b.loop = undefined;
  });
  for (const b of f.blocks) for (const p of [...b.preds]) if (!seen.has(p)) dropEdge(p, b);
  f.entry.idom = f.entry;
  for (let changed = true; changed;) {
    changed = false;
    for (const b of f.blocks) {
      if (b === f.entry) continue;
      let d: Block | undefined;
      for (let p of b.preds) {
        if (!p.idom) continue;
        if (!d) {
          d = p;
          continue;
        }
        while (p !== d) {
          while (p.order > d.order) p = p.idom!;
          while (d.order > p.order) d = d.idom!;
        }
      }
      if (d !== b.idom) {
        b.idom = d;
        changed = true;
      }
    }
  }
  f.entry.idom = undefined;
  f.loops = [];
  for (const h of f.blocks) {
    const backs = h.preds.filter(p => dominates(h, p));
    if (h.preds.some(p => p.order >= h.order && !backs.includes(p))) throw new Error(`irreducible flow in ${f.name}`);
    if (!backs.length) continue;
    const l: Loop = { head: h, blocks: new Set([h]), backs, outer: h.loop },
      work = [...backs];
    while (work.length) {
      const b = work.pop()!;
      if (!l.blocks.has(b)) {
        l.blocks.add(b);
        work.push(...b.preds);
      }
    }
    for (const b of l.blocks) b.loop = l;
    f.loops.push(l);
  }
}
export function dominates(a: Block, b: Block) {
  for (let x: Block | undefined = b; x; x = x.idom) {
    if (x === a) return true;
    if (x.order < a.order) return false;
  }
  return false;
}

/** A block is cold if it says so, if it can only lead to cold blocks, or if it can only be reached from them. */
export function spreadCold(f: Func) {
  for (const b of f.blocks)
    if (b.ins.some(v => v.op === "cold") || (b.term.t === "tail" && !b.term.own) || b.term.t === "trap") b.cold = true;
  for (let changed = true; changed;) {
    changed = false;
    for (const b of f.blocks) {
      if (b.cold || b === f.entry) continue;
      const s = b.succs,
        reached = b.preds.filter(p => !dominates(b, p));
      // A block that did its share of the work before a cold successor is only cold if it has nowhere else to go.
      if ((s.length && s.every(x => x.cold)) || reached.every(p => p.cold)) changed = b.cold = true;
    }
  }
}

export function uses(f: Func, ghosts: boolean): Map<Val, number> {
  const n = new Map<Val, number>(),
    add = (v: Val) => n.set(v, (n.get(v) ?? 0) + 1);
  for (const b of f.blocks) {
    for (const v of [...b.phis, ...b.ins]) {
      v.args.forEach(add);
      if (ghosts) v.g.forEach(add);
    }
    termUses(b.term).forEach(add);
  }
  return n;
}

export function print(f: Func, ghosts = true): string {
  const n = (v: Val) =>
      v.isConst ? (v.ty === "word" && v.imm > 9n ? "0x" + v.imm.toString(16) : `${v.imm}`) : `%${v.id}`,
    out = [`func ${f.name}`];
  const aux = (v: Val) => {
    const a = v.aux;
    if (v.op === "load" || v.op === "store")
      return ` w${a.w} +${v.imm} ${a.name ?? a.place.family}${a.fixed ? " fixed" : ""}`;
    if (v.op === "call" || v.op === "sys") return ` ${a.name} ${a.effect}`;
    if (v.op === "putlit" || v.op === "eqlit") return ` +${v.imm} ${JSON.stringify(a.text)}`;
    if (v.op === "sym") return ` ${a}+${v.imm}`;
    if (v.op === "frame") return ` ${a.name}`;
    if (v.op === "assert") return ` "${a.what}"`;
    if (v.op === "narrow") return ` ${a.name}`;
    if (v.op === "vroot" || v.op === "vslice") return ` ${a.family ?? ""} slack ${a.slack}/${a.spill}`;
    return v.imm ? ` #${v.imm}` : "";
  };
  for (const b of f.blocks) {
    out.push(
      `b${b.id}:${b.cold ? " cold" : ""}${b.loop?.head === b ? " loop" : ""}  <- ${b.preds.map(p => "b" + p.id).join(" ")}`,
    );
    for (const v of [...b.phis, ...b.ins]) {
      if (v.isConst || (!ghosts && (v.ty === "ghost" || GHOST_STATEMENTS.has(v.op)))) continue;
      out.push(
        `  ${v.ty === "none" ? "" : `${n(v)}:${v.ty} = `}${v.op} ${v.args.map(n).join(", ")}${aux(v)}${ghosts && v.g.length ? ` {${v.g.map(n).join(", ")}}` : ""}  ; ${show(v.pos)}`,
      );
    }
    const t = b.term;
    out.push(
      "  " +
        (t.t === "jmp"
          ? `jmp b${t.to.id}`
          : t.t === "br"
            ? `br ${n(t.c)} b${t.a.id} b${t.b.id}`
            : t.t === "switch"
              ? `switch ${n(t.v)} ${t.cases.map(c => `${c[0]}:b${c[1].id}`).join(" ")} else b${t.def.id}`
              : t.t === "ret"
                ? `ret ${t.v ? n(t.v) : ""}`
                : t.t === "tail"
                  ? `tail ${t.symbol} ${t.args.map(n).join(", ")}`
                  : t.t),
    );
  }
  return out.join("\n");
}

// ── What is true of a value wherever it is defined ──
export type Range = [bigint, bigint];
const FULL: Record<string, Range> = { int: [MINI, MAXI], word: [0n, M64], bool: [0n, 1n] };
const width = (x: bigint) => BigInt(x.toString(2).length),
  min = (...a: bigint[]) => a.reduce((x, y) => (x < y ? x : y)),
  max = (...a: bigint[]) => a.reduce((x, y) => (x > y ? x : y));
export function range(v: Val, depth = 0): Range {
  const full = FULL[v.ty] ?? FULL.word,
    r = (k: number) => range(v.args[k], depth + 1),
    clip = (lo: bigint, hi: bigint): Range => [max(lo, full[0]), min(hi, full[1])];
  if (v.isConst) return [v.imm, v.imm];
  if (v.aux?.range) return v.aux.range;
  if (depth > 12) return full;
  switch (v.op) {
    case "load":
      return v.aux.w === 8
        ? full
        : v.aux.signed
          ? [-(1n << BigInt(8 * v.aux.w - 1)), (1n << BigInt(8 * v.aux.w - 1)) - 1n]
          : [0n, (1n << BigInt(8 * v.aux.w)) - 1n];
    case "narrow":
    case "cast": {
      const [lo, hi] = r(0);
      return v.aux?.wraps && (lo < full[0] || hi > full[1]) ? full : clip(lo, hi);
    }
    case "sym":
      return [1n, MAXPTR];
    case "frame":
      return [4096n, MAXPTR];
    case "add": {
      const a = r(0),
        b = r(1);
      return clip(a[0] + b[0], a[1] + b[1]);
    }
    case "sub": {
      const a = r(0),
        b = r(1);
      return clip(a[0] - b[1], a[1] - b[0]);
    }
    case "mul": {
      const a = r(0),
        b = r(1),
        p = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
      return clip(min(...p), max(...p));
    }
    case "and": {
      const a = r(0),
        b = r(1);
      return a[0] >= 0n && b[0] >= 0n
        ? [0n, min(a[1], b[1])]
        : a[0] >= 0n
          ? [0n, a[1]]
          : b[0] >= 0n
            ? [0n, b[1]]
            : full;
    }
    case "or":
    case "xor": {
      const a = r(0),
        b = r(1);
      return a[0] >= 0n && b[0] >= 0n
        ? [v.op === "or" ? max(a[0], b[0]) : 0n, (1n << width(max(a[1], b[1]))) - 1n]
        : full;
    }
    case "shr": {
      const a = r(0),
        b = r(1);
      return a[0] >= 0n && b[0] >= 0n && b[1] < 64n ? [a[0] >> b[1], a[1] >> b[0]] : full;
    }
    case "shl": {
      const a = r(0),
        b = r(1);
      return a[0] >= 0n && b[0] >= 0n && b[1] < 64n && a[1] << b[1] <= full[1] ? [a[0] << b[0], a[1] << b[1]] : full;
    }
    case "bzhi": {
      const a = r(0),
        b = r(1);
      return [0n, b[0] >= 0n && b[1] < 64n ? min(a[1], (1n << b[1]) - 1n) : a[1]];
    }
    case "ctz":
    case "popcnt":
    case "clz": {
      const a = r(0);
      return [0n, v.op === "clz" || (a[0] === 0n && v.op === "ctz") ? 64n : width(a[1]) - (v.op === "ctz" ? 1n : 0n)];
    }
    case "crc":
      return [0n, 0xffffffffn];
    case "sext32":
      return [-(1n << 31n), (1n << 31n) - 1n];
    case "vmask":
    case "stopmask":
    case "vdiffer":
    case "vsame":
      return [0n, (1n << BigInt(v.aux.w)) - 1n];
    case "select": {
      const a = r(1),
        b = r(2);
      return [min(a[0], b[0]), max(a[1], b[1])];
    }
    case "phi": {
      if (depth > 5 || v.block.loop?.head === v.block) return full;
      const all = v.args.map(a => range(a, depth + 3));
      return all.length ? [min(...all.map(a => a[0])), max(...all.map(a => a[1]))] : full;
    }
  }
  return full;
}
/** The bits that are certainly 0 and certainly 1. `learned` has what the branches above say. */
export function bits(v: Val, learned?: Map<Val, Range>, depth = 0): Range {
  v = same(v);
  if (v.isConst) {
    const u = unsigned(v.imm);
    return [M64 ^ u, u];
  }
  if (v.aux?.bits) return v.aux.bits;
  const k = (i: number) => bits(v.args[i], learned, depth + 1),
    [lo, hi] = range(v);
  let zero = lo >= 0n ? M64 ^ ((1n << (hi ? width(hi) : 0n)) - 1n) : 0n,
    one = 0n;
  if (v.op === "frame") zero |= 15n;
  if (v.aux?.aligned) zero |= 7n;
  if (depth < 8) {
    if (v.op === "and") {
      const a = k(0),
        b = k(1);
      zero |= a[0] | b[0];
      one = a[1] & b[1];
    } else if (v.op === "or") {
      const a = k(0),
        b = k(1);
      zero |= a[0] & b[0];
      one = a[1] | b[1];
    } else if (v.op === "xor") {
      const a = k(0),
        b = k(1);
      zero |= (a[0] & b[0]) | (a[1] & b[1]);
      one = (a[0] & b[1]) | (a[1] & b[0]);
    } else if (v.op === "shl" && v.args[1].isConst && unsigned(v.args[1].imm) < 64n) {
      const a = k(0),
        s = v.args[1].imm;
      zero |= ((a[0] << s) | ((1n << s) - 1n)) & M64;
      one = (a[1] << s) & M64;
    } else if (v.op === "shr" && v.args[1].isConst && unsigned(v.args[1].imm) < 64n) {
      const a = k(0),
        s = v.args[1].imm;
      zero |= a[0] >> s;
      one = a[1] >> s;
    } else if (v.op === "select") {
      const a = k(1),
        b = k(2);
      zero |= a[0] & b[0];
      one = a[1] & b[1];
    } else if (v.op === "mul" && v.args[1].isConst && v.args[1].imm > 0n) zero |= (v.args[1].imm & -v.args[1].imm) - 1n;
    else if (v.op === "phi" && depth < 3 && v.block.loop?.head !== v.block && v.args.length) {
      const all = v.args.map(a => bits(a, undefined, depth + 3));
      zero |= all.reduce((x, y) => x & y[0], M64);
      one = all.reduce((x, y) => x & y[1], M64);
    }
  }
  const l = learned?.get(v);
  return l ? [zero | l[0], one | l[1]] : [zero, one];
}
