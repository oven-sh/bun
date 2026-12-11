import { parse } from "acorn";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { ENTRIES, Emitter } from "./emit";
import { PROGRAM_FIELDS, RUNTIME } from "./runtime";
import { engineSource, exposesHash, moveToEngine } from "./engine";
import { Inference } from "./infer";
import { Ownership } from "./ownership";
import { Plan } from "./plan";
import { brokenNoHeapContracts, locate } from "./report";
import type { Node } from "./scope";
import { BrokenRule } from "./signatures";
import { Snapshot } from "./snapshot";
import type { Instr } from "./ssa";

export interface CompileOptions {
  outfile: string;
  /** Fail instead of falling back to AOT. */
  strict?: boolean;
  /** Write only the static program, as a script that this Bun runs. Implies `strict`. */
  image?: boolean;
  /** Never reuse memory, check every use for use-after-free, and check for leaks at exit. */
  check?: boolean;
  /** Fail unless the program is proven to need no cycle collector. Implies `strict`. */
  noCollector?: boolean;
  /** Compile what is unsupported to a trap instead of giving up on the whole program. */
  allowTraps?: boolean;
  /** Let module initialization read `process.env` during the build, as if it were empty. */
  assumeEnv?: boolean;
  /** The path of a signature file. */
  signatures?: string;
  without?: string[];
  /** Keep the low-level IR and the symbols in this directory. */
  keep?: string;
}

// Bun would otherwise fill these in from the environment of the build.
const define = { "process.env.NODE_ENV": "process.env.NODE_ENV", "process.env.BUN_ENV": "process.env.BUN_ENV" };

/** One script without types, imports or exports. */
async function flatten(entry: string): Promise<string> {
  const transpiler = new Bun.Transpiler({
    loader: /\.m?ts$/.test(entry) ? "ts" : "js",
    target: "bun",
    inline: true,
    logLevel: "error",
    define,
  });
  let source = transpiler.transformSync(await Bun.file(entry).text());
  if (transpiler.scanImports(source).some(i => !isBuiltin(i.path) || i.kind !== "import-statement")) {
    const { outputs } = await Bun.build({
      entrypoints: [entry],
      target: "bun",
      format: "esm",
      env: "disable",
      define,
    });
    source = await outputs[0].text();
  }
  // The later stages know the bundler's spelling.
  source = source.replace(/^var \{require\}=import\.meta;/, "var require = import.meta.require;");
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

async function compileImage(entry: string, signatures: string, options: CompileOptions) {
  const flat = await flatten(resolve(entry));
  let snapshot = new Snapshot(flat, options.assumeEnv, signatures, !options.strict);
  let plan: Plan;
  let unsupported: [Instr, string][];
  // Code behind an error is not reached until that error is gone.
  for (let moved = 0; ; moved = snapshot.units.size) {
    plan = new Plan(new Inference(snapshot), {
      without: options.without ?? [],
      doubtsAcyclic: options.check || options.noCollector,
    });
    if (!snapshot.sharesHashes && exposesHash(plan)) {
      snapshot = new Snapshot(flat, options.assumeEnv, signatures, true, true);
      continue;
    }
    unsupported = options.strict ? plan.errors : moveToEngine(plan);
    if (moved === snapshot.units.size) break;
  }
  const { source } = snapshot;
  const ownership = new Ownership(plan);

  const errors: [Instr, string][] = brokenNoHeapContracts(ownership);
  const Failure = errors.length ? BrokenRule : Error;
  if (!options.allowTraps) for (const [i, what] of unsupported) errors.push([i, `unsupported: ${what}`]);
  if (options.noCollector)
    for (const [c, store] of plan.cyclic) errors.push([store, `${c.name} may be part of a cycle`]);
  if (errors.length)
    throw new Failure([...new Set(errors.map(([i, text]) => `${text}\n  in ${locate(plan, source, i)}`))].join("\n"));

  const emitter = new Emitter(ownership);
  emitter.checking = !!options.check;
  const { text, names, data, ...fields } = emitter.program();
  if (options.keep) await Bun.write(join(options.keep, "program.b3"), text);
  const code = await runBun(["--static-tier", "--assemble"], text);
  if (code.length > RUNTIME.STATE - RUNTIME.CODE) throw new Error("unsupported: this much machine code");
  const addresses = [...names.map((_, n) => code.readUInt32LE(4 * n)), RUNTIME.CODE + code.length];
  if (options.keep)
    await Bun.write(
      join(options.keep, "perf.map"),
      names
        .map((name, n) => `${addresses[n].toString(16)} ${(addresses[n + 1] - addresses[n]).toString(16)} ${name}\n`)
        .join(""),
    );

  const header: Record<string, number> = {
    ...fields,
    ...Object.fromEntries(ENTRIES.map((name, n) => [name, addresses[n]])),
    interface: RUNTIME.INTERFACE,
    data_size: data.length,
    code_size: code.length,
  };
  const image = Buffer.concat([Buffer.alloc(RUNTIME.SEGMENT), data, code]);
  PROGRAM_FIELDS.forEach((name, n) => image.writeUInt32LE(header[name], RUNTIME.HEADER_OFFSET + 4 * n));
  return { emitter, source, image, engine: engineSource(plan) };
}

async function runBun(args: string[], input = "") {
  await using proc = Bun.spawn({ cmd: [process.execPath, ...args], stdin: new Blob([input]), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    proc.stderr.text(),
    proc.exited,
  ]);
  if (exitCode) throw new Error(`bun ${args[0]} failed:\n${stderr}`);
  return Buffer.from(stdout);
}

/** Appends the image to an executable of this Bun, and fills in `embedded` of BunStaticTier.cpp. */
function embed(executable: Buffer, image: Buffer, hasPayload: boolean) {
  const name = "bun static tier image:\0\0";
  const at = executable.indexOf(name);
  if (at < 0) throw new Error("the executable has no static tier");
  const padding = Buffer.alloc(-executable.length & (RUNTIME.SEGMENT - 1));
  executable.writeBigUInt64LE(BigInt(executable.length + padding.length), at + name.length);
  executable[at + name.length + 8] = +hasPayload;
  return Buffer.concat([executable, padding, image]);
}

/** Gives the reason instead if the whole program was left to AOT. */
export async function compile(entry: string, given: CompileOptions) {
  const outfile = resolve(given.outfile);
  if (resolve(entry) === outfile) throw new Error(`the output would overwrite "${entry}"`);
  if (statSync(outfile, { throwIfNoEntry: false })?.isFile() === false)
    throw new Error(`"${outfile}" is not a regular file`);
  const imageOnly = given.image;
  const strict = !!(given.strict || imageOnly || given.noCollector);
  const signatures = given.signatures === undefined ? "" : await Bun.file(given.signatures).text();
  const result = await compileImage(entry, signatures, { ...given, strict }).catch(error => {
    if (strict || error instanceof BrokenRule) throw error;
    return String(error?.message ?? error);
  });
  // The previous output may be running, and has its file mapped.
  mkdirSync(dirname(outfile), { recursive: true });
  const directory = mkdtempSync(`${outfile}.`);
  const file = join(directory, basename(outfile));
  try {
    // Both tiers have to see the same environment, and the static one reads neither file.
    const environment = [
      "--no-compile-autoload-dotenv",
      "--no-compile-autoload-bunfig",
      "--env=disable",
      ...Object.keys(define).map(name => `--define=${name}=${name}`),
    ];
    const program =
      typeof result === "string" ? resolve(entry) : result.engine && join(given.keep ?? directory, "static-engine.mjs");
    if (program && typeof result !== "string") await Bun.write(program, result.engine!);
    if (program) await runBun(["compile", "--no-script", ...environment, program, "--outfile", file]);
    if (typeof result !== "string") {
      if (imageOnly)
        result.image.write(`#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' --static-tier "$0" "$@"\n`);
      writeFileSync(
        file,
        imageOnly ? result.image : embed(readFileSync(program ? file : process.execPath), result.image, !!program),
        { mode: 0o777 },
      );
    }
    renameSync(file, outfile);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  return result;
}
