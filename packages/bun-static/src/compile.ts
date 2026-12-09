import { parse } from "acorn";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Emitter } from "./emit";
import { Inference } from "./infer";
import { Ownership } from "./ownership";
import { Plan } from "./plan";
import { brokenNoHeapContracts, locate } from "./report";
import type { Node } from "./scope";
import { Snapshot } from "./snapshot";
import type { Instr } from "./ssa";

export interface CompileOptions {
  outfile: string;
  /** Never reuse memory, check every use for use-after-free, and check for leaks at exit. */
  check?: boolean;
  /** Fail unless the program is proven to need no cycle collector. */
  noCollector?: boolean;
  /** Compile what is unsupported to an abort instead of failing the build. */
  allowTraps?: boolean;
  /** Let module initialization read `process.env` during the build, as if it were empty. */
  assumeEnv?: boolean;
  /** The path of a signature file. */
  signatures?: string;
  without?: string[];
  /** Keep the generated C in this directory. */
  keep?: string;
}

/** One script without types, imports or exports. */
async function flatten(entry: string): Promise<string> {
  // Bun would otherwise fill these in from the environment of the build.
  const define = { "process.env.NODE_ENV": "process.env.NODE_ENV", "process.env.BUN_ENV": "process.env.BUN_ENV" };
  const transpiler = new Bun.Transpiler({
    loader: /\.m?ts$/.test(entry) ? "ts" : "js",
    target: "bun",
    inline: true,
    define,
  });
  let source = transpiler.transformSync(await Bun.file(entry).text());
  if (transpiler.scanImports(source).some(i => !isBuiltin(i.path) || i.kind !== "import-statement")) {
    const { outputs } = await Bun.build({ entrypoints: [entry], target: "bun", format: "esm", env: "disable", define });
    source = await outputs[0].text();
  }
  let imports = "";
  for (const s of (parse(source, { ecmaVersion: "latest", sourceType: "module" }).body as Node[]).reverse()) {
    if (!/^(Import|Export)/.test(s.type)) continue;
    if (s.source && !isBuiltin(s.source.value)) throw new Error(`unsupported: the module ${s.source.value}`);
    for (const { local, imported } of s.source ? s.specifiers : [])
      imports += `const ${local.name}=__module(${JSON.stringify(s.source.value)})${imported && imported.name !== "default" ? `.${imported.name}` : ""};`;
    const kept = s.declaration ? source.slice(s.declaration.start, s.declaration.end) : "";
    source =
      source.slice(0, s.start) +
      (s.type === "ExportDefaultDeclaration" && !s.declaration.id ? `(${kept});` : kept) +
      source.slice(s.end);
  }
  return imports + source.replace(/^#!.*/, "");
}

export async function compile(entry: string, options: CompileOptions) {
  if (resolve(entry) === resolve(options.outfile)) throw new Error(`the output would overwrite "${entry}"`);
  const source = await flatten(resolve(entry));
  const signatures = options.signatures === undefined ? "" : await Bun.file(options.signatures).text();
  const plan = new Plan(new Inference(new Snapshot(source, options.assumeEnv, signatures)), {
    without: options.without ?? [],
    doubtsAcyclic: options.check || options.noCollector,
  });
  const ownership = new Ownership(plan);

  const errors: [Instr, string][] = brokenNoHeapContracts(ownership);
  if (!options.allowTraps) for (const [i, what] of plan.errors) errors.push([i, `unsupported: ${what}`]);
  if (options.noCollector)
    for (const [c, store] of plan.cyclic) errors.push([store, `${c.name} may be part of a cycle`]);
  if (errors.length)
    throw new Error([...new Set(errors.map(([i, text]) => `${text}\n  in ${locate(plan, source, i)}`))].join("\n"));

  const emitter = new Emitter(ownership);
  emitter.checking = !!options.check;
  const program = emitter.program();
  const directory = options.keep ?? mkdtempSync(join(tmpdir(), "bun-static-"));
  try {
    mkdirSync(directory, { recursive: true });
    await Bun.write(join(directory, "program.c"), program.source);
    await Bun.write(join(directory, "image.bin"), program.image);
    const flags =
      "-O2 -w -std=gnu2x -fPIE -pie -march=x86-64-v2 -fwrapv -ffp-contract=off -fno-math-errno -fstack-clash-protection";
    const clang = Bun.spawn({
      cmd: [
        process.env.CC ?? "clang",
        ...flags.split(" "),
        "-I",
        join(import.meta.dir, "../runtime"),
        "program.c",
        "-o",
        resolve(options.outfile),
        "-Wl,--as-needed",
        "-lm",
      ],
      cwd: directory,
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([clang.stderr.text(), clang.exited]);
    if (exitCode) throw new Error(`the C compiler failed:\n${stderr}`);
  } finally {
    if (!options.keep) rmSync(directory, { recursive: true, force: true });
  }
  return { emitter, source };
}
