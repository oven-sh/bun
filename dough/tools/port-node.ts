// Ports modules from Bun's src/js, which are JavaScript there too, to engine/host/js/bun/: bun tools/port-node.ts <bun>/src [node/fs internal/fs/cp ...]
// It writes those that are named, and leaves the others alone. `all` names those that are there. The tables and the list are always written.
// Types, comments and unused code go. What they ask of native code comes from js/node-natives.js.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { patches } from "./port-node-patches.ts";

const [src, ...named] = process.argv.slice(2);
const host = join(import.meta.dir, "../engine/host");
const NAMES: Record<string, string> = {
  "builtins/Bake": "internal/bun/bake-routes",
  "builtins/BundlerPlugin": "internal/bun/bundler-plugin",
  "builtins/Histogram": "internal/bun/histogram",
  "builtins/ProcessObjectInternals": "internal/bun/process-internals",
  "bun/bake": "bun:bake",
  "bun/sql": "internal/bun/sql",
  "bun/sqlite": "bun:sqlite",
  "internal-for-testing": "internal/bun/exposed",
  "node/quic": "node:quic",
  "node/test": "node:test",
  "thirdparty/vercel_fetch": "@vercel/fetch",
};
const OURS: Record<string, string> = {
  "../../bun/sqlite.ts": 'require("bun:sqlite")',
  "internal/fs/binding": "binding.fs()",
  "internal/quic/binding": 'require("internal/quic/binding")',
  "internal/repl/acorn": 'require("internal/estree")',
  "internal/repl/acorn-walk": 'require("internal/estree-walk")',
  "internal/streams/native-readable": "$natives",
};
const define = {
  IS_BUN_DEVELOPMENT: "false",
  "process.platform": '"linux"',
  "process.arch": '"x64"',
  CAN_BE_CLUSTER_WORKER: "true",
  CAN_LOAD_CODE_AT_RUN_TIME: "true",
  IS_COMPILED_AHEAD_OF_TIME: "false",
};

const there = readdirSync(join(host, "js/bun")).flatMap(
  file => /^\/\/ From Bun's src\/js\/(\S+) by/.exec(readFileSync(join(host, "js/bun", file), "utf8"))?.[1] ?? [],
);
const wanted = named.flatMap(name => (name === "all" ? there : name));
const ported = new Set([...there, ...wanted]);
const fileOf = (from: string) => from.replaceAll("/", "-") + ".js";
const nameOf = (from: string) =>
  NAMES[from] ?? (/^(node|thirdparty)\//.test(from) ? from.replace(/^\w+\//, "").replace(".", "/") : from.replace(/^\w+\//, "internal/bun/"));

function required(name: string): string {
  if (name in OURS) return `(${OURS[name].replaceAll("require(", "$require(")})`;
  if (!name.startsWith("internal/")) return `$require("${name === "node:test" ? name : name.replace("node:", "")}")`;
  if (!ported.has(name)) return `$require("${name}")`;
  return `$require("${name.replace("internal/", "internal/bun/")}")`;
}

const sourceOf = (from: string): string => from + (/vercel_fetch|primordials$(?<!node-primordials)/.test(from) ? ".js" : ".ts");

function patched(from: string): string {
  let text = readFileSync(join(src, "js", sourceOf(from)), "utf8");
  for (const [start, end, by] of patches[from] ?? []) {
    const a = text.indexOf(start);
    const b = end === "" ? text.length : text.indexOf(end, a + start.length);
    if (a < 0 || b < 0) throw new Error(`${from}: no ${a < 0 ? start : end}`);
    text = text.slice(0, a) + by + text.slice(b);
  }
  return text;
}

async function port(from: string): Promise<string> {
  const text = patched(from)
    .replace(/\brequire\("([^"]+)"\)/g, (_, name) => required(name))
    .replace(/\$bindgen\("(\w+)\.bind\.ts", "binding"\)/g, "$natives.$1")
    .replace(/\b(stmt\.native)\.\$(\w+)\(/g, "binding.$2.call($1, ")
    .replace(
      /\$bindgen\(\s*"[^"]+",\s*"([^"]+)",?\s*\)|\$(?:newCppFunction|cpp)\(\s*"[^"]+",\s*"(?:Bun::)?([^"]+)",?[\s\d,]*\)/g,
      (_, a, b) => `$natives.${a ?? b}`,
    )
    .replace(/^  ("internal\/[\w/-]+"): (\(?\$require\(.*),$/gm, "  get $1() {\n    return $2;\n  },")
    .replace(/\bfs\.(\w+Sync)\.bind\(fs\)/g, "fs.$1")
    .replace(/(\?\.|\.)\$(bunNativePtr|data|detail|fastPath|kResistStopPropagation|napiDlopenHandle)\b/g, (_, dot, name) => `${dot === "." ? "" : dot}[$private.${name}]`)
    .replace(/\$fastPath: true/g, "[$private.fastPath]: true")
    .replace(/\$getInternalField\(\$asyncContext, 0\)/g, "$getAsyncContext()")
    .replace(/\$putInternalField\(\$asyncContext, 0, /g, "$setAsyncContext(")
    .replace(/\bsocket\.\$write\(/g, "$natives.writeAll(socket, ")
    .replace(/\bPromise(\.\$\w+)(\.bind\()Promise\b/g, "$OwnPromise$1$2$OwnPromise")
    .replace(/\bpromise\.\$then,/g, "$promiseThen,")
    .replace(/(?<![.#\w])((?:\w+\.#?)*\w+)\.\$then\(/g, "$thenOf($1, ")
    .replace(/(?<!\$Object)\.\$(add|call|apply|then|get|set|has|delete|resolve|reject|charCodeAt|size|forEach|clear|keys)\b/g, ".$1")
    .replace(/\bnew \$Map\b(<.*?>)?\(\)/g, "$newMap()")
    .replace(/\$(Array|Buffer|Map|Promise)\b/g, "$1");
  const built = await Bun.build({
    entrypoints: ["/in.ts"],
    files: { "/in.ts": text },
    define,
    drop: ["$debug", "$assert"],
    minify: { syntax: true, keepNames: true },
    target: "bun",
  });
  const kept = new Set<string>();
  const keptIn = (name: string) => (kept.add((name = "kept_" + name.replace(/\W/g, "_"))), name);
  const out = (await built.outputs[0].text())
    .replace(/^\s*\/\/.*\n/gm, "")
    .replace(/export \{\s*(\w+) as default\s*\};/, "module.exports = $1;")
    .replace(/export \{([^}]*)\};/, (_, names) => `module.exports = {${names.replace(/(\w+) as (\w+)/g, "$2: $1")}};`)
    .replaceAll("$require(", "require(")
    .replace(/(?<=^  .*[ (!])require\("([^"]+)"\)/gm, (all, name) => (asksOften.test(from) ? `((${keptIn(name)} ??= require.toKeep("${name}")) ?? ${all})` : all));
  const used = [...new Set(out.match(/(?<![\w.$])\$[A-Za-z]\w*/g))].sort();
  const head = `// From Bun's src/js/${from} by tools/port-node.ts\n"use strict";\n`;
  const isForNet = /^(internal\/(debugger|http|tls)|node\/(_http_\w+|http2|https|net|tls)|thirdparty\/ws)$/.test(from);
  const natives = /\/(dgram$|dns$(?<=internal.dns))/.exec(from.replace("test/binding", "dgram"))?.[1] ?? (isForNet ? "net" : "node");
  return head + (used.length > 0 ? `const { ${used.join(", ")} } = require("internal/${natives}-natives");\n` : "") + (kept.size > 0 ? `var ${[...kept].join(", ")};\n` : "") + out + noticesIn(from);
}

const NOTICE = /copyright|\blicen[sc]e\b|\b(copied|taken|ported|adapted) from (?!node|the window|imported|https:..github.com.nodejs)|github\.com\/(?!oven-sh|nodejs|joyent|whatwg|tc39|WebKit|w3c)/i;
const ORIGIN = /\b(copied|taken|ported|adapted|derived|modified) from|\b(port|adaptation) of|\bbased on|github\.com\/(?!oven-sh)|npmjs\.com/i;

function noticesIn(from: string): string {
  const comments = readFileSync(join(src, "js", sourceOf(from)), "utf8").matchAll(/^([ \t]*\/\/.*\n)+|^[ \t]*\/\*([^*]|\*(?!\/))*\*\/[ \t]*\n/gm);
  const notices = [...comments].filter(it => NOTICE.test(it[0]) || (it.index < 200 && ORIGIN.test(it[0]))).map(it => it[0].replace(/^[ \t]+(?=\/)/gm, ""));
  return notices.length > 0 ? `\n// From src/js/${sourceOf(from)}:\n${[...new Set(notices)].join("//\n")}` : "";
}

/** Functions of theirs that are called often ask for a module each time. */
const asksOften = /^(node\/(util|fs|fs\.promises|os|url|v8|dgram)|internal\/(validators|shared|fs\/streams))$/;

/** For each code the class, the name if it is another one, and the parts of the message that go around the arguments */
function errorTable(): string {
  const classes = readFileSync(join(src, "jsc/bindings/ErrorCode.ts"), "utf8");
  const messages = readFileSync(join(src, "jsc/bindings/ErrorCode.cpp"), "utf8");
  const row = (code: string, base: string, name: string) => {
    const parts = new RegExp(`\\{ ErrorCode::${code}, (\\d), \\{ (.*?) \\} \\},`).exec(messages);
    const fixed = new RegExp(`${code}:[ {]*\n +return \\S+encode\\(createError\\(globalObject, \\S+, (".*?"_s)\\)\\)`).exec(messages);
    const list = JSON.parse(`[${(parts?.[2] ?? fixed?.[1] ?? '""_s, ""_s').replaceAll('"_s', '"')}]`).slice(0, parts ? +parts[1] + 1 : 2);
    return `  ${code}: [${base}, ${[name, ...list].map((s: string) => JSON.stringify(s)).join(", ")}],\n`;
  };
  const rows = [...classes.matchAll(/^  \["(\w+)", (\w+)(?:, (?:"(\w+)"|undefined))?((?:, \w+)*)\],/gm)].flatMap(([, code, base, name, more]) => [
    row(code, base, name ?? base),
    ...(more.match(/\w+/g) ?? []).map(other => row(`${code}_${other}`, other, other)),
  ]);
  return `// From Bun's src/jsc/bindings/ErrorCode.* by tools/port-node.ts\nmodule.exports = {\n  __proto__: null,\n${rows.sort().join("")}};\n`;
}

for (const from of wanted) writeFileSync(join(host, "js/bun", fileOf(from)), await port(from));
writeFileSync(join(host, "js/bun/error-codes.js"), errorTable());
writeFileSync(join(host, "lint/defer-require.js"), readFileSync(join(src, "runtime/defer_require.js")));
const files = [["internal/bun/error-codes", "error-codes.js"], ...[...ported].sort().map(from => [nameOf(from), fileOf(from)])];
const variable = (file: string) => file.slice(0, -3).replace(/\W/g, "_");
writeFileSync(
  join(host, "bun-sources.ts"),
  '"use dough";\n// Made by tools/port-node.ts\n' +
    files.map(([, file]) => `import ${variable(file)} from "./js/bun/${file}" with { type: "text" };\n`).join("") +
    "\nexport function addBunSources(add: (name: string, text: string) => void): void {\n" +
    files.map(([name, file]) => `  add("${name}", ${variable(file)});\n`).join("") +
    "}\n",
);
