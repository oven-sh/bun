/**
 * What runs the build graph (scripts/build/execute.ts, with build-log.ts, depfile.ts, progress.ts, lock.ts and
 * inspect.ts), on graphs of a few small commands. Each command is `step.ts`, which does what its arguments say and
 * notes in `ran` that it started. Commands that have to overlap wait for each other's files, never for time.
 */
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, nodeExeAtLeast, tempDir } from "harness";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { getPriority } from "node:os";
import { join } from "node:path";

import { BuildLog, type Ran } from "../../scripts/build/build-log.ts";
import { reportingReads } from "../../scripts/build/codegen.ts";
import type { Config } from "../../scripts/build/config.ts";
import { parseDepfile } from "../../scripts/build/depfile.ts";
import { build, type BuildOptions, splitWindowsCommand } from "../../scripts/build/execute.ts";
import { type BuildNode, EARLY_OUTPUT, Graph, type Rule } from "../../scripts/build/graph.ts";
import { inspector } from "../../scripts/build/inspect.ts";
import { lockBuildDir } from "../../scripts/build/lock.ts";
import { Progress, type ProgressOptions } from "../../scripts/build/progress.ts";
import { quote, quoteArgs, unquote } from "../../scripts/build/shell.ts";

const scripts = join(import.meta.dirname, "..", "..", "scripts", "build");

const stepScript = `
import { appendFileSync, existsSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { getPriority } from "node:os";
import { join, resolve } from "node:path";
const [name, ...actions] = process.argv.slice(2);
appendFileSync(join(import.meta.dirname, "ran"), name + "\\n");
for (const action of actions) {
  const [verb, a, ...rest] = action.split("=");
  const b = rest.join("=");
  if (verb === "write") writeFileSync(a, b);
  else if (verb === "copy") writeFileSync(b, readFileSync(a));
  else if (verb === "copy-if-changed") {
    if (!existsSync(b) || !readFileSync(a).equals(readFileSync(b))) writeFileSync(b, readFileSync(a));
  } else if (verb === "depfile") writeFileSync(a, "out: " + b.replaceAll(",", " \\\\\\n  ") + "\\n");
  else if (verb === "announce") writeSync(1, ${JSON.stringify(EARLY_OUTPUT)} + resolve(a) + "\\n");
  else if (verb === "wait") {
    // Not past the end of the test.
    while (!existsSync(a) && existsSync(import.meta.filename)) Bun.sleepSync(2);
  } else if (verb === "raw") writeSync(1, JSON.parse(a));
  else if (verb === "write-later-than") {
    // The filesystem's clock ticks coarsely: write until it has passed the other file's time.
    do writeFileSync(a, "edited"); while (statSync(a).mtimeMs <= statSync(b).mtimeMs);
  } else if (verb === "alone") {
    writeFileSync(a, "", { flag: "wx" });
    process.on("exit", () => rmSync(a));
  } else if (verb === "stdout") writeSync(1, a + "\\n");
  else if (verb === "stderr") writeSync(2, a + "\\n");
  else if (verb === "env") writeSync(1, process.env[a] + "\\n");
  else if (verb === "nice") writeSync(1, getPriority() + "\\n");
  else if (verb === "cwd") writeSync(1, process.cwd() + "\\n");
  else if (verb === "fail-unless") { if (!existsSync(a)) process.exit(3); }
  else if (verb === "note-unless") { if (!existsSync(a)) { writeFileSync(b, ""); process.exit(3); } }
  else if (verb === "exit") process.exit(Number(a));
  else throw new Error("no such action: " + action);
}
`;

type Step = Partial<Omit<BuildNode<"dep_gen">, "rule" | "vars">> & { outputs: string[]; cwd?: string };

/** A build directory with `files` in it. */
function project(files: Record<string, string> = {}, rule: Partial<Rule> = {}) {
  const dir = tempDir("build-execute", { "step.ts": stepScript, ran: "", ...files });
  const at = (name: string) => join(String(dir), name);

  /** `step(actions, edge)` adds an edge, named after its first output. */
  const graph = (describe: (step: (actions: string[], edge: Step) => void, n: Graph) => void): Graph => {
    const n = new Graph({ buildDir: String(dir) });
    n.pool("dep", 1);
    n.pool("compile", 2, 3);
    n.rule("dep_gen", { command: "$cmd", description: "$name $desc", cwd: "$cwd", ...rule });
    describe((actions, { cwd = String(dir), ...edge }) => {
      const desc = edge.outputs[0]!;
      const cmd = quoteArgs([bunExe(), at("step.ts"), desc, ...actions], isWindows);
      n.build({ inputs: [], ...edge, rule: "dep_gen", vars: { name: "make", cwd, desc, cmd } });
    }, n);
    return n;
  };

  const run = async (
    n: Graph,
    targets: string[],
    options: Partial<BuildOptions & ProgressOptions & { again: () => Graph }> = {},
  ) => {
    writeFileSync(at("ran"), "");
    let output = "";
    const progress = new Progress({
      write: text => void (output += text),
      terminal: undefined,
      color: false,
      quiet: false,
      verbose: false,
      failedCommandLines: false,
      ...options,
    });
    const exitCode = await build(n, options.again ?? (() => n), targets, {
      jobs: 4,
      failures: 1,
      dryRun: false,
      explain: false,
      env: bunEnv,
      progress,
      ...options,
    });
    return { exitCode, output, ran: read("ran").split("\n").slice(0, -1) };
  };

  const read = (name: string) => readFileSync(at(name), "utf8");
  /** An edit, some seconds after (or before) the last one. */
  const edit = (name: string, content: string, seconds = 5) => {
    const time = Math.round(statSync(at(name)).mtimeMs / 1000) + seconds;
    writeFileSync(at(name), content);
    utimesSync(at(name), time, time);
  };
  /** What a Docker layer does to the files in it. */
  const truncateTimes = (...names: string[]) => {
    for (const name of names) {
      const time = Math.floor(statSync(at(name)).mtimeMs / 1000);
      utimesSync(at(name), time, time);
    }
  };
  return { dir: String(dir), at, graph, run, read, edit, truncateTimes, [Symbol.dispose]: () => dir[Symbol.dispose]() };
}

describe.concurrent("what runs", () => {
  test("everything in order, into directories it makes; then nothing; then what an edit reaches", async () => {
    using p = project({ a: "1", b: "1" });
    const n = p.graph((step, n) => {
      step(["copy=obj/deep/a.o=exe"], { outputs: ["exe"], inputs: ["obj/deep/a.o"], implicitInputs: ["obj/b.o"] });
      step(["copy=a=obj/deep/a.o"], { outputs: ["obj/deep/a.o"], inputs: ["a"] });
      step(["copy=b=obj/b.o"], { outputs: ["obj/b.o"], inputs: ["b"] });
      step(["write=unwanted=x"], { outputs: ["unwanted"] });
      n.default(["exe"]);
    });
    expect(await p.run(n, [], { jobs: 1 })).toEqual({
      exitCode: 0,
      output: "[1/3] make obj/deep/a.o\n[2/3] make obj/b.o\n[3/3] make exe\n",
      ran: ["obj/deep/a.o", "obj/b.o", "exe"],
    });
    expect(await p.run(n, [])).toEqual({ exitCode: 0, output: "no work to do.\n", ran: [] });

    p.edit("a", "2");
    expect((await p.run(n, [])).ran).toEqual(["obj/deep/a.o", "exe"]);
    expect(p.read("exe")).toBe("2");
  });

  test.each([
    [
      "an input is given an older time",
      "its inputs are other files, or older ones, than it ran on",
      (p: ReturnType<typeof project>) => p.edit("a", "2", -3600),
    ],
    ["an input keeps its time and changes size", "a changed", (p: ReturnType<typeof project>) => p.edit("a", "22", 0)],
    ["an output is deleted", "out is missing", (p: ReturnType<typeof project>) => rmSync(p.at("out"))],
    ["an implicit output is deleted", "map is missing", (p: ReturnType<typeof project>) => rmSync(p.at("map"))],
  ])("a command reruns when %s", async (_, why, change) => {
    using p = project({ a: "1" });
    const n = p.graph(step =>
      step(["copy=a=out", "write=map=x"], { outputs: ["out"], implicitOutputs: ["map"], inputs: ["a"] }),
    );
    p.edit("a", "1", 60);
    await p.run(n, ["out"]);
    change(p);
    expect((await p.run(n, ["out"], { explain: true })).output).toBe(`explain: make out: ${why}\n[1/1] make out\n`);
    expect((await p.run(n, ["out"])).ran).toEqual([]);
  });

  test.each<[string, string[], Partial<Step>]>([
    ["arguments", ["write=other=x"], {}],
    ["environment", [], { env: { K: "V" } }],
    ["directory", [], { cwd: import.meta.dirname }],
    ["implicit inputs", [], { implicitInputs: ["b"] }],
    ["implicit outputs", [], { implicitOutputs: ["b"] }],
  ])("a command reruns when its edge has other %s", async (_, actions, edge) => {
    using p = project({ b: "" });
    const graph = (actions: string[], edge: Partial<Step>) =>
      p.graph(step => step([`write=${p.at("out")}=x`, ...actions], { outputs: ["out"], ...edge }));
    await p.run(graph([], {}), ["out"]);
    expect((await p.run(graph(actions, edge), ["out"])).ran).toEqual(["out"]);
    expect((await p.run(graph(actions, edge), ["out"])).ran).toEqual([]);
  });

  test("a command that leaves its output alone reruns nothing, and the count comes down", async () => {
    using p = project({ a: "1" });
    const n = p.graph(step => {
      step(["copy-if-changed=a=gen"], { outputs: ["gen"], inputs: ["a"] });
      step(["copy=gen=mid"], { outputs: ["mid"], inputs: ["gen"] });
      step(["copy=mid=out"], { outputs: ["out"], inputs: ["mid"] });
    });
    await p.run(n, ["out"]);
    p.edit("a", "1");
    expect((await p.run(n, ["out"], { dryRun: true, explain: true })).output).toBe(
      [
        "explain: make gen: a changed",
        "[1/3] make gen",
        "explain: make mid: gen may change",
        "[2/3] make mid",
        "explain: make out: mid may change",
        "[3/3] make out",
        "",
      ].join("\n"),
    );
    expect((await p.run(n, ["out"], { dryRun: true, terminal: { columns: () => 80 } })).output).toBe(
      "[1/3] make gen\n[2/3] make mid\n[3/3] make out\n",
    );
    expect(p.read("ran")).toBe("");
    expect((await p.run(n, ["out"])).ran).toEqual(["gen"]);
    expect((await p.run(n, ["out"])).output).toBe("no work to do.\n");
  });

  test("an order-only input is built first and reruns nothing; a phony stands for its inputs", async () => {
    using p = project({ a: "1" });
    const n = p.graph((step, n) => {
      step(["fail-unless=gen", "write=ordered=x"], { outputs: ["ordered"], orderOnlyInputs: ["group"] });
      step(["fail-unless=gen", "write=reader=x"], { outputs: ["reader"], implicitInputs: ["group"] });
      step(["copy=a=gen"], { outputs: ["gen"], inputs: ["a"] });
      n.phony("group", ["gen"]);
      n.phony("all", ["ordered", "reader"]);
    });
    expect((await p.run(n, ["all"], { jobs: 1 })).ran).toEqual(["gen", "ordered", "reader"]);
    p.edit("a", "22");
    expect((await p.run(n, ["all"])).ran).toEqual(["gen", "reader"]);
  });

  test("a validation runs with its edge, holds nothing up, and fails the build until it passes", async () => {
    using p = project();
    const n = p.graph(step => {
      step(["write=exe=x"], { outputs: ["exe"], validations: ["checked"] });
      step(["wait=stripped", "fail-unless=ok", "write=checked=x"], { outputs: ["checked"], inputs: ["exe"] });
      step(["copy=exe=stripped"], { outputs: ["stripped"], inputs: ["exe"] });
    });
    expect((await p.run(n, ["stripped"])).exitCode).toBe(3);
    writeFileSync(p.at("ok"), "");
    expect(await p.run(n, ["stripped"])).toMatchObject({ exitCode: 0, ran: ["checked"] });
  });

  test("an output that another graph's command wrote in between is made again", async () => {
    using p = project();
    const writes = (first: string) =>
      p.graph(step => step([`write=${first}=x`, `write=shared=${first}`], { outputs: [first, "shared"] }));
    await p.run(writes("a"), ["a"]);
    await p.run(writes("b"), ["b"]);
    expect((await p.run(writes("a"), ["a"])).ran).toEqual(["a"]);
    expect(p.read("shared")).toBe("a");
  });

  test("a command that failed has nothing vouching for its output, whatever ran before it", async () => {
    using p = project();
    const good = p.graph(step => step(["write=out=good"], { outputs: ["out"] }));
    const bad = p.graph(step => step(["write=out=half", "exit=1"], { outputs: ["out"] }));
    await p.run(good, ["out"]);
    expect((await p.run(bad, ["out"])).exitCode).toBe(1);
    expect((await p.run(bad, ["out"])).exitCode).toBe(1);
    expect((await p.run(good, ["out"])).ran).toEqual(["out"]);
    expect(p.read("out")).toBe("good");
  });

  test("nor for the second output of another graph's command", async () => {
    using p = project();
    const good = p.graph(step => step(["write=a=x", "write=shared=good"], { outputs: ["a", "shared"] }));
    const bad = p.graph(step => step(["write=shared=half", "exit=1"], { outputs: ["b", "shared"] }));
    await p.run(good, ["a"]);
    await p.run(bad, ["b"]);
    expect((await p.run(good, ["a"])).ran).toEqual(["a"]);
  });

  test("an input that is edited while the command runs reruns it", async () => {
    using p = project({ a: "1" });
    const n = p.graph(step => step(["copy=a=out", "write-later-than=a=out"], { outputs: ["out"], inputs: ["a"] }));
    await p.run(n, ["out"]);
    expect((await p.run(n, ["out"])).ran).toEqual(["out"]);
  });

  test("what something else wrote over is made again if a compiler made it, and left if a generator did", async () => {
    using p = project();
    const n = p.graph((step, n) => {
      step(["write=a.o=x"], { outputs: ["a.o"], depfile: "a.d" });
      step(["write=a.h=x"], { outputs: ["a.h"] });
      n.phony("all", ["a.o", "a.h"]);
    });
    await p.run(n, ["all"]);
    p.edit("a.o", "y");
    p.edit("a.h", "y");
    expect((await p.run(n, ["all"], { explain: true })).output).toBe(
      "explain: make a.o: something else wrote its output\n[1/1] make a.o\n",
    );
    expect((await p.run(n, ["all"])).ran).toEqual([]);
  });

  test("nothing once the mtimes have lost their fractions of a second, as in a Docker layer", async () => {
    using p = project({ "a.c": "1", "a.h": "12", "b.c": "1", "dir/x": "" });
    for (const name of ["a.c", "a.h", "b.c"]) utimesSync(p.at(name), 1000.75, 1000.75);
    const n = p.graph((step, n) => {
      step(["copy=a.c=a.o", "depfile=a.d=a.c,a.h,dir"], { outputs: ["a.o"], inputs: ["a.c"], depfile: "a.d" });
      step(["copy=b.c=b.o"], { outputs: ["b.o"], inputs: ["b.c"], depfile: "b.d" });
      n.phony("inner", ["a.o"]);
      n.phony("objects", ["inner", "b.o"]);
      step(["write=exe=x"], { outputs: ["exe"], implicitInputs: ["objects"] });
    });
    const ship = () => p.truncateTimes("a.c", "a.h", "b.c", "a.o", "b.o", "exe");
    const ran = async () => (await p.run(n, ["exe"], { jobs: 1 })).ran;
    expect(await ran()).toEqual(["a.o", "b.o", "exe"]);
    ship();
    expect(await ran()).toEqual([]);

    // From here on, some files have a fraction and some have none.
    writeFileSync(p.at("b.c"), "2");
    expect(await ran()).toEqual(["b.o", "exe"]);
    expect(await ran()).toEqual([]);
    ship();
    expect(await ran()).toEqual([]);
  });

  test("without the fractions, still what read a file that was written afterwards or meanwhile", async () => {
    using p = project({ a: "1", b: "1", c: "1" });
    const n = p.graph((step, n) => {
      n.phony("group", ["a"]);
      step(["write=before=x"], { outputs: ["before"], implicitInputs: ["group"] });
      step(["write=a=22", "write=writer=x"], { outputs: ["writer"], orderOnlyInputs: ["before"] });
      step(["write=after=x"], { outputs: ["after"], implicitInputs: ["group"], orderOnlyInputs: ["writer"] });
      step(["write=b=22", "write=during=x"], { outputs: ["during"], inputs: ["b"], orderOnlyInputs: ["after"] });
      step(["write=raced=x", "write-later-than=c=raced", "depfile=d=c"], {
        outputs: ["raced"],
        orderOnlyInputs: ["during"],
        depfile: "d",
      });
    });
    const all = ["before", "writer", "after", "during", "raced"];
    expect((await p.run(n, ["raced"])).ran).toEqual(all);
    p.truncateTimes("a", "b", "c", ...all);
    expect((await p.run(n, ["raced"])).ran).toEqual(["before", "during", "raced"]);
  });

  test.each([
    ["a later time in that second", "2", 1000.75],
    ["an earlier time in that second", "2", 1000.25],
    ["the next whole second", "2", 1001],
    ["the whole second before", "2", 999],
    ["that whole second and another size", "22", 1000],
  ])("a file dated 1000.5 has changed when it has %s", async (_, content, time) => {
    using p = project({ "a.c": "1", "a.h": "1" });
    const n = p.graph(step =>
      step(["write=a.o=1", "depfile=a.d=a.c,a.h"], { outputs: ["a.o"], inputs: ["a.c"], depfile: "a.d" }),
    );
    for (const name of ["a.c", "a.h"]) {
      writeFileSync(p.at(name), "1");
      utimesSync(p.at(name), 1000.5, 1000.5);
      utimesSync(p.at(name === "a.c" ? "a.h" : "a.c"), 5, 5);
      await p.run(n, ["a.o"]);
      writeFileSync(p.at(name), content);
      utimesSync(p.at(name), time, time);
      expect((await p.run(n, ["a.o"])).ran).toEqual(["a.o"]);
    }
  });

  test("an implicit output is waited for, and -n leaves the directory as it is", async () => {
    using p = project();
    const n = p.graph(step => {
      step(["copy=map=reader"], { outputs: ["reader"], inputs: ["map"] });
      step(["write=exe=x", "write=map=x"], { outputs: ["exe"], implicitOutputs: ["map"] });
    });
    expect((await p.run(n, ["reader"], { dryRun: true })).output).toBe("[1/2] make exe\n[2/2] make reader\n");
    expect(readdirSync(p.dir).sort()).toEqual(["ran", "step.ts"]);
    expect((await p.run(n, ["reader"])).ran).toEqual(["exe", "reader"]);
  });

  test("a missing source, an unknown target and a cycle are named before anything runs", async () => {
    using p = project();
    const n = p.graph(step => {
      step([], { outputs: ["out"], inputs: ["gone.c"] });
      step([], { outputs: ["x"], inputs: ["y"] });
      step([], { outputs: ["y"], orderOnlyInputs: ["x"] });
    });
    await expect(p.run(n, ["out"])).rejects.toThrow("gone.c, which out needs, is missing and no edge writes it");
    await expect(p.run(n, ["nope"])).rejects.toThrow("Unknown target: nope");
    await expect(p.run(n, ["x"])).rejects.toThrow("dependency cycle: x -> y -> x");
    expect(p.read("ran")).toBe("");
  });
});

describe.concurrent("what a command says it read", () => {
  test("can be a directory with a phony's name", async () => {
    using p = project({ "codegen/file": "" });
    const n = p.graph((step, n) => {
      n.phony("codegen", []);
      step(["write=out=x", "depfile=out.d=codegen,codegen/file"], { outputs: ["out"], depfile: "out.d" });
    });
    expect((await p.run(n, ["out"])).ran).toEqual(["out"]);
    expect((await p.run(n, ["out"])).ran).toEqual([]);
  });

  test("reruns it when it changes, and on every build while it is missing", async () => {
    using p = project({ "a.c": "", "a.h": "1" });
    const n = p.graph(step =>
      step(["write=a.o=x", "depfile=a.d=a.c,a.h"], { outputs: ["a.o"], inputs: ["a.c"], depfile: "a.d" }),
    );
    await p.run(n, ["a.o"]);
    expect(existsSync(p.at("a.d"))).toBe(false);
    expect(inspector(["deps", "a.o"])(n)).toBe(`a.o:\n    ${p.at("a.h")}\n`);
    expect((await p.run(n, ["a.o"])).ran).toEqual([]);

    p.edit("a.h", "2", -3600);
    expect((await p.run(n, ["a.o"])).ran).toEqual(["a.o"]);
    expect((await p.run(n, ["a.o"])).ran).toEqual([]);

    rmSync(p.at("a.h"));
    expect((await p.run(n, ["a.o"], { explain: true })).output).toStartWith("explain: make a.o: a.h is missing\n");
    expect((await p.run(n, ["a.o"])).ran).toEqual(["a.o"]);
  });

  test("is built first when an edge writes it, under any spelling of its path", async () => {
    using p = project({ src: "1", "gen.h": "1" });
    const n = p.graph(step => {
      step(["copy=gen.h=a.o", `depfile=a.d=${p.at("x/../gen.h")}`], { outputs: ["a.o"], depfile: "a.d" });
      step(["copy=src=gen.h"], { outputs: ["gen.h"], inputs: ["src"] });
    });
    await p.run(n, ["gen.h"]);
    await p.run(n, ["a.o"]);
    p.edit("src", "22");
    expect((await p.run(n, ["a.o"])).ran).toEqual(["gen.h", "a.o"]);
    expect(p.read("a.o")).toBe("22");
  });

  test("is looked at after the commands it is ordered behind, which may write it without declaring it", async () => {
    using p = project({ pin: "1" });
    const n = p.graph(step => {
      step(["copy=pin=dep.h", "write=stamp=x"], { outputs: ["stamp"], inputs: ["pin"] });
      step(["copy=dep.h=a.o", "depfile=a.d=dep.h"], { outputs: ["a.o"], orderOnlyInputs: ["stamp"], depfile: "a.d" });
    });
    await p.run(n, ["a.o"]);
    p.edit("pin", "22");
    expect(await p.run(n, ["a.o"])).toMatchObject({ output: "[1/1] make stamp\n[2/2] make a.o\n" });
    expect(p.read("a.o")).toBe("22");
    expect((await p.run(n, ["a.o"])).ran).toEqual([]);
  });

  test("reruns it when it was edited while the command ran", async () => {
    using p = project({ "a.h": "1" });
    const n = p.graph(step =>
      step(["copy=a.h=a.o", "write-later-than=a.h=a.o", "depfile=a.d=a.h"], { outputs: ["a.o"], depfile: "a.d" }),
    );
    await p.run(n, ["a.o"]);
    expect((await p.run(n, ["a.o"], { explain: true })).output).toStartWith(
      "explain: make a.o: a file it read changed while it ran\n",
    );
  });

  test("is still waited for after the command did not finish", async () => {
    using p = project({ table: "old", ok: "" });
    const n = p.graph((step, n) => {
      step(["fail-unless=ok", "copy=gen=out", "depfile=out.d=gen"], {
        outputs: ["out"],
        inputs: ["ok"],
        depfile: "out.d",
      });
      step(["copy=table=gen"], { outputs: ["gen"], inputs: ["table"] });
      n.phony("all", ["out", "gen"]);
    });
    await p.run(n, ["gen"]);
    await p.run(n, ["all"]);
    const log = new BuildLog(p.dir, "write");
    log.started([log.id(p.at("out"))]);

    p.edit("table", "new");
    // A command is explained when it is queued.
    expect((await p.run(n, ["all"], { explain: true })).output.match(/^(explain:|\[\d\/\d\]) make \w+/gm)).toEqual([
      "explain: make gen",
      "[1/2] make gen",
      "explain: make out",
      "[2/2] make out",
    ]);
    expect(p.read("out")).toBe("new");
  });

  test("is forgotten when, in today's graph, it closes a cycle", async () => {
    using p = project({ "x.h": "" });
    const object = ["write=a.o=x", "depfile=a.d=x.h"];
    const before = p.graph(step => step(object, { outputs: ["a.o"], depfile: "a.d" }));
    const after = p.graph(step => {
      step(object, { outputs: ["a.o"], depfile: "a.d" });
      step(["write=x.h=x"], { outputs: ["x.h"], inputs: ["a.o"] });
    });
    await p.run(before, ["a.o"]);
    expect(await p.run(after, ["x.h"])).toMatchObject({ exitCode: 0, ran: ["a.o", "x.h"] });
  });

  test("fails it when it cannot be read", async () => {
    using p = project();
    const n = p.graph(step => step(["write=a.o=x", "write=a.d=nonsense"], { outputs: ["a.o"], depfile: "a.d" }));
    const { exitCode, output } = await p.run(n, ["a.o"]);
    expect(output).toContain("error: a depfile has no colon in: nonsense");
    expect(exitCode).toBe(1);
  });

  test.each([
    ["stdout", "stderr"],
    ["stderr", "stdout"],
  ])("/showIncludes: is taken out of %s, without the toolchain's headers", async (notes, other) => {
    using p = project({ "a.h": "1" }, { showIncludes: true });
    const n = p.graph(step =>
      step(
        [
          "write=a.obj=x",
          `${notes}=Note: including file:   a.h`,
          `${notes}=Note: including file: C:/Program Files/LLVM/stddef.h`,
          `${other}=a warning`,
        ],
        { outputs: ["a.obj"] },
      ),
    );
    expect((await p.run(n, ["a.obj"])).output).toBe("[1/1] make a.obj\na warning\n");
    expect((await p.run(n, ["a.obj"])).ran).toEqual([]);
    p.edit("a.h", "2", -3600);
    expect((await p.run(n, ["a.obj"])).ran).toEqual(["a.obj"]);
  });

  test("/showIncludes: reruns it when it was edited while the command ran", async () => {
    using p = project({ "a.h": "1" }, { showIncludes: true });
    const n = p.graph(step =>
      step(["copy=a.h=a.obj", "write-later-than=a.h=a.obj", "stdout=Note: including file: a.h"], {
        outputs: ["a.obj"],
      }),
    );
    await p.run(n, ["a.obj"]);
    expect((await p.run(n, ["a.obj"])).ran).toEqual(["a.obj"]);
  });

  test.each([
    ["clang", "a.o: a.c \\\n  b.h \\\n  c.h\n", ["a.c", "b.h", "c.h"]],
    ["CRLF", "a.o: a.c \\\r\n  b.h\r\n", ["a.c", "b.h"]],
    ["nasm's spaced colon", "a.o : a.asm \\\n  b.inc\n\n", ["a.asm", "b.inc"]],
    ["-MP's empty rules", "a.o: a.c b.h\n\nb.h:\n", ["a.c", "b.h"]],
    ["several targets", "a.o a.d: a.c a.c\n", ["a.c"]],
    [
      "escapes",
      String.raw`a.o: with\ space.h \#hash.h $$dollar.h a\:b.h`,
      ["with space.h", "#hash.h", "$dollar.h", "a:b.h"],
    ],
    [
      "Windows paths",
      String.raw`C:\b\a.o: C:\src\a.c C:\Program\ Files\x.h`,
      ["C:\\src\\a.c", "C:\\Program Files\\x.h"],
    ],
    ["backslashes before a space", String.raw`a.o: odd\\\ x even\\ y`, ["odd\\ x", "even\\\\", "y"]],
    ["nothing", "", []],
  ])("parseDepfile: %s", (_, text, read) => {
    expect(parseDepfile(text, "a.d")).toEqual(read);
  });
});

describe.concurrent("how commands run", () => {
  test("what reads an early output starts when it is announced; what reads another waits for the end", async () => {
    using p = project({ "a.rs": "1" });
    const n = p.graph((step, n) => {
      step(["copy=a.rs=a.rmeta", "announce=a.rmeta", "wait=b.rlib", "write=a.rlib=x"], {
        outputs: ["a.rlib", "a.rmeta"],
        inputs: ["a.rs"],
        earlyOutputs: ["a.rmeta"],
      });
      step(["copy=a.rmeta=b.rlib"], { outputs: ["b.rlib"], implicitInputs: ["a.rmeta"] });
      step(["copy=a.rlib=exe"], { outputs: ["exe"], inputs: ["a.rlib"] });
      n.phony("all", ["exe", "b.rlib"]);
    });
    expect(await p.run(n, ["all"])).toEqual({
      exitCode: 0,
      output: expect.not.stringContaining(EARLY_OUTPUT),
      ran: ["a.rlib", "b.rlib", "exe"],
    });
    expect((await p.run(n, ["all"])).ran).toEqual([]);
    p.edit("a.rs", "22");
    await p.run(n, ["all"]);
    expect(p.read("b.rlib")).toBe("22");

    const log = new BuildLog(p.dir, "write");
    const { start, end, released } = log.writerOf(log.id(p.at("a.rlib")))!;
    expect(released).toEqual([[log.id(p.at("a.rmeta")), expect.any(Number)]]);
    expect(released[0]![1]).toBeWithin(start, end + 1);
  });

  test("what reads an early output and another file waits for both", async () => {
    using p = project();
    const n = p.graph(step => {
      step(["write=meta=x", "announce=meta", "write=lib=x"], { outputs: ["lib", "meta"], earlyOutputs: ["meta"] });
      step(["write=slow=x"], { outputs: ["slow"], inputs: ["lib"] });
      step(["copy=slow=reader"], { outputs: ["reader"], inputs: ["meta", "slow"] });
    });
    expect(await p.run(n, ["reader"])).toMatchObject({ exitCode: 0, ran: ["lib", "slow", "reader"] });
  });

  test("a rule's pool and environment are its edges'", async () => {
    using p = project({}, { pool: "dep", env: { K: "rule", L: "rule" } });
    const n = p.graph((step, n) => {
      step(["env=K", "env=L", "write=a=x"], { outputs: ["a"], env: { L: "edge" } });
      step(["fail-unless=a", "write=b=x"], { outputs: ["b"] });
      n.phony("all", ["a", "b"]);
    });
    expect((await p.run(n, ["all"])).output).toBe("[1/2] make a\nrule\nedge\n[2/2] make b\n");
  });

  test("commands overlap up to -j, and up to their pool's depth", async () => {
    using p = project();
    const n = p.graph((step, n) => {
      step(["write=a=x", "wait=b"], { outputs: ["a"] });
      step(["write=b=x", "wait=a"], { outputs: ["b"] });
      for (const out of ["c", "d", "e"]) step(["alone=pool", `write=${out}=x`], { outputs: [out], pool: "dep" });
      for (const out of ["f", "g", "h"]) step(["alone=job", `write=${out}=x`], { outputs: [out] });
      n.phony("pooled", ["a", "b", "c", "d", "e"]);
      n.phony("serial", ["f", "g", "h"]);
    });
    expect((await p.run(n, ["pooled"], { jobs: 5 })).exitCode).toBe(0);
    expect((await p.run(n, ["serial"], { jobs: 1 })).exitCode).toBe(0);
  });

  test("the longest chain goes first: by its length, and once there are times by those", async () => {
    using p = project();
    const n = p.graph((step, n) => {
      step(["write=slow=x"], { outputs: ["slow"] });
      step(["write=head=x"], { outputs: ["head"] });
      step(["write=tail=x"], { outputs: ["tail"], inputs: ["head"] });
      n.phony("all", ["slow", "tail"]);
    });
    expect((await p.run(n, ["all"], { jobs: 1 })).ran).toEqual(["head", "slow", "tail"]);

    const log = new BuildLog(p.dir, "write");
    log.finished({ ...log.writerOf(log.id(p.at("slow")))!, start: 0, end: 3_600_000 });
    for (const out of ["slow", "head", "tail"]) rmSync(p.at(out));
    expect((await p.run(n, ["all"], { jobs: 1 })).ran).toEqual(["slow", "head", "tail"]);
  });

  test("a chain counts a command up to the output that the next one reads", async () => {
    using p = project();
    const n = p.graph((step, n) => {
      step(["write=lib=x", "write=meta=x"], { outputs: ["lib", "meta"], earlyOutputs: ["meta"] });
      step(["write=reader=x"], { outputs: ["reader"], inputs: ["meta"] });
      step(["write=other=x"], { outputs: ["other"] });
      n.phony("all", ["lib", "reader", "other"]);
    });
    await p.run(n, ["all"]);
    const log = new BuildLog(p.dir, "write");
    const took = (out: string, end: number, released: Ran["released"] = []) => {
      log.finished({ ...log.writerOf(log.id(p.at(out)))!, start: 0, end, released });
      rmSync(p.at(out));
    };
    took("lib", 1000, [[log.id(p.at("meta")), 10]]);
    took("reader", 100);
    took("other", 1050);
    expect((await p.run(n, ["all"], { jobs: 1 })).ran).toEqual(["other", "lib", "reader"]);
  });

  test("while a command has the terminal, what the others say is held back", async () => {
    using p = project();
    const n = p.graph((step, n) => {
      step(["wait=after", "write=console=x"], { outputs: ["console"], pool: "console" });
      step(["stdout=a warning", "write=warns=x"], { outputs: ["warns"] });
      step(["write=after=x"], { outputs: ["after"], inputs: ["warns"] });
      n.phony("first", ["console"]);
      n.phony("all", ["first", "after"]);
    });
    const log = new BuildLog(p.dir, "write");
    const slowest = { command: "", inputs: "", discovered: [], build: 0, start: 0, end: 60_000, released: [] };
    log.finished({ outputs: [log.id(p.at("console"))], ...slowest });
    const shown: [string, boolean][] = [];
    const write = (text: string) => void shown.push([text, existsSync(p.at("console"))]);
    await p.run(n, ["all"], { write, terminal: { columns: () => 80 } });
    expect(shown.filter(([text]) => text.endsWith("\n"))).toEqual([
      ["[0/3] make console\n", false],
      ["[1/3] make warns\na warning\n", true],
    ]);
  });

  test("without a terminal, a command that would have it is named as it starts and heard as it goes", async () => {
    using p = project();
    const n = p.graph(step =>
      step(["stderr=blocked", "wait=seen", "write=out=x"], { outputs: ["out"], pool: "console" }),
    );
    let shown = "";
    const write = (text: string) => {
      shown += text;
      if (text.includes("blocked")) writeFileSync(p.at("seen"), "");
    };
    await p.run(n, ["out"], { write });
    expect(shown).toBe("[0/1] make out\nblocked\n");
  });

  test("lines come in pieces, with either ending or none", async () => {
    using p = project();
    const pieces = ["on", "e\r", "\ntwo\n\nthr", "ee"].map(piece => `raw=${JSON.stringify(piece)}`);
    writeFileSync(p.at("pieces.ts"), `process.argv.push(...${JSON.stringify(pieces)}); await import("./step.ts");`);
    const n = p.graph((_, n) => {
      const cmd = quoteArgs([bunExe(), p.at("pieces.ts"), "out", "write=out=x"], isWindows);
      n.build({ outputs: ["out"], inputs: [], rule: "dep_gen", vars: { name: "make", cwd: p.dir, desc: "out", cmd } });
    });
    expect((await p.run(n, ["out"])).output).toBe("[1/1] make out\none\ntwo\n\nthree\n");
  });

  test.skipIf(isWindows)("what a command prints to stdout and stderr stays in order", async () => {
    using p = project();
    const n = p.graph(step =>
      step(["stdout=1", "stderr=2", "stdout=3", "stderr=4", "write=out=x"], { outputs: ["out"] }),
    );
    expect((await p.run(n, ["out"])).output).toBe("[1/1] make out\n1\n2\n3\n4\n");
  });

  // Windows has classes of priority, set once the command has started.
  test.skipIf(isWindows || getPriority() > 10)("a command runs as far below as its edge or its pool says", async () => {
    using p = project();
    const own = getPriority();
    const n = p.graph((step, n) => {
      step(["nice"], { outputs: ["pooled"], pool: "compile", stdoutIsOutput: true });
      step(["nice"], { outputs: ["lower"], pool: "compile", nice: 7, stdoutIsOutput: true });
      n.phony("all", ["pooled", "lower"]);
    });
    await p.run(n, ["all"]);
    expect([p.read("pooled"), p.read("lower")]).toEqual([`${own + 3}\n`, `${own + 7}\n`]);
  });

  test("a failure is reported, stops the build and is its exit code; -k goes on", async () => {
    using p = project();
    const n = p.graph((step, n) => {
      step(["stderr=it broke", "exit=7"], { outputs: ["bad"] });
      step(["write=after=x"], { outputs: ["after"], inputs: ["bad"] });
      step(["write=silent=x"], { outputs: ["silent"] });
      step(["exit=9"], { outputs: ["worse"] });
      n.phony("all", ["after", "silent", "worse"]);
    });
    expect(await p.run(n, ["all"], { jobs: 1, failedCommandLines: true })).toEqual({
      exitCode: 7,
      output: `[1/4] make bad\nFAILED: bad (exit code 7)\n${n.commandLine(n.target("bad"))}\nit broke\nbuild stopped: a command failed.\n`,
      ran: ["bad"],
    });
    const kept = await p.run(n, ["all"], { jobs: 1, failures: Infinity, quiet: true });
    expect(kept).toMatchObject({ exitCode: 7, ran: ["bad", "silent", "worse"] });
    expect(kept.output).not.toContain("silent");
    expect(kept.output).toEndWith("build stopped: 2 commands failed.\n");
  });

  test("quiet says nothing until a command fails, and then at once, with what was said before", async () => {
    using p = project();
    const n = p.graph((step, n) => {
      step(["stdout=a warning", "write=warns=x"], { outputs: ["warns"] });
      step(["fail-unless=ok", "write=bad=x"], { outputs: ["bad"], inputs: ["warns"] });
      step(["wait=seen", "write=slow=x"], { outputs: ["slow"] });
      n.phony("all", ["bad", "slow"]);
    });
    let shown = "";
    const write = (text: string) => {
      shown += text;
      writeFileSync(p.at("seen"), "");
    };
    await p.run(n, ["all"], { quiet: true, write });
    expect(shown).toBe(
      "[1/3] make warns\na warning\n[2/3] make bad\nFAILED: bad (exit code 3)\nbuild stopped: a command failed.\n",
    );

    writeFileSync(p.at("ok"), "");
    rmSync(p.at("warns"));
    expect(await p.run(n, ["all"], { quiet: true })).toEqual({ exitCode: 0, output: "", ran: ["warns", "bad"] });
  });

  test("a command that cannot start is a failure", async () => {
    using p = project();
    const n = p.graph(step => step([], { outputs: ["out"], cwd: p.at("no-such-directory") }));
    const { exitCode, output } = await p.run(n, ["out"]);
    expect(output).toContain("could not start the command: ");
    expect(exitCode).toBe(127);
  });

  test("an edge's directory and environment; output taken from stdout, and rewritten only when it changed", async () => {
    using p = project({ "sub/x": "", a: "1" });
    const n = p.graph(step => {
      step(["cwd", "env=K", "stderr=shown"], {
        outputs: ["out"],
        inputs: ["a"],
        cwd: p.at("sub"),
        env: { K: "a value" },
        stdoutIsOutput: true,
      });
      step(["copy=out=next"], { outputs: ["next"], inputs: ["out"] });
    });
    expect((await p.run(n, ["next"])).output).toBe("[1/2] make out\nshown\n[2/2] make next\n");
    expect(p.read("out")).toBe(`${p.at("sub")}\na value\n`);
    p.edit("a", "2");
    expect((await p.run(n, ["next"])).ran).toEqual(["out"]);
  });

  test("a stamp is written on success only; a response file lists the inputs, and a change to it reruns", async () => {
    using p = project({ a: "", "b c": "" }, { stamp: true, responseFile: true });
    const graph = (inputs: string[]) => p.graph(step => step(["fail-unless=ok"], { outputs: ["checked"], inputs }));
    expect((await p.run(graph(["a", "b c"]), ["checked"])).exitCode).toBe(3);
    expect(existsSync(p.at("checked"))).toBe(false);
    expect(p.read("checked.rsp")).toBe(`a\n"b c"`);

    writeFileSync(p.at("ok"), "");
    expect((await p.run(graph(["a", "b c"]), ["checked"])).exitCode).toBe(0);
    expect(p.read("checked")).toBe("\n");
    expect((await p.run(graph(["b c", "a"]), ["checked"])).ran).toEqual(["checked"]);
  });

  test("a stream's lines are prefixed, and on a terminal come before the command ends", async () => {
    using p = project({}, { description: "$desc", stream: { name: "$name", label: "it", elapsed: true } });
    const n = p.graph(step => step(["stdout=one", "stdout=two", "wait=seen", "write=out=x"], { outputs: ["out"] }));
    let shown = "";
    const write = (text: string) => {
      shown += text;
      if (text.includes("one")) writeFileSync(p.at("seen"), "");
    };
    await p.run(n, ["out"], { write, terminal: { columns: () => 80 } });
    expect(shown.replace(/\(\d.*?\)/, "(time)").split("\r\x1b[K")).toEqual([
      "",
      "[0/1] out",
      "[make] it one\n",
      "[0/1] out",
      "[make] it two (time)\n",
      "[0/1] out",
      "[1/1] out",
      "",
    ]);

    rmSync(p.at("out"));
    expect((await p.run(n, ["out"])).output).toMatch(/^\[1\/1\] out\n\[make\] it one\n\[make\] it two \(\d.*\)\n$/);
  });

  test("the status line names the command that last started or ended", () => {
    let shown = "";
    const progress = new Progress({
      write: text => void (shown += text),
      terminal: { columns: () => 80 },
      color: false,
      quiet: false,
      verbose: false,
      failedCommandLines: false,
    });
    const [slow, quick, warns] = ["slow", "quick", "warns"].map(name => ({ description: name, commandLine: name }));
    progress.total = 3;
    progress.started(slow, false);
    progress.started(quick, false);
    progress.finished(quick, false, "");
    progress.started(warns, false);
    progress.finished(warns, false, "a warning\n");
    progress.finished(slow, false, "");
    progress.end();
    expect(shown.split("\r\x1b[K")).toEqual([
      "",
      "[0/3] slow",
      "[0/3] quick",
      "[1/3] quick",
      "[1/3] warns",
      "[2/3] warns\na warning\n",
      "[3/3] slow",
      "",
    ]);
  });

  test("the log of an interrupted build says what was running", async () => {
    using p = project();
    const n = p.graph((step, n) => {
      step(["stderr=half way", "exit=130"], { outputs: ["out"] });
      step(["write=next=x"], { outputs: ["next"] });
      n.phony("all", ["out", "next"]);
    });
    expect(await p.run(n, ["all"], { jobs: 1 })).toEqual({
      exitCode: 130,
      output: "stopped: make out\nhalf way\nbuild stopped: interrupted by SIGINT.\n",
      ran: ["out"],
    });
    expect((await p.run(n, ["all"], { jobs: 1, quiet: true })).output).toBe("build stopped: interrupted by SIGINT.\n");
  });

  test.each([false, true])("what a command said is shown when the graph cannot be made after it", async quiet => {
    using p = project();
    const n = p.graph((step, n) => {
      step(["stderr=a warning", "write=plan=x"], { outputs: ["plan"] });
      n.followsFrom("plan");
    });
    let shown = "";
    const again = () => {
      throw new Error("configure failed");
    };
    const options = { again, quiet, write: (text: string) => void (shown += text) };
    await expect(p.run(n, ["plan"], options)).rejects.toThrow("configure failed");
    expect(shown).toBe("[1/1] make plan\na warning\n");
  });

  test("what was held for the terminal is shown when the build itself fails", async () => {
    using p = project();
    const n = p.graph((step, n) => {
      step(["wait=shown", "write=plan=x"], { outputs: ["plan"], pool: "console" });
      n.followsFrom("plan");
      step(["stderr=a warning", "write=warns=x"], { outputs: ["warns"] });
      step(["write=shown=x"], { outputs: ["shown"], inputs: ["warns"] });
      n.phony("all", ["plan", "shown"]);
    });
    let shown = "";
    const again = () => {
      throw new Error("configure failed");
    };
    const options = { again, write: (text: string) => void (shown += text), terminal: { columns: () => 80 } };
    await expect(p.run(n, ["all"], options)).rejects.toThrow("configure failed");
    // `shown` can end after `plan`, in a status line.
    expect(shown).toStartWith("[0/3] make plan\n[1/3] make warns\na warning\n");
  });

  test("colors are taken out of what does not go to a terminal", async () => {
    using p = project();
    const n = p.graph(step => step(["stderr=\x1b[31mred\x1b[0m"], { outputs: ["out"] }));
    expect((await p.run(n, ["out"])).output).toBe("[1/1] make out\nred\n");
    expect((await p.run(n, ["out"], { color: true })).output).toBe("[1/1] make out\n\x1b[31mred\x1b[0m\n");
  });

  test.skipIf(isWindows)(
    "a signal stops the commands and what they started, and none of them is taken as done",
    async () => {
      using p = project({
        "driver.ts": `
        import { build } from ${JSON.stringify(join(scripts, "execute.ts"))};
        import { Graph } from ${JSON.stringify(join(scripts, "graph.ts"))};
        import { Progress } from ${JSON.stringify(join(scripts, "progress.ts"))};
        const n = new Graph({ buildDir: import.meta.dirname });
        n.rule("ar", {
          // The shell stays, as the parent of a command that never ends by itself.
          command: "echo half > $out && echo started && tail -f /dev/null && echo unreachable",
          description: "ar $out",
          stream: { name: "ar" },
        });
        n.build({ outputs: ["out"], rule: "ar", inputs: [] });
        const progress = new Progress({
          write: text => process.stdout.write(text),
          terminal: { columns: () => 80 }, color: false, quiet: false, verbose: false, failedCommandLines: false,
        });
        const options = { jobs: 1, failures: 1, dryRun: false, explain: false, env: process.env, progress };
        process.exitCode = await build(n, () => n, ["out"], options);
      `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), p.at("driver.ts")],
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
      });
      let stdout = "";
      let signalled = false;
      // The build ends once nothing holds the command's pipes, so with `tail` left running this never would.
      for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
        stdout += chunk;
        if (signalled || !stdout.includes("[ar] started")) continue;
        signalled = true;
        proc.kill("SIGTERM");
      }
      expect(stdout).toEndWith("build stopped: interrupted by SIGTERM.\n");
      expect(stdout).not.toContain("FAILED");
      expect(await proc.exited).toBe(143);
      const log = new BuildLog(p.dir, "write");
      expect(log.writerOf(log.id(p.at("out")))).toBeUndefined();
    },
  );

  test.skipIf(isWindows)("a signal's echo lets the commands clean up, and insisting kills them", async () => {
    using p = project({
      "driver.ts": `
        import { writeFileSync } from "node:fs";
        import { build } from ${JSON.stringify(join(scripts, "execute.ts"))};
        import { Graph } from ${JSON.stringify(join(scripts, "graph.ts"))};
        import { Progress } from ${JSON.stringify(join(scripts, "progress.ts"))};
        let now = 0;
        performance.now = () => now;
        const n = new Graph({ buildDir: import.meta.dirname });
        n.rule("ar", {
          // It goes on after the signal, for as long as the test's directory is there.
          command: "trap 'echo asked; while [ ! -f go -a -f ran ]; do :; done; echo tidied' TERM; echo started; while [ -f ran ]; do :; done",
          description: "ar $out",
          stream: { name: "ar" },
        });
        n.build({ outputs: ["out"], rule: "ar", inputs: [] });
        const write = text => {
          process.stdout.write(text);
          if (text.includes("started")) process.emit("SIGTERM", "SIGTERM");
          if (text.includes("asked")) {
            process.emit("SIGTERM", "SIGTERM");
            writeFileSync(import.meta.dirname + "/go", "");
          }
          if (text.includes("tidied")) {
            now += 60_000;
            process.emit("SIGTERM", "SIGTERM");
          }
        };
        const progress = new Progress({
          write, terminal: { columns: () => 80 }, color: false, quiet: false, verbose: false, failedCommandLines: false,
        });
        const options = { jobs: 1, failures: 1, dryRun: false, explain: false, env: process.env, progress };
        process.exitCode = await build(n, () => n, ["out"], options);
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), p.at("driver.ts")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.match(/started|asked|tidied|build stopped.*/g)).toEqual([
      "started",
      "asked",
      "tidied",
      "build stopped: interrupted by SIGTERM.",
    ]);
    expect(exitCode).toBe(143);
  });

  /** A build of one command, or of two `atOnce`, in a process of its own. `heard` runs on what is printed. */
  async function signalled(
    command: string,
    heard: string,
    { progress = "terminal: { columns: () => 80 }, quiet: false", atOnce = 1, files = {} } = {},
  ) {
    using p = project({
      ...files,
      "driver.ts": `
        import { readFileSync } from "node:fs";
        import { build } from ${JSON.stringify(join(scripts, "execute.ts"))};
        import { Graph } from ${JSON.stringify(join(scripts, "graph.ts"))};
        import { Progress } from ${JSON.stringify(join(scripts, "progress.ts"))};
        let now = 0;
        performance.now = () => now;
        const n = new Graph({ buildDir: import.meta.dirname });
        n.rule("ar", { command: ${JSON.stringify(command)}, description: "ar $out", pool: "dep", stream: { name: "ar" } });
        n.pool("dep", ${atOnce});
        n.build({ outputs: ["out"], rule: "ar", inputs: [] });
        n.build({ outputs: ["never"], rule: "ar", inputs: [] });
        const signal = name => { now += 60_000; process.emit(name, name); };
        const write = text => { process.stdout.write(text); ${heard} };
        const progress = new Progress({ write, color: false, verbose: false, failedCommandLines: false, ${progress} });
        const options = { jobs: 2, failures: 1, dryRun: false, explain: false, env: process.env, progress };
        const building = build(n, () => n, ["out", "never"], options);
        write("");
        process.exitCode = await building;
        console.log("listening:", ["SIGINT", "SIGTERM", "SIGHUP"].filter(name => process.listenerCount(name) > 0).length);
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), p.at("driver.ts")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    return { said: stdout.replaceAll(/\r\x1b\[K(\[\d\/\d\] ar out)?/g, ""), exitCode };
  }
  /** Until the test's directory goes. */
  const forever = "while [ -f ran ]; do sleep 0.05; done";

  test.skipIf(isWindows).each([
    ["SIGINT", 130, ""],
    ["SIGHUP", 129, "stopped: ar out\n"],
    ["SIGTERM", 143, "stopped: ar out\n"],
  ])("%s starts nothing more, and quiet says what was running unless it is ^C", async (name, exitCode, stopped) => {
    const progress = "terminal: undefined, quiet: true";
    expect(await signalled(forever, `if (text === "") signal("${name}");`, { progress })).toEqual({
      said: `${stopped}build stopped: interrupted by ${name}.\nlistening: 0\n`,
      exitCode,
    });
  });

  test.skipIf(isWindows)("a signal reaches what a command starts at that very moment", async () => {
    // Each of these has the pipe, so the build ends when the last one has.
    const forks = `echo started; for i in ${"x ".repeat(60)}; do (${forever}) & sleep 0; done; wait`;
    expect(await signalled(forks, `if (text.includes("started")) signal("SIGTERM");`)).toEqual({
      said: "[ar] started\nbuild stopped: interrupted by SIGTERM.\nlistening: 0\n",
      exitCode: 143,
    });
  });

  test.skipIf(isWindows || !Bun.which("perl"))("a signal reaches the child of a fork() under way", async () => {
    // With this much to share, fork() takes milliseconds.
    const slow = `$$a = "a" x 1e8; syswrite STDOUT, "started\\n"; fork; sleep 1 while -f "ran"`;
    expect(await signalled(`exec perl -e '${slow}'`, `if (text.includes("started")) signal("SIGTERM");`)).toEqual({
      said: "[ar] started\nbuild stopped: interrupted by SIGTERM.\nlistening: 0\n",
      exitCode: 143,
    });
  });

  const canBlock = isLinux && !!Bun.which("perl");
  const blocks = (signals: string) => `
    use POSIX;
    sub until_file { select undef, undef, undef, 0.01 until -f $_[0] or !-f "ran" }
    sub until_pending {
      my $pending = POSIX::SigSet->new;
      sigpending($pending), select undef, undef, undef, 0.001 until $pending->ismember(SIGTERM) or !-f "ran";
    }
    sub touch { open my $file, ">", $_[0]; print $file $$ }
    sub go_on { sigprocmask(SIG_UNBLOCK, $blocked); until_file $_[0] }
    $blocked = POSIX::SigSet->new(${signals});
    sigprocmask(SIG_BLOCK, $blocked);`;

  test.skipIf(!canBlock)("a signal reaches the child of what had it blocked, and no more", async () => {
    const files = {
      "until.sh": `for file; do while [ ! -f $file -a -f ran ]; do sleep 0.01; done; done`,
      "gone.sh": `while [ -e /proc/$1/fd/1 -a -f ran ]; do sleep 0.01; done`,
      "daemon.sh": `
        sh until.sh others-are-gone
        sh until.sh found & : > daemon-has-a-child
        wait $! && echo left alone`,
      "looks.pl": `${blocks("SIGTERM, SIGCHLD")}
        touch "5";
        until_pending;
        until_pending, touch "looked" unless fork;
        go_on "never";`,
      // Each child is born after a look.
      "out.pl": `${blocks("SIGTERM, SIGCHLD")}
        touch "1";
        until_file $_ for "looked", "daemon-has-a-child";
        if (!fork) { until_pending; $SIG{TERM} = sub { touch "found"; exit } unless fork }
        go_on "never";`,
      "dies.pl": `${blocks("SIGTERM, SIGCHLD")}
        touch "2";
        until_file "tidying";
        go_on "never";`,
      "takes-it.pl": `${blocks("SIGTERM")}
        touch "3";
        until_pending;
        exit if fork;
        go_on "found";
        touch "took-it";`,
      "stays.sh": `
        sh until.sh never &
        trap 'trap - TERM; sh until.sh found; echo stayed; exit' TERM
        : > 4
        wait`,
      "tidies.sh": `
        tidy() {
          sh gone.sh $$
          : > tidying
          sh gone.sh $(cat 2)
          sh gone.sh $(cat 3)
          : > others-are-gone
          sh until.sh found took-it
          echo tidied
        }
        sh until.sh never &
        trap 'trap - TERM; tidy & exit 1' TERM
        sh until.sh 1 2 3 4 5
        echo started
        wait`,
    };
    const one = "(sh daemon.sh &); exec perl out.pl";
    const other =
      "for it in looks takes-it; do perl $$it.pl 2>&1 | cat & done; perl dies.pl & sh stays.sh & sh tidies.sh && :";
    const heard = `if (text.includes("started")) signal("SIGTERM");`;
    const { said, exitCode } = await signalled(`if [ $out = out ]; then ${one}; fi; ${other}`, heard, {
      files,
      atOnce: 2,
    });
    expect(said.match(/started|stayed|tidied|left alone/g)!.sort()).toEqual([
      "left alone",
      "started",
      "stayed",
      "tidied",
    ]);
    expect(exitCode).toBe(143);
  });

  test.skipIf(isWindows)("SIGINT to the build alone stops a command that ignores it", async () => {
    const heard = `if (text.includes("started")) signal("SIGINT");`;
    expect(await signalled(`(echo started; ${forever}) & wait`, heard)).toEqual({
      said: "[ar] started\nbuild stopped: interrupted by SIGINT.\nlistening: 0\n",
      exitCode: 130,
    });
  });

  test
    .skipIf(isWindows)
    .each([
      ["what outlived its parent", `sh -c 'trap "echo asked $$$$" TERM; echo started; ${forever}' & wait`],
      ...(canBlock ? [["what was found later", "exec perl out.pl"]] : []),
    ])("insisting kills %s", async (_, child) => {
    const files = {
      "out.pl": `${blocks("SIGTERM, SIGCHLD")}
        syswrite STDOUT, "started\\n";
        until_pending;
        $SIG{TERM} = sub { syswrite STDOUT, "asked $$\\n" } unless fork;
        go_on "never";`,
    };
    const heard = `
      if (/started|asked/.test(text)) signal("SIGTERM");
      const pid = Number(/asked (\\d+)/.exec(text)?.[1]);
      const alive = () => {
        try {
          process.kill(pid, 0);
          return process.platform !== "linux" || !/State:\\s*Z/.test(readFileSync("/proc/" + pid + "/status", "utf8"));
        } catch {
          return false;
        }
      };
      if (pid) while (alive()) Bun.sleepSync(5);`;
    const { said, exitCode } = await signalled(child, heard, { files });
    expect(said).toEndWith("build stopped: interrupted by SIGTERM.\nlistening: 0\n");
    expect(exitCode).toBe(143);
  });

  test.skipIf(isWindows)("insisting does not wait for a daemon that has the command's pipes", async () => {
    const heard = `if (text.includes("started")) { signal("SIGTERM"); signal("SIGTERM"); }`;
    expect((await signalled(`( (${forever}) & ); echo started; ${forever}`, heard)).exitCode).toBe(143);
  });

  test.each([
    [String.raw`cmd /c "cd /d C:\x && a b"`, "cmd", "cmd", String.raw`/c "cd /d C:\x && a b"`],
    [
      String.raw`"C:\Program Files\cl.exe" /c "a b"`,
      String.raw`C:\Program Files\cl.exe`,
      String.raw`"C:\Program Files\cl.exe"`,
      `/c "a b"`,
    ],
    [String.raw`C:\tool.exe`, String.raw`C:\tool.exe`, String.raw`C:\tool.exe`, ""],
  ])("splitWindowsCommand: %s", (command, program, argv0, rest) => {
    expect(splitWindowsCommand(command)).toEqual({ program, argv0, rest });
  });
});

describe.concurrent("a file that configure knows", () => {
  test("is written on request, when it differs", () => {
    using p = project({ same: "1", other: "1", stale: "" });
    const n = p.graph((_, n) => {
      expect(n.file("same", "1")).toBe(p.at("same"));
      n.file("other", "2");
      n.file("deep/new", "3");
      n.file("deep/new", "3");
      n.remove("stale");
      n.remove("never");
      expect(() => n.file("other", "3")).toThrow("two contents");
    });
    const changed = new Set(["other", "deep/new", "stale"].map(p.at));
    expect(n.unwritten()).toEqual(changed);
    expect([p.read("other"), existsSync(p.at("deep")), existsSync(p.at("stale"))]).toEqual(["1", false, true]);
    expect(n.writeFiles()).toEqual(changed);
    expect([p.read("other"), p.read("deep/new"), existsSync(p.at("stale"))]).toEqual(["2", "3", false]);
    expect([...n.unwritten()]).toEqual([]);
  });

  test("can have the name of one that is removed, in another case", () => {
    using p = project({ name: "1" });
    p.graph((_, n) => {
      n.file("NAME", "1");
      n.remove("name");
    }).writeFiles();
    expect(readdirSync(p.dir).filter(name => /^name$/i.test(name))).toEqual(["NAME"]);
  });

  test("counts in a dry run as it would be written", async () => {
    using p = project();
    const graph = (content: string, more: (n: Graph) => void = () => {}) =>
      p.graph((step, n) => {
        step(["copy=known=out"], { outputs: ["out"], inputs: [n.file("known", content)] });
        step(["write=stamp=x"], { outputs: ["stamp"] });
        n.default(["out", "stamp"]);
        more(n);
      });
    const dry = async (n: Graph) => (await p.run(n, [], { dryRun: true, explain: true })).output;
    expect(await dry(graph("1"))).toContain("[2/2] make stamp\n");
    expect(existsSync(p.at("known"))).toBe(false);

    graph("1").writeFiles();
    await p.run(graph("1"), []);
    expect(await dry(graph("1"))).toBe("no work to do.\n");
    expect(await dry(graph("2"))).toBe("explain: make out: known changed\n[1/1] make out\n");
    expect(await dry(graph("1", n => n.remove("stamp")))).toBe(
      "explain: make stamp: stamp is missing\n[1/1] make stamp\n",
    );
    expect([p.read("known"), p.read("stamp")]).toEqual(["1", "x"]);
  });
});

// Older ones print a warning when they strip types.
const node = nodeExeAtLeast("24.3.0");

describe.concurrent.each([["bun", bunExe()], ...(node !== null ? [["node", node]] : [])] as ["bun" | "node", string][])(
  "a generator that %s runs",
  (runtime, exe) => {
    const [longAgo, soon] = [1_000_000, Math.round(Date.now() / 1000) + 3600];

    /** `src/gen.mts` is `script`, which has `src`, `build` and `out`. */
    function generator(script: string, files: Record<string, string> = {}) {
      const p = project({
        "src/gen.mts": `
        import fs, { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
        import { readFile } from "node:fs/promises";
        const src = import.meta.dirname, build = src + "/../build", out = build + "/out";
        fs.appendFileSync(src + "/../ran", "gen\\n");
        ${script}`,
        "build/.keep": "",
        ...files,
      });
      for (const name of readdirSync(p.at("src"), { recursive: true, encoding: "utf8" })) {
        utimesSync(p.at(`src/${name}`), longAgo, longAgo);
      }
      const graph = (more: (n: Graph) => Partial<BuildNode<"codegen">> = () => ({})) => {
        const n = new Graph({ buildDir: p.at("build") });
        const host = { os: isWindows ? "windows" : "linux" } as Config["host"];
        n.rule("codegen", {
          command: `${quote(exe, isWindows)} ${reportingReads({ host }, runtime)} $args`,
          description: "gen $desc",
          cwd: "$cwd",
          reportsReads: true,
        });
        const vars = { cwd: p.dir, desc: "out", args: quote(p.at("src/gen.mts"), isWindows) };
        n.build({ outputs: ["out"], inputs: [p.at("src/gen.mts")], vars, ...more(n), rule: "codegen" });
        return n;
      };
      /** Why it would run. */
      const why = async (n = graph()) =>
        /^explain: gen out: (.*)/.exec((await p.run(n, ["out"], { dryRun: true, explain: true })).output)?.[1];
      return { ...p, graph, why, [Symbol.dispose]: p[Symbol.dispose] };
    }

    test("runs again for each file it loaded or read", async () => {
      const bundled = ["entry.js", "bundled.js", "a.css", "icon.svg", "blob.txt"];
      const files = ["static.mts", "dynamic.mts", "named.txt", "default.txt", "promised.txt", "a b#$.txt", "fd.txt"];
      using p = generator(
        `import { a } from "./static.mts";
       const { b } = await import("./dyna" + "mic.mts");
       let text = a + b + readFileSync(src + "/named.txt") + fs.readFileSync(new URL("default.txt", import.meta.url));
       text += (await readFile(src + "/promised.txt")) + readFileSync(src + "/a b#$.txt");
       text += readFileSync(fs.openSync(src + "/fd.txt", "r"));
       if (globalThis.Bun) {
         await Bun.build({ entrypoints: [src + "/entry.js", src + "/a.css"] });
         text += await Bun.file(src + "/blob.txt").text();
       }
       writeFileSync(out, text);`,
        {
          ...Object.fromEntries([...files, ...bundled, "unread.txt"].map(file => [`src/${file}`, ""])),
          "src/static.mts": `export const a: string = "a";`,
          "src/dynamic.mts": `export const b: string = "b";`,
          "src/entry.js": `import "./bundled.js";`,
          "src/a.css": `a { background: url(icon.svg) }`,
        },
      );
      expect(await p.run(p.graph(), ["out"])).toMatchObject({ exitCode: 0, output: "[1/1] gen out\n" });
      expect(await p.why()).toBeUndefined();
      for (const file of [...files, ...(runtime === "bun" ? bundled : []), "unread.txt"]) {
        utimesSync(p.at(`src/${file}`), soon, soon);
        expect(await p.why()).toBe(file === "unread.txt" ? undefined : `${join("..", "src", file)} changed`);
        utimesSync(p.at(`src/${file}`), longAgo, longAgo);
      }
    });

    test("runs again when a directory it listed has other files, of those that count", async () => {
      using p = generator(
        `readdirSync(src + "/passed");
       writeFileSync(out, readdirSync(src + "/dir").join() + readFileSync(src + "/dir/read"));`,
        { "src/dir/a": "", "src/dir/read": "", "src/passed/a": "" },
      );
      const graph = () =>
        p.graph(n => {
          n.build({
            outputs: [p.at("src/dir/generated"), p.at("src/dir/node_modules/a")],
            inputs: [],
            rule: "codegen",
            vars: { cwd: "", desc: "", args: "" },
          });
          return {};
        });
      await p.run(graph(), ["out"]);
      writeFileSync(p.at("src/dir/.a.swp"), "");
      writeFileSync(p.at("src/dir/generated"), "");
      mkdirSync(p.at("src/dir/node_modules"));
      writeFileSync(p.at("src/dir/a"), "edited");
      writeFileSync(p.at("src/passed/b"), "");
      expect(await p.why(graph())).toBeUndefined();
      writeFileSync(p.at("src/dir/b"), "");
      expect(await p.why(graph())).toBe(`${join("..", "src", "dir")} changed`);
      rmSync(p.at("src/dir/b"));
      expect(await p.why(graph())).toBeUndefined();
      rmSync(p.at("src/dir/a"));
      expect(await p.why(graph())).toBe(`${join("..", "src", "dir")} changed`);
    });

    test.each([
      [`readdirSync(src + "/a"); readdirSync(src + "/a/b");`, "a/new"],
      [`readdirSync(src + "/a", { recursive: true });`, "a/b/new"],
    ])("runs again for what is new on the way to a file: %s", async (walk, added) => {
      using p = generator(`${walk} writeFileSync(out, readFileSync(src + "/a/b/read"));`, { "src/a/b/read": "" });
      await p.run(p.graph(), ["out"]);
      expect(await p.why()).toBeUndefined();
      mkdirSync(p.at(`src/${added}`));
      expect(await p.why()).toBeDefined();
    });

    test("may fail to read, and change its directory", async () => {
      using p = generator(
        `for (const name of ["missing", "a\\0b", Buffer.alloc(5000, "x").toString(), "gen.mts/x", new URL("data:,x")]) {
         try { readFileSync(typeof name === "string" ? src + "/" + name : name); } catch {}
       }
       const bundling = globalThis.Bun?.build({ entrypoints: [src + "/entry.js"] });
       process.chdir(build);
       await bundling;
       readFileSync("../src/" + (bundling ? "gen.mts" : "entry.js"));
       writeFileSync(out, "");`,
        { "src/entry.js": "" },
      );
      expect((await p.run(p.graph(), ["out"])).exitCode).toBe(0);
      utimesSync(p.at("src/entry.js"), soon, soon);
      expect(await p.why()).toBe(`${join("..", "src", "entry.js")} changed`);
    });

    test("does not run again for what it wrote itself, or for an edit to its output", async () => {
      using p = generator(`
      for (const file of [out, build + "/scratch", src + "/.temporary"]) {
        writeFileSync(file, "x");
        readFileSync(file);
      }
      rmSync(src + "/.temporary");
      fs.closeSync(fs.openSync(src + "/side-effect", "w"));
      readdirSync(build);`);
      await p.run(p.graph(), ["out"]);
      expect(await p.why()).toBeUndefined();
      p.edit("build/out", "by hand");
      expect(await p.why()).toBeUndefined();
      expect(readdirSync(p.at("build")).filter(name => name.endsWith(".d"))).toEqual([]);
    });

    test("runs again for a file of configure's", async () => {
      using p = generator(`writeFileSync(out, readFileSync(build + "/known"));`);
      const graph = (content: string) => p.graph(n => (n.file("known", content), {}));
      graph("1").writeFiles();
      p.edit("build/known", "1", -5);
      await p.run(graph("1"), ["out"]);
      expect(await p.why(graph("1"))).toBeUndefined();
      expect(await p.why(graph("2"))).toBe("known changed");
    });

    test("runs again for what another edge makes", async () => {
      using p = generator(
        `const made = process.argv[2];
       writeFileSync(made ?? out, readFileSync(made ? src + "/in" : build + "/made"));`,
        { "src/in": "1" },
      );
      const graph = () =>
        p.graph(n => {
          const args = quoteArgs([p.at("src/gen.mts"), p.at("build/made")], isWindows);
          n.build({ outputs: ["made"], inputs: [], rule: "codegen", vars: { cwd: p.dir, desc: "made", args } });
          return { orderOnlyInputs: ["made"] };
        });
      await p.run(graph(), ["out"]);
      p.edit("src/in", "2");
      await p.run(graph(), ["out"]);
      expect(p.read("build/out")).toBe("2");
    });

    test("runs again when a file was added to a directory while it ran, and not when one came and went", async () => {
      // The filesystem's clock ticks coarsely: write until it has passed the start.
      const add = `
      readdirSync(src + "/dir");
      writeFileSync(out, readFileSync(src + "/dir/a"));
      do { rmSync(src + "/dir/b", { force: true }); writeFileSync(src + "/dir/b", ""); }
      while (fs.statSync(src + "/dir").mtimeMs <= fs.statSync(out).mtimeMs || fs.statSync(src + "/dir/b").mtimeMs <= fs.statSync(out).mtimeMs);`;
      using added = generator(add, { "src/dir/a": "" });
      using gone = generator(`${add} rmSync(src + "/dir/b");`, { "src/dir/a": "" });
      await Promise.all([added.run(added.graph(), ["out"]), gone.run(gone.graph(), ["out"])]);
      expect([await added.why(), await gone.why()]).toEqual(["a file it read changed while it ran", undefined]);
    });

    test.skipIf(isWindows)("knows the build directory behind a link", async () => {
      using p = generator(
        `writeFileSync(build + "/scratch.mts", "export {};");
       await import(fs.realpathSync(build) + "/scratch.mts");
       writeFileSync(out, "");`,
      );
      renameSync(p.at("build"), p.at("elsewhere"));
      symlinkSync(p.at("elsewhere"), p.at("build"));
      await p.run(p.graph(), ["out"]);
      p.edit("build/scratch.mts", "");
      expect(await p.why()).toBeUndefined();
    });

    test("fails if it does not say what it read", async () => {
      using p = generator(`writeFileSync(out, ""); process.removeAllListeners("exit");`);
      const { output, exitCode } = await p.run(p.graph(), ["out"]);
      expect(output).toContain("the command did not say what it read");
      expect(exitCode).toBe(1);
    });
  },
);

describe.concurrent("a graph that follows from a file it writes", () => {
  /** `exe` is made of the unit that `plan` names, which stands in for it until it is written. */
  function planned(p: ReturnType<typeof project>, more: Parameters<typeof p.graph>[0] = () => {}, plan: string[] = []) {
    const made = { graphs: 0 };
    const again = () => {
      made.graphs++;
      return p.graph((step, n) => {
        step([...plan, "copy-if-changed=manifest=plan"], { outputs: ["plan"], inputs: ["manifest"] });
        n.followsFrom("plan");
        const unit = existsSync(p.at("plan")) ? p.read("plan") : "plan";
        if (unit !== "plan") step([`write=${unit}=${unit}`], { outputs: [unit], orderOnlyInputs: ["plan"] });
        step([`copy=${unit}=exe`], { outputs: ["exe"], inputs: [unit] });
        more(step, n);
      });
    };
    return { again, made };
  }

  test("is made again when the file appeared after it was made, and before the build started", async () => {
    using p = project({ manifest: "a" });
    const { again } = planned(p);
    const first = again();
    writeFileSync(p.at("plan"), "a");
    expect((await p.run(first, ["exe"], { again })).ran).toEqual(["plan", "a", "exe"]);
  });

  test("is made again when something else changed the file, and its command has nothing to do", async () => {
    using p = project({ manifest: "a" });
    const { again } = planned(p);
    await p.run(again(), ["exe"], { again });
    const stale = again();
    p.edit("plan", "b");
    expect((await p.run(stale, ["exe"], { again })).ran).toEqual(["b", "exe"]);
  });

  test("runs once a command whose other outputs it learns of, and once what was queued", async () => {
    using p = project();
    const again = () =>
      p.graph((step, n) => {
        n.followsFrom("stamp");
        const implicitOutputs = existsSync(p.at("stamp")) ? ["stamp", "extra"] : ["stamp"];
        step(["write=lib=x", "write=extra=x", "write=stamp=x"], { outputs: ["lib"], implicitOutputs });
        step(["write=queued=x"], { outputs: ["queued"] });
        n.phony("all", ["lib", "queued", ...implicitOutputs]);
      });
    expect((await p.run(again(), ["all"], { again, jobs: 1 })).ran).toEqual(["lib", "queued"]);
    expect((await p.run(again(), ["all"], { again })).ran).toEqual([]);
  });

  test("leaves to the next build a command it took over whose source was edited", async () => {
    using p = project({ manifest: "a", "lib.rs": "1" });
    const { again } = planned(
      p,
      (step, n) => {
        step(
          [
            "write=meta=x",
            "announce=meta",
            "wait=exe",
            "write-later-than=lib.rs=meta",
            "write=lib=x",
            "depfile=d=lib.rs",
          ],
          { outputs: ["lib", "meta"], earlyOutputs: ["meta"], depfile: "d" },
        );
        step(["write=heard=x"], { outputs: ["heard"], inputs: ["meta"] });
        n.phony("all", ["exe", "heard", "lib"]);
      },
      ["wait=heard"],
    );
    expect((await p.run(again(), ["all"], { again })).ran.sort()).toEqual(["a", "exe", "heard", "lib", "plan"]);
    expect((await p.run(again(), ["lib"], { again })).ran).toEqual(["lib"]);
  });

  test("is not made for ever", async () => {
    using p = project({ plan: "" });
    let graphs = 0;
    const again = () =>
      p.graph((_, n) => {
        // However soon it is written again, its time is another.
        utimesSync(p.at("plan"), 1, 1);
        const echo = `echo ${++graphs} > plan`;
        const vars = { name: "make", cwd: p.dir, desc: "plan", cmd: isWindows ? `cmd /c "${echo}"` : echo };
        n.build({ outputs: ["plan"], inputs: [], rule: "dep_gen", vars });
        n.followsFrom("plan");
      });
    await expect(p.run(again(), ["plan"], { again })).rejects.toThrow("plan change with every configure");
  });

  test("excuses a command whose input it is making again", async () => {
    using p = project({ manifest: "a", src: "1" });
    const { again } = planned(
      p,
      (step, n) => {
        // The second time round, this lets the reader go on, and the reader finds that it must fail.
        const second = existsSync(p.at("plan"));
        step([...(second ? ["write=go=x", "wait=failing", "write=whole=x"] : []), "copy=src=lib"], {
          outputs: ["lib"],
          inputs: ["src"],
        });
        step(["write=reading=x", "wait=go", "note-unless=whole=failing", "copy=lib=reader"], {
          outputs: ["reader"],
          inputs: ["lib"],
        });
        n.phony("all", ["exe", "reader"]);
      },
      ["wait=reading"],
    );
    const { exitCode, output, ran } = await p.run(again(), ["all"], { again });
    expect(output).not.toContain("FAILED");
    expect(ran.filter(name => name === "lib" || name === "reader")).toEqual(["lib", "reader", "lib", "reader"]);
    expect(exitCode).toBe(0);
  });

  test("can follow from a file that only the second graph has", async () => {
    using p = project({ manifest: "a" });
    const { again } = planned(p, (step, n) => {
      if (!existsSync(p.at("plan"))) return n.phony("all", ["exe"]);
      step(["write=second=x"], { outputs: ["second"], orderOnlyInputs: ["plan"] });
      n.followsFrom("second");
      if (!existsSync(p.at("second"))) return n.phony("all", ["exe", "second"]);
      step(["write=last=x"], { outputs: ["last"], inputs: ["second"] });
      n.phony("all", ["exe", "last"]);
    });
    expect((await p.run(again(), ["all"], { again })).ran.sort()).toEqual(["a", "exe", "last", "plan", "second"]);
  });

  test("is made again when the file changed, and only then", async () => {
    using p = project({ manifest: "a" });
    const { again, made } = planned(p);
    expect((await p.run(again(), ["exe"], { again, dryRun: true })).output).toEndWith(
      "this list may not be the one.\n",
    );

    made.graphs = 0;
    expect(await p.run(again(), ["exe"], { again })).toEqual({
      exitCode: 0,
      output: "[1/2] make plan\n[2/3] make a\n[3/3] make exe\n",
      ran: ["plan", "a", "exe"],
    });
    expect(made.graphs).toBe(2);

    p.edit("manifest", "a");
    expect((await p.run(again(), ["exe"], { again })).ran).toEqual(["plan"]);
    expect(made.graphs).toBe(3);

    p.edit("manifest", "bb");
    expect((await p.run(again(), ["exe"], { again })).ran).toEqual(["plan", "bb", "exe"]);
    expect(p.read("exe")).toBe("bb");
  });

  test("has targets that the first one lacks; a target that needs no such file does not bring it about", async () => {
    using p = project({ manifest: "a" });
    const { again } = planned(p, step => step(["write=other=x"], { outputs: ["other"] }));
    expect((await p.run(again(), ["other"], { again })).ran).toEqual(["other"]);
    expect((await p.run(again(), ["a"], { again })).ran).toEqual(["plan", "a"]);
    await expect(p.run(again(), ["nope"], { again })).rejects.toThrow("Unknown target: nope");
  });

  test("takes over the commands that are running, with what they announced before and announce after", async () => {
    using p = project({ manifest: "a" });
    const { again } = planned(
      p,
      (step, n) => {
        step(
          [
            "write=1=x",
            "announce=1",
            "wait=exe",
            "write=2=x",
            "announce=2",
            "wait=reads-2",
            "wait=reads-1",
            "write=3=x",
          ],
          { outputs: ["3", "1", "2"], earlyOutputs: ["1", "2"] },
        );
        step(["write=announced=x"], { outputs: ["announced"], inputs: ["1"] });
        step(["write=reads-1=x"], { outputs: ["reads-1"], inputs: ["1", "exe"] });
        step(["write=reads-2=x"], { outputs: ["reads-2"], inputs: ["2"] });
        step(["write=reads-3=x"], { outputs: ["reads-3"], inputs: ["3"] });
        n.phony("all", ["announced", "reads-1", "reads-2", "reads-3"]);
      },
      ["wait=announced"],
    );
    const { exitCode, output, ran } = await p.run(again(), ["all"], { again });
    expect(ran.sort()).toEqual(["3", "a", "announced", "exe", "plan", "reads-1", "reads-2", "reads-3"]);
    expect(output).toEndWith("[8/8] make reads-3\n");
    expect(exitCode).toBe(0);
    expect((await p.run(again(), ["all"], { again })).ran).toEqual([]);
  });

  test.each([
    ["before", (late: boolean) => [`write=meta=${late}`, "announce=meta", "wait=exe"], "wait=heard"],
    [
      "after",
      (late: boolean) => ["write=started=x", "wait=exe", `write=meta=${late}`, "announce=meta"],
      "wait=started",
    ],
  ])("runs again a running command that it would run another way, whatever it announced %s", async (_, lib, plan) => {
    using p = project({ manifest: "a" });
    const { again } = planned(
      p,
      (step, n) => {
        const late = existsSync(p.at("plan"));
        step([...lib(late), "write=lib=x"], { outputs: ["lib", "meta"], earlyOutputs: ["meta"] });
        step(["write=heard=x"], { outputs: ["heard"], inputs: ["meta"] });
        step(["copy=meta=reader"], { outputs: ["reader"], inputs: ["meta"], orderOnlyInputs: ["plan"] });
        n.phony("all", ["exe", "heard", "reader"]);
      },
      [plan],
    );
    const { exitCode, ran } = await p.run(again(), ["all"], { again });
    expect(ran.filter(name => name === "lib" || name === "reader")).toEqual(["lib", "lib", "reader"]);
    expect(p.read("reader")).toBe("true");
    expect(exitCode).toBe(0);
  });

  test("does not run again what has failed", async () => {
    using p = project({ manifest: "a" });
    const { again } = planned(
      p,
      (step, n) => {
        step(["exit=1"], { outputs: ["bad"] });
        n.phony("all", ["bad", "exe"]);
      },
      ["wait=failed"],
    );
    const write = (text: string) => void (text.includes("FAILED") && writeFileSync(p.at("failed"), ""));
    const { exitCode, ran } = await p.run(again(), ["all"], { again, write, failures: Infinity });
    expect(ran.sort()).toEqual(["a", "bad", "exe", "plan"]);
    expect(exitCode).toBe(1);
  });

  test("comes first, and an error in making it stops the commands that are running", async () => {
    using p = project({ manifest: "a" });
    const { again } = planned(p, (step, n) => {
      step(["write=head=x"], { outputs: ["head"] });
      step(["write=mid=x"], { outputs: ["mid"], inputs: ["head"] });
      step(["wait=never"], { outputs: ["tail"], inputs: ["mid"] });
      step(["wait=never"], { outputs: ["forever"] });
      n.phony("chain", ["tail", "exe"]);
      n.phony("stuck", ["forever", "exe"]);
    });
    const broken = (): Graph => {
      throw new Error("no graph");
    };
    await expect(p.run(again(), ["chain"], { again: broken, jobs: 1 })).rejects.toThrow("no graph");
    expect(p.read("ran")).toBe("plan\n");
    rmSync(p.at("plan"));
    await expect(p.run(again(), ["stuck"], { again: broken })).rejects.toThrow("no graph");
  });
});

describe("BuildLog", () => {
  const ran = (log: BuildLog, output: string, discovered: string[] = []): Ran => ({
    outputs: [log.id(output)],
    command: "c",
    inputs: "i",
    discovered: discovered.map(path => log.id(path)),
    build: log.build,
    start: 0,
    end: 1,
    released: [],
  });
  const summary = (dir: string) => {
    const log = new BuildLog(dir, "write");
    return log.history.map(r => [log.paths[r.outputs[0]!], r.discovered.map(d => log.paths[d]), r.superseded ?? false]);
  };

  test("drops a line that a kill cut short, and goes on after the one before it", () => {
    using dir = tempDir("build-log", {});
    const first = new BuildLog(String(dir), "write");
    first.finished(ran(first, "/a", ["/h"]));
    appendFileSync(first.file, `{"outputs":[0],"comm`);
    const second = new BuildLog(String(dir), "write");
    second.finished(ran(second, "/b"));
    second.started([second.id("/a")]);
    expect(summary(String(dir))).toEqual([
      ["/a", ["/h"], true],
      ["/b", [], false],
    ]);
  });

  test.each([
    ["another version", (text: string) => text.replace("log 1", "log 0")],
    ["a damaged line", (text: string) => text.replace(`"/h"`, `"/h`)],
    ["two writers' tables", (text: string) => text + `"/h"\n`],
    ["a file that is not in the table", (text: string) => text.replace(`"/h"\n`, "")],
    ["a line of another shape", (text: string) => text + "null\n"],
  ])("starts over on %s", (_, damage) => {
    using dir = tempDir("build-log", {});
    const log = new BuildLog(String(dir), "write");
    log.finished(ran(log, "/a", ["/h"]));
    writeFileSync(log.file, damage(readFileSync(log.file, "utf8")));
    expect(summary(String(dir))).toEqual([]);
    expect(readFileSync(log.file, "utf8")).toBe("# bun build log 1\n");
  });

  test("keeps what it has when it cannot be written to, and writes no more", () => {
    using dir = tempDir("build-log", {});
    const log = new BuildLog(String(dir), "write");
    log.finished(ran(log, "/a"));
    renameSync(log.file, `${log.file}.aside`);
    mkdirSync(log.file);
    expect(() => log.finished(ran(log, "/b"))).toThrow();
    rmSync(log.file, { recursive: true });
    renameSync(`${log.file}.aside`, log.file);
    log.finished(ran(log, "/c"));
    expect(summary(String(dir))).toEqual([["/a", [], false]]);
  });

  test("starts over where ninja has built since, and makes ninja start over too", () => {
    using dir = tempDir("build-log", {});
    const log = new BuildLog(String(dir), "write");
    log.finished(ran(log, "/a"));
    writeFileSync(join(String(dir), ".ninja_log"), "");
    expect(new BuildLog(String(dir), "read").history).toEqual([]);
    expect(readdirSync(String(dir)).sort()).toEqual([".build-log", ".ninja_log"]);
    expect(summary(String(dir))).toEqual([]);
    expect(existsSync(join(String(dir), ".ninja_log"))).toBe(false);
  });

  test("is left as it is by a reader", () => {
    using dir = tempDir("build-log", {});
    const first = new BuildLog(String(dir), "write");
    first.finished(ran(first, "/a"));
    appendFileSync(first.file, `{"outp`);
    const before = readFileSync(first.file, "utf8");
    const log = new BuildLog(String(dir), "read");
    log.started([log.id("/a")]);
    expect(readFileSync(log.file, "utf8")).toBe(before);
  });

  test("is rewritten with the last run of what is still on disk", () => {
    using dir = tempDir("build-log", { kept: "", interrupted: "" });
    const [kept, interrupted] = [join(String(dir), "kept"), join(String(dir), "interrupted")];
    const log = new BuildLog(String(dir), "write");
    log.finished(ran(log, join(String(dir), "deleted"), ["/only-it-read.h"]));
    log.finished(ran(log, interrupted));
    log.started([log.id(interrupted)]);
    for (let i = 0; i <= 500; i++) log.finished({ ...ran(log, kept, [`/${i}.h`]), released: [[log.id(kept), 1]] });

    const expected = [
      [interrupted, [], true],
      [kept, ["/500.h"], false],
    ];
    expect(summary(String(dir))).toEqual(expected);
    expect(summary(String(dir))).toEqual(expected);
    const read = new BuildLog(String(dir), "read");
    expect(read.paths).toEqual([interrupted, kept, "/500.h"]);
    expect(read.writerOf(read.id(kept))!.released).toEqual([[1, 1]]);
  });
});

describe.concurrent("lockBuildDir", () => {
  const turns = (dir: string) =>
    Object.fromEntries(
      readdirSync(join(dir, ".build-lock")).map(turn => [turn, readFileSync(join(dir, ".build-lock", turn), "utf8")]),
    );
  const [me, other] = [String(process.pid), String(process.ppid)];

  async function holderOf(dir: string) {
    const holder = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `import { lockBuildDir } from ${JSON.stringify(join(scripts, "lock.ts"))};
         await lockBuildDir(${JSON.stringify(dir)}, () => {});
         console.log("locked");
         await Bun.stdin.text();`,
      ],
      env: bunEnv,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    await holder.stdout.getReader().read();
    return holder;
  }

  test("waits for the process that has the directory, and takes it from one that was killed", async () => {
    using dir = tempDir("build-lock", {});
    await using holder = await holderOf(String(dir));
    const told: string[] = [];
    const unlock = await lockBuildDir(String(dir), message => {
      told.push(message);
      holder.kill("SIGKILL");
    });
    expect(told).toEqual([expect.stringContaining(`waiting for process ${holder.pid}, `)]);
    expect(turns(String(dir))).toEqual({ 2: me });
    unlock();
    expect(turns(String(dir))).toEqual({ 2: "over" });
  });

  test.skipIf(isWindows)("waits for a process that is suspended", async () => {
    using dir = tempDir("build-lock", {});
    await using holder = await holderOf(String(dir));
    holder.kill("SIGSTOP");
    let polls = 0;
    const times = {
      poll: 1,
      touch: 0,
      // From the tenth look on, by when the signal has long been delivered.
      get abandoned() {
        if (++polls === 40) holder.kill("SIGKILL");
        return polls < 10 ? Infinity : 3;
      },
    };
    (await lockBuildDir(String(dir), () => {}, times))();
    expect(polls).toBeGreaterThanOrEqual(40);
  });

  test.skipIf(isWindows)("does not wait for a process that has exited and not been waited for", async () => {
    using dir = tempDir("build-lock", {});
    await using parent = Bun.spawn({ cmd: ["sh", "-c", "true & echo $!; exec cat"], stdin: "pipe", stdout: "pipe" });
    const { value } = await parent.stdout.getReader().read();
    mkdirSync(join(String(dir), ".build-lock"));
    writeFileSync(join(String(dir), ".build-lock", "1"), Buffer.from(value!).toString().trim());
    (await lockBuildDir(String(dir), () => {}, { poll: 1, touch: 0, abandoned: Infinity }))();
    expect(turns(String(dir))).toEqual({ 2: "over" });
  });

  test("goes on when the directory is deleted while it waits", async () => {
    using dir = tempDir("build-lock", { "build/.build-lock/1": other });
    const build = join(String(dir), "build");
    (await lockBuildDir(build, () => setImmediate(() => rmSync(build, { recursive: true }))))();
    expect(turns(build)).toEqual({ 1: "over" });
  });

  test("says which directory it could not lock", async () => {
    using dir = tempDir("build-lock", { file: "" });
    await expect(lockBuildDir(join(String(dir), "file", "build"), () => {})).rejects.toThrow("could not lock");
    symlinkSync(join(String(dir), "unmounted"), join(String(dir), "link"), "junction");
    await expect(lockBuildDir(join(String(dir), "link", "build"), () => {})).rejects.toThrow("could not lock");
  });

  test("takes a turn that nobody touches, whatever process has its pid now", async () => {
    using dir = tempDir("build-lock", { ".build-lock/1": other });
    const unlock = await lockBuildDir(String(dir), () => {}, { poll: 1, touch: 0, abandoned: 3 });
    expect(turns(String(dir))).toEqual({ 2: me });
    unlock();
  });

  test("leaves a turn that is touched", async () => {
    using dir = tempDir("build-lock", { ".build-lock/1": other });
    let polls = 0;
    const times = {
      poll: 1,
      touch: 1000,
      // Read between one look at the file and the next.
      get abandoned() {
        if (++polls < 20) utimesSync(join(String(dir), ".build-lock", "1"), polls, polls);
        return 3;
      },
    };
    (await lockBuildDir(String(dir), () => {}, times))();
    expect(polls).toBeGreaterThanOrEqual(20);
  });

  test.each([
    ["the next turn", 2],
    ["a turn after the next", 3],
  ])("waits again when someone else has taken %s in the meantime", async (_, taken) => {
    using dir = tempDir("build-lock", { ".build-lock/1": other });
    const path = join(String(dir), ".build-lock", String(taken));
    let looks = 0;
    const times = {
      poll: 1,
      touch: 1000,
      // The last thing read before the turn is called over.
      get abandoned() {
        writeFileSync(path, ++looks === 1 ? other : "over");
        return looks === 1 ? -1 : Infinity;
      },
    };
    const unlock = await lockBuildDir(String(dir), () => {}, times);
    expect({ looks, turns: turns(String(dir)) }).toEqual({ looks: 2, turns: { [taken + 1]: me } });
    unlock();
  });

  test("touches its own while the thread is busy", async () => {
    using dir = tempDir("build-lock", {});
    const path = join(String(dir), ".build-lock", "1");
    const unlock = await lockBuildDir(String(dir), () => {}, { poll: 1, touch: 1, abandoned: 3 });
    utimesSync(path, 1, 1);
    const giveUp = performance.now() + 30_000;
    while (statSync(path).mtimeMs === 1000 && performance.now() < giveUp) Bun.sleepSync(1);
    expect(statSync(path).mtimeMs).not.toBe(1000);
    unlock();
  });
});

describe("Graph", () => {
  test("a variable's value is not expanded again, and a path is quoted for the shell", () => {
    using dir = tempDir("build-graph", {});
    const n = new Graph({ buildDir: String(dir) });
    n.rule("cc", { command: "cc $cflags $in -o $out.tmp $$(nproc)", description: "cc $out", depfile: "$out.d" });
    n.build({ outputs: ["a b.o"], rule: "cc", inputs: [join(String(dir), "a.c")], vars: { cflags: "-D$out$$" } });
    const edge = n.target("a b.o");
    expect(n.command(edge)).toBe(`cc -D$out$$ a.c -o ${isWindows ? `"a b.o"` : `'a b.o'`}.tmp $(nproc)`);
    expect(n.description(edge)).toBe("cc a b.o");
    expect(edge.depfile).toBe(join(String(dir), "a b.o.d"));
  });

  test("unquote() undoes the quoting of a response file", () => {
    for (const path of ["plain/a.o", "a b", "M\u00fcller/RUNNER~1", `it's "so"`]) {
      expect(unquote(quote(path, true))).toBe(path);
    }
  });

  test("refuses two writers of a file, and rules whose text disagrees with the table of variables", () => {
    const n = new Graph({ buildDir: import.meta.dirname });
    n.phony("x", []);
    expect(() => n.phony(join(import.meta.dirname, "x"), [])).toThrow("Duplicate build output");
    expect(() => n.rule("ar", { command: "ar $flags", description: "" })).toThrow("uses $flags");
    expect(() => n.rule("cc", { command: "cc", description: "" })).toThrow(`lists "cflags"`);
  });

  test("-t", () => {
    using p = project({ src: "" });
    const n = p.graph((step, n) => {
      step([], { outputs: ["exe"], inputs: ["a.o"], orderOnlyInputs: ["gen"], validations: ["ok"] });
      step([], { outputs: ["a.o"], implicitOutputs: ["obj/b.o"], inputs: ["src"] });
      step([], { outputs: ["gen"] });
      step([], { outputs: ["ok"], inputs: ["exe"] });
      n.phony("all", ["exe"]);
    });
    const named = "exe: dep_gen\na.o: dep_gen\ngen: dep_gen\nok: dep_gen\nall: phony\n";
    expect(inspector(["targets"])(n)).toBe(named);
    expect(inspector(["targets", "all"])(n)).toContain(`${join("obj", "b.o")}: dep_gen\n`);
    expect(() => inspector(["query"])(n)).toThrow("-t query takes paths");
    expect(() => inspector(["deps"])(n)).toThrow("-t deps takes paths");
    expect(inspector(["query", "exe", "src"])(n)).toMatchInlineSnapshot(`
      "exe:
        input: dep_gen
          a.o
          order-only gen
          validation ok
        outputs:
          ok
          all
      src:
        outputs:
          a.o
      "
    `);
    const commands = (...outs: string[]) => outs.map(out => n.commandLine(n.target(out)) + "\n").join("");
    expect(inspector(["commands", "gen"])(n)).toBe(commands("gen"));
    n.phony("more", ["all", "gen", "src"]);
    expect(inspector(["commands", "more"])(n)).toBe(commands("gen", "exe"));
    expect(inspector(["commands"])(n)).toBe(commands("exe", "a.o", "gen", "ok"));
    expect(() => inspector(["browse"])).toThrow("Unknown tool: -t browse");
  });
});
