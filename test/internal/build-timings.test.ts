/**
 * `bun scripts/build.ts --timings` (scripts/build/timings.ts) reads the graph and the build directory's log.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { tempDir } from "harness";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BuildLog } from "../../scripts/build/build-log.ts";
import { Graph } from "../../scripts/build/graph.ts";
import { rustcPhasesPath } from "../../scripts/build/rust/units.ts";
import {
  type Build,
  chartData,
  chartHtml,
  criticalPath,
  formatReport,
  loadBuild,
  lowParallelismWindows,
  queueTimes,
  totalsByRule,
  waits,
} from "../../scripts/build/timings.ts";

const T0 = Date.UTC(2026, 0, 2, 3, 4, 5);
const T1 = T0 + 3_600_000;

const root = tempDir("build-timings", {});
afterAll(() => root[Symbol.dispose]());
const buildDir = join(String(root), "build");
const out = (name: string) => join(buildDir, name);
const ref = join(String(root), "vendor", "dep", ".ref");
const n = new Graph({ buildDir });
let build: Build;

/** Logs that the build that began at `build` ran what writes `output`, and released `early` on the way. */
function logged(n: Graph, build: number, output: string, start: number, end: number, early?: [string, number]): void {
  const log = new BuildLog(n.buildDir, "write");
  log.finished({
    outputs: (n.producer(output)?.outputs ?? [n.abs(output)]).map(path => log.id(path)),
    command: "f00d",
    inputs: "f00d",
    discovered: [],
    build,
    start,
    end,
    released: early === undefined ? [] : [[log.id(n.abs(early[0])), early[1]]],
  });
}

beforeAll(() => {
  mkdirSync(buildDir, { recursive: true });
  n.pool("dep", 4);
  n.pool("compile", 2);
  n.rule("dep_fetch", {
    command: "fetch $name $repo $commit $sha256 $dest $cache $patches",
    description: "fetch $name",
    pool: "dep",
  });
  n.rule("rust_rustc", { command: "rustc $manifest", description: "rustc $crate $what" });
  n.rule("cxx", { command: "c++ $cxxflags -c $in -o $out", description: "cxx $out" });
  n.rule("link", { command: "ld $ldflags $in $lazy -o $out", description: "link $out" });

  n.build({
    outputs: [ref],
    rule: "dep_fetch",
    inputs: [],
    vars: { name: "dep", repo: "o/dep", commit: "abc", sha256: "def", dest: "vendor/dep", cache: "cache", patches: "" },
  });
  const crate = (name: string, implicitInputs: string[], what = "") =>
    n.build({
      outputs: what === "" ? [out(`lib${name}.rlib`), out(`lib${name}.rmeta`)] : [out(`lib${name}.a`)],
      rule: "rust_rustc",
      inputs: [],
      implicitInputs,
      orderOnlyInputs: [ref],
      vars: { manifest: `${name}.json`, crate: name, what },
      ...(what === "" ? { earlyOutputs: [out(`lib${name}.rmeta`)] } : {}),
    });
  crate("a", []);
  // A library reads only the metadata of the library it depends on; the root links, so it reads the code too.
  crate("b", [out("liba.rmeta")]);
  crate("root", [out("liba.rlib"), out("liba.rmeta"), out("libb.rlib"), out("libb.rmeta")], "→ libroot.a");
  n.build({
    outputs: [out("x.o")],
    rule: "cxx",
    inputs: [join(String(root), "x.cpp")],
    pool: "compile",
    vars: { cxxflags: "-O2" },
  });
  n.build({
    outputs: [out("exe")],
    rule: "link",
    inputs: [out("x.o"), out("libroot.a")],
    vars: { ldflags: "", lazy: "" },
  });
  n.phony("all", [out("exe")]);

  // The first build built everything.
  logged(n, T0, ref, 5, 105);
  logged(n, T0, "x.o", 110, 160);
  logged(n, T0, "liba.rlib", 110, 1110, ["liba.rmeta", 410]);
  logged(n, T0, "libb.rlib", 412, 2412, ["libb.rmeta", 612]);
  logged(n, T0, "libroot.a", 2415, 3415);
  logged(n, T0, "exe", 3420, 3900);
  // An output of a graph that is gone.
  logged(n, T0, "removed.o", 0, 9000);
  // The second, an hour later: x.cpp was edited. x.o waited two seconds for something outside the graph.
  logged(n, T1, "x.o", 2000, 2050);
  logged(n, T1, "exe", 2100, 3400);

  // --time-trace=on: clang's trace beside the object, rustc's passes beside the crate.
  writeFileSync(
    out("x.json"),
    JSON.stringify({
      beginningOfTime: (T1 + 2001) * 1000,
      traceEvents: [
        { ph: "X", name: "ExecuteCompiler", ts: 0, dur: 48_000 },
        { ph: "X", name: "Frontend", ts: 1000, dur: 30_000 },
        { ph: "X", name: "Source", ts: 2000, dur: 20_000, args: { detail: "x.h" } },
        { ph: "X", name: "Backend", ts: 31_000, dur: 15_000 },
        { ph: "X", name: "Total Frontend", ts: 0, dur: 30_000 },
        { ph: "M", name: "process_name", ts: 0 },
      ],
    }),
  );
  const passes = (at: number) => [
    { name: "type_check_crate", startMs: at + 430, endMs: at + 600 },
    // The pass type_check_crate is part of. rustc prints a pass as it ends, with its duration and no clock time, so
    // run.ts dates it by when the line arrived: this one's line was read 2 ms late, and it seems to start after the
    // pass inside it.
    { name: "analysis", startMs: at + 432, endMs: at + 650 },
    { name: "a sliver", startMs: at + 700, endMs: at + 703 },
    { name: "LLVM_passes", startMs: at + 700, endMs: at + 2300 },
    { name: "total", startMs: at + 420, endMs: at + 2400 },
  ];
  writeFileSync(rustcPhasesPath(out("libb.rlib")), JSON.stringify(passes(T0)));
  // A build interrupted while the file was being written leaves part of one.
  writeFileSync(rustcPhasesPath(out("libroot.a")), `[{"name":"total","sta`);
  // Left by a build of `a` that was interrupted the day before: not the execution in the log.
  writeFileSync(rustcPhasesPath(out("liba.rlib")), JSON.stringify(passes(T0 - 86_400_000)));

  build = loadBuild(n, String(root));
});

const labels = (xs: { label: string }[]) => xs.map(x => x.label);

describe("loadBuild", () => {
  test("splits the log into the builds that wrote it", () => {
    expect(build.runs.map(r => [r.epochMs, labels(r.executions)])).toEqual([
      [T0, ["fetch dep", "cxx x.o", "rustc a", "rustc b", "rustc root → libroot.a", "link exe"]],
      [T1, ["cxx x.o", "link exe"]],
    ]);
  });

  test("keeps each edge's last execution", () => {
    const last = [...build.last.values()].map(x => [
      x.label,
      build.runs[1]!.executions.includes(x) ? "second" : "first",
    ]);
    expect(last.sort()).toEqual([
      ["cxx x.o", "second"],
      ["fetch dep", "first"],
      ["link exe", "second"],
      ["rustc a", "first"],
      ["rustc b", "first"],
      ["rustc root → libroot.a", "first"],
    ]);
  });

  test("says how far into a command it released an output", () => {
    const released = [...build.last.values()].map(x => [x.label, [...x.released]]);
    expect(released.filter(([, r]) => r!.length > 0)).toEqual([
      ["rustc a", [[out("liba.rmeta"), 300]]],
      ["rustc b", [[out("libb.rmeta"), 200]]],
    ]);
  });

  test("takes a compiler's report only when it is about the execution in the log", () => {
    const reports = Object.fromEntries([...build.last.values()].map(x => [x.label, x.selfReport.map(p => p.name)]));
    expect(reports).toEqual({
      "cxx x.o": ["ExecuteCompiler", "Frontend", "Source x.h", "Backend"],
      "fetch dep": [],
      "link exe": [],
      "rustc a": [],
      // Without the sliver: a phase under 10 ms is not kept.
      "rustc b": ["type_check_crate", "analysis", "LLVM_passes", "total"],
      "rustc root → libroot.a": [],
    });
  });
});

describe("analysis", () => {
  test("totals by kind of edge", () => {
    expect(totalsByRule(build).map(t => [t.rule, t.edges, t.totalMs, t.slowest.label])).toEqual([
      ["rust_rustc", 3, 4000, "rustc b"],
      ["link", 1, 1300, "link exe"],
      ["dep_fetch", 1, 100, "fetch dep"],
      ["cxx", 1, 50, "cxx x.o"],
    ]);
  });

  test("the critical path counts a crate only up to its .rmeta when the next step reads only that", () => {
    const path = criticalPath(build);
    expect(path.steps.map(s => [s.execution.label, s.blocksNextForMs])).toEqual([
      ["fetch dep", 100],
      // `b` reads liba.rmeta, released 300 ms into `a`'s 1000.
      ["rustc a", 300],
      // The root links libb.rlib: all of `b`.
      ["rustc b", 2000],
      ["rustc root → libroot.a", 1000],
      // From the second run, the last time it ran.
      ["link exe", 1300],
    ]);
    expect(path.totalMs).toBe(4700);
  });

  test("the most recent run: when few commands ran, and how long each waited after its inputs existed", () => {
    const run = build.runs.at(-1)!;
    expect(lowParallelismWindows(run).map(w => [w.from, w.to, labels(w.running)])).toEqual([
      [0, 3400, ["cxx x.o", "link exe"]],
    ]);
    // What each command was waiting on: the command of the run that made the last of its inputs to exist.
    const why = (r: typeof run) => [...waits(build, r)].map(([x, w]) => [x.label, w.blocker?.label, w.readyAt, w.ms]);
    expect(why(run)).toEqual([
      ["cxx x.o", undefined, 0, 2000],
      ["link exe", "cxx x.o", 2050, 50],
    ]);
    expect(why(build.runs[0]!)).toEqual([
      ["fetch dep", undefined, 0, 5],
      ["cxx x.o", undefined, 0, 110],
      ["rustc a", "fetch dep", 105, 5],
      // `b` could start when `a` released liba.rmeta, 300 ms into it, not when `a` ended.
      ["rustc b", "rustc a", 410, 2],
      ["rustc root → libroot.a", "rustc b", 2412, 3],
      ["link exe", "rustc root → libroot.a", 3415, 5],
    ]);
    expect(
      queueTimes(build, run).map(q => [q.pool, q.depth, q.commands, q.totalMs, q.longest.execution.label]),
    ).toEqual([
      // Nothing x.o reads was built by this run, so it could have started at 0.
      ["compile", 2, 1, 2000, "cxx x.o"],
      // exe waited for x.o, which ended at 2050.
      [undefined, undefined, 1, 50, "link exe"],
    ]);
  });
});

describe("formatReport", () => {
  test("the whole report", () => {
    const plain = { bold: (s: string) => s, dim: (s: string) => s };
    const report = formatReport(build, plain).replace(/^build timings .*$/m, "build timings  <buildDir>");
    expect(report).toMatchInlineSnapshot(`
      "build timings  <buildDir>
        3.4s total · 6 edges

      by rule                     edges       total     slowest
        rust_rustc                    3        4.0s        2.0s  rustc b
        link                          1        1.3s        1.3s  link exe
        dep_fetch                     1       100ms       100ms  fetch dep
        cxx                           1        50ms        50ms  cxx x.o

      slowest 6 edges
              2.0s  rustc b
                    LLVM_passes 1.6s · analysis 218ms
              1.3s  link exe
              1.0s  rustc a
              1.0s  rustc root → libroot.a
             100ms  fetch dep
              50ms  cxx x.o
                    Frontend 30ms · Backend 15ms

      critical path  how long each step holds up the next
             100ms  fetch dep
             300ms  rustc a  of 1.0s
              2.0s  rustc b
              1.0s  rustc root → libroot.a
              1.3s  link exe

      last build  2026-01-02 04:04:05Z  2 commands · 0.4× parallel

        low parallelism  ≤ 2 commands, ≥ 1s
               0ms –      3.4s  (3.4s)  link exe, cxx x.o

        queued
              2.0s  pool compile (depth 2)          1 command    longest 2.0s  cxx x.o
              50ms  no pool                         1 command    longest 50ms  link exe

      earlier builds
        2026-01-02 03:04:05Z        3.9s · 6 commands
      "
    `);
  });
});

describe("chart", () => {
  test("a lane per sort of command, in build order; the critical path takes the top rows of its lanes", () => {
    const [second, first] = chartData(build).runs;
    // A bar names the bar it waited on by its place in the run, which is what a pinned bar's chain follows.
    const placed = (run: typeof first) =>
      run!.bars.map(b => [b.label, run!.lanes[b.lane]!.name, b.row, b.step, b.blocker]);

    expect(second!.lanes).toEqual([
      { name: "C and C++", color: 0, rows: 1 },
      { name: "link and checks", color: 3, rows: 1 },
    ]);
    expect(placed(second)).toEqual([
      ["cxx x.o", "C and C++", 0, undefined, undefined],
      ["link exe", "link and checks", 0, 4, 0],
    ]);

    expect(first!.lanes).toEqual([
      { name: "dependencies", color: 2, rows: 1 },
      { name: "Rust", color: 1, rows: 2 },
      { name: "C and C++", color: 0, rows: 1 },
      { name: "link and checks", color: 3, rows: 1 },
    ]);
    expect(placed(first)).toEqual([
      ["fetch dep", "dependencies", 0, 0, undefined],
      // Not on the path: x.o was last built by the second run.
      ["cxx x.o", "C and C++", 0, undefined, undefined],
      ["rustc a", "Rust", 0, 1, 0],
      // `a` is still running when `b` starts, so `b` is a row down: the staircase.
      ["rustc b", "Rust", 1, 2, 2],
      ["rustc root → libroot.a", "Rust", 0, 3, 3],
      // Superseded by the second run's link, which is the one on the path.
      ["link exe", "link and checks", 0, undefined, 4],
    ]);
    // The largest whole parts of the command: type_check_crate is inside analysis, so it is not counted again.
    expect(first!.bars.find(b => b.label === "rustc b")!.phases).toEqual([
      ["LLVM_passes", 1600],
      ["analysis", 218],
    ]);
  });

  test("the page carries its data and cannot be broken out of by a label", () => {
    // A label is a rule's description with an edge's variables in it, and a variable can hold anything.
    const hostile = loadBuild(n, String(root));
    hostile.runs[0]!.executions[0]!.label = "gen </script><script>alert(1)</script>";
    const page = chartHtml(hostile);
    const data = /<script id="data" type="application\/json">(.*?)<\/script>/.exec(page)![1]!;
    expect(data).not.toContain("<");
    expect(JSON.parse(data)).toEqual(JSON.parse(JSON.stringify(chartData(hostile))));
    expect(JSON.parse(data).runs.at(-1).bars[0].label).toBe("gen </script><script>alert(1)</script>");
  });
});
