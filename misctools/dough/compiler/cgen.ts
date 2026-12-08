// The same flow graph as C: to compare with what clang makes of it, and to tell a fault of our back end from a fault of the program.
import { type Block, type Data, dominates, type Func, type Place, range, unsigned, type Val } from "./ir.ts";
import { mayAlias } from "./opt.ts";
import { writeFileSync } from "node:fs";
import { branchNames, chances, type Profile } from "./emit.ts";
import type { Plan } from "./plans.ts";

const id = (s: string) => s.replace(/\W/g, "_"),
  U: Record<number, string> = { 1: "uint8_t", 2: "u16", 4: "u32", 8: "u64" };
export function toC(
  all: Func[],
  data: Map<string, Data>,
  profile: Profile,
  open: Set<string>,
  train?: string,
  told = false,
): string {
  const counters: [string, number][] = [];
  // With `told`, clang learns what has been proved, as far as it has words for it: what does not overflow, ranges, what holds where, what can be read, and which memory is apart.
  const places = new Map<string, Place>(),
    key = (p: Place) => `${p.family} ${p.lo} ${p.hi}`,
    kind = new Map<string, number>(),
    kinds = new Set<string>(),
    values = (f: Func) => f.blocks.flatMap(b => b.ins);
  for (const v of all.flatMap(values)) if (/^v?(load|store)$/.test(v.op)) places.set(key(v.aux.place), v.aux.place);
  for (const k of places.keys())
    if (!kind.has(k)) {
      const n = kind.size,
        work = [k];
      kind.set(k, n);
      for (const x of work)
        for (const [o, q] of places)
          if (!kind.has(o) && mayAlias(places.get(x)!, q)) {
            kind.set(o, n);
            work.push(o);
          }
    }
  const written = new Map<string, Set<number>>(),
    writes = (s: string): Set<number> => {
      if (!written.has(s)) {
        const f = all.find(f => f.symbol === s),
          out = new Set<number>();
        written.set(s, out);
        if (!f) kind.forEach(k => out.add(k));
        else
          for (const v of values(f))
            if (/store/.test(v.op)) out.add(kind.get(key(v.aux.place))!);
            else if (v.op === "sys" || v.op === "call") writes(v.aux.symbol ?? "?").forEach(k => out.add(k));
      }
      return written.get(s)!;
    };
  const externs = new Map<string, string>(),
    out: string[] = [];
  const sym = (name: string) => {
    if (data.has(name)) return id(name);
    externs.set(`s_${id(name)}`, `extern char s_${id(name)}[] __asm__("${name}");`);
    return `s_${id(name)}`;
  };
  const own = new Set(all.map(f => f.symbol)),
    heads: string[] = [];
  const fn = (name: string, n: number, ret = "u64") => {
    if (own.has(name) || name === "Dough_publish") return name;
    const as = /^Dough_(p_|release_)|^[^D]/.test(name) ? `f_${name}` : `f_${name}_${n}${ret}`;
    externs.set(as, `extern ${ret} ${as}(${Array(n).fill("u64").join(", ")}) __asm__("${name}");`);
    return as;
  };
  for (const f of all) {
    const n = (v: Val) => (v.isConst ? `0x${unsigned(v.imm).toString(16)}ull` : `v${v.id}`),
      s = (v: Val) => `(int64_t)${n(v)}`,
      V = (w: number) => (w === 16 ? ["_mm", "si128", "__m128i"] : ["_mm256", "si256", "__m256i"]);
    const plan = (p: Plan, v: Val) => {
      const [m, si, t] = V(v.aux.w),
        get = (x: string) => (x === "x" ? n(v.args[0]) : x[0] === "t" ? n(v.args[+x.slice(1) + 1]) : x);
      const steps = p.steps.map((st, k) => {
        const a = get(st.a),
          b = get(st.b);
        return `${t} r${k} = ${st.op === "hi" ? `${m}_and_${si}(${m}_srli_epi16(${a}, 4), ${b})` : `${m}_${{ shuf: "shuffle_epi8", and: `and_${si}`, or: `or_${si}`, eq: "cmpeq_epi8", minu: "min_epu8", maxu: "max_epu8", add: "add_epi8", gt: "cmpgt_epi8", subus: "subs_epu8", addus: "adds_epu8" }[st.op]}(${a}, ${b})`};`;
      });
      return `({ ${steps.join(" ")} (${v.aux.w === 16 ? "uint16_t" : "uint32_t"})${p.invert ? "~" : ""}${m}_movemask_epi8(${p.steps.length ? `r${p.steps.length - 1}` : get("x")}); })`;
    };
    const value = (v: Val): string => {
      const [a, b, c] = v.args,
        at = () => `(${n(a)} + ${v.imm}ll)`;
      if (told && /^(add|sub|mul)$/.test(v.op) && v.ty === "int")
        return `(u64)(${s(a)} ${{ add: "+", sub: "-", mul: "*" }[v.op]} ${s(b)})`;
      if (told && /^v?(load|store)$/.test(v.op)) {
        const k = kind.get(key(v.aux.place))!,
          name = `K${k}_${v.aux.w}${v.aux.signed ? "s" : "u"}${/load/.test(v.op) && v.aux.fixed && !v.aux.fleeting && !writes(f.symbol).has(k) ? "c" : "v"}`,
          it = `((struct ${name}*)((char*)${n(a)} + ${v.imm}ll))->x`;
        kinds.add(name);
        return v.op === "vload"
          ? `__builtin_bit_cast(__m${v.aux.w * 8}i, ${it})`
          : v.op === "vstore"
            ? `${it} = __builtin_bit_cast(unsigned _BitInt(${v.aux.w * 8}), ${n(b)})`
            : v.op === "load"
              ? v.aux.signed
                ? `(int64_t)${it}`
                : it
              : `${it} = ${n(b)}`;
      }
      switch (v.op) {
        case "keep":
          return `({ __asm__ volatile("" : : "g"(${n(a)})); })`;
        case "param":
          return `p${v.imm}`;
        case "sym":
          return `(u64)${sym(v.aux)}`;
        case "frame":
          return `(u64)o${f.frames.indexOf(v.aux)} + ${v.imm}`;
        case "reserve":
          return `(u64)spare + ${f.reserve}`;
        case "sp":
          return "(u64)__builtin_frame_address(0) - 1024";
        case "add":
        case "addw":
          return `${n(a)} + ${n(b)}`;
        case "sub":
        case "subw":
          return `${n(a)} - ${n(b)}`;
        case "mul":
        case "mulw":
          return `${n(a)} * ${n(b)}`;
        case "div":
          return `(uint32_t)${n(a)} / ${b.imm}u`;
        case "and":
          return `${n(a)} & ${n(b)}`;
        case "or":
          return `${n(a)} | ${n(b)}`;
        case "xor":
          return `${n(a)} ^ ${n(b)}`;
        case "shl":
          return `${n(a)} << ${n(b)}`;
        case "shr":
          return `${n(a)} >> ${n(b)}`;
        case "eq":
          return `${n(a)} == ${n(b)}`;
        case "ne":
          return `${n(a)} != ${n(b)}`;
        case "lt":
          return `${s(a)} < ${s(b)}`;
        case "le":
          return `${s(a)} <= ${s(b)}`;
        case "ltu":
          return `${n(a)} < ${n(b)}`;
        case "leu":
          return `${n(a)} <= ${n(b)}`;
        case "select":
          return `${n(a)} ? ${n(b)} : ${n(c)}`;
        case "sext32":
          return `(int64_t)(int32_t)${n(a)}`;
        case "ctz":
          return `_tzcnt_u64(${n(a)})`;
        case "clz":
          return `_lzcnt_u64(${n(a)})`;
        case "popcnt":
          return `_mm_popcnt_u64(${n(a)})`;
        case "ctzw":
          return v.aux.w === 32 ? `_tzcnt_u32(${n(a)})` : `_tzcnt_u32(${n(a)} | 0x10000)`;
        case "bswap":
          return `__builtin_bswap64(${n(a)})`;
        case "bzhi":
          return `_bzhi_u64(${n(a)}, ${n(b)})`;
        case "crc":
          return `_mm_crc32_u64(${n(a)}, ${n(b)})`;
        case "within":
          return `${n(a)} - ${unsigned(v.aux.lo)}ull <= ${v.aux.hi - v.aux.lo}ull`;
        case "bit":
          return `((uint32_t)${n(a)} >> (${n(b)} & 31)) & 1`;
        case "inset":
          return `${sym(v.aux.table)}[${n(a)}]`;
        case "load":
          return v.aux.signed ? `(int64_t)*(i32*)${at()}` : `*(${U[v.aux.w]}*)${at()}`;
        case "vload": {
          const [m, si, t] = V(v.aux.w);
          return `${m}_loadu_${si}((${t}*)${at()})`;
        }
        case "vconst": {
          const [m, si, t] = V(v.aux.bytes.length);
          return `${m}_load_${si}((${t}*)${sym(v.aux.name)})`;
        }
        case "vzero": {
          const [m, si] = V(v.ty === "v16" ? 16 : 32);
          return `${m}_setzero_${si}()`;
        }
        case "vor": {
          const [m, si] = V(v.ty === "v16" ? 16 : 32);
          return `${m}_or_${si}(${n(a)}, ${n(b)})`;
        }
        case "vop": {
          const [m, si] = V(v.ty === "v16" ? 16 : 32);
          return `${m}_${{ vpand: `and_${si}`, vpxor: `xor_${si}`, vpshufb: "shuffle_epi8", vpcmpeqq: "cmpeq_epi64", vpcmpeqb: "cmpeq_epi8", vpminub: "min_epu8", vpminuw: "min_epu16", vpackuswb: "packus_epi16", vpaddq: "add_epi64" }[v.aux.name as string]}(${n(a)}, ${n(b)})`;
        }
        case "vquad":
          return `${V(v.ty === "v16" ? 16 : 32)[0]}_set1_epi64x(${n(a)})`;
        case "vturn":
          return `_mm_shuffle_epi32(${n(a)}, ${v.imm})`;
        case "vcross":
          return `_mm_mul_epu32(${n(a)}, _mm_shuffle_epi32(${n(a)}, 0xb1))`;
        case "vfirst":
          return v.args[0].ty === "v16"
            ? `_mm_cvtsi128_si64(${n(a)})`
            : `_mm_cvtsi128_si64(_mm256_castsi256_si128(${n(a)}))`;
        case "vsame": {
          const [m] = V(v.aux.w);
          return `(uint32_t)${m}_movemask_epi8(${m}_cmpeq_epi8(${n(a)}, ${n(b)}))`;
        }
        case "vshift":
          return `${V(v.ty === "v16" ? 16 : 32)[0]}_srli_epi16(${n(a)}, ${v.imm})`;
        case "vswap":
          return `_mm256_permute4x64_epi64(${n(a)}, ${v.imm})`;
        case "vtwice":
          return `_mm256_broadcastsi128_si256(${n(a)})`;
        case "vsplat":
          return `${V(v.ty === "v16" ? 16 : 32)[0]}_set1_epi8(${n(a)})`;
        case "vmask":
          return `(uint32_t)${V(v.aux.w)[0]}_movemask_epi8(${n(a)})`;
        case "vdiffer": {
          const [m] = V(v.aux.w);
          return `(${v.aux.w === 16 ? "uint16_t" : "uint32_t"})~${m}_movemask_epi8(${m}_cmpeq_epi8(${n(a)}, ${n(b)}))`;
        }
        case "stopmask":
          return plan(v.aux.plan, v);
        case "store":
          return `*(${U[v.aux.w]}*)${at()} = ${n(b)}`;
        case "vstore": {
          const [m, si, t] = V(v.aux.w);
          return `${m}_storeu_${si}((${t}*)${at()}, ${n(b)})`;
        }
        case "call":
          return `${fn(v.aux.symbol, v.args.length, v.ty === "none" ? "void" : v.ty === "bool" ? "_Bool" : "u64")}(${v.args.map(n)})`;
        case "sys":
          return `sys(${[...v.args.map(n), "0"].slice(0, 7)}${v.args.length < 6 ? ",0".repeat(6 - v.args.length) : ""})`;
        case "jsenter":
          return `${fn(`vmEntryToJavaScriptWith${v.args.length - 5}Arguments`, v.args.length + 1)}(${[...v.args.slice(0, 5).map(n), "0", ...v.args.slice(5).map(n)]})`;
      }
      throw new Error(`no C for ${v.op}`);
    };
    const type = (v: Val) => (v.ty === "v16" ? "__m128i" : v.ty === "v32" ? "__m256i" : "u64");
    const names = branchNames(f),
      { chance } = chances(f, profile),
      has = new Set(f.blocks.flatMap(b => [...b.phis, ...b.ins]));
    const go = (from: Block, to: Block) => {
      const i = to.preds.indexOf(from);
      return `{ ${train && names.has(from) ? `counters[${counters.push([names.get(from)!, from.succs.indexOf(to)]) - 1}]++; ` : ""}${to.phis.map(p => `${type(p)} t${p.id} = ${n(p.args[i])}; `).join("")}${to.phis.map(p => `${n(p)} = t${p.id}; `).join("")}goto b${to.id}; }`;
    };
    const two = f.blocks.some(b => b.term.t === "ret" && b.term.more);
    const head = `${open.has(f.symbol) ? "" : "static "}${two ? "unsigned __int128" : "u64"} ${f.symbol}(${f.params.map((_, i) => `u64 p${i}`).join(", ")})`;
    heads.push(`${head};`);
    out.push(`${head} {`);
    if (f.reserve)
      out.push(
        `  volatile u64 spare_size = ${f.reserve + 80}; char *spare = __builtin_alloca(spare_size); *(u64 *) (spare + ${f.reserve}) = 0;`,
      );
    f.frames.forEach((o, i) => out.push(`  _Alignas(16) char o${i}[${o.size}];`));
    for (const b of f.blocks)
      for (const v of [...b.phis, ...b.ins]) if (v.ty !== "none") out.push(`  ${type(v)} ${n(v)};`);
    for (const b of f.blocks) {
      out.push(`b${b.id}:;`);
      const there = (v: Val, end: boolean) =>
          v.isConst ||
          (v.ty[0] !== "v" && has.has(v) && (b.phis.includes(v) || (v.block === b ? end : dominates(v.block, b)))),
        tell = (end: boolean) => {
          const news = told ? f.told.get(b.id)?.[end ? "end" : "start"] : undefined;
          for (const l of news?.facts ?? []) {
            const t = [...l.t],
              side = (sign: bigint) =>
                t.filter(x => x[1] * sign > 0n).map(([v, k]) => (k * sign === 1n ? s(v) : `${s(v)} * ${k * sign}`));
            if (
              t.length &&
              t.length < 4 &&
              t.every(([v, k]) => there(v, end) && v.ty === "int" && k * k < 65n) &&
              l.c * l.c < 1n << 80n
            )
              out.push(
                `  __builtin_assume(${[...side(-1n), `${l.c < 0n ? -l.c : 0}ll`].join(" + ")} <= ${[...side(1n), `${l.c > 0n ? l.c : 0}ll`].join(" + ")});`,
              );
          }
          for (const [c, yes] of news?.conds ?? [])
            if (there(c, end) && !c.isConst) out.push(`  __builtin_assume(${yes ? "" : "!"}${n(c)});`);
        },
        bounds = (v: Val) => {
          if (
            !told ||
            !v.aux?.range ||
            !/^(int|bool|word)$/.test(v.ty) ||
            !/^(phi|param|load|call)$/.test(v.op) ||
            (v.op === "call" && v.aux.bool)
          )
            return;
          const [lo, hi] = range(v);
          if (hi < 1n << 62n && lo > -(1n << 62n))
            out.push(`  __builtin_assume(${s(v)} >= ${lo}ll); __builtin_assume(${s(v)} <= ${hi}ll);`);
        };
      b.phis.forEach(bounds);
      tell(false);
      for (const v of b.ins) {
        out.push(`  ${v.ty === "none" ? "" : `${n(v)} = `}${value(v)};`);
        bounds(v);
      }
      tell(true);
      if (told)
        for (const r of (f as any).rooms(b))
          if (r.home === b && r.start.op !== "frame" && there(r.start, true) && (!r.size || there(r.size, true)))
            out.push(
              `  __builtin_assume_dereferenceable((char*)${n(r.start)} + ${r.lo}ll, ${r.size ? n(r.size) : 0} + ${r.hi - r.lo}ull);`,
            );
      const t = b.term;
      if (t.t === "jmp") out.push(`  ${go(b, t.to)}`);
      else if (t.t === "br")
        out.push(
          `  if (__builtin_expect_with_probability(${n(t.c)}, 1, ${chance(b, t.a).toFixed(5)})) ${go(b, t.a)} else ${go(b, t.b)}`,
        );
      else if (t.t === "switch")
        out.push(
          `  switch (${n(t.v)}) { ${t.cases.map(c => `case ${c[0]}: ${go(b, c[1])}`).join(" ")} default: ${go(b, t.def)} }`,
        );
      else if (t.t === "trap") out.push("  __builtin_trap();");
      else if (t.t === "ret")
        out.push(`  return ${t.v ? n(t.v) : 0}${t.more ? ` | (unsigned __int128)${n(t.more)} << 64` : ""};`);
      else if (t.t === "tail")
        out.push(
          `  ${own.has(t.symbol) ? "" : "__attribute__((musttail)) "}return ${fn(t.symbol, t.args.length)}(${t.args.map(n)});`,
        );
    }
    out.push("}");
  }
  if (train) writeFileSync(train, JSON.stringify(counters));
  return `#include <immintrin.h>
${
  train
    ? `#include <fcntl.h>
#include <stdlib.h>
#include <sys/mman.h>
static _Alignas(4096) volatile unsigned long counters[8192];
__attribute__((constructor)) static void share(void) { const char *path = getenv("BUN_DOUGH_PROFILE"); if (path) mmap((void *) counters, sizeof counters, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_FIXED, open(path, O_RDWR), 0); }`
    : ""
}
#include <stdint.h>
typedef uint16_t __attribute__((may_alias, aligned(1))) u16; typedef uint32_t __attribute__((may_alias, aligned(1))) u32; typedef int32_t __attribute__((may_alias, aligned(1))) i32; typedef uint64_t __attribute__((may_alias, aligned(1))) u64;
__asm__(".text\\n.globl Dough_swap, Dough_begin, Dough_trap\\nDough_swap: pop %rax; mov %rsp,(%rdi); mov %rax,8(%rdi); mov %rbx,16(%rdi); mov %rbp,24(%rdi); mov %r12,32(%rdi); mov %r13,40(%rdi); mov %r14,48(%rdi); mov %r15,56(%rdi); mov %rdx,%rax\\n"
  "1: mov (%rsi),%rsp; mov 16(%rsi),%rbx; mov 24(%rsi),%rbp; mov 32(%rsi),%r12; mov 40(%rsi),%r13; mov 48(%rsi),%r14; mov 56(%rsi),%r15; jmp *8(%rsi)\\nDough_begin: mov %rbx,%rdi; mov %r12,%rsi; call *%r13; mov %r14,%rsi; jmp 1b\\nDough_trap: ud2\\n");
static inline u64 sys(u64 n, u64 a, u64 b, u64 c, u64 d, u64 e, u64 f) {
  register u64 r10 __asm__("r10") = d, r8 __asm__("r8") = e, r9 __asm__("r9") = f;
  __asm__ volatile("syscall" : "+a"(n) : "D"(a), "S"(b), "d"(c), "r"(r10), "r"(r8), "r"(r9) : "rcx", "r11", "memory");
  return n;
}
${[...data.values()].map(d => `static const _Alignas(${d.align}) uint8_t ${id(d.name)}[] = { ${[...d.bytes]} };`).join("\n")}
static inline u64 Dough_publish(u64 at, u64 it) { return __sync_val_compare_and_swap((u64 *) at, 0, it); }
${[...kinds]
  .map(k => {
    const [, w, sign] = /_(\d+)(.)/.exec(k)!;
    return `struct __attribute__((packed)) ${k} { ${sign === "s" ? "" : "unsigned "}_BitInt(${+w * 8}) x; };`;
  })
  .join("\n")}
${[...externs.values(), ...heads].join("\n")}
${out.join("\n")}
`;
}
