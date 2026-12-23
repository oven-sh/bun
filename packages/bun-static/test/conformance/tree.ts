// Builds and runs tests with one checkout, or with plain Bun.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { entryOf, TESTS, type Program } from "./prepare";
import { BUN, launch, Slots, type Launch, type Order, type Script } from "./sandbox";

/** A build takes far longer than a test, so scripts share one. */
const BATCH = 40;
const slots = new Slots(Math.ceil(navigator.hardwareConcurrency / 2));

export function batchesOf(programs: Program[]) {
  const groups = Map.groupBy(programs, p =>
    p.needsDisk && p.resolves ? p.key : [p.isModule, p.needsDisk, p.usesLoader, p.execArgv].join(),
  );
  return [...groups.values()].flatMap(all =>
    Array.from({ length: Math.ceil(all.length / BATCH) }, (_, n) => all.slice(n * BATCH, (n + 1) * BATCH)),
  );
}

/** As the compiler of a tree, this stands for bun compile. */
export const AOT = "aot";

export class Tree {
  #compiler?: Promise<string>;
  /** Without "compiler", which is the directory of this package, nothing is compiled. */
  constructor(
    public directory: string,
    public bun: string,
    private compiler?: string,
    private flags: string[] = [],
  ) {
    mkdirSync(directory);
  }

  /** Returns its complaint, if it fails. */
  async #tool(args: string[], cwd = this.directory, variables = {}) {
    const env = { ...process.env, ...variables };
    const proc = Bun.spawn([this.bun, ...args], { env, cwd, stdout: "ignore", stderr: "pipe", timeout: 600_000 });
    const text = await proc.stderr.text();
    if (await proc.exited) return text || "timed out";
  }
  async #compileCompiler() {
    const directory = join(this.directory, "compiler");
    const code = "await Promise.all(await require(process.argv[1]).startCompilerIn(process.argv[2]))";
    const error = await this.#tool(["-e", code, join(this.compiler!, "src/bootstrap.ts"), directory]);
    if (error) throw new Error(error);
    return directory;
  }
  async #compile(entry: string, outfile: string, { needsDisk, execArgv = [] }: Program) {
    const isStatic = this.compiler !== AOT;
    const args = isStatic
      ? [join(this.compiler!, "cli.ts"), entry, "-o", outfile]
      : ["compile", entry, "--outfile", outfile, "--no-script", "--define=process.env.NODE_ENV=process.env.NODE_ENV"];
    if (needsDisk && !this.flags.includes("--no-aot")) args.push(`--${isStatic ? "" : "aot-"}allow-code-from-disk`);
    for (const option of execArgv) args.push(`--${isStatic ? "" : "compile-"}exec-argv=${option}`);
    const BUN_STATIC_COMPILER = isStatic ? await (this.#compiler ??= this.#compileCompiler()) : undefined;
    using _ = await slots.take();
    return await this.#tool([...args, ...this.flags], dirname(entry), { BUN_STATIC_COMPILER });
  }
  /** Returns the command for each program, or why there is none. */
  async build(programs: Program[], parent: string): Promise<(string[] | string)[]> {
    const directory = mkdtempSync(`${parent}/`);
    const [entry, outfile] = [programs[0].isModule ? "main.mjs" : "main.cjs", "test"].map(name =>
      join(directory, name),
    );
    writeFileSync(entry, entryOf(programs));
    if (!this.compiler) return programs.map(({ execArgv = [] }) => [this.bun, "--no-install", ...execArgv, entry]);
    const error = await this.#compile(entry, outfile, programs[0]);
    if (!error || programs.length === 1) return programs.map(() => error ?? [outfile]);
    const half = programs.length >> 1;
    const halves = [programs.slice(0, half), programs.slice(half)];
    return (await Promise.all(halves.map(some => this.build(some, parent)))).flat();
  }
}

export interface Outcome {
  error?: string;
  /** Whether it started before the test, or in it. */
  engine?: "load" | "test";
  ms: number;
}
export interface Details extends Outcome {
  output: string;
  /** From stand-ins/suites.cjs. */
  name?: string;
  tests?: [id: string, name: string][];
  snapshots?: string[];
  /** Those of the children, by their keys. */
  scripts?: Record<string, Script>;
}
export type RunOptions = Pick<Order, "test" | "startsEngine"> &
  Pick<Launch, "limit" | "stats"> & { children?: "recorded" | "compiled" };

/** The executables of some tests and of their children, which are built when they are first needed. */
export class Executables {
  #directory: string;
  #commands?: Promise<(string[] | string)[]>;
  #children?: Promise<unknown>;
  constructor(
    private tree: Tree,
    private programs: Program[],
    private children: Program[] = [],
  ) {
    this.#directory = mkdtempSync(`${tree.directory}/`);
    for (const name of ["recorded", "compiled"]) mkdirSync(join(this.#directory, name));
  }
  [Symbol.dispose]() {
    if (!process.env.KEEP) rmSync(this.#directory, { recursive: true, force: true });
  }

  async #buildChildren(batch: Program[]) {
    for (const [n, command] of (await this.tree.build(batch, this.#directory)).entries()) {
      const line =
        typeof command === "string"
          ? "echo the child was not built >&2; exit 95"
          : `exec ${command.map(Bun.$.escape).join(" ")} "$@"`;
      writeFileSync(join(this.#directory, "compiled", batch[n].key), `#!/bin/sh\n${line}\n`, { mode: 0o755 });
    }
  }
  async run(program: Program, { test, startsEngine, children, ...rest }: RunOptions): Promise<Details> {
    const { key } = program;
    this.#commands ??= this.tree.build(this.programs, this.#directory);
    if (children === "compiled")
      await (this.#children ??= Promise.all(batchesOf(this.children).map(batch => this.#buildChildren(batch))));
    const command = (await this.#commands)[this.programs.indexOf(program)];
    if (typeof command === "string") return { error: `build: ${command.trim().slice(-400)}`, output: command, ms: 0 };

    const order = { key, argv: [BUN, join(TESTS, key)], test, startsEngine, drains: !key.includes(".test.") };
    const { exitCode, killed, ...seen } = await launch({
      ...rest,
      command,
      order,
      bun: this.tree.bun,
      children: children && join(this.#directory, children),
    });
    const details: Details = {
      ...seen,
      output: `${command.join(" ")} --order '${JSON.stringify(order)}'\n${seen.output}`,
    };
    for (const [, facts] of seen.output.matchAll(/^conformance: ([^\n]*)\n|starting the engine$/gm))
      if (facts) Object.assign(details, JSON.parse(facts));
      else details.engine ??= program.declaresTests && details.name === undefined ? "load" : "test";
    if (exitCode || (program.declaresTests && !details.snapshots))
      details.error ??= killed ?? `exit code ${exitCode}: ${gistOf(seen.output)}`;
    return details;
  }
}

function gistOf(output: string) {
  const noise = /^(conformance: |starting the engine|collections: |Bun v| *(at |\d+ \||\^|$))/;
  const lines = output
    .slice(-20_000)
    .split("\n")
    .filter(line => !noise.test(line));
  const first = lines.findIndex(line => /^(\w*[eE]rror\b|fatal|panic|Mismatched)/.test(line));
  return lines
    .slice(first < 0 ? -5 : first)
    .join(" ")
    .replace(/\s+/g, " ")
    .slice(0, 400);
}
