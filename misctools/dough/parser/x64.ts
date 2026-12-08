// The back end for x86-64-v3. It writes assembler text, and the assembler only encodes it.
// r15 cur, r14 start, r13 tok, rbp flags, r12 out, rbx context: for the whole parse, in every function.
import {
  type Block,
  blocksOf,
  type Func,
  type Instr,
  newBlock,
  type Program,
  succs,
  type Term,
  type Val,
} from "./lower.ts";
import { isVar, layout, liveness, type Schedule, usesDefs } from "./opt.ts";
import { ALL_BYTES, bit, members, range } from "./prove.ts";
import { CTX, failures, perfectHash, scanPlan, scanWidth } from "./shared.ts";

const PINNED: Record<string, string> = {
  "%cur": "r15",
  "%start": "r14",
  "%tok": "r13",
  "%flags": "rbp",
  "%out": "r12",
};
const ARGS = ["r8", "r9", "r10"];
const r32 = (r: string) => (/^r\d/.test(r) ? `${r}d` : `e${r.slice(1)}`);
const r8 = (r: string) =>
  /^r\d/.test(r)
    ? `${r}b`
    : ({ rax: "al", rcx: "cl", rdx: "dl", rsi: "sil", rdi: "dil", rbp: "bpl" } as Record<string, string>)[r];

export function emitX64(p: Program, s: Schedule, counting: boolean): { text: string; edges: [Block, Block][] } {
  const hot: string[] = [],
    cold: string[] = [],
    data: string[] = [],
    edges: [Block, Block][] = [];
  // With an index, rbx has the starts that are left in the block at r11, and the context is at gs.
  const POOL = ["rax", "rcx", "rdx", "rsi", "rdi", "r8", "r9", "r10", ...(p.index ? [] : ["r11"])],
    ctx = (at: number) => (p.index ? `gs:[${at}]` : `[rbx+${at}]`);
  const clobbers = new Map<string, Set<string>>(),
    state = (n: string) => ctx(CTX.state + 8 * p.m.state.indexOf(n));
  const hottest = Math.max(1, ...[...p.fns.values()].flatMap(f => blocksOf(f).map(b => b.count ?? 0)));
  let out = hot,
    labels = 0;
  const e = (line: string) => out.push(`  ${line}`),
    label = (b: Block) => `.L${b.id}`;

  // Vector constants: the ones that are used most stay in ymm6 to ymm15.
  const vectors = new Map<string, { name: string; weight: number; reg?: number }>();
  const vector = (bytes: number[], weight = 0) => {
    const k = bytes.join();
    let v = vectors.get(k);
    if (!v) vectors.set(k, (v = { name: `.Lvec${vectors.size}`, weight: 0 }));
    v.weight += weight;
    return v;
  };
  const splat = (c: number) => Array(16).fill(c);
  const needs = (i: Instr): number[][] =>
    i.op === "scan"
      ? scanPlan(i.set, i.until).tables
      : i.op === "gap"
        ? members(p.trivia.eol).map(splat)
        : i.op === "ws" && !p.index
          ? [...scanPlan(p.trivia.all, false).tables, ...members(p.trivia.eol).map(splat)]
          : [];
  for (const f of p.fns.values())
    for (const b of blocksOf(f)) for (const i of b.ins) for (const t of needs(i)) vector(t, (b.count ?? 0) + 1);
  [...vectors.values()]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 10)
    .forEach((v, i) => (v.reg = 6 + i));
  const inRegister = (bytes: number[], w: string, spare: number) => {
    const v = vector(bytes);
    if (v.reg !== undefined) return `${w}${v.reg}`;
    e(`vmovdqa ${w}${spare}, [${v.name}]`);
    return `${w}${spare}`;
  };
  const operand = (bytes: number[], w: string) => {
    const v = vector(bytes);
    return v.reg !== undefined ? `${w}${v.reg}` : `[${v.name}]`;
  };

  /** Leaves a bit in eax for every byte at which the scan stops, and the bytes in register 0. */
  function stops(set: bigint, until: boolean, width: number, from = "[r15]") {
    const plan = scanPlan(set, until),
      w = width === 16 ? "xmm" : "ymm";
    e(`vmovdqu ${w}0, ${from}`);
    if (plan.kind === "sign") {
      e(`vpmovmskb eax, ${w}0`);
      e("not eax");
      return;
    }
    e(`vpshufb ${w}1, ${inRegister(plan.tables[0], w, 3)}, ${w}0`);
    if (plan.kind === "one") e(`vpcmpeqb ${w}1, ${w}1, ${w}0`);
    else {
      e(`vpsrlw ${w}2, ${w}0, 4`);
      e(`vpand ${w}2, ${w}2, ${operand(plan.tables[2], w)}`);
      e(`vpshufb ${w}2, ${inRegister(plan.tables[1], w, 3)}, ${w}2`);
      e(`vpand ${w}1, ${w}1, ${w}2`);
      e(`vpcmpeqb ${w}1, ${w}1, ${operand(plan.tables[3], w)}`);
    }
    if (plan.orSign) e(`vpor ${w}1, ${w}1, ${w}0`);
    e(`vpmovmskb eax, ${w}1`);
    if (plan.invert) e(width === 16 ? "xor eax, 0xffff" : "not eax");
  }
  const classTables: bigint[][] = [];
  function classBit(set: bigint): [string, number] {
    for (const [i, t] of classTables.entries()) {
      const k = t.indexOf(set);
      if (k >= 0) return [`.Lclass${i}`, 1 << k];
    }
    if (!classTables.length || classTables.at(-1)!.length === 8) classTables.push([]);
    return [`.Lclass${classTables.length - 1}`, 1 << (classTables.at(-1)!.push(set) - 1)];
  }
  const scratch = (x: Instr | Term): string[] => {
    const o: any = x;
    switch (o.op ?? o.t) {
      case "scan":
        return ["rax", "rcx"];
      case "ws":
        if (p.index) return ["rax"];
      case "gap":
      case "word":
      case "wordbr":
        return ["rax", "rcx", "rdx"];
      case "sp1":
      case "resync":
      case "hist":
      case "switch":
      case "brset":
      case "oracle":
        return ["rax"];
      case "lex":
        return [...clobbers.get(o.entry)!];
      case "call":
        return p.fns.get(o.fn)!.kind === "rule" ? [] : [...clobbers.get(o.fn)!];
      default:
        return [];
    }
  };

  function spill(f: Func, v: string) {
    const slot = (f.frame = (f.frame ?? 0) + 1) - 1;
    let n = 0;
    const rename = (x: any, to: string, keys: string[]) => {
      for (const k of keys) if (x[k] === v) x[k] = to;
      if (x.args && keys.length > 1) x.args = x.args.map((a: Val) => (a === v ? to : a));
    };
    for (const b of blocksOf(f)) {
      const list: Instr[] = [];
      for (const x of [...b.ins, b.term]) {
        const { uses, defs } = usesDefs(p, x),
          copy: any = { ...x };
        if (uses.includes(v)) {
          const t = `${v}~${n++}`;
          list.push({ op: "reload", d: t, slot });
          rename(copy, t, ["a", "b", "v", "m", "loc", "arg", "operator"]);
        }
        if (x === b.term) {
          b.term = copy;
          break;
        }
        list.push(copy);
        if (defs.includes(v)) {
          const t = `${v}~${n++}`;
          rename(copy, t, ["d"]);
          list.push({ op: "spill", a: t, slot });
        }
      }
      b.ins = list;
    }
    if (!f.params.includes(v)) return;
    const entry = Object.assign(newBlock({ t: "jmp", to: f.entry }), {
      count: f.entry.count,
      edge: new Map([[f.entry, f.entry.count ?? 0]]),
    });
    entry.ins.push({ op: "spill", a: `${v}~in`, slot });
    f.params = f.params.map(a => (a === v ? `${v}~in` : a));
    f.entry = entry;
  }
  function allocate(f: Func): { reg: Map<string, string>; across: Map<Instr, string[]> } {
    const { blocks, liveIn, liveOut } = liveness(p, f);
    const conflicts = new Map<string, Set<string>>(),
      banned = new Map<string, Set<string>>(),
      weight = new Map<string, number>(),
      likes = new Map<string, string[]>();
    const across = new Map<Instr, string[]>(),
      get = <T,>(m: Map<string, T>, k: string, make: () => T) => m.get(k) ?? (m.set(k, make()), m.get(k)!);
    const touch = (v: string, n: number) => weight.set(v, (weight.get(v) ?? 0) + n),
      like = (a: string, b: string) => get(likes, a, () => []).push(b);
    const conflict = (a: string, b: string) => {
      if (a !== b) {
        get(conflicts, a, () => new Set()).add(b);
        get(conflicts, b, () => new Set()).add(a);
      }
    };
    const entryLive = [...liveIn.get(f.entry)!].filter(isVar);
    for (const a of f.params) {
      touch(a, 1);
      like(a, ARGS[f.params.indexOf(a)]);
      for (const b of entryLive) conflict(a, b);
    }
    for (const b of blocks) {
      const live = new Set([...liveOut(b)].filter(isVar));
      for (const x of [b.term, ...b.ins.toReversed()]) {
        const { uses, defs } = usesDefs(p, x),
          o: any = x,
          d = defs.find(isVar),
          used = uses.filter(isVar);
        if (d) {
          touch(d, (b.count ?? 0) + 1);
          for (const v of live) if (!(o.op === "mov" && o.a === v)) conflict(d, v);
          live.delete(d);
        }
        if (d && o.op !== "mov" && isVar(o.b)) conflict(d, o.b);
        if (d && o.op === "oracle") get(banned, d, () => new Set()).add("rax");
        if (d && isVar(o.a)) {
          like(d, o.a);
          like(o.a, d);
        }
        if (o.op === "call" || o.op === "foreign") across.set(o, [...live]);
        if (o.args) o.args.forEach((a: Val, k: number) => isVar(a) && like(a, ARGS[k]));
        for (const v of used) {
          touch(v, (b.count ?? 0) + 1);
          live.add(v);
        }
        for (const r of scratch(x)) for (const v of live) get(banned, v, () => new Set()).add(r);
      }
    }
    const reg = new Map<string, string>(),
      order = f.kind === "rule" ? POOL.toReversed() : POOL;
    for (const v of [...weight.keys()].sort(
      (a, b) => (banned.get(b)?.size ?? 0) - (banned.get(a)?.size ?? 0) || weight.get(b)! - weight.get(a)!,
    )) {
      const free = (r?: string) =>
        r && !banned.get(v)?.has(r) && ![...(conflicts.get(v) ?? [])].some(o => reg.get(o) === r);
      const r = (likes.get(v) ?? []).map(l => (POOL.includes(l) ? l : reg.get(l))).find(free) ?? order.find(free);
      if (!r) {
        spill(
          f,
          [v, ...conflicts.get(v)!].filter(it => !it.includes("~")).sort((a, b) => weight.get(a)! - weight.get(b)!)[0],
        );
        return allocate(f);
      }
      reg.set(v, r);
    }
    const mine = new Set(reg.values());
    for (const b of blocks) {
      for (const x of [...b.ins, b.term]) for (const r of scratch(x)) mine.add(r);
      if (b.term.t === "tail") for (const r of clobbers.get(b.term.fn) ?? []) mine.add(r);
      if (b.ins.some(i => i.op === "foreign")) mine.add("rax");
    }
    clobbers.set(f.name, mine);
    return { reg, across };
  }

  function emitFunction(f: Func, following?: Func) {
    const realEntry = f.entry,
      { reg, across } = allocate(f),
      order = layout(f, s, hottest);
    const R = (v: Val): string => (typeof v === "number" ? `${v}` : (PINNED[v] ?? reg.get(v)!));
    const low = (v: Val): string =>
      typeof v === "number" ? `${v}` : v === "%here" ? "r14d" : v === "%end" ? "r15d" : r32(R(v));
    const byte = (v: string) => `byte ptr [r15+${v.slice(1)}]`;
    const move = (d: string, a: Val) => {
      if (typeof a === "number") e(a === 0 ? `xor ${r32(d)}, ${r32(d)}` : `mov ${r32(d)}, ${a}`);
      else if (a[0] === "@") e(`movzx ${r32(d)}, ${byte(a)}`);
      else if (a === "%here" || a === "%end" || a === "%tok") e(`mov ${r32(d)}, ${low(a)}`);
      else if (R(a) !== d) e(`mov ${d}, ${R(a)}`);
    };
    const parallel = (moves: [string, Val][]) => {
      let regs = moves.filter(([d, a]) => isVar(a) && R(a) !== d).map(([d, a]) => [d, R(a)] as [string, string]);
      while (regs.length) {
        const k = regs.findIndex(([d]) => !regs.some(([, a]) => a === d));
        if (k >= 0) {
          e(`mov ${regs[k][0]}, ${regs[k][1]}`);
          regs.splice(k, 1);
          continue;
        }
        const [d, a] = regs.shift()!;
        e(`xchg ${d}, ${a}`);
        regs = regs.map(([x, y]) => [x, y === d ? a : y === a ? d : y] as [string, string]).filter(([x, y]) => x !== y);
      }
      for (const [d, a] of moves) if (!isVar(a)) move(d, a);
    };
    function keyword(miss: string) {
      const h = perfectHash(p);
      e("mov ecx, r15d");
      e("sub ecx, r14d");
      e("shl ecx, 3");
      e("bzhi rax, [r14], rcx");
      e("mov rdx, rax");
      e("imul rdx, [.Lmultiplier]");
      e(`shr rdx, ${64 - h.bits}`);
      e("cmp rax, [.Lkeys+rdx*8]");
      if (miss) e(`jne ${miss}`);
    }
    function instr(i: Instr) {
      switch (i.op) {
        case "mov":
          return move(R(i.d), i.a);
        case "add":
        case "sub":
        case "and":
        case "or":
        case "shl":
        case "shr":
        case "mul": {
          const d = R(i.d);
          if (
            i.op === "add" &&
            typeof i.b === "number" &&
            typeof i.a === "string" &&
            !/^%(here|end)/.test(i.a) &&
            R(i.a) !== d
          )
            return e(`lea ${d}, [${R(i.a)}+${i.b}]`);
          if (i.op === "mul") return e(`imul ${d}, ${R(i.a)}, ${i.b}`);
          move(d, i.a);
          return e(
            i.b === "%here" ? `sub ${r32(d)}, r14d` : d === "rbp" ? `${i.op} ebp, ${i.b}` : `${i.op} ${d}, ${R(i.b)}`,
          );
        }
        case "reload":
          return e(`mov ${R(i.d)}, [rsp+${8 * i.slot}]`);
        case "spill":
          return e(`mov [rsp+${8 * i.slot}], ${R(i.a)}`);
        case "lds":
          return e(`mov ${R(i.d)}, ${state(i.name)}`);
        case "sts":
          return e(`mov qword ptr ${state(i.name)}, ${R(i.a)}`);
        case "adds":
          return e(`add qword ptr ${state(i.name)}, ${R(i.a)}`);
        case "tbl":
          return e(`movzx ${low(i.d)}, byte ptr [.Ltable_${i.name}+r13]`);
        case "adv":
          return e(`add r15, ${i.n}`);
        case "sp1":
          e("xor eax, eax");
          e("cmp byte ptr [r15], 32");
          e("sete al");
          return e("add r15, rax");
        case "scan": {
          const l = `.Ls${labels++}`,
            width = scanWidth(p, s, i);
          out.push(`${l}:`);
          stops(i.set, i.until, width);
          e(width === 16 ? "tzcnt cx, ax" : "tzcnt ecx, eax");
          if (width === 16) e("movzx ecx, cx");
          e("lea r15, [r15+rcx]");
          return e(`jc ${l}`);
        }
        case "resync":
          e("mov r11, r15");
          e("mov eax, r15d");
          e("and r11, -64");
          e("shr eax, 6");
          e("shl eax, 3");
          e(`add rax, ${ctx(CTX.index)}`);
          e("mov rbx, [rax]");
          e("shrx rbx, rbx, r15");
          return e("shlx rbx, rbx, r15");
        case "gap":
          e("call dough_gap");
          return move2(R(i.d), "rax");
        case "ws": {
          if (p.index) {
            const l = `.Ls${labels++}`;
            e("tzcnt r15, rbx");
            e(`jc ${l}x`);
            out.push(`${l}:`);
            e("add r15, r11");
            e("blsr rbx, rbx");
            warm.push(
              `${l}x:`,
              "  add r11, 64",
              "  mov eax, r11d",
              "  shr eax, 3",
              `  add rax, ${ctx(CTX.index)}`,
              "  mov rbx, [rax]",
              "  tzcnt r15, rbx",
              `  jnc ${l}`,
              `  jmp ${l}x`,
            );
            return;
          }
          const l = `.Ls${labels++}`,
            width = s.width.blank,
            w = width === 16 ? "xmm" : "ymm",
            [a, b] = members(p.trivia.eol);
          out.push(`${l}:`);
          stops(p.trivia.all, false, width);
          if (width === 16) e("or eax, 0x10000");
          e("tzcnt ecx, eax");
          e(`vpcmpeqb ${w}1, ${w}0, ${operand(splat(a), w)}`);
          e(`vpcmpeqb ${w}2, ${w}0, ${operand(splat(b), w)}`);
          e(`vpor ${w}2, ${w}2, ${w}1`);
          e(`vpmovmskb eax, ${w}1`);
          e(`vpmovmskb edx, ${w}2`);
          e("add r15, rcx");
          e("bzhi eax, eax, ecx");
          e("popcnt eax, eax");
          e(`add ${state(p.trivia.counts)}, rax`);
          e("xor eax, eax");
          e("bzhi edx, edx, ecx");
          e("setnz al");
          e("or ebp, eax");
          e(`cmp ecx, ${width}`);
          return e(`je ${l}`);
        }
        case "word": {
          const l = `.Lw${labels++}`,
            name = p.names.tok.get(p.m.wordToken);
          keyword("");
          e("mov eax, [.Lmeta+rdx*4]");
          e(`mov edx, ${name}`);
          e("cmovne eax, edx");
          e("movzx r13d, al");
          e("shr eax, 8");
          e("cmp eax, ecx");
          e("cmovne r13d, edx");
          e(`cmp r13d, ${perfectHash(p).long.tok}`);
          e(`je ${l}x`);
          out.push(`${l}:`);
          cold.push(
            `${l}x:`,
            `  cmp word ptr [r14+8], ${perfectHash(p).long.tail}`,
            "  cmovne r13d, edx",
            `  jmp ${l}`,
          );
          return;
        }
        case "emit":
          e(`mov dword ptr [r12], ${i.kind | (typeof i.operator === "number" ? i.operator << 8 : 0)}`);
          if (typeof i.operator === "string") e(`mov [r12+1], ${r8(R(i.operator))}`);
          e(`mov dword ptr [r12+4], ${low(i.loc)}`);
          e(`mov dword ptr [r12+8], ${low(i.arg)}`);
          return e("add r12, 12");
        case "patch":
          return e(`mov dword ptr [${R(i.m)}], ${i.kind}`);
        case "ldk":
          return e(`mov ${low(i.d)}, [${R(i.m)}]`);
        case "oracle": {
          const d = R(i.d);
          e(`mov rax, ${ctx(CTX.oracle)}`);
          e("cmp r14d, [rax]");
          e(`sete ${r8(d)}`);
          e(`movzx ${r32(d)}, ${r8(d)}`);
          e(`lea rax, [rax+${d}*4]`);
          return e(`mov ${ctx(CTX.oracle)}, rax`);
        }
        case "number":
          e(`vcvtsi2sd xmm0, xmm0, ${R(i.a)}`);
          return e(`vmovsd ${ctx(CTX.number)}, xmm0`);
        case "stackcheck":
          e(`cmp rsp, ${ctx(CTX.stackLimit)}`);
          return e("jb dough_overflow");
        case "hist":
          e(`movzx eax, byte ptr [${i.after ? "r14" : "r15"}]`);
          return e(`inc qword ptr [dough_hist+rax*8+${(i.site * 2 + +i.after) * 2048}]`);
        case "lex":
          return e(`call fn_${i.entry}`);
        case "call": {
          if (p.fns.get(i.fn)!.kind !== "rule") {
            e(`call fn_${i.fn}`);
            if (i.d) move2(R(i.d), "rax");
            return;
          }
          const saved = across
            .get(i)!
            .map(v => reg.get(v)!)
            .sort();
          for (const r of saved) e(`push ${r}${i.args.some(isVar) ? "" : " # kept"}`);
          parallel(i.args.map((a, k) => [ARGS[k], a]));
          e(`call fn_${i.fn}`);
          if (i.d) move2(R(i.d), "rax");
          for (const r of saved.toReversed()) e(`pop ${r}`);
          return;
        }
        case "foreign":
          if (across.get(i)!.some(v => reg.get(v) === "rax")) e("push rax");
          e(`mov eax, offset foreign_${i.name}`);
          e("call dough_foreign");
          if (i.d) move2(R(i.d), "rax");
          if (across.get(i)!.some(v => reg.get(v) === "rax")) e("pop rax");
          return;
      }
    }
    const move2 = (d: string, a: string) => {
      if (d !== a) e(`mov ${d}, ${a}`);
    };
    const target = (b: Block, to: Block) => {
      if (!counting) return label(to);
      const l = `.Le${labels++}`;
      cold.push(`${l}:`, `  inc qword ptr [dough_counts+${8 * (edges.push([b, to]) - 1)}]`, `  jmp ${label(to)}`);
      return l;
    };
    const NOT: Record<string, string> = { e: "ne", ne: "e", b: "ae", ae: "b", be: "a", a: "be" };
    function term(b: Block, next?: Block) {
      const t = b.term,
        jump = (to: Block) => {
          if (counting || to !== next) e(`jmp ${target(b, to)}`);
        };
      const branch = (cc: string, yes: Block, no: Block) => {
        if (!counting && yes === next) e(`j${NOT[cc]} ${label(no)}`);
        else {
          e(`j${cc} ${target(b, yes)}`);
          jump(no);
        }
      };
      switch (t.t) {
        case "jmp":
          return jump(t.to);
        case "ret":
          if (t.v !== null) move("rax", t.v);
          if (f.frame) e(`add rsp, ${8 * f.frame}`);
          return e("ret");
        case "tail":
          parallel(t.args.map((a, k) => [ARGS[k], a]));
          if (f.frame) e(`add rsp, ${8 * f.frame}`);
          if (!(following?.name === t.fn && out === hot && !next)) e(`jmp fn_${t.fn}`);
          return;
        case "fail":
          e(`mov edi, ${failures(t.msg)}`);
          return e("jmp dough_fail");
        case "atend":
          e(`cmp r15, ${ctx(CTX.end)}`);
          return branch("e", t.yes, t.no);
        case "br": {
          const narrow = t.a === "%tok" || t.a === "%flags";
          const a = typeof t.a === "string" && t.a[0] === "@" ? byte(t.a) : narrow ? low(t.a) : R(t.a),
            c = narrow ? low(t.b) : R(t.b);
          e(
            t.cc === "test"
              ? `test ${a}, ${c}`
              : t.b === 0 && !a.startsWith("byte")
                ? `test ${a}, ${a}`
                : `cmp ${a}, ${c}`,
          );
          return branch({ eq: "e", ne: "ne", lt: "b", le: "be", gt: "a", ge: "ae", test: "ne" }[t.cc], t.yes, t.no);
        }
        case "wordbr": {
          const miss = target(b, t.no),
            l = `.Lw${labels++}`,
            { long } = perfectHash(p);
          keyword(miss);
          e("mov eax, [.Lmeta+rdx*4]");
          e("movzx r13d, al");
          e("shr eax, 8");
          e("cmp eax, ecx");
          e(`jne ${miss}`);
          e("cmp ecx, 64");
          e(`ja ${l}x`);
          out.push(`${l}:`);
          cold.push(`${l}x:`, `  cmp word ptr [r14+8], ${long.tail}`, `  jne ${miss}`, `  jmp ${l}`);
          return jump(t.yes);
        }
        case "brset": {
          const isByte = (t.v as string)[0] === "@",
            universe: bigint = (t as any).universe ?? (isByte ? ALL_BYTES : p.names.allTokens);
          for (const [set, yes, no] of [
            [t.set & universe, t.yes, t.no],
            [~t.set & universe, t.no, t.yes],
          ] as const) {
            const m = members(set),
              lo = m[0],
              hi = m.at(-1)!;
            if (range(lo, hi) & universe & ~set) continue;
            const v = isByte ? byte(t.v as string) : "r13d";
            if (lo === hi) {
              e(`cmp ${v}, ${lo}`);
              return branch("e", yes, no);
            }
            if (!(range(0, lo) & universe & ~set)) {
              e(`cmp ${v}, ${hi}`);
              return branch("be", yes, no);
            }
            if (!(range(hi, 255) & universe & ~set)) {
              e(`cmp ${v}, ${lo}`);
              return branch("ae", yes, no);
            }
            if (isByte) {
              e(`movzx eax, ${v}`);
              e(`sub eax, ${lo}`);
            } else e(`lea eax, [r13-${lo}]`);
            e(`cmp eax, ${hi - lo}`);
            return branch("be", yes, no);
          }
          const [table, mask] = classBit(t.set);
          if (isByte) e(`movzx eax, ${byte(t.v as string)}`);
          e(`test byte ptr [${table}+${isByte ? "rax" : "r13"}], ${mask}`);
          return branch("ne", t.yes, t.no);
        }
        case "switch": {
          const l = `.Lt${labels++}`,
            to = new Map(succs(b).map(x => [x, target(b, x)]));
          data.push(".p2align 3", `${l}:`, ...t.targets.map(x => `  .quad ${to.get(x)}`));
          if (t.v === "%tok") return e(`jmp [${l}+r13*8]`);
          e(`movzx eax, ${byte(t.v as string)}`);
          return e(`jmp [${l}+rax*8]`);
        }
      }
    }
    const jumpedTo = new Set(blocksOf(f).flatMap(b => (b.term.t === "switch" ? succs(b) : [])));
    const fallsIn = [...p.fns.values()].some(g => g.name === "lex") && f.name === "lex_dispatch";
    out = hot;
    if (!fallsIn) out.push(".p2align 4");
    out.push(`fn_${f.name}:`);
    if (counting) e(`inc qword ptr [dough_counts+${8 * (edges.push([newBlock(), realEntry]) - 1)}]`);
    parallel(
      f.params
        .filter(a => reg.has(a))
        .map(a => {
          reg.set(`arg${a}`, ARGS[f.params.indexOf(a)]);
          return [reg.get(a)!, `arg${a}`];
        }),
    );
    if (f.frame) e(`sub rsp, ${8 * f.frame}`);
    for (const [list, section] of [
      [order.hot, hot],
      [order.cold, cold],
    ] as const)
      list.forEach((b, k) => {
        const mine: string[] = [];
        out = mine;
        const before = list[k - 1],
          isFallenInto = before && succs(before).includes(b) && before.term.t !== "switch";
        if (s.align && section === hot && jumpedTo.has(b) && !isFallenInto && (b.count ?? 0) > hottest / 200)
          mine.push(`.p2align ${s.align}`);
        mine.push(`${label(b)}:`);
        if (!b.ins.length && b.term.t === "fail") failing.add(label(b));
        for (const i of b.ins) instr(i);
        if (section === hot) {
          hot.push(...mine);
          out = hot;
          term(b, list[k + 1]);
        } else {
          term(b, list[k + 1]);
          pendingCold.push(...mine);
        }
        if (section === cold) cold.push(...warm.splice(0));
        else if (k === list.length - 1 && f.name !== "lex") hot.push(...warm.splice(0));
      });
  }
  const pendingCold: string[] = [],
    failing = new Set<string>(),
    warm: string[] = [];

  const done = new Set<string>(),
    bottomUp: Func[] = [];
  const visit = (f: Func) => {
    if (done.has(f.name)) return;
    done.add(f.name);
    for (const b of blocksOf(f)) {
      for (const i of b.ins) if (i.op === "call") visit(p.fns.get(i.fn)!);
      if (b.term.t === "tail") visit(p.fns.get(b.term.fn)!);
    }
    bottomUp.push(f);
  };
  for (const f of p.fns.values()) if (f.kind !== "rule") visit(f);
  for (const f of bottomUp) allocate(f);
  const heat = (f: Func) => Math.max(...blocksOf(f).map(b => b.count ?? 0));
  const order = [
    p.fns.get("lex")!,
    p.fns.get("lex_dispatch")!,
    ...[...p.fns.values()].filter(f => f.kind !== "lexer").sort((a, b) => heat(b) - heat(a)),
  ];
  order.forEach((f, k) => emitFunction(f, order[k + 1]));

  const support: string[] = [],
    first: string[] = [];
  if (p.index) {
    const [lf, cr] = members(p.trivia.eol);
    out = support;
    out.push("dough_gap:");
    e("mov rax, rbp");
    out.push(".Lgap:");
    e("vmovdqu ymm0, [rax]");
    e(`vpcmpeqb ymm1, ymm0, ${operand(splat(lf), "ymm")}`);
    e(`vpcmpeqb ymm2, ymm0, ${operand(splat(cr), "ymm")}`);
    e("vpor ymm1, ymm1, ymm2");
    e("vpor ymm1, ymm1, ymm0");
    e("vpmovmskb edx, ymm1");
    e("tzcnt edx, edx");
    e("lea rax, [rax+rdx]");
    e("jc .Lgap_more");
    e("cmp rax, r14");
    e("jae .Lgap_none");
    e("cmp byte ptr [rax], 0");
    e("js .Lgap_wide");
    e("mov eax, 1");
    e("ret");
    out.push(".Lgap_more:");
    e("cmp rax, r14");
    e("jb .Lgap");
    out.push(".Lgap_none:");
    e("xor eax, eax");
    e("ret");
    out.push(".Lgap_wide:");
    e("mov eax, offset foreign_gap");
    e("jmp dough_foreign");
    out = first;
    const trivia = vector(scanPlan(p.trivia.all, false).tables[0]);
    e(`vmovdqa ymm5, [${trivia.name}]`);
    trivia.reg = 5;
    e(`mov rdi, ${ctx(CTX.index)}`);
    e("mov rsi, r15");
    e("xor r8d, r8d");
    e("xor r9d, r9d");
    out.push(".p2align 4", ".Lindex:");
    for (const [half, part, other, lines] of [
      [0, "r10", "r11", "rbx"],
      [32, "rcx", "rdx", "rax"],
    ] as const) {
      stops(p.part, false, 32, `[rsi+${half}]`);
      e(`mov ${r32(part)}, eax`);
      stops(p.trivia.all, false, 32, `[rsi+${half}]`);
      e(`mov ${r32(other)}, eax`);
      e(`vpcmpeqb ymm1, ymm0, ${operand(splat(lf), "ymm")}`);
      e(`vpmovmskb ${r32(lines)}, ymm1`);
      e(`popcnt ${r32(lines)}, ${r32(lines)}`);
      e(`add r9, ${lines}`);
    }
    // r10: not part of a name, r11: not trivia. A token can start where a byte or the one in front of it is not part of a name.
    e("shl rcx, 32");
    e("shl rdx, 32");
    e("or r10, rcx");
    e("or r11, rdx");
    e("lea rax, [r10+r10]");
    e("xor r8d, 1");
    e("or rax, r8");
    e("or rax, r10");
    e("and rax, r11");
    e("mov [rdi], rax");
    e("mov r8, r10");
    e("shr r8, 63");
    e("xor r8d, 1");
    e("add rdi, 8");
    e("add rsi, 64");
    e(`cmp rsi, ${ctx(CTX.end)}`);
    e("jbe .Lindex");
    e(`mov ${state(p.trivia.counts)}, r9`);
    e("mov r11, r15");
    e(`mov rax, ${ctx(CTX.index)}`);
    e("mov rbx, [rax]");
    trivia.reg = undefined;
  }
  const h = perfectHash(p),
    pinned = Object.entries({ r15: CTX.cur, r14: CTX.start, r12: CTX.out, r13: CTX.tok, rbp: CTX.flags });
  const store = pinned.map(([r, o]) => `  mov ${ctx(o)}, ${r}`),
    load = pinned.map(([r, o]) => `  mov ${r}, ${ctx(o)}`);
  const constants = [...vectors.values()]
    .filter(v => v.reg !== undefined)
    .map(v => `  vmovdqa ymm${v.reg}, [${v.name}]`);
  const saved = ["rbx", "rbp", "r12", "r13", "r14", "r15"],
    volatile = [...new Set([...POOL.slice(1), "r11"])];
  const text = [
    ".intel_syntax noprefix",
    ".text",
    ".globl dough_run",
    "dough_run:",
    ...saved.map(r => `  push ${r}`),
    p.index ? "  wrgsbase rdi" : "  mov rbx, rdi",
    `  mov ${ctx(CTX.savedStack)}, rsp`,
    ...load,
    ...constants,
    ...first,
    "  call fn_lex",
    `  call fn_${p.start}`,
    "  xor edi, edi",
    "dough_fail:",
    `  mov rsp, ${ctx(CTX.savedStack)}`,
    ...store,
    "  mov eax, edi",
    "  vzeroupper",
    ...saved.toReversed().map(r => `  pop ${r}`),
    "  ret",
    "dough_overflow:",
    `  mov edi, ${failures("Too deep")}`,
    "  jmp dough_fail",
    "dough_foreign:",
    ...volatile.map(r => `  push ${r}`),
    ...store,
    "  mov rbp, rsp",
    "  and rsp, -16",
    `  mov rdi, ${p.index ? ctx(CTX.self) : "rbx"}`,
    "  vzeroupper",
    "  call rax",
    "  mov rsp, rbp",
    ...load,
    ...constants,
    ...volatile.toReversed().map(r => `  pop ${r}`),
    "  ret",
    ...support,
    ".p2align 6",
    ...peephole(
      hot,
      new Set(
        [...hot, ...cold, ...pendingCold, ...data].flatMap(l => (l.endsWith(":") ? [] : (l.match(/\.L\d+/g) ?? []))),
      ),
      failing,
    ),
    '.section .text.cold,"ax"',
    ...pendingCold,
    ...cold,
    ".section .rodata",
    ...data,
    ".p2align 5",
    ...[...vectors].flatMap(([k, v]) => [`${v.name}:`, `  .byte ${k},${k}`]),
    ".Lkeys:",
    ...h.keys.map(k => `  .quad 0x${k.toString(16)}`),
    ".Lmultiplier:",
    `  .quad 0x${h.multiplier.toString(16)}`,
    ".Lmeta:",
    `  .long ${h.meta.join()}`,
    ...classTables.flatMap((t, i) => [
      `.Lclass${i}:`,
      `  .byte ${Array.from({ length: 256 }, (_, c) => t.reduce((a, set, k) => a | (set & bit(c) ? 1 << k : 0), 0)).join()}`,
    ]),
    ...[...p.m.tables].flatMap(([n, rows]) => [
      `.Ltable_${n}:`,
      `  .byte ${p.m.tokens.map(t => rows.find(r => r[0] === t)?.[1] ?? 0).join()}`,
    ]),
    '.section .note.GNU-stack,"",@progbits',
    "",
  ].join("\n");
  return { text, edges };
}

/** What is popped after one call only to be pushed for the next one stays on the stack. */
function peephole(lines: string[], jumpedTo: Set<string>, failing: Set<string>): string[] {
  const out = lines.filter(l => !/^\.L\d+:$/.test(l) || jumpedTo.has(l.slice(0, -1)));
  for (let i = 0; i < out.length; i++) {
    if (!out[i].startsWith("  pop ")) continue;
    let j = i;
    while (out[j].startsWith("  pop ")) j++;
    const regs = out.slice(i, j).map(l => l.slice(6));
    let k = j;
    while (
      /^  (call fn_lex$|mov qword ptr (gs:\[|\[rbx\+)\d+\], \d+$|cmp r13d, \d+$)/.test(out[k]) ||
      failing.has(/^  j[a-ln-z]\w* (\.L\d+)$/.exec(out[k])?.[1]!)
    )
      k++;
    if (
      regs.toReversed().every((r, n) => out[k + n] === `  push ${r} # kept`) &&
      !out[k + regs.length].startsWith("  push")
    ) {
      out.splice(k, regs.length);
      out.splice(i, regs.length);
      i--;
    } else i = j - 1;
  }
  return out;
}
