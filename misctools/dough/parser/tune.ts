// Searches for a schedule by measuring. Nothing here has to be right: every result is checked against the tape of the plain build.
//   bun tune.ts <asm|clang|gcc> <program|tokens> <out.json>
import { writeFileSync } from "node:fs";
import { buildAsm, buildC, files, plain, run, shape } from "./doughc.ts";
import { blocksOf } from "./lower.ts";
import type { Schedule } from "./opt.ts";

export const V3 = ["-march=x86-64-v3", "-mfsgsbase", "-mno-vzeroupper"];
export const build = (backend: string, dir: string, name: string, s: Schedule, start: string) =>
  backend === "asm"
    ? buildAsm(dir, name, s, start)
    : backend === "clang"
      ? buildC(dir, name, s, "regcall", [...V3, "-DRULE="], { pgo: true, uniform: true, start })
      : buildC(dir, name, s, "global", V3, { pgo: true, start });
type Result = { cycles: number; check: string };

if (process.argv[2] === "eval") {
  const [backend, start, dir, json] = process.argv.slice(3),
    rows = run(build(backend, dir, "x", JSON.parse(json), start), "parse", 12, "/dev/null", files("train"));
  console.log(
    JSON.stringify({
      cycles: rows.reduce((a, r) => a + r.cycles, 0),
      check: rows.map(r => r.tape + r.hash + r.lines).join(),
    }),
  );
} else if (import.meta.main) {
  const [backend, start, out] = process.argv.slice(2),
    cores = (process.env.CORES ?? "2,4,6,8,10,12,14,16,18,20,22,24,26,28,30").split(","),
    free = cores.slice(),
    waiting: (() => void)[] = [];
  let evaluations = 0,
    expected = "";
  async function measure(s: Schedule): Promise<number> {
    while (!free.length) await new Promise<void>(r => waiting.push(r));
    const core = free.pop()!;
    try {
      const p = Bun.spawn(
        [
          "taskset",
          "-c",
          core,
          process.execPath,
          import.meta.path,
          "eval",
          backend,
          start,
          `/dev/shm/tune/${backend}-${start}-${core}`,
          JSON.stringify(s),
        ],
        { stderr: "pipe" },
      );
      const text = await p.stdout.text();
      evaluations++;
      if (await p.exited) {
        const why = await p.stderr.text();
        if (!why.includes("out of registers")) console.log("rejected:", why.slice(-300));
        return Infinity;
      }
      const r: Result = JSON.parse(text);
      if ((expected ||= r.check) !== r.check) {
        console.log("rejected: wrong output", JSON.stringify(s));
        return Infinity;
      }
      return r.cycles;
    } finally {
      free.push(core);
      waiting.shift()?.();
    }
  }
  let best: Schedule = { ...plain, thread: true, peel: 0.6, coldBelow: 0.00005 },
    cost = await measure(best);
  console.log("start", cost);
  type Change = [string, (s: Schedule) => Schedule];
  // Tries all changes alone, then keeps those that still pay after the better ones.
  async function attempt(changes: Change[]) {
    const alone = await Promise.all(changes.map(async c => ({ c, cycles: await measure(c[1](best)) })));
    const seen = new Set<string>();
    let improved = false;
    for (const { c, cycles } of alone.filter(it => it.cycles < cost * 0.998).sort((a, b) => a.cycles - b.cycles)) {
      const knob = c[0].split("=")[0];
      if (seen.has(knob)) continue;
      const next = c[1](best),
        [x, y] = await Promise.all([
          Promise.all([measure(next), measure(next), measure(next)]),
          Promise.all([measure(best), measure(best), measure(best)]),
        ]);
      if (Math.min(...x) < Math.min(...y) * 0.9985) {
        seen.add(knob);
        best = next;
        cost = Math.min(...x);
        improved = true;
        console.log(`${c[0]}: ${(cost / 1e6).toFixed(2)} (alone ${(cycles / 1e6).toFixed(2)})`);
        writeFileSync(out, JSON.stringify(best, null, 1));
      }
    }
    return improved;
  }
  const globals = (): Change[] => [
    ...(["byte", "run", "simd", "index"] as const).flatMap(ws =>
      (["none", "branch", "branchless"] as const)
        .filter(sp => ws === "byte" || ws === "run" || sp === "none")
        .map((space): Change => [`lexer=${ws},${space}`, s => ({ ...s, lexer: { ws, space } })]),
    ),
    ...[true, false].map((v): Change => [`wordBranch=${v}`, s => ({ ...s, wordBranch: v })]),
    ...(["name", "blank", "text"] as const).flatMap(k =>
      [16, 32].map((v): Change => [`width.${k}=${v}`, s => ({ ...s, width: { ...s.width, [k]: v } })]),
    ),
    ...(backend !== "asm"
      ? []
      : [
          ...[0.25, 0.35, 0.45, 0.6, 0.8, 2].map((v): Change => [`peel=${v}`, s => ({ ...s, peel: v })]),
          ...[2, 3, 4, 6].map((v): Change => [`chain=${v}`, s => ({ ...s, chain: v })]),
          ...[0, 3, 4, 5].map((v): Change => [`align=${v}`, s => ({ ...s, align: v })]),
          ...[0.00001, 0.0001, 0.001].map((v): Change => [`cold=${v}`, s => ({ ...s, coldBelow: v })]),
        ]),
  ];
  function sites() {
    const p = shape(`/dev/shm/tune/${backend}-${start}-sites`, { ...best, fuse: {}, thread: false }, start),
      lex = new Map<string, number>(),
      calls = new Map<string, number>(),
      constant = new Map<string, number>();
    for (const f of p.fns.values())
      if (f.kind === "rule")
        for (const b of blocksOf(f))
          for (const i of b.ins) {
            if (i.op === "lex" && i.entry === "lex") lex.set(i.site, b.count!);
            if (i.op === "call") {
              calls.set(i.site, b.count!);
              if (i.args.some(a => typeof a === "number")) {
                const k = `${i.fn}(${i.args.map(a => (typeof a === "number" ? a : "_"))})`;
                constant.set(k, (constant.get(k) ?? 0) + b.count!);
              }
            }
          }
    const top = (m: Map<string, number>, n: number) =>
      [...m]
        .sort((a, b) => b[1] - a[1])
        .slice(0, n)
        .map(it => it[0]);
    return { lex: top(lex, 22), calls: top(calls, 26), constant: top(constant, 6) };
  }
  for (let round = 0; round < 4; round++) {
    let improved = await attempt(globals());
    if (round < 2)
      for (let k = 0; k < 2; k++) {
        const { calls, constant } = sites();
        improved =
          (await attempt([
            ...calls.map((c): Change => [`inline ${c}`, s => ({ ...s, inline: [...s.inline, c] })]),
            ...constant.map((c): Change => [`specialize ${c}`, s => ({ ...s, specialize: [...s.specialize, c] })]),
          ])) || improved;
      }
    improved =
      (await attempt(
        sites().lex.flatMap(site =>
          [0, 1, 2, 4, 8, 16].flatMap(groups =>
            (groups
              ? best.lexer.ws === "index"
                ? [best.lexer]
                : ([
                    { ws: "run", space: "none" },
                    { ws: "run", space: "branch" },
                    { ws: "run", space: "branchless" },
                    { ws: "simd", space: "none" },
                  ] as const)
              : [null]
            ).map((style): Change => [
              `fuse ${site}=${groups},${style?.ws},${style?.space}`,
              s => {
                const fuse = { ...s.fuse };
                if (style) fuse[site] = { groups, ...style };
                else delete fuse[site];
                return { ...s, fuse };
              },
            ]),
          ),
        ),
      )) || improved;
    console.log(`round ${round}: ${(cost / 1e6).toFixed(2)} after ${evaluations} evaluations`);
    if (!improved) break;
  }
  writeFileSync(out, JSON.stringify(best, null, 1));
}
