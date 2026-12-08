// The proved program once more, for processors without AVX2 and BMI: a vector of 32 bytes is two of 16.
import { type Data, type Func, GHOST_STATEMENTS, M64, range, same, termUses, type Ty, Val } from "./ir.ts";

export function older(f: Func, data: Map<string, Data>) {
  const constant = (bytes: Uint8Array) => {
    let name = `.Lo${Bun.hash(bytes).toString(36)}_${bytes.length}`;
    while (data.has(name) && Buffer.compare(data.get(name)!.bytes, bytes)) name += "_";
    data.set(name, { name, bytes, align: 16 });
    return name;
  };
  const users = new Map<Val, { by?: Val }[]>(),
    use = (v: Val, u: { by?: Val }) => (users.get(same(v)) ?? users.set(same(v), []).get(same(v))!).push(u);
  for (const b of f.blocks) {
    for (const p of b.phis) p.args.forEach(a => use(a, {}));
    for (const v of b.ins)
      if (v.ty !== "ghost" && !GHOST_STATEMENTS.has(v.op) && same(v) === v) v.args.forEach(a => use(a, { by: v }));
    termUses(b.term).forEach(a => use(a, {}));
  }
  const isZero = (v: Val) => same(v).isConst && !same(v).imm,
    tested = (c: Val, x: Val) => (c.op === "eq" || c.op === "ne") && same(c.args[0]) === same(x) && isZero(c.args[1]);
  const halves = new Map<Val, Val[]>(),
    later: (() => void)[] = [],
    of = (v: Val) => halves.get(v) ?? fail(v),
    fail = (v: Val): never => {
      throw new Error(`${v.op} has no halves`);
    };
  for (const b of f.blocks) {
    b.phis = b.phis.flatMap(p => {
      if (p.ty !== "v32") return [p];
      const two = [0, 1].map(() => Object.assign(new Val("phi", "v16", [], p.pos), { block: b }));
      halves.set(p, two);
      later.push(() => two.forEach((h, k) => (h.args = p.args.map(a => of(a)[k]))));
      return two;
    });
    b.ins = b.ins.flatMap(v => {
      const out: Val[] = [],
        make = (op: string, ty: Ty, args: Val[], more = {}) => {
          const x = Object.assign(new Val(op, ty, args, v.pos), { block: b }, more);
          if (!x.isConst) out.push(x);
          return x;
        },
        K = (imm: bigint, ty: Ty = "word") => make("const", ty, [], { imm });
      const become = (op: string, args: Val[], aux?: object) => (
          Object.assign(v, { op, args, aux, imm: 0n }),
          [...out, v]
        ),
        turn = become,
        two = (h: Val[]) => (halves.set(v, h), out),
        both = (one: (k: number) => Val) => [0, 1].map(one);
      const vop = (name: string, x: Val, y: Val) => make("vop", "v16", [x, y], { aux: { name } }),
        [x, y] = v.args;
      if (v.op === "bzhi" && f.arm && range(y)[0] >= 0n && range(y)[1] < 64n)
        return become("and", [x, make("xor", "word", [make("shl", "word", [K(M64), y]), K(M64)])], { range: range(v) });
      if (v.op === "bit" && f.arm)
        return become("ne", [
          make("and", "word", [make("shr", "word", [x, make("and", "int", [y, K(31n, "int")])]), K(1n)]),
          K(0n),
        ]);
      if (v.op === "bzhi") {
        const table = make("sym", "int", [], {
            aux: constant(
              new Uint8Array(BigUint64Array.from({ length: 256 }, (_, n) => (1n << BigInt(n)) - 1n).buffer),
            ),
          }),
          [lo, hi] = range(y),
          aux = { range: range(v) };
        const at = make("add", "int", [
          table,
          make("mul", "int", [lo >= 0n && hi < 256n ? y : make("and", "int", [y, K(255n, "int")]), K(8n, "int")]),
        ]);
        const low = { w: 8, fixed: true, name: "low", place: { family: "constant", lo: 0, hi: 0 } };
        return x.isConst && x.imm === M64
          ? become("load", [at], low)
          : become("and", [x, make("load", "word", [at], { aux: low })], aux);
      }
      if (v.ty !== "v32" && !v.args.some(a => a.ty === "v32")) return [v];
      const half = (k: number, more = {}) =>
          make(
            v.op,
            v.ty === "v32" ? "v16" : v.ty,
            v.args.map(a => (a.ty === "v32" ? of(a)[k] : a)),
            { imm: v.imm, g: v.g, aux: v.aux, ...more },
          ),
        narrow = { aux: { ...v.aux, w: 16 } };
      switch (v.op) {
        case "vconst":
          return two(
            both(k => {
              const bytes = v.aux.bytes.slice(16 * k, 16 * k + 16);
              return bytes.some((c: number) => c)
                ? half(k, { aux: { bytes, name: constant(bytes) } })
                : make("vzero", "v16", []);
            }),
          );
        case "vload":
        case "vstore":
          return two(both(k => half(k, { ...narrow, imm: v.imm + BigInt(16 * k) })));
        case "vzero":
        case "vor":
        case "vop":
        case "vshift":
          return two(both(half));
        case "vsplat":
        case "vquad": {
          const h = half(0);
          return two([h, h]);
        }
        case "vtwice":
          return two([x, x]);
        case "vswap": {
          const [lo, hi] = of(x);
          return two(
            v.imm === 0x4en
              ? [hi, lo]
              : v.imm === 0xd8n
                ? [vop("vpunpcklqdq", lo, hi), vop("vpunpckhqdq", lo, hi)]
                : fail(v),
          );
        }
        case "vmask":
        case "vsame":
        case "vdiffer":
        case "stopmask": {
          const anyWill = (users.get(v) ?? []).every(u => u.by && tested(u.by, v)),
            flipped = v.op === "vdiffer",
            aux = { range: range(v) };
          // What is only 0 or not where `v` is is another value, about which nothing has been proved.
          const another = (op: string, args: Val[], aux?: object) => {
              const x = make(op, v.ty, args, { aux });
              for (const u of users.get(v) ?? []) u.by!.args = [x, u.by!.args[1]];
              return out;
            },
            become = anyWill ? another : turn;
          if (anyWill && v.op !== "stopmask") {
            const [lo, hi] =
              v.op === "vmask" ? of(x) : both(k => vop(f.arm && flipped ? "vpxor" : "vpcmpeqb", of(x)[k], of(y)[k]));
            if (f.arm) {
              const either = make("vor", "v16", [lo, hi]);
              return become("vany", [v.op === "vmask" ? vop("vpcmpgtb", make("vzero", "v16", []), either) : either]);
            }
            return flipped
              ? become("xor", [make("vmask", "word", [vop("vpand", lo, hi)], narrow), K(0xffffn)], aux)
              : become("vmask", [make("vor", "v16", [lo, hi])], narrow.aux);
          }
          const [lo, hi] = both(k => half(k, flipped && f.old ? { ...narrow, op: "vsame" } : narrow)),
            up = anyWill && f.old ? hi : make("shl", "word", [hi, K(16n, "int")]);
          return flipped && f.old
            ? become("xor", [make("or", "word", [lo, up]), K(0xffffffffn)], aux)
            : become("or", [lo, up], aux);
        }
      }
      return fail(v);
    });
  }
  later.forEach(go => go());
}
