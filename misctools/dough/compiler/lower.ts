// Syntax tree to flow graph. Checks the types on the way. Every function is inlined into the entry point that reaches it.
import {
  Block,
  type CallInfo,
  type Data,
  effectOf,
  find,
  type FrameObject,
  Func,
  MAXPTR,
  type Place,
  type Range,
  resolve,
  same,
  signed,
  type Ty,
  unsigned,
  Val,
} from "./ir.ts";
import type { Idle, Seen } from "./idle.ts";
import { type Program, SIZES } from "./program.ts";
import { scanPlan } from "./plans.ts";
import {
  type Arm,
  BUILT_IN,
  CompileError,
  type Effect,
  type Expr,
  type Field,
  type Fn,
  type Foreign,
  type Init,
  type Layout,
  type Param,
  type Pattern,
  type Pos,
  type State,
  type Stmt,
  type Type,
  siteOf,
} from "./syntax.ts";

type RefT = { k: "ref"; layout: Layout; state?: State; optional: boolean; lasting?: boolean; frozen?: boolean };
type BytesT = {
  k: "bytes";
  mut: boolean;
  slack: number;
  spill: number;
  optional: boolean;
  text: boolean;
  values?: boolean;
  lead?: number;
  of?: Layout;
  scale?: number;
  blank?: boolean;
};
type T =
  | RefT
  | BytesT
  | { k: "int"; range?: Range; enumName?: string }
  | { k: "tagged" | "linear"; name: string; lasting?: boolean }
  | { k: "record"; name: string; fields: [string, T][]; owned?: boolean }
  | { k: "vec"; w: number }
  | { k: "mark"; name: string }
  | { k: "word" | "bool" | "chars" | "lit" | "none" | "unit" | "never" | "decl" | "array" | "stack" };
type CV = {
  t: T;
  v?: Val;
  ptr?: Val;
  len?: Val;
  view?: Val;
  fields?: Map<string, CV>;
  set?: Uint8Array;
  text?: string;
  decl?: any;
  owner?: Layout;
  base?: CV;
  sp?: Var;
  index?: Val;
};
type Var = { key: string; t: T };
type Env = { names: Map<string, CV | Var>; up?: Env };
type Target = { block: Block; depth: number; value?: Var };
type Scope = { cleanup: () => void; exits: Map<Target, Block> };
type Cursor = { view: CV; cur: Var; t: BytesT; mark: T };
type Activation = {
  fn: Fn;
  ret: Target;
  fail?: Target;
  loops: { label?: string; brk: Target; cont?: Target }[];
  via?: Pos;
  folded?: boolean;
};

const INT: T = { k: "int" },
  WORD: T = { k: "word" },
  BOOL: T = { k: "bool" },
  UNIT: CV = { t: { k: "unit" } },
  NEVER: CV = { t: { k: "never" } };
const bytesOf = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));
const le = (b: Uint8Array) => b.reduceRight((a, x) => (a << 8n) | BigInt(x), 0n);

/** What a caller has to know of a function that is not inlined. */
export type Summary = {
  hears?: boolean;
  throws?: boolean;
  asks?: boolean;
  leadsInto?: Place[];
  effect: Effect;
  writes: Place[];
  families: string[];
  dirty: boolean;
};
export function lower(
  p: Program,
  entry: Fn,
  data: Map<string, Data>,
  summaryOf: (fn: Fn, pos: Pos) => Summary,
  idles?: Map<number, Idle>,
  opened?: Set<string>,
): Func {
  const f = new Func(entry.name, entry.entry!.symbol, new Block());
  let cur: Block | null = f.entry,
    env: Env = { names: new Map() },
    act: Activation,
    input: Cursor | undefined,
    output: Cursor | undefined,
    serial = 0;
  let contract = false;
  const promise = (e: Expr) => {
    const old = contract;
    contract = true;
    try {
      return scalar(e, BOOL);
    } finally {
      contract = old;
    }
  };
  const scopes: Scope[] = [],
    all: Block[] = [f.entry],
    active: Fn[] = [];
  const err = (pos: Pos, m: string, rule = "type"): never => {
    throw new CompileError(at(pos), m, rule);
  };
  const at = (pos: Pos): Pos => (act?.via ? { ...pos, via: act.via } : pos);

  // ── Values ──
  function emit(op: string, ty: Ty, args: Val[], pos: Pos, more: Partial<Val> = {}): Val {
    const v = Object.assign(new Val(op, ty, args, at(pos)), more);
    if (contract && (/store|^(sys|jsenter|lin\w+|frame|changed)$/.test(op) || op === "call"))
      err(pos, "What is required or ensured only looks", "requires");
    if (!cur) err(pos, "This is never reached", "total");
    v.block = cur!;
    cur!.ins.push(v);
    return v;
  }
  const konst = (n: bigint | number, pos: Pos, ty: Ty = "int") =>
    (ty === "int" && signed(BigInt(n)) !== BigInt(n) && err(pos, "This is too large a number", "range")) ||
    emit("const", ty, [], pos, { imm: ty === "word" ? unsigned(BigInt(n)) : BigInt(n) });
  const int = (v: Val, t: T = INT): CV => ({ t, v }),
    add = (a: Val, b: Val, pos: Pos) => emit("add", "int", [a, b], pos),
    plus = (a: Val, n: number | bigint, pos: Pos) => (n ? add(a, konst(n, pos), pos) : a);
  /** What is computed exactly has to fit, whatever becomes of the result. */
  const exactly = (op: string, ty: Ty, args: Val[], pos: Pos) => {
    emit("fits", "none", [], pos, { g: args, aux: { fits: op } });
    return emit(op, ty, args, pos);
  };
  const cmp = (op: string, a: Val, b: Val, pos: Pos) => emit(op, "bool", [a, b], pos);
  const need = (c: Val, pos: Pos, what: string, rule = "range") =>
    emit("assert", "none", [], pos, { g: [c], aux: { what, rule } });
  const trust = (c: Val, pos: Pos, ...because: Val[]) => emit("assume", "none", [], pos, { g: [c, ...because] });
  const block = (pos?: Pos) => {
    const b = new Block();
    b.pos = pos && at(pos);
    all.push(b);
    return b;
  };
  const jump = (to: Block) => {
    if (!cur) return;
    cur.term = { t: "jmp", to };
    to.preds.push(cur);
    cur = null;
  };
  function branch(c: Val, a: Block, b: Block, pos: Pos) {
    if (c.isConst) {
      act.folded = true;
      return jump(c.imm ? a : b);
    }
    cur!.term = { t: "br", c, a, b, pos: at(pos) };
    a.preds.push(cur!);
    b.preds.push(cur!);
    cur = null;
  }
  const enter = (b: Block) => {
    seal(b);
    cur = b.preds.length ? b : null;
  };

  // ── Variables (Braun et al.) ──
  const defs = new Map<string, Map<Block, Val>>(),
    kinds = new Map<string, { ty: Ty; t: T }>(),
    open = new Map<Block, [string, Val][]>();
  const write = (key: string, b: Block, v: Val) => (defs.get(key) ?? defs.set(key, new Map()).get(key)!).set(b, v);
  function read(key: string, b: Block, pos: Pos): Val {
    const d = defs.get(key)?.get(b);
    if (d) return find(d);
    if (b.sealed && b.preds.length === 1) {
      const v = read(key, b.preds[0], pos);
      write(key, b, v);
      return v;
    }
    if (b.sealed && !b.preds.length) err(pos, "This has no value yet");
    const { ty, t } = kinds.get(key)!,
      phi = Object.assign(new Val("phi", ty, [], at(pos)), { key });
    phi.block = b;
    b.phis.push(phi);
    write(key, b, phi);
    if (t.k === "ref") phi.aux = { ref: t };
    if (t.k === "int" && t.range) phi.aux = { range: t.range };
    if (key.endsWith(".view")) {
      phi.aux = { ...(t as BytesT), view: true };
      phi.g = [read(key.replace(/view$/, "ptr"), b, pos), read(key.replace(/view$/, "len"), b, pos)];
    }
    if (!b.sealed) {
      (open.get(b) ?? open.set(b, []).get(b)!).push([key, phi]);
      return phi;
    }
    return complete(key, phi);
  }
  function complete(key: string, phi: Val): Val {
    phi.args = phi.block.preds.map(q => read(key, q, phi.pos));
    const others = new Set(phi.args.map(find).filter(a => a !== phi));
    if (others.size === 1) phi.to = [...others][0];
    return find(phi);
  }
  function seal(b: Block) {
    if (b.sealed) return;
    const todo = open.get(b) ?? [];
    b.sealed = true;
    if (b.preds.length) for (const [k, phi] of todo) complete(k, phi);
  }
  const opening = new Set<object>();
  const tyOf = (t: T): Ty =>
    t.k === "int" || t.k === "ref" || t.k === "mark"
      ? "int"
      : t.k === "bool"
        ? "bool"
        : t.k === "vec"
          ? t.w === 16
            ? "v16"
            : "v32"
          : t.k === "linear"
            ? "ghost"
            : "word";
  function declare(t: T, key = `v${serial++}`): Var {
    if (t.k === "bytes")
      for (const leaf of ["ptr", "len", "view"])
        kinds.set(`${key}.${leaf}`, { ty: leaf === "view" ? "ghost" : "int", t });
    else if (t.k === "record") for (const [n, ft] of t.fields) declare(ft, `${key}:${n}`);
    else kinds.set(key, { ty: tyOf(t), t });
    return { key, t };
  }
  function setVar(v: Var, c: CV, pos: Pos) {
    if (!cur || v.t.k === "unit") return;
    c = coerce(c, v.t, pos, true);
    if (v.t.k === "bytes") {
      write(`${v.key}.ptr`, cur, c.ptr!);
      write(`${v.key}.len`, cur, c.len!);
      write(`${v.key}.view`, cur, c.view!);
    } else if (v.t.k === "record")
      for (const [n, ft] of v.t.fields) setVar({ key: `${v.key}:${n}`, t: ft }, c.fields!.get(n)!, pos);
    else write(v.key, cur, c.v!);
  }
  function getVar(v: Var, pos: Pos): CV {
    if (v.t.k === "unit") return UNIT;
    if (v.t.k === "bytes")
      return {
        t: v.t,
        ptr: read(`${v.key}.ptr`, cur!, pos),
        len: read(`${v.key}.len`, cur!, pos),
        view: read(`${v.key}.view`, cur!, pos),
      };
    if (v.t.k === "record")
      return {
        t: v.t,
        fields: new Map(v.t.fields.map(([n, ft]) => [n, getVar({ key: `${v.key}:${n}`, t: ft }, pos)])),
      };
    return { t: v.t, v: read(v.key, cur!, pos) };
  }
  const lookup = (name: string) => {
    for (let e: Env | undefined = env; e; e = e.up) {
      const b = e.names.get(name);
      if (b) return b;
    }
  };
  const nested = <R,>(run: () => R, fresh = false): R => {
    const old = env;
    env = { names: new Map(), up: fresh ? undefined : env };
    try {
      return run();
    } finally {
      env = old;
    }
  };
  const bind = (name: string, c: CV | Var) =>
    p.decls.get(name)?.k === "const" || p.enumItems.has(name)
      ? err(act.fn.pos, `"${name}" is declared twice`, "name")
      : env.names.set(name, c);

  // ── Leaving a block: what the blocks in between have to undo happens first ──
  function leave(to: Target) {
    if (!cur) return;
    if (scopes.length === to.depth) return jump(to.block);
    const s = scopes.at(-1)!;
    jump(s.exits.get(to) ?? s.exits.set(to, block()).get(to)!);
  }
  function scoped(cleanup: () => void, body: () => void) {
    const s: Scope = { cleanup, exits: new Map() };
    scopes.push(s);
    body();
    scopes.pop();
    if (cur) cleanup();
    const after = cur;
    for (const [to, b] of s.exits) {
      enter(b);
      cleanup();
      leave(to);
    }
    cur = after;
  }
  const target = (value?: Var): Target => ({ block: block(), depth: scopes.length, value });
  const failTo = (to: Target | undefined, pos: Pos) =>
    to ?? act.fail ?? err(pos, "This can fail: say what happens then with `else`", "total");

  // ── Types ──
  function type(t: Type): T {
    const range = t.min && ([p.constant(t.min), p.constant(t.max!)] as Range),
      d = p.decls.get(t.name);
    if (range) {
      const [lo, hi] = /^(u8|u16|u32|u64|i32|i64|int|upto)$/.test(t.name)
        ? ((type({ ...t, min: undefined }) as any).range ?? [-(1n << 63n), (1n << 63n) - 1n])
        : err(t.pos, "Only numbers go from one to another");
      if (range[0] < lo || range[1] > hi || range[0] > range[1])
        err(t.pos, `A ${t.name} cannot hold all of that`, "layout");
    }
    if (t.name === "bytes" || t.name === "text")
      return {
        k: "bytes",
        mut: !!t.mut,
        slack: t.name === "text" ? 32 : (t.slack ?? 0),
        spill: t.spill ?? 0,
        optional: !!t.optional,
        text: t.name === "text",
        lead: t.lead ?? 0,
      };
    if (t.name === "rows" || t.name === "room") {
      const of = p.get("layout", t.layout!, t.pos);
      return {
        k: "bytes",
        mut: !!t.mut || t.name === "room",
        slack: 0,
        spill: 0,
        optional: false,
        text: false,
        of,
        scale: p.sizeOfLayout(of),
        blank: t.name === "room",
      };
    }
    if (t.name === "values")
      return { k: "bytes", mut: !!t.mut, slack: 0, spill: 0, optional: false, text: false, values: true };
    if (t.name === "word" || /^w\d+$/.test(t.name)) return WORD;
    if (/^(bool|chars|lit)$/.test(t.name)) return { k: t.name as "bool" };
    if (t.name === "v16" || t.name === "v32") return { k: "vec", w: +t.name.slice(1) };
    if (SIZES[t.name])
      return {
        k: "int",
        range:
          range ??
          (t.name === "u64"
            ? [0n, (1n << 63n) - 1n]
            : t.name === "upto"
              ? [0n, (1n << 31n) - 1n]
              : /^u/.test(t.name)
                ? [0n, (1n << BigInt(8 * SIZES[t.name])) - 1n]
                : t.name === "i32"
                  ? [-(1n << 31n), (1n << 31n) - 1n]
                  : undefined),
      };
    if (d?.k === "enum") {
      const all = d.items.map(i => p.constant(i[1])).sort((a, b) => (a < b ? -1 : 1));
      return { k: "int", enumName: d.name, range: [all[0], all.at(-1)!] };
    }
    if (d?.k === "tagged" || d?.k === "linear") return { k: d.k, name: d.name, lasting: t.lasting };
    if (d?.k === "flags") return WORD;
    if (d?.k === "owned" && d.ends && t.lent)
      return {
        k: "ref",
        layout: ((d as any).lent ??= {
          k: "layout",
          pos: d.pos,
          name: d.name,
          lang: "c",
          lives: "lent",
          fields: [],
          states: [],
        }),
        optional: !!t.optional,
      };
    if (d?.k === "owned")
      return t.lent
        ? { k: "tagged", name: `lent ${d.name}` }
        : {
            k: "record",
            name: d.name,
            owned: true,
            fields: [
              ["bits", WORD],
              ["token", { k: "linear", name: d.name }],
            ],
          };
    if (d?.k === "record") {
      if (opening.has(d)) err(d.pos, `"${d.name}" is made of itself`);
      opening.add(d);
      try {
        return { k: "record", name: d.name, fields: d.fields.map(x => [x.name, type(x.ty)]) };
      } finally {
        opening.delete(d);
      }
    }
    if (d?.k === "layout") {
      const s = t.state ? (p.state(d, t.state) ?? err(t.pos, `${d.name} has no state ${t.state}`))[1] : undefined;
      if (s && !s.as && t.optional) err(t.pos, "What is none is in no state");
      return {
        k: "ref",
        layout: s?.as ? p.get("layout", s.as, t.pos) : d,
        state: s?.as ? undefined : s,
        optional: !!t.optional,
        lasting: t.lasting,
        frozen: (/^(row|owner)$/.test(d.lives) || d.settled) && !t.mut,
      };
    }
    return err(t.pos, `No type is called "${t.name}"`);
  }
  const nameOf = (t: T): string =>
    t.k === "ref"
      ? t.layout.name + (t.state ? "." + t.state.name : "") + (t.optional ? "?" : "")
      : t.k === "bytes" && t.of
        ? `${t.blank ? "room" : t.mut ? "mut rows" : "rows"}(${t.of.name})`
        : t.k === "bytes"
          ? `${t.lead ? `${t.lead}+` : ""}${t.mut ? "mut " : ""}${t.values ? "values" : t.text ? "text" : "bytes"}+${t.slack}${t.optional ? "?" : ""}`
          : "name" in t
            ? t.name
            : t.k;
  const isCell = (t: T) => t.k === "ref" && t.layout.lives === "gc",
    mayBeCell = (t?: T) => t?.k === "tagged" && !t.name.startsWith("lent ");
  /** `exact`: the result has the type asked for. Otherwise it keeps what more is known of it. */
  function coerce(c: CV, t: T, pos: Pos, exact = false): CV {
    const s = c.t,
      bad = () => err(pos, `Expected ${nameOf(t)} but this is ${nameOf(s)}`);
    if (s.k === "never") return c;
    if ((t as RefT).lasting && !(s as RefT).lasting && s.k !== "none" && !c.v?.isConst)
      err(pos, "Nothing says that the collector keeps this", "escape");
    if (t.k === "int") {
      if (s.k !== "int") bad();
      if (t.range) {
        need(cmp("le", konst(t.range[0], pos), c.v!, pos), pos, `it is at least ${t.range[0]}`);
        need(cmp("le", c.v!, konst(t.range[1], pos), pos), pos, `it is at most ${t.range[1]}`);
      }
      return { t, v: c.v };
    }
    if (t.k === "word") {
      if (s.k === "word") return c;
      if (s.k !== "int") bad();
      if (c.v!.isConst && c.v!.imm >= 0n) return int(konst(c.v!.imm, pos, "word"), WORD);
      return int(exactly("cast", "word", [c.v!], pos), WORD);
    }
    if (t.k === "tagged") {
      if (s.k === "record" && s.owned && t.name === `lent ${s.name}`) {
        emit("linneed", "none", [], pos, { g: [c.fields!.get("token")!.v!] });
        if (exact) err(pos, "What is lent is only passed on", "linear");
        return c;
      }
      if (exact && t.name.startsWith("lent ")) err(pos, "What is lent is only passed on", "linear");
      if (s.k === "tagged" && s.name === t.name) return exact ? { ...c, t } : c;
      if (t.name === "slot" && s.k === "tagged" && s.name === "js") return { ...c, t };
      if (s.k === "tagged" && /^(raised (slot|made)|made slot|js receiver)$/.test(`${s.name} ${t.name}`))
        return { ...c, t };
      // Not all that the collector knows is for JavaScript to hold.
      if (
        /^(js|slot|made)$/.test(t.name) &&
        isCell(s) &&
        !(s as RefT).optional &&
        (act.fn.trusted || p.chain((s as RefT).layout).some(l => l.is === "object" || (l.is && t.name !== "made")))
      )
        return int(emit("cast", "word", [c.v!], pos, { aux: { cell: true } }), t);
      return bad();
    }
    if (t.k === "ref") {
      if (s.k === "none" && t.optional) return int(konst(0, pos), t);
      if (s.k === "record" && s.owned && s.name === t.layout.name) {
        if (exact) err(pos, "What is lent is only passed on", "linear");
        emit("linneed", "none", [], pos, { g: [c.fields!.get("token")!.v!] });
        return int(
          emit("narrow", "int", [c.fields!.get("bits")!.v!], pos, {
            g: [c.fields!.get("token")!.v!],
            aux: { ref: t, deps: [], life: "scope", name: s.name, range: refRange(t), on: true, lent: true },
          }),
          t,
        );
      }
      if (
        s.k !== "ref" ||
        !p.chain(s.layout).includes(t.layout) ||
        (s.optional && !t.optional) ||
        (s.frozen && !t.frozen) ||
        (t.state && s.state !== t.state && s.state?.includes !== t.state.name)
      )
        bad();
      if (!t.state && (s as RefT).state) c = base(c);
      return exact ? { ...c, t } : t.frozen ? { ...c, t: { ...(c.t as RefT), frozen: true } } : c;
    }
    if (t.k === "bytes") {
      if (s.k === "none" && t.optional) {
        const z = konst(0, pos);
        return { t, ptr: z, len: z, view: emit("vnone", "ghost", [], pos, { g: [z, z], aux: t }) };
      }
      if (s.k === "lit") return coerce(constantBytes(bytesOf(c.text!), pos, undefined, t.text), t, pos, exact);
      if (
        s.k !== "bytes" ||
        (t.mut && !s.mut) ||
        s.slack < t.slack ||
        s.spill < t.spill ||
        (s.optional && !t.optional) ||
        (t.text && !s.text) ||
        !t.values !== !s.values ||
        (s.lead ?? 0) < (t.lead ?? 0) ||
        s.of !== t.of ||
        !s.blank !== !t.blank
      )
        bad();
      if (exact && s.mut && !t.mut && s.optional) bad();
      if (exact && s.mut && !t.mut) c = slice(c, c.ptr!, c.len!, pos, { mut: false, text: s.text });
      return exact ? { ...c, t } : c;
    }
    if (s.k !== t.k || ("name" in t && (s as any).name !== t.name) || (t.k === "vec" && (s as any).w !== t.w)) bad();
    return c;
  }
  const scalar = (e: Expr, t: T) => coerce(expr(e), t, e.pos).v!;
  function rodata(bytes: Uint8Array, align: number, name = `.Ld${Bun.hash(bytes).toString(36)}_${bytes.length}`) {
    while (data.has(name) && (Buffer.compare(data.get(name)!.bytes, bytes) || data.get(name)!.align < align))
      name += "_";
    if (!data.has(name)) data.set(name, { name, bytes, align });
    return name;
  }
  const symbol = (name: string, pos: Pos) => emit("sym", "int", [], pos, { aux: name });
  function constantBytes(b: Uint8Array, pos: Pos, name?: string, text = false): CV {
    const padded = new Uint8Array(b.length + 32);
    padded.set(b);
    const ptr = symbol(rodata(padded, 32, name), pos),
      len = konst(b.length, pos),
      t: BytesT = { k: "bytes", mut: false, slack: 32, spill: 0, optional: false, text };
    return {
      t,
      ptr,
      len,
      view: emit("vroot", "ghost", [], pos, {
        g: [ptr, len],
        aux: { ...t, family: "constant", life: "thread", bytes: padded },
      }),
    };
  }
  const vconst = (b: ArrayLike<number>, pos: Pos) =>
    emit("vconst", b.length === 16 ? "v16" : "v32", [], pos, {
      aux: { name: rodata(Uint8Array.from(b), b.length), bytes: Uint8Array.from(b) },
    });

  // ── Memory ──
  /** The address as a register and an offset. */
  function address(v: Val, pos: Pos): [Val, number] {
    let off = 0;
    for (;;) {
      if (v.op === "inner" && v.args.length === 1) off += Number(v.imm);
      else if (v.op === "inner" || v.op === "row")
        return [add(address(v.args[0], pos)[0], v.args[1], pos), off + Number(v.imm) + address(v.args[0], pos)[1]];
      else if (v.op !== "narrow" && v.op !== "cast") return [v, off];
      v = find(v.args[0]);
    }
  }
  const placeOf = (l: Layout, fl: Field): Place => {
    const lo = p.offsetOf(l, fl);
    return { family: l.name, lo, hi: lo + p.sizeOf(fl), weak: fl.weak };
  };
  function fieldOf(r: CV, name: string, pos: Pos): [Layout, Field] {
    const t = r.t.k === "ref" ? r.t : err(pos, `${nameOf(r.t)} has no field to change`);
    if (t.optional) err(pos, `This can be none: look first, with \`else\` or \`is some\``, "total");
    const found = p
      .chain(t.layout)
      .flatMap(l => l.fields.filter(x => x.name === name).map(x => [l, x] as [Layout, Field]));
    if (!found.length) err(pos, `${t.layout.name} has no field "${name}"`);
    if (found[0][1].hidden && !act.fn.trusted) err(pos, `Only a primitive looks at "${name}"`, "trusted");
    return (
      found.find(([, x]) => !x.state || x.state === t.state?.name || x.state === t.state?.includes) ??
      err(
        pos,
        `"${name}" exists only in ${t.layout.name}.${found[0][1].state}, and this is not known to be in that state`,
        "state",
      )
    );
  }
  /** If this is, or lies in, an object of this frame and nothing else. */
  const framed = (r: CV) => {
    let v = find(r.v!);
    while (/^(narrow|cast|inner)$/.test(v.op) && !v.aux?.again) v = find(v.args[0]);
    return v.op === "frame";
  };
  /** If this has been there before the frame. */
  const given = (r: CV) => {
    let v = find(r.v!);
    while (/^(narrow|inner)$/.test(v.op) && v.args[0].aux?.ref) v = find(v.args[0]);
    return v.op === "param" || v.op === "narrow" || !/^(scope|row|owner)$/.test((r.t as RefT).layout.lives);
  };
  /** Rows that cannot be written from where they come do not change for as long as they can be looked at. */
  const steady = (r: CV) => {
    const v = find(r.v!),
      root = v.op === "row" && find(v.g[0]);
    return !!root && root.op === "vroot" && !root.aux.mut;
  };
  /** If another thread can say that this has changed. */
  const told = (r: CV) => p.chain((r.t as RefT).layout).some(x => x.fields.some(o => o.shared));
  const usedWhole = (c: CV, pos: Pos) => {
    const g = c.view ?? (c.t.k === "ref" ? c.v : undefined);
    if (g) emit("use", "none", [], pos, { g: [g], aux: { whole: true } });
  };
  const refRange = (t: RefT): Range => [t.optional ? 0n : 4096n, MAXPTR];
  function loadScalar(r: CV, l: Layout, fl: Field, t: T, w: number, pos: Pos, index?: Val): CV {
    const [base, off] = address(r.v!, pos),
      place = placeOf(l, fl);
    const aux: any = {
      w,
      signed: fl.ty.name === "i32",
      place,
      fixed: fl.fixed || (steady(r) && !told(r)),
      steady: !fl.fixed,
      shared: fl.shared,
      once: fl.once,
      name: `${l.name}.${fl.name}`,
      range: t.k === "int" ? t.range : t.k === "ref" ? refRange(t) : t.k === "bool" ? [0n, 1n] : undefined,
    };
    if (t.k === "ref") {
      aux.ref = t;
      aux.life = fl.until ? "js" : t.layout.lives;
    }
    if (mayBeCell(t)) aux.jsValue = true;
    return {
      t,
      base: t.k === "tagged" && t.name.startsWith("lent ") ? r : undefined,
      v: emit(w > 8 ? "vload" : "load", tyOf(t), [index ? add(base, index, pos) : base], pos, {
        imm: BigInt(off + place.lo),
        g: [r.v!],
        aux,
      }),
    };
  }
  // A pile is where its memory is, how much it holds and how much room it has.
  const partOf = (l: Layout, fl: Field, k: number): Field => ({
    ...fl,
    pile: false,
    name: `${fl.name}.${k}`,
    ty: { pos: fl.pos, name: "u64" },
    at: { k: "num", v: BigInt(p.offsetOf(l, fl) + 8 * k), pos: fl.pos },
  });
  const pileType = (fl: Field, mut: boolean) =>
      type(
        fl.ty.name === "bytes"
          ? { pos: fl.pos, name: "bytes", mut }
          : { pos: fl.pos, name: "rows", layout: fl.ty.name, mut },
      ) as BytesT,
    mostIn = (t: BytesT) => (t.of ? 1n << 31n : 1n << 40n);
  const pilePart = (r: CV, l: Layout, fl: Field, k: number, pos: Pos) =>
    loadScalar(r, l, partOf(l, fl, k), { k: "int", range: [0n, k ? mostIn(pileType(fl, false)) : MAXPTR] }, 8, pos).v!;
  const pileRoot = (r: CV, l: Layout, fl: Field, t: BytesT, ptr: Val, len: Val, pos: Pos): CV => ({
    t,
    ptr,
    len,
    view: emit("vroot", "ghost", [], pos, {
      g: [ptr, len, r.v!],
      aux: {
        ...t,
        family: `${l.name}.${fl.name}`,
        life: "thread",
        rests: placeOf(l, partOf(l, fl, 0)),
        counted: t.of || !t.mut ? undefined : placeOf(l, partOf(l, fl, 1)),
        pile: true,
        outside: fl.outside,
      },
    }),
  });
  function pileView(r: CV, l: Layout, fl: Field, pos: Pos) {
    if (!/^(owner|row)$/.test(l.lives)) err(pos, "Nothing gives this pile back", "linear");
    return pileRoot(
      r,
      l,
      fl,
      pileType(fl, !(r.t as RefT).frozen),
      pilePart(r, l, fl, 0, pos),
      pilePart(r, l, fl, 1, pos),
      pos,
    );
  }
  function zeroOut(r: CV, pos: Pos) {
    const owner = r.v!,
      l = (r.t as RefT).layout,
      [base, more] = address(owner, pos),
      inner = l.fields.filter(x => x.inline && p.decls.get(x.ty.name)?.k === "layout" && !x.pile),
      size = p.sizeOfLayout(l);
    for (let o = 0; o < size;) {
      const x = inner.find(x => p.offsetOf(l, x) === o);
      if (x) {
        zeroOut(loadField(r, x.name, pos), pos);
        o += p.sizeOf(x);
        continue;
      }
      const end = Math.min(size, ...inner.map(x => p.offsetOf(l, x)).filter(a => a > o)),
        w = [8, 4, 2, 1].find(w => o + w <= end)!;
      emit("store", "none", [base, konst(0, pos, "word")], pos, {
        imm: BigInt(more + o),
        g: [owner],
        aux: { w, place: { family: l.name, lo: o, hi: o + w }, name: l.name, init: true, benign: true },
      });
      o += w;
    }
  }
  function pileAt(e: Expr): [CV, Layout, Field] | undefined {
    if (e.k !== "member") return;
    const r = expr(e.a),
      found = r.t.k === "ref" ? fieldOf(r, e.name, e.pos) : undefined;
    if (found?.[1].pile && (r.t as RefT).frozen) err(e.pos, "This cannot be written", "state");
    return found?.[1].pile ? [r, ...found] : undefined;
  }
  function setPileCount(r: CV, l: Layout, fl: Field, n: Val, pos: Pos, k = 1) {
    const [base, off] = address(r.v!, pos),
      place = placeOf(l, partOf(l, fl, k));
    emit("store", "none", [base, n], pos, {
      imm: BigInt(off + place.lo),
      g: [r.v!],
      aux: { w: 8, place, name: fl.name, benign: true },
    });
  }
  /** Makes room for `n` more, and says how many there were. There is always room for one more than it holds. What has yet to be written does not count until `counted`. */
  let counted = () => {};
  function pileMore(r: CV, l: Layout, fl: Field, n: Val, pos: Pos, late = false): Val {
    const t = pileType(fl, true),
      count = pilePart(r, l, fl, 1, pos),
      total = add(count, n, pos),
      full = block(pos),
      on = block(pos),
      grow = p.get("fn", "grow_pile", pos);
    branch(cmp("lt", total, pilePart(r, l, fl, 2, pos), pos), on, full, pos);
    enter(full);
    if (cur) {
      const [base, off] = address(r.v!, pos);
      emit("cold", "none", [], pos);
      summaryOf(grow, at(pos));
      if (!grow.trusted) err(grow.pos, "The compiler relies on this", "trusted");
      if (opened?.has(siteOf(entry.entry!.symbol, at(pos)))) {
        const had = pilePart(r, l, fl, 2, pos),
          most = konst(mostIn(t), pos),
          room = library("room_for", [int(total), int(had), int(most)], pos),
          shares = cmp("ne", emit("and", "int", [had, konst(1, pos)], pos), konst(0, pos), pos);
        const to = library(
          "take_room",
          [
            int(emit("cast", "word", [pilePart(r, l, fl, 0, pos)], pos, { aux: { wraps: true } }), WORD),
            int(count),
            int(shares, BOOL),
            room,
            int(konst(t.scale ?? 1, pos)),
            int(cmp("lt", total, most, pos), BOOL),
          ],
          pos,
        );
        setPileCount(
          r,
          l,
          fl,
          emit("narrow", "int", [to.v!], pos, { aux: { deps: [], name: "address", range: [4096n, MAXPTR] } }),
          pos,
          0,
        );
        setPileCount(r, l, fl, room.v!, pos, 2);
      } else
        emit(
          "call",
          "none",
          [plus(base, off + p.offsetOf(l, fl), pos), total, konst(t.scale ?? 1, pos), konst(mostIn(t), pos)],
          pos,
          {
            g: [r.v!],
            aux: {
              symbol: grow.entry!.symbol,
              effect: "quiet",
              writes: [placeOf(l, fl)],
              name: grow.name,
              jsArgs: [],
              dirty: false,
              checked: true,
            },
          },
        );
      trust(cmp("le", total, konst(mostIn(t), pos), pos), pos);
      jump(on);
    }
    enter(on);
    need(cmp("le", total, konst(mostIn(t), pos), pos), pos, "a pile holds that many", "range");
    if (late) counted = () => setPileCount(r, l, fl, total, pos);
    else if (!n.isConst || n.imm) setPileCount(r, l, fl, total, pos);
    return count;
  }
  let relating = false;
  function loadField(r: CV, name: string, pos: Pos): CV {
    const [l, fl] = fieldOf(r, name, pos),
      t = type(fl.ty),
      off = p.offsetOf(l, fl);
    if (t.k === "linear") err(pos, `"${name}" is only released by \`become\``, "linear");
    if (fl.pile) return pileView(r, l, fl, pos);
    if (t.k === "record" && t.owned) {
      const lent = type({ ...fl.ty, lent: true, optional: true }),
        c = loadScalar(r, l, fl, lent, 8, pos);
      c.v!.aux.rests = placeOf(l, fl);
      c.v!.g.push(r.v!);
      return c;
    }
    if (t.k === "bytes") {
      const inline = !!fl.ty.count,
        behind = fl.inline,
        [base, o] = address(r.v!, pos);
      const ptr =
          inline || behind
            ? plus(base, o + off, pos)
            : loadScalar(r, l, fl, { k: "int", range: [0n, MAXPTR] }, 8, pos).v!,
        other = inline ? konst(p.constant(fl.ty.count!), pos) : loadField(r, fl.ty.of!, pos).v!,
        len = fl.ty.to
          ? emit("sub", "int", [other, ptr], pos)
          : t.values
            ? emit("mul", "int", [other, konst(8, pos)], pos)
            : other;
      const all: CV = {
        t,
        ptr,
        len,
        view: emit("vroot", "ghost", [], pos, {
          g: [ptr, len, r.v!],
          aux: {
            ...t,
            family: !t.mut
              ? (inline || behind ? !told(r) : given(r))
                ? "constant"
                : "*held"
              : inline
                ? `in ${l.name} ${off} ${off + p.sizeOf(fl)}`
                : `${behind ? "" : "*"}${l.name}.${name}`,
            from: inline || behind ? undefined : placeOf(l, fl),
            life: inline || behind || fl.fixed ? "thread" : "js",
            offset: inline ? off : undefined,
          },
        }),
      };
      return t.mut && (r.t as RefT).frozen ? slice(all, ptr, len, pos, { mut: false }) : all;
    }
    if (fl.ty.count) return { t: { k: "array" }, base: r, decl: fl, owner: l };
    if (t.k === "ref") t.frozen = !!(r.t as RefT).frozen || (fl.inline ? t.layout.settled : t.frozen);
    if (fl.inline)
      return {
        t,
        v: emit("inner", "int", [r.v!], pos, { imm: BigInt(off), aux: { ref: t, range: refRange(t as RefT) } }),
      };
    // What is kept in a state has its obligation kept beside it.
    if (t.k === "ref" && t.state)
      return narrowed(
        loadScalar(r, l, fl, { ...t, state: undefined }, 8, pos),
        ...p.state(t.layout, t.state.name)!,
        [],
        pos,
      );
    const c = loadScalar(r, l, fl, t, p.sizeOf(fl), pos),
      s = (r.t as RefT).state;
    if (fl.ty.name === "upto" && r.index) trust(cmp("le", c.v!, r.index, pos), pos, r.v!);
    if (!relating)
      for (const e of l.always ?? [])
        if (mentions(e, name)) {
          relating = true;
          trust(
            inTermsOf(r, l, e, () => scalar(e, BOOL)),
            pos,
            r.v!,
          );
          relating = false;
        }
    // As long as the object is known to be in a state, the condition of the state is true of its fields.
    if (s)
      for (const e of conjuncts(s.when))
        if (
          mentions(e, name) &&
          !p.chain((r.t as RefT).layout).some(x => x.fields.some(o => o.name !== name && mentions(e, o.name)))
        )
          nested(() => {
            bind(name, c);
            trust(
              declared(() => scalar(e, BOOL)),
              pos,
              r.v!,
            );
          }, true);
    return c;
  }
  function element(a: CV, i: Val, pos: Pos): { size: number; scaled: Val; t: T } {
    const fl: Field = a.decl,
      n = p.constant(fl.ty.count!),
      size = p.sizeOf(fl) / Number(n);
    need(cmp("le", konst(0, pos), i, pos), pos, "the index is not negative", "bounds");
    need(cmp("lt", i, konst(n, pos), pos), pos, `the index is below ${n}`, "bounds");
    return { size, scaled: emit("mul", "int", [i, konst(size, pos)], pos), t: type({ ...fl.ty, count: undefined }) };
  }
  let caching = false;
  type How = {
    init?: boolean;
    fixing?: boolean;
    scoped?: boolean;
    state?: boolean;
    index?: { size: number; scaled: Val; t: T };
  };
  function storeField(r: CV, name: string, c: CV, pos: Pos, how: How = {}) {
    const [l, fl] = fieldOf(r, name, pos),
      t = how.index?.t ?? type(fl.ty),
      inFrame = framed(r);
    if (fl.fixed && !how.init && !how.fixing) err(pos, `"${name}" never changes`, "state");
    if ((r.t as RefT).frozen && !fl.shared) err(pos, "This cannot be written", "state");
    if (fl.once && !how.init && !act.fn.trusted) err(pos, `Only a primitive writes "${name}"`, "trusted");
    if (l.native && !l.ours && !act.fn.trusted) err(pos, `Only a primitive changes a ${l.name}`, "trusted");
    if (!act.fn.trusted && p.chain((r.t as RefT).layout).some(x => x.fields.some(o => o.ty.of === name)))
      err(pos, `"${name}" is written with what it measures`, "state");
    if (fl.pile) err(pos, "A pile is added to", "state");
    if (fl.inline && t.k === "ref") err(pos, `"${name}" lies here, and is not replaced`, "state");
    if (t.k === "record" && t.owned && (p.decls.get(t.name) as any).ends) {
      // What was there is given back.
      const old = how.init ? undefined : loadScalar(r, l, fl, WORD, 8, pos).v!,
        [base, off] = address(r.v!, pos),
        place = placeOf(l, fl);
      if (c.t.k !== "none") {
        c = coerce(c, t, pos);
        emit("linuse", "none", [], pos, { g: [c.fields!.get("token")!.v!] });
      }
      emit("store", "none", [base, c.t.k === "none" ? konst(0, pos, "word") : c.fields!.get("bits")!.v!], pos, {
        imm: BigInt(off + place.lo),
        g: [r.v!],
        aux: { w: 8, place, name, benign: true },
      });
      if (!old) return;
      const some = block(pos),
        on = block(pos);
      branch(cmp("ne", old, konst(0, pos, "word"), pos), some, on, pos);
      enter(some);
      if (cur) {
        callProc(
          p.get("fn", (p.decls.get(t.name) as any).ends, pos),
          [owning(t, emit("cast", "word", [old], pos, { aux: { wraps: true } }), pos)],
          pos,
        );
        jump(on);
      }
      return enter(on);
    }
    if (fl.under && !how.init) err(pos, `"${name}" is only written before what lies over it`, "init");
    if (fl.ty.name === "upto")
      need(
        cmp("le", coerce(c, INT, pos).v!, r.index ?? err(pos, "It is not known here which row this is", "bounds"), pos),
        pos,
        "this does not point ahead",
        "bounds",
      );
    if (
      !how.init &&
      !how.state &&
      !act.fn.trusted &&
      p.chain((r.t as RefT).layout).some(x => x.states.some(s => mentions(s.when, name)))
    )
      err(pos, `"${name}" decides the state: only \`become\` writes it`, "state");
    if (t.k === "linear") {
      emit("linuse", "none", [], pos, { g: [coerce(c, t, pos).v!] });
      return;
    }
    c = coerce(c, t, pos, t.k === "bytes");
    if (c.t.k === "record") {
      emit("linuse", "none", [], pos, { g: [c.fields!.get("token")!.v!] });
      c = c.fields!.get("bits")!;
    } else if (t.k === "tagged" && t.name.startsWith("lent ")) err(pos, "What is lent is only passed on", "linear");
    if (t.k === "ref" && t.state) {
      if (!l.fields.some(x => x.state && x.state === fl.state && x.ty.name === t.state!.needs))
        err(pos, `Nothing keeps what is in "${name}" in its state`, "state");
      emit("use", "none", [], pos, { g: [c.v!] });
      c = stateless(c);
    }
    const place = placeOf(l, fl);
    const kept = t.k === "bytes" ? c.view! : t.k === "ref" ? c.v! : undefined,
      cell = isCell(t) || mayBeCell(t);
    if (fl.until && !inFrame && !how.scoped && !act.fn.trusted)
      err(pos, `Only an object of the frame is lent what "${name}" holds`, "escape");
    const visited = isCell(r.t) && !l.blob;
    if (
      cell &&
      !visited &&
      l.lives !== "scope" &&
      !fl.weak &&
      !fl.borrowed &&
      !fl.ty.lasting &&
      !act.fn.trusted &&
      !l.fields.some(x => x.state && x.state === fl.state && p.isGhost(x))
    )
      err(pos, `The collector does not look into "${name}"`, "escape");
    if (kept && inFrame) {
      if (!fl.until && !how.scoped && !(t.k === "ref" && !t.state && /^(gc|tick|thread)$/.test(t.layout.lives)))
        emit("hold", "none", [], pos, {
          g: [r.v!, kept],
          aux: {
            name,
            place,
            offset: address(r.v!, pos)[1],
            among: !!how.index || address(r.v!, pos)[0].op !== "frame",
          },
        });
    } else if (
      kept &&
      !how.scoped &&
      !fl.until &&
      !fl.borrowed &&
      !kept.isConst &&
      !act.fn.trusted &&
      !(l.lives === "scope" && t.k === "ref" && !t.state && t.layout.lives === "tick")
    )
      emit("escape", "none", [], pos, { g: [kept], aux: { name } });
    if (kept) emit("use", "none", [], pos, { g: [kept] });
    const [base, off] = address(r.v!, pos),
      put = (v: Val, pl: Place, w: number, nm: string) =>
        emit(w > 8 ? "vstore" : "store", "none", [how.index ? add(base, how.index.scaled, pos) : base, v], pos, {
          imm: BigInt(off + pl.lo),
          g: [r.v!],
          aux: {
            w,
            place: pl,
            name: nm,
            init: how.init && !fl.under,
            shared: fl.shared,
            benign: fl.cache || inFrame || caching,
          },
        });
    if (t.k === "bytes") {
      if (fl.ty.count) err(pos, "Copy into it instead");
      const [ll, lf] = fieldOf(r, fl.ty.of!, pos);
      put(c.ptr!, place, 8, `${l.name}.${name}`);
      put(
        coerce(int(fl.ty.to ? add(c.ptr!, c.len!, pos) : c.len!), type(lf.ty), pos).v!,
        placeOf(ll, lf),
        p.sizeOf(lf),
        `${ll.name}.${lf.name}`,
      );
      return;
    }
    const st = put(c.v!, place, how.index?.size ?? p.sizeOf(fl), `${l.name}.${name}`);
    if (visited && cell) {
      st.aux.js = true;
      if (!how.init && !c.v!.isConst)
        emit("barrier", "none", [address(r.v!, pos)[0], c.v!, realm(pos).v!], pos, { g: [r.v!] });
    }
  }
  const mentions = (e: any, name: string): boolean =>
    !!e &&
    typeof e === "object" &&
    ((e.k === "name" && e.name === name) || Object.entries(e).some(([k, x]) => k !== "pos" && mentions(x, name)));
  const realm = (pos: Pos) => {
    const r = lookup("realm") ?? err(pos, "This needs a `realm`");
    return coerce("key" in r ? getVar(r, pos) : r, type({ pos, name: "Global" }), pos);
  };
  function access(v: CV, i: Val, w: number, pos: Pos, value?: Val, page?: Val, asValues = false): Val {
    const t = v.t as BytesT,
      vec = w > 8,
      a = add(v.ptr!, i, pos),
      aux = { w, place: { family: "", lo: 0, hi: Infinity }, name: "bytes", fixed: !t.mut, page: !!page, benign: true };
    if (t.optional) err(pos, "This can be none: look first", "total");
    if (t.of) err(pos, "These are rows, not bytes");
    if (t.values && !asValues) err(pos, "These are values of the engine, not bytes");
    if (t.values) Object.assign(aux, value ? { js: true } : { jsValue: true, fixed: false });
    // What lies around the bytes need not be the same for both sides.
    if (contract) {
      need(cmp("le", konst(0, pos), i, pos), pos, "this does not start before the bytes", "requires");
      need(cmp("le", plus(i, w, pos), v.len!, pos), pos, "this does not end behind the bytes", "requires");
    }
    if (!value)
      return emit(vec ? "vload" : "load", vec ? (w === 16 ? "v16" : "v32") : w === 8 ? "word" : "int", [a], pos, {
        g: [v.view!, ...(page ? [page] : [])],
        aux,
      });
    if (!t.mut) err(pos, "These bytes cannot be written", "state");
    return emit(vec ? "vstore" : "store", "none", [a, value], pos, { g: [v.view!], aux });
  }
  function slice(v: CV, ptr: Val, len: Val, pos: Pos, t: Partial<BytesT> = {}): CV {
    const nt: BytesT = { ...(v.t as BytesT), spill: 0, text: false, ...t };
    return { t: nt, ptr, len, view: emit("vslice", "ghost", [], pos, { g: [ptr, len, v.view!], aux: nt }) };
  }

  function rowOf(a: CV, i: Val, pos: Pos): CV {
    const t = a.t as BytesT,
      ref: RefT = { k: "ref", layout: t.of!, optional: false, frozen: !t.mut };
    if (t.blank) err(pos, "Nothing has been written here", "init");
    return {
      t: ref,
      index: i,
      v: emit("row", "int", [a.ptr!, emit("mul", "int", [i, konst(t.scale!, pos)], pos)], pos, {
        g: [a.view!, i],
        aux: { ref, range: refRange(ref) },
      }),
    };
  }

  // ── States and patterns ──
  const conjuncts = (e: Expr): Expr[] =>
    e.k === "bin" && e.op === "&&" ? [...conjuncts(e.a), ...conjuncts(e.b)] : [e];
  /** The names in the condition of a state are the fields of the object. */
  function inTermsOf<R>(r: CV, l: Layout, e: Expr, run: () => R): R {
    return nested(() => {
      for (const x of p.chain(l))
        for (const fl of x.fields)
          if (!fl.state && !env.names.has(fl.name) && mentions(e, fl.name))
            declared(() => {
              const c = loadField(r, fl.name, e.pos);
              bind(
                fl.name,
                c.t.k === "ref" || c.t.k === "tagged"
                  ? int(c.t.k === "ref" ? emit("cast", "word", [c.v!], e.pos) : c.v!, WORD)
                  : c,
              );
            });
      return declared(run);
    }, true);
  }
  function narrowed(r: CV, l: Layout, s: State, evidence: Val[], pos: Pos): CV {
    const t: RefT = {
      k: "ref",
      layout: s.as ? p.get("layout", s.as, pos) : (r.t as RefT).layout,
      state: s.as ? undefined : s,
      optional: false,
      frozen: (r.t as RefT).frozen,
    };
    const deps = s.forGood
      ? []
      : p
          .chain(l)
          .flatMap(x =>
            x.fields.filter(fl => !fl.state && !fl.fixed && mentions(s.when, fl.name)).map(fl => placeOf(x, fl)),
          );
    return {
      t,
      v: emit("narrow", "int", [r.v!], pos, {
        g: evidence,
        aux: {
          ref: Object.assign(t, { lasting: (r.t as RefT).lasting }),
          deps,
          family: l.name,
          stays: s.stays,
          name: `${l.name}.${s.name}`,
        },
      }),
    };
  }
  /** Goes on with the narrowed value, or leaves for `no`. */
  function test(c: Val, no: Target, pos: Pos, settledByMiss?: Val) {
    const yes = block(pos),
      miss = block(pos);
    branch(c, yes, miss, pos);
    enter(miss);
    if (cur && settledByMiss) {
      emit("linuse", "none", [], pos, { g: [settledByMiss] });
      for (const l of loans.values()) if (l.kept) emit("unpin", "none", [], pos, { g: [l.kept], aux: { now: true } });
    }
    leave(no);
    enter(yes);
  }
  /** An object of the frame must not go with obligations in it: its owner takes them back, or sees that they have gone. */
  const watchOf = (r: CV, l: Layout, s?: State) =>
    s && framed(r) ? (lookup(`watch ${l.name}.${s.name}`) as CV | undefined)?.v : undefined;
  function narrow(c: CV, pat: Pattern, no: Target): CV {
    const pos = pat.pos,
      path = [...pat.path];
    if (path.length > 1 && p.decls.get(path[0])?.k === "layout" && !(c.t.k === "ref" && p.state(c.t.layout, path[0]))) {
      const l = p.get("layout", path.shift()!, pos);
      if (c.t.k === "tagged")
        c = narrow(
          c,
          {
            pos,
            path: [
              p.decls.has(l.name.toLowerCase() + "_of")
                ? l.name.toLowerCase() + "_of"
                : err(pos, `No pattern is called ${l.name.toLowerCase()}_of`),
            ],
          },
          no,
        );
    }
    for (const name of path) {
      if (!cur) return NEVER;
      const t = c.t,
        d = p.decls.get(name);
      if (name === "some" && (t.k === "ref" || t.k === "bytes") && t.optional) {
        const e = cmp("ne", (c.v ?? c.ptr)!, konst(0, pos), pos);
        test(e, no, pos);
        if (!cur) return NEVER;
        if (c.v?.op === "call" && c.v.aux.throws) emit("calm", "none", [], pos, { g: [c.v] });
        const nt = { ...t, optional: false };
        c =
          t.k === "ref"
            ? {
                ...c,
                t: nt,
                v: emit("narrow", "int", [c.v!], pos, {
                  g: [e],
                  aux: { ref: nt, deps: [], name: "some", range: refRange(nt as RefT) },
                }),
              }
            : {
                ...c,
                t: nt,
                view: emit("vslice", "ghost", [], pos, { g: [c.ptr!, c.len!, c.view!, e], aux: { ...nt, some: true } }),
              };
      } else if (t.k === "tagged" && p.get("tagged", t.name, pos).cases.some(x => x.name === name)) {
        const k = p.get("tagged", t.name, pos).cases.find(x => x.name === name)!,
          self = c;
        c = nested(() => {
          bind("self", int(self.v!, WORD));
          const evidence = conjuncts(k.when).map(e => {
            const v = scalar(e, BOOL);
            test(v, no, pos);
            return v;
          });
          if (!cur) return NEVER;
          if (!k.ty) return UNIT;
          const kt = type(k.ty),
            decoded = k.decode ? expr(k.decode) : int(self.v!, WORD);
          return kt.k === "ref"
            ? int(
                emit("narrow", "int", [decoded.v!], pos, {
                  g: evidence,
                  aux: { ref: kt, deps: [], life: kt.layout.lives, name, range: refRange(kt) },
                }),
                kt,
              )
            : kt.k === "tagged"
              ? int(decoded.v!, kt)
              : coerce(decoded, kt, pos);
        }, true);
      } else if (t.k === "ref" && p.state(t.layout, name)) {
        if (t.optional) {
          c = narrow(c, { pos, path: ["some"] }, no);
          if (!cur) return NEVER;
        }
        const [l, s] = p.state(t.layout, name)!,
          r = c;
        if (s.hidden && !act.fn.trusted)
          err(pos, `Only a primitive can tell that this is ${l.name}.${s.name}`, "trusted");
        const watch = watchOf(r, l, s) ?? (act.fn === entry ? leaving(r, s) : undefined),
          evidence = conjuncts(s.when).flatMap(e => {
            if (!cur) return [];
            const v = inTermsOf(r, l, e, () => scalar(e, BOOL));
            test(v, no, pos, watch);
            return [v];
          });
        if (!cur) return NEVER;
        c = narrowed(r, l, s, evidence, pos);
      } else if (d?.k === "fn" && d.pattern) c = inline(d, d.params.length === 2 ? [c, realm(pos)] : [c], pos, no);
      else if (d?.k === "layout" && t.k === "tagged" && p.decls.has(name.toLowerCase() + "_of"))
        c = narrow(c, { pos, path: [name.toLowerCase() + "_of"] }, no);
      else err(pos, `${nameOf(t)} has no case "${name}"`);
    }
    return c;
  }
  /** The event that ends a state leaves its last argument in another. */
  let mustLeave: Val | undefined, subject: Val | undefined;
  const leaving = (r: CV, s?: State) =>
    mustLeave && subject && s?.name === entry.entry!.ends![1] && same(find(r.v!)) === same(find(subject))
      ? mustLeave
      : undefined;
  function establish(r: CV, l: Layout, s: State, pos: Pos): CV {
    emit("changed", "none", [], pos, { aux: { family: l.name } });
    return narrowed(
      r,
      l,
      s,
      conjuncts(s.when).map(e => inTermsOf(r, l, e, () => scalar(e, BOOL))),
      pos,
    );
  }
  const base = (r: CV): CV => {
    let v = find(r.v!);
    while (v.op === "narrow" && v.aux.family && find(v.args[0]).aux?.ref?.layout === (r.t as RefT).layout)
      v = find(v.args[0]);
    return { ...r, t: { ...(r.t as RefT), state: undefined }, v };
  };
  const stateless = (r: CV) => base(r);
  const born = (name: string, ty: string, pos: Pos, more = {}) => {
    const c = int(emit("linnew", "ghost", [], pos, { aux: { name, ...more } }), { k: "linear", name: ty });
    bind(name, c);
    return c.v!;
  };
  /** A state that has fields is not entered by the way. */
  function nothingElse(r: CV, l: Layout, s: State | undefined, written: (name: string) => boolean, pos: Pos) {
    for (const x of p.chain(l))
      for (const o of x.states)
        if (
          o !== s &&
          o.name !== s?.includes &&
          !o.as &&
          x.fields.some(fl => fl.state === o.name && type({ ...fl.ty, count: undefined }).k !== "word") &&
          p.chain(x).some(y => y.fields.some(fl => !fl.state && written(fl.name) && mentions(o.when, fl.name)))
        )
          need(
            inTermsOf(r, x, o.when, () => scalar({ k: "un", op: "!", a: o.when, pos }, BOOL)),
            pos,
            `this is not ${x.name}.${o.name} as well`,
            "state",
          );
  }
  function give(r: CV, i: Init, value: CV | undefined, how: How) {
    if (!i.each) return storeField(r, i.name, value!, i.pos, how);
    const a = loadField(r, i.name, i.pos),
      k = declare(INT),
      n = konst(p.constant((a.decl ?? err(i.pos, "Expected an array")).ty.count), i.pos);
    setVar(k, int(konst(0, i.pos)), i.pos);
    nested(() =>
      loop(
        i.pos,
        undefined,
        (y, no) => branch(cmp("lt", getVar(k, i.pos).v!, n, i.pos), y, no, i.pos),
        [],
        () => {
          const at = getVar(k, i.pos);
          bind(i.each!, at);
          const c = expr(i.e);
          storeField(r, i.name, c, i.pos, { ...how, index: element(a, at.v!, i.pos) });
          setVar(k, int(plus(at.v!, 1, i.pos)), i.pos);
        },
      ),
    );
  }
  function become(e: Extract<Expr, { k: "become" }>): CV {
    const who = expr(e.who),
      t = who.t as RefT;
    if (t.k !== "ref" || t.optional) err(e.pos, "Only an object can change its state");
    const [l, s] = p.state(t.layout, e.state) ?? err(e.pos, `${t.layout.name} has no state ${e.state}`),
      from = t.state,
      as = s.as ? p.get("layout", s.as, e.pos) : undefined;
    const linear = (st?: State) => l.fields.filter(x => p.isGhost(x) && x.state === st?.name);
    if (!from && l.states.some(x => x.needs || x.gives || linear(x).length))
      err(e.pos, `The state that ${l.name} leaves has to be known here`, "state");
    if (from?.forGood) err(e.pos, `${l.name} stays what it is`, "state");
    once(e.fields);
    const given = new Map(e.fields.map(i => [i.name, i])),
      owed = [from?.needs, from?.unless].find(x => x && given.has(x.toLowerCase()));
    if (from?.needs && from !== s) {
      const i =
        given.get(owed?.toLowerCase()!) ??
        err(e.pos, `${l.name}.${from.name} owes its ${from.needs.toLowerCase()}: name it here to settle it`, "linear");
      emit("linuse", "none", [], e.pos, { g: [coerce(expr(i.e), { k: "linear", name: owed! }, i.pos).v!] });
      given.delete(i.name);
    }
    for (const fl of as
      ? as.fields.filter(x => !x.state)
      : l.fields.filter(x => x.state === s.name || (x.state && x.state === s.includes)))
      if (!given.has(fl.name) && !(as ? zeroIsFine(fl) : fl.fixed || fl.unset))
        err(e.pos, `${l.name}.${s.name} needs its "${fl.name}"`, "state");
    const values = [...given.values()].map(i => [i, i.each ? undefined : expr(i.e)] as const),
      b = base(who);
    emit("use", "none", [], e.pos, { g: [who.v!] });
    if (b.v!.aux?.ref?.state)
      b.v = emit("narrow", "int", [b.v!], e.pos, {
        aux: { ref: b.t, deps: [], life: t.layout.lives, name: t.layout.name },
      });
    if (leaving(who, from)) emit("linuse", "none", [], e.pos, { g: [mustLeave!] });
    if (framed(who) && p.chain(l).some(x => x.states.some(o => o.rest)))
      emit("linneed", "none", [], e.pos, {
        g: [(loans.get(same(find(who.v!))) ?? err(e.pos, "This only changes while it is lent", "state")).token],
      });
    for (const o of l.states)
      if (o.forGood && o !== s)
        need(
          inTermsOf(who, l, o.when, () => scalar({ k: "un", op: "!", a: o.when, pos: e.pos }, BOOL)),
          e.pos,
          `this is not ${l.name}.${o.name}, which it would stay`,
          "state",
        );
    if (as) {
      // Until the last field is written, nothing else takes it for what it becomes.
      if (!as.blob && !l.pages) err(e.pos, `Nothing says that there is room for a ${as.name}`, "bounds");
      if (as.fields.some(x => x.fixed))
        need(
          inTermsOf(b, l, s.when, () => scalar({ k: "un", op: "!", a: s.when, pos: e.pos }, BOOL)),
          e.pos,
          `this is not ${l.name}.${s.name} yet`,
          "state",
        );
      const wide: RefT = { k: "ref", layout: as, optional: false },
        into: CV = {
          t: wide,
          v: emit("narrow", "int", [b.v!], e.pos, { aux: { ref: wide, deps: [], name: as.name } }),
        },
        decides = (i: Init) => mentions(s.when, i.name);
      for (const [i, c] of values.toSorted((x, y) => +decides(x[0]) - +decides(y[0])))
        give(into, i, c, { state: true, fixing: true });
    } else for (const [i, c] of values) give({ ...b, t: { ...t, state: s } }, i, c, { state: true });
    const spots = new Set(
      [...given.keys()]
        .map(n => p.field(as ?? t.layout, n)!)
        .filter(x => !p.isGhost(x[1]))
        .map(x => p.offsetOf(...x)),
    );
    nothingElse(b, t.layout, s, name => spots.has(p.offsetOf(...p.field(t.layout, name)!)), e.pos);
    if (watchOf(who, l, from)) emit("linuse", "none", [], e.pos, { g: [watchOf(who, l, from)!] });
    if (l.lives === "scope" && linear(s).length) {
      if (!framed(who)) err(e.pos, `Only the owner of the frame leaves obligations in it`, "linear");
      born(`watch ${l.name}.${s.name}`, "watch", e.pos);
    }
    for (const fl of linear(from)) born(fl.name, fl.ty.name, e.pos);
    if (s.gives && from !== s) born(s.gives.toLowerCase(), s.gives, e.pos);
    return establish(b, l, s, e.pos);
  }
  /** If memory that is all 0 holds a value of the field. */
  function zeroIsFine(fl: Field): boolean {
    const t = type({ ...fl.ty, count: undefined });
    if (fl.list || fl.pile || (t.k === "bytes" && fl.ty.count) || (t.k === "record" && t.owned)) return true;
    if (fl.inline && t.k === "ref") {
      const value = (e: Expr): bigint =>
        e.k === "name" && p.field(t.layout, e.name)
          ? 0n
          : e.k !== "bin"
            ? p.constant(e)
            : ((a, b) =>
                CMP[e.op]
                  ? fold(CMP[e.op][0], ...((CMP[e.op][1] ? [b, a] : [a, b]) as [bigint, bigint]))!
                  : e.op === "&&"
                    ? a & b
                    : p.constant({ ...e, a: { k: "num", v: a, pos: e.pos }, b: { k: "num", v: b, pos: e.pos } }))(
                value(e.a),
                value(e.b),
              );
      return p
        .chain(t.layout)
        .every(
          x =>
            !x.always &&
            x.fields.every(
              o => (o.state ? !value(x.states.find(st => st.name === o.state)!.when) : false) || zeroIsFine(o),
            ),
        );
    }
    return t.k === "int"
      ? !t.range || (t.range[0] <= 0n && 0n <= t.range[1])
      : t.k === "ref" || t.k === "bytes"
        ? t.optional
        : t.k === "tagged"
          ? t.name === "slot"
          : t.k === "word" || t.k === "bool" || t.k === "vec";
  }
  /** What the frame has shown to other code, until it is taken back. */
  const loans = new Map<Val, { token: Val; name: string; kept?: Val }>();
  const restOf = (r: CV, pos: Pos) =>
    p.chain((r.t as RefT).layout).flatMap(x => x.states.filter(o => o.rest).map(o => [x, o] as const))[0] ??
    err(pos, "This has no state of rest", "state");
  /** What a declaration says is trusted. */
  function declared<R>(run: () => R): R {
    const old = act;
    act = { ...act, fn: { ...act.fn, trusted: true } };
    try {
      return run();
    } finally {
      act = old;
    }
  }
  const once = (given: Init[]) =>
    given.forEach((i, k) => {
      if (given.findIndex(o => o.name === i.name) < k) err(i.pos, `"${i.name}" has a value already`, "init");
    });
  function initialize(
    r: CV,
    l: Layout,
    state: State | undefined,
    given: Init[],
    values: (CV | undefined)[],
    pos: Pos,
    whole: boolean,
    zeroed = false,
  ) {
    const covered = new Uint8Array(p.sizeOfLayout(l)),
      writes: [number, () => void][] = [],
      typed: CV = { ...r, t: { ...(r.t as RefT), state } };
    for (const i of given) fieldOf(typed, i.name, i.pos);
    once(given);
    const overZeros =
      given.filter(i => p.field(l, i.name)![1].under).length === 1 &&
      !l.fields.some(x => x.init) &&
      given.some((i, k) => {
        const fl = p.field(l, i.name)![1],
          v = values[k]?.v;
        return (
          fl.under &&
          p.sizeOf(fl) === p.sizeOfLayout(l) &&
          (v?.op === "vzero" || (v?.op === "vconst" && v.aux.bytes.every((x: number) => !x)))
        );
      });
    for (const x of p.chain(l))
      for (const fl of x.fields) {
        if ((fl.state && fl.state !== state?.name) || declared(() => fieldOf(typed, fl.name, pos))[1] !== fl) continue;
        const k = given.findIndex(i => i.name === fl.name),
          lo = p.isGhost(fl) ? 0 : p.offsetOf(x, fl),
          cover = (a: number, n: number) => covered.fill(1, a, a + n);
        if (k >= 0 && overZeros && !fl.under && values[k]?.v?.isConst && !values[k]!.v!.imm) {
          coerce(values[k]!, type(fl.ty), pos);
          cover(lo, p.sizeOf(fl));
        } else if (k >= 0 || fl.init) {
          writes.push([
            fl.under ? -1 : lo,
            () =>
              k >= 0
                ? give(typed, given[k], values[k], { init: true })
                : storeField(
                    typed,
                    fl.name,
                    declared(() => expr(fl.init!)),
                    pos,
                    { init: true },
                  ),
          ]);
          cover(lo, p.sizeOf(fl));
          if (fl.ty.of) {
            const [ll, lf] = fieldOf(typed, fl.ty.of, pos);
            cover(p.offsetOf(ll, lf), p.sizeOf(lf));
          }
        } else if (fl.inline && (p.decls.get(fl.ty.name) as Layout)?.lives === "owner" && zeroIsFine(fl)) {
          writes.push([lo, () => zeroOut(loadField(typed, fl.name, pos), pos)]);
          cover(lo, p.sizeOf(fl));
        } else if (fl.list && !zeroed) {
          writes.push([lo, () => setCount({ t: { k: "array" }, base: typed, decl: fl, owner: x }, konst(0, pos), pos)]);
          cover(lo, p.sizeOf(fl));
        } else if (fl.ty.name === "bytes" && fl.ty.count && !zeroed && !fl.unset) {
          writes.push([
            lo,
            () => {
              const v = loadField(typed, fl.name, pos),
                n = p.sizeOf(fl);
              const w = [32, 16, 8, 4, 2, 1].find(x => x <= n)!;
              for (let o = 0; o < n; o += w)
                access(
                  v,
                  konst(Math.min(o, n - w), pos),
                  w,
                  pos,
                  w > 8 ? vconst(new Uint8Array(w), pos) : konst(0, pos, w === 8 ? "word" : "int"),
                );
            },
          ]);
          cover(lo, p.sizeOf(fl));
        } else if (fl.unset || fl.hidden || (zeroed && zeroIsFine(fl))) cover(lo, p.sizeOf(fl));
      }
    for (const x of p.chain(l))
      for (const fl of x.fields)
        if (
          (!fl.state || fl.state === state?.name) &&
          !p.isGhost(fl) &&
          covered.subarray(p.offsetOf(x, fl), p.offsetOf(x, fl) + (x.trusted ? 1 : p.sizeOf(fl))).includes(0)
        )
          err(pos, `"${fl.name}" has no value`, "init");
    if (l.fields.some(x => x.under && (x.init || given.some(i => i.name === x.name))))
      for (const fl of l.fields)
        if (!given.some(i => i.name === fl.name) && !fl.init && !p.anyBits(fl))
          err(pos, `"${fl.name}" has no value`, "init");
    if (whole && covered.includes(0)) err(pos, `Byte ${covered.indexOf(0)} of ${l.name} has no value`, "init");
    for (const [, w] of writes.sort((a, b) => a[0] - b[0])) w();
    // What relates fields that never change is shown once.
    for (const e of l.always ?? []) {
      if (l.native || l.fields.some(fl => mentions(e, fl.name) && !(fl.fixed && given.some(i => i.name === fl.name))))
        err(e.pos, "This is about a field that changes", "state");
      nested(() => {
        given.forEach((i, k) => {
          if (mentions(e, i.name)) bind(i.name, values[k]!);
        });
        need(scalar(e, BOOL), pos, `what is always so in ${l.name}`, "state");
      }, true);
    }
  }

  /** How many a list has is kept in front of it. */
  const countOf = (a: CV): Field => ({
    ...a.decl,
    list: false,
    name: `${a.decl.name}.count`,
    ty: { pos: a.decl.pos, name: "u64" },
    at: { k: "num", v: BigInt(p.offsetOf(a.owner!, a.decl) - 8), pos: a.decl.pos },
  });
  const getCount = (a: CV, pos: Pos) =>
    loadScalar(a.base!, a.owner!, countOf(a), { k: "int", range: [0n, p.constant(a.decl.ty.count)] }, 8, pos).v!;
  function setCount(a: CV, n: Val, pos: Pos) {
    const [at, off] = address(a.base!.v!, pos),
      place = placeOf(a.owner!, countOf(a));
    emit("store", "none", [at, coerce(int(n), { k: "int", range: [0n, p.constant(a.decl.ty.count)] }, pos).v!], pos, {
      imm: BigInt(off + place.lo),
      g: [a.base!.v!],
      aux: { w: 8, place, name: countOf(a).name, benign: true },
    });
  }

  // ── Calls ──
  function inline(fn: Fn, args: CV[], pos: Pos, onFail?: Target, proc = false): CV {
    if (active.includes(fn)) err(pos, `"${fn.name}" calls itself`, "progress");
    if (!act.fn.releases && isEnd(fn.name)) err(pos, "This is not called by hand", "linear");
    if (args.length !== fn.params.length) err(pos, `"${fn.name}" takes ${fn.params.length} arguments`);
    if (fn.ensures && !proc) err(fn.pos, "What is inlined shows for itself what it gives");
    if (fn.reads && !input) err(pos, `"${fn.name}" reads: call it inside \`read\``);
    if (fn.writes && !output) err(pos, `"${fn.name}" writes: call it inside \`write\``);
    const fail = fn.fallible ? failTo(onFail, pos) : undefined,
      given = args.map((a, i) => coerce(a, type(fn.params[i].ty), pos));
    const outer = { act, input, output },
      rt = fn.ret && type(fn.ret),
      ret = target(rt && declare(rt));
    return nested(() => {
      fn.params.forEach((x, i) => bind(x.name, given[i]));
      if (fn.requires) {
        const via = act;
        act = { ...act, via: at(pos) };
        for (const e of conjuncts(fn.requires)) need(promise(e), e.pos, `what "${fn.name}" requires`, "requires");
        act = via;
      }
      act = { fn, ret, fail, loops: [], via: at(pos) };
      active.push(fn);
      if (!fn.reads) input = undefined;
      if (!fn.writes) output = undefined;
      stmts(fn.body);
      if (cur && rt) err(fn.pos, `"${fn.name}" can end without a value`, "total");
      leave(ret);
      active.pop();
      ({ act, input, output } = outer);
      enter(ret.block);
      if (cur && fn.ensures) {
        bind("result", getVar(ret.value!, pos));
        for (const e of conjuncts(fn.ensures)) need(promise(e), pos, `what "${fn.name}" ensures`, "requires");
      }
      return !cur ? NEVER : rt ? { ...getVar(ret.value!, pos), t: rt } : UNIT;
    }, true);
  }
  const library = (name: string, args: CV[], pos: Pos, onFail?: Target) => {
    const fn = p.get("fn", name, pos);
    if (!fn.trusted && /^(pages|allocate|take_\w+|room_for|give_memory|free_pile|clear|copy|argument)$/.test(name))
      err(fn.pos, "The compiler relies on this", "trusted");
    return inline(fn, args, pos, onFail);
  };
  function writesOf(names: string[], pos: Pos): Place[] {
    return names.flatMap(n => {
      const [l, x] = n.split("."),
        d = p.get("layout", l, pos);
      return x === "owned"
        ? p.familiesIn(d).map(family => ({ family, lo: 0, hi: Infinity }))
        : x === "all"
          ? { family: l, lo: 0, hi: Infinity }
          : placeOf(...(p.field(d, x) ?? err(pos, `${l} has no field "${x}"`)));
    });
  }
  function result(
    op: string,
    d: { name: string; ret?: Type; params: { name: string }[]; ensures?: Expr },
    regs: Val[],
    ghosts: Val[],
    given: CV[],
    info: CallInfo,
    pos: Pos,
  ): CV {
    const t = d.ret ? type(d.ret) : undefined,
      v = emit(op, t ? tyOf(t) : "none", regs, pos, {
        g: ghosts,
        aux: {
          ...info,
          jsValue: mayBeCell(t),
          ...(t?.k === "ref"
            ? { ref: t, life: t.layout.lives, range: refRange(t) }
            : t?.k === "int"
              ? { range: t.range }
              : t?.k === "bool"
                ? { range: [0n, 1n], bool: true }
                : {}),
        },
      });
    if (d.ensures)
      nested(() => {
        d.params.forEach((x, i) => bind(x.name, given[i]));
        bind("result", { t: t!, v });
        for (const e of conjuncts(d.ensures!)) trust(promise(e), pos);
      }, true);
    return t ? { t, v } : UNIT;
  }
  function pass(d: { name: string; params: Param[] }, args: CV[], pos: Pos) {
    if (args.length !== d.params.length) err(pos, `"${d.name}" takes ${d.params.length} arguments`);
    const given = args.map((a, i) => coerce(a, type(d.params[i].ty), pos, type(d.params[i].ty).k === "bytes")),
      regs: Val[] = [],
      ghosts: Val[] = [],
      jsArgs: number[] = [];
    given.forEach((c, i) => {
      if (mayBeCell(c.t)) jsArgs.push(regs.length);
      if (c.t.k === "linear") emit("linuse", "none", [], pos, { g: [c.v!] });
      else if (c.t.k === "record" && c.t.owned) {
        regs.push(c.fields!.get("bits")!.v!);
        if (!d.params[i].ty.lent) emit("linuse", "none", [], pos, { g: [c.fields!.get("token")!.v!] });
      } else if (c.t.k === "bytes") {
        regs.push(c.ptr!, c.len!);
        ghosts.push(c.view!);
        if ("body" in d)
          need(
            cmp("le", c.len!, konst(c.t.of ? 1n << 32n : 1n << 40n, pos), pos),
            pos,
            "this is not too long to be passed",
            "bounds",
          );
      } else {
        regs.push(c.v ?? err(pos, `${nameOf(c.t)} cannot be passed`));
        if (c.t.k === "ref") ghosts.push(c.v!);
        if (c.base?.v) ghosts.push(c.base.v);
      }
    });
    return { given, regs, ghosts, jsArgs };
  }
  const owning = (t: T, bits: Val, pos: Pos): CV => (
    Object.assign((bits.aux ??= {}), { range: [4096n, MAXPTR], aligned: !(p.decls.get(nameOf(t)) as any)?.ends }),
    {
      t,
      fields: new Map([
        ["bits", int(bits, WORD)],
        [
          "token",
          int(emit("linnew", "ghost", [], pos, { aux: { name: nameOf(t) } }), { k: "linear", name: nameOf(t) }),
        ],
      ]),
    }
  );
  function foreign(d: Foreign, args: CV[], pos: Pos): CV {
    const { given, regs, ghosts, jsArgs } = pass(d, args, pos),
      t = d.ret && type(d.ret),
      writes = writesOf(d.writes, pos),
      word: Type = { pos, name: "word" };
    // What does not fit into the one register comes back through the frame.
    let more: (() => Val) | undefined;
    if (d.gives || t?.k === "bytes") {
      const it: Field = {
          pos,
          name: "it",
          ty: word,
          fixed: false,
          inline: false,
          cache: false,
          holds: false,
          at: { k: "num", v: 0n, pos },
        },
        l: Layout = { k: "layout", pos, name: `out ${serial++}`, lang: "c", lives: "scope", fields: [it], states: [] },
        slot = frameOf(l.name, l, 8, pos);
      regs.push(slot.v!);
      ghosts.push(slot.v!);
      writes.push(placeOf(l, it));
      more = () => loadScalar(slot, l, it, d.gives ? WORD : { k: "int", range: [0n, 1n << 40n] }, 8, pos).v!;
    }
    if (regs.length > 6) err(pos, `"${d.name}" needs more than six registers`);
    if (d.throws && (!/^(gc|js)$/.test(d.effect) || (t && !(t.k === "ref" && t.optional))))
      err(d.pos, "What throws gives none, or nothing");
    if (d.requires)
      nested(() => {
        d.params.forEach((x, i) => bind(x.name, given[i]));
        for (const e of conjuncts(d.requires!)) need(promise(e), pos, `what "${d.name}" requires`, "requires");
      }, true);
    const plain = t?.k === "bytes" || t?.k === "record",
      r = result(
        "call",
        plain ? { ...d, ret: word, ensures: undefined } : d,
        regs,
        ghosts,
        given,
        {
          symbol: d.symbol,
          effect: d.effect,
          writes,
          name: d.name,
          jsArgs,
          hushed: d.hushed,
          asks: d.asks,
          throws: d.throws,
          prompt: d.prompt,
          foreign: true,
        } as CallInfo,
        pos,
      );
    if (d.gives) bind(d.gives.name, owning(type(d.gives.ty), more!(), pos));
    if (t?.k === "record") return owning(t, r.v!, pos);
    if (t?.k !== "bytes") return r;
    const ptr = emit("narrow", "int", [r.v!], pos, { aux: { deps: [], name: "address", range: [0n, MAXPTR] } }),
      len = more!();
    return {
      t,
      ptr,
      len,
      view: emit("vroot", "ghost", [], pos, { g: [ptr, len], aux: { ...t, family: "constant", life: "js" } }),
    };
  }
  /** What stands for failure where a function is not inlined. */
  const failure = (t: T | undefined, pos: Pos) =>
    !t || t.k === "linear" || t.k === "ref" || (t.k === "record" && t.owned) || (t.k === "tagged" && t.name === "js")
      ? 0n
      : t.k === "int" && t.range
        ? t.range[0] === 1n
          ? 0n
          : t.range[1] + 1n
        : err(pos, "Nothing can stand for the failure of this");
  function callProc(fn: Fn, args: CV[], pos: Pos, onFail?: Target, ending = false): CV {
    if ((fn.releases && !act.fn.releases && !ending) || fn.name === "grow_pile")
      err(pos, "This is not called by hand", "linear");
    if (fn.entry!.legacy) err(pos, "Only what is outside calls this", "legacy");
    const sum = summaryOf(fn, at(pos)),
      { given, regs, ghosts, jsArgs } = pass(fn, args, pos),
      t = fn.ret && type(fn.ret),
      ghost = !t || t.k === "linear";
    if (t?.k === "bytes") err(pos, "Only what is outside gets bytes from a proc");
    if (fn.fallible) failure(t, pos);
    if (regs.length > 6) err(pos, `"${fn.name}" needs more than six registers`);
    const inTerms = (run: () => void) =>
      nested(() => {
        fn.params.forEach((x, i) => bind(x.name, given[i]));
        run();
      }, true);
    if (fn.requires)
      inTerms(() => {
        for (const e of conjuncts(fn.requires!)) need(promise(e), pos, `what "${fn.name}" requires`, "requires");
      });
    for (const c of given)
      if (
        c.t.k === "ref" &&
        framed(c) &&
        p.chain(c.t.layout).some(x => sum.families.includes(x.name) && x.states.some(o => o.rest))
      )
        emit("linneed", "none", [], pos, {
          g: [(loans.get(same(find(c.v!))) ?? err(pos, "This only changes while it is lent", "state")).token],
        });
    const wide: T | undefined = !fn.fallible
      ? ghost
        ? undefined
        : t.k === "ref"
          ? { ...t, state: undefined }
          : t.k === "record"
            ? WORD
            : t
      : ghost
        ? BOOL
        : t.k === "record"
          ? WORD
          : t.k === "ref"
            ? { ...t, state: undefined, optional: true }
            : t.k === "int"
              ? { k: "int", range: t.range?.[0] === 1n ? [0n, t.range[1]] : [t.range![0], failure(t, pos)] }
              : { k: "tagged", name: "slot" };
    const v = emit("call", wide ? tyOf(wide) : "none", regs, pos, {
      g: ghosts,
      aux: {
        symbol: fn.entry!.symbol,
        effect: sum.effect,
        writes: sum.writes,
        name: fn.name,
        jsArgs,
        dirty: sum.dirty,
        asks: sum.asks,
        hears: sum.hears,
        throws: sum.throws,
        leadsInto: sum.leadsInto,
        checked: true,
        jsValue: mayBeCell(wide),
        ...(wide?.k === "ref"
          ? { ref: wide, life: wide.layout.lives, range: refRange(wide) }
          : wide?.k === "int"
            ? { range: wide.range }
            : wide?.k === "bool"
              ? { range: [0n, 1n], bool: true }
              : {}),
      },
    });
    for (const family of sum.families) emit("changed", "none", [], pos, { aux: { family } });
    let r: CV = wide ? { t: wide, v } : UNIT;
    if (fn.fallible) {
      const no = failTo(onFail, pos);
      if (ghost) test(v, no, pos);
      else if (t.k === "record") {
        test(cmp("ne", v, konst(0, pos, "word"), pos), no, pos);
        if (!cur) return NEVER;
        return owning(t, emit("cast", "word", [v], pos, { aux: { wraps: true } }), pos);
      } else if (t.k === "ref") r = narrow(r, { pos, path: ["some"] }, no);
      else if (t.k === "int") {
        test(cmp("ne", v, konst(failure(t, pos), pos), pos), no, pos);
        r = coerce(r, t, pos);
      } else r = narrow(r, { pos, path: ["value"] }, no);
      if (cur && sum.throws) emit("calm", "none", [], pos, { g: [v] });
    }
    if (t?.k === "linear") return int(emit("linnew", "ghost", [], pos, { aux: { name: t.name.toLowerCase() } }), t);
    if (ghost) return UNIT;
    if (t.k === "record") return owning(t, v, pos);
    if (t.k === "ref" && t.state) r = narrowed(r, ...p.state(t.layout, t.state.name)!, [], pos);
    if (fn.ensures)
      inTerms(() => {
        bind("result", r);
        for (const e of conjuncts(fn.ensures!)) trust(promise(e), pos);
      });
    return r;
  }

  // ── Reading and writing at a cursor ──
  const reader = (pos: Pos) => input ?? err(pos, "There is nothing to read here"),
    writer = (pos: Pos) => output ?? err(pos, "There is nothing to write to here");
  const here = (c: Cursor, pos: Pos) => getVar(c.cur, pos).v!,
    move = (c: Cursor, to: Val, pos: Pos) => setVar(c.cur, int(to, c.mark), pos);
  const endOf = (c: Cursor, pos: Pos) => add(c.view.ptr!, c.view.len!, pos);
  const loadAt = (view: Val, a: Val, off: number, w: number, pos: Pos) =>
    emit("load", w === 8 ? "word" : "int", [a], pos, {
      imm: BigInt(off),
      g: [view],
      aux: { w, place: { family: "", lo: 0, hi: Infinity }, name: "bytes", fixed: true },
    });
  /** Goes on if the bytes at `a` are `text`. Chunks overlap rather than shrink. */
  function literal(view: Val, a: Val, text: string, caseless: boolean, no: Target, pos: Pos) {
    const b = bytesOf(text);
    for (let o = 0; o < b.length && cur;) {
      const left = b.length - o,
        fits = [8, 4, 2, 1].find(w => w <= b.length)!;
      let w = [1, 2, 4, 8].find(x => x >= left) ?? 8,
        start = o;
      if (w > left) {
        if (w <= fits) start = b.length - w;
        else w = fits;
      }
      const part = b.subarray(start, start + w),
        fold = le(part.map(c => (caseless && /[a-z]/i.test(String.fromCharCode(c)) ? 0x20 : 0))),
        ty = w === 8 ? "word" : "int";
      let v = loadAt(view, a, start, w, pos);
      if (fold) v = emit("or", ty, [v, konst(fold, pos, ty)], pos);
      test(cmp("eq", v, konst(le(part) | fold, pos, ty), pos), no, pos);
      o = start + w;
    }
  }
  function lookingAt(what: CV, advance: boolean, no: Target, pos: Pos, caseless = false) {
    const c = reader(pos),
      a = here(c, pos);
    if (what.t.k === "chars") {
      if (what.set![0])
        err(pos, "The end of the input is marked by 0, so 0 cannot be among these characters", "bounds");
      test(member(loadAt(c.view.view!, a, 0, 1, pos), what.set!, pos), no, pos);
    } else if (what.t.k === "lit" && !what.text!.includes("\0") && what.text!.length)
      literal(c.view.view!, a, what.text!, caseless, no, pos);
    else err(pos, "Expected characters or a text without 0");
    if (cur && advance) move(c, plus(a, what.text?.length ?? 1, pos), pos);
  }
  function member(x: Val, set: Uint8Array, pos: Pos): Val {
    const runs: [number, number][] = [];
    set.forEach((on, c) => {
      if (on) {
        if (runs.at(-1)?.[1] === c - 1) runs.at(-1)![1] = c;
        else runs.push([c, c]);
      }
    });
    need(cmp("le", konst(0, pos), x, pos), pos, "it is a byte");
    need(cmp("le", x, konst(255, pos), pos), pos, "it is a byte");
    return emit("inset", "bool", [x], pos, { aux: { set, runs, table: rodata(set, 64) } });
  }
  function room(n: Val, pos: Pos, no?: Target): CV {
    const c = writer(pos),
      a = here(c, pos),
      to = add(a, n, pos);
    if (no) {
      test(cmp("le", to, endOf(c, pos), pos), no, pos);
      if (!cur) return NEVER;
    }
    move(c, to, pos);
    return slice(c.view, a, n, pos, { spill: c.t.spill });
  }
  function putLiteral(text: string, pos: Pos, no?: Target) {
    const b = bytesOf(text),
      r = room(konst(b.length, pos), pos, no),
      spill = writer(pos).t.spill;
    for (let o = 0; o < b.length && cur;) {
      const left = b.length - o,
        w = [1, 2, 4, 16, 32].find(x => x >= left && x - left <= spill) ?? [32, 16, 8, 4, 2, 1].find(x => x <= left)!,
        part = new Uint8Array(w);
      part.set(b.subarray(o, o + w));
      access(r, konst(o, pos), w, pos, w > 8 ? vconst(part, pos) : konst(le(part), pos, "word"));
      o += w;
    }
  }

  // ── Conditions ──
  function cond(e: Expr, yes: Block, no: Block) {
    if (!cur) return;
    if (e.k === "bin" && (e.op === "&&" || e.op === "||")) {
      const mid = block(e.pos);
      if (e.op === "&&") {
        cond(e.a, mid, no);
        enter(mid);
        return cond(e.b, yes, no);
      }
      nested(() => cond(e.a, yes, mid));
      enter(mid);
      return nested(() => cond(e.b, yes, no));
    }
    if (e.k === "un" && e.op === "!") return nested(() => cond(e.a, no, yes));
    const miss: Target = { block: no, depth: scopes.length };
    if (e.k === "is") {
      if (e.pat.path[0] === "none")
        return cond({ k: "is", a: e.a, pat: { pos: e.pos, path: ["some"] }, pos: e.pos }, no, yes);
      const c = e.pat.path[0] === "there" ? expr(e.a, miss) : narrow(expr(e.a), e.pat, miss);
      if (e.pat.bind) bind(e.pat.bind, c);
      return jump(yes);
    }
    if (e.k === "eat" || e.k === "next") {
      lookingAt(expr(e.what), e.k === "eat", miss, e.pos);
      return jump(yes);
    }
    const c = expr(e);
    if (cur) branch(coerce(c, BOOL, e.pos).v!, yes, no, e.pos);
  }
  const anyOf = (t: T, pos: Pos): T => (t.k !== "int" ? t : t.enumName ? type({ pos, name: t.enumName }) : INT);
  /** Joins the values of several ways through an `if`, a `match` or an `else`. */
  function joined(pos: Pos, run: (give: (c: CV) => void) => void): CV {
    const done = block(pos);
    let out: Var | undefined,
      unit = false;
    run(c => {
      if (!cur) return;
      if (/^(unit|lit|none|chars|never)$/.test(c.t.k) && !out) unit = true;
      if (!unit) setVar((out ??= declare(anyOf(c.t, pos))), c, pos);
      jump(done);
    });
    enter(done);
    return !cur ? NEVER : out && !unit ? getVar(out, pos) : UNIT;
  }
  function valueOf(body: Stmt[], wanted: boolean): CV {
    return nested(() => {
      const last = body.at(-1);
      if (!wanted || last?.k !== "expr") {
        stmts(body);
        return UNIT;
      }
      stmts(body.slice(0, -1));
      return cur ? expr(last.e, undefined, true) : NEVER;
    });
  }
  function match(e: Extract<Expr, { k: "match" }>, onFail: Target | undefined, wanted: boolean): CV {
    const on = e.on && expr(e.on),
      rest = e.arms.find(a => !a.values && !a.pat),
      arms = e.arms.filter(a => a !== rest);
    return joined(e.pos, give => {
      const otherwise = target(),
        run = (a: Arm) => give(valueOf(a.body, wanted));
      if (on?.t.k === "int" && arms.every(a => a.values)) {
        const cases: [bigint, Block][] = [],
          bodies = arms.map(a => {
            const b = block(a.pos);
            for (const v of a.values!) cases.push([p.constant(v), b]);
            return b;
          }),
          en = on.t.enumName && p.get("enum", on.t.enumName, e.pos);
        const missing = en && en.items.filter(i => !cases.some(c => c[0] === p.constant(i[1])));
        if (!rest && (!missing || missing.length))
          err(e.pos, missing ? `No arm covers ${missing[0][0]}` : "An `else` arm is missing", "total");
        if (cases.some((c, i) => c[0] < 0n || c[0] > 255n || cases.findIndex(o => o[0] === c[0]) < i))
          err(e.pos, "The cases are different bytes");
        const def = rest ? otherwise.block : bodies.at(-1)!;
        cur!.term = { t: "switch", v: on.v!, cases: cases.filter(c => c[1] !== def), def };
        for (const b of new Set([...bodies, def])) b.preds.push(cur!);
        cur = null;
        arms.forEach((a, k) => {
          enter(bodies[k]);
          run(a);
        });
      } else if (on?.t.k === "bytes") {
        const words = arms.flatMap((a, k) => a.values!.map(v => [(v as any).v as string, k] as const)),
          bodies = arms.map(a => block(a.pos));
        byName(on, words, e.caseless, bodies, otherwise, e.pos);
        arms.forEach((a, k) => {
          enter(bodies[k]);
          if (cur) run(a);
        });
      } else
        for (const a of arms) {
          const next = target();
          if (a.values && a.values.length > 1) err(a.pos, "This takes one case at a time");
          nested(() => {
            if (on) {
              const c = narrow(
                on,
                a.pat ?? { pos: a.pos, path: [(a.values![0] as any).name ?? err(a.pos, "Expected a case")] },
                next,
              );
              if (a.pat?.bind) bind(a.pat.bind, c);
            } else lookingAt(expr(a.values![0]), true, next, a.pos);
            if (cur) run(a);
          });
          enter(next.block);
          if (!cur) break;
        }
      leave(otherwise);
      enter(otherwise.block);
      if (cur) {
        if (rest) run(rest);
        else leave(failTo(onFail, e.pos));
      }
    });
  }
  /** The length finds a bit for every letter that such a name can start with. That turns away most of the names that are none of them. */
  function byName(
    on: CV,
    words: readonly (readonly [string, number])[],
    caseless: boolean,
    bodies: Block[],
    otherwise: Target,
    pos: Pos,
  ) {
    if ((on.t as BytesT).slack < 8) err(pos, "Matching names needs 8 readable bytes behind them", "bounds");
    if (words.some(w => w[0].length > 31)) err(pos, "Too long");
    // For a name without bytes, all bits are alike.
    const firsts = new Uint32Array(32),
      first = loadAt(on.view!, on.ptr!, 0, 1, pos);
    for (const [w] of words) firsts[w.length] |= w ? 1 << (w.charCodeAt(0) & 31) : -1;
    need(cmp("lt", on.len!, konst(32, pos), pos), pos, "the name has less than 32 bytes", "bounds");
    test(
      emit(
        "bit",
        "bool",
        [
          access(
            constantBytes(new Uint8Array(firsts.buffer), pos),
            emit("mul", "int", [on.len!, konst(4, pos)], pos),
            4,
            pos,
          ),
          first,
        ],
        pos,
      ),
      otherwise,
      pos,
    );
    for (const [n, ws] of Map.groupBy(words, w => w[0].length)) {
      const other = target();
      test(cmp("eq", on.len!, konst(n, pos), pos), other, pos);
      for (const [text, arm] of ws) {
        const next = target();
        literal(on.view!, on.ptr!, text, caseless, next, pos);
        jump(bodies[arm]);
        enter(next.block);
      }
      leave(otherwise);
      enter(other.block);
    }
    leave(otherwise);
  }

  // ── Expressions ──
  const CMP: Record<string, [string, boolean]> = {
    "==": ["eq", false],
    "!=": ["ne", false],
    "<": ["lt", false],
    "<=": ["le", false],
    ">": ["lt", true],
    ">=": ["le", true],
  };
  const OPS: Record<string, string> = {
    "&": "and",
    "|": "or",
    "^": "xor",
    "<<": "shl",
    ">>": "shr",
    "+%": "addw",
    "-%": "subw",
    "*%": "mulw",
    "+": "add",
    "-": "sub",
    "*": "mul",
  };
  function fold(op: string, a: bigint, b: bigint): bigint | undefined {
    switch (op) {
      case "add":
        return a + b;
      case "sub":
        return a - b;
      case "mul":
        return a * b;
      case "eq":
        return a === b ? 1n : 0n;
      case "ne":
        return a !== b ? 1n : 0n;
      case "lt":
        return a < b ? 1n : 0n;
      case "le":
        return a <= b ? 1n : 0n;
      case "and":
        return a & b;
      case "or":
        return a | b;
      case "shl":
        if (unsigned(b) < 64n) return a << b;
    }
  }
  function binary(e: Extract<Expr, { k: "bin" }>): CV {
    if (e.op === "&&" || e.op === "||") return asBool(e);
    let a = expr(e.a),
      b = expr(e.b);
    if (!cur) return NEVER;
    const pos = e.pos,
      c = CMP[e.op];
    if (a.t.k === "mark" && b.t.k === "mark") coerce(b, a.t, pos);
    if (c && (a.t.k === "ref" || a.t.k === "tagged" || a.t.k === "bool" || a.t.k === "mark")) {
      if (a.t.k !== "mark" && e.op !== "==" && e.op !== "!=") err(pos, `${nameOf(a.t)} has no order`);
      if (a.t.k === "tagged" || b.t.k === "tagged") {
        const t = a.t.k === "tagged" ? a.t : b.t;
        a = coerce(a, t, pos);
        b = coerce(b, t, pos);
      } else if (a.t.k !== b.t.k) err(pos, `${nameOf(a.t)} cannot be compared with ${nameOf(b.t)}`);
      return int(c[1] ? cmp(c[0], b.v!, a.v!, pos) : cmp(c[0], a.v!, b.v!, pos), BOOL);
    }
    if (a.t.k === "mark" && b.t.k === "mark" && e.op === "-") return int(exactly("sub", "int", [a.v!, b.v!], pos));
    if (a.t.k === "mark" && (e.op === "+" || e.op === "-"))
      return int(exactly(OPS[e.op], "int", [a.v!, coerce(b, INT, pos).v!], pos), a.t);
    const shift = e.op === "<<" || e.op === ">>",
      word = a.t.k === "word" || (!shift && b.t.k === "word") || (e.op.endsWith("%") && e.op.length === 2);
    a = coerce(a, word ? WORD : INT, pos);
    b = coerce(b, word && !shift ? WORD : INT, pos);
    const op = c ? c[0] : OPS[e.op],
      [x, y] = c?.[1] ? [b.v!, a.v!] : [a.v!, b.v!];
    if (x.isConst && y.isConst && op && fold(op, x.imm, y.imm) !== undefined)
      return int(konst(fold(op, x.imm, y.imm)!, pos, c ? "bool" : word ? "word" : "int"), c ? BOOL : word ? WORD : INT);
    if (c) return int(cmp(word && /^l/.test(op) ? op + "u" : op, x, y, pos), BOOL);
    if (e.op === "/" || e.op === "%") {
      if (word || !y.isConst || y.imm <= 0n) err(pos, "Only a constant above 0 divides", "total");
      need(cmp("le", konst(0, pos), x, pos), pos, "it is not negative");
      need(cmp("le", x, konst(0xffffffffn, pos), pos), pos, "it has 32 bits");
      const q = emit("div", "int", [x, y], pos, { aux: { range: [0n, 0xffffffffn / y.imm] } });
      return int(e.op === "/" ? q : emit("sub", "int", [x, emit("mul", "int", [q, y], pos)], pos));
    }
    if (word && /^(add|sub|mul)$/.test(op))
      err(pos, `A word has no ${e.op}: use ${e.op}% or turn it into a number with int()`);
    if (shift) {
      need(cmp("le", konst(0, pos), y, pos), pos, "the shift is not negative");
      need(cmp("lt", y, konst(64, pos), pos), pos, "the shift is below 64");
    }
    if (!word && e.op === "<<") {
      if (!y.isConst || unsigned(y.imm) > 62n) err(pos, "Shift a word instead");
      return int(exactly("mul", "int", [x, konst(1n << y.imm, pos)], pos));
    }
    if (!word && !/^(add|sub|mul)$/.test(op))
      for (const v of shift ? [x] : [x, y])
        if (!v.isConst || v.imm < 0n) need(cmp("le", konst(0, pos), v, pos), pos, "it is not negative");
    return int(
      (/^(add|sub|mul)$/.test(op) ? exactly : emit)(op, word ? "word" : "int", [x, y], pos),
      word ? WORD : INT,
    );
  }
  const asBool = (e: Expr) =>
    joined(e.pos, give =>
      nested(() => {
        const y = block(e.pos),
          n = block(e.pos);
        cond(e, y, n);
        enter(y);
        if (cur) give(int(konst(1, e.pos, "bool"), BOOL));
        enter(n);
        if (cur) give(int(konst(0, e.pos, "bool"), BOOL));
      }),
    );
  const WIDE: Record<string, number> = { u8: 1, u16: 2, u32: 4, u64: 8, v16: 16, v32: 32 };
  const wideType = (w: number): T => (w > 8 ? { k: "vec", w } : w === 8 ? WORD : INT);

  let filling: Expr | undefined,
    cursors = 0;
  function builtin(name: string, e: Extract<Expr, { k: "call" }>, onFail?: Target): CV | undefined {
    const pos = e.pos,
      arg = (i: number, t?: T) => (t ? coerce(expr(e.args[i]), t, pos) : expr(e.args[i])),
      trusted = () => act.fn.trusted || err(pos, `Only a primitive may use ${name}()`, "trusted");
    if (!BUILT_IN.has(name)) return;
    const vec = () => {
        const a = arg(0);
        return a.t.k === "vec" ? a : err(pos, "Expected a vector");
      },
      width = (i: number) => {
        const w = Number(p.constant(e.args[i]));
        return w === 16 || w === 32 ? w : err(pos, "A vector has 16 or 32 bytes");
      };
    switch (name) {
      case "ctz":
      case "clz":
      case "popcnt":
        return int(emit(name, "int", [arg(0, WORD).v!], pos));
      case "first": {
        const m = arg(0, WORD).v!;
        if (!m.aux?.w || !/mask/.test(m.op)) err(pos, "Expected the bits of a vector");
        return int(emit("ctzw", "int", [m], pos, { aux: { w: m.aux.w, range: [0n, BigInt(m.aux.w)] } }));
      }
      case "bswap":
        return int(emit(name, "word", [arg(0, WORD).v!], pos), WORD);
      case "low": {
        const x = arg(0, WORD).v!,
          n = arg(1, { k: "int", range: [0n, 255n] }).v!;
        return int(emit("bzhi", "word", [x, n], pos), WORD);
      }
      case "min":
      case "max": {
        const a = arg(0, INT).v!,
          b = arg(1, INT).v!;
        return int(emit("select", "int", [cmp("lt", a, b, pos), ...(name === "min" ? [a, b] : [b, a])], pos));
      }
      case "pick": {
        const c = arg(0, BOOL).v!,
          a = arg(1),
          b = coerce(arg(2), a.t.k === "int" ? INT : a.t, pos);
        if (a.t.k === "vec") err(pos, "One is picked of numbers");
        if (!/^(int|word|bool)$/.test(a.t.k)) trusted();
        return int(emit("select", tyOf(a.t), [c, a.v!, b.v!], pos), a.t.k === "int" ? INT : a.t);
      }
      case "bits": {
        const a = arg(0);
        usedWhole(a, pos);
        return a.t.k === "int" || a.t.k === "bool" || trusted()
          ? int(emit("cast", "word", [(a.v ?? a.ptr)!], pos, { aux: { wraps: true } }), WORD)
          : undefined;
      }
      case "int": {
        const a = arg(0);
        if (a.t.k === "bool") return int(emit("cast", "int", [a.v!], pos));
        return int(exactly("cast", "int", [coerce(a, WORD, pos).v!], pos));
      }
      case "sext32":
        return int(emit("sext32", "int", [arg(0, WORD).v!], pos));
      case "slack":
      case "spill":
      case "known":
        if (!act.fn.trusted && active.some(x => x.entry)) err(pos, "This is not the same where it is written out");
        if (contract) err(pos, "This is not the same for both sides", "requires");
        if (name !== "known") return int(konst((arg(0).t as BytesT)[name], pos));
        {
          const a = arg(0);
          return int(konst(a.v?.isConst ? 1 : 0, pos, "bool"), BOOL);
        }
      case "highs": {
        const a = vec();
        return int(emit("vmask", "word", [a.v!], pos, { aux: { w: (a.t as any).w } }), WORD);
      }
      case "differ": {
        const a = vec();
        return int(emit("vdiffer", "word", [a.v!, arg(1, a.t).v!], pos, { aux: { w: (a.t as any).w } }), WORD);
      }
      case "eat_caseless":
        lookingAt(arg(0), true, failTo(onFail, pos), pos, true);
        return UNIT;
      case "size_of":
        return int(konst(p.constant(e), pos));
      case "spare_stack":
        trusted();
        f.reserve = Number(p.constant(e.args[0]));
        return int(emit("reserve", "word", [], pos), WORD);
      case "lasting": {
        trusted();
        const a = arg(0);
        return { ...a, t: { ...a.t, lasting: true } as T };
      }
      case "let_go": {
        trusted();
        const { kept } = loans.get(same(find(arg(0).v!))) ?? err(pos, "Only the owner of the frame does this", "state");
        if (kept) emit("unpin", "none", [], pos, { g: [kept] });
        return UNIT;
      }
      case "resting": {
        const r = arg(0),
          frame = same(find(r.v!));
        if (!framed(r) || loans.has(frame)) err(pos, "Only what the frame has not lent is at rest", "state");
        emit("linnone", "none", [], pos, { aux: { loan: frame } });
        return narrowed(base(r), ...restOf(r, pos), [], pos);
      }
      case "stack_pointer":
        trusted();
        return int(emit("sp", "word", [], pos), WORD);
      case "assumed": {
        trusted();
        const r = arg(0),
          [l, s] = p.state((r.t as RefT).layout, (e.args[1] as any).name)!;
        return narrowed(r, l, s, [], pos);
      }
      case "either": {
        const a = vec();
        return int(emit("vor", tyOf(a.t), [a.v!, arg(1, a.t).v!], pos), a.t);
      }
      case "outside":
      case "inside": {
        // A bit for every byte of the vector that is not among the characters.
        const a = vec(),
          w = (a.t as any).w,
          set = arg(1).set ?? err(pos, "Expected characters"),
          plan =
            scanPlan(name === "inside" ? set.map(x => +!x) : set) ??
            err(pos, "There is no vector test for these characters");
        return int(
          emit("stopmask", "word", [a.v!, ...plan.tables.map(t => vconst(w === 16 ? t : [...t, ...t], pos))], pos, {
            aux: { w, plan },
          }),
          WORD,
        );
      }
      case "ahead": {
        const c = reader(pos),
          w = width(0);
        return int(
          emit("vload", w === 16 ? "v16" : "v32", [here(c, pos)], pos, {
            g: [c.view.view!],
            aux: { w, place: { family: "", lo: 0, hi: Infinity }, name: "bytes", fixed: true },
          }),
          { k: "vec", w },
        );
      }
      case "advance": {
        const c = reader(pos),
          to = add(here(c, pos), arg(0, INT).v!, pos);
        need(cmp("le", c.view.ptr!, to, pos), pos, "the cursor stays inside the input", "bounds");
        need(cmp("le", to, endOf(c, pos), pos), pos, "the cursor stays inside the input", "bounds");
        move(c, to, pos);
        return UNIT;
      }
      case "room":
        trusted();
        return room(arg(0, INT).v!, pos, onFail);
      case "from_mark": {
        const c = reader(pos),
          m = arg(0, c.mark).v!;
        return slice(c.view, m, emit("sub", "int", [endOf(c, pos), m], pos), pos, { text: true });
      }
      case "rewind": {
        const c = writer(pos),
          to = arg(0, c.mark).v!;
        if (!act.fn.trusted) need(cmp("le", to, here(c, pos), pos), pos, "this goes back", "init");
        move(c, to, pos);
        return UNIT;
      }
      case "within_page": {
        // The 32 bytes from a readable address are readable if no page ends among them.
        const v = arg(0, type({ pos, name: "bytes" })),
          low = emit("and", "int", [plus(v.ptr!, 32, pos), konst(4096 - 32, pos)], pos);
        test(cmp("ne", low, konst(0, pos), pos), failTo(onFail, pos), pos);
        return int(access(v, konst(0, pos), 32, pos, undefined, low), { k: "vec", w: 32 });
      }
      case "with_lead": {
        // What is in front of a readable address is readable as far as the page goes.
        const v = arg(0, type({ pos, name: "bytes" })),
          n = Number(p.constant(e.args[1])),
          no = n > 0 && n <= 2048 ? failTo(onFail, pos) : err(pos, "A page has less", "bounds"),
          low = emit("and", "int", [v.ptr!, konst(4096 - n, pos)], pos);
        need(cmp("lt", konst(0, pos), v.len!, pos), pos, "there is a first byte", "bounds");
        test(cmp("ne", low, konst(0, pos), pos), no, pos);
        const r = slice(v, v.ptr!, v.len!, pos, { lead: n });
        r.view!.g.push(low);
        r.view!.aux = { ...r.view!.aux, paged: true };
        return r;
      }
      case "behind": {
        const v = arg(0, type({ pos, name: "bytes" })),
          n = Number(p.constant(e.args[1]));
        if (n < 0) err(pos, "This is in front", "bounds");
        return slice(v, plus(v.ptr!, n, pos), plus(v.len!, -n, pos), pos, { lead: n, spill: (v.t as BytesT).spill });
      }
      case "none_in": {
        const v = arg(0);
        if (!(v.t as BytesT).blank) err(pos, "Expected room");
        return slice(v, v.ptr!, konst(0, pos), pos, { blank: false });
      }
      case "more": {
        // Zeros, unless all of them are about to be written. Or rows that are valid with any bits, which hold zeros or what they have held before.
        const mine = filling === e,
          filled = mine || act.fn.trusted,
          [r, l, fl] = pileAt(e.args[0]) ?? err(pos, "Expected a pile"),
          t = pileType(fl, true),
          n = arg(1, { k: "int", range: [0n, 1n << 42n] }).v!;
        if (t.of && (t.of.base || t.of.always || t.of.states.length || !t.of.fields.every(p.anyBits)))
          err(pos, "These rows are added one by one", "init");
        // What the outside leaves as it was has not been spilled there.
        if (!t.of && !fl.outside !== !(act.fn.trusted && !mine))
          err(pos, fl.outside ? "This is filled from outside" : "This is not filled from outside", "init");
        const count = pileMore(r, l, fl, n, pos, mine && !t.of);
        if (t.of) return UNIT;
        const added = pileRoot(
          r,
          l,
          fl,
          { ...t, lead: 64, slack: 32, spill: 32 },
          add(pilePart(r, l, fl, 0, pos), count, pos),
          n,
          pos,
        );
        added.view!.aux.unfilled = filled;
        added.view!.aux.alone = mine;
        if (!filled) {
          if (n.isConst && n.imm === 1n) access(added, konst(0, pos), 1, pos, konst(0, pos));
          else library("clear", [added], pos);
        }
        return added;
      }
      case "whole": {
        // All the bytes, with room around them even if there are none.
        const [r, l, fl] = pileAt(e.args[0]) ?? err(pos, "Expected a pile"),
          t = pileType(fl, true);
        if (t.of) err(pos, "Expected bytes");
        const count = pileMore(r, l, fl, konst(0, pos), pos);
        return pileRoot(
          r,
          l,
          fl,
          { ...t, lead: 64, slack: 32, spill: fl.outside ? 0 : 32 },
          pilePart(r, l, fl, 0, pos),
          count,
          pos,
        );
      }
      case "less": {
        const [r, l, fl] = pileAt(e.args[0]) ?? err(pos, "Expected a pile"),
          t = pileType(fl, true),
          n = arg(1, INT).v!;
        if (t.of && p.owns(t.of)) err(pos, "What these rows own would be lost", "linear");
        if (t.of?.fields.some(x => x.fixed)) err(pos, "These rows do not change", "state");
        need(cmp("le", konst(0, pos), n, pos), pos, "it is not negative", "bounds");
        need(cmp("le", n, pilePart(r, l, fl, 1, pos), pos), pos, "the pile holds that many", "bounds");
        setPileCount(r, l, fl, n, pos);
        return UNIT;
      }
      case "padded": {
        const v = arg(0),
          r = slice(v, v.ptr!, v.len!, pos, {
            lead: 64,
            slack: 32,
            spill: (v.t as BytesT).mut && !find(v.view!).aux?.outside ? 32 : 0,
          });
        r.view!.aux = { ...r.view!.aux, padded: true };
        return r;
      }
      case "give_pile": {
        if (!act.fn.releases) err(pos, "A pile is given back with its owner", "linear");
        const [r, l, fl] = pileAt(e.args[0])!;
        library(
          "free_pile",
          [
            int(emit("cast", "word", [pilePart(r, l, fl, 0, pos)], pos, { aux: { wraps: true } }), WORD),
            int(fl.room ? pilePart(r, l, fl, 2, pos) : konst(0, pos)),
          ],
          pos,
        );
        return UNIT;
      }
      case "furnish":
      case "give_furniture": {
        const r = arg(0),
          l = (r.t as RefT).layout,
          home = l?.fields.find(x => x.name === "%furniture") ?? err(pos, "Nothing here starts with room"),
          old = loadScalar(r, l, home, WORD, 8, pos).v!,
          piles = l.fields.filter(x => x.room);
        if ((r.t as RefT).frozen) err(pos, "This cannot be written", "state");
        const keep = (v: Val) => {
          const [base, off] = address(r.v!, pos),
            place = placeOf(l, home);
          emit("store", "none", [base, v], pos, {
            imm: BigInt(off + place.lo),
            g: [r.v!],
            aux: { w: 8, place, name: home.name, benign: true },
          });
        };
        if (name === "give_furniture") {
          if (!act.fn.releases) err(pos, "This is given back with its owner", "linear");
          library("free_pile", [int(old, WORD), int(konst(0, pos))], pos);
          return UNIT;
        }
        if (p.flags.get("APART")) return UNIT;
        const used = block(pos),
          empty = block(pos),
          starts: number[] = [];
        branch(
          cmp(
            "eq",
            piles.reduce(
              (all, x) =>
                emit(
                  "or",
                  "word",
                  [all, emit("cast", "word", [pilePart(r, l, x, 0, pos)], pos, { aux: { wraps: true } })],
                  pos,
                ),
              old,
            ),
            konst(0, pos, "word"),
            pos,
          ),
          empty,
          used,
          pos,
        );
        enter(used);
        stmt({ k: "trap", pos });
        enter(empty);
        let end = 0;
        for (const x of piles) {
          starts.push(end);
          end += (x.room! * (pileType(x, true).scale ?? 1) + 127) & ~31;
        }
        const at = emit("narrow", "int", [library("take_furniture", [int(konst(end, pos))], pos).v!], pos, {
          aux: { deps: [], name: "address", range: [4096n, MAXPTR - BigInt(end)] },
        });
        keep(at);
        piles.forEach((x, i) => {
          setPileCount(r, l, x, plus(at, starts[i], pos), pos, 0);
          setPileCount(r, l, x, konst(x.room!, pos), pos, 2);
        });
        return UNIT;
      }
      case "withdraw": {
        const from = e.args[0].k === "member" ? e.args[0] : err(pos, "Expected a field"),
          r = expr(from.a),
          [l, fl] = fieldOf(r, from.name, pos),
          t = type(fl.ty);
        if (t.k !== "record" || !t.owned || (r.t as RefT).frozen) err(pos, "Nothing can be taken from here", "linear");
        const old = loadScalar(r, l, fl, WORD, 8, pos).v!;
        test(cmp("ne", old, konst(0, pos, "word"), pos), failTo(onFail, pos), pos);
        if (!cur) return NEVER;
        storeField(r, from.name, { t: { k: "none" } }, pos, { init: true });
        return owning(t, emit("cast", "word", [old], pos, { aux: { wraps: true } }), pos);
      }
      case "add": {
        const pile = pileAt(e.args[0]);
        if (pile) {
          const made = e.args[1],
            t = pileType(pile[2], true);
          if (
            !t.of ||
            made.k !== "record" ||
            made.name !== t.of.name ||
            t.of.states.length ||
            t.of.fields.some(x => x.init) ||
            made.fields.some(i => i.each)
          )
            return err(pos, "Expected a row");
          const values = made.fields.map(i => expr(i.e)),
            count = pileMore(...pile, konst(1, pos), pos),
            r = rowOf(pileRoot(...pile, t, pilePart(...pile, 0, pos), plus(count, 1, pos), pos), count, pos);
          initialize(r, t.of, undefined, made.fields, values, pos, false);
          return r;
        }
        const to = lookup((e.args[0] as any).name),
          rows = arg(0),
          space = e.args.length === 3 ? arg(1) : err(pos, "Expected rows, their room and a row"),
          t = rows.t as BytesT,
          made = e.args[2];
        if (
          !to ||
          !("key" in to) ||
          !t.of ||
          t.blank ||
          !t.mut ||
          (space.t as BytesT).of !== t.of ||
          !(space.t as BytesT).blank ||
          t.of.states.length ||
          t.of.fields.some(x => x.fixed) ||
          made.k !== "record" ||
          made.name !== t.of.name
        )
          return err(pos, "Expected rows, their room and a row");
        const values = made.fields.map(i => expr(i.e)),
          more = slice(space, rows.ptr!, plus(rows.len!, 1, pos), pos, { blank: false });
        more.view!.g.push(rows.view!);
        more.view!.aux = { ...more.view!.aux, grown: true };
        const r = rowOf(more, rows.len!, pos);
        initialize(r, t.of, undefined, made.fields, values, pos, true);
        setVar(to, more, pos);
        return r;
      }
      case "rows_at":
      case "bytes_at": {
        trusted();
        const t = type(
            name === "rows_at"
              ? { pos, name: "rows", layout: (e.args[0] as any).name }
              : { pos, name: "bytes", mut: true, spill: Number(p.constant(e.args[0])) },
          ) as BytesT,
          ptr = emit("narrow", "int", [arg(1, WORD).v!], pos, {
            aux: { deps: [], name: "address", range: [0n, MAXPTR] },
          }),
          len = arg(2, INT).v!;
        return {
          t,
          ptr,
          len,
          view: emit("vroot", "ghost", [], pos, {
            g: [ptr, len],
            aux: { ...t, family: name === "rows_at" ? "constant" : "fresh bytes", life: "thread" },
          }),
        };
      }
      case "splat": {
        const w = width(1),
          a = arg(0, { k: "int", range: [0n, 255n] }).v!;
        return int(
          a.isConst
            ? vconst(new Uint8Array(w).fill(Number(a.imm)), pos)
            : emit("vsplat", w === 16 ? "v16" : "v32", [a], pos),
          { k: "vec", w },
        );
      }
      case "alike": {
        const a = vec();
        return int(emit("vsame", "word", [a.v!, arg(1, a.t).v!], pos, { aux: { w: (a.t as any).w } }), WORD);
      }
      case "both":
      case "look_up": {
        const a = vec();
        return int(
          emit("vop", tyOf(a.t), [a.v!, arg(1, a.t).v!], pos, { aux: { name: name === "both" ? "vpand" : "vpshufb" } }),
          a.t,
        );
      }
      // Any good mixture does.
      case "scrambled": {
        const t: T = { k: "vec", w: 16 },
          x = arg(0, t).v!,
          vop = (name: string, a: Val, b: Val) => emit("vop", "v16", [a, b], pos, { aux: { name } });
        return int(
          vop(
            "vpaddq",
            emit("vcross", "v16", [vop("vpxor", x, arg(1, t).v!)], pos),
            emit("vturn", "v16", [x], pos, { imm: 0x4en }),
          ),
          t,
        );
      }
      case "first_word":
        return int(emit("vfirst", "word", [arg(0, { k: "vec", w: 16 }).v!], pos), WORD);
      case "in_lanes":
        return int(emit("vquad", "v32", [arg(0, WORD).v!], pos), { k: "vec", w: 32 });
      case "lanes_alike":
      case "bytes_alike":
      case "unlike":
      case "smaller": {
        const a = vec();
        return int(
          emit("vop", tyOf(a.t), [a.v!, arg(1, a.t).v!], pos, {
            aux: {
              name: { lanes_alike: "vpcmpeqq", bytes_alike: "vpcmpeqb", unlike: "vpxor", smaller: "vpminub" }[name],
            },
          }),
          a.t,
        );
      }
      case "each_lane": {
        const w = width(0),
          fn = p.get("table", (e.args[1] as any).name, pos),
          items = (fn.items as Expr[]).map(x => Number(p.constant(x)));
        return int(
          vconst(
            Array.from({ length: w }, (_, i) => items[i % items.length]),
            pos,
          ),
          { k: "vec", w },
        );
      }
      case "halves_swapped":
      case "middle_swapped":
        return int(
          emit("vswap", "v32", [arg(0, { k: "vec", w: 32 }).v!], pos, {
            imm: name === "halves_swapped" ? 0x4en : 0xd8n,
          }),
          { k: "vec", w: 32 },
        );
      case "smaller_pairs":
      case "pairs_packed": {
        const a = vec();
        return int(
          emit("vop", tyOf(a.t), [a.v!, arg(1, a.t).v!], pos, {
            aux: { name: name === "smaller_pairs" ? "vpminuw" : "vpackuswb" },
          }),
          a.t,
        );
      }
      case "twice":
        return int(emit("vtwice", "v32", [arg(0, { k: "vec", w: 16 }).v!], pos), { k: "vec", w: 32 });
      case "pairs_shifted": {
        const a = vec();
        if (p.constant(e.args[1]) >> 4n) err(pos, "A pair has 16 bits", "range");
        return int(emit("vshift", tyOf(a.t), [a.v!], pos, { imm: p.constant(e.args[1]) }), a.t);
      }
      case "push":
      case "pop": {
        const s = arg(0),
          value = name === "push" ? arg(1) : undefined;
        if (!cur) return NEVER;
        if ((s.base?.t as RefT)?.frozen) err(pos, "This cannot be written", "state");
        const sp = s.sp ? getVar(s.sp, pos).v! : s.decl?.list ? getCount(s, pos) : err(pos, "Expected a list"),
          no = failTo(onFail, pos),
          n = p.constant(s.decl.ty.count);
        test(name === "push" ? cmp("lt", sp, konst(n, pos), pos) : cmp("lt", konst(0, pos), sp, pos), no, pos);
        if (!cur) return NEVER;
        const next = plus(sp, name === "push" ? 1 : -1, pos),
          ix = element(s, name === "push" ? sp : next, pos);
        if (s.sp) setVar(s.sp, int(next), pos);
        else setCount(s, next, pos);
        if (name === "pop") return loadScalar(s.base!, s.owner!, s.decl, ix.t, ix.size, pos, ix.scaled);
        storeField(s.base!, s.decl.name, value!, pos, { index: ix });
        return UNIT;
      }
      case "object":
      case "changing": {
        trusted();
        const t = type({ pos, name: (e.args[0] as any).name, mut: name === "changing" }) as RefT;
        return int(
          emit("narrow", "int", [arg(1, WORD).v!], pos, {
            aux: { ref: t, deps: [], life: t.layout.lives, name: t.layout.name, range: refRange(t), on: !!e.args[2] },
            g: e.args[2] ? [arg(2).v!] : [],
          }),
          t,
        );
      }
      case "tagged":
        trusted();
        return int(arg(1, WORD).v!, { k: "tagged", name: (e.args[0] as any).name });
      case "address":
        trusted();
        return int(emit("cast", "word", [symbol(arg(0).text!, pos)], pos), WORD);
      case "region":
      case "slots":
      case "blank_slots": {
        // What lies in or belongs to an object. What is blank is written once, before anything can look at it.
        trusted();
        const owner = arg(0),
          bytes = name === "region",
          t = type(
            bytes
              ? { pos, name: "bytes", mut: true, slack: 32, spill: Number(p.constant(e.args[3])) }
              : { pos, name: "values", mut: name === "blank_slots" },
          ) as BytesT;
        const at = arg(1),
          ptr =
            at.t.k === "word"
              ? emit("narrow", "int", [at.v!], pos, { aux: { deps: [], name: "address", range: [4096n, MAXPTR] } })
              : plus(address(owner.v!, pos)[0], at.v!.imm, pos),
          n = arg(2, INT).v!,
          len = bytes ? n : emit("mul", "int", [n, konst(8, pos)], pos);
        return {
          t,
          ptr,
          len,
          view: emit("vroot", "ghost", [], pos, {
            g: [ptr, len, owner.v!],
            aux: { ...t, family: name === "slots" ? "slots" : "fresh", life: name === "slots" ? "js" : "thread" },
          }),
        };
      }
      case "region_of": {
        trusted();
        const owner = arg(0),
          t = type({ pos, name: "bytes" }) as BytesT,
          ptr = emit("narrow", "int", [arg(1, WORD).v!], pos, {
            aux: { deps: [], name: "address", range: [0n, MAXPTR] },
          }),
          len = arg(2, INT).v!;
        return {
          t,
          ptr,
          len,
          view: emit("vroot", "ghost", [], pos, {
            g: [ptr, len, owner.v!],
            aux: { ...t, family: "constant", life: "thread" },
          }),
        };
      }
      case "ended_by_zero": {
        const v = arg(0),
          r = slice(v, v.ptr!, v.len!, pos, { mut: false, text: true }),
          last = cur!.ins.findLast(x => x.op === "store") ?? err(pos, "No 0 has just been written", "bounds");
        last.aux = { ...last.aux, sentinel: true };
        need(cmp("eq", last.args[1], konst(0, pos, last.args[1].ty), pos), pos, "a 0 has been written", "bounds");
        r.view!.aux = { ...r.view!.aux, sealed: true };
        return r;
      }
      case "owing": {
        trusted();
        const what = (e.args[0] as any).name;
        return int(emit("linnew", "ghost", [], pos, { aux: { name: what.toLowerCase(), about: arg(1).v } }), {
          k: "linear",
          name: what,
        });
      }
      case "owning": {
        trusted();
        return owning(type({ pos, name: (e.args[0] as any).name }), arg(1, WORD).v!, pos);
      }
      case "settle":
        trusted();
        emit("linuse", "none", [], pos, { g: [arg(0).v!] });
        return UNIT;
      case "fresh": {
        trusted();
        const t = type({ pos, name: (e.args[0] as any).name }) as RefT;
        return int(
          emit("narrow", "int", [arg(1, WORD).v!], pos, {
            aux: {
              ref: t,
              deps: [],
              life: t.layout.lives,
              fresh: true,
              name: `new ${t.layout.name}`,
              range: refRange(t),
            },
          }),
          t,
        );
      }
      case "crc":
        return int(emit("crc", "word", [arg(0, WORD).v!, arg(1, WORD).v!], pos), WORD);
      case "boolean":
        return int(
          emit(
            "or",
            "word",
            [emit("cast", "word", [arg(0, BOOL).v!], pos, { aux: { wraps: true } }), konst(6, pos, "word")],
            pos,
          ),
          { k: "tagged", name: "js" },
        );
      case "folded": {
        const a = vec(),
          w = (a.t as any).w;
        return int(emit("vor", tyOf(a.t), [a.v!, vconst(new Uint8Array(w).fill(0x20), pos)], pos), a.t);
      }
      case "enter_js": {
        trusted();
        const a = e.args.map(x => expr(x).v!);
        return int(
          emit("jsenter", "word", a, pos, {
            aux: { name: "JavaScript", padding: 0, jsArgs: a.map((_, i) => i).slice(2) },
          }),
          { k: "tagged", name: "js" },
        );
      }
    }
  }
  /** What is not checked may take a word for an address, and anybody can make up a word. */
  function offered(d: { name: string; params: Param[]; offered?: boolean }, pos: Pos) {
    if (act.fn.trusted || (act.fn.releases && isEnd(d.name))) return;
    if (!d.offered) {
      if (process.env.LIST_CLOSED) console.log(`closed: ${d.name}`);
      else err(pos, `Only a primitive calls "${d.name}"`, "trusted");
    }
    const raw = d.params.find(x => x.ty.name === "word" && !x.ty.any);
    if (raw) err(pos, `Only a primitive knows what may be passed for "${raw.name}"`, "trusted");
  }
  const isEnd = (name: string) => [...p.decls.values()].some(l => l.k === "layout" && l.ends === name);
  function call(e: Extract<Expr, { k: "call" }>, onFail?: Target): CV {
    if (e.f.k === "member" && WIDE[e.f.name]) {
      let v = expr(e.f.a);
      const w = WIDE[e.f.name];
      if (v.t.k === "lit") v = constantBytes(bytesOf(v.text!), e.pos);
      if (v.t.k !== "bytes") err(e.pos, "Expected bytes");
      return int(access(v, scalar(e.args[0], INT), w, e.pos), wideType(w));
    }
    if (e.f.k !== "name") return err(e.pos, "This cannot be called");
    const d = p.decls.get(e.f.name);
    if (d?.k === "foreign" || (d?.k === "fn" && d.trusted)) offered(d, e.pos);
    if (d?.k === "fn" && !d.entry) {
      const args = e.args.map(a => expr(a));
      return cur ? inline(d, args, e.pos, onFail) : NEVER;
    }
    if (d?.k === "fn" && d.entry!.kind === "export") {
      const args = e.args.map(a => expr(a));
      return !cur
        ? NEVER
        : opened?.has(siteOf(entry.entry!.symbol, at(e.pos))) &&
            !d.trusted &&
            !d.releases &&
            !d.entry!.legacy &&
            !d.entry!.ends
          ? inline(
              d,
              pass(d, args, e.pos).given.map((c, i) =>
                c.t.k === "linear" || c.t.k === "record" ? err(e.pos, "This is handed over") : args[i],
              ),
              e.pos,
              onFail,
              true,
            )
          : callProc(d, args, e.pos, onFail);
    }
    if (d?.k === "foreign") {
      const args = e.args.map(a => expr(a));
      return cur ? foreign(d, args, e.pos) : NEVER;
    }
    return builtin(e.f.name, e, onFail) ?? err(e.pos, `Nothing is called "${e.f.name}"`);
  }
  function named(e: Extract<Expr, { k: "name" }>, onFail?: Target): CV {
    const b = lookup(e.name),
      pos = e.pos;
    if (b) return "key" in b ? getVar(b, pos) : b;
    switch (e.name) {
      case "none":
        return { t: { k: "none" } };
      case "COUNTING":
      case "FAULTS":
      case "PADDING":
      case "WINDOWS":
      case "ARM":
        return int(konst(p.flags.get(e.name) ? 1 : 0, pos, "bool"), BOOL);
      case "true":
      case "false":
        return int(konst(e.name === "true" ? 1 : 0, pos, "bool"), BOOL);
      case "here": {
        const c = input ?? writer(pos);
        return int(here(c, pos), c.mark);
      }
      case "put_so_far":
        return int(here(writer(pos), pos), writer(pos).mark);
      case "ended": {
        const c = reader(pos);
        return int(cmp("eq", here(c, pos), endOf(c, pos), pos), BOOL);
      }
      case "rest": {
        const c = reader(pos),
          a = here(c, pos);
        return slice(c.view, a, emit("sub", "int", [endOf(c, pos), a], pos), pos, { text: true });
      }
      case "written": {
        const c = writer(pos);
        return slice(c.view, c.view.ptr!, emit("sub", "int", [here(c, pos), c.view.ptr!], pos), pos, { mut: false });
      }
      case "checkpoint":
        return library("run_checkpoint", [realm(pos)], pos, onFail);
    }
    const d = p.decls.get(e.name),
      item = p.enumItems.get(e.name),
      [kind, js] =
        ["js", "slot"]
          .map(k => [
            k,
            (p.decls.get(k) as any)?.cases.find(
              (c: any) => c.name === e.name && !c.ty && c.when.op === "==" && c.when.a.k === "name",
            ),
          ])
          .find(x => x[1]) ?? [];
    if (d?.k === "const" && d.e.k !== "c" && (d.word ? unsigned : signed)(p.constant(d.e)) !== p.constant(d.e))
      err(d.pos, "This number is too large");
    if (d?.k === "const")
      return d.word
        ? int(konst(p.constant(d.e), pos, "word"), WORD)
        : int(konst(d.e.k === "c" ? signed(p.constant(d.e)) : p.constant(d.e), pos));
    if (item) return int(konst(p.constant(item[1]), pos), { k: "int", enumName: item[0] });
    if (js?.hidden && !act.fn.trusted) err(pos, `Only a primitive makes "${e.name}"`, "trusted");
    if (js) return int(konst(p.constant(js.when.b), pos, "word"), { k: "tagged", name: kind });
    if (d?.k === "chars") return { t: { k: "chars" }, set: d.set };
    if (d?.k === "global") {
      const t = type(d.ty) as RefT;
      return int(
        emit("narrow", "int", [symbol(d.symbol, pos)], pos, {
          aux: { ref: t, deps: [], life: "thread", name: d.name },
        }),
        t,
      );
    }
    if (d?.k === "table" || d?.k === "strings") return { t: { k: "decl" }, decl: d };
    return err(pos, `Nothing is called "${e.name}"`);
  }
  function index(e: Extract<Expr, { k: "index" }>, onFail?: Target): CV {
    const a = expr(e.a),
      i = scalar(e.i, INT),
      pos = e.pos;
    if (a.t.k === "bytes" && a.t.values)
      return int(access(a, emit("mul", "int", [i, konst(8, pos)], pos), 8, pos, undefined, undefined, true), {
        k: "tagged",
        name: "js",
      });
    if (a.t.k === "bytes" && a.t.of) return rowOf(a, i, pos);
    if (a.t.k === "bytes") {
      if (a.t.lead) need(cmp("le", konst(0, pos), i, pos), pos, "the index is not negative", "bounds");
      need(cmp("lt", i, a.len!, pos), pos, "the index is below the length", "bounds");
      return int(access(a, i, 1, pos));
    }
    if (a.t.k === "array") {
      if (a.decl.list) err(pos, "A list is pushed to and popped from");
      const ix = element(a, i, pos);
      if (ix.t.k === "ref")
        ix.t.frozen = !!(a.base!.t as RefT).frozen || (a.decl.inline ? ix.t.layout.settled : ix.t.frozen);
      return a.decl.inline
        ? {
            t: ix.t,
            v: emit("inner", "int", [a.base!.v!, ix.scaled], pos, {
              imm: BigInt(p.offsetOf(a.owner!, a.decl)),
              aux: { ref: ix.t, range: refRange(ix.t as RefT), room: p.sizeOf(a.decl) - ix.size },
            }),
          }
        : loadScalar(a.base!, a.owner!, a.decl, ix.t, ix.size, pos, ix.scaled);
    }
    if (a.decl?.k === "table") {
      const w = SIZES[a.decl.ty],
        items: bigint[] = typeof a.decl.items === "string" ? [] : a.decl.items.map((x: Expr) => p.constant(x)),
        b = items.length ? new Uint8Array(items.length * w) : bytesOf(a.decl.items);
      items.forEach((x, k) => {
        for (let j = 0; j < w; j++) b[k * w + j] = Number((x >> BigInt(8 * j)) & 255n);
      });
      need(cmp("lt", i, konst(b.length / w, pos), pos), pos, `the index is below ${b.length / w}`, "bounds");
      const v = access(constantBytes(b, pos), emit("mul", "int", [i, konst(w, pos)], pos), w, pos);
      if (items.length && w < 8)
        v.aux.range = [items.reduce((x, y) => (x < y ? x : y)), items.reduce((x, y) => (x > y ? x : y))];
      return int(v, wideType(w));
    }
    if (a.decl?.k !== "strings") err(pos, "This has no elements");
    // One byte finds the row. A row has 64 bytes, the last of which is the length.
    const items = (a.decl.items as [Expr, string][]).map(([k, s]) => [p.constant(k), s] as const),
      lo = items.reduce((m, x) => (x[0] < m ? x[0] : m), items[0][0]),
      hi = items.reduce((m, x) => (x[0] > m ? x[0] : m), lo),
      no = failTo(onFail, pos);
    const rows = new Uint8Array(64 * (items.length + 1)),
      which = new Uint8Array(Number(hi - lo) + 1),
      longest = Math.max(...items.map(x => x[1].length));
    if (longest > 63 || items.length > 255) err(pos, "Too long");
    items.forEach(([k, s], n) => {
      which[Number(k - lo)] = n + 1;
      rows.set(bytesOf(s), 64 * (n + 1));
      rows[64 * (n + 1) + 63] = s.length;
    });
    test(cmp("le", konst(lo, pos), i, pos), no, pos);
    test(cmp("le", i, konst(hi, pos), pos), no, pos);
    const row = access(constantBytes(which, pos), plus(i, -lo, pos), 1, pos);
    row.aux.range = [0n, BigInt(items.length)];
    test(cmp("ne", row, konst(0, pos), pos), no, pos);
    const table = constantBytes(rows, pos),
      off = emit("mul", "int", [row, konst(64, pos)], pos),
      len = access(table, plus(off, 63, pos), 1, pos);
    len.aux.range = [BigInt(Math.min(...items.map(x => x[1].length), 0)), BigInt(longest)];
    return slice(table, add(table.ptr!, off, pos), len, pos);
  }
  function expr(e: Expr, onFail?: Target, wanted = true): CV {
    if (!cur) return NEVER;
    const pos = e.pos;
    switch (e.k) {
      case "num":
        return e.v > (1n << 63n) - 1n ? int(konst(e.v, pos, "word"), WORD) : int(konst(e.v, pos));
      case "c":
        if (!act.fn.trusted && !p.flags.get("LOOSE"))
          err(pos, "Only a primitive asks the engine's compiler", "trusted");
        return int(konst(signed(p.constant(e)), pos));
      case "str":
        return { t: { k: "lit" }, text: e.v };
      case "set":
        return { t: { k: "chars" }, set: e.set };
      case "given" as any:
        return (e as any).c;
      case "name":
        return named(e, onFail);
      case "bin":
        return binary(e);
      case "un": {
        if (e.op === "!") {
          const simple = e.a.k !== "is" && e.a.k !== "eat" && e.a.k !== "next";
          return simple ? int(emit("xor", "bool", [scalar(e.a, BOOL), konst(1, pos, "bool")], pos), BOOL) : asBool(e);
        }
        if (e.op === "~") {
          const a = scalar(e.a, WORD);
          return int(
            a.isConst ? konst(~a.imm, pos, "word") : emit("xor", "word", [a, konst(-1, pos, "word")], pos),
            WORD,
          );
        }
        const a = scalar(e.a, INT);
        return int(a.isConst ? konst(-a.imm, pos) : exactly("sub", "int", [konst(0, pos), a], pos));
      }
      case "is":
      case "next":
        return asBool(e);
      case "in":
        if (e.hi) {
          const a = expr(e.a),
            lo = p.constant(e.set),
            hi = p.constant(e.hi),
            as = a.t.k === "word" ? unsigned : signed;
          if (lo > hi || lo < (as === signed ? -0x40000000n : 0n) || hi > 0x40000000n)
            err(pos, "This goes from a small number to one that is no less", "range");
          return int(
            emit("within", "bool", [coerce(a, a.t.k === "word" ? WORD : INT, pos).v!], pos, { aux: { lo, hi } }),
            BOOL,
          );
        }
        return int(member(scalar(e.a, INT), expr(e.set).set ?? err(pos, "Expected characters"), pos), BOOL);
      case "as":
        return narrow(expr(e.a), e.pat, failTo(onFail, pos));
      case "member": {
        const a = expr(e.a);
        if (a.t.k === "never") return a;
        if (a.t.k === "record" && a.t.owned && !act.fn.trusted) err(pos, "Only a primitive looks inside", "trusted");
        if (a.t.k === "record") return a.fields!.get(e.name) ?? err(pos, `${a.t.name} has no field "${e.name}"`);
        if (a.t.k === "bytes" && e.name === (a.t.of ? "count" : "len") && !a.t.values) return int(a.len!);
        if (a.t.k === "bytes" && e.name === "count" && a.t.values) {
          const n = find(a.len!);
          return n.op === "mul" ? int(n.args[0]) : err(pos, "It is not known here how many these are");
        }
        if (a.t.k === "lit" && e.name === "len") return int(konst(a.text!.length, pos));
        if (a.t.k === "bytes" && e.name === "address" && act.fn.trusted) {
          usedWhole(a, pos);
          return int(a.ptr!);
        }
        return a.t.k === "ref" ? loadField(a, e.name, pos) : err(pos, `${nameOf(a.t)} has no field "${e.name}"`);
      }
      case "index":
        return index(e, onFail);
      case "slice": {
        const a = expr(e.a),
          t = a.t as BytesT;
        if (t.k !== "bytes" || t.optional) err(pos, "Expected bytes");
        if (t.of && e.lo) err(pos, "Rows count from their start", "bounds");
        if (t.of) return slice(a, a.ptr!, e.hi ? scalar(e.hi, INT) : a.len!, pos);
        const lo = e.lo ? scalar(e.lo, INT) : konst(0, pos),
          hi = e.hi ? scalar(e.hi, INT) : a.len!;
        return slice(
          a,
          add(a.ptr!, lo, pos),
          emit("sub", "int", [hi, lo], pos),
          pos,
          e.hi ? {} : { spill: t.spill, text: t.text },
        );
      }
      case "call":
        return call(e, onFail);
      case "record": {
        if (p.get("record", e.name, pos).sealed && !act.fn.trusted)
          err(pos, `Only a primitive makes a ${e.name}`, "trusted");
        const t = type({ pos, name: e.name }) as Extract<T, { k: "record" }>;
        once(e.fields);
        const all = new Map(
          e.fields.map(x => [
            x.name,
            coerce(
              expr(x.e),
              (t.fields.find(f => f[0] === x.name) ?? err(x.pos, `${e.name} has no field "${x.name}"`))[1],
              pos,
              true,
            ),
          ]),
        );
        return {
          t,
          fields: new Map(t.fields.map(([n]) => [n, all.get(n) ?? err(pos, `"${n}" has no value`, "init")])),
        };
      }
      case "new": {
        const l = p.get("layout", e.layout, pos),
          s = e.state ? (p.state(l, e.state) ?? err(pos, `${l.name} has no state ${e.state}`)) : undefined,
          values = e.fields.map(i => (i.each ? undefined : expr(i.e))),
          t: RefT = { k: "ref", layout: l, optional: false };
        if (p.owns(l)) err(pos, "Nothing gives back what this owns", "linear");
        if (l.pages) {
          const at = library(
              "pages",
              [
                int(
                  konst(
                    Math.max(
                      p.sizeOfLayout(l),
                      ...l.states.map(x => (x.as ? p.sizeOfLayout(p.get("layout", x.as, pos)) : 0)),
                    ),
                    pos,
                  ),
                ),
              ],
              pos,
              onFail,
            ),
            made = int(
              emit("narrow", "int", [at.v!], pos, {
                aux: { ref: t, deps: [], life: l.lives, name: `new ${l.name}`, range: refRange(t) },
              }),
              t,
            );
          initialize(made, l, undefined, e.fields, values, pos, false, true);
          born("pages", "Pages", pos, { about: made.v });
          return made;
        }
        if (!l.cells || (!s && l.states.length))
          err(
            pos,
            l.cells ? `Say which state the new ${l.name} is in` : `${l.name} has no cells to take from`,
            "state",
          );
        const raw = library(
          "allocate",
          [realm(pos), nested(() => expr(l.cells!)), int(konst((p.sizeOfLayout(l) + 15) & ~15, pos))],
          pos,
        );
        const r = int(
          emit("narrow", "int", [raw.v!], pos, {
            aux: { ref: t, deps: [], life: "gc", fresh: true, name: `new ${l.name}`, range: refRange(t) },
          }),
          t,
        );
        initialize(r, l, s?.[1], e.fields, values, pos, true);
        nothingElse(r, l, s?.[1], () => true, pos);
        if (s?.[1].gives) born(s[1].gives.toLowerCase(), s[1].gives, pos);
        return s
          ? narrowed(
              r,
              s[0],
              s[1],
              conjuncts(s[1].when).map(c => inTermsOf(r, s[0], c, () => scalar(c, BOOL))),
              pos,
            )
          : r;
      }
      case "become":
        return become(e);
      case "jscall": {
        const args = [e.f, e.self, ...e.args].map(a => expr(a));
        return library(`call_with_${e.args.length}`, [realm(pos), ...args], pos, onFail);
      }
      case "sys": {
        offered(p.get("sys", e.name, pos), pos);
        const d = p.get("sys", e.name, pos),
          given = e.args.map((a, i) => coerce(expr(a), type(d.params[i].ty), pos));
        const regs = nested(
          () =>
            declared(() => {
              d.params.forEach((x, i) => bind(x.name, given[i]));
              return [d.number, ...d.args].map(a => expr(a).v!);
            }),
          true,
        );
        for (const c of given) if (c.t.k === "linear") emit("linuse", "none", [], pos, { g: [c.v!] });
        const r = emit("sys", "int", regs, pos, {
          g: given.flatMap(c => (c.view ? [c.view] : c.t.k === "ref" ? [c.v!] : [])),
          aux: {
            effect: "quiet",
            writes: given.flatMap((c, i) =>
              c.t.k !== "ref" || !d.params[i].ty.mut
                ? []
                : c.t.layout.fields.every(x => /^(u8|u16|u32|w32|word)$/.test(x.ty.name) && !x.ty.min && !x.pile)
                  ? [{ family: c.t.layout.name, lo: 0, hi: Infinity }]
                  : err(pos, "The system can write anything here", "init"),
            ),
            name: d.name,
            asks: d.asks,
          },
        });
        const promised = () => {
          if (d.ensures)
            nested(() => {
              d.params.forEach((x, i) => bind(x.name, given[i]));
              bind("result", int(r));
              for (const c of conjuncts(d.ensures!)) trust(scalar(c, BOOL), pos);
            }, true);
        };
        if (e.raw) {
          promised();
          return int(r);
        }
        const no = failTo(onFail, pos),
          failed = block(pos),
          fine = block(pos);
        branch(cmp("lt", r, konst(0, pos), pos), failed, fine, pos);
        enter(failed);
        emit("cold", "none", [], pos);
        if (p.flags.get("LOOSE")) trust(cmp("le", konst(-4095, pos), r, pos), pos);
        if (no.value) setVar(no.value, int(r), pos);
        leave(no);
        enter(fine);
        promised();
        return int(r);
      }
      case "skip":
        library("skip_over", [expr(e.what)], pos);
        return UNIT;
      case "take": {
        const c = reader(pos),
          from = here(c, pos);
        library("skip_over", [expr(e.what)], pos);
        return slice(c.view, from, emit("sub", "int", [here(c, pos), from], pos), pos);
      }
      case "eat":
        lookingAt(expr(e.what), true, failTo(onFail, pos), pos);
        return UNIT;
      case "since": {
        const c = input ?? writer(pos),
          m = scalar(e.a, c.mark);
        return slice(c.view, m, emit("sub", "int", [here(c, pos), m], pos), pos, { mut: false });
      }
      case "put": {
        let pending = "";
        const flush = () => {
          if (pending && cur) putLiteral(pending, pos, onFail);
          pending = "";
        };
        for (const it of e.items) {
          const c = expr(it.e);
          if (c.t.k === "lit") {
            pending += c.text;
            continue;
          }
          flush();
          if (!cur) break;
          if (it.how === "value")
            access(
              room(konst(8, pos), pos, onFail),
              konst(0, pos),
              8,
              pos,
              coerce(c, { k: "tagged", name: "js" }, pos).v!,
              undefined,
              true,
            );
          else if (it.how) library(`put_${it.how}`, [c], it.e.pos, onFail);
          else {
            const from = coerce(c, type({ pos, name: "bytes" }), pos),
              r = room(from.len!, it.e.pos, onFail);
            if (cur) library("copy", [r, from], it.e.pos);
          }
        }
        flush();
        return UNIT;
      }
      case "match":
        return match(e, onFail, wanted);
      case "if":
        return joined(pos, give => {
          const y = block(pos),
            n = block(pos);
          nested(() => {
            cond(e.c, y, n);
            enter(y);
            if (cur) give(valueOf(e.a, wanted));
          });
          enter(n);
          if (cur) give(valueOf(e.b, wanted));
        });
      case "try": {
        const no = target(e.bind ? declare(e.a.k === "sys" ? INT : { k: "tagged", name: "js" }) : undefined);
        return joined(pos, give => {
          let c = expr(e.a, no, wanted);
          if (cur && (c.t.k === "ref" || c.t.k === "bytes") && c.t.optional) c = narrow(c, { pos, path: ["some"] }, no);
          if (!no.block.preds.length && ![...scopes].some(s => s.exits.has(no)) && cur && !act.via)
            err(pos, "This cannot fail");
          give(wanted ? c : UNIT);
          enter(no.block);
          if (cur)
            nested(() => {
              if (e.bind) bind(e.bind, getVar(no.value!, pos));
              give(valueOf(e.otherwise, wanted));
            });
        });
      }
      case "legacy": {
        emit("cold", "none", [], pos);
        if (e.call) return expr(e.call, onFail);
        if (mustLeave) emit("linuse", "none", [], pos, { g: [mustLeave], aux: { ifOwed: true } });
        leave(legacy ?? err(pos, "This entry point has no older version to go to"));
        return NEVER;
      }
    }
  }
  let legacy: Target | undefined;

  // ── Statements ──
  function assign(s: Extract<Stmt, { k: "assign" }>) {
    // What is read and written is one place. Otherwise the value comes first.
    const once = (e: Expr): Expr => ({ k: "given", c: expr(e), pos: e.pos }) as any,
      at = s.to;
    const to: Expr =
        s.op === "="
          ? at
          : at.k === "member"
            ? { ...at, a: once(at.a) }
            : at.k === "index"
              ? { ...at, a: once(at.a), i: once(at.i) }
              : at.k === "call" && at.f.k === "member"
                ? { ...at, f: { ...at.f, a: once(at.f.a) }, args: at.args.map(once) }
                : at,
      value = () => (s.op === "=" ? expr(s.e) : binary({ k: "bin", op: s.op[0], a: to, b: s.e, pos: s.pos }));
    if (to.k === "name") {
      const b = lookup(to.name);
      if (!b || !("key" in b)) return err(s.pos, `"${to.name}" is not a variable`);
      return setVar(b, value(), s.pos);
    }
    if (to.k === "member") {
      const c = value();
      if (cur) storeField(expr(to.a), to.name, c, s.pos);
      return;
    }
    if (to.k === "index") {
      const c = value(),
        a = expr(to.a),
        i = scalar(to.i, INT);
      if (a.t.k === "array") return storeField(a.base!, a.decl.name, c, s.pos, { index: element(a, i, s.pos) });
      if ((a.t as BytesT).values) {
        const owner =
            find(a.view!).op === "vroot"
              ? find(a.view!).g[2]
              : err(s.pos, "It is not known here whose values these are"),
          v = coerce(c, { k: "tagged", name: "js" }, s.pos).v!;
        access(a, emit("mul", "int", [i, konst(8, s.pos)], s.pos), 8, s.pos, v, undefined, true).aux = {
          ...cur!.ins.at(-1)!.aux,
          benign: caching,
          later: true,
        };
        emit("barrier", "none", [address(owner, s.pos)[0], v, realm(s.pos).v!], s.pos, { g: [owner] });
        return;
      }
      need(cmp("lt", i, a.len!, s.pos), s.pos, "the index is below the length", "bounds");
      access(a, i, 1, s.pos, coerce(c, { k: "int", range: [0n, 255n] }, s.pos).v!);
      return;
    }
    if (to.k === "call" && to.f.k === "member" && WIDE[to.f.name]) {
      const w = WIDE[to.f.name],
        c = value();
      access(expr(to.f.a), scalar(to.args[0], INT), w, s.pos, coerce(c, w > 8 ? wideType(w) : WORD, s.pos).v!);
      return;
    }
    err(s.pos, "This cannot be assigned");
  }
  /** `counts`: the first thing that is asked is whether that variable is below `end`, or not below it. */
  type Counts = { index: Var; up: boolean; end: () => Val };
  let loops = 0;
  function loop(
    pos: Pos,
    label: string | undefined,
    c: ((y: Block, n: Block) => void) | null,
    body: Stmt[],
    step?: () => void,
    counts?: Counts,
  ) {
    const head = block(pos),
      brk = target(),
      cont = step ? target() : { block: head, depth: scopes.length },
      serial = loops++,
      idle = counts && idles?.get(serial),
      names = new Map<string, CV | Var>();
    for (let e: Env | undefined = env; e && counts; e = e.up)
      for (const [n, x] of e.names) if (!names.has(n)) names.set(n, x);
    for (const [n, x] of [...names]) if (x.t.k === "int" && "key" in x) names.set(`${n} before`, getVar(x, pos));
    const texts = [...names.values()].filter(
      x => x.t.k === "bytes" && !x.t.of && !x.t.optional && !x.t.values && !("key" in x),
    ) as CV[];
    if (counts)
      (head as any).seen = {
        phis: head.phis,
        serial,
        index: counts.index.key,
        up: counts.up,
        texts: texts.map(x => x.ptr!),
        numbers: [...names].flatMap(([n, x]) => (x.t.k !== "int" ? [] : "key" in x ? [[n, x.key]] : [[n, x.v!]])),
      } as Seen;
    const marks = declare(WORD),
      until = declare(INT),
      since = declare(INT),
      now = () => getVar(counts!.index, pos).v!,
      least = (a: Val, b: Val) => int(emit("select", "int", [cmp("lt", a, b, pos), a, b], pos));
    if (idle?.goesOn) {
      setVar(marks, int(konst(0, pos, "word"), WORD), pos);
      setVar(until, least(now(), counts!.end()), pos);
      setVar(since, int(now()), pos);
    }
    jump(head);
    cur = head;
    if (idle) {
      const { index, up, end } = counts!,
        go = block(pos),
        on = block(pos),
        value = (n: string) => {
          const x = names.get(n)!;
          return "key" in x ? getVar(x, pos) : x;
        },
        some = idle.set.includes(1);
      const what = () => [
          { t: { k: "chars" }, set: idle.set } as CV,
          int(konst(+some, pos, "bool"), BOOL),
          idle.like ? value(idle.like) : int(konst(-1, pos)),
        ],
        text = texts[idle.text];
      /** Not beyond where something is asked of the index. */
      const stopped = (to: Val) => {
        for (const [n, k] of idle.stops)
          to = library("not_beyond", [int(now()), int(to), int(plus(value(n).v!, k, pos))], pos).v!;
        return to;
      };
      if (!idle.goesOn) {
        branch(up ? cmp("lt", now(), end(), pos) : cmp("le", end(), now(), pos), go, on, pos);
        enter(go);
        setVar(
          index,
          int(
            up
              ? stopped(library("next_standing_out", [text, int(now()), int(end()), ...what()], pos).v!)
              : plus(
                  library(
                    "last_standing_out",
                    [text, int(plus(now(), idle.off, pos)), int(plus(end(), idle.off, pos)), ...what()],
                    pos,
                  ).v!,
                  -idle.off,
                  pos,
                ),
          ),
          pos,
        );
        jump(on);
      } else {
        const spent = block(pos),
          more = block(pos),
          beyond = block(pos);
        need(cmp("le", getVar(until, pos).v!, end(), pos), pos, "the block ends with the bytes");
        need(cmp("le", getVar(since, pos).v!, now(), pos), pos, "the index does not go back");
        branch(cmp("lt", now(), getVar(until, pos).v!, pos), go, spent, pos);
        enter(spent);
        branch(cmp("lt", now(), end(), pos), more, brk.block, pos);
        enter(more);
        setVar(since, int(now()), pos);
        setVar(until, library("end_of_block", [int(now()), int(end())], pos), pos);
        setVar(marks, library("standing_out_in_block", [text, int(now()), getVar(until, pos), ...what()], pos), pos);
        jump(go);
        enter(go);
        const next = stopped(library("next_of_block", [getVar(marks, pos), int(now())], pos).v!),
          limit = getVar(until, pos),
          there = block(pos);
        branch(cmp("lt", next, limit.v!, pos), there, beyond, pos);
        enter(beyond);
        setVar(index, limit, pos);
        jump(head);
        enter(there);
        setVar(index, int(next), pos);
        jump(on);
      }
      enter(on);
    }
    nested(() => {
      if (c) {
        const y = block(pos);
        c(y, brk.block);
        enter(y);
      }
      act.loops.push({ label, brk, cont });
      stmts(body);
      act.loops.pop();
    });
    if (step) {
      leave(cont);
      enter(cont.block);
      if (cur) step();
    }
    jump(head);
    seal(head);
    enter(brk.block);
  }
  function frameOf(name: string, l: Layout, size: number, pos: Pos, perishes = false): CV {
    const o: FrameObject = { name, size, align: 16, perishes },
      t: RefT = { k: "ref", layout: l, optional: false };
    f.frames.push(o);
    return { t, v: emit("frame", "int", [], pos, { aux: Object.assign(o, { ref: t, life: "scope" }) }) };
  }
  /** What a field held before is as good as it was, however long that lasts here. */
  const putBack = (r: CV, name: string, old: CV, pos: Pos) =>
    storeField(
      r,
      name,
      old.t.k === "ref"
        ? {
            ...old,
            v: emit("narrow", "int", [old.v!], pos, {
              aux: {
                ref: old.t,
                deps: [],
                life: old.t.layout.lives === "js" ? "thread" : old.t.layout.lives,
                name,
                range: refRange(old.t),
              },
            }),
          }
        : old,
      pos,
      { scoped: true, state: true },
    );
  const reachedFrom = (v: Val, from: Val): boolean => {
    const x = same(find(v));
    return (
      x === same(find(from)) ||
      (x.op === "load" ? reachedFrom(x.g[0], from) : x.op === "phi" && x.args.every(a => reachedFrom(a, from)))
    );
  };
  function stmts(list: Stmt[]) {
    for (const s of list) {
      if (!cur && act.folded) return;
      if (!cur) err(s.pos, "This is never reached", "total");
      stmt(s);
    }
  }
  function stmt(s: Stmt) {
    const pos = s.pos;
    switch (s.k) {
      case "let": {
        let c = expr(s.e);
        if (!cur) {
          bind(s.name, NEVER);
          return;
        }
        if (s.ty) c = coerce(c, type(s.ty), pos, true);
        if (c.t.k === "unit") err(pos, "This has no value");
        if (!s.mutable) return bind(s.name, c);
        const v = declare(s.ty ? c.t : anyOf(c.t, pos));
        setVar(v, c, pos);
        return bind(s.name, v);
      }
      case "assign":
        return assign(s);
      case "expr": {
        const c = expr(s.e, undefined, false);
        if (c.t.k === "linear") err(pos, "This has to be settled", "linear");
        return;
      }
      case "block": {
        if (!s.label) return nested(() => stmts(s.body));
        const brk = target();
        act.loops.push({ label: s.label, brk });
        nested(() => stmts(s.body));
        act.loops.pop();
        leave(brk);
        return enter(brk.block);
      }
      case "caching": {
        if (!act.fn.trusted) err(pos, "Only a primitive may say that a write changes nothing", "trusted");
        const old = caching;
        caching = true;
        nested(() => stmts(s.body));
        caching = old;
        return;
      }
      case "cold":
        return emit("cold", "none", [], pos);
      case "trap":
        cur!.term = { t: "trap", pos: at(pos) };
        cur = null;
        return;
      case "reclaim": {
        const r = expr(s.e),
          loan = loans.get(same(find(r.v!))) ?? err(pos, "This is not lent", "state");
        if ((r.t as RefT).state !== restOf(r, pos)[1]) err(pos, "This is not known to be at rest", "state");
        emit("use", "none", [], pos, { g: [r.v!] });
        emit("linuse", "none", [], pos, { g: [loan.token], aux: { last: true } });
        declared(() => storeField(r, loan.name, int(konst(0, pos, "word"), WORD), pos, { scoped: true, state: true }));
        if (loan.kept) emit("unpin", "none", [], pos, { g: [loan.kept] });
        return;
      }
      case "trust":
        if (!act.fn.trusted) err(pos, "Only a primitive may trust", "trusted");
        return conjuncts(s.e).forEach(e => trust(scalar(e, BOOL), pos));
      case "prove":
        return conjuncts(s.e).forEach(e => need(scalar(e, BOOL), pos, "what is claimed here", "requires"));
      case "loop": {
        const first = s.c && conjuncts(s.c)[0],
          x =
            first?.k === "bin" && /^(<|>=?)$/.test(first.op) && first.a.k === "name" ? lookup(first.a.name) : undefined,
          plain = (e: Expr): boolean =>
            /^(num|name)$/.test(e.k) ||
            (e.k === "member" && plain(e.a)) ||
            (e.k === "bin" && /^[-+]$/.test(e.op) && plain(e.a) && plain(e.b));
        return loop(
          pos,
          s.label,
          s.c && ((y, n) => cond(s.c!, y, n)),
          s.body,
          undefined,
          first?.k === "bin" &&
            x &&
            "key" in x &&
            x.t.k === "int" &&
            !x.t.range &&
            plain(first.b) &&
            !mentions(first.b, (first.a as any).name)
            ? { index: x, up: first.op === "<", end: () => plus(scalar(first.b, INT), +(first.op === ">"), pos) }
            : undefined,
        );
      }
      case "for":
        return nested(() => {
          const i = declare(INT),
            lo = expr(s.lo),
            hi = scalar(s.hi, INT);
          setVar(i, lo, pos);
          loop(
            pos,
            s.label,
            (y, n) => {
              const v = getVar(i, pos);
              bind(s.name, v);
              branch(cmp("lt", v.v!, hi, pos), y, n, pos);
            },
            s.body,
            () => setVar(i, int(plus(getVar(i, pos).v!, 1, pos)), pos),
            { index: i, up: true, end: () => hi },
          );
        });
      case "break":
      case "continue": {
        const l =
          act.loops.findLast(l => (s.label ? l.label === s.label : !!l.cont)) ?? err(pos, "There is no such loop");
        return leave(s.k === "break" ? l.brk : (l.cont ?? err(pos, "This is no loop")));
      }
      case "return":
        if (!s.e !== !act.ret.value) err(pos, s.e ? "This returns nothing" : "This returns a value");
        if (s.e) setVar(act.ret.value!, coerce(expr(s.e), type(act.fn.ret!), pos), pos);
        return leave(act.ret);
      case "fail": {
        const to = act.fail ?? err(pos, "This function does not say `or fail`", "total");
        if (s.e) {
          const c = expr(s.e);
          if (to.value) setVar(to.value, c, pos);
        }
        return leave(to);
      }
      case "frame": {
        if (p.owns(p.get("layout", s.layout, pos))) err(pos, "Nothing gives back what this owns", "linear");
        if (p.get("layout", s.layout, pos).lives !== "scope") err(pos, "This is no place for that", "layout");
        const l = p.get("layout", s.layout, pos),
          values = s.fields.map(i => (i.each ? undefined : expr(i.e))),
          r = frameOf(s.name, l, p.sizeOfLayout(l), pos);
        initialize(r, l, undefined, s.fields, values, pos, false);
        for (const x of p.chain(l))
          for (const o of x.states)
            if (o.rest)
              need(
                inTermsOf(r, x, o.when, () => scalar(o.when, BOOL)),
                pos,
                "this starts at rest",
                "state",
              );
        nothingElse(r, l, undefined, () => true, pos);
        return bind(s.name, r);
      }
      case "own":
        return nested(() => {
          const l = p.get("layout", s.layout, pos),
            r = frameOf(s.name, l, p.sizeOfLayout(l), pos),
            via = act;
          if (l.lives !== "owner" || l.base || l.always || l.states.length || !l.fields.every(zeroIsFine))
            err(pos, "This does not start empty", "init");
          r.v!.aux.life = "block";
          zeroOut(r, pos);
          bind(s.name, r);
          scoped(
            () => {
              const old = act;
              act = via;
              if (p.owns(l)) callProc(p.get("fn", `release_${l.name}`, pos), [r], pos, undefined, true);
              emit("end", "none", [], pos, { g: [r.v!] });
              act = old;
            },
            () => nested(() => stmts(s.body)),
          );
        });
      case "stack": {
        const items: Field = {
            pos,
            name: "items",
            ty: s.ty,
            fixed: false,
            inline: false,
            cache: false,
            holds: false,
            at: { k: "num", v: 0n, pos },
          },
          l: Layout = {
            k: "layout",
            pos,
            name: `stack ${serial++}`,
            lang: "c",
            lives: "scope",
            fields: [items],
            states: [],
          },
          sp = declare(INT);
        if (
          !s.ty.count ||
          p.constant(s.ty.count) < 1n ||
          p.sizeOf(items) > 65536 ||
          !/^(int|word|bool|ref)$/.test(type(s.ty).k) ||
          s.ty.lent ||
          s.ty.name === "upto"
        )
          err(pos, "This is no place for that", "layout");
        setVar(sp, int(konst(0, pos)), pos);
        return bind(s.name, {
          t: { k: "stack" },
          base: frameOf(s.name, l, p.sizeOf(items), pos, (p.decls.get(s.ty.name) as Layout)?.lives === "js"),
          owner: l,
          decl: items,
          sp,
        });
      }
      case "scratch":
        return nested(() => {
          // In the frame if it fits, and given back on every way out if it does not.
          const isBytes = s.ty.name === "bytes",
            t = type(
              isBytes
                ? { ...s.ty, count: undefined, mut: true }
                : { pos, name: s.zeroed ? "rows" : "room", layout: s.ty.name, mut: true },
            ) as BytesT,
            scale = t.scale ?? 1,
            extra = t.slack,
            small = p.constant(s.small),
            fits = p.flags.get("APART") ? -1n : small;
          if (t.of && p.owns(t.of)) err(pos, "Nothing gives back what these own", "linear");
          if ((t.of && t.of.lives !== "row") || small < 0n || Number(small) * scale + extra > 65536)
            err(pos, "This is no place for that", "layout");
          if (
            isBytes
              ? !s.zeroed || t.lead || t.spill > t.slack
              : s.zeroed && (t.of!.always || t.of!.base || t.of!.states.length || !t.of!.fields.every(zeroIsFine))
          )
            err(pos, "Bytes start as zeros, and rows only if that is a value", "init");
          const n = scalar(s.ty.count!, { k: "int", range: [0n, 1n << 42n] }),
            size = plus(emit("mul", "int", [n, konst(scale, pos)], pos), extra, pos),
            at = declare(INT),
            near = block(pos),
            far = block(pos),
            done = block(pos);
          const l: Layout = {
              k: "layout",
              pos,
              name: `scratch ${serial++}`,
              lang: "c",
              lives: "scope",
              fields: [],
              states: [],
            },
            o = frameOf(s.name, l, (Number(small) * scale + extra + 63) & ~31, pos).v!;
          branch(cmp("le", n, konst(fits, pos), pos), near, far, pos);
          enter(near);
          if (cur) {
            if (s.zeroed)
              library(
                "clear",
                [
                  {
                    t: type({ pos, name: "bytes", mut: true, spill: 32, slack: 32 }),
                    ptr: o,
                    len: size,
                    view: emit("vroot", "ghost", [], pos, {
                      g: [o, size],
                      aux: {
                        k: "bytes",
                        mut: true,
                        slack: 32,
                        spill: 32,
                        optional: false,
                        text: false,
                        family: l.name,
                        life: "scope",
                      },
                    }),
                  },
                ],
                pos,
              );
            setVar(at, int(o), pos);
            jump(done);
          }
          enter(far);
          if (cur) {
            emit("cold", "none", [], pos);
            setVar(
              at,
              int(
                emit(
                  "narrow",
                  "int",
                  [library("take_memory", [int(size), int(konst(+s.zeroed, pos, "bool"), BOOL)], pos).v!],
                  pos,
                  { aux: { deps: [], name: "address", range: [4096n, MAXPTR] } },
                ),
              ),
              pos,
            );
            jump(done);
          }
          enter(done);
          const ptr = emit("narrow", "int", [getVar(at, pos).v!], pos, {
              aux: { deps: [], name: "address", range: [4096n, MAXPTR] },
            }),
            view = emit("vroot", "ghost", [], pos, { g: [ptr, n], aux: { ...t, family: l.name, life: "block" } }),
            via = act;
          bind(s.name, { t, ptr, len: n, view });
          scoped(
            () => {
              const old = act,
                heap = block(pos),
                on = block(pos);
              act = via;
              emit("end", "none", [], pos, { g: [view] });
              branch(cmp("le", n, konst(fits, pos), pos), on, heap, pos);
              enter(heap);
              if (cur) {
                emit("cold", "none", [], pos);
                library("give_memory", [int(emit("cast", "word", [ptr], pos, { aux: { wraps: true } }), WORD)], pos);
                jump(on);
              }
              enter(on);
              act = old;
            },
            () => nested(() => stmts(s.body)),
          );
        });
      case "with": {
        if (s.place.k !== "member") return err(pos, "Expected a field");
        const r = expr(s.place.a),
          name = s.place.name,
          [, fl] = fieldOf(r, name, pos),
          v = expr(s.e),
          via = act;
        if (!fieldOf(r, name, pos)[0].trusted || (r.t as RefT).frozen || fl.fixed)
          err(pos, "This is not changed for a while", "state");
        const inContext = (run: () => void) => () => {
          const old = act;
          act = via;
          run();
          act = old;
        };
        if (s.op === "lend") {
          // The field tells other code that the frame is theirs to look at, until `reclaim`.
          const kept = s.keeping && expr(s.keeping).v!,
            frame = same(find(r.v!)),
            [owner] = fieldOf(r, name, pos),
            place = placeOf(owner, fl);
          if (!framed(r) || loans.has(frame)) err(pos, "Only the owner of the frame lends it", "state");
          if (kept && !(fl.holds && reachedFrom(kept, v.v!)))
            err(pos, `Lending "${name}" only keeps what is reached from it`, "expiry");
          emit("use", "none", [], pos, { g: [coerce(v, type({ pos, name: fl.holds }), pos).v!] });
          emit("store", "none", [frame, emit("cast", "word", [v.v!], pos, { aux: { wraps: true } })], pos, {
            imm: BigInt(place.lo),
            g: [r.v!],
            aux: { w: 8, place, name, benign: true },
          });
          emit("lend", "none", [], pos, {
            g: [r.v!],
            aux: {
              needs: p
                .chain((r.t as RefT).layout)
                .flatMap(l =>
                  l.fields
                    .filter(x => x.unset)
                    .flatMap(x =>
                      x.inline
                        ? p
                            .get("layout", x.ty.name, pos)
                            .fields.map(y => [
                              y.name,
                              p.offsetOf(l, x) + p.offsetOf(p.get("layout", x.ty.name, pos), y),
                            ])
                        : [[x.name, p.offsetOf(l, x)]],
                    ),
                ),
            },
          });
          if (kept) emit("pin", "none", [], pos, { g: [kept] });
          loans.set(frame, {
            token: emit("linnew", "ghost", [], pos, { aux: { name: "loan", loan: frame } }),
            name,
            kept,
          });
          nested(() => stmts(s.body));
          loans.delete(frame);
          return;
        }
        if (s.op === "=") {
          const old = loadField(r, name, pos);
          storeField(r, name, v, pos, { scoped: true, state: true });
          // What was shown to the outside has to be valid until it is taken back.
          return scoped(
            inContext(() => {
              usedWhole(v.t.k === "ref" ? base(v) : v, pos);
              putBack(r, name, old, pos);
            }),
            () => nested(() => stmts(s.body)),
          );
        }
        // A count of what is under way cannot wrap: there is not that much stack.
        const bump = (op: string) => {
          const [b, o] = address(r.v!, pos),
            [l] = fieldOf(r, name, pos),
            pl = placeOf(l, fl),
            w = p.sizeOf(fl),
            x = loadScalar(r, l, fl, WORD, w, pos).v!;
          emit("store", "none", [b, emit(op, "word", [x, coerce(v, WORD, pos).v!], pos)], pos, {
            imm: BigInt(o + pl.lo),
            g: [r.v!],
            aux: { w, place: pl, name: `${l.name}.${name}` },
          });
        };
        if (s.op !== "+=" || !fl.counts) err(pos, `"${name}" does not count what is under way`, "state");
        bump("addw");
        if (fl.holds) emit("pin", "none", [], pos, { g: [r.v!] });
        return scoped(
          inContext(() => {
            bump("subw");
            if (fl.holds) emit("unpin", "none", [], pos, { g: [r.v!] });
          }),
          () => nested(() => stmts(s.body)),
        );
      }
      case "read":
      case "write":
      case "fill": {
        const fills = s.k === "write" && s.e.k === "call" && (s.e.f as any).name === "more";
        if (fills) filling = s.e;
        let v = expr(s.e);
        const t = v.t as BytesT,
          old = { input, output },
          mark: T = { k: "mark", name: `mark ${++cursors}` },
          c = declare(mark),
          count = counted;
        if (t.k !== "bytes" || t.optional || t.of) err(pos, "Expected bytes");
        if (s.k !== "read" && !t.mut) err(pos, "These bytes cannot be written", "state");
        if (s.k === "read" && !t.text) {
          if (!t.mut || t.slack < 32)
            err(pos, "Reading needs 32 bytes behind the input, and a place for the 0 that ends it", "bounds");
          access(v, v.len!, 1, pos, konst(0, pos)).aux.sentinel = true;
          v = slice(v, v.ptr!, v.len!, pos, { mut: false, text: true });
          v.view!.aux = { ...v.view!.aux, sealed: true };
        }
        setVar(c, int(v.ptr!, mark), pos);
        if (s.k === "read") input = { view: v, cur: c, t, mark };
        else output = { view: v, cur: c, t, mark };
        const mine = output!,
          debt = s.settles && find(expr(s.settles).v!),
          root = find(v.view!),
          full = () => {
            need(cmp("eq", here(mine, pos), endOf(mine, pos), pos), pos, "every byte has been written", "init");
            emit("use", "none", [], pos, { g: [root], aux: { young: true } });
            emit("linuse", "none", [], pos, { g: [debt!] });
          };
        if (
          s.k === "fill" &&
          !(
            root.op === "vroot" &&
            root.aux.family === "fresh" &&
            debt?.aux?.about &&
            same(find(debt.aux.about)) === same(find(root.g[2]))
          )
        )
          err(pos, "Say what filling these settles", "init");
        if (s.k === "fill") scoped(full, () => nested(() => stmts(s.body)));
        else if (fills)
          scoped(
            () => {
              need(cmp("eq", here(mine, pos), endOf(mine, pos), pos), pos, "every byte has been written", "init");
              emit("use", "none", [], pos, { g: [root] });
              count();
            },
            () => nested(() => stmts(s.body)),
          );
        else nested(() => stmts(s.body));
        ({ input, output } = old);
      }
    }
  }

  // ── The entry point ──
  f.entry.sealed = true;
  const rt = entry.ret && type(entry.ret),
    ret = target(rt && declare(rt)),
    failed = entry.fallible ? target() : undefined;
  act = { fn: entry, ret, fail: failed, loops: [] };
  const param = (ty: Ty, pos: Pos, aux: object) => {
    const v = emit("param", ty, [], pos, { imm: BigInt(f.params.length), aux });
    f.params.push(v);
    return v;
  };
  for (const [x, run] of entry.params.map(x => {
    const t = type(x.ty);
    if (t.k === "linear") return [x, () => born(x.name, t.name, x.pos)] as const;
    if (t.k === "vec") err(x.pos, "This cannot be passed");
    if (t.k === "record") {
      const bits = t.owned ? param("word", x.pos, {}) : err(x.pos, "This cannot be passed");
      return [x, () => bind(x.name, owning(t, bits, x.pos))] as const;
    }
    if (t.k === "bytes") {
      const ptr = param("int", x.pos, { range: [0n, MAXPTR] }),
        len = param("int", x.pos, { range: [0n, t.of ? 1n << 32n : 1n << 40n] });
      return [
        x,
        () =>
          bind(x.name, {
            t,
            ptr,
            len,
            view: emit("vroot", "ghost", [], x.pos, {
              g: [ptr, len],
              aux: { ...t, family: t.mut ? "*given" : "constant", life: "js" },
            }),
          }),
      ] as const;
    }
    const v = (subject = param(
      tyOf(t),
      x.pos,
      t.k === "ref"
        ? { ref: { ...t, state: undefined }, life: t.layout.lives, range: refRange(t) }
        : t.k === "int"
          ? { range: t.range }
          : t.k === "bool"
            ? { range: [0n, 1n], bool: true }
            : { jsValue: mayBeCell(t) },
    ));
    return [
      x,
      () =>
        bind(
          x.name,
          t.k === "ref" && t.state ? narrowed({ t, v }, ...p.state(t.layout, t.state.name)!, [], x.pos) : { t, v },
        ),
    ] as const;
  }))
    run();
  f.borrows =
    !entry.trusted &&
    !entry.releases &&
    !entry.entry!.ends &&
    entry.params.every(x => !/^(linear|record)$/.test(type(x.ty).k));
  if (entry.ret && type(entry.ret).k === "vec") err(entry.pos, "This cannot be returned");
  if (f.params.length > 6) err(entry.pos, `"${entry.name}" needs more than six registers`);
  if (
    entry.named &&
    !entry.releases &&
    (entry.requires ||
      entry.params.some(
        x =>
          x.ty.slack ||
          x.ty.spill ||
          x.ty.lead ||
          x.ty.min ||
          x.ty.mut ||
          x.ty.optional ||
          !/^(bytes|word|int)$/.test(x.ty.name),
      ))
  )
    err(entry.pos, "Nothing holds what is outside to this", "boundary");
  if (entry.requires) for (const e of conjuncts(entry.requires)) trust(promise(e), entry.pos);
  if (entry.entry!.ends)
    mustLeave = emit("linnew", "ghost", [], entry.pos, {
      aux: { name: `leaving ${entry.entry!.ends[0]}.${entry.entry!.ends[1]}` },
    });
  if (entry.entry!.legacy) legacy = target();
  if (entry.entry!.kind !== "export" && p.state(p.get("layout", "Global", entry.pos), "Ready")) {
    // Before the first server there is nothing to work with.
    const early = target();
    bind("realm", narrow(lookup("global") as CV, { pos: entry.pos, path: ["Ready"] }, early));
    const on = cur;
    enter(early.block);
    stmt(legacy ? { k: "expr", e: { k: "legacy", pos: entry.pos }, pos: entry.pos } : { k: "trap", pos: entry.pos });
    cur = on;
  }
  if (entry.entry!.kind === "host") {
    const caller = lookup("caller") as CV;
    bind("this", loadField(caller, "this", entry.pos));
    for (const s of entry.body) {
      entry.entry!.args!.forEach((name, i) => {
        if (!lookup(name) && mentions(s, name))
          bind(name, library("argument", [caller, int(konst(i, entry.pos))], entry.pos));
      });
      subject = (lookup(entry.entry!.args!.at(-1)!) as CV | undefined)?.v;
      stmts([s]);
    }
  } else nested(() => stmts(entry.body));
  if (cur && rt) err(entry.pos, `"${entry.name}" can end without a value`, "total");
  leave(ret);
  enter(ret.block);
  if (cur) {
    const r = rt && getVar(ret.value!, entry.pos);
    if (entry.ensures) {
      bind("result", r!);
      for (const e of conjuncts(entry.ensures)) need(promise(e), entry.pos, `what "${entry.name}" ensures`, "requires");
    }
    if (entry.fallible || (rt?.k === "ref" && rt.optional)) emit("calm", "none", [], entry.pos);
    if (rt?.k === "ref") emit("use", "none", [], entry.pos, { g: [r!.v!], aux: { returned: true } });
    if (rt?.k === "linear") emit("linuse", "none", [], entry.pos, { g: [r!.v!] });
    if (rt?.k === "record" && rt.owned) {
      emit("linuse", "none", [], entry.pos, { g: [r!.fields!.get("token")!.v!] });
      r!.v = r!.fields!.get("bits")!.v;
    }
    if (rt?.k === "bytes") {
      emit("use", "none", [], entry.pos, { g: [r!.view!], aux: { shown: true } });
      (cur as Block).term = { t: "ret", v: r!.ptr, more: r!.len, pos: entry.pos };
    } else
      (cur as Block).term = {
        t: "ret",
        v:
          rt && rt.k !== "linear"
            ? (r!.v ?? err(entry.pos, "This cannot be returned"))
            : failed && konst(1, entry.pos, "bool"),
        pos: entry.pos,
      };
  }
  if (failed) {
    enter(failed.block);
    if (cur)
      (cur as Block).term =
        rt?.k === "bytes"
          ? { t: "ret", v: konst(0, entry.pos), more: konst(-1, entry.pos), pos: entry.pos }
          : { t: "ret", v: konst(failure(rt, entry.pos), entry.pos), pos: entry.pos };
  }
  if (legacy) {
    enter(legacy.block);
    if (cur) (cur as Block).term = { t: "tail", symbol: entry.entry!.legacy!, args: f.params, pos: entry.pos };
  }
  if (f.frames.some((o: any) => o.perishes) && all.some(b => b.ins.some(v => effectOf(v) === "js")))
    err(entry.pos, "What is on this stack does not outlast JavaScript", "expiry");
  f.backing = [...p.decls.values()].flatMap(d =>
    d.k === "layout" ? d.states.flatMap(s => s.backing.map(x => x.toLowerCase())) : [],
  );
  f.blocks = all.filter(b => b === f.entry || b.preds.length);
  for (const b of f.blocks) if (b.term.t === "none") throw new Error(`a block of ${f.name} leads nowhere`);
  resolve(f);
  return f;
}
