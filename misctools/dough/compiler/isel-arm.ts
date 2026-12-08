// Chooses instructions for arm64. As with isel.ts, nothing here is trusted.
import { FIXED, isMask, isSmall, reaches, ZR } from "./arm.ts";
import { bits, type Block, type Func, M64, range, signed, termUses, unsigned, Val } from "./ir.ts";
import { isFree, magic, type MB, type MI, type Src, type Target, usesOf, type VMem } from "./isel.ts";
import { changes } from "./meaning.ts";
import type { Plan } from "./plans.ts";
import { negate } from "./x64.ts";

export function select(f: Func, constant: (bytes: Uint8Array) => string, T: Target): Map<Block, MB> {
  const count = new Map<Val, number>(),
    asAddress = new Map<Val, number>(),
    at = new Map<Val, number>(),
    bump = (m: Map<Val, number>, v: Val) => m.set(v, (m.get(v) ?? 0) + 1);
  const consts = new Map<string, Val>(),
    one = (v: Val) => {
      if (!isFree(v)) return v;
      const k = `${v.op} ${unsigned(v.imm)} ${v.op === "sym" ? v.aux : v.op === "frame" ? f.frames.indexOf(v.aux) : v.op === "vconst" ? v.aux.name : ""}`;
      if (!consts.has(k)) consts.set(k, v);
      return consts.get(k)!;
    };
  const make = (op: string, ty: Val["ty"], args: Val[], more: object = {}) =>
      Object.assign(new Val(op, ty, args, f.entry.pos!), more),
    K = (imm: bigint) => one(make("const", "word", [], { imm }));
  const vector = (b: number[]) => {
      const bytes = Uint8Array.from(b);
      return one(make("vconst", "v16", [], { aux: { bytes, name: constant(bytes) } }));
    },
    weights = () => vector(Array.from({ length: 16 }, (_, i) => 1 << (i & 7)));
  for (const b of f.blocks) {
    b.ins = b.ins.filter(v => !isFree(v));
    for (const v of [...b.phis, ...b.ins]) v.args = v.args.map(one);
    const t = b.term;
    if (t.t === "ret" && t.v) {
      t.v = one(t.v);
      t.more &&= one(t.more);
    } else if (t.t === "tail") t.args = t.args.map(one);
    b.ins.forEach((v, i) => at.set(v, i));
    for (const v of [...b.phis, ...b.ins])
      v.args.forEach((a, i) => {
        bump(count, a);
        if (!i && /^v?(load|store)$/.test(v.op)) bump(asAddress, a);
      });
    termUses(t).forEach(a => bump(count, a));
  }
  const isCompare = (v: Val) => /^(eq|ne|lt|le|ltu|leu|inset|within)$/.test(v.op),
    needed = new Set<Val>(),
    again = new Set<Val>();
  for (const b of f.blocks)
    for (const v of b.ins)
      if (isCompare(v) && count.get(v)! > 1) {
        const [x, y] = v.args,
          test = /eq|ne/.test(v.op) && x.op === "and" && count.get(x) === 1 && x.args[1].isConst && y.isConst && !y.imm;
        if (test) again.add(x);
        for (let k = 1; k < count.get(v)!; k++) (test ? x.args : v.args).forEach(a => bump(count, a));
      }
  const single = (v: Val) => count.get(v) === 1,
    isAdd = (v: Val) => v.op === "add" || v.op === "addw",
    zero = { r: FIXED + ZR },
    log = (n: bigint) => (n > 0n && !(n & (n - 1n)) ? BigInt(n.toString(2).length - 1) : undefined);
  const factor = (v: Val): [Val, bigint] | undefined =>
    /^mulw?$/.test(v.op) && v.args[1].isConst
      ? [v.args[0], unsigned(v.args[1].imm)]
      : v.op === "shl" && v.args[1].isConst
        ? [v.args[0], 1n << v.args[1].imm]
        : undefined;
  const out = new Map<Block, MB>(),
    made = new Set<Val>();

  for (const b of f.blocks.toReversed()) {
    let seq: MI[] = [],
      here = b.ins.length;
    const all: MI[][] = [],
      emit = (m: MI) => {
        seq.push(m);
        if (m.d) made.add(m.d);
        for (const u of usesOf(m)) needed.add(u);
        return m;
      };
    const sinks = (v: Val) =>
      v.block === b &&
      b.ins
        .slice(at.get(v)! + 1, here)
        .every(
          x =>
            !/^(call|sys)$/.test(x.op) &&
            (!/store/.test(x.op) || !changes(x, v)) &&
            !((v.aux.shared || x.aux?.shared) && /load/.test(x.op)),
        );
    const folds = (v: Val, w: number) => v.op === "load" && single(v) && !v.aux.signed && v.aux.w === w && sinks(v),
      near = (v: Val) => single(v) && v.block === b;
    const temp = (ty: Val["ty"] = "word") => make("plan", ty, [], { block: b }),
      to = (op: string, s: Src[], ty: Val["ty"] = "word", more = {}) =>
        emit({ op, w: ty === "word" ? 8 : 16, d: temp(ty), s, ...more }).d!;
    const orZero = (v: Val): Src => (v.isConst && !v.imm ? zero : v);
    /** A second operand that is shifted on the way in. */
    const shifted = (v: Val): [Src[], string?] | undefined => {
      if (!near(v)) return;
      const k = factor(v) && log(factor(v)![1]);
      return k !== undefined
        ? [[factor(v)![0], { imm: k }]]
        : v.op === "shr" && v.args[1].isConst
          ? [[v.args[0], { imm: v.args[1].imm }], "lsr"]
          : undefined;
    };

    const address = (root: Val, disp: bigint, w: number, plain = false): VMem => {
      const parts: Val[] = [];
      let more = 0n;
      const take = (v: Val, depth: number) => {
        if (v.isConst) more += signed(v.imm);
        else if (isAdd(v) && depth < 4 && (depth ? single(v) : asAddress.get(v) === count.get(v) || v.args[1].isConst))
          v.args.forEach(a => take(a, depth + 1));
        else parts.push(v);
      };
      take(root, 0);
      const d = Number(disp + more),
        frame = parts.find(p => p.op === "frame"),
        rest = parts.filter(p => p !== frame),
        scaled = (p: Val) =>
          single(p) && factor(p)?.[1] === BigInt(w) ? { index: factor(p)![0], scale: w } : undefined;
      if (parts.length > 2 || !parts.length || Math.abs(d) >= 1 << 24)
        return { base: root, scale: 1, disp: Number(disp) };
      if (frame && !plain)
        return {
          frame: frame.aux,
          disp: d + Number(frame.imm),
          ...(rest.length ? (scaled(rest[0]) ?? { index: rest[0], scale: 1 }) : { scale: 1 }),
        };
      if (parts.length === 1)
        return parts[0].op === "sym" && !plain
          ? { sym: parts[0].aux, scale: 1, disp: d }
          : { base: parts[0], scale: 1, disp: d };
      if (!d && !plain && single(root))
        return scaled(parts[1])
          ? { base: parts[0], disp: 0, ...scaled(parts[1])! }
          : scaled(parts[0])
            ? { base: parts[1], disp: 0, ...scaled(parts[0])! }
            : { base: parts[0], index: parts[1], scale: 1, disp: 0 };
      if (!more) return { base: root, scale: 1, disp: d };
      return { base: ((root as any).scaled ??= make("addw", "word", parts, { block: root.block })), scale: 1, disp: d };
    };
    const mem = (v: Val, plain = false): Src => ({ m: address(v.args[0], v.imm, v.aux.w, plain) });
    const logical = (op: string, d: Val | undefined, x: Val, y: Val, not?: string) => {
      if (y.isConst && isMask(y.imm)) return emit({ op, w: 8, d, s: [x, { imm: unsigned(y.imm) }] });
      if (not)
        for (const [p, q] of [
          [x, y],
          [y, x],
        ])
          if (q.op === "xor" && near(q) && q.args[1].isConst && unsigned(q.args[1].imm) === M64)
            return emit({ op: not, w: 8, d, s: [p, q.args[0]] });
      for (const [p, q] of [
        [x, y],
        [y, x],
      ]) {
        const s = shifted(q);
        if (s) return emit({ op, w: 8, d, s: [p, ...s[0]], cc: s[1] });
      }
      return emit({ op, w: 8, d, s: [x, y] });
    };
    /** With `fused`, the branch itself may do the test. */
    const flags = (c: Val, fused: boolean): string => {
      const some = (x: Val) => emit(fused ? { op: "cb", w: 8, s: [x] } : { op: "cmp", w: 8, s: [x, { imm: 0n }] }),
        bit = (x: Val, k: bigint) =>
          emit(fused ? { op: "tb", w: 8, s: [x, { imm: k }] } : { op: "tst", w: 8, s: [x, { imm: 1n << k }] });
      if (!isCompare(c)) {
        if (c.op === "call" && !c.aux.checked) emit({ op: "tst", w: 8, s: [c, { imm: 255n }] });
        else some(c);
        return "ne";
      }
      if (c.op === "inset") {
        some(
          emit({
            op: "ldr",
            w: 1,
            d: temp(),
            s: [
              { m: { base: one(make("sym", "int", [], { aux: c.aux.table })), index: c.args[0], scale: 1, disp: 0 } },
            ],
          }).d!,
        );
        return "ne";
      }
      const compare = (x: Val, k: bigint) =>
        emit(
          isSmall(k)
            ? { op: "cmp", w: 8, s: [x, { imm: k }] }
            : isSmall(-k)
              ? { op: "cmn", w: 8, s: [x, { imm: -k }] }
              : { op: "cmp", w: 8, s: [x, K(unsigned(k))] },
        );
      if (c.op === "within") {
        compare(c.aux.lo ? plus(temp(), c.args[0], -c.aux.lo) : c.args[0], c.aux.hi - c.aux.lo);
        return "be";
      }
      let [x, y] = c.args,
        cc = { eq: "e", ne: "ne", lt: "l", le: "le", ltu: "b", leu: "be" }[c.op]!;
      if (x.isConst) {
        [x, y] = [y, x];
        cc = ({ l: "g", le: "ge", b: "a", be: "ae" } as any)[cc] ?? cc;
      }
      if ((cc === "e" || cc === "ne") && y.isConst && !y.imm) {
        if (x.op === "and" && (near(x) || again.has(x))) {
          const [p, q] = x.args,
            k = q.isConst ? log(unsigned(q.imm)) : undefined;
          if (k !== undefined && k < 63n) bit(p, k);
          else logical("tst", undefined, p, q, "tstnot");
          return cc;
        }
        if (!(/^(xor|subw?)$/.test(x.op) && near(x))) {
          some(x);
          return cc;
        }
        [x, y] = x.args;
        if (x.isConst) [x, y] = [y, x];
      }
      if (fused && y.isConst && !y.imm && (cc === "l" || cc === "ge")) {
        bit(x, 63n);
        return cc === "l" ? "ne" : "e";
      }
      if (y.isConst) compare(x, signed(y.imm));
      else emit({ op: "cmp", w: 8, s: [x, y] });
      return cc;
    };
    const plus = (d: Val, x: Val, k: bigint) =>
      emit(
        isSmall(k)
          ? { op: "add", w: 8, d, s: [x, { imm: k }] }
          : isSmall(-k)
            ? { op: "sub", w: 8, d, s: [x, { imm: -k }] }
            : { op: "add", w: 8, d, s: [x, K(unsigned(k))] },
      ).d!;
    const full = (v: Val): boolean =>
      (v.op === "vop" &&
        (/vpcmp(eqb|eqq|gtb)/.test(v.aux.name) || (/vpand|vpxor/.test(v.aux.name) && v.args.every(full)))) ||
      (v.op === "vor" && v.args.every(full));
    const shuffle = (d: Val, table: Val, i: Val, small: boolean) =>
      emit({ op: "tbl", w: 16, d, s: [table, small ? i : to("vpand", [i, vector(Array(16).fill(0x8f))], "v16")] }).d!;
    /** A vector whose bytes are 0 or 255, and whether 0 is what counts. */
    const marked = (v: Val): [Val, boolean] => {
      const [x, y] = v.args;
      if (v.op === "vmask") return [full(x) ? x : to("cmlt0", [x], "v16"), false];
      if (v.op !== "stopmask")
        return [y.op === "vzero" ? to("cmeq0", [x], "v16") : to("vpcmpeqb", [x, y], "v16"), v.op === "vdiffer"];
      const p: Plan = v.aux.plan,
        r: Val[] = [],
        whole = new Set<Val>(),
        small = new Set<Val>(),
        get = (n: string) => (n === "x" ? x : n[0] === "t" ? v.args[+n.slice(1) + 1] : r[+n.slice(1)]),
        steps = [...p.steps];
      const tests =
        steps.length > 1 &&
        steps.at(-1)!.op === "eq" &&
        get(steps.at(-1)!.b)?.op === "vzero" &&
        steps.at(-2)!.op === "and";
      if (tests) steps.pop();
      steps.forEach((s, i) => {
        const [a, c] = [get(s.a), get(s.b)],
          d =
            s.op === "hi"
              ? to("high4", [a], "v16")
              : s.op === "shuf"
                ? shuffle(temp("v16"), a, c, small.has(c))
                : to(
                    tests && i === steps.length - 1
                      ? "cmtst"
                      : {
                          and: "vpand",
                          or: "vpor",
                          eq: "vpcmpeqb",
                          minu: "vpminub",
                          maxu: "vpmaxub",
                          add: "vpaddb",
                          gt: "vpcmpgtb",
                          subus: "vpsubusb",
                          addus: "vpaddusb",
                        }[s.op],
                    [a, c],
                    "v16",
                  );
        if (s.op === "hi") small.add(d);
        if (/eq|gt/.test(s.op) || (s.op === "or" && whole.has(a) && whole.has(c))) whole.add(d);
        r.push(d);
      });
      const last = r.at(-1) ?? x;
      return [tests || whole.has(last) ? last : to("cmlt0", [last], "v16"), p.invert !== tests];
    };
    const isMasking = (v: Val) => /^(vmask|vsame|vdiffer|stopmask)$/.test(v.op),
      joins = (v: Val, by: bigint) => {
        if (v.op === "or")
          for (const [p, q] of [v.args, v.args.toReversed()])
            if (near(p) && near(q) && q.op === "shl" && q.args[1].isConst && q.args[1].imm === by && near(q.args[0]))
              return [p, q.args[0]];
      };
    const masksIn = (v: Val): Val[] | undefined => {
      const two = (x: Val) => {
          const h = joins(x, 16n);
          return h?.every(isMasking) ? h : undefined;
        },
        four = joins(v, 32n)?.map(two);
      return isMasking(v) ? [v] : (two(v) ?? (four?.every(h => h) ? (four.flat() as Val[]) : undefined));
    };
    const value = (v: Val): unknown => {
      const [x, y, z] = v.args,
        op = v.op,
        masks = masksIn(v);
      if (masks)
        return emit({
          op: "gather",
          w: 8,
          d: v,
          s: masks.map(m => {
            const [t, not] = marked(m);
            return to(not ? "vbic" : "vpand", not ? [weights(), t] : [t, weights()], "v16");
          }),
        });
      if (isCompare(v)) return emit({ op: "cset", w: 8, d: v, s: [], cc: negate(flags(v, false)) });
      switch (op) {
        case "param":
          return;
        case "same":
          return emit({ op, w: 8, d: v, s: [x], two: true });
        case "keep":
          return isFree(x) || emit({ op: "keep", w: 8, s: [x] });
        case "add":
        case "addw": {
          if (y.isConst)
            return x.op === "frame"
              ? emit({
                  op: "lea",
                  w: 8,
                  d: v,
                  s: [{ m: { frame: x.aux, scale: 1, disp: Number(x.imm + signed(y.imm)) } }],
                })
              : plus(v, x, signed(y.imm));
          for (const [p, q] of [
            [x, y],
            [y, x],
          ]) {
            const s = shifted(q);
            if (s) return emit({ op: "add", w: 8, d: v, s: [p, ...s[0]], cc: s[1] });
          }
          for (const [p, q] of [
            [x, y],
            [y, x],
          ])
            if (/^mulw?$/.test(q.op) && near(q)) return emit({ op: "madd", w: 8, d: v, s: [...q.args, p] });
          return emit({ op: "add", w: 8, d: v, s: [x, y] });
        }
        case "sub":
        case "subw": {
          if (y.isConst) return plus(v, x, -signed(y.imm));
          const s = shifted(y);
          return emit({ op: "sub", w: 8, d: v, s: [orZero(x), ...(s?.[0] ?? [y])], cc: s?.[1] });
        }
        case "or":
          return logical("orr", v, x, y, "orn");
        case "xor":
          return y.isConst && unsigned(y.imm) === M64
            ? emit({ op: "orn", w: 8, d: v, s: [zero, x] })
            : logical("eor", v, x, y);
        case "and": {
          const n = y.isConst ? log(unsigned(y.imm) + 1n) : undefined;
          if (n && x.op === "shr" && near(x) && x.args[1].isConst && x.args[1].imm + n <= 64n)
            return emit({
              op: "ubfm",
              w: 8,
              d: v,
              s: [x.args[0], { imm: x.args[1].imm }, { imm: x.args[1].imm + n - 1n }],
            });
          return logical("and", v, x, y, "bic");
        }
        case "mul":
        case "mulw":
        case "shl": {
          if (op === "shl" && !y.isConst) return emit({ op: "lslv", w: 8, d: v, s: [x, y] });
          const n = factor(v)?.[1],
            k = n && log(n),
            above = n && log(n - 1n);
          return k
            ? emit({ op: "ubfm", w: 8, d: v, s: [x, { imm: 64n - k }, { imm: 63n - k }] })
            : above
              ? emit({ op: "add", w: 8, d: v, s: [x, x, { imm: above }] })
              : emit({ op: "madd", w: 8, d: v, s: [x, y, zero] });
        }
        case "div": {
          const [c, s] = magic(y.imm, range(x)[1] < 0xffffffffn ? range(x)[1] : 0xffffffffn);
          return emit({ op: "ubfm", w: 8, d: v, s: [to("madd", [x, K(c), zero]), { imm: s }, { imm: 63n }] });
        }
        case "shr":
          return emit(
            y.isConst
              ? { op: "ubfm", w: 8, d: v, s: [x, { imm: y.imm }, { imm: 63n }] }
              : { op: "lsrv", w: 8, d: v, s: [x, y] },
          );
        case "crc":
          return emit({ op: "crc32cx", w: 8, d: v, s: [x, y] });
        case "ctz":
        case "clz":
        case "popcnt":
          return emit({ op, w: 8, d: v, s: [x] });
        case "ctzw":
          return emit({ op: "ctz32", w: 8, d: v, s: [v.aux.w === 32 ? x : to("orr", [x, { imm: 0x10000n }])] });
        case "bswap":
        case "sext32":
          return emit({ op: op === "bswap" ? "rev" : "sxtw", w: 8, d: v, s: [x] });
        case "select": {
          const cc = flags(x, false);
          return emit({ op: "csel", w: 8, d: v, s: [orZero(y), orZero(z)], cc, keepFlags: true });
        }
        case "load":
        case "vload":
          return emit({ op: v.aux.signed ? "ldrsw" : "ldr", w: v.aux.w, d: v, s: [mem(v)] });
        case "store":
        case "vstore":
          return emit({ op: "str", w: v.aux.w, s: [orZero(y), mem(v)] });
        case "vor":
          return emit({ op: "vpor", w: 16, d: v, s: [x, y] });
        case "vop": {
          const name = v.aux.name,
            high = (p: Val) =>
              p.op === "vop" &&
              p.aux.name === "vpand" &&
              [p.args, p.args.toReversed()].find(
                ([s, c]) =>
                  s.op === "vshift" && s.imm === 4n && c.op === "vconst" && c.aux.bytes.every((k: number) => k === 15),
              );
          if (high(v)) return emit({ op: "high4", w: 16, d: v, s: [(high(v) as Val[])[0].args[0]] });
          if (name === "vpshufb")
            return shuffle(
              v,
              x,
              y,
              !!high(y) || (y.op === "vconst" && y.aux.bytes.every((k: number) => k < 16 || k > 127)),
            );
          return emit(
            name === "vpcmpgtb" && x.op === "vzero"
              ? { op: "cmlt0", w: 16, d: v, s: [y] }
              : { op: name, w: 16, d: v, s: [x, y] },
          );
        }
        case "vfirst":
        case "vany":
        case "vcross":
          return emit({ op: { vfirst: "from8", vany: "any", vcross: "cross" }[op], w: 16, d: v, s: [x] });
        case "vturn":
          return emit({ op: "ext8", w: 16, d: v, s: [x, x] });
        case "vquad":
        case "vsplat": {
          const w = op === "vquad" ? 8 : 1;
          return emit(
            folds(x, w) ? { op: `ld1r${w}`, w: 16, d: v, s: [mem(x, true)] } : { op: `dup${w}`, w: 16, d: v, s: [x] },
          );
        }
        case "vshift":
          return emit({ op: "ushr16", w: 16, d: v, s: [x, { imm: v.imm }] });
        case "call":
          return emit({
            op: "call",
            w: 8,
            d: v.ty === "none" ? undefined : v,
            s: v.args,
            fixed: T.args,
            clobbers: T.call,
            target: { sym: v.aux.symbol, off: 0 },
            from: v,
          });
        case "sys":
          return emit({ op: "syscall", w: 8, d: v, s: v.args, fixed: T.sys, clobbers: 1, from: v });
      }
      throw new Error(`no instruction for ${op}`);
    };

    const t = b.term,
      mb: MB = { b, ins: [], freq: 0 };
    for (const s of b.succs) for (const p of s.phis) needed.add(p.args[s.preds.indexOf(b)]);
    if (t.t === "br") mb.cc = flags(t.c, true);
    else termUses(t).forEach(v => needed.add(v));
    all.push(seq);
    for (here = b.ins.length - 1; here >= 0; here--) {
      const v = b.ins[here];
      seq = [];
      if ((needed.has(v) && !made.has(v)) || /^(v?store|call|sys|keep)$/.test(v.op)) value(v);
      const scaled: Val | undefined = (v as any).scaled;
      if (scaled && needed.has(scaled)) {
        const rest = seq;
        seq = [];
        value(scaled);
        seq.push(...rest);
      }
      all.push(seq);
    }
    mb.ins = all.reverse().flat();
    out.set(b, mb);
  }
  return out;
}
