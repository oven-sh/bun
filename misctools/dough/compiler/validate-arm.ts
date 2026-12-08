// What the instructions of arm64 mean, for validate.ts.
import { M64 } from "./ir.ts";
import * as T from "./terms.ts";
type Term = T.Term;

const CC: Record<string, string> = {
    eq: "e",
    ne: "ne",
    hs: "ae",
    lo: "b",
    hi: "a",
    ls: "be",
    ge: "ge",
    lt: "l",
    gt: "g",
    le: "le",
  },
  WIDTH: Record<string, number> = { x: 8, w: 4, q: 16, d: 8, s: 4, b: 1 },
  LOW: Record<number, number> = { 1: 278, 2: 284, 4: 285, 8: 286, 16: 299 };
const number = (s: string) => (s[1] === "-" ? -BigInt(s.slice(2)) : BigInt(/^#0+$/.test(s) ? 0 : s.slice(1)));
function register(s: string) {
  if (s === "sp") return { r: 31, w: 8 };
  if (s === "xzr" || s === "wzr") return { zero: true, w: WIDTH[s[0]] };
  const m = /^([xwqdsb])(\d+)$|^v(\d+)\.(\w+)$/.exec(s);
  return m && (m[1] ? { r: +m[2] + (/[xw]/.test(m[1]) ? 0 : 32), w: WIDTH[m[1]] } : { r: 32 + +m[3], w: 16, of: m[4] });
}
/** `far` is what the linker is to fill in. */
export function operands(text: string, far?: { type: number; name: string; addend: bigint; at: Term }): any[] {
  text = text.replace(/\.h\[0\]$/, ".h0");
  const m = /^(.*?)(?:, )?\[(\w+)(?:, ([^\],]+))?(?:, lsl #(\d))?\](!|, #\S+)?$/.exec(text),
    out: any[] = (m ? m[1] : text)
      .replace(/[{}]/g, "")
      .split(",")
      .map(s => s.trim())
      .filter(s => s)
      .map(s => {
        const shift = /^(lsl|lsr|uxtx)(?: #(\S+))?$/.exec(s);
        return (
          register(s) ??
          (shift
            ? { shift: shift[1], by: BigInt(shift[2] ?? 0) }
            : s[0] === "#"
              ? { k: number(s) }
              : s in CC
                ? { cc: CC[s] }
                : /^0x/.test(s)
                  ? { to: parseInt(s, 16) }
                  : { unread: s })
        );
      });
  if (m && !register(m[2])) out.push({ unread: text });
  else if (m)
    out.push({
      base: (register(m[2]) as any).r,
      index: m[3] && m[3][0] !== "#" ? register(m[3]) : undefined,
      disp: m[3]?.[0] === "#" ? number(m[3]) : 0n,
      scale: 1n << BigInt(m[4] ?? 0),
      before: m[5] === "!",
      after: m[5]?.[0] === "," ? number(m[5].slice(2)) : undefined,
    });
  return Object.assign(out, { far });
}

type Machine = {
  s: { pc: number; regs: Term[]; flags?: (cc: string) => Term | undefined };
  load: (at: Term, w: number) => Term;
  store: (at: Term, w: number, v: Term) => void;
  compared: (p: Term, q: Term, w: number) => void;
  condition: (cc: string) => Term;
  fail: (why: string, ...t: Term[]) => never;
  aligned: (t: Term) => boolean;
  table: (name: string) => Uint8Array | undefined;
};
export function step(op: string, a: any, { s, load, store, compared, condition, fail, aligned, table }: Machine): any {
  const none = { zero: true, w: 8 },
    short = (
      {
        cmp: ["subs", 0],
        cmn: ["adds", 0],
        tst: ["ands", 0],
        neg: ["sub", 1],
        mvn: ["orn", 1],
        mul: ["madd", 3],
      } as any
    )[op];
  if (short) [op, a] = [short[0], Object.assign(a.toSpliced(short[1], 0, none), { far: a.far })];
  const [x, y, z, u] = a,
    far = a.far,
    zero = T.num(0n),
    cut = (t: Term, w: number) => (w >= 8 ? t : T.and(t, T.num((1n << BigInt(8 * w)) - 1n))),
    same = (b: number) => T.vconst(new Uint8Array(16).fill(b)),
    not = (t: Term) => T.xor(t, T.num(M64));
  const get = (o: any): Term =>
    o.zero
      ? zero
      : "k" in o
        ? T.num(o.k)
        : o.r === undefined
          ? fail("operand")
          : o.r >= 32
            ? s.regs[o.r]
            : cut(s.regs[o.r], o.w);
  const set = (o: any, v: Term) => {
    if (o.r === 18 || (o.r >= 40 && o.r < 48) || (o.r === 31 && !aligned(v))) fail("this register is not for that");
    if (!o.zero) s.regs[o.r] = o.r < 32 ? cut(v, o.w) : v;
  };
  const paged = (base: Term, type: number) =>
    far.type === type && base.op === "page" && base.a[0] === far.at ? far.at : fail("the rest of an address");
  const second = () => {
      const v = get(z);
      return !u ? v : u.shift === "lsr" ? T.shr(v, u.by) : u.shift ? T.mul(v, T.num(1n << u.by)) : fail("shift");
    },
    form = `${op} ${x?.of ?? ""}`,
    wide = a.every((o: any) => o.r === undefined || (o.r < 32 && o.w === 8));
  const last = a.at(-1);
  if (a.some((o: any) => o.unread || o.index === null || (o.of === "h0" && op !== "umov"))) fail("operand");
  if (
    far &&
    !(op === "add"
      ? a.length === 3 && last.k === 0n
      : /^(ldr|str)/.test(op)
        ? a.length === 2 && last.disp === 0n && !last.index && !last.before && last.after === undefined
        : op === "adrp"
          ? last.to === ((s.pc - 4) & ~4095)
          : /^bl?$/.test(op) && last.to === s.pc - 4)
  )
    fail("nothing is filled in here");
  const access = /^(ld|st)u?r(b|h|sw)?$|^(ld|st)p$|^ld1r$/.exec(op);
  if (access) {
    const m = a.at(-1),
      w = op === "ld1r" ? ({ "2d": 8, "16b": 1 } as any)[x.of] : (({ b: 1, h: 2, sw: 4 } as any)[access[2]] ?? x.w),
      base = s.regs[m.base];
    const at = far
        ? paged(base, LOW[w])
        : T.sum(
            [
              [base, 1n],
              ...(m.index ? [[m.index.w === 8 ? get(m.index) : fail("index"), m.scale] as [Term, bigint]] : []),
            ],
            m.disp,
          ),
      regs = a.slice(0, -1),
      place = (k: number) => T.sum([[at, 1n]], BigInt(k * w));
    if (x.r >= 32 && w !== 16 && op !== "ld1r") fail("part of a vector");
    if (
      ((m.before || m.after !== undefined) && regs.some((r: any) => r.r === m.base)) ||
      (op === "ldp" && x.r === y.r) ||
      m.base > 31
    )
      fail("unpredictable");
    if (m.before) set({ r: m.base, w: 8 }, at);
    if (op[0] === "s") regs.forEach((r: any, k: number) => store(place(k), w, w > 8 ? get(r) : cut(get(r), w)));
    else
      regs
        .map((_: any, k: number) => load(place(k), w))
        .forEach((v: Term, k: number) =>
          set(
            regs[k],
            op === "ld1r" ? T.opaque(w === 8 ? "quad" : "splat", [v], 0n, 16) : access[2] === "sw" ? T.sext32(v) : v,
          ),
        );
    if (m.after !== undefined) set({ r: m.base, w: 8 }, T.sum([[base, 1n]], m.after));
    return;
  }
  if (op === "nop") return;
  if (op === "b" || op === "bl") {
    if (far)
      return far.addend || far.type !== (op === "b" ? 282 : 283)
        ? fail("call")
        : { k: op === "b" ? "leave" : "call", far: far.name };
    if (op === "bl") fail("call");
    s.pc = x.to;
    return;
  }
  if (op.startsWith("b.")) return { k: "branch", c: condition(CC[op.slice(2)]), to: x.to };
  if (/^[ct]bn?z$/.test(op)) {
    const clear =
      op[0] === "c"
        ? T.eq(get(x), zero)
        : y.k === 63n
          ? T.not(T.lt(get(x), zero))
          : T.eq(T.and(s.regs[x.r], T.num(1n << y.k)), zero);
    return { k: "branch", c: op[2] === "n" ? T.not(clear) : clear, to: a.at(-1).to };
  }
  if (op === "ret" && !x) return { k: "leave" };
  if (op === "svc" && x.k === 0n) return { k: "syscall" };
  if (op === "brk") return { k: "trap" };
  if (op === "adrp") return set(x, T.opaque("page", [far?.type === 275 ? far.at : fail("page")]));
  if (op === "adr") return set(x, T.opaque("code", [], BigInt(y.to)));
  if (op === "br") {
    const to = get(x),
      code = to.a.find(p => p.op === "code"),
      entry = code && T.sub(to, code);
    if (entry?.op === "num") return void (s.pc = Number(code!.k + BigInt.asIntN(64, entry.k)));
    const at =
        entry?.op === "sext32" && entry.a[0].op === "table" && entry.a[0].w === 4 ? entry.a[0].a[0] : fail("jump", to),
      base = at.a.find(p => table(p.name!))!,
      rest = T.sub(at, base),
      bytes = Buffer.from(table(base.name!)!);
    return rest.op === "sum" && rest.a.length === 1 && rest.by![0] === 4n && !rest.k
      ? {
          k: "table",
          index: rest.a[0],
          target: (i: number) => (4 * i < bytes.length ? Number(code!.k) + bytes.readInt32LE(4 * i) : undefined),
        }
      : fail("jump", to);
  }
  if (/^(rbit|clz|sxtw)$/.test(op) && !(x.r < 31 && y.r < 31)) fail("register");
  if (op === "rbit") return set({ ...x, w: 8 }, T.opaque(`rbit${x.w}`, [get(y)]));
  if (op === "clz") {
    const v = s.regs[y.r];
    return set(
      x,
      v.op === `rbit${x.w}`
        ? x.w === 8
          ? T.opaque("ctz", v.a)
          : T.ctz32(v.a[0])
        : x.w === 8
          ? T.opaque("clz", [v])
          : fail("clz"),
    );
  }
  if (op === "sxtw") return set(x, T.sext32(get(y)));
  if (wide)
    switch (op) {
      case "add":
        return set(x, far ? paged(get(y), 277) : T.add(get(y), second()));
      case "sub":
        return set(x, T.sub(get(y), second()));
      case "subs":
      case "adds": {
        if (!x.zero || (op === "adds" && !(z.k > 0n))) fail("flags");
        return void compared(get(y), op === "subs" ? second() : T.sub(zero, second()), 8);
      }
      case "ands":
      case "bics": {
        const r = T.and(get(y), op === "ands" ? second() : not(second()));
        set(x, r);
        s.flags = cc => (cc === "e" ? T.eq(r, zero) : cc === "ne" ? T.not(T.eq(r, zero)) : undefined);
        return;
      }
      case "and":
        return set(x, T.and(get(y), second()));
      case "bic":
        return set(x, T.and(get(y), not(second())));
      case "orr":
        return set(x, T.or(get(y), second()));
      case "orn":
        return set(x, T.or(get(y), not(second())));
      case "eor":
        return set(x, T.xor(get(y), second()));
      case "mov":
        return set(x, get(y));
      case "movk":
        return set(
          x,
          get(x).op === "num" ? T.num((get(x).k & ~(0xffffn << (z?.by ?? 0n))) | (y.k << (z?.by ?? 0n))) : fail("movk"),
        );
      case "lsl":
        return set(x, "k" in z ? T.mul(get(y), T.num(1n << z.k)) : T.opaque("shlv", [get(y), get(z)]));
      case "lsr":
        return set(x, "k" in z ? T.shr(get(y), z.k) : T.opaque("shrv", [get(y), get(z)]));
      case "ubfx":
        return set(x, T.and(T.shr(get(y), z.k), T.num((1n << u.k) - 1n)));
      case "madd":
        return set(x, T.add(T.mul(get(y), get(z)), get(u)));
      case "csel":
        return set(x, T.select(condition(u.cc), get(y), get(z)));
      case "cset":
        return set(x, condition(y.cc));
      case "rev":
        return set(x, T.opaque("bswap", [get(y)]));
    }
  const LANES: Record<string, string> = {
    "and 16b": "vpand",
    "orr 16b": "vpor",
    "eor 16b": "vpxor",
    "cmeq 16b": "vpcmpeqb",
    "cmeq 2d": "vpcmpeqq",
    "cmgt 16b": "vpcmpgtb",
    "cmtst 16b": "cmtst",
    "umin 16b": "vpminub",
    "umin 8h": "vpminuw",
    "umax 16b": "vpmaxub",
    "add 16b": "vpaddb",
    "add 2d": "vpaddq",
    "uqsub 16b": "vpsubusb",
    "uqadd 16b": "vpaddusb",
    "zip2 2d": "vpunpckhqdq",
  };
  if (form in LANES) return set(x, T.vop(LANES[form], get(y), "k" in z ? (z.k ? fail("number") : same(0)) : get(z)));
  // One bit of every byte. After three rounds they have come together.
  const full = (v: Term): boolean =>
      /^(vpcmp(eqb|eqq|gtb)|cmtst)$/.test(v.op) || (/^vp(and|or|xor)$/.test(v.op) && v.a.every(full)),
    weights = T.vconst(Uint8Array.from({ length: 16 }, (_, i) => 1 << (i & 7)));
  const packed = (v: Term) => {
    if (v.op === "packed") return v;
    if (v.op === "vconst" && v.bytes!.every((c, i) => !c || c === 1 << (i & 7)))
      return T.opaque("packed", [T.num(v.bytes!.reduce((m, c, i) => m | (BigInt(!!c) << BigInt(i)), 0n))], 0n, 16);
    const rest = v.a.filter(p => p !== weights);
    return rest.length === 1 &&
      v.a.length === 2 &&
      full(rest[0]) &&
      (v.op === "vpand" || (v.op === "vpandn" && v.a[1] === weights))
      ? T.opaque(
          "packed",
          [v.op === "vpand" ? T.movemask(rest[0]) : T.xor(T.movemask(rest[0]), T.num(0xffffn))],
          0n,
          16,
        )
      : fail("bits", v);
  };
  const gathered = (v: Term, n: number) =>
    v.op === "packed" && v.k === 3n
      ? T.or(...v.a.slice(0, n).map((m, k) => T.mul(m, T.num(1n << BigInt(16 * k)))))
      : undefined;
  switch (form) {
    case "mov 16b":
      return set(x, y.of === "16b" ? get(y) : fail("mov"));
    case "bic 16b":
      return set(x, T.vop("vpandn", get(z), get(y)));
    case "cmlt 16b":
      return set(x, z.k === 0n ? T.vop("vpcmpgtb", same(0), get(y)) : fail("number"));
    case "movi 16b":
    case "movi 2d":
      return set(x, a.length === 2 && (x.of === "16b" || !y.k) ? same(Number(y.k)) : fail("movi"));
    case "ushr 8h":
      return set(x, T.opaque("vpsrlw", [get(y)], z.k, 16));
    case "ushr 16b":
      return set(x, z.k === 4n ? T.vop("vpand", T.opaque("vpsrlw", [get(y)], 4n, 16), same(15)) : fail("shift"));
    case "tbl 16b": {
      const i = get(z),
        masked = i.op === "vpand" && i.a.includes(same(0x8f)) ? i.a.find(p => p !== same(0x8f)) : undefined;
      return set(
        x,
        a.length === 3 && (masked || i.op === "high" || (i.op === "vconst" && i.bytes!.every(k => k < 16 || k > 127)))
          ? T.vop("vpshufb", get(y), masked ?? i)
          : fail("tbl", i),
      );
    }
    case "zip1 2d": {
      const [p, q] = [get(y), get(z)];
      return set(
        x,
        p.op === "sqxtun" && q.op === "sqxtun" ? T.vop("vpackuswb", p.a[0], q.a[0]) : T.vop("vpunpcklqdq", p, q),
      );
    }
    case "ext 16b":
      return set(x, y.r === z.r && u.k === 8n ? T.opaque("vpshufd", [get(y)], 0x4en, 16) : fail("ext"));
    case "dup 16b":
      return set(x, T.opaque("splat", [cut(get(y), 1)], 0n, 16));
    case "dup 2d":
      return set(x, T.opaque("quad", [get(y)], 0n, 16));
    case "addp 16b": {
      const [p, q] = [packed(get(y)), packed(get(z))];
      return set(x, p.k === q.k ? T.opaque("packed", [...p.a, ...q.a], p.k + 1n, 16) : fail("bits"));
    }
    case "umaxp 16b":
      return set(x, y.r === z.r ? T.opaque("umaxp", [get(y)], 0n, 16) : fail("umaxp"));
    case "xtn 2s":
    case "sqxtun 8b":
    case "cnt 8b":
      return set(x, T.opaque(op, [get(y)], 0n, 16));
    case "shrn 2s":
      return set(x, T.opaque(op, [get(y)], z.k, 16));
    case "umull 2d": {
      const [p, q] = [get(y), get(z)];
      return set(
        x,
        p.op === "xtn" && q.op === "shrn" && q.k === 32n && p.a[0] === q.a[0]
          ? T.opaque("cross", p.a, 0n, 16)
          : fail("umull"),
      );
    }
    case "addv ":
      return set(x, x.w === 1 && y.of === "8b" ? T.opaque(op, [get(y)], 0n, 16) : fail("addv"));
    case "umov ":
      return set(x, (y.of === "h0" && x.r < 31 && gathered(get(y), 1)) || fail("umov"));
    case "fmov ": {
      const v = get(y);
      if (x.r >= 32) return set(x, x.w === 8 && y.r < 32 ? T.opaque("moved8", [v], 0n, 16) : fail("fmov"));
      return set(
        x,
        gathered(v, x.w / 2) ??
          (x.w === 8
            ? v.op === "umaxp"
              ? T.opaque("any", v.a)
              : T.opaque("first8", [v])
            : v.op === "addv" && v.a[0].op === "cnt" && v.a[0].a[0].op === "moved8"
              ? T.opaque("popcnt", v.a[0].a[0].a)
              : fail("fmov")),
      );
    }
  }
  return fail(`no meaning for ${op}`);
}
