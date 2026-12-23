/**
 * The build graph: every command of the build, the files it reads and the files it writes.
 *
 * Everything else (compile, link, codegen, fetches) is a constructor that adds edges to it. It lives in memory:
 * configure makes it on every run and execute.ts runs it.
 */

import { hash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { BuildError, assert } from "./error.ts";
import { writeIfChanged } from "./fs.ts";
import { quote } from "./shell.ts";

/**
 * Every rule of the build, by the module that registers it, with the `$variables` its text uses (command,
 * description, directory, depfile, stream name). An edge names one of these rules (or `phony`) and binds exactly its
 * variables, so a misspelled rule or a missing variable is a type error on every host, not an empty string in a
 * command on the one platform that emits the edge. A rule's variables are the same in every configuration: text
 * that needs other variables is another rule (`pch` / `pch_msvc`, `strip` / `copy_exe`).
 *
 * The table cannot drift from the rules: `Graph.rule()` checks a rule's text against its entry.
 */
const ruleVars = {
  // bun.ts
  binary_verify: ["spec"],
  copy_exe: [],
  dsymutil: [],
  duplicate_symbols: [],
  rc: [],
  shim_verify: ["spec"],
  smoke_test: [],
  strip: ["stripflags"],
  stripped_verify: ["spec"],
  // codegen.ts
  bun_install: ["dir"],
  codegen: ["cwd", "args", "desc"],
  codegen_bun: ["cwd", "args", "desc"],
  esbuild: ["cwd", "args", "desc"],
  npm_install: ["dir"],
  // compile.ts
  ar: [],
  cc: ["cflags"],
  cxx: ["cxxflags"],
  cxx_pch: ["cxxflags", "pch_file", "pch_header"],
  cxx_pch_chained: ["cxxflags", "pch_file", "pch_header", "pch_bases"],
  link: ["ldflags", "lazy"],
  link_trimmable: ["ldflags", "lazy"],
  nasm: ["nasmflags"],
  pch: ["cxxflags", "pch_header"],
  pch_chained: ["cxxflags", "pch_header"],
  pch_checksum: [],
  pch_msvc: ["cxxflags", "pch_header", "pch_stub_obj"],
  // rust/emit.ts
  rust_build_script: ["manifest", "crate"],
  rust_generated_inputs: [],
  rust_plan: ["planinput", "plan"],
  rust_rustc: ["manifest", "crate", "what"],
  // shims.ts
  host_tool_cc: [],
  // source.ts
  dep_check_defined: ["name", "symbols"],
  dep_check_undefined: ["name", "nm", "symbols"],
  dep_codegen: ["name", "cwd", "tool", "args"],
  dep_fetch: ["name", "repo", "commit", "sha256", "dest", "cache", "patches"],
  dep_fetch_prebuilt: ["name", "url", "dest", "identity", "pin", "rm_paths"],
  dep_gen: ["name", "cwd", "desc", "cmd"],
  dep_gen_bun: ["name", "cwd", "desc", "cmd"],
  dep_host_cc: ["flags"],
} as const satisfies Record<string, readonly string[]>;

export type RuleName = keyof typeof ruleVars;
/** The `vars` of an edge of rule `R`. */
type RuleVars<R extends RuleName> = { [K in (typeof ruleVars)[R][number]]: string };

/** Every job pool. `console` runs one command at a time, and gives it the terminal when there is one. */
export type PoolName = "bun_install" | "compile" | "console" | "dep";

/** A command template. `$in` and `$out` are the edge's explicit inputs and outputs, `$$` is a dollar. */
export interface Rule {
  /** Run by `/bin/sh -c`. On a Windows host there is no shell: a rule that wants one says `cmd /c "…"`. */
  command: string;
  /** What the build prints for the edge. */
  description: string;
  /** Where the command runs, when not in the build directory, which `$in` and `$out` stay relative to. */
  cwd?: string;
  env?: Record<string, string>;
  /** The Makefile-style list of the files it read that the command writes. */
  depfile?: string;
  /** The command prints the files it read, as clang-cl's `/showIncludes` does. */
  showIncludes?: boolean;
  /** The command is a generator with report-reads.ts loaded in front. */
  reportsReads?: boolean;
  pool?: PoolName;
  /** `$out.rsp` lists `$in`, one a line: for a list too long for a command line. */
  responseFile?: boolean;
  /** `$out` is a file that the build touches when the command succeeds. */
  stamp?: boolean;
  /**
   * Every line the command prints gets `[name] label ` in front, and on a terminal shows as it is printed instead of
   * when the command ends. `elapsed` ends the last line with how long the command took.
   */
  stream?: { name: string; label?: string; elapsed?: boolean };
}

interface BuildNodeBase {
  /** Files the command writes: `$out`. Must not be empty. */
  outputs: string[];
  /** Files the command writes that are not in `$out`. */
  implicitOutputs?: string[];
  /** Files the command reads: `$in`. */
  inputs: string[];
  /** Files the command reads that are not in `$in`: the PCH, a script, a tool's identity. */
  implicitInputs?: string[];
  /** Built first, but a change to one does not rerun the command: generated headers, which the depfile then names. */
  orderOnlyInputs?: string[];
  /** Built whenever this edge is wanted, without being an input of anything: checks on an output. */
  validations?: string[];
  /** Overrides the rule's. */
  pool?: PoolName;
  /** How far below the build's own scheduling priority the command runs, as in nice(1). Overrides the pool's. */
  nice?: number;
  /** For a rule whose depfile is not a function of `$out`. */
  depfile?: string;
  /** Outputs the command may announce as complete before it exits (`EARLY_OUTPUT`). What reads them starts then. */
  earlyOutputs?: string[];
  /** On top of the rule's. */
  env?: Record<string, string>;
  /** The command prints its output: what it prints is the first of `outputs`, written only when it changed. */
  stdoutIsOutput?: boolean;
}

/** A line of a command's stdout that starts with this goes on with the absolute path of one of its `earlyOutputs`. */
export const EARLY_OUTPUT = "@early-output@";

/** `vars`: required when the rule has variables, absent when it has none. */
type VarsField<R extends RuleName> = [keyof RuleVars<R>] extends [never] ? { vars?: never } : { vars: RuleVars<R> };

/** What `Graph.build()` takes: an edge of rule `R` (or a `phony`), and that rule's variables. */
export type BuildNode<R extends RuleName | "phony" = RuleName | "phony"> = R extends RuleName
  ? BuildNodeBase & { rule: R } & VarsField<R>
  : BuildNodeBase & { rule: "phony"; vars?: never };

/** An edge of the graph. Paths are absolute; a phony's name is a path in the build directory that no file has. */
export interface Edge {
  rule: RuleName | "phony";
  outputs: string[];
  implicitOutputs: string[];
  inputs: string[];
  implicitInputs: string[];
  orderOnlyInputs: string[];
  validations: string[];
  earlyOutputs: string[];
  vars: Record<string, string>;
  pool: PoolName | undefined;
  nice: number;
  depfile: string | undefined;
  cwd: string | undefined;
  env: Record<string, string>;
  stdoutIsOutput: boolean;
}

/**
 * A compile_commands.json entry.
 */
interface CompileCommand {
  directory: string;
  file: string;
  /** Optional per the JSON Compilation Database spec; omitted for entries that exist only for clangd (unified-source originals). */
  output?: string;
  arguments: string[];
}

/** A `$` in a rule's text: `$$`, or a variable. */
const reference = /\$(\$|[a-z_][a-z0-9_]*)/g;

function variablesIn(...texts: (string | undefined)[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    for (const [, name] of (text ?? "").matchAll(reference)) {
      if (name !== "$" && name !== "in" && name !== "out") found.add(name!);
    }
  }
  return [...found];
}

const quoteForHost = (path: string): string => quote(path, process.platform === "win32");

export class Graph {
  readonly buildDir: string;
  /** In the order they were added. */
  readonly edges: Edge[] = [];
  readonly pools = new Map<PoolName, number>([["console", 1]]);
  /** What is built when no target is named. */
  readonly defaults: string[] = [];
  /** See `followsFrom()`. With the mtime each had then, or -1. */
  readonly decidedBy = new Map<string, number>();
  /** See `file()` and `remove()`. */
  readonly files = new Map<string, string | undefined>();

  private readonly niceOfPool = new Map<PoolName | undefined, number>();
  private readonly rules = new Map<RuleName, Rule>();
  private readonly producers = new Map<string, Edge>();
  private readonly outputDirectories = new Set<string>();
  private readonly compileCommands: CompileCommand[] = [];
  private readonly absolute = new Map<string, string>();

  constructor(opts: { buildDir: string }) {
    assert(isAbsolute(opts.buildDir), `buildDir must be absolute, got: ${opts.buildDir}`);
    this.buildDir = resolve(opts.buildDir);
  }

  /** A path as commands name it: from the build directory, where they run. Idempotent on relative paths. */
  rel(path: string): string {
    return isAbsolute(path) ? relative(this.buildDir, path) : path;
  }

  /** The one spelling of a file, however it was named: by an edge, a depfile or the command line. */
  abs(path: string): string {
    let abs = this.absolute.get(path);
    if (abs === undefined) this.absolute.set(path, (abs = resolve(this.buildDir, path)));
    return abs;
  }

  pool(name: Exclude<PoolName, "console">, depth: number, nice = 0): void {
    assert(!this.pools.has(name), `Duplicate pool: ${name}`);
    assert(depth >= 1, `Pool depth must be >= 1, got: ${depth}`);
    this.pools.set(name, depth);
    this.niceOfPool.set(name, nice);
  }

  rule(name: RuleName, spec: Rule): void {
    assert(!this.rules.has(name), `Duplicate rule: ${name}`);

    const declared: readonly string[] = ruleVars[name];
    const used = variablesIn(spec.command, spec.description, spec.cwd, spec.depfile, spec.stream?.name);
    for (const v of used) {
      assert(declared.includes(v), `Rule ${name} uses $${v}, which ruleVars does not list`, {
        hint: `Add "${v}" to ruleVars.${name} in graph.ts. If only some configurations' text uses it, that text is another rule.`,
      });
    }
    for (const v of declared) {
      assert(used.includes(v), `ruleVars lists "${v}" for rule ${name}, whose text does not use it`, {
        hint: `Remove it from ruleVars.${name}. If another configuration's text uses it, that text is another rule.`,
      });
    }
    this.rules.set(name, spec);
  }

  /** Add an edge. A relative path is from the build directory. */
  build<R extends RuleName | "phony">(node: { rule: R } & BuildNode<R>): void {
    assert(node.outputs.length > 0, `Build node must have at least one output (rule: ${node.rule})`);
    const name: RuleName | "phony" = node.rule;
    const rule = name === "phony" ? undefined : this.rules.get(name);
    assert(name === "phony" || rule !== undefined, `Unknown rule: ${name}`, {
      hint: `Define the rule with n.rule("${name}", {...}) first`,
    });
    const vars: Record<string, string> = node.vars ?? {};
    // A missing variable is always a type error. An undeclared one is only in a literal: an object built elsewhere
    // and passed in may carry more keys than its type says.
    if (name !== "phony") {
      const declared: readonly string[] = ruleVars[name];
      for (const v of Object.keys(vars)) {
        assert(
          declared.includes(v),
          `A ${name} edge (${node.outputs[0]}) binds ${v}, which ruleVars does not list for that rule`,
        );
      }
    }

    const abs = (paths: string[] = []) => paths.map(p => this.abs(p));
    const pool = node.pool ?? rule?.pool;
    const edge: Edge = {
      rule: name,
      outputs: abs(node.outputs),
      implicitOutputs: abs(node.implicitOutputs),
      inputs: abs(node.inputs),
      implicitInputs: abs(node.implicitInputs),
      orderOnlyInputs: abs(node.orderOnlyInputs),
      validations: abs(node.validations),
      earlyOutputs: abs(node.earlyOutputs),
      vars,
      pool,
      nice: node.nice ?? this.niceOfPool.get(pool) ?? 0,
      depfile: node.depfile,
      cwd: undefined,
      env: { ...rule?.env, ...node.env },
      stdoutIsOutput: node.stdoutIsOutput === true,
    };
    if (rule?.cwd !== undefined) edge.cwd = this.expand(edge, rule.cwd);
    if (edge.depfile === undefined && rule?.depfile !== undefined) edge.depfile = this.expand(edge, rule.depfile);
    if (edge.depfile !== undefined) edge.depfile = resolve(this.buildDir, edge.depfile);
    if (rule?.reportsReads === true) {
      // Not beside the output, which can be in the checkout.
      edge.depfile = resolve(this.buildDir, `.read-${hash("sha1", edge.outputs[0]!).slice(0, 16)}.d`);
      edge.env.BUN_BUILD_DEPFILE = edge.depfile;
    }

    for (const out of [...edge.outputs, ...edge.implicitOutputs]) {
      if (this.producers.has(out)) {
        throw new BuildError(`Duplicate build output: ${out}`, { hint: "Another edge already produces this file" });
      }
      this.producers.set(out, edge);
      this.outputDirectories.add(dirname(out));
    }
    for (const early of edge.earlyOutputs) {
      assert(this.producers.get(early) === edge, `${early} is an early output of an edge that does not write it`);
    }
    this.edges.push(edge);
  }

  /** For another edge to write their outputs. */
  removeEdges(edges: ReadonlySet<Edge>): void {
    for (const edge of edges) for (const out of [...edge.outputs, ...edge.implicitOutputs]) this.producers.delete(out);
    this.edges.splice(0, Infinity, ...this.edges.filter(edge => !edges.has(edge)));
  }

  /** A name for a group of other targets. */
  phony(name: string, deps: string[]): void {
    this.build({ outputs: [name], rule: "phony", inputs: deps });
  }

  default(targets: string[]): void {
    this.defaults.push(...targets.map(t => this.abs(t)));
  }

  /**
   * `output`, which an edge writes, is something configure reads to make this graph (cargo's plan, what a tarball
   * holds). When the edge changes it the graph is made again, with everything else still running. An edge that
   * would come out differently has to wait for that edge, by naming one of its outputs among its inputs.
   *
   * Call it before reading: the edge can be running, or another checkout's can be filling the cache they share.
   */
  followsFrom(output: string): void {
    const path = this.abs(output);
    this.decidedBy.set(path, statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? -1);
  }

  producer(path: string): Edge | undefined {
    return this.producers.get(this.abs(path));
  }

  /** Whether the build puts it there: an output, or the directory that it makes for one. Absolute. */
  makes(path: string): boolean {
    return this.producers.has(path) || this.outputDirectories.has(path);
  }

  /** The edge that makes a target named on the command line. */
  target(name: string): Edge {
    const edge = this.producer(name);
    assert(edge !== undefined, `Unknown target: ${name}`, {
      hint: `A target is a path from ${this.buildDir}, or one of the names that \`-t targets\` lists`,
    });
    return edge;
  }

  ruleOf(edge: Edge): Rule {
    assert(edge.rule !== "phony", `${edge.outputs[0]} is a phony: it has no command`);
    return this.rules.get(edge.rule)!;
  }

  /** `text` with `edge`'s variables in it. */
  expand(edge: Edge, text: string, path: (rel: string) => string = rel => rel): string {
    const list = (paths: string[]) => paths.map(p => path(this.rel(p))).join(" ");
    return text.replace(reference, (_, name: string) =>
      name === "$" ? "$" : name === "in" ? list(edge.inputs) : name === "out" ? list(edge.outputs) : edge.vars[name]!,
    );
  }

  /** What the shell is given. */
  command(edge: Edge): string {
    return this.expand(edge, this.ruleOf(edge).command, quoteForHost);
  }

  /** `command()` with its directory, environment and redirection spelled out: what to type in the build directory. */
  commandLine(edge: Edge): string {
    const windows = process.platform === "win32";
    return [
      ...(edge.cwd !== undefined ? [`cd ${windows ? "/d " : ""}${quoteForHost(edge.cwd)} &&`] : []),
      ...Object.entries(edge.env).map(([name, value]) =>
        windows ? `set "${name}=${value}" &&` : `export ${name}=${quoteForHost(value)} &&`,
      ),
      this.command(edge),
      ...(edge.stdoutIsOutput ? [`> ${quoteForHost(edge.outputs[0]!)}`] : []),
    ].join(" ");
  }

  description(edge: Edge): string {
    return this.expand(edge, this.ruleOf(edge).description).trimEnd();
  }

  responseFile(edge: Edge): { path: string; content: string } | undefined {
    if (this.ruleOf(edge).responseFile !== true) return undefined;
    // No shell reads it, and clang-cl does not know single quotes on any host.
    return { path: `${edge.outputs[0]}.rsp`, content: edge.inputs.map(p => quote(this.rel(p), true)).join("\n") };
  }

  /**
   * Record a compile command for compile_commands.json.
   * Called by `cxx()` and `cc()` in compile.ts.
   */
  addCompileCommand(cmd: CompileCommand): void {
    this.compileCommands.push(cmd);
  }

  compileCommandsJson(): string {
    return JSON.stringify(this.compileCommands, null, 2) + "\n";
  }

  /** A file whose content configure knows. Making the graph writes nothing: `writeFiles()` does. Returns its path. */
  file(path: string, content: string): string {
    const abs = this.abs(path);
    assert((this.files.get(abs) ?? content) === content, `Configure has two contents for ${abs}`);
    this.files.set(abs, content);
    return abs;
  }

  /** A file that an earlier configuration left, and that is in the way of this one. */
  remove(path: string): void {
    this.files.set(this.abs(path), undefined);
  }

  /** The paths of `files` that `writeFiles()` would change. */
  unwritten(): Set<string> {
    const differs = (path: string, content: string | undefined) => {
      if (content === undefined) return existsSync(path);
      try {
        return readFileSync(path, "utf8") !== content;
      } catch {
        return true;
      }
    };
    return new Set([...this.files].filter(file => differs(...file)).map(([path]) => path));
  }

  /** For whoever has locked the build directory. Returns the paths that changed. */
  writeFiles(): Set<string> {
    const changed = new Set<string>();
    // First: where case makes no difference, what goes can have the name of what comes.
    for (const [path, content] of this.files) {
      if (content !== undefined || !existsSync(path)) continue;
      rmSync(path);
      changed.add(path);
    }
    for (const [path, content] of this.files) {
      if (content !== undefined && writeIfChanged(path, content)) changed.add(path);
    }
    // The build makes an output's directory as it runs the edge. Tools that read compile_commands.json come earlier.
    const outputs = this.compileCommands.flatMap(({ directory, output }) => (output ? resolve(directory, output) : []));
    for (const directory of new Set(outputs.map(dirname))) mkdirSync(directory, { recursive: true });
    return changed;
  }
}
