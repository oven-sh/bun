// bun build --no-bundle
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { getenv } from "dough";
import { Vec8, display } from "../rust/bytes.ts";
import { Loader, loaderFromString } from "./ast-loader.ts";
import { Target } from "./ast-target.ts";
import { MsgKind } from "./ast.ts";
import { ThrownFailure, attemptFailure } from "./base/failure.ts";
import { Log } from "./base/log.ts";
import type { MsgData } from "./base/log.ts";
import { utf8Of } from "./base/text.ts";
import { definesOf, isBun } from "./transpiler-defines.ts";
import { Transpiler, sourceOf } from "./transpiler.ts";

const CREATE = 0o1101;
const WITH_VALUE = ["--define", "-d", "--drop", "--target", "--outdir", "--outfile"];

function described(data: MsgData, word: string): string {
  const at = data.location;
  if (at === null) return `${word}: ${data.text}`;
  const line = at.lineText === null ? "" : display(at.lineText).trimEnd();
  const excerpt = line === "" ? "" : `${at.line} | ${line}\n${" ".repeat(String(at.line).length + 2 + Math.min(at.column, 120))}^\n`;
  return `${excerpt}${word}: ${data.text}\n    at ${display(at.file)}:${at.line}:${at.column}`;
}

function report(log: Log): void {
  for (const m of log.msgs) {
    console.error(described(m.data, m.kind === MsgKind.Err ? "error" : "warn"));
    for (const note of m.notes) console.error("\n" + described(note, "note"));
    console.error("");
  }
}

function loaderOf(path: string): Loader {
  const extension = path.slice(path.lastIndexOf(".") + 1);
  return extension === "js" ? Loader.Jsx : (loaderFromString(utf8Of(extension)) ?? Loader.File);
}

function writeAll(fd: int, bytes: Uint8Array): void {
  for (let at = 0; at < bytes.length;) at += writeSync(fd, bytes, at, bytes.length - at, null);
}

/** The exit code */
export function buildWithoutBundling(given: string[]): int {
  "use gate";
  const args = given.flatMap(a =>
    a.startsWith("--") && a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a],
  );
  const has = (flag: string): boolean => args.includes(flag);
  const valuesOf = (flag: string): string[] => args.filter((a, i) => i > 0 && args[i - 1] === flag);
  const files = args.filter((a, i) => !a.startsWith("-") && (i === 0 || !WITH_VALUE.includes(args[i - 1])));
  const named = valuesOf("--target").at(-1);
  const target = named === "bun" ? Target.Bun : named === "node" ? Target.Node : Target.Browser;
  const defines = new Map<string, string>();
  for (const d of valuesOf("--define").concat(valuesOf("-d"))) {
    const at = d.includes("=") ? d.indexOf("=") : d.indexOf(":");
    defines.set(d.slice(0, at).trim(), d.slice(at + 1));
  }
  const minifies = has("--minify") || has("--production");
  const minifiesSyntax = minifies || has("--minify-syntax");
  const nodeEnv = has("--production") ? "production" : (getenv("BUN_ENV") ?? getenv("NODE_ENV") ?? "");
  const log = new Log();
  const define = attemptFailure(() => definesOf(defines, valuesOf("--drop"), target, nodeEnv, minifiesSyntax, log));
  if (define instanceof ThrownFailure || log.errors > 0) return (report(log), 1);
  const t = new Transpiler(target, define);
  t.transformOnly = true;
  t.allowRuntime = false;
  t.minifySyntax = minifiesSyntax;
  t.minifyWhitespace = minifies || has("--minify-whitespace");
  t.minifyIdentifiers = minifies || has("--minify-identifiers");
  t.emitDceAnnotations = has("--emit-dce-annotations") || !t.minifyWhitespace;
  t.ignoreDceAnnotations = has("--ignore-dce-annotations");
  t.jsx.development = nodeEnv !== "production";
  const directory = valuesOf("--outdir").at(-1);
  if (directory !== undefined && !existsSync(directory)) mkdirSync(directory, 0o777);
  for (const file of files) {
    const source = sourceOf(utf8Of(file.startsWith("/") ? file : process.cwd() + "/" + file), readFileSync(file));
    const out = t.whileWorkingOn(source, (): Vec8 | null => {
      const ast = t.parse(source, loaderOf(file), log);
      return ast === null ? null : t.print(ast, source, isBun(target), new Vec8(), null);
    });
    if (out === null) continue;
    const name = file.slice(file.lastIndexOf("/") + 1, file.lastIndexOf(".")) + ".js";
    const to = directory !== undefined ? directory + "/" + name : valuesOf("--outfile").at(-1);
    const fd = to === undefined ? 1 : openSync(to, CREATE);
    writeAll(fd, out.view());
    if (to !== undefined) closeSync(fd);
  }
  report(log);
  return log.errors > 0 ? 1 : 0;
}
