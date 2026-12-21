// The system library of a program in parts: runtime/system, and the modules of src/js that it compiles. See DESIGN.md.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { basename, join } from "node:path";
import { withImportedConstants, withPlainConstants } from "./constants";
import { ownFile } from "./home";
import {
  callForError,
  COMPUTES_MODULES,
  ERROR_CALL,
  isProvided,
  NAMES_MODULE,
  replaceInCode,
  SUPPORT,
  TWINS,
} from "./library";
import { matchesInCode } from "./skim";
import { applyEdits, type Edit } from "./sloppy";
import { ProgramText } from "./text";

export interface SystemLibrary {
  /** It goes in front of the program. Neither sees the variables of the other. */
  source: string;
  /** The modules that it replaces, as "node:fs". */
  modules: string[];
  /** The globals and the members of other built-ins that it replaces, as "Bun.spawn" or "node:os.devNull". */
  members: string[];
  /** What stack traces call its modules. */
  files: [lastLine: number, name: string, isOwn?: boolean][];
}

/** The library's top-level names start with this. */
export const SYSTEM_PREFIX = "__system_";
/** Functions whose names start with this run once. */
export const SYSTEM_BODY = `${SYSTEM_PREFIX}body_`;

/** Those of runtime/system, whose ids start with "./". */
export const OWN_BODY = `${SYSTEM_BODY}___`;

const DIRECTORY = ownFile("../runtime/system");
const SOURCES = ownFile("../../../src/js");
const transpiler = new Bun.Transpiler({
  loader: "ts",
  target: "node",
  define: {
    "IS_COMPILED_AHEAD_OF_TIME": "false",
    "IS_BUN_DEVELOPMENT": "false",
    "process.env.NODE_ENV": "process.env.NODE_ENV",
    "process.platform": JSON.stringify(process.platform),
    "process.arch": JSON.stringify(process.arch),
  },
});

/** Changes to the transpiled text of a module. The build fails if one no longer applies. */
type Patch = [from: string | RegExp, to: string];
/** What a file named *.build.ts in runtime/system exports. */
export interface Area {
  /** Public modules of src/js, for a program that names them. The internal ones that they require come with them. */
  compiles?: string[];
  /** Modules whose objects the engine's module of the same name does not take. A program that may load code from the disk gets that one. */
  unshared?: string[];
  patches?: Record<string, Patch[]>;
  /** Each is "$data.name" in the library. */
  data?: Record<string, unknown>;
}

function fileOf(id: string) {
  if (id === "node:undici") id = "thirdparty:undici";
  const stem = id.includes(":") ? id.replace("/", ".").replace(":", "/") : id;
  const file = [".ts", ".js"].map(ending => join(SOURCES, stem + ending)).find(existsSync);
  if (!file) throw new Error(`the system library has no module ${id}`);
  return file;
}
/** Turns the dialect of src/js into that of runtime/system. */
function fromBun(id: string, patches: Patch[]) {
  const original = readFileSync(fileOf(id), "utf8")
    .replace(/^export default /m, "module.exports = ")
    .replace(/^export ((?:async )?function\*? (\w+))/gm, "module.exports.$2 = $2;\n$1");
  let code = transpiler.transformSync(original);
  for (const [from, to] of patches)
    if (code === (code = code.replace(from, to))) throw new Error(`a patch no longer applies to ${id}: ${from}`);
  if (id.startsWith("internal/streams/"))
    code = code.replace(/(?<![.\w])Symbol\((?="k)/g, `__annotations.symbol("${basename(id)}", `);
  // The engine must not see a class of streams before that has its twin.
  else if (!/^(node:|internal\/)stream/.test(id))
    code = code.replace(/\brequire\("internal\/stream(s\/[\w-]+)?"\)/g, `(require("node:stream"), $&)`);
  for (const path of TWINS[id.replace(":", "/")] ?? [])
    code += `require("support").twin(module.exports, "${id}", "${path}");\n`;
  if (id.endsWith("promises")) code += "$prelude.keepExports(module.exports);\n";
  return code
    .replace(/\$(debug|assert|bundleError)\(/g, "false && (0)(")
    .replace(/\$debug\b/g, "false")
    .replace(/\$processBindingConstants\b/g, `process.binding("constants")`)
    .replace(/\bprocess\.binding\("(uv|constants)"\)/g, `require("binding/$1")`)
    .replace(/\$getInternalField\(\$asyncContext, 0\)/g, "$sys.context()")
    .replace(/\$putInternalField\(\$asyncContext, 0, /g, "$sys.setContext(")
    .replace(/^ *\w+\.stack;/gm, ";")
    .replace(/^export (?=\{)/m, "module.exports = ")
    .replace(/^export (?=var )/gm, "")
    .replace(/\bnew \$Buffer\(/g, "Buffer.from(")
    .replace(/(?<!\.)\.\$(?!bunNativePtr|data\b|fastPath|kResist|write\b)(?=[a-z])/g, ".")
    .replace(/\$(?=(Promise|Object|Map|Set|Array|Buffer)\b)/g, "");
}

/** What follows it in those helpers of TypeScript, Rollup, esbuild and Rolldown that copy a module. The last two have it in a variable. */
const COPIERS = [
  /(?=\([\w$]+, [\w$]+\);\s*(?:if )?\(![\w$]+ \|\| \("get" in [\w$]+ \? ![\w$]+\.__esModule)/,
  /(?=\([\w$]+, [\w$]+\);\s*Object\.defineProperty\([\w$]+, [\w$]+, [\w$]+\.get \? [\w$]+ : \{)/,
  /(?=[;,])(?<=([\w$]+) = [\w.]+)(?=[^]{0,3000}?get: \(.{0,80},\s+enumerable: !\([\w$]+ = \1\()/,
];
const COPIES_EXPORT = new RegExp(
  `\\bObject\\.getOwnPropertyDescriptor(?:${COPIERS.map(after => after.source).join("|")})`,
  "g",
);
/** With `cuts`, nothing of the program moves. */
export function withSystemLibrary(program: string, system: SystemLibrary, cuts?: number[]) {
  const helper = `${SYSTEM_PREFIX}describeExport`;
  if (!cuts) return system.source + replaceInCode(program, COPIES_EXPORT, () => helper);
  const edits = Array.from(matchesInCode(program, cuts, COPIES_EXPORT), ({ 0: { length }, index }): Edit => [
    index,
    index + length,
    helper.padStart(length),
  ]);
  return system.source + applyEdits(program, edits);
}

const withPrefix = (name: string) =>
  isProvided(name) && !name.includes(":") ? `${isBuiltin(name) ? "node" : "thirdparty"}:${name}` : name;
function modulesNamedBy(program: ProgramText) {
  const patterns = program.has(COMPUTES_MODULES) ? NAMES_MODULE : NAMES_MODULE.slice(0, 1);
  const names = new Set(patterns.flatMap(pattern => program.all(pattern)).map(withPrefix));
  // The engine's channels would not hear what the library publishes.
  if (program.has(COMPUTES_MODULES) && program.has(/\b(subscribe|bindStore)\b/)) names.add("node:diagnostics_channel");
  return names;
}

/** As much of the library as the program may reach, or else all of it. The rest is left to the engine. */
export function systemLibrary(
  text?: string,
  options?: { allowCodeFromDisk?: boolean; without?: string[] },
): SystemLibrary {
  const shares = options?.allowCodeFromDisk && !options.without?.includes("sharing");
  const marks = options?.allowCodeFromDisk ? `\n__readsDisk ${shares ? "__sharesObjects" : ""}` : "";
  const program = text === undefined ? undefined : new ProgramText(text + marks);
  const names = readdirSync(DIRECTORY).sort();
  const areas: Area[] = names.filter(name => name.endsWith(".build.ts")).map(name => require(join(DIRECTORY, name)));
  const data = Object.assign({}, ...areas.map(area => area.data));
  const own = new Map([["support", transpiler.transformSync(readFileSync(SUPPORT, "utf8"))]]);
  /** Whether the program matches the pattern, for the files that have one. */
  const spelled = new Map<string, boolean>();
  for (const name of names.filter(name => name.endsWith(".js"))) {
    const [id, code] = [`./${name.slice(0, -3)}`, readFileSync(join(DIRECTORY, name), "utf8")];
    const pattern = /^\/\/ Spelled: (.*)/m.exec(code)?.[1];
    if (pattern) spelled.set(id, program?.has(new RegExp(pattern)) ?? true);
    own.set(id, transpiler.transformSync(code));
  }
  const tops = [...own.keys()].filter(id => id.endsWith(".top"));
  const top = tops.map(id => own.get(id)).join("");
  const shared = new Set([...top.match(/(?<=^(function|var) )\$\w+/gm)!, "$supplierOf", "$optional", "$endOfOwnFiles"]);

  const providers = new Map<string, string>();
  for (const [id, code] of own)
    for (const [, key] of code.matchAll(/^\$provide\w*\("([^"]+)"/gm))
      if (providers.getOrInsert(key, id) !== id) throw new Error(`two files provide ${key}`);
  const compiled = new Set(areas.flatMap(area => area.compiles ?? []));
  for (const id of shares ? areas.flatMap(area => area.unshared ?? []) : [])
    if (!compiled.delete(id)) (spelled.set(providers.get(id)!, false), providers.delete(id));
  const allModules = [...new Set([...compiled, ...providers.keys().filter(key => /^(node|bun):[^.]+$/.test(key))])];
  const allMembers = [...providers.keys()].filter(key => /^((node|bun):[^.]+\.)?[\w.@]+$/.test(key));

  const needed = new Set<string>();
  const suffix = (id: string) => id.replace(/\W/g, c => (c === "/" ? "__" : "_"));
  const load = (id: string) => (needed.add(id), `${SYSTEM_PREFIX}load_${suffix(id)}()`);
  const provided = (key: string) => `$provided("${key}", ${load(providers.get(key)!)})`;
  function moduleFor(given: string, from?: string) {
    const id = withPrefix(given);
    // A file that provides a module gets the one of src/js.
    if (providers.has(id)) return providers.get(id) === from ? load(id) : provided(id);
    return id.includes(":") && !compiled.has(id) ? `__module("${id}")` : load(id);
  }
  function link(id: string, code: string) {
    const timers = /^function setTimeout\(/m.test(code) ? "" : "$prelude.";
    return code
      .replace(/(?<![\w$]|(?<!\.\.)\.)require\("([^"]+)"\)/g, (_, other) => `(${moduleFor(other, id)})`)
      .replace(/\$(newCppFunction|cpp|bindgen)\("([^"]+)", "([^"]+)"[^)]*\)/g, (_, kind, file, name) => {
        const key = `${basename(file)}:${name}`;
        return providers.has(key) ? provided(key) : `$engine${kind === "cpp" ? "Native" : "Function"}("${key}")`;
      })
      .replace(/(?<![\w$."]|function )(?=set(Timeout|Interval)\((?![\w, ]*\) \{))/g, () => timers)
      .replace(ERROR_CALL, callForError)
      .replace(/(?<![\w$"]|(?<!\.\.)\.)\$\w+/g, (name, at, text) => {
        if (id === "support") return name;
        if (shared.has(name)) return SYSTEM_PREFIX + name.slice(1);
        if (/^\$[a-z]\w\w/.test(name) && text[at + name.length] === "(")
          throw new Error(`${id} calls ${name}, which no *.top.js of runtime/system has`);
        return name;
      })
      .replace(/(?<![\w$]|(?<!\.\.)\.)\$data\.(\w+)/g, (_, name) => `(${JSON.stringify(data[name])})`);
  }

  const [bodies, named] = [new Map<string, string>(), program && modulesNamedBy(program)];
  const fileFor = (key: string) => providers.get(key) ?? key;
  const linkedTop = link("top", top);
  for (const key of [...allModules.filter(id => named?.has(id) ?? true), ...allMembers, ...spelled.keys()])
    if (spelled.get(fileFor(key)) ?? true) needed.add(fileFor(key));
  const codes = new Map<string, string>();
  const patchesOf = (id: string) => areas.flatMap(area => area.patches?.[id] ?? []);
  const codeOf = (id: string) =>
    codes.getOrInsertComputed(id, () => withPlainConstants(id, own.get(id) ?? fromBun(id, patchesOf(id))));
  const privateCodeOf = (id: string) => (withPrefix(id).includes(":") || providers.has(id) ? undefined : codeOf(id));
  for (const id of needed) bodies.set(id, link(id, withImportedConstants(codeOf(id), privateCodeOf)));
  const isIncluded = (key: string) => needed.has(fileFor(key));
  const [modules, members] = [allModules.filter(isIncluded), allMembers.filter(isIncluded)];
  const withOptions = (id: string, code: string) =>
    code.replace(new RegExp(`${SYSTEM_PREFIX}optional\\("([^"]+)"\\)`, "g"), (_, other) => {
      if (isIncluded(withPrefix(other))) return link(id, `require("${other}")`);
      if (!program) throw new Error(`${id} asks for ${other}, which the library never has`);
      return "(void 0)";
    });

  const cases = [
    ...modules.map(id => `case "${id}": return { value: ${moduleFor(id)} };`),
    ...members.map(key => `case "${key}": return $descriptorOf("${key}", ${load(providers.get(key)!)});`),
  ];
  let source = withOptions("top", linkedTop);
  source += link("top", `function $supplierOf(key) { switch (key) {\n${cases.join("\n")}\n} }\n`);
  // The engine keeps the modules that the library names.
  if (program?.has(COMPUTES_MODULES) || program?.has(/\bFunction\((?!"[^"]*"\))|"(node:)?vm"/))
    source += `/* ${JSON.stringify(allModules.filter(id => !isIncluded(id)))} */\n`;
  const countLines = (text: string) => text.split("\n").length - 1;
  const files: SystemLibrary["files"] = [[countLines(source), "internal:system"]];
  const sorted = [...needed].sort();
  const lastOwn = sorted.findLast(id => id.startsWith("./"));
  for (const id of sorted) {
    const mark = id === lastOwn ? `function ${SYSTEM_PREFIX}endOfOwnFiles() {}` : "";
    const [state, body] = [`${SYSTEM_PREFIX}state_${suffix(id)}`, SYSTEM_BODY + suffix(id)];
    const text = `var ${state};
function ${load(id)} { if (!${state}) { $prelude.beginSetup(); try { ${body}(${state} = { exports: {} }); } finally { $prelude.endSetup(); } } return ${state}.exports; }
function ${body}(module) {\n${withOptions(id, bodies.get(id)!)}}${mark}\n`;
    source += text;
    const name = id.includes(":") ? id : id.replace(/^\.\/|^(?=support)/, "internal/system/").replace("/", ":");
    files.push([files.at(-1)![0] + countLines(text), name, own.has(id)]);
  }
  // One wide character would double the size of the program's text.
  source = source.replace(/[^\0-\x7f]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  source = Buffer.from(source, "latin1").toString("latin1");
  return { source: `${source}${SYSTEM_PREFIX}start();\n`, modules, members, files };
}
