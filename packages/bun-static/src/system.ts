// The system library of a program in parts: runtime/system, and the modules of src/js that it compiles. See DESIGN.md.

import { deserialize, serialize } from "bun:jsc";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { basename, join } from "node:path";
import { withImportedConstants, withPlainConstants } from "./constants";
import { product } from "./dist";
import { ownFile } from "./home";
import {
  callForError,
  COMPUTES_MODULES,
  ERROR_CALL,
  isProvided,
  NAMES_MODULE,
  replaceInCode,
  SUPPORT,
  TESTS_FOR_WORKER,
  TWINS,
} from "./library";
import type { PartOptions } from "./parts/front";
import type { Precompiled } from "./parts/precompiled";
import { symbolsIn } from "./parts/symbols";
import { findInCode, matchesInCode } from "./skim";
import { applyEdits, type Edit } from "./sloppy";
import { ProgramText } from "./text";

export interface SystemLibrary {
  /** It goes in front of the program. Neither sees the variables of the other. */
  source: string;
  /** The modules that it replaces, as "node:fs". */
  modules: string[];
  /** The globals and the members of other built-ins that it replaces, as "Bun.spawn" or "node:os.devNull". */
  members: string[];
  /** Those that only a program with static workers has. */
  forThreads: string[];
  /** What stack traces call its modules. */
  files: [lastLine: number, name: string, isOwn?: boolean][];
  /** Where each of its parts starts, and then the program. A file is one part, and has the same position in every program. */
  starts: number[];
  precompiled?: Precompiled;
  /** A comment takes the place of the files that are left out. "padding" is the length of all those. */
  gaps: [from: number, to: number][];
  padding: number;
  /** Of all files, also those that the program lacks. See parts/symbols.ts. */
  symbols: string[];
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
  const original = readFileSync(fileOf(withoutVariant(id)), "utf8")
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
/** The same where the bundler has made one pattern of their variables. It is as long as what takes its place. */
const COPIER_IN_PATTERN =
  /\bgetOwnPropertyDescriptor: ([\w$]+)(?=[\w$,: ]* \} = Object[;,][^]{0,3000}?get: \(.{0,80},\s+enumerable: !\([\w$]+ = \1\()/g;
/** With `cuts`, nothing of the program moves. */
export function withSystemLibrary(program: string, system: SystemLibrary, cuts?: number[]) {
  const helper = `${SYSTEM_PREFIX}describeExport`;
  const inPatterns = cuts ? matchesInCode(program, cuts, COPIER_IN_PATTERN) : findInCode(program, COPIER_IN_PATTERN);
  const defaults = Array.from(inPatterns, ({ 0: { length }, 1: name, index }): Edit => [
    index,
    index + length,
    `0:${name}=${helper}`,
  ]);
  if (defaults.length) program = applyEdits(program, defaults);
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

/** The code of a file, and the files that it needs. */
type Linked = { code: string; needs: string[] };
/** All that is the same for each program. */
interface Catalog {
  /** For the files that have one, the pattern that a program has to match, or false if no program gets it that way. */
  spelled: Map<string, string | false>;
  providers: Map<string, string>;
  own: Set<string>;
  allModules: string[];
  allMembers: string[];
  top: Linked;
  files: Pick<Map<string, Linked>, "get">;
  /** By the argument of "$optional", or by a module, the code that gets it. */
  requires: Pick<Map<string, string>, "get">;
}
/** A file can be compiled twice, with different patches. */
const withoutVariant = (id: string) => id.replace(/#.*/, "");
/** See runtime/system/threads.js. */
const FOR_THREADS = "threads:";
const replacedForThreads = ({ providers }: Catalog) =>
  [...providers.keys()].flatMap(key => (key.startsWith(FOR_THREADS) ? key.slice(FOR_THREADS.length) : []));
const suffix = (id: string) => id.replace(/\W/g, c => (c === "/" ? "__" : "_"));
const loaderOf = (id: string) => `${SYSTEM_PREFIX}load_${suffix(id)}()`;
/** One wide character would double the size of the program's text. */
function narrow(code: string) {
  const escaped = code.replace(/[^\0-\x7f]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return Buffer.from(escaped, "latin1").toString("latin1");
}

function catalogOfSources(shares?: boolean): Catalog {
  const names = readdirSync(DIRECTORY).sort();
  const areas: Area[] = names.filter(name => name.endsWith(".build.ts")).map(name => require(join(DIRECTORY, name)));
  const data = Object.assign({}, ...areas.map(area => area.data));
  const own = new Map([["support", transpiler.transformSync(readFileSync(SUPPORT, "utf8"))]]);
  const spelled: Catalog["spelled"] = new Map();
  for (const name of names.filter(name => name.endsWith(".js"))) {
    const [id, code] = [`./${name.slice(0, -3)}`, readFileSync(join(DIRECTORY, name), "utf8")];
    const pattern = /^\/\/ Spelled: (.*)/m.exec(code)?.[1];
    if (pattern) spelled.set(id, pattern);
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
  const load = (id: string) => (needed.add(id), loaderOf(id));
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

  const linked = (id: string, code: string) => (needed.clear(), { code: narrow(link(id, code)), needs: [...needed] });
  const patchesOf = (id: string) => areas.flatMap(area => area.patches?.[id] ?? []);
  const codes = new Map<string, string>();
  const codeOf = (id: string) =>
    codes.getOrInsertComputed(id, () => withPlainConstants(id, own.get(id) ?? fromBun(id, patchesOf(id))));
  const privateCodeOf = (id: string) => (withPrefix(id).includes(":") || providers.has(id) ? undefined : codeOf(id));
  return {
    ...{ spelled, providers, own: new Set(own.keys()), allModules, allMembers },
    top: linked("top", top),
    files: { get: id => linked(id, withImportedConstants(codeOf(id), privateCodeOf)) },
    requires: { get: id => link("top", moduleFor(id)) },
  };
}

/** The files that the program may reach, or else all of them, in their order. */
function filesFor({ spelled, providers, allModules, allMembers, top, files }: Catalog, program?: ProgramText) {
  const named = program && modulesNamedBy(program);
  const keys = [...allModules.filter(id => named?.has(id) ?? true), ...allMembers, ...spelled.keys()];
  const [needed, found] = [new Set(top.needs), new Map<string, Linked>()];
  for (const id of new Set(keys.map(key => providers.get(key) ?? key))) {
    const pattern = spelled.get(id);
    if (pattern === undefined || (pattern && (program?.has(new RegExp(pattern)) ?? true))) needed.add(id);
  }
  for (const id of needed) for (const other of found.getOrInsert(id, files.get(id)!).needs) needed.add(other);
  return new Map([...needed].sort().map(id => [id, found.get(id)!]));
}
const END_OF_OWN_FILES = `function ${SYSTEM_PREFIX}endOfOwnFiles() {}\n`;
function textOfFile(id: string, code: string) {
  const [state, body] = [`${SYSTEM_PREFIX}state_${suffix(id)}`, SYSTEM_BODY + suffix(id)];
  return `var ${state};
function ${loaderOf(id)} { if (!${state}) { $prelude.beginSetup(); try { ${body}(${state} = { exports: {} }); } catch (error) { ${state} = undefined; throw error; } finally { $prelude.endSetup(); } } return ${state}.exports; }
function ${body}(module) {\n${code}}\n`;
}

type LibraryOptions = PartOptions & { allowCodeFromDisk?: boolean };
interface FixedCatalog extends Catalog {
  /** Where each file is in every program. */
  positions: Map<string, number>;
  endOfOwnFiles: number;
  /** The expressions that depend on the program. Each has become a call of a function outside of the files. */
  varying: string[];
  symbols: string[];
}
const OPTIONAL = new RegExp(`${SYSTEM_PREFIX}optional\\("([^"]+)"\\)`, "g");
const VARYING = new RegExp(`${OPTIONAL.source}|\\bimport\\.meta\\.\\w+`, "g");
/** For such a function, and for all that the library says of a module or a member. */
const [ROOM_OF_VARYING, ROOM_OF_KEY] = [160, 160];

function fixedCatalog(shares?: boolean): FixedCatalog {
  const catalog = catalogOfSources(shares);
  const numbers = new Map<string, number>();
  const withCalls = ({ code, needs }: Linked) => ({
    code: replaceInCode(code, VARYING, text => `${SYSTEM_PREFIX}varying${numbers.getOrInsert(text, numbers.size)}()`),
    needs,
  });
  const top = withCalls(catalog.top);
  const files = new Map(Array.from(filesFor(catalog), ([id, file]) => [id, withCalls(file)]));
  const [varying, positions] = [[...numbers.keys()], new Map<string, number>()];
  const keys = catalog.allModules.length + catalog.allMembers.length + replacedForThreads(catalog).length;
  let [end, endOfOwnFiles] = [top.code.length + ROOM_OF_VARYING * varying.length + ROOM_OF_KEY * keys, 0];
  for (const [id, { code }] of files) {
    if (!endOfOwnFiles && !id.startsWith("./")) end = (endOfOwnFiles = end) + END_OF_OWN_FILES.length;
    positions.set(id, end);
    end += textOfFile(id, code).length;
  }
  const optionals = Array.from(varying.join().matchAll(OPTIONAL), ([, id]) => id);
  const requires = new Map([...optionals, ...catalog.allModules].map(id => [id, catalog.requires.get(id)!]));
  const symbols = [...symbolsIn([top, ...files.values()].map(({ code }) => code).join("\n"))];
  return { ...catalog, top, files, requires, positions, endOfOwnFiles, varying, symbols };
}
export function writeCatalog(directory: string) {
  writeFileSync(join(directory, "catalog"), serialize(fixedCatalog(), { binaryType: "nodebuffer" }));
}
/** These do not change the code of the library. */
const MAY_BE_WITHOUT = ["inference", "closed", "bootstrap"];
function canLink({ sealed, record, profile, observe, check, allowCodeFromDisk, without = [] }: LibraryOptions) {
  const isPlain = !(sealed || record || profile || observe || check || allowCodeFromDisk);
  return isPlain && without.every(name => MAY_BE_WITHOUT.includes(name));
}
/** For all that only searches the text. */
export const withoutGaps = (source: string, system?: Partial<SystemLibrary>) =>
  system?.gaps
    ? applyEdits(
        source,
        system.gaps.map(([from, to]): Edit => [from, to, ""]),
      )
    : source;

function countLines(text: string) {
  let count = 0;
  for (let at = 0; (at = text.indexOf("\n", at) + 1);) count++;
  return count;
}

/** As much of the library as the program may reach, or else all of it. The rest is left to the engine. */
export function systemLibrary(text?: string, options?: LibraryOptions): SystemLibrary {
  const shares = options?.allowCodeFromDisk && !options.without?.includes("sharing");
  let marks = options?.allowCodeFromDisk ? `\n__readsDisk ${shares ? "__sharesObjects" : ""}` : "";
  if (options?.without?.includes("ffi")) marks += "\n__withoutFFI";
  if (options?.without?.includes("clients")) marks += "\n__withoutClients";
  const program = text === undefined || options?.precompiles ? undefined : new ProgramText(text + marks);
  const directory = options && !shares && !options.without?.includes("precompiled") && product("library");
  const catalog: FixedCatalog = directory
    ? deserialize(readFileSync(join(directory, "catalog")))
    : fixedCatalog(shares);
  const [{ providers, allModules, allMembers, requires, top }, needed] = [catalog, filesFor(catalog, program)];
  const isIncluded = (key: string) =>
    needed.has(providers.get(key) ?? key) && !(key === "node:cluster.worker" && program?.has(TESTS_FOR_WORKER));
  const replaced = program && needed.has("./threads") ? replacedForThreads(catalog) : [];
  const isKept = (key: string) => isIncluded(key) && !replaced.includes(key.includes(":") ? key.split(".")[0] : key);
  const [modules, members] = [allModules.filter(isKept), allMembers.filter(isKept)];
  function optional(id: string) {
    if (isIncluded(withPrefix(id))) return `(${requires.get(id)})`;
    if (!program) throw new Error(`a file asks for ${id}, which the library never has`);
    return "(void 0)";
  }
  const withOptions = (code: string) => code.replace(OPTIONAL, (_, id) => optional(id));

  const cases = [
    ...modules.map(id => `case "${id}": return { value: ${requires.get(id)} };`),
    ...members.map(
      key => `case "${key}": return ${SYSTEM_PREFIX}descriptorOf("${key}", ${loaderOf(providers.get(key)!)});`,
    ),
  ];
  for (const key of replaced) {
    (key.includes(":") ? modules : members).push(key);
    cases.push(`case "${key}": return ${SYSTEM_PREFIX}descriptorOf("${FOR_THREADS + key}", ${loaderOf("./threads")});`);
  }
  const functions = catalog.varying.map(
    (code, n) => `function ${SYSTEM_PREFIX}varying${n}() { return ${withOptions(code)};`,
  );
  let head = functions.map(code => code.padEnd(ROOM_OF_VARYING - 2) + "}\n").join("");
  if (head.length > ROOM_OF_VARYING * functions.length) throw new Error("ROOM_OF_VARYING is too small");
  head += `function ${SYSTEM_PREFIX}supplierOf(key) { switch (key) {\n${cases.join("\n")}\n} }\n`;
  // The engine keeps the modules that the library names.
  if (program?.has(COMPUTES_MODULES) || program?.has(/\bFunction\((?!"[^"]*"\))|"(node:)?vm"/))
    head += `/* ${JSON.stringify(allModules.filter(id => !isIncluded(id)))} */\n`;

  const library: SystemLibrary = {
    source: "",
    modules,
    members,
    forThreads: replacedForThreads(catalog).filter(key => !key.includes(":") && !allMembers.includes(key)),
    files: [[0, "internal:system"]],
    starts: [],
    gaps: [],
    padding: 0,
    symbols: catalog.symbols,
  };
  const [{ starts }, fixed] = [library, [] as number[]];
  function skipTo(at: number) {
    const room = at - library.source.length;
    if (!room) return;
    library.gaps.push([at - room, at]);
    library.padding += room;
    library.source += `/*${"~".repeat(room - 5)}*/\n`;
    library.files.at(-1)![0]++;
  }
  function add(code: string, isFixed: boolean) {
    starts.push(library.source.length);
    if (isFixed) fixed.push(library.source.length);
    library.source += code;
    library.files.at(-1)![0] += countLines(code);
  }
  add(top.code, true);
  add(head, false);
  const firstOther = needed.keys().find(id => !id.startsWith("./"));
  for (const [id, { code }] of needed) {
    if (id === firstOther) (skipTo(catalog.endOfOwnFiles), add(END_OF_OWN_FILES, true));
    const name = id.includes(":") ? id : id.replace(/^\.\/|^(?=support)/, "internal/system/").replace("/", ":");
    skipTo(catalog.positions.get(id)!);
    library.files.push([library.files.at(-1)![0], withoutVariant(name), catalog.own.has(id)]);
    add(textOfFile(id, code), true);
  }
  // A part starts with a declaration.
  starts.push(library.source.length);
  library.source += `var ${SYSTEM_PREFIX}end;\n${SYSTEM_PREFIX}start();\n`;
  starts.push(library.source.length);
  if (directory && canLink(options)) library.precompiled = { directory, starts, fixed, writes: !!options.precompiles };
  return library;
}
