// source + schedule + profile -> object code
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type Assumption, type CMode, emitC } from "./c.ts";
import { blocksOf, lower, type Program, resetIds } from "./lower.ts";
import * as opt from "./opt.ts";
import { Names, prove } from "./prove.ts";
import { messages } from "./shared.ts";
import { type CompileError, type Module, parseModule } from "./syntax.ts";
import { emitX64 } from "./x64.ts";

export const HERE = import.meta.dir,
  CLANG = "/usr/lib/llvm-23/bin/clang",
  CORPUS = process.env.CORPUS!;
export const files = (kind: string) =>
  [...new Bun.Glob(`${kind}/*.{js,mjs}`).scanSync(CORPUS)].sort().map(f => `${CORPUS}/${f}`);
export const plain: opt.Schedule = {
  lexer: { ws: "run", space: "none" },
  inline: [],
  specialize: [],
  fuse: {},
  wordBranch: false,
  thread: false,
  peel: 2,
  chain: 3,
  coldBelow: -1,
  align: 0,
  width: { name: 32, blank: 32, text: 32 },
};
export function sh(cmd: string[], env?: Record<string, string>) {
  const r = Bun.spawnSync(cmd, { env: { ...process.env, NIX_HARDENING_ENABLE: "", ...env } });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")}\n${r.stderr}${r.stdout}`);
  return r.stdout.toString();
}
export type Row = {
  file: string;
  bytes: number;
  error: number;
  at: number;
  ns: number;
  cycles: number;
  instructions: number;
  misses: number;
  branches: number;
  nodes: number;
  tape: string;
  lines: number;
  count: number;
  hash: number;
};
export function run(exe: string, mode: string, n: number, out: string, list: string[], core = process.env.CORE): Row[] {
  const rows = sh([...(core ? ["taskset", "-c", core] : []), exe, mode, `${n}`, out, ...list])
    .trim()
    .split("\n")
    .map(l => JSON.parse(l) as Row);
  for (const r of rows)
    if (r.error)
      throw new Error(
        `${r.file}: ${messages[r.error]} at ${r.at}: ${JSON.stringify(
          readFileSync(r.file)
            .subarray(Math.max(0, r.at - 60), r.at + 40)
            .toString(),
        )}`,
      );
  return rows;
}
/** For mutate.ts. */
export const hooks: { change: (m: Module) => Module; errors?: CompileError[] } = { change: m => m };
function front(s: opt.Schedule, start: string, dump: boolean): Program {
  let tokens = readFileSync(`${HERE}/tokens.dough`, "utf8");
  if (dump) tokens = tokens.replace("token_count += 1;", "token_count += 1; foreign dump();");
  const m = hooks.change(parseModule(readFileSync(`${HERE}/js.dough`, "utf8") + tokens)),
    names = new Names(m);
  resetIds();
  opt.resetCopies();
  const p = lower(m, names, prove(m, names, hooks.errors), s.lexer, start);
  opt.inlineRules(p, s);
  return p;
}
function link(dir: string, name: string, p: Program, inputs: string[], compiler = [CLANG]) {
  writeFileSync(
    `${dir}/${name}.ids.c`,
    `const unsigned dough_name_token = ${p.names.tok.get("Name")}, dough_number_token = ${p.names.tok.get("Number")}, dough_index = ${+p.index}, dough_per_token = ${p.proof.perToken}, dough_extra = ${p.proof.extra};`,
  );
  sh([
    ...compiler,
    "-w",
    "-fno-pic",
    "-no-pie",
    `-I${HERE}`,
    ...inputs,
    `${dir}/${name}.ids.c`,
    process.env.HARNESS!,
    "-o",
    `${dir}/${name}`,
    "-lstdc++",
    ...(compiler[0] === CLANG ? ["-fuse-ld=lld"] : []),
  ]);
  return `${dir}/${name}`;
}
function assemble(dir: string, name: string, p: Program, s: opt.Schedule, counting: boolean) {
  // Spills depend on the counts, so those of the counting build are undone.
  const saved = [...p.fns.values()].map(f => ({
    f,
    was: { ...f },
    blocks: blocksOf(f).map(b => ({ b, ins: b.ins, term: b.term })),
  }));
  try {
    return assembleNow(dir, name, p, s, counting);
  } finally {
    for (const { f, was, blocks } of saved) {
      Object.assign(f, was, { frame: 0 });
      for (const it of blocks) Object.assign(it.b, { ins: it.ins, term: it.term });
    }
  }
}
function assembleNow(dir: string, name: string, p: Program, s: opt.Schedule, counting: boolean) {
  const r = emitX64(p, s, counting);
  writeFileSync(`${dir}/${name}.s`, r.text);
  return { exe: link(dir, name, p, [`${dir}/${name}.s`]), edges: r.edges };
}
const histograms = new Map<string, Map<string, { before: number[]; after: number[] }>>();
export function siteHistograms(dir: string, s: opt.Schedule, start: string) {
  const key = JSON.stringify([s.inline, s.specialize, start]);
  if (!histograms.has(key)) {
    const p = front({ ...s, lexer: plain.lexer }, start, false),
      sites = opt.addHistograms(p);
    opt.inlineScans(p);
    for (const f of p.fns.values()) {
      opt.cleanup(f);
      opt.peelSwitches(p, f, plain);
    }
    run(assemble(dir, "hist", p, plain, false).exe, "counts", 1, `${dir}/hist.bin`, files("train"));
    const n = new BigUint64Array(readFileSync(`${dir}/hist.bin`).buffer, 8 << 16),
      row = (k: number) => Array.from(n.subarray(k * 256, k * 256 + 256), Number);
    histograms.set(key, new Map(sites.map((site, k) => [site, { before: row(2 * k), after: row(2 * k + 1) }])));
  }
  return histograms.get(key)!;
}
/** The graph after all that the schedule asks for, with the counts of a run over the training files. */
export function shape(
  dir: string,
  s: opt.Schedule,
  start: string,
  { dump = false, profile = true, library = false } = {},
): Program {
  mkdirSync(dir, { recursive: true });
  const hist = Object.keys(s.fuse).length ? siteHistograms(dir, s, start) : new Map(),
    p = front(s, start, dump);
  opt.fuse(p, s, hist);
  if (!library) opt.inlineScans(p);
  for (const f of p.fns.values()) {
    opt.cleanup(f);
    if (library) continue;
    if (s.thread) {
      opt.thread(p, f);
      opt.removeDead(p, f);
    }
    if (f.kind === "rule" ? s.thread : s.wordBranch) {
      opt.splitWords(p, f);
      if (s.thread) {
        opt.thread(p, f);
        opt.removeDead(p, f);
      }
    }
    if (s.thread || f.kind !== "rule") opt.tailCalls(p, f);
    opt.cleanup(f);
  }
  opt.dropUnused(p);
  if (profile) {
    const { exe, edges } = assemble(dir, "count", p, plain, true);
    run(exe, "counts", 1, `${dir}/count.bin`, files("train"));
    const n = new BigUint64Array(readFileSync(`${dir}/count.bin`).buffer);
    for (const f of p.fns.values())
      for (const b of blocksOf(f)) {
        b.count = 0;
        b.edge = new Map();
      }
    edges.forEach(([from, to], k) => {
      from.edge?.set(to, (from.edge.get(to) ?? 0) + Number(n[k]));
      to.count! += Number(n[k]);
    });
  }
  return p;
}
export function buildAsm(dir: string, name: string, s: opt.Schedule, start = "program", options = {}) {
  const p = shape(dir, s, start, options);
  for (const f of p.fns.values()) opt.peelSwitches(p, f, s);
  return assemble(dir, name, p, s, false).exe;
}
export function buildC(
  dir: string,
  name: string,
  s: opt.Schedule,
  mode: CMode,
  flags: string[],
  { pgo = false, hints = false, peel = false, uniform = false, start = "program", told = [] as Assumption[] } = {},
) {
  const p = shape(dir, s, start, { profile: hints || peel, library: mode === "library" && !told.includes("flow") }),
    gcc = mode === "global" || flags.includes("gcc");
  if (peel) for (const f of p.fns.values()) opt.peelSwitches(p, f, s);
  writeFileSync(`${dir}/${name}.c`, emitC(p, s, mode, hints, uniform, new Set(told)));
  if (uniform) flags = [...flags, "-DMORE=,0,0,0"];
  const cc = [
      gcc ? "gcc" : CLANG,
      "-O3",
      ...(gcc
        ? [
            "-fomit-frame-pointer",
            "-fno-stack-protector",
            "-fzero-call-used-regs=skip",
            "-fno-stack-clash-protection",
            "-fcf-protection=none",
            "-U_FORTIFY_SOURCE",
          ]
        : []),
      ...flags.filter(f => f !== "gcc"),
    ],
    source = [`${dir}/${name}.c`];
  if (!pgo) return link(dir, name, p, source, cc);
  if (gcc) {
    const object = `${dir}/${name}.o`,
      compile = (more: string[]) => sh([...cc, "-w", "-fno-pic", `-I${HERE}`, ...more, "-c", source[0], "-o", object]);
    sh(["rm", "-f", `${dir}/${name}.gcda`]);
    compile(["-fprofile-generate"]);
    run(link(dir, `${name}.gen`, p, [object, "-lgcov", "--coverage"], cc), "parse", 1, "/dev/null", files("train"));
    compile(["-fprofile-use", "-fprofile-correction"]);
    return link(dir, name, p, [object], cc);
  }
  const gen = link(dir, `${name}.gen`, p, source, [...cc, "-fprofile-generate"]);
  sh([gen, "parse", "1", "/dev/null", ...files("train")], { LLVM_PROFILE_FILE: `${dir}/${name}.profraw` });
  sh(["/usr/lib/llvm-23/bin/llvm-profdata", "merge", "-o", `${dir}/${name}.profdata`, `${dir}/${name}.profraw`]);
  return link(dir, name, p, source, [...cc, `-fprofile-use=${dir}/${name}.profdata`]);
}
