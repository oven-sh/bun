// Portions of this file are copied from ESLint, which is under the MIT License:
//
// Copyright OpenJS Foundation and other contributors, <www.openjsf.org>
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

// ------------- the program -------------
//
// It is the body of a function of `require`, of `load`, which is `import()`, and of `native`: the functions of
// src/jsc/bindings/Lint*.cpp. With `native.askText(kind, details, start, end)` and `native.askWords(kind, details, count)` it asks the
// other side for something and reads the answer where it is.
//
// It returns `handle`, which the other side calls. See `wire.rs` for what is said. All of it is synchronous but for loading
// a plugin.

// The program is ASCII, so that it's parsed as one byte per character. It loads no module that it may not need: each costs millions
// of instructions in every realm.
const { pathToFileURL } = Bun;
const nodeModule = require("node:module");
const { createRequire } = nodeModule;
const nodePath = require("node:path");
const { realpathSync } = require("node:fs");

// Rules ask which modules are built in, to tell them from packages. They mean Node.js, where `undici` and `ws` are packages. The
// same is in `evaluate-start.js`.
{
  const isOfBun = name => /^bun(?::|$)/.test(name) || name === "undici" || name === "ws";
  const { isBuiltin } = nodeModule;
  nodeModule.builtinModules = nodeModule.builtinModules.filter(name => !isOfBun(name));
  nodeModule.isBuiltin = name => !isOfBun(name) && isBuiltin(name);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// What a plugin has thrown, as text. To read it runs code of the plugin, which can throw again.
function messageOf(error, read = it => it?.message ?? it) {
  try {
    return String(read(error));
  } catch (second) {
    try {
      return String(second?.message ?? second);
    } catch {
      return "An exception was thrown.";
    }
  }
}

// oxlint's `getErrorMessage`, without the stack frames: V8's `error.stack` starts with `String(error)`.
function saidByOxlint(error) {
  try {
    if (error instanceof Error) return Error.prototype.toString.call(error);
  } catch {}
  return "Unknown error";
}

// ESLint's `createRuleListeners` catches what `create` throws and puts the rule into its message: the other side does that where
// the line is "create". `ex.message = ..` throws itself if `ex` is no object, and these are V8's words for it.
function thrownInCreate(error) {
  if (error === undefined || error === null)
    return [null, `Cannot read properties of ${error} (reading 'message')`, null];
  if (typeof error !== "object" && typeof error !== "function") {
    return [null, `Cannot create property 'message' on ${typeof error} '${String(error)}'`, null];
  }
  return [currentRule.position, messageOf(error, it => `${it.message}`), "create"];
}

const LOAD = 1;
const LINT = 2;
const LOAD_SETTINGS = 3;

const DONE = "0";
const FAILED = "1";
const NEEDS_PLUGINS = "2";
const NEEDS_SETTINGS = "6";

// The content of the message that is being handled.
const MESSAGE = 0;
const START = 1;
const SETTINGS = 2;
const CONFIGURED = 3;
const SELECTORS = 4;
const LOADED = 10;
const PRINTED = 19;
const TYPES = 20;
const TYPE_NAMES = 21;
const WANTED_TYPE = 22;
const TYPE_TABLE = 23;
const TYPE_VALUES = 24;
const WANTED_OF_TYPES = 25;

// What `evaluate-eslint.js` has written for a `RegExp`, and `write_option` for `NaN`.
const revive = (_, value) =>
  Array.isArray(value?.$regexp) ? new RegExp(...value.$regexp) : value?.$number === "NaN" ? NaN : value;

// The first `count` words of the message that is being handled.
function messageWords(count) {
  return native.askWords(MESSAGE, "", count);
}

// The text that the bytes from `start` to `end` of it are in UTF-8. Without `end`: to where it ends.
function messageText(start, end) {
  return native.askText(MESSAGE, "", start, end);
}

function askForJson(kind, details) {
  const json = native.askText(kind, details);
  return json.includes('"$regexp"') || json.includes('"$number"') ? JSON.parse(json, revive) : JSON.parse(json);
}

// ------------- plugins -------------

let cwd = "";
// The rules of the plugins that are loaded: `{ plugin, name }`, by the number that the other side knows them by.
const rules = [];
// The positions of the plugins whose rules are in `rules`.
const loadedPlugins = new Set();
// By where they are, as JSON: `{ name, plugin }` of the plugins that were ever loaded.
const pluginsByLocation = new Map();

// JSON, or `undefined` for what is not.
function asJson(value) {
  try {
    return JSON.parse(stringify(value));
  } catch {
    return undefined;
  }
}

// `JSON.stringify` that keeps an infinite number, which default options have: as a number too large for a double.
function stringify(value) {
  let hasInfinity = false;
  const json = JSON.stringify(value, (_, it) => {
    if (it !== Infinity && it !== -Infinity) return it;
    hasInfinity = true;
    return it > 0 ? "\0+Infinity" : "\0-Infinity";
  });
  return hasInfinity
    ? // A quote inside a string has a backslash before it.
      json.replace(/(?<=^|[[,:])"\\u0000([+-])Infinity"/g, (_, sign) => (sign === "+" ? "1e999" : "-1e999"))
    : json;
}

// What the configuration files that were needed to find a plugin export, by their paths.
const configurations = new Map();

// What is at `path` in what a module exports. Of an ES module that exports something as "module.exports", `require` returns only
// that, which is also what it exports as `default`.
function exportedAt(exported, path) {
  let found = exported;
  for (const name of path) {
    const inner = found?.[name];
    if (inner !== undefined || name !== "default") found = inner;
  }
  return found;
}

// The plugin that an `eslint.config.js` has under `prefix`, and that is where `evaluate-eslint.js` says.
async function locatedPlugin(location, prefix) {
  // `--rulesdir`: a file for each rule, and no module that exports them all.
  if (location.rules !== undefined) {
    return { rules: Object.fromEntries(Object.entries(location.rules).map(([name, file]) => [name, require(file)])) };
  }
  if (location.module !== undefined) {
    // As `require.cache` has it, which is where it was found.
    let found;
    try {
      found = require(location.module);
    } catch {
      // A module that awaits something.
      found = await load(pathToFileURL(location.module).href);
    }
    found = exportedAt(found, location.export);
    // The configuration file can have put it there: `merge(...tseslint.configs.recommended, other)` changes what the module exports.
    if ((found !== null && typeof found === "object") || location.else === undefined) return found;
    return locatedPlugin(location.else, prefix);
  }
  let exported = configurations.get(location.config);
  if (exported === undefined) {
    exported = (await load(pathToFileURL(location.config).href)).default;
    if (typeof exported === "function") exported = exported();
    exported = [await exported].flat(Infinity);
    configurations.set(location.config, exported);
  }
  return exported[location.index].plugins[prefix];
}

const isPathOfPlugin = specifier => /^\.{0,2}[\\/]/u.test(specifier) || nodePath.isAbsolute(specifier);

// The file that `specifier` is: a path, relative to `directory`, or a package that is looked for from there.
function fileOfPlugin(directory, specifier) {
  const wanted = isPathOfPlugin(specifier) ? nodePath.resolve(directory, specifier) : specifier;
  let file;
  try {
    file = createRequire(nodePath.join(directory, "noop.js")).resolve(wanted);
  } catch (error) {
    // A package that can only be imported.
    try {
      file = Bun.resolveSync(wanted, directory);
    } catch {
      throw error;
    }
  }
  // `fs` is what it is called.
  if (!nodePath.isAbsolute(file)) throw new Error(`Cannot find module '${specifier}'`);
  // One file is one plugin, however it is written.
  return realpathSync(file);
}

async function findPlugin([directory, specifier, alias]) {
  const isLocated = typeof directory === "object";
  const isPath = isLocated || isPathOfPlugin(specifier);
  let plugin, file, path;
  if (isLocated) plugin = await locatedPlugin(directory, alias);
  else {
    file = fileOfPlugin(directory, specifier);
    const module = await load(pathToFileURL(file).href);
    plugin = module.default ?? module;
    // Where it is in what `require` returns: that is what is asked where a plugin is located.
    let required;
    try {
      required = require(file);
    } catch {}
    path = required === plugin ? [] : ["default"];
  }
  if (plugin === null || typeof plugin !== "object") {
    throw new TypeError(`A plugin must export an object: ${JSON.stringify(alias ?? specifier)}`);
  }
  // The other side takes `eslint-plugin-` and the like off a name that is no alias.
  let name = alias;
  if (name === null && plugin.meta?.name != null) {
    if (typeof plugin.meta.name !== "string") throw new TypeError("`plugin.meta.name` must be a string if defined");
    name = plugin.meta.name;
  }
  if (name === null && !isPath) name = specifier;
  if (name === null) {
    throw new Error(
      "Plugin must either define `meta.name`, be loaded from an NPM package with a `name` field in `package.json`, or be given an alias in config",
    );
  }
  // `vue` is a package too, and no plugin.
  const hasNothing = !["meta", "rules", "configs", "processors", "languages"].some(key => key in plugin);
  return { name, isAlias: alias !== null, plugin, file, path, hasNothing };
}

// src/runtime/defer_require.js
const lazy = typeof $Bun_lazy === "function" ? $Bun_lazy : undefined;
const ifLoaded = lazy?.ifLoaded ?? ((object, key) => object[key]);

// Where the objects are that the modules which are loaded export: `{ module, export }`, as `locate` in `evaluate-eslint.js` has it.
function exportedObjects() {
  const exported = new Map();
  for (const [module, { exports }] of Object.entries(require.cache)) {
    const note = (value, path) => {
      if (value !== null && typeof value === "object" && !exported.has(value))
        exported.set(value, { module, export: path });
    };
    try {
      note(exports, []);
      for (const name of Object.keys(exports ?? {})) note(ifLoaded(exports, name), [name]);
    } catch {}
  }
  return exported;
}

// Why the last module of a rule could not be loaded.
let whyNoRule = "";

// What `lint` returns if there is something in `toImport`.
const NEEDS_MODULES = Symbol("modules");

// The modules that `import()` has been given, and those that it is still to be given.
const imported = new Set();
let toImport = [];

// `require()` of an ES module fails where `import()` does not: if a CommonJS module that it imports requires another ES module that
// it imports too, as the rules of eslint-plugin-import-x do with `eslint` and `debug`. And what has failed once fails again. After
// `import()` it only looks the module up.
async function importAll(modules) {
  const started = performance.now();
  for (const module of modules) imported.add(module);
  await Promise.allSettled(modules.map(module => load(pathToFileURL(module).href)));
  loadingTime += performance.now() - started;
}

// The rule that is there. `undefined`: it cannot be had without its plugin.
function ruleAt(location) {
  const started = performance.now();
  whyNoRule = "";
  try {
    return exportedAt(require(location.module), location.export);
  } catch (error) {
    whyNoRule = ` ${location.module}: ${messageOf(error)}`;
    return undefined;
  } finally {
    loadingTime += performance.now() - started;
  }
}

// For `position`: the file is asked for, and nothing is loaded.
const ONLY_RESOLVE = -1;

// `position`, `firstRule`: `null` as long as the other side does not know the plugin.
async function loadPlugin([location, position, firstRule]) {
  if (position === ONLY_RESOLVE) return { file: fileOfPlugin(location[0], location[1]) };
  const key = JSON.stringify(location);
  let found = pluginsByLocation.get(key);
  if (found === undefined) {
    const started = performance.now();
    pluginsByLocation.set(key, (found = await findPlugin(location)));
    loadingTime += performance.now() - started;
  }
  const { name, isAlias, plugin, file, path, hasNothing } = found;
  const described = [];
  // Sorted: a plugin that imports its rules all at once has them in another order each time.
  const names = Object.keys(plugin.rules ?? {}).sort();
  if (position === null) for (const it of names) void plugin.rules[it];
  const exported = position === null ? exportedObjects() : null;
  names.forEach((ruleName, i) => {
    // A plugin can load a rule when it is asked for it.
    if (position !== null) rules[firstRule + i] = { plugin, name: ruleName };
    else {
      const rule = plugin.rules[ruleName];
      if (rule === null || (typeof rule !== "object" && typeof rule !== "function")) {
        throw new TypeError(`The rule ${JSON.stringify(ruleName)} must be an object: ${rule}`);
      }
      const meta = rule.meta;
      described.push({
        name: ruleName,
        at: exported.get(rule),
        type: meta?.type,
        fixable: Boolean(meta?.fixable),
        hasSuggestions: meta?.hasSuggestions === true,
        schema: asJson(meta?.schema),
        defaultOptions: asJson(meta?.defaultOptions),
        deprecated: asJson(meta?.deprecated) || undefined,
        replacedBy: asJson(meta?.replacedBy),
      });
    }
  });
  if (position !== null) loadedPlugins.add(position);
  // ESLint's `getObjectId`
  const { name: called, version } = plugin.meta ?? {};
  const id =
    typeof called !== "string" || !called
      ? null
      : typeof version === "string" && version
        ? `${called}@${version}`
        : called;
  return { name, isAlias, id, file, export: path, hasNothing, rules: described };
}

// ------------- types -------------

// What a rule reads from the types and isn't known here. The other side knows this text: `UNKNOWN_TYPE_INFORMATION` in `host.rs`.
// It counts where it is read and not where it is thrown to, because a rule can catch it: typescript-eslint's own rules call the
// type checker in a `try`, and go on without an answer.
class Refusal extends Error {}
function refuse(what) {
  const error = new Refusal(
    `You have used a rule which requires type information that bun lint does not have: ${what}`,
  );
  const position = currentRule?.position;
  if (position !== undefined && !refusals.has(position)) {
    refusals.set(position, fileSettings.freezes ? saidByOxlint(error) : error.message);
  }
  throw error;
}

// What `refuse` threw on the file, by the position of the rule that read it. Such a rule is not called again, and the others
// continue only to show which of them are refused too: the file is linted again without all of these.
let refusals = new Map();

// The error that a rule got when it asked for a type in a file that has none yet, and the rule's position. The file is linted
// again, with types, even if the rule caught it.
let typesRequest = null;

// What the other side is told about the `typesRequest`.
function describeTypesRequest() {
  const { error, position } = typesRequest;
  return FAILED + JSON.stringify([position, fileSettings.freezes ? saidByOxlint(error) : error.message, null]);
}

// True if `error`, which a rule threw, is a refusal, and a rule is left that can be refused. If not, the run ends with it.
function continuesAfter(error) {
  return error instanceof Refusal && refusals.size < (typed?.asked.size ?? 0);
}

function guarded(entry, listener) {
  return function () {
    if (refusals.has(entry.position)) return;
    try {
      Reflect.apply(listener, undefined, arguments);
    } catch (error) {
      if (!continuesAfter(error)) throw error;
    }
  };
}

// To read a member that a look-alike of TypeScript's class `name` lacks is refused.
const refusing = name => ({
  get: (target, key) =>
    key in target || typeof key === "symbol" ? Reflect.get(target, key) : refuse(`${name}.${key}`),
});

// `members` under the name of one of TypeScript's classes.
function lookAlike(name, members) {
  return new Proxy(members, refusing(name));
}

// `ts.TypeFlags` as TypeScript 6 numbers them: a type's first fact has these whatever the `typescript` is.
const ANY = 1;
const STRING_LITERAL = 1 << 10;
const NUMBER_LITERAL = 1 << 11;
const BIGINT_LITERAL = 1 << 12;
const TYPE_PARAMETER = 1 << 19;
const INDEX = 1 << 21;
const TEMPLATE_LITERAL = 1 << 22;
const UNION = 1 << 27;
const INTERSECTION = 1 << 28;
const LITERAL = STRING_LITERAL | NUMBER_LITERAL | BIGINT_LITERAL;

// `wanted` in types.rs.
const STRUCTURE = 1;
const RETURNS = 2;
const ALL_KINDS = 4;

// Where each of a type's `facts` of types.rs is, and how many there are.
const FACT_FLAGS = 0;
const FACT_FLAGS_BEFORE_6 = 1;
const FACT_CALLS = 2;
const FACT_SYMBOL = 4;
const FACT_ID = 5;
const FACT_COUNT = 6;

// Where the parts of a type's record in the table are: see `Table::record` in types.rs. The facts but for the last one begin at
// `RECORD_FACTS`, and `RECORD_CALLS + 1` is where the construct signatures are.
const RECORD_FACTS = 1;
const RECORD_ALIAS = 6;
const RECORD_TRAITS = 7;
const RECORD_INTRINSIC = 8;
const RECORD_VALUE = 9;
const RECORD_TYPES = 10;
const RECORD_CALLS = 11;
const RECORD_WORDS = 13;
// The traits.
const IS_ARRAY = 1;
const IS_TUPLE = 2;
const HAS_SIGNATURES = 4;
const HAS_TYPES = 8;

// Why a symbol's `escapedName` isn't known, by the number that `escaping` in types.rs gives it.
const UNKNOWN_ESCAPED_NAMES = {
  2: "a private name",
  3: "a well-known symbol",
  4: "a symbol without a named declaration",
};

// What a look-alike is made from is under these, so that it takes no name that a rule could read.
const FILE = Symbol("file");
const OWN_ID = Symbol("id");
const OWN_FACTS = Symbol("facts");
const AT = Symbol("at");
const OWN_RECORD = Symbol("record");
const KEPT = Symbol("kept");

// The facts of a stand-in: what a rule gets for a type or a signature that isn't known yet, in a run that doesn't count. It looks
// like TypeScript's `errorType`.
const STAND_IN_FACTS = new Uint32Array([ANY, ANY, 0, 0, 0]);

// The types of a file: what `Host::types_for` and `types.rs` say about them, and the look-alikes made from that. One look-alike is
// made for each type, symbol and signature, because TypeScript has one object for each and rules compare them with `===`.
class FileTypes {
  constructor() {
    const words = (this.words = native.askWords(TYPES, "", 0xffffffff));
    this.asked = new Set(words.subarray(3, 3 + words[0]));
    // 0 without types, 1 with those of the kinds of node that rules have wanted the type of, 2 with those of all.
    this.extent = words[1];
    // What the table has of `STRUCTURE` and `RETURNS`.
    this.has = words[2];
    // Where the rows begin, how many there are, and where the facts begin.
    this.rows = 4 + words[0];
    this.rowCount = this.extent === 0 ? 0 : words[this.rows - 1];
    this.facts = this.rows + this.rowCount * 4;
    this.table = this.names = this.values = null;
    // True once the run on the file is over. What is asked from then on is answered for another run.
    this.ended = false;
    this.types = new Map();
    this.symbols = new Map();
    this.signatures = new Map();
  }

  // The type of a node, or `undefined` if the node has no row. The rows are sorted.
  typeAt(start, end, type) {
    const { words, rows } = this;
    let low = 0;
    let high = this.rowCount;
    while (low < high) {
      const middle = (low + high) >> 1;
      const at = rows + middle * 4;
      const order = words[at] - start || words[at + 1] - end || words[at + 2] - type;
      if (order === 0) {
        const facts = this.facts + (words[at + 3] - 1) * FACT_COUNT;
        return this.typeOf(words[facts + FACT_ID], words, facts);
      }
      if (order < 0) low = middle + 1;
      else high = middle;
    }
    return undefined;
  }

  // True if the table has `what`. If not, the rules run again with it, and the rule gets a stand-in until then.
  wants(what) {
    if ((this.has & what) !== 0) return true;
    native.askWords(WANTED_OF_TYPES, String(what), 0);
    return false;
  }

  // A rule has read `what`, which the table only has for the types that the rows lead to. With the rows of all kinds of node there
  // is no more to have, so it's refused. Until then the rules run again with them, and the rule gets a stand-in.
  lacks(what) {
    if (this.extent !== 1) refuse(what);
    native.askWords(WANTED_OF_TYPES, String(ALL_KINDS), 0);
  }

  // The table, and where its symbols, its signatures and its lists begin.
  read() {
    if (this.table === null) {
      const table = (this.table = native.askWords(TYPE_TABLE, "", 0xffffffff));
      this.symbolsAt = 3 + table[0] * RECORD_WORDS;
      this.signaturesAt = this.symbolsAt + table[1];
      this.listsAt = this.signaturesAt + table[2];
    }
    return this.table;
  }

  // Where the record of the type `id` begins in the table, or -1 if the table hasn't got it. The records are sorted.
  recordOf(id) {
    const table = this.read();
    let low = 0;
    let high = table[0];
    while (low < high) {
      const middle = (low + high) >> 1;
      const at = 3 + middle * RECORD_WORDS;
      if (table[at] === id) return at;
      if (table[at] < id) low = middle + 1;
      else high = middle;
    }
    return -1;
  }

  // The list at `offset` among the table's lists.
  list(offset) {
    const at = this.listsAt + offset;
    return this.table.subarray(at + 1, at + 1 + this.table[at]);
  }

  value(number) {
    return (this.values ??= JSON.parse(native.askText(TYPE_VALUES)))[number - 1];
  }

  // The type `id`, which is an index plus 1, or 0 for a stand-in. `facts` has its facts at `at`. Without them they are in the
  // table, which has every type that it names.
  typeOf(id, facts, at) {
    let known = this.types.get(id);
    if (known === undefined) {
      let record;
      if (id === 0) [facts, at] = [STAND_IN_FACTS, 0];
      else if (facts === undefined) {
        record = this.recordOf(id);
        [facts, at] = [this.table, record + RECORD_FACTS];
      }
      this.types.set(id, (known = new Proxy(new TypeLike(this, id, facts, at, record), TYPE)));
    }
    return known;
  }

  symbolOf(number) {
    if (number === 0) return undefined;
    let known = this.symbols.get(number);
    if (known === undefined) {
      const name = (this.names ??= native.askText(TYPE_NAMES).split("\0"))[number - 1];
      this.symbols.set(number, (known = new Proxy(new SymbolLike(this, number, name), SYMBOL)));
    }
    return known;
  }

  // The signature with the `number` in the table, or a stand-in without one.
  signatureOf(number) {
    let known = this.signatures.get(number);
    if (known === undefined) {
      const returned = number === undefined ? 0 : this.table[this.signaturesAt + number - 1];
      this.signatures.set(number, (known = new Proxy(new SignatureLike(this, returned), SIGNATURE)));
    }
    return known;
  }
}

// `ts.Type`, the one with the index `[OWN_ID]` minus 1. Its facts are `[OWN_FACTS]` from `[AT]`. `[OWN_RECORD]` is where its
// record is in the table, and `undefined` until that is looked up.
class TypeLike {
  constructor(file, id, facts, at, record) {
    this[FILE] = file;
    this[OWN_ID] = id;
    this[OWN_FACTS] = facts;
    this[AT] = at;
    this[OWN_RECORD] = record;
    // What it has answered with and TypeScript has one object for.
    this[KEPT] = null;
  }

  get flags() {
    return this.getFlags();
  }
  // TypeScript 6 has renumbered `ts.TypeFlags`.
  getFlags() {
    const before6 = (installedMajor("typescript") ?? refuse("Type.flags without typescript")) < 6;
    return this[OWN_FACTS][this[AT] + (before6 ? FACT_FLAGS_BEFORE_6 : FACT_FLAGS)];
  }
  get symbol() {
    return this[FILE].symbolOf(this[OWN_FACTS][this[AT] + FACT_SYMBOL]);
  }
  getSymbol() {
    return this.symbol;
  }
  getCallSignatures() {
    return signaturesOf(this, 0);
  }
  getConstructSignatures() {
    return signaturesOf(this, 1);
  }

  isUnion() {
    return isAny(this, UNION);
  }
  isIntersection() {
    return isAny(this, INTERSECTION);
  }
  isUnionOrIntersection() {
    return isAny(this, UNION | INTERSECTION);
  }
  isLiteral() {
    return isAny(this, LITERAL);
  }
  isStringLiteral() {
    return isAny(this, STRING_LITERAL);
  }
  isNumberLiteral() {
    return isAny(this, NUMBER_LITERAL);
  }
  isTypeParameter() {
    return isAny(this, TYPE_PARAMETER);
  }
  isIndexType() {
    return isAny(this, INDEX);
  }

  // Only a union, an intersection and a template literal type have `types`, and the last one's aren't known.
  get types() {
    if (!isAny(this, UNION | INTERSECTION)) {
      return isAny(this, TEMPLATE_LITERAL) ? refuse("Type.types of a template literal type") : undefined;
    }
    const kept = (this[KEPT] ??= {});
    if (kept.types !== undefined) return kept.types;
    const record = recordOf(this);
    if (record === -1) return [];
    const file = this[FILE];
    if ((file.table[record + RECORD_TRAITS] & HAS_TYPES) === 0) refuse("Type.types of more than 16384 types");
    return (kept.types = Array.from(file.list(file.table[record + RECORD_TYPES]), id => file.typeOf(id)));
  }
  // Only an intrinsic type has one.
  get intrinsicName() {
    const record = recordOf(this);
    const number = record === -1 ? 0 : this[FILE].table[record + RECORD_INTRINSIC];
    return number === 0 ? undefined : this[FILE].value(number);
  }
  get aliasSymbol() {
    const record = recordOf(this);
    return record === -1 ? undefined : this[FILE].symbolOf(this[FILE].table[record + RECORD_ALIAS]);
  }
  // Of a literal type: a string, a number, or a `ts.PseudoBigInt`.
  get value() {
    const kept = (this[KEPT] ??= {});
    if (kept.value !== undefined) return kept.value;
    const record = recordOf(this);
    const file = this[FILE];
    const offset = record === -1 ? 0 : file.table[record + RECORD_VALUE];
    if (offset === 0) return undefined;
    const [kind, first, second] = file.list(offset);
    if (kind === 1) return (kept.value = new Float64Array(new Uint32Array([first, second]).buffer)[0]);
    if (kind === 2) return (kept.value = file.value(first));
    return (kept.value = { negative: second === 1, base10Value: file.value(first) });
  }
}

const isAny = (type, flags) => (type[OWN_FACTS][type[AT]] & flags) !== 0;

// Where the record of `type` is in the table, to read what `STRUCTURE` names. -1 for a stand-in, which has none, and in a run
// without `STRUCTURE`, which doesn't count.
function recordOf(type) {
  const file = type[FILE];
  if (type[OWN_ID] === 0 || !file.wants(STRUCTURE)) return -1;
  return (type[OWN_RECORD] ??= file.recordOf(type[OWN_ID]));
}

// `type.getCallSignatures()`, or `type.getConstructSignatures()` with a `kind` of 1. How many there are is among the facts. Which
// ones they are is what `RETURNS` names, so to read one of them wants that. To read how many there are doesn't.
function signaturesOf(type, kind) {
  const kept = (type[KEPT] ??= {});
  const key = kind === 0 ? "calls" : "constructs";
  if (kept[key] !== undefined) return kept[key];
  const file = type[FILE];
  const count = type[OWN_FACTS][type[AT] + FACT_CALLS + kind];
  if (count > 0 && (file.has & RETURNS) !== 0) {
    const record = (type[OWN_RECORD] ??= file.recordOf(type[OWN_ID]));
    if ((file.table[record + RECORD_TRAITS] & HAS_SIGNATURES) !== 0) {
      const numbers = file.list(file.table[record + RECORD_CALLS + kind]);
      return (kept[key] = Array.from(numbers, number => file.signatureOf(number)));
    }
  }
  const what = `Type.${kind === 0 ? "getCallSignatures" : "getConstructSignatures"} of a type that only a signature returns`;
  const get = () => {
    if (file.wants(RETURNS)) file.lacks(what);
    return file.signatureOf(undefined);
  };
  const signatures = new Array(count);
  for (let index = 0; index < count; index++) Object.defineProperty(signatures, index, { get, enumerable: true });
  return (kept[key] = signatures);
}

// `ts.Symbol`, the one with the number `[AT]`.
class SymbolLike {
  constructor(file, number, name) {
    this[FILE] = file;
    this[AT] = number;
    this.name = name;
  }

  getName() {
    return this.name;
  }
  get escapedName() {
    const file = this[FILE];
    // Until the file has `STRUCTURE`, a stand-in.
    if (!file.wants(STRUCTURE)) return this.name;
    const escaping = file.read()[file.symbolsAt + this[AT] - 1];
    if (escaping > 1) refuse(`Symbol.escapedName of ${UNKNOWN_ESCAPED_NAMES[escaping]}`);
    return escaping === 1 ? `_${this.name}` : this.name;
  }
  getEscapedName() {
    return this.escapedName;
  }
}

// `ts.Signature`, which returns the type `[AT]`. A stand-in returns one.
class SignatureLike {
  constructor(file, returned) {
    this[FILE] = file;
    this[AT] = returned;
  }

  getReturnType() {
    return this[FILE].typeOf(this[AT]);
  }
}

// A look-alike of TypeScript's class `name` that belongs to a file. One that a rule has kept from a run that is over, in a variable
// of its module, can be a stand-in, and what it would ask for now is another run's. So to read from it is refused.
const ofFile = name => {
  const { get } = refusing(name);
  const stillOf = target => !target[FILE].ended || refuse(`${name} kept after its file was linted`);
  return { get: (target, key) => (typeof key === "symbol" || stillOf(target)) && get(target, key), stillOf };
};

const SYMBOL = ofFile("Symbol");
const SIGNATURE = ofFile("Signature");
const TYPE = {
  ...ofFile("Type"),
  // Rules test with `in` whether a type has these three. Only a literal type has a `value`.
  has: (target, key) =>
    TYPE.stillOf(target) &&
    (key === "types"
      ? isAny(target, UNION | INTERSECTION | TEMPLATE_LITERAL)
      : key === "intrinsicName"
        ? target.intrinsicName !== undefined
        : key === "value"
          ? isAny(target, LITERAL)
          : key in target),
};

// Of the file: `{ asked, services, file }`. `null` until a rule reads `parserServices`.
let typed = null;

// What typescript-eslint's parser gives with type information, as far as `types.rs` knows it. Only for a rule that has asked for
// types before, by throwing. `null` for any other: a rule that uses types if there are any continues without them.
function typedServices() {
  typed ??= readTypes();
  return typed.asked.has(currentRule?.position) ? typed.services : null;
}

// The major version of the package `name` that the parser of the file would load, or of the parser. `null` if there is none. By the
// name and the module of the parser, `undefined` for one that only the configuration file has.
const installedMajors = new Map();
function installedMajor(name) {
  const known = fileSettings.parser?.module;
  const key = `${name} ${known}`;
  if (!installedMajors.has(key)) {
    const here = nodePath.join(cwd, "noop.js");
    const attempt = get => {
      try {
        return get();
      } catch {
        return undefined;
      }
    };
    const parser = known ?? attempt(() => createRequire(here).resolve("@typescript-eslint/parser/package.json"));
    const versions = [parser ?? here, here].map(it => attempt(() => createRequire(it)(`${name}/package.json`).version));
    installedMajors.set(key, parseInt(versions.find(it => it !== undefined)) || null);
  }
  return installedMajors.get(key);
}

function readTypes() {
  const { emitDecoratorMetadata, experimentalDecorators, isolatedDeclarations } =
    fileSettings.languageOptions.parserOptions;
  const file = new FileTypes();
  const getTypeAtLocation = node => {
    if (file.ended) refuse("parserServices kept after its file was linted");
    if (file.extent === 0) {
      const error = new Error("You have used a rule which requires type information.");
      typesRequest ??= { error, position: currentRule?.position ?? null };
      throw error;
    }
    const kind = [node, node.parent ?? node].map(it => native.typeId(it.type));
    const type = file.typeAt(node.range[0], node.range[1], kind[0]);
    if (type !== undefined) return type;
    if (file.extent !== 1 || kind.includes(undefined)) refuse(`getTypeAtLocation(${node.type})`);
    // The rules run again, with the types of such nodes. Until then this is a stand-in for the type.
    native.askWords(WANTED_TYPE, kind.join(" "), 0);
    return file.typeOf(0);
  };
  // A node of TypeScript's tree is only good for asking about it.
  const nodes = new WeakMap();
  const toTypeScript = new WeakMap();
  // True if the record of `type` has the trait `flag`. Only for a type that is made here.
  const has = (type, flag, what) => {
    if (file.ended) refuse("TypeChecker kept after its file was linted");
    if (type == null || file.types.get(type[OWN_ID]) !== type) refuse(`${what}(?)`);
    const record = recordOf(type);
    return record !== -1 && (file.table[record + RECORD_TRAITS] & flag) !== 0;
  };
  const checker = lookAlike("TypeChecker", {
    getTypeAtLocation: node => getTypeAtLocation(nodes.get(node) ?? refuse("TypeChecker.getTypeAtLocation(?)")),
    isArrayType: type => has(type, IS_ARRAY, "TypeChecker.isArrayType"),
    isTupleType: type => has(type, IS_TUPLE, "TypeChecker.isTupleType"),
  });
  const services = {
    emitDecoratorMetadata: emitDecoratorMetadata === true,
    experimentalDecorators: experimentalDecorators === true,
    isolatedDeclarations: isolatedDeclarations === true,
    program: lookAlike("Program", { getTypeChecker: () => checker }),
    esTreeNodeToTSNodeMap: lookAlike("esTreeNodeToTSNodeMap", {
      get(node) {
        let known = toTypeScript.get(node);
        if (known === undefined) {
          toTypeScript.set(node, (known = lookAlike("Node", {})));
          nodes.set(known, node);
        }
        return known;
      },
    }),
    tsNodeToESTreeNodeMap: lookAlike("tsNodeToESTreeNodeMap", {}),
    getSymbolAtLocation: node => refuse(`getSymbolAtLocation(${node.type})`),
    getTypeAtLocation,
  };
  return { asked: file.asked, services, file };
}

// ------------- ESLint's `context` -------------

// The text of the file, without the byte order mark.
let text = "";
// ESLint's `SourceCode`: src/jsc/bindings/LintSourceCode.cpp. What a `sourceCode` says is about the file that is being linted.
const SourceCode = native.sourceCode(native.TokenStore, [
  program,
  scopeManager,
  () => fileSettings.languageOptions.parserOptions,
  typedServices,
  oxlintScopeManager,
]);
let sourceCode = new SourceCode();

// `new sourceCode.constructor(text, ast)`: ESLint's `SourceCode` for code that a rule has parsed by itself, as eslint-plugin-sonarjs does
// with the text of a comment. It knows the text, the lines, and the nodes, tokens and comments of `ast`, but no scopes.
function parsedSourceCode(textOrConfig, astIfNoConfig) {
  const config = typeof textOrConfig === "string" ? { text: textOrConfig, ast: astIfNoConfig } : textOrConfig;
  const { ast } = config;
  if (!ast) throw new TypeError(`Unexpected empty AST. (${ast})`);
  if (!ast.tokens) throw new TypeError("AST is missing the tokens array.");
  if (!ast.comments) throw new TypeError("AST is missing the comments array.");
  if (!ast.loc) throw new TypeError("AST is missing location information.");
  if (!ast.range) throw new TypeError("AST is missing range information");
  const { tokens, comments } = ast;
  const all = [...tokens, ...comments].sort((a, b) => a.range[0] - b.range[0]);
  const isComment = token => token.type === "Line" || token.type === "Block" || token.type === "Shebang";
  // -1: no limit.
  const within = (list, start, end) => list.filter(it => it.range[0] >= start && (end === -1 || it.range[1] <= end));
  // In the order of the search. `limit`: "skip" or "count", which is what a number means.
  function search(start, end, options, isBackward, limit) {
    let [includeComments, filter, number] = [false, null, undefined];
    if (typeof options === "number") number = options;
    else if (typeof options === "function") filter = options;
    else if (options)
      [includeComments, filter, number] = [!!options.includeComments, options.filter || null, options[limit]];
    let found = within(includeComments ? all : tokens, start, end);
    if (isBackward) found.reverse();
    if (filter) found = found.filter(filter);
    if (limit === "skip") return found.slice(number | 0);
    return typeof number === "number" ? found.slice(0, number | 0) : found;
  }
  const one = (start, end, options, isBackward) => search(start, end, options, isBackward, "skip")[0] ?? null;
  const first = (start, end, options) => search(start, end, options, false, "count");
  const last = (start, end, options) => search(start, end, options, true, "count").reverse();
  function padded(start, end, before, after) {
    const isCount = value => value === undefined || typeof value === "number";
    if (!isCount(before) || !isCount(after)) return first(start, end, before);
    const from = tokens.findIndex(it => it.range[0] >= start);
    const count = within(tokens, start, end).length;
    return from === -1 ? [] : tokens.slice(Math.max(0, from - (before | 0)), from + count + (after | 0));
  }
  function adjacentComments(found) {
    const end = found.findIndex(it => !isComment(it));
    return end === -1 ? found : found.slice(0, end);
  }
  const hasBOM = config.text.charCodeAt(0) === 0xfeff;
  const text = hasBOM ? config.text.slice(1) : config.text;
  const lines = SourceCode.splitLines(text);
  const lineStartIndices = [0];
  for (const match of text.matchAll(/\r\n|[\r\n\u2028\u2029]/gu)) lineStartIndices.push(match.index + match[0].length);
  const visitorKeys = config.visitorKeys || sourceCode.visitorKeys;
  const isNode = value => value !== null && typeof value === "object" && typeof value.type === "string";
  const isOwnKey = key => key !== "parent" && key !== "leadingComments" && key !== "trailingComments" && key[0] !== "_";
  function nodeAt(node, index) {
    if (index < node.range[0] || index >= node.range[1]) return null;
    for (const key of visitorKeys[node.type] || Object.keys(node).filter(isOwnKey)) {
      for (const child of [node[key]].flat()) {
        const found = isNode(child) ? nodeAt(child, index) : null;
        if (found) return found;
      }
    }
    return node;
  }
  function isSpaceBetween(first, second, looksIntoJSXText) {
    if (first.range[0] > second.range[0]) [first, second] = [second, first];
    if (first.range[1] >= second.range[0]) return false;
    const end = one(second.range[0], second.range[1], undefined, false) || second;
    for (let token = one(first.range[0], first.range[1], undefined, true) || first; token !== end;) {
      const next = one(token.range[1], -1, { includeComments: true }, false);
      if (token.range[1] !== next.range[0]) return true;
      if (looksIntoJSXText && next !== end && next.type === "JSXText" && /\s/u.test(next.value)) return true;
      token = next;
    }
    return false;
  }
  const withoutScopes = name => () => {
    throw new Error(`sourceCode.${name}() needs scopes, which bun lint does not have for code that a rule has parsed`);
  };
  return Object.freeze({
    isESTree: ast.type === "Program",
    hasBOM,
    text,
    ast,
    parserServices: config.parserServices || {},
    scopeManager: config.scopeManager || null,
    visitorKeys,
    tokensAndComments: all,
    lines: Object.freeze(lines),
    lineStartIndices,
    getText: (node, before, after) =>
      node ? text.slice(Math.max(node.range[0] - (before || 0), 0), node.range[1] + (after || 0)) : text,
    getLines: () => lines,
    getAllComments: () => comments,
    getLoc: node => node.loc,
    getRange: node => node.range,
    getAncestors(node) {
      const ancestors = [];
      for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) ancestors.unshift(ancestor);
      return ancestors;
    },
    getNodeByRangeIndex: index => nodeAt(ast, index),
    isSpaceBetween: (first, second) => isSpaceBetween(first, second, false),
    isSpaceBetweenTokens: (first, second) => isSpaceBetween(first, second, true),
    getLocFromIndex(index) {
      if (typeof index !== "number") throw new TypeError("Expected `index` to be a number.");
      if (index < 0 || index > text.length) {
        throw new RangeError(
          `Index out of range (requested index ${index}, but source text has length ${text.length}).`,
        );
      }
      const line = index === text.length ? lines.length : lineStartIndices.findLastIndex(start => start <= index) + 1;
      return { line, column: index - lineStartIndices[line - 1] };
    },
    getIndexFromLoc(loc) {
      if (loc === null || typeof loc !== "object" || typeof loc.line !== "number" || typeof loc.column !== "number") {
        throw new TypeError("Expected `loc` to be an object with numeric `line` and `column` properties.");
      }
      const { line, column } = loc;
      const count = lineStartIndices.length;
      if (line <= 0) {
        throw new RangeError(`Line number out of range (line ${line} requested). Line numbers should be 1-based.`);
      }
      if (line > count) {
        throw new RangeError(`Line number out of range (line ${line} requested, but only ${count} lines present).`);
      }
      if (column < 0) throw new RangeError(`Invalid column number (column ${column} requested).`);
      const [start, end] = [lineStartIndices[line - 1], line === count ? text.length + 1 : lineStartIndices[line]];
      if (start + column >= end) {
        const length = Math.min(end, text.length) - start;
        throw new RangeError(
          `Column number out of range (column ${column} requested, but the length of line ${line} is ${length}).`,
        );
      }
      return start + column;
    },
    getScope: withoutScopes("getScope"),
    getDeclaredVariables: withoutScopes("getDeclaredVariables"),
    isGlobalReference: withoutScopes("isGlobalReference"),
    markVariableAsUsed: withoutScopes("markVariableAsUsed"),
    getTokenByRangeStart(offset, options) {
      const token = within(options?.includeComments ? all : tokens, offset, -1)[0];
      return token?.range[0] === offset ? token : null;
    },
    getFirstToken: (node, options) => one(node.range[0], node.range[1], options, false),
    getLastToken: (node, options) => one(node.range[0], node.range[1], options, true),
    getTokenBefore: (node, options) => one(-1, node.range[0], options, true),
    getTokenAfter: (node, options) => one(node.range[1], -1, options, false),
    getFirstTokenBetween: (left, right, options) => one(left.range[1], right.range[0], options, false),
    getLastTokenBetween: (left, right, options) => one(left.range[1], right.range[0], options, true),
    getTokenOrCommentBefore: (node, skip) => one(-1, node.range[0], { includeComments: true, skip }, true),
    getTokenOrCommentAfter: (node, skip) => one(node.range[1], -1, { includeComments: true, skip }, false),
    getFirstTokens: (node, options) => first(node.range[0], node.range[1], options),
    getLastTokens: (node, options) => last(node.range[0], node.range[1], options),
    getTokensBefore: (node, options) => last(-1, node.range[0], options),
    getTokensAfter: (node, options) => first(node.range[1], -1, options),
    getFirstTokensBetween: (left, right, options) => first(left.range[1], right.range[0], options),
    getLastTokensBetween: (left, right, options) => last(left.range[1], right.range[0], options),
    getTokens: (node, before, after) => padded(node.range[0], node.range[1], before, after),
    getTokensBetween: (left, right, padding) => padded(left.range[1], right.range[0], padding, padding),
    commentsExistBetween: (left, right) => within(comments, left.range[1], right.range[0]).length > 0,
    getCommentsBefore: node => adjacentComments(within(all, -1, node.range[0]).reverse()).reverse(),
    getCommentsAfter: node => adjacentComments(within(all, node.range[1], -1)),
    getCommentsInside: node => within(comments, node.range[0], node.range[1]),
  });
}

{
  const constructor = function (textOrConfig, ast) {
    return textOrConfig === undefined ? new SourceCode() : parsedSourceCode(textOrConfig, ast);
  };
  Object.defineProperties(constructor, Object.getOwnPropertyDescriptors(SourceCode));
  Object.setPrototypeOf(constructor, native.TokenStore);
  Object.defineProperty(SourceCode.prototype, "constructor", { value: constructor });
}

let filename = "";
// The file on the disk, if `filename` is that of a block which a processor has found in it.
let physicalFilename = "";
// `{ settings, languageOptions, freezes }` of the file. `freezes`: rules cannot change these or their options, as in oxlint.
let fileSettings = null;
const allSettings = new Map();
// By id: a rule with its options. `own`: what its contexts have of their own.
const configured = new Map();

const isNonArrayObject = value => typeof value === "object" && value !== null && !Array.isArray(value);

// ESLint's `deepMerge`.
function deepMerge(first, second) {
  const result = { ...first, ...second };
  delete result.__proto__;
  for (const key of Object.keys(second)) {
    if (key === "__proto__" || !Object.prototype.propertyIsEnumerable.call(first, key)) continue;
    if (!isNonArrayObject(first[key])) continue;
    if (isNonArrayObject(second[key])) result[key] = deepMerge(first[key], second[key]);
    else if (second[key] === undefined) result[key] = first[key];
  }
  return result;
}

// Settings with something in them that JSON cannot say, like a function: `settings.settings` is merged again, of the objects
// `sources` of the configuration file.
async function loadSettings([id, settings, sources]) {
  const started = performance.now();
  let merged = {};
  for (const { config, index } of sources) merged = deepMerge(merged, (await configObjects(config))[index].settings);
  loadingTime += performance.now() - started;
  allSettings.set(id, { ...settings, settings: merged });
  addParser(settings);
  return DONE;
}

// Where the parser of ESLint itself is, of the `eslint` that is installed.
function espreePath() {
  try {
    const eslint = createRequire(nodePath.join(cwd, "noop.js")).resolve("eslint/package.json");
    return createRequire(eslint).resolve("espree");
  } catch {
    return undefined;
  }
}

// `languageOptions.parser`, with which a rule parses another file than the one that is linted. `parser`: `null`, or what
// `describeParser` in `evaluate-eslint.js` says about it. It is loaded when one of its functions is called.
function addParser({ languageOptions, parser: known, freezes, isLegacy }) {
  let loaded;
  if (known === null) {
    // ESLint's `normalizeLanguageOptions`: "Espree expects this information to be passed in".
    if (!freezes && !isLegacy) languageOptions.parserOptions.sourceType = languageOptions.sourceType;
    const load = path => (path === undefined ? null : require(path));
    const get = () => (loaded ??= load(espreePath())) ?? undefined;
    Object.defineProperty(languageOptions, "parser", { get, enumerable: true, configurable: true });
    return;
  }
  // One that only the configuration file has cannot be called.
  const names = known.module === undefined ? [] : known.functions;
  const functions = names.map(name => [name, (...args) => (loaded ??= ruleAt(known))[name](...args)]);
  languageOptions.parser = { ...known.values, ...Object.fromEntries(functions) };
}

function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// `settings`, which are those of a configuration of oxlint, for a file. `kind`: see `source_type_for_oxlint` in ../host.rs. oxlint decides
// these for each file.
const settingsByKind = new WeakMap();
function settingsFor(settings, kind) {
  let known = settingsByKind.get(settings);
  if (known === undefined) settingsByKind.set(settings, (known = []));
  if (known[kind] === undefined) {
    const sourceType = ["module", "script", "commonjs"][kind & 3];
    const ecmaFeatures = {
      jsx: (kind & 4) === 0,
      globalReturn: sourceType === "commonjs",
      impliedStrict: sourceType === "module",
    };
    const { languageOptions } = settings;
    const parserOptions = { ...languageOptions.parserOptions, sourceType, ecmaFeatures };
    known[kind] = deepFreeze({ ...settings, languageOptions: { ...languageOptions, sourceType, parserOptions } });
  }
  return known[kind];
}

// oxlint's `context.languageOptions`: one object for all files. What differs between files is behind getters, which answer for the
// file being linted.
const oxlintLanguageOptions = once(() => {
  const ecmaFeatures = Object.freeze({
    get jsx() {
      return fileSettings.languageOptions.parserOptions.ecmaFeatures.jsx;
    },
    get globalReturn() {
      return fileSettings.languageOptions.parserOptions.ecmaFeatures.globalReturn;
    },
    get impliedStrict() {
      return fileSettings.languageOptions.parserOptions.ecmaFeatures.impliedStrict;
    },
  });
  const parserOptions = Object.freeze({
    get sourceType() {
      return fileSettings.languageOptions.sourceType;
    },
    ecmaFeatures,
  });
  const VisitorKeys = native.visitorKeys(2);
  let syntax = null;
  const parser = Object.freeze({
    name: "oxlint",
    // The version of oxlint whose plugin API this is.
    version: "1.87.0",
    parse(_code, _options) {
      throw new Error("`context.languageOptions.parser.parse` not implemented yet.");
    },
    VisitorKeys,
    get Syntax() {
      if (syntax === null) {
        syntax = Object.create(null);
        for (const key of Object.keys(VisitorKeys)) syntax[key] = key;
        Object.freeze(syntax);
      }
      return syntax;
    },
    latestEcmaVersion: 17,
    supportedEcmaVersions: Object.freeze([3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]),
  });
  return Object.freeze({
    get sourceType() {
      return fileSettings.languageOptions.sourceType;
    },
    ecmaVersion: 2026,
    parser,
    parserOptions,
    get globals() {
      return fileSettings.languageOptions.globals;
    },
    get env() {
      return fileSettings.languageOptions.env;
    },
  });
});

// What a context had until ESLint 9, which plugins still ask for.
const oldContext = {
  get parserOptions() {
    return fileSettings.freezes ? oxlintLanguageOptions().parserOptions : fileSettings.languageOptions.parserOptions;
  },
  // Only a configuration for ESLint 8 has it.
  get parserPath() {
    return fileSettings.isLegacy ? (fileSettings.parser?.module ?? espreePath() ?? "espree") : undefined;
  },
  get parserServices() {
    return sourceCode.parserServices;
  },
  getCwd() {
    return cwd;
  },
  getFilename() {
    return filename;
  },
  getPhysicalFilename() {
    return physicalFilename;
  },
  getSourceCode() {
    return sourceCode;
  },
  getAncestors() {
    return sourceCode.getAncestors(currentNode);
  },
  getDeclaredVariables(node) {
    return sourceCode.getDeclaredVariables(node);
  },
  getScope() {
    return sourceCode.getScope(currentNode);
  },
  markVariableAsUsed(name) {
    return sourceCode.markVariableAsUsed(name, currentNode);
  },
  // ESLint 8's `DEPRECATED_SOURCECODE_PASSTHROUGHS`. With all of what ESLint 8 has, `@eslint/compat` adds nothing.
  getSource: (...args) => sourceCode.getText(...args),
  getSourceLines: () => sourceCode.getLines(),
  ...Object.fromEntries(
    [
      "getAllComments",
      "getNodeByRangeIndex",
      "getComments",
      "getCommentsBefore",
      "getCommentsAfter",
      "getCommentsInside",
      "getJSDocComment",
      "getFirstToken",
      "getFirstTokens",
      "getLastToken",
      "getLastTokens",
      "getTokenAfter",
      "getTokenBefore",
      "getTokenByRangeStart",
      "getTokens",
      "getTokensAfter",
      "getTokensBefore",
      "getTokensBetween",
    ].map(name => [name, (...args) => sourceCode[name](...args)]),
  ),
};

// ESLint's `FileContext`: what all rules see of a file. There is one for each file, and the contexts of the rules inherit from it.
class FileContext {
  constructor() {
    this.cwd = cwd;
    this.filename = filename;
    this.physicalFilename = physicalFilename;
    this.sourceCode = sourceCode;
    this.languageOptions = fileSettings.languageOptions;
    this.settings = fileSettings.settings;
    Object.freeze(this);
  }

  extend(extension) {
    return Object.freeze(Object.assign(Object.create(this), extension));
  }
}
for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(oldContext))) {
  Object.defineProperty(FileContext.prototype, key, { ...descriptor, enumerable: false });
}

// That of oxlint is one for all files, since `createOnce` gets its context once: what it has is always that of the file being linted.
const oxlintFileContext = Object.freeze(
  Object.defineProperties(
    {
      get cwd() {
        return cwd;
      },
      get filename() {
        return filename;
      },
      get physicalFilename() {
        return physicalFilename;
      },
      get sourceCode() {
        return sourceCode;
      },
      get settings() {
        return fileSettings.settings;
      },
      get languageOptions() {
        return oxlintLanguageOptions();
      },
      extend: FileContext.prototype.extend,
    },
    Object.getOwnPropertyDescriptors(oldContext),
  ),
);

// The rule with its options that has `id`, and is at `position` among those that run on the file. Or the position of its plugin,
// which has to be loaded first. Or `null`: its module is among `toImport`.
function configure(id, position) {
  const { 0: index, 1: options, 2: ruleId, 3: location, 4: pluginPosition } = askForJson(CONFIGURED, String(position));
  const ofPlugin = rules[index];
  if (ofPlugin === undefined && location && !imported.has(location.module)) {
    toImport.push(location.module);
    return null;
  }
  const found = ofPlugin !== undefined ? ofPlugin.plugin.rules[ofPlugin.name] : location && ruleAt(location);
  if (found === undefined || found === null) {
    if (loadedPlugins.has(pluginPosition))
      throw new Error(`The plugin no longer has the rule '${ruleId}'.${whyNoRule}`);
    return pluginPosition;
  }
  // A function is a rule without `meta`, as for ESLint until version 8.
  const rule = typeof found === "function" ? { create: found } : found;
  // `once`: what oxlint's `createOnce` has returned, which is called the first time the rule runs.
  // `reporter`: `{ position, meta, report }`, where `report` is `context.report`. See src/jsc/bindings/LintReport.cpp.
  const entry = { rule, ruleId, own: null, position: 0, once: null, reporter: native.reporter(rule.meta) };
  entry.own = {
    id: ruleId,
    // ESLint leaves them as they are, and rules add to them.
    options: fileSettings.freezes ? deepFreeze(options) : options,
    report: entry.reporter.report,
  };
  configured.set(id, entry);
  return entry;
}

// ------------- listeners -------------

// In the order of the event kinds in `code_path/estree.rs`.
const codePathEventNames = [
  "onCodePathStart",
  "onCodePathEnd",
  "onCodePathSegmentStart",
  "onCodePathSegmentEnd",
  "onUnreachableCodePathSegmentStart",
  "onUnreachableCodePathSegmentEnd",
  "onCodePathSegmentLoop",
];

// By the key of a listener: `{ kind, number, error }`, what `LISTEN` in `wire.rs` knows it by. A selector also has its `text`.
const listenedKeys = new Map();
// The selectors that the other side has not been asked about yet.
let newSelectors = [];

function describeKey(key) {
  let known = listenedKeys.get(key);
  if (known !== undefined) return known;
  const isExit = key.endsWith(":exit");
  const name = isExit ? key.slice(0, -5) : key;
  const type = native.typeId(name);
  const event = codePathEventNames.indexOf(key);
  if (type !== undefined) known = { kind: isExit ? 1 : 0, number: type, error: null };
  else if (event !== -1) known = { kind: 3, number: event, error: null };
  else newSelectors.push((known = { kind: 2, number: -1, error: null, text: key }));
  listenedKeys.set(key, known);
  return known;
}

function describeNewSelectors() {
  if (newSelectors.length === 0) return;
  askForJson(SELECTORS, JSON.stringify(newSelectors.map(it => it.text))).forEach((it, i) => {
    if (typeof it === "string") newSelectors[i].error = it;
    else newSelectors[i].number = it;
  });
  newSelectors = [];
}

// The listeners of the file by their key, `{ entry, listener }` each, and the same by the order in which the keys came.
let groupByKey = new Map();
let groups = [];

// The rule whose code is running, for the message of what it throws.
let currentRule = null;
let currentNode = null;
// `currentRule.rule.create()` is being called.
let isCreating = false;

function addListeners(entry, listeners, canBeRefused) {
  for (const key of Object.keys(listeners)) {
    let listener = listeners[key];
    if (typeof listener !== "function") continue;
    if (canBeRefused) listener = guarded(entry, listener);
    let group = groupByKey.get(key);
    if (group === undefined) {
      groupByKey.set(key, (group = []));
      groups.push(group);
    }
    group.push({ entry, listener });
  }
}

// What `native.listen` is told.
let listenWords = new Uint32Array(64);
// 0: the tree of typescript-estree, which oxlint's is like in every file, 1: that of espree.
let fileDialect = 0;

function dialect() {
  return fileDialect;
}

// Tells the other side that `keys` are listened for. Returns the calls: see `calls.rs`. The nodes come along if there are calls and
// they are not there yet, or if `wantsTree`.
function listen(keys, wantsTree) {
  describeNewSelectors();
  for (const { error } of keys) if (error !== null) throw new SyntaxError(error);
  const length = 1 + 2 * keys.length;
  if (listenWords.length < length) listenWords = new Uint32Array(2 * length);
  // See `LACKS_TREE`, `WANTS_TREE` and `WANTS_ALL_EVENTS` in `wire.rs`.
  listenWords[0] = (nodes.length === 0 ? 1 : 0) | (wantsTree ? 2 : 0) | (fileSettings.isLegacy === true ? 4 : 0);
  for (let i = 0; i < keys.length; i++) {
    listenWords[1 + 2 * i] = keys[i].kind;
    listenWords[2 + 2 * i] = keys[i].number;
  }
  // By index: to take an array apart with `[a, b] =` goes through `Array.prototype`, which a plugin can have changed.
  const answer = native.listen(listenWords, length);
  if (answer[1] !== undefined) nodes = answer[1];
  return answer[0];
}

// The `Program`
function program() {
  if (nodes.length === 0) listen([], true);
  return nodes[0];
}

// Calls the listeners, in ESLint's order.
function traverse() {
  const calls = listen(Array.from(groupByKey.keys(), describeKey), false);
  let emitAt = null;
  for (let at = 0; at < calls.length; at += 2) {
    const what = calls[at];
    const group = groups[calls[at + 1]];
    if (what >= 0x80000000) {
      emitAt ??= openCodePaths();
      emitAt(4 * (what - 0x80000000), group ?? []);
      continue;
    }
    const node = (currentNode = nodes[what]);
    for (let i = 0; i < group.length; i++) {
      const { entry, listener } = group[i];
      currentRule = entry;
      listener(node);
    }
  }
}

// ------------- code paths -------------

// `codePath.origin`, in the order of `Origin` in `code_path/estree.rs`.
const codePathOrigins = ["program", "function", "class-field-initializer", "class-static-block"];
// `native.codePaths` builds the objects. Only ESLint's getters and methods live here.
class CodePath {
  get initialSegment() {
    return this.internal.initialSegment;
  }

  get finalSegments() {
    return this.internal.finalSegments;
  }

  get returnedSegments() {
    return this.internal.returnedForkContext;
  }

  get thrownSegments() {
    return this.internal.thrownForkContext;
  }

  traverseSegments(optionsOrCallback, callback) {
    const hasOptions = typeof optionsOrCallback !== "function";
    const options = (hasOptions && optionsOrCallback) || {};
    const resolvedCallback = hasOptions ? callback : optionsOrCallback;
    const startSegment = options.first || this.internal.initialSegment;
    const lastSegment = options.last;
    const visited = new Set();
    const skipped = new Set();
    const stack = [[startSegment, 0]];
    let segment = null;
    let broken = false;
    const controller = {
      skip() {
        skipped.add(segment);
      },
      break() {
        broken = true;
      },
    };
    const isVisited = prevSegment => visited.has(prevSegment) || segment.isLoopedPrevSegment(prevSegment);
    const isSkipped = prevSegment => skipped.has(prevSegment) || segment.isLoopedPrevSegment(prevSegment);
    while (stack.length > 0) {
      const record = stack.at(-1);
      segment = record[0];
      const index = record[1];
      if (index === 0) {
        const hasPrev = segment.prevSegments.length > 0;
        if (visited.has(segment) || (segment !== startSegment && hasPrev && !segment.prevSegments.every(isVisited))) {
          stack.pop();
          continue;
        }
        visited.add(segment);
        if (skipped.size > 0 && hasPrev && segment.prevSegments.every(isSkipped)) skipped.add(segment);
        else {
          resolvedCallback.call(this, segment, controller);
          if (segment === lastSegment) controller.skip();
          if (broken) break;
        }
      }
      const end = segment.nextSegments.length - 1;
      if (index < end) {
        record[1] += 1;
        stack.push([segment.nextSegments[index], 0]);
      } else if (index === end) {
        record[0] = segment.nextSegments[index];
        record[1] = 0;
      } else stack.pop();
    }
  }
}

class CodePathSegment {
  isLoopedPrevSegment(segment) {
    return this.internal.loopedPrevSegments.includes(segment);
  }
}

const legacyPrototype = Object.defineProperties(
  {},
  {
    ...Object.getOwnPropertyDescriptors(CodePath.prototype),
    currentSegments: {
      get() {
        return this.internal.currentSegments;
      },
      configurable: true,
    },
  },
);
// Templates for `native.codePaths`.
const codePathKeys = ["id", "origin", "upper", "childCodePaths", "internal"];
const codePathShapes = [
  native.shape(CodePath.prototype, codePathKeys, "", 1),
  native.shape(Object.prototype, ["initialSegment", "finalSegments", "returnedForkContext", "thrownForkContext"], null),
  native.shape(
    CodePathSegment.prototype,
    ["id", "nextSegments", "prevSegments", "allNextSegments", "allPrevSegments", "reachable", "internal"],
    "",
    1,
  ),
  native.shape(Object.prototype, ["used", "loopedPrevSegments"], true),
];
// The same for a configuration for ESLint 8, where a code path also has `currentSegments`.
const legacyCodePathShapes = [native.shape(legacyPrototype, codePathKeys, "", 1), ...codePathShapes.slice(1)];

// Makes the code paths of the file. The analysis is finished before the first listener runs, as in ESLint, so a rule sees the
// complete graph from the first event on. Returns `emitAt(at, calls)`, which calls the listeners `calls` for the event that starts at
// `at` in the events, which have four words each: see `code_path/estree.rs`. The events have to come in order.
function openCodePaths() {
  const isLegacy = fileSettings.isLegacy === true;
  const shapesOfPaths = isLegacy ? legacyCodePathShapes : codePathShapes;
  const { 0: paths, 1: segments, 2: events } = native.codePaths(shapesOfPaths, codePathOrigins);
  if (isLegacy) for (const path of paths) path.internal.currentSegments = [];
  // `internal` of the code paths that have started and not ended, to keep `currentSegments` up to date.
  const open = [];
  // The segments that have ended since `currentSegments` was last replaced.
  const ended = [];
  // The start events before this index are in `currentSegments` already.
  let included = 0;
  // That of the event that is being emitted.
  let step = 0;
  const isStart = kind => kind === 2 || kind === 4;
  const isEnd = kind => kind === 3 || kind === 5;
  const kindAt = index => (index < events.length && events[index] === step ? events[index + 1] & 7 : -1);
  // ESLint 8 replaces `currentSegments` once per step, after the last end event and before the first start event. A new
  // segment takes the place of the one that ended. `from`: the index of the first start event, if there is one.
  const replaceCurrentSegments = from => {
    const current = [...open.at(-1).currentSegments];
    const places = ended.map(it => current.indexOf(it));
    let count = 0;
    for (; isStart(kindAt(from + 4 * count)); count++) {
      const segment = segments[events[from + 4 * count + 2]];
      if (count < places.length) current[places[count]] = segment;
      else current.push(segment);
    }
    const removed = places.slice(count);
    open.at(-1).currentSegments = current.filter((_, place) => !removed.includes(place));
    ended.length = 0;
    included = from + 4 * count;
  };
  const emitAt = (at, calls) => {
    step = events[at];
    const kind = events[at + 1] & 7;
    const first = (kind < 2 ? paths : segments)[events[at + 2]];
    if (isLegacy) {
      if (kind === 0) open.push(first.internal);
      else if (isStart(kind) && at >= included) replaceCurrentSegments(at);
    }
    const node = nodes[events[at + 1] >>> 3];
    for (const { entry, listener } of calls) {
      currentRule = entry;
      if (kind === 6) listener(first, segments[events[at + 3]], node);
      else listener(first, node);
    }
    if (isLegacy) {
      if (kind === 1) open.pop();
      else if (isEnd(kind)) {
        ended.push(first);
        if (!isEnd(kindAt(at + 4))) replaceCurrentSegments(at + 4);
      }
    }
  };
  return emitAt;
}

// ------------- a file -------------

function reset() {
  native.endFile();
  text = "";
  sourceCode = new SourceCode();
  nodes = [];
  groupByKey = new Map();
  groups = [];
  if (typed !== null) typed.file.ended = true;
  currentRule = currentNode = typed = typesRequest = null;
  refusals = new Map();
  isCreating = false;
  // Some are left if another rule's `create` or `before` threw. They aren't for the next file.
  afterHooks = [];
  resetScopes();
}

// Returns the positions of the plugins that are missing, if any are, or `NEEDS_SETTINGS`.
function lint() {
  const { 0: flags, 1: plugins, 2: settingsId, 3: count, 4: pathLength, 5: physicalLength } = messageWords(6);
  const words = messageWords(6 + plugins + count);
  // Only the plugins that have a rule which runs on the file, and which no module exports.
  const missing = Array.from(words.subarray(6, 6 + plugins)).filter(position => !loadedPlugins.has(position));
  if (missing.length > 0) return missing;
  const ids = words.subarray(6 + plugins);
  fileSettings = allSettings.get(settingsId);
  if (fileSettings === undefined) {
    if ((flags & 8) !== 0) return NEEDS_SETTINGS;
    allSettings.set(settingsId, (fileSettings = askForJson(SETTINGS)));
    if (fileSettings.freezes) deepFreeze(fileSettings);
    else addParser(fileSettings);
  }
  if (fileSettings.freezes) fileSettings = settingsFor(fileSettings, (flags >> 5) & 7);
  const entries = Array.from(ids, (id, position) => configured.get(id) ?? configure(id, position));
  if (toImport.length > 0) return NEEDS_MODULES;
  const unloaded = new Set(entries.filter(it => typeof it === "number"));
  if (unloaded.size > 0) return [...unloaded];
  const pathStart = 24 + 4 * (plugins + count);
  fileDialect = (flags >> 2) & 1;
  filename = nativePath(messageText(pathStart, pathStart + pathLength), nodePath);
  physicalFilename =
    physicalLength === pathLength ? filename : nativePath(messageText(pathStart, pathStart + physicalLength), nodePath);
  text = messageText(pathStart + pathLength);
  native.beginFile(text, flags);
  const fileContext = fileSettings.freezes ? oxlintFileContext : new FileContext();
  // Only a rule that gets types can read too much from them.
  const asked = (flags & 512) !== 0 ? (typed ??= readTypes()).asked : null;
  for (let position = 0; position < count; position++) {
    const entry = entries[position];
    entry.position = entry.reporter.position = position;
    currentRule = entry;
    // A new context for each file, and a new `sourceCode`, as in ESLint: plugins keep what they know about a file in a `WeakMap`
    // under one of them.
    // ESLint only knows `create`. A rule without it, which ESLint refuses, runs as in oxlint.
    const { create, createOnce } = entry.rule;
    isCreating = true;
    let listeners;
    try {
      listeners =
        typeof createOnce === "function" && (fileSettings.freezes || typeof create !== "function")
          ? listenersOfOnce(entry)
          : entry.rule.create(fileContext.extend(entry.own));
    } catch (error) {
      if (!continuesAfter(error)) throw error;
      listeners = {};
    }
    isCreating = false;
    if (listeners === undefined || listeners === null) {
      throw new Error(`The create() function for rule '${entry.ruleId}' did not return an object.`);
    }
    addListeners(entry, listeners, asked !== null && asked.has(position));
  }
  try {
    if (groups.length > 0) traverse();
  } finally {
    runAfterHooks();
  }
  return null;
}

// The rules whose `after` has to be called when the file is done.
let afterHooks = [];

// oxlint's alternative to `create`: the listeners are made once, `before` is called with each file and can refuse it, `after`
// when the file is done.
function listenersOfOnce(entry) {
  if (entry.once === null) {
    const { before, after, ...listeners } = entry.rule.createOnce(oxlintFileContext.extend(entry.own));
    entry.once = { before, after, listeners };
  }
  const { before, after, listeners } = entry.once;
  if (typeof before === "function" && before() === false) return {};
  if (typeof after === "function") afterHooks.push(entry);
  return listeners;
}

// All of them, whatever one of them throws.
function runAfterHooks() {
  const hooks = afterHooks;
  afterHooks = [];
  let thrown = null;
  for (const entry of hooks) {
    try {
      currentRule = entry;
      entry.once.after();
    } catch (error) {
      thrown ??= { error };
    }
  }
  if (thrown !== null) throw thrown.error;
}

let hasStarted = false;

// ------------- what is loaded -------------

let measuresLoading = false;
// The time that it took to load plugins and processors and that the other side has not been told.
let loadingTime = 0;
// The files that the other side has been told of.
const countedModules = new Set();

function reportLoading() {
  const { statSync } = require("node:fs");
  let bytes = 0;
  const before = countedModules.size;
  for (const file of Object.keys(require.cache)) {
    if (countedModules.has(file) || !nodePath.isAbsolute(file)) continue;
    countedModules.add(file);
    bytes += statSync(file, { throwIfNoEntry: false })?.size ?? 0;
  }
  const modules = countedModules.size - before;
  if (modules > 0 || loadingTime > 0) native.askText(LOADED, JSON.stringify([modules, bytes, loadingTime]));
  loadingTime = 0;
}

// A plugin says once that an option is deprecated, and remembers that in a variable, which each realm has.
function warnOnce(name) {
  const print = console[name];
  // Whether it was held back
  const printed = new Map();
  console[name] = {
    [name](text) {
      if (arguments.length === 1 && typeof text === "string" && /deprecat|warn/i.test(text)) {
        const wasHeldBack = printed.get(text);
        if (wasHeldBack) {
          // It isn't said once after all.
          printed.set(text, false);
          Reflect.apply(print, this, arguments);
        } else if (wasHeldBack === undefined && printed.size < 64) {
          let holdsBack = false;
          try {
            holdsBack = native.askText(PRINTED, name + text) === "1";
          } catch {}
          printed.set(text, holdsBack);
          if (holdsBack) return;
        }
      }
      return Reflect.apply(print, this, arguments);
    },
  }[name];
}

function start() {
  ["log", "warn", "error"].forEach(warnOnce);
  const { cwd: directory, measures } = askForJson(START);
  cwd = directory;
  measuresLoading = measures;
  defineNodes();
  hasStarted = true;
}

// With where in the plugin it was thrown, and without what is not the user's.
function describeLoadError(error) {
  const lines = messageOf(error, it => it?.stack ?? it).split("\n");
  const stack = lines.indexOf("Require stack:");
  if (stack !== -1) lines.length = stack;
  // What it is made of says more than that there are several.
  try {
    if (error instanceof AggregateError) for (const it of error.errors) lines.push(`  ${messageOf(it, String)}`);
  } catch {}
  return lines.filter(it => !/^\s+at .*(?:\bbun-lint-plugins\.js|\(native):\d+/.test(it)).join("\n");
}

// What the engine says, as opposed to a plugin that throws on purpose.
const lacksSomething =
  / is not (?:a |an |defined|iterable)|Cannot (?:access|destructure|find|read|set) |Can't find variable/;

// What the other side calls, with what the message is. Returns the result, or a promise of it.
function handle(kind) {
  if (!hasStarted) start();
  const again = it => (it[0] === FAILED && lacksSomething.test(it) && lazy?.loadAll() ? respond(kind) : it);
  let returned = respond(kind);
  returned = typeof returned === "string" ? again(returned) : returned.then(again);
  if (!measuresLoading) return returned;
  if (typeof returned !== "string") return returned.finally(reportLoading);
  reportLoading();
  return returned;
}

function respond(kind) {
  if (kind >= FORMAT_WITH_PRETTIER) return handleForPrettier();
  if (kind >= LINT_WITH_ESLINT) return handleForEslint(kind);
  if (kind >= PREPROCESS) return handleForProcessor(kind);
  if (kind === LOAD_SETTINGS) {
    return loadSettings(askForJson(MESSAGE)).catch(error => FAILED + describeLoadError(error));
  }
  if (kind === LOAD) {
    return loadPlugin(askForJson(MESSAGE)).then(
      described => DONE + stringify(described),
      error => FAILED + describeLoadError(error),
    );
  }
  try {
    const missing = lint();
    if (missing === NEEDS_MODULES) return importAll(toImport.splice(0)).then(() => respond(kind));
    if (missing === NEEDS_SETTINGS) return `${NEEDS_SETTINGS}[]`;
    if (missing !== null) return NEEDS_PLUGINS + JSON.stringify(missing);
    if (refusals.size > 0) return FAILED + JSON.stringify(Array.from(refusals, it => [it[0], it[1], null]).flat());
    if (typesRequest !== null) return describeTypesRequest();
    const used = usedVariables();
    native.sendReports();
    return used.length === 0 ? DONE : DONE + JSON.stringify(used);
  } catch (error) {
    // Without these rules, it's thrown again.
    if (refusals.size > 0) return FAILED + JSON.stringify(Array.from(refusals, it => [it[0], it[1], null]).flat());
    if (typesRequest !== null && typesRequest.error !== error) return describeTypesRequest();
    // The node is the plugin's to change.
    let line = null;
    try {
      line = Number(currentNode.loc.start.line);
    } catch {}
    if (fileSettings?.freezes)
      return FAILED + JSON.stringify([currentRule?.position ?? null, saidByOxlint(error), line]);
    if (isCreating) return FAILED + JSON.stringify(thrownInCreate(error));
    return FAILED + JSON.stringify([currentRule?.position ?? null, messageOf(error), line]);
  } finally {
    reset();
  }
}

return handle;
