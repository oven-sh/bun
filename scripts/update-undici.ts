// Writes src/js/internal/undici/upstream.js: the dispatchers of the `undici` package, with patches/undici.
//
//   bun scripts/update-undici.ts
//
// It takes the `undici8` package that test/package.json installs. For another version, change that and install it first.
import { $ } from "bun";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";

const root = dirname(import.meta.dir);
const to = join(root, "src/js/internal/undici/upstream.js");
const installed = require.resolve("undici8/package.json", { paths: [join(root, "test")] });
const { version } = require(installed);

const work = mkdtempSync(join(tmpdir(), "undici-"));
process.on("exit", () => rmSync(work, { recursive: true }));
writeFileSync(join(work, "package.json"), "{}");
await $`${process.execPath} add --ignore-scripts terser@5.51.4`.cwd(work).quiet();
const from = join(work, "undici");
cpSync(dirname(installed), from, { recursive: true });
await $`git apply ${join(root, "patches/undici/bun.patch")}`.cwd(from);

/** What is the same in many places. Each has to match. */
const rewrites: [files: RegExp, from: RegExp, to: string][] = [
  [/^dispatcher\/(env-http-proxy-|proxy-)?agent$/, /(?<=module\.exports = )\w+/, "require('../bun').adopt($&, 0)"],
  [/^dispatcher\/(client|.*pool|socks5-.*)$/, /(?<=module\.exports = )\w+/, "require('../bun').adopt($&, 1)"],
  // Handlers of undici 5 to 7 come in, and handlers for all versions go out.
  [/^handler\/(decorator|redirect|retry)-/, /(?<=this\.#?handler = )handler/, "require('../bun').wrapHandler(handler)"],
  [
    /^mock\/(mock-utils|snapshot-)/,
    / dispatch \(opts, handler\) {/,
    "$& handler = require('../bun').wrapHandler(handler)",
  ],
  [/^(?!core)/, /^  onRequestStart \(/m, "  static { require('../bun').addLegacyCallbacks(this) }\n$&"],
  [/^/, /(?<= tls = )require\('node:tls'\)/, "require('../bun').tls"],
  // Here a socket has no handle to keep it alive until its lookup answers, so the connect timeout does.
  [
    /^core\/connect$/,
    /new WeakRef\(socket\)(.*)/,
    "{ deref: () => socket }$1; socket.once('close', clearConnectTimeout)",
  ],
  [/^core\/request$/, /(?<= |\()channels\./g, "this.channels?."],
  // An interceptor can wrap this handler in a Proxy, as before 8.13.
  [/^handler\/retry-handler$/, /#(?=queuedCancel|tracksQueuedRetry)/g, ""],
  // After abort("") or abort(0), request() would resolve without a response.
  [/^api\//, /\?\?(?= new RequestAbortedError)/g, "||"],
  // As in Node.js, fake timers drive these delays. src/codegen/replacements.ts takes the bare names out of their reach.
  [/^(mock\/mock-utils|handler\/retry-handler)$/, /(?<![.\w])(set|clear)Timeout\(/g, "globalThis.$&"],
  // One for all files, below: node:assert takes 0.8 ms to load.
  [/^/, /^const assert = .*/m, ""],
];
const unmatched = new Set(rewrites);

// What esbuild writes is 34 KB larger, and Bun's minifier renames classes.
const { minify_sync } = require(join(work, "node_modules/terser"));
const nameOf = (file: string) => file.replace(/\W/g, "_");
const lines = new Map<string, string>();

function add(file: string) {
  if (/^(bun$|web\/)/.test(file)) return "bun()";
  // One build of the parser is 72 KB. It stays base64, which is how `--aot` finds a module to compile.
  file = file.replace(/\.js$/, "").replace("llhttp_simd-wasm", "llhttp-wasm");
  const name = nameOf(file);
  if (lines.has(file)) return name + "()";
  lines.set(file, "");
  // Short, and the same in the next version. Two equal ones are a syntax error.
  const cache = "_" + Bun.hash.crc32(file).toString(36).slice(-4);

  let source = readFileSync(join(from, "lib", file + ".js"), "utf8");
  if (file === "llhttp/constants") {
    // Nothing reads the other 12 KB.
    const { TYPE, ERROR } = require(join(from, "lib", file));
    source = `module.exports = ${JSON.stringify({ TYPE, ERROR })}`;
  }
  for (const rewrite of rewrites) {
    if (!rewrite[0].test(file) || source.search(rewrite[1]) < 0) continue;
    source = source.replace(rewrite[1], rewrite[2]);
    unmatched.delete(rewrite);
  }
  source = `"use strict";function ${name}(){if(${cache})return ${cache};var module={exports:{}};${source}
return ${cache}=module.exports}`;
  const line = minify_sync(source, {
    keep_classnames: true,
    keep_fnames: true,
    compress: {
      // As in Node.js, this leaves out the experimental parser.
      global_defs: { "@esbuildDetection": "1" },
      // This and `let` are as the build prints them: src/codegen/builtins-manifest.ts stores each difference.
      lhs_constants: false,
      // A closure that is moved into another function keeps the variables of that call alive. Both can move one.
      inline: false,
      reduce_funcs: false,
    },
    mangle: { reserved: ["$"] },
    format: { ascii_only: true, comments: false },
  })
    .code.replace('"use strict";', "")
    .replace(/(?<=[;{}(])const(?=[ {[])/g, "let")
    // What is left of line ends is in template literals.
    .replaceAll("\n", "\\n")
    // src/codegen/builtin-parser.ts wants a space after such a division.
    .replace(/(?<=\w\))\/(?=\d)/g, "/ ")
    .replace(/\brequire\("(\.[^"]*)"\)/g, (_, path) => add(posix.join(posix.dirname(file), path)));
  lines.set(file, `let ${cache};${line}`);
  return name + "()";
}

const index = readFileSync(join(from, "index.js"), "utf8");
for (const [, file] of index.matchAll(/require\('\.\/lib\/(?!web|global|api)([^']+)'\)/g)) add(file);
if (unmatched.size) throw new Error(`no match for ${[...unmatched].map(rewrite => rewrite[1]).join(", ")}`);
const files = [...lines.keys()].sort();

writeFileSync(
  to,
  [
    `// undici ${version} by scripts/update-undici.ts, one line for each file of lib/. Do not edit.`,
    `function assert(ok,message){if(!ok)throw Object.assign($ERR_ASSERTION(message??"false == true"),{name:"AssertionError"})}`,
    `function bun(){return require("internal/undici/bun")}`,
    `// MIT License. undici: Copyright (c) Matteo Collina and Undici contributors. llhttp: Copyright Fedor Indutny, 2018.`,
    ...files.map(file => lines.get(file)),
    `export default {${files.map(nameOf)}};\n`,
  ].join("\n"),
);

const versions = join(root, "src/jsc/bindings/BunProcess.cpp");
writeFileSync(versions, readFileSync(versions, "utf8").replace(/(?<="undici", ")[^"]*/, version));
console.log(`Wrote undici ${version}`);
