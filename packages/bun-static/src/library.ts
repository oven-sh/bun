// What the standard library is made of: the prelude, and those of Bun's own modules that are compiled with an open program.

import { getHashes } from "node:crypto";
import { constants, readdirSync, readFileSync } from "node:fs";
import { builtinModules, isBuiltin } from "node:module";
import { join } from "node:path";
import { getSystemErrorMap, inspect } from "node:util";
import ERROR_CODES from "../../../src/jsc/bindings/ErrorCode";
import { ownFile } from "./home";
import { SYSTEM_NATIVES } from "./runtime";
import type { ProgramText } from "./text";

const files = (names: string, directory = "") => names.split(" ").map(name => `${directory}${name}.js`);
export const PRELUDE = files(
  "prelude library regexp protocol host bigint node loop process files crypto text url collections",
);
export const OPEN_PRELUDE = files(
  "objects library reactions arrays generators traces iterators patterns proxies json weak host node events",
  "open/",
);

/** Bun also has its own versions of a few packages. */
const PACKAGES = "abort-controller|node-fetch|isomorphic-fetch|@vercel/fetch|vercel_fetch|utf-8-validate";
export const isProvided = (name: string) => isBuiltin(name) || PACKAGES.split("|").includes(name);
/** The build cannot see what that code spells, and it seldom sets one. So only loops and recursions check, where that costs next to nothing. */
export const LIMITS_FROM_DISK = "/* Disk code may set a time limit. */";
/** Or gives their class another name. A table of all built-ins does not count. */
export const MAKES_WEAK_REFERENCES =
  /\b(new|extends) (\w+\.)?(WeakRef|FinalizationRegistry)\d*\b| [=?] (\w+\.)?(WeakRef|FinalizationRegistry)([;,]| [:?|])|: (WeakRef|FinalizationRegistry);/;
export const NAMES_VM = /["'\x60](node:)?vm["'\x60]|\.runIn(New|This)Context\(/;
/** A loader that is given something other than a literal, or is passed on. */
export const COMPUTES_MODULES =
  /\b(import|\w*[rR]equire\d*)\((?!"[^"]*"[,)])|\bgetBuiltinModule\b(?!(\?\.)?\("[^"]*"[,)])|(?<!require = )import\.meta\.require\b(?!\()|[(,=:] ?_*require[,;)]|\beval\b/;
/** Only the engine can tell whether node:cluster has that property. */
export const TESTS_FOR_WORKER = /"worker" in \w*cluster|cluster[\w.]*(\(|, )"worker"\)/;
/** In a string or as a key. */
export const NAMES_MODULE = [
  `["'\`](node:[\\w/]+|${builtinModules.join("|")}|${PACKAGES})(?=\\\\?["'\`])`,
  `\\b(${builtinModules.filter(name => !/\W/.test(name)).join("|")}|vercel_fetch): `,
].map(pattern => new RegExp(pattern, "g"));
export const MOSTLY_STATIC =
  "(?:node:)?(?:assert|buffer|crypto|events|fs|fs/promises|os|path|string_decoder|tty|util|util/types|zlib)";
export const isMostlyStatic = (module: unknown) => new RegExp(`^${MOSTLY_STATIC}$`).test(`${module}`);

const INCLUDE = /^\/\/ Includes: (.*)/m;
/** The declarations of a module of src/js that uses none of its dialect. */
const included = (id: string) =>
  new Bun.Transpiler({ loader: "ts", define: { "process.platform": '"linux"' } }).transformSync(
    readFileSync(ownFile("../../../src/js", `${id}.ts`), "utf8").replace(/^export default .*/m, ""),
  );

const EVALUATOR = files(
  "tokens scopes parser instructions support places expressions statements coroutines functions texts",
  "evaluator/",
);
/** What runs code from strings. Its many names are kept from the rest of the prelude. */
export const evaluatorPrelude = (read: (...files: string[]) => string) => `
const evaluator = (() => {
  "use single";
  ${read(...EVALUATOR)}
  return { unitOfText, undeclaredIn, isRecent, noteText, runUnit };
})();
${read("evaluator/entry.js")}`;
/** Whether a program seems to run code from a string. If this is wrong, the engine runs that. */
export const evaluates = (text: ProgramText) =>
  text.has(
    /(?<![\w$.])(eval[()]|__evalIn|extends Function\b|Function(\((?!"return this")|\.apply\([^,)]*,))|[^=!]= (Function|eval)[,;]/,
  );
/** The same, or a script of node:vm that has the program's built-ins. */
export const runsText = (text: ProgramText) => evaluates(text) || text.has(/\b(runInThisContext|compileFunction)\b/);
/** Whether it gets hold of a constructor of functions, other than to look at it. */
export const mayEvaluate = (text: ProgramText) =>
  evaluates(text) ||
  text.has(
    /Function(?<=([^=!]=|[?:(,]|\|\||=>|return|new) ?([a-z_$][\w$]*\.)?Function)(?<!\btype: Function)([,;)]| :|$|\((?!"return this"))/m,
  ) ||
  text.has(/\.constructor\b(?!\.)(?<=(\{\s*|\b(async|function)\b[^{}]{0,30}\{[^{}]{0,30})\}\)*\.constructor)/);
/** The paths and keys of that table in runtime/protocol.js. */
export const MIRRORED = () =>
  /MIRRORED = `([^`]*)/
    .exec(readFileSync(ownFile("../runtime/protocol.js"), "utf8"))![1]
    .split(/(?<!\\)\n/)
    .map(line => line.split(":"))
    .flatMap(([paths, keys]) => paths.split(" ").map((path): [string, string[]] => [path, keys.match(/\w+/g) ?? []]));
/** The Unicode properties that a pattern can have which is made at run time. */
export const propertiesIn = (text: ProgramText) => text.all(/\\[pP]\{([\w=]+)\}/g).slice(0, 64);
/** A system library that has this needs runtime/open/hashes.js. */
export const USES_HASHES = "$prelude.prototypeOfHashes(";
const SPELLED = ownFile("../runtime/spelled");
/**
 * The files of runtime/spelled that a program has use for. Each names a pattern to look for, and has a scope of its own.
 * What they have is left to the engine if the pattern misses it.
 */
export function spelledPrelude(program: ProgramText, hasSystem: boolean) {
  return readdirSync(SPELLED)
    .sort()
    .map(name => {
      const text = readFileSync(join(SPELLED, name), "utf8");
      const [, unless, isOwn, pattern] =
        /^\/\/ Spelled(, without the system library)?( by the program itself)?: (.*)/m.exec(text)!;
      return !(unless && hasSystem) && (isOwn ? program.own : program).has(new RegExp(pattern))
        ? `\n{\n${text.replace(INCLUDE, (_, id) => included(id))}}\n`
        : "";
    })
    .join("");
}

/** The functions of Bun that a program spells, and whose results nothing else has. */
export const giversOfBun = (text: ProgramText) =>
  text.all(
    /\bBun\.(?:(?:YAML|TOML|JSON[5CL])\.parse|(?:g(?:un)?zip|(?:in|de)flate|zstd(?:C|Dec)ompress)Sync|readableStreamTo(?:JSON|Bytes|ArrayBuffer))\b/g,
  );
/** See static_tier/messages.h. */
export const postsMessages = (text: ProgramText) =>
  text.hasSystem && text.own.has(/\b(Worker|BroadcastChannel)\b|"(node:)?v8"|"bun:jsc"/);
/** See static_tier/gifts.h. */
export const takesGifts = (text: ProgramText) =>
  text.has(/"bun:sqlite"|\bcreate(C|Dec)ipheriv\b|\bexec(File)?Sync\b/) ||
  (text.has(/\.(json|bytes|arrayBuffer|formData)\(\)/) &&
    text.has(/\b(fetch\(|new (Response|Request|Blob)\b|Bun\.s(erve|pawn|3))/)) ||
  giversOfBun(text).length > 0;

const errors = getSystemErrorMap();
/** The prelude has this as `__data`. */
export const HOST_DATA = JSON.stringify({
  hashes: getHashes().join(),
  errors: Array.from({ length: 134 }, (_, errno) => errors.get(-errno)?.join(": ")).join("\n"),
  natives: Object.fromEntries(SYSTEM_NATIVES),
  styles: inspect.colors,
  modules: builtinModules.flatMap(name => [name, `node:${name}`].filter(isBuiltin)).join(" "),
  O_DIRECTORY: constants.O_DIRECTORY,
});

const knownPairs: number[][] = [];
/** The pairs of characters that a pattern which ignores case takes for the same. */
export function casePairs(unicode: boolean) {
  if (knownPairs[+unicode]) return knownPairs[+unicode];
  const all = Array.from({ length: unicode ? 0x20000 : 0x10000 }, (_, c) => String.fromCodePoint(c));
  const cased = all.filter(c => c.toUpperCase() !== c || c.toLowerCase() !== c);
  const keyOf = (c: string) => c.toLowerCase().toUpperCase();
  const groups = Map.groupBy(cased, keyOf);
  return (knownPairs[+unicode] = cased.flatMap(c => {
    const pattern = new RegExp(`[${c}0]`, unicode ? "iu" : "i");
    return groups
      .get(keyOf(c))!
      .flatMap(other => (other !== c && pattern.test(other) ? [c.codePointAt(0)!, other.codePointAt(0)!] : []));
  }));
}

/** Other names can lead to a global object or a class of streams first, and have to find the same entry of `HOST`. */
export function homesOfOverrides(paths: string[]) {
  const step = (o: any, key: string) => (key.includes(":") ? require(key) : o[key]);
  return new Map(
    paths
      .filter(path => /^(\w+|node:stream)(\.|$)/.test(path))
      .map(path => [path.split(".").reduce(step, globalThis), path]),
  );
}

// Modules

const COMPILED_MODULES =
  /(?<![\w$]|(?<!\.\.)\.)(?:__module|__require|process\.getBuiltinModule)\("(?:node:)?(stream|stream\/promises|querystring|url|zlib)"\)/g;
export const isCompiledWithProgram = (id: string) => `__module("${id}")`.search(COMPILED_MODULES) >= 0;
/** Code that drives a stream of node:zlib through its internals would take a trip to the engine for each field. */
const DRIVES_CODECS = /\b_processChunk\b|\b_handle\.writeSync\b/;
/** runtime/modules.cjs stands for the other internal modules. */
const INTERNAL_MODULES = /^internal\/(stream|stream\.promises|streams\/[\w-]+|errors|abort_listener|url)$/;
/** The classes that the engine takes for its own. */
export const TWINS: Record<string, string[]> = {
  "node/stream": [
    "",
    "Readable",
    "Writable",
    "Duplex",
    "Transform",
    "PassThrough",
    "Readable.ReadableState",
    "Writable.WritableState",
  ],
};
/** These are twins only so that other code sees what the program changes. */
const TWINS_FOR_OTHER_CODE: Record<string, string[]> = {
  "node/querystring": [""],
  "node/stream.promises": [""],
  "node/url": ["", "Url", "Url.prototype"],
};
export const SUPPORT = ownFile("../runtime/modules.cjs");
const errorNames = ERROR_CODES.flatMap(([code, , , ...others]) => [
  code,
  ...others.flatMap(C => (C ? `${code}_${C.name}` : [])),
]);
export const ERROR_CALL = /\$(ERR_\w+)\(/g;
export const callForError = (_: string, code: string) => `$makeError("${code}", ${errorNames.indexOf(code)}, `;

/** Turns the dialect of src/js into CommonJS. */
function translate(name: string, load: (name: string) => string) {
  const original = readFileSync(ownFile("../../../src/js", `${name}.ts`), "utf8");
  const intrinsics = new Set<string>();
  const code = new Bun.Transpiler({ loader: "ts", target: "node", define: { IS_COMPILED_AHEAD_OF_TIME: "false" } })
    .transformSync(original.replace(/^export default /m, "module.exports = "))
    .replace(/\$(debug|assert)\(/g, "false && (0)(")
    .replace(/\$getInternalField\(\$asyncContext, 0\)/g, "$asyncContext()")
    .replace(/^ *\w+\.stack;/gm, ";")
    .replace(ERROR_CALL, callForError)
    .replace(/\bnew \$Buffer\(/g, "Buffer.from(")
    .replace("!input.buffer.resizable && handle?.writeAll", "false && handle.writeAll")
    .replace('process.binding("constants")', '{ zlib: { ...__module("zlib").constants } }')
    .replace(/\bBun\.(?=fileURLToPath)/g, "$")
    .replace(/(?<!\.)\.\$(?=[a-z])/g, ".")
    .replace(/\$(?=Promise\b)/g, "")
    .replace(/(?<![.\w])Symbol\((?="k)/g, `__annotations.symbol("${name.split("/").at(-1)}", `)
    .replace(/\brequire\("([^"]+)"\)/g, (_, id) => {
      if (INTERNAL_MODULES.test(id)) return load(id);
      if (id === "node:stream") return load("node/stream");
      if (id === "internal/zip") return `__module("zlib")`;
      if (id === "node:util/types") return `__module("node:util").types`;
      return /^(internal|node:async_hooks)/.test(id) ? "$internal" : `__module("${id}")`;
    })
    .replace(/(?<![\w"])\$[a-z]\w+/g, word => (intrinsics.add(word), word));
  const twins = TWINS[name]?.map(path => `support.twin(module.exports, "${name.replace("/", ":")}", "${path}");`) ?? [];
  return `const { ${[...intrinsics]} } = support;\n${code}\n${twins.join("\n")}${name.startsWith("node/") ? "support.dropPrototypes(module.exports);" : ""}`;
}

/** Replaces expressions. The scanner tells which matches are code, and not inside of a string. */
export function replaceInCode(source: string, pattern: RegExp, replace: (...match: string[]) => string) {
  const marked = source.replace(pattern, (...match) => `import("#${match.at(-2)}")`);
  if (marked === source) return source;
  const calls = new Set(new Bun.Transpiler({ loader: "js" }).scanImports(marked).map(({ path }) => path));
  return source.replace(pattern, (...match) => (calls.has(`#${match.at(-2)}`) ? replace(...match) : match[0]));
}

/** Puts the modules that a bundle uses in front of it, where the build initializes them. */
export function withCompiledModules(source: string, readsDisk = false) {
  const identifier = (name: string) => `__compiled_${name.replace(/\W/g, "_")}`;
  const used = new Set<string>();
  const rest = replaceInCode(source, COMPILED_MODULES, (call, id) => {
    if (id === "zlib" && !DRIVES_CODECS.test(source)) return call;
    const name = `node/${id.replace("/", ".")}`;
    return (used.add(name), identifier(name));
  });
  if (!used.size) return rest;
  const all = new Set(used);
  const load = (name: string) => (all.add(name), `${identifier(name)}()`);
  const support = [SUPPORT, ...(used.has("node/zlib") ? [join(SUPPORT, "../zlib.cjs")] : [])]
    .map(path => readFileSync(path, "utf8"))
    .join("")
    .replace(ERROR_CALL, callForError)
    .replace(/^ *\/[/*].*/gm, "");
  let code = `const support = once(module => {${support}})();\n`;
  for (const name of all) code += `const ${identifier(name)} = once(module => {\n${translate(name, load)}\n});\n`;
  // Other code may change the engine's versions.
  if (readsDisk || NAMES_VM.test(source) || /(?<![\w$])(eval\b|Function\((?!"return this"))/.test(source))
    for (const name of all)
      if (name.startsWith("node/")) {
        const id = name.replace("/", ":").replace(".", "/");
        code += `__annotations.own("${id}", ${load(name)});\n`;
        for (const path of TWINS_FOR_OTHER_CODE[name] ?? [])
          code += `__annotations.twin(${load(name)}${path && "."}${path}, "${id}", "${path}");\n`;
      }
  // The program's top level may have variables with these names.
  const globals = [...new Set(code.match(/(?<![\w.$"])\w+/g))].filter(
    name => Object.hasOwn(globalThis, name) && !/^(undefined|NaN|Infinity|self|on\w+)$/.test(name),
  );
  return `const [${[...used].map(identifier)}] = (() => {
const { ${globals} } = __annotations.realm();
const once = (run, module = {}) => (first = run) => ((run = undefined), first?.(module), module.exports);
${code}${[...all].map(load)};${readsDisk ? "\n__annotations.endModules();" : ""}
return [${[...used].map(load)}];
})();\n${rest}`;
}
