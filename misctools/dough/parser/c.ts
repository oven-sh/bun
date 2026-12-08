// The back end that writes C, to measure what clang and gcc make of the same graph.
//   library: what a general-purpose language gives. State behind a pointer, checked reads, errors as results, scalar loops, kernels behind a pointer.
//   memory / regcall / global: everything the primitives know. They differ in where the state lives.
import { type Block, blocksOf, type Func, type Instr, type Program, succs, type Val } from "./lower.ts";
import { isVar, layout, type Schedule, usesDefs } from "./opt.ts";
import { bit, members, range } from "./prove.ts";
import { failures, perfectHash, scanPlan, scanWidth } from "./shared.ts";

export type CMode = "library" | "memory" | "regcall" | "global";
/** What library style may be told, one thing at a time, to see what each is worth (ladder.ts). */
export type Assumption = "padding" | "offsets" | "bound" | "unwind" | "classes" | "cpu" | "words" | "flow";
export function emitC(
  p: Program,
  s: Schedule,
  mode: CMode,
  hints: boolean,
  uniform = false,
  told = new Set<Assumption>(),
): string {
  const lacks = (a: Assumption) => mode === "library" && !told.has(a);
  const lib = mode === "library",
    inMemory = lib || mode === "memory",
    o: string[] = [],
    tables = new Map<string, string>(),
    classes: bigint[] = [];
  const S = (n: string) => (inMemory ? `c->${n}` : n),
    id = (v: string) => `v_${v.replace(/\W/g, "_")}`;
  const V = (v: Val): string =>
    typeof v === "number"
      ? `${v}`
      : v[0] === "@"
        ? `BYTE(${v.slice(1)})`
        : v === "%here"
          ? `OFFSET(${S("start")})`
          : v === "%end"
            ? `OFFSET(${S("cur")})`
            : v === "%out"
              ? lacks("bound")
                ? "(u64)(c->out - c->out_base)"
                : `(u64)${S("out")}`
              : v[0] === "%"
                ? S(v.slice(1))
                : id(v);
  const table = (bytes: number[]) => {
    const k = bytes.join();
    if (!tables.has(k)) tables.set(k, `vec${tables.size}`);
    return tables.get(k)!;
  };
  const inSet = (v: string, set: bigint) => {
    const m = members(set);
    if (range(m[0], m.at(-1)!) === set)
      return m.length === 1 ? `${v} == ${m[0]}` : `(unsigned)(${v} - ${m[0]}) <= ${m.length - 1}`;
    if (!classes.includes(set)) classes.push(set);
    const k = classes.indexOf(set);
    return `(class${k >> 3}[${v}] & ${1 << (k & 7)})`;
  };
  const stops = (set: bigint, until: boolean, w: number) => {
    const plan = scanPlan(set, until),
      T = plan.tables.map(t => `LOAD${w}(${table(t)})`),
      all = w === 16 ? "0xffffu" : "0xffffffffu";
    if (plan.kind === "sign") return `(MASK${w}(x) ^ ${all})`;
    let m =
      plan.kind === "one"
        ? `EQ${w}(SHUF${w}(${T[0]}, x), x)`
        : `EQ${w}(AND${w}(SHUF${w}(${T[0]}, x), SHUF${w}(${T[1]}, AND${w}(SHR${w}(x), ${T[2]}))), ${T[3]})`;
    if (plan.orSign) m = `OR${w}(${m}, x)`;
    return plan.invert ? `(MASK${w}(${m}) ^ ${all})` : `MASK${w}(${m})`;
  };
  // One signature for all functions, because clang only guarantees a tail call between equal ones.
  const pad = (list: string[], filler: (k: number) => string) =>
    uniform ? [0, 1, 2].map(k => list[k] ?? filler(k)) : list;
  const kernels = new Map<bigint, string>();
  const params = (f: Func) =>
    [
      ...(mode === "regcall" ? ["const u8 *cur, const u8 *start, u8 *out, u64 tok, u64 flags"] : []),
      ...(mode === "global" ? [] : [p.index ? "u64 bits_, const u8 *block" : "Ctx *c"]),
      ...pad(
        f.params.map(a => `u64 ${id(a)}`),
        k => `u64 unused${k}`,
      ),
    ].join(", ") || "void";
  const args = (list: Val[]) =>
    [
      ...(mode === "regcall" ? ["cur, start, out, tok, flags"] : []),
      ...(mode === "global" ? [] : [p.index ? "bits_, block" : "c"]),
      ...pad(list.map(V), () => "UNDEFINED"),
    ].join(", ");
  const outOfLine = /^(quoted_|line_comment|block_comment|template_text)/;
  const signature = (f: Func) =>
    `${lib ? (outOfLine.test(f.name) ? "static NOINLINE " : "static ") : f.name === "lex" ? "LEX " : "RULE "}CC Result fn_${f.name}(${params(f)})`;
  const call = (fn: string, list: Val[], d: string | null) =>
    lacks("unwind")
      ? `{ Result r = fn_${fn}(${args(list)}); if (UNLIKELY(r.error)) return r; ${d ? `${id(d)} = r.value;` : ""} }`
      : mode === "regcall"
        ? `{ Result r = fn_${fn}(${args(list)}); cur = r.cur; start = r.start; out = r.out; tok = r.tok; flags = r.flags; ${p.index ? "bits_ = r.bits_; block = r.block;" : "c = r.c;"} ${d ? `${id(d)} = r.value;` : ""} }`
        : `${d ? `${id(d)} = ` : ""}fn_${fn}(${args(list)});`;
  const give = (v: string) =>
    lacks("unwind")
      ? `return (Result){0, ${v}};`
      : mode === "regcall"
        ? v === "0u"
          ? `{ Result r; r.cur = cur; r.start = start; r.out = out; r.tok = tok; r.flags = flags; ${p.index ? "r.bits_ = bits_; r.block = block;" : "r.c = c;"} return r; }`
          : `return (Result){cur, start, out, tok, flags, ${p.index ? "bits_, block" : "c"}, ${v}};`
        : `return ${v};`;
  const fail = (msg: string) =>
    lacks("unwind") ? `return failed(c, ${failures(msg)});` : `{ SAVE(); failed(SELF, ${failures(msg)}); }`;
  const h = perfectHash(p),
    name = p.names.tok.get(p.m.wordToken)!,
    state = (n: string) => `c->state[${p.m.state.indexOf(n)}]`;
  const keyword = `u64 bits = (u64)(${S("cur")} - ${S("start")}) * 8, key; memcpy(&key, ${S("start")}, 8); key = BZHI64(key, bits); u64 slot = key * 0x${h.multiplier.toString(16)}ull >> ${64 - h.bits};`;
  const tailMatches = `!memcmp(${S("start")} + 8, "${String.fromCharCode(h.long.tail & 255, h.long.tail >> 8)}", 2)`;

  function instr(i: Instr): string {
    switch (i.op) {
      case "resync":
        return "block = (const u8 *)((u64)cur & -64); bits_ = c->index[OFFSET(cur) >> 6] >> ((u64)cur & 63) << ((u64)cur & 63);";
      case "gap":
        return `${V(i.d)} = gap((const u8 *)flags, start); if (UNLIKELY(${V(i.d)} == 2)) { SAVE(); ${V(i.d)} = foreign(foreign_gap, SELF); }`;
      case "mov":
        return i.d === "%flags" && i.a === "%cur"
          ? "flags = (u64)cur;"
          : i.d === "%out"
            ? lacks("bound")
              ? `c->out = c->out_base + ${V(i.a)};`
              : `${S("out")} = (u8 *)${V(i.a)};`
            : `${V(i.d)} = ${V(i.a)};`;
      case "add":
      case "sub":
      case "and":
      case "or":
      case "shl":
      case "shr":
      case "mul":
        return `${V(i.d)} = ${V(i.a)} ${{ add: "+", sub: "-", and: "&", or: "|", shl: "<<", shr: ">>", mul: "*" }[i.op]} ${V(i.b)};`;
      case "lds":
        return `${V(i.d)} = ${state(i.name)};`;
      case "sts":
        return `${state(i.name)} = (u64)${V(i.a)};`;
      case "adds":
        return `${state(i.name)} += ${V(i.a)};`;
      case "tbl":
        return `${V(i.d)} = table_${i.name}[${S("tok")}];`;
      case "adv":
        return `${S("cur")} += ${i.n};`;
      case "sp1":
        return `${S("cur")} += BYTE(0) == 32;`;
      case "scan": {
        if (lacks("classes") && !i.until)
          return `{ const u8 *at = c->cur, *end = c->end; while (${lacks("padding") ? "at < end && " : ""}${inSet("*at", i.set)}) at++; c->cur = at; }`;
        if (lacks("cpu") && i.until) {
          if (!kernels.has(i.set)) kernels.set(i.set, `kernel${kernels.size}`);
          return `c->cur += ${kernels.get(i.set)}(c->cur, c->end - c->cur);`;
        }
        const w = scanWidth(p, s, i);
        return `for (;;) { V${w} x = LOAD${w}(${S("cur")}); unsigned m = ${stops(i.set, i.until, w)}; if (LIKELY(m)) { ${S("cur")} += __builtin_ctz(m); break; } ${S("cur")} += ${w}; }`;
      }
      case "ws": {
        if (p.index)
          return "while (UNLIKELY(!bits_)) { block += 64; bits_ = c->index[OFFSET(block) >> 6]; } cur = block + __builtin_ctzll(bits_); bits_ &= bits_ - 1;";
        const w = s.width.blank,
          [a, b] = members(p.trivia.eol);
        return `for (;;) { V${w} x = LOAD${w}(${S("cur")}); unsigned n = __builtin_ctzll(${stops(p.trivia.all, false, w)} | 1ull << ${w}); V${w} a = EQ${w}(x, LOAD${w}(${table(Array(16).fill(a))})), b = OR${w}(a, EQ${w}(x, LOAD${w}(${table(Array(16).fill(b))})));
          ${S("cur")} += n; ${state(p.trivia.counts)} += __builtin_popcount(BZHI32(MASK${w}(a), n)); ${S("flags")} |= BZHI32(MASK${w}(b), n) != 0; if (LIKELY(n != ${w})) break; }`;
      }
      case "word":
        if (lacks("words")) return "c->tok = keyword(c->start, c->cur - c->start);";
        return `{ ${keyword} unsigned m = key == keys[slot] ? meta[slot] : ${name}; ${S("tok")} = m >> 8 == bits ? m & 255 : ${name}; if (UNLIKELY(${S("tok")} == ${h.long.tok}) && !(${tailMatches})) ${S("tok")} = ${name}; }`;
      case "emit":
        return `{ ${lacks("bound") ? "if (UNLIKELY(c->out + 12 > c->out_end)) grow(c); " : ""}u32 n[3] = {${i.kind}${i.operator === null ? "" : ` | (u32)${V(i.operator)} << 8`}, (u32)${V(i.loc)}, (u32)${V(i.arg)}}; memcpy(${S("out")}, n, 12); ${S("out")} += 12; }`;
      case "patch":
        return `*(u32 *)(${lacks("bound") ? "c->out_base + " : ""}${V(i.m)}) = ${i.kind};`;
      case "ldk":
        return `${V(i.d)} = *(u32 *)(${lacks("bound") ? "c->out_base + " : ""}${V(i.m)});`;
      case "oracle":
        return `${V(i.d)} = *c->oracle == ${V("%here")}; c->oracle += ${V(i.d)};`;
      case "number":
        return `c->number = (double)(long)${V(i.a)};`;
      case "stackcheck":
        return `if (UNLIKELY(stack_pointer < c->stack_limit)) ${fail("Too deep")}`;
      case "lex":
        return call(i.entry, [], null);
      case "call":
        return call(i.fn, i.args, i.d);
      case "foreign":
        return `SAVE(); ${i.d ? `${V(i.d)} = ` : ""}foreign(foreign_${i.name}, SELF); RESTORE();`;
      default:
        return "";
    }
  }
  function expect(b: Block, test: string, yes: Block, no: Block) {
    const y = b.edge?.get(yes) ?? 0,
      n = b.edge?.get(no) ?? 0;
    return `if (${hints && y + n > 0 ? `__builtin_expect_with_probability(!!(${test}), 1, ${(y / (y + n)).toFixed(4)})` : test}) goto L${yes.id}; goto L${no.id};`;
  }
  function term(f: Func, b: Block): string {
    const t = b.term;
    switch (t.t) {
      case "jmp":
        return `goto L${t.to.id};`;
      case "ret":
        return give(t.v === null ? "0u" : V(t.v));
      case "tail":
        return `${uniform && t.fn !== "lex" && f.name !== "lex" ? "__attribute__((musttail)) " : ""}return fn_${t.fn}(${args(t.args)});`;
      case "fail":
        return t.msg === "unreachable" ? "__builtin_unreachable();" : fail(t.msg);
      case "atend":
        return expect(b, `${S("cur")} == c->end`, t.yes, t.no);
      case "br":
        return expect(
          b,
          `${V(t.a)} ${{ eq: "==", ne: "!=", lt: "<", le: "<=", gt: ">", ge: ">=", test: "&" }[t.cc]} ${V(t.b)}`,
          t.yes,
          t.no,
        );
      case "brset":
        return expect(b, inSet(V(t.v), t.set), t.yes, t.no);
      case "wordbr":
        return `{ ${keyword} ${expect(b, "key == keys[slot]", { id: `${b.id}k` } as any, t.no).replace(/^if \((.*)\) goto L\d+k;/, (_, c) => `if (${c}) { unsigned m = meta[slot]; if (LIKELY(m >> 8 == bits) && (LIKELY(bits <= 64) || ${tailMatches})) { ${S("tok")} = m & 255; goto L${t.yes.id}; } }`)} }`;
      case "switch":
        return `switch (${V(t.v)}) { ${succs(b)
          .map(x => `${t.targets.flatMap((y, v) => (y === x ? [`case ${v}:`] : [])).join(" ")} goto L${x.id};`)
          .join(" ")} default: __builtin_unreachable(); }`;
    }
  }
  for (const f of p.fns.values()) o.push(`${signature(f)};`);
  for (const f of p.fns.values()) {
    const { hot, cold } = layout(f, s, 1),
      blocks = [...hot, ...cold];
    const vars = new Set(
      blocks.flatMap(b => b.ins.flatMap(i => usesDefs(p, i).defs)).filter(v => isVar(v) && !f.params.includes(v)),
    );
    o.push(`${signature(f)} {`, vars.size ? `  u64 ${[...vars].map(id).join(", ")};` : "");
    for (const b of blocks) o.push(`L${b.id}:;`, ...b.ins.map(i => `  ${instr(i)}`), `  ${term(f, b)}`);
    o.push("}");
  }
  const byLength = Map.groupBy(p.m.words, w => w[0].length);
  const kernelText = [...kernels].map(
    ([
      set,
      n,
    ]) => `__attribute__((target("avx2,bmi"), noinline)) static size_t ${n}_avx2(const u8 *at, size_t len) { size_t i = 0;
    for (; i + 32 <= len; i += 32) { V32 x = LOAD32(at + i); unsigned m = ${stops(set, true, 32)}; if (m) return i + __builtin_ctz(m); }
    for (; i < len; i++) if (${inSet("at[i]", set)}) break; return i; }
    size_t (*volatile ${n})(const u8 *, size_t) = ${n}_avx2;`,
  );
  const start = p.fns.get(p.start)!;
  const first = !p.index
    ? ""
    : `{ u64 *to = c->index, behind = 1, lines = 0; for (const u8 *at = cur, *end = c->end; at <= end; at += 64) { u64 a, b; V32 x = LOAD32(at); a = ${stops(p.part, false, 32)}; b = ${stops(p.trivia.all, false, 32)}; lines += __builtin_popcount(MASK32(EQ32(x, _mm256_set1_epi8(10))));
    x = LOAD32(at + 32); a |= (u64)${stops(p.part, false, 32)} << 32; b |= (u64)${stops(p.trivia.all, false, 32)} << 32; lines += __builtin_popcount(MASK32(EQ32(x, _mm256_set1_epi8(10))));
    *to++ = (a | a << 1 | behind) & b; behind = a >> 63; } ${state(p.trivia.counts)} = lines; block = cur; bits_ = c->index[0]; }`;
  return [
    `#define MODE_${mode}`,
    ...[...told].map(a => `#define TOLD_${a}`),
    p.index ? "#define INDEX" : "",
    '#include "prelude.h"',
    ...[...tables].map(([k, n]) => `static const u8 ${n}[32] __attribute__((aligned(32))) = {${k},${k}};`),
    ...Array.from(
      { length: (classes.length + 7) >> 3 },
      (_, t) =>
        `static const u8 class${t}[256] = {${Array.from({ length: 256 }, (_, c) => classes.slice(t * 8, t * 8 + 8).reduce((a, set, k) => a | (set & bit(c) ? 1 << k : 0), 0))}};`,
    ),
    ...[...p.m.tables].map(
      ([n, rows]) => `static const u8 table_${n}[] = {${p.m.tokens.map(t => rows.find(r => r[0] === t)?.[1] ?? 0)}};`,
    ),
    `static const u64 keys[] = {${h.keys.map(k => `0x${k.toString(16)}ull`)}}; static const u32 meta[] = {${h.meta}};`,
    `static inline u64 keyword(const u8 *s, size_t n) { switch (n) { ${[...byLength].map(([n, ws]) => `case ${n}: ${ws.map(([w, t]) => `if (!memcmp(s, "${w}", ${n})) return ${p.names.tok.get(t)};`).join(" ")} break;`).join("\n")} } return ${name}; }`,
    ...kernelText,
    ...o,
    `static NOINLINE CC Result whole(${params({ ...start, params: [] })}) { ${first} ${call("lex", [], null)} ${call(p.start, [], null)} SAVE(); ${give("0u")} }`,
    "RUN",
  ].join("\n");
}
