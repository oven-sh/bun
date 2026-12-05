/**
 * What runs the build graph (scripts/build/execute.ts, with build-log.ts, depfile.ts, progress.ts, oven.ts,
 * lock.ts and inspect.ts), on graphs of a few small commands. Each command is `step.ts`, which does what its arguments say and
 * notes in `ran` that it started. Commands that have to overlap wait for each other's files, never for time.
 */
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { getPriority } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { BuildLog, type Ran } from "../../scripts/build/build-log.ts";
import { parseDepfile } from "../../scripts/build/depfile.ts";
import { build, type BuildOptions, splitWindowsCommand } from "../../scripts/build/execute.ts";
import { type BuildNode, EARLY_OUTPUT, Graph, type Rule } from "../../scripts/build/graph.ts";
import { inspect } from "../../scripts/build/inspect.ts";
import { lockBuildDir } from "../../scripts/build/lock.ts";
import { Oven } from "../../scripts/build/oven.ts";
import { type Command, Progress, type ProgressOptions } from "../../scripts/build/progress.ts";
import { quoteArgs } from "../../scripts/build/shell.ts";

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
  else if (verb === "wait") while (!existsSync(a)) Bun.sleepSync(2);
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
  return { dir: String(dir), at, graph, run, read, edit, [Symbol.dispose]: () => dir[Symbol.dispose]() };
}

const command = (description: string, rest: Partial<Command> = {}): Command => ({
  rule: "cxx",
  lasted: undefined,
  chain: 0,
  description,
  commandLine: description,
  ...rest,
});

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
    expect((await p.run(good, ["out"])).ran).toEqual(["out"]);
    expect(p.read("out")).toBe("good");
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
    expect(inspect(n, ["deps", "a.o"])).toBe(`a.o:\n    ${p.at("a.h")}\n`);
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

  test("/showIncludes: is taken out of the output, without the toolchain's headers", async () => {
    using p = project({ "a.h": "1" }, { showIncludes: true });
    const n = p.graph(step =>
      step(
        [
          "write=a.obj=x",
          "stdout=Note: including file:   a.h",
          "stdout=Note: including file: C:/Program Files/LLVM/stddef.h",
          "stderr=a warning",
        ],
        { outputs: ["a.obj"] },
      ),
    );
    expect((await p.run(n, ["a.obj"])).output).toBe("[1/1] make a.obj\na warning\n");
    expect((await p.run(n, ["a.obj"])).ran).toEqual([]);
    p.edit("a.h", "2", -3600);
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
    expect(p.read("checked.rsp")).toBe(isWindows ? `a\n"b c"` : `a\n'b c'`);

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
    const [slow, quick, warns] = ["slow", "quick", "warns"].map(name => command(name));
    progress.total = 3;
    progress.started(slow, false);
    progress.started(quick, false);
    progress.finished(quick, false, "");
    progress.started(warns, false);
    progress.finished(warns, false, "a warning\n");
    progress.finished(slow, false, "");
    progress.end(true);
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
    const n = p.graph(step => step(["stderr=half way", "exit=130"], { outputs: ["out"] }));
    expect(await p.run(n, ["out"])).toMatchObject({
      exitCode: 130,
      output: "stopped: make out\nhalf way\nbuild stopped: interrupted by SIGINT.\n",
    });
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
    expect(shown).toBe("[0/3] make plan\n[1/3] make warns\na warning\n");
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

// Not concurrent: under a debug build a frame takes long enough to starve the tests beside it.
describe("Oven", () => {
  const END_OF_FRAME = "\x1b[?2026l";

  /** What a terminal of any height shows after `written`. */
  function shown(written: string): string[] {
    const lines = [""];
    let [x, y] = [0, 0];
    for (const [token, n, verb] of written.matchAll(/\x1b\[([?\d;]*)([a-zA-Z])|\r|\n|[^\x1b\r\n]+/g)) {
      if (token === "\r") x = 0;
      else if (token === "\n") {
        x = 0;
        lines[++y] ??= "";
      } else if (verb === "A") y -= Number(n);
      else if (verb === "K" || verb === "J") {
        lines[y] = lines[y].slice(0, x);
        if (verb === "J") lines.length = y + 1;
      } else if (verb === undefined) {
        lines[y] = lines[y].slice(0, x) + token + lines[y].slice(x + token.length);
        x += token.length;
      }
    }
    return lines;
  }

  function oven(p: ReturnType<typeof project>, size = { columns: 100, rows: 30 }, now?: () => number) {
    const it = {
      written: "",
      progress: new Oven({
        write: text => {
          it.written += text;
          if (text.endsWith(END_OF_FRAME)) writeFileSync(p.at("drawn"), "");
        },
        terminal: { columns: () => size.columns, rows: () => size.rows },
        color: true,
        quiet: false,
        verbose: false,
        failedCommandLines: false,
        title: "loaf",
        subtitle: "rye",
        jobs: 40,
        logPath: p.at("log"),
        env: {},
        ...(now && { now }),
      }),
    };
    return it;
  }
  const outside = (lines: string[]) => lines.filter(line => !/^[╭│├╰]|^$/.test(line));

  test("is drawn while commands run, and leaves one card behind", async () => {
    using p = project();
    const n = p.graph(step => step(["wait=drawn", "stdout=chatter", "write=out=x"], { outputs: ["out"] }));
    const it = oven(p);
    expect(await p.run(n, ["out"], { progress: it.progress, explain: true })).toMatchObject({ exitCode: 0 });

    const firstFrame = shown(it.written.slice(0, it.written.indexOf(END_OF_FRAME)));
    expect(firstFrame.join("\n")).toContain("0/1 · first bake");
    const lines = shown(it.written);
    expect(lines.filter(line => line.startsWith("╭"))).toHaveLength(1);
    expect(lines.join("\n")).toContain("ding! loaf is ready");
    expect(outside(lines)).toEqual([
      "explain: make out: it has not run in this build directory",
      `what the commands printed: ${p.at("log")}`,
    ]);
    expect(p.read("log")).toBe("── make out\nchatter\n");
    expect(it.written.match(/\x1b\[\?25[hl]/g)!.at(-1)).toBe("\x1b[?25h");
    expect(it.written.match(/\x1b\[\?7[hl]/g)!.at(-1)).toBe("\x1b[?7h");
  });

  test("stays cold when there is nothing to do", async () => {
    using p = project();
    const n = p.graph(step => step(["write=out=x"], { outputs: ["out"] }));
    await p.run(n, ["out"]);
    const it = oven(p);
    await p.run(n, ["out"], { progress: it.progress });
    expect(it.written).toBe("no work to do.\n");
  });

  test("prints what a failed command said under the card, with what it streamed", async () => {
    using p = project({}, { stream: { name: "$name" } });
    const n = p.graph(step => step(["stdout=fetching", "wait=drawn", "exit=7"], { outputs: ["out"] }));
    const it = oven(p);
    expect(await p.run(n, ["out"], { progress: it.progress })).toMatchObject({ exitCode: 7 });
    const lines = shown(it.written);
    expect(lines.join("\n")).toContain("burnt at");
    expect(lines.slice(lines.findLastIndex(line => line.startsWith("╰")) + 1)).toEqual([
      "",
      " FAILED  make out",
      "out (exit code 7)",
      "[make] fetching",
      `what the commands printed: ${p.at("log")}`,
      "build stopped: a command failed.",
      "",
    ]);
  });

  test("does not call an interrupted build ready", async () => {
    using p = project();
    const n = p.graph(step => step(["exit=130"], { outputs: ["out"] }));
    const it = oven(p);
    expect(await p.run(n, ["out"], { progress: it.progress })).toMatchObject({ exitCode: 130 });
    expect(shown(it.written).join("\n")).toContain("out early at");
  });

  test("does not call a target that does not exist ready", async () => {
    using p = project();
    const graph = () =>
      p.graph((step, n) => {
        step(["write=plan=x"], { outputs: ["plan"] });
        n.followsFrom("plan");
      });
    const it = oven(p);
    await expect(p.run(graph(), ["typo"], { progress: it.progress, again: graph })).rejects.toThrow("typo");
    expect(shown(it.written).join("\n")).toContain("out early at");
  });

  test("shows the last thing a command that is still running said", () => {
    using p = project();
    let now = 0;
    const it = oven(p, undefined, () => now);
    const plan = command("cargo plan", { rule: "rust_plan", chain: undefined });
    it.progress.expect(plan, 1);
    it.progress.started(plan);
    it.progress.overheard(plan, "    Blocking waiting for file lock");
    now = 60_000;
    it.progress["draw"]();
    const frame = shown(it.written).join("\n");
    it.progress.abandoned(plan, false, "    Blocking waiting for file lock\n");
    it.progress.end(false);
    expect(frame).toContain("0/1 · planning");
    expect(frame).toContain("Blocking waiting for file lock");
    expect(p.read("log")).toBe("── cargo plan\n    Blocking waiting for file lock\n");
  });

  test("prints what it cannot log", async () => {
    using p = project({ "log/is-a-directory": "" });
    const n = p.graph(step => step(["stderr=chatter", "write=out=x"], { outputs: ["out"] }));
    const it = oven(p);
    expect(await p.run(n, ["out"], { progress: it.progress })).toMatchObject({ exitCode: 0 });
    expect(outside(shown(it.written))).toEqual(["── make out", "chatter"]);
  });

  test("keeps the terminal, and counts the graph that follows", async () => {
    using p = project();
    const graph = () =>
      p.graph((step, n) => {
        step(["stdout=planned", "write=plan=x"], { outputs: ["plan"], pool: "console" });
        n.followsFrom("plan");
        step(["write=always=x"], { outputs: ["always"], orderOnlyInputs: ["plan"] });
        if (existsSync(p.at("plan"))) step(["write=then=x"], { outputs: ["then"] });
        n.default(existsSync(p.at("plan")) ? ["always", "then"] : ["always"]);
      });
    const it = oven(p);
    await p.run(graph(), [], { progress: it.progress, again: graph });
    expect(shown(it.written).join("\n")).toMatch(/✓ deps +━+ +3\/3/);
    expect(p.read("log")).toBe("── make plan\nplanned\n");
  });

  test("prints a warning once, and only the first few of a sort", () => {
    using p = project();
    const it = oven(p);
    const unused = (line: number) => `a.h:${line}:1: warning: x is not used [-Wunused]\n  int x;\n`;
    const outputs = [
      `In file included from a.cpp:1:\n${unused(1)}1 warning generated.\n`,
      `${unused(1)}${unused(2)}${unused(3)}${unused(4)}b.h(5,6): warning: shadows [-Wshadow]\n`,
      "warning: unused variable: `a`\n --> a.rs:1:1\nwarning: unused variable: `b`\n --> a.rs:2:1\n",
      unused(1) + `  7 | puts("a warning: x");\n`,
      "installing\nwarn: incorrect peer\n",
    ];
    outputs.forEach((output, i) => {
      const compile = command(`cxx ${i}`);
      it.progress.expect(compile, 1);
      it.progress.started(compile);
      it.progress.finished(compile, false, output);
    });
    it.progress.end(true);
    expect(outside(shown(it.written))).toEqual([
      "▲ cxx 0",
      "a.h:1:1: warning: x is not used [-Wunused]",
      "  int x;",
      "▲ cxx 1",
      "a.h:2:1: warning: x is not used [-Wunused]",
      "  int x;",
      "a.h:3:1: warning: x is not used [-Wunused]",
      "  int x;",
      "b.h(5,6): warning: shadows [-Wshadow]",
      "▲ cxx 2",
      "warning: unused variable: `a`",
      " --> a.rs:1:1",
      "warning: unused variable: `b`",
      " --> a.rs:2:1",
      "▲ cxx 4",
      "warn: incorrect peer",
      "▲     6 × -Wunused",
      "▲     2 × unused variable:",
      "▲     1 × -Wshadow",
      "▲     1 × incorrect peer",
      `what the commands printed: ${p.at("log")}`,
    ]);
    expect(p.read("log")).toBe(outputs.map((output, i) => `── cxx ${i}\n${output}`).join(""));
  });

  test("fits the terminal", () => {
    using p = project();
    const size = { columns: 0, rows: 0 };
    let now = 0;
    const it = oven(p, size, () => now);
    for (let i = 0; i < 40; i++) {
      const wide = command(`cxx obj/${"⚡ long/".repeat(i)}${"name".repeat(i)}.cpp.o`, { lasted: i * 100, chain: i });
      it.progress.expect(wide, 1);
      it.progress.started(wide);
    }
    const overflows: string[] = [];
    for (size.columns of [2, 44, 45, 77, 300]) {
      for (size.rows of [2, 10, 22, 90]) {
        now += 1000;
        it.written = "";
        it.progress["draw"]();
        const lines = shown(it.written);
        const widest = Math.max(...lines.map(line => Bun.stringWidth(line)));
        if (widest >= size.columns || lines.length > size.rows) overflows.push(`${size.columns}x${size.rows}`);
      }
    }
    it.progress.end(true);
    expect(overflows).toEqual([]);
  });

  test("estimates by the longest chain, once the commands have run before", () => {
    using p = project();
    let now = 0;
    const it = oven(p, undefined, () => now);
    const crate = command("rustc a", { rule: "rust_rustc", lasted: 10_000, chain: 65_000 });
    it.progress.expect(crate, 1);
    it.progress.expect(command("link", { rule: "link", lasted: 55_000 }), 1);
    it.progress.started(crate);
    now = 5000;
    it.progress["draw"]();
    it.progress.end(true);
    expect(stripVTControlCharacters(it.written)).toContain("0/2 · ~1:00 left");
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
  ])("starts over on %s", (_, damage) => {
    using dir = tempDir("build-log", {});
    const log = new BuildLog(String(dir), "write");
    log.finished(ran(log, "/a", ["/h"]));
    writeFileSync(log.file, damage(readFileSync(log.file, "utf8")));
    expect(summary(String(dir))).toEqual([]);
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
    for (let i = 0; i <= 500; i++) log.finished(ran(log, kept, [`/${i}.h`]));

    const expected = [
      [interrupted, [], true],
      [kept, ["/500.h"], false],
    ];
    expect(summary(String(dir))).toEqual(expected);
    expect(summary(String(dir))).toEqual(expected);
    expect(new BuildLog(String(dir), "write").paths).toEqual([interrupted, kept, "/500.h"]);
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

  test("takes a turn that nobody touches, whatever process has its pid now", async () => {
    using dir = tempDir("build-lock", { ".build-lock/1": other });
    const unlock = await lockBuildDir(String(dir), () => {}, { poll: 1, touch: 1000, abandoned: 3 });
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
      step([], { outputs: ["a.o"], inputs: ["src"] });
      step([], { outputs: ["gen"] });
      step([], { outputs: ["ok"], inputs: ["exe"] });
      n.phony("all", ["exe"]);
    });
    expect(inspect(n, ["targets"])).toBe("all: phony\n");
    expect(inspect(n, ["query", "exe", "src"])).toMatchInlineSnapshot(`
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
    expect(inspect(n, ["commands", "gen"])).toBe(commands("gen"));
    n.phony("more", ["all", "gen", "src"]);
    expect(inspect(n, ["commands", "more"])).toBe(commands("gen", "exe"));
    expect(inspect(n, ["commands"])).toBe(commands("exe", "a.o", "gen", "ok"));
    expect(() => inspect(n, ["browse"])).toThrow("Unknown tool: -t browse");
  });
});
