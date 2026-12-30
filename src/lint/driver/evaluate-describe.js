// What the scripts that run configuration files have in common: how a value, a plugin and its rules are written as JSON.

const unserializable = what => ({ $unserializable: what });

// `evaluate-stand-ins.js`: the objects that stand for a module that is not loaded, and that nobody has touched.
const untouched = new Set();
// Who only looks for an object that the configuration has got hold of finds none in what is not loaded.
let isLooking = false;
function look(find) {
  isLooking = true;
  try {
    return find();
  } finally {
    isLooking = false;
  }
}

// src/runtime/defer_require.js
const notLoaded = Symbol();
const ifLoaded =
  typeof $Bun_lazy === "function"
    ? (object, key) => $Bun_lazy.ifLoaded(object, key, notLoaded)
    : (object, key) => object[key];

// `name@version` of a parser, a plugin or a processor: ESLint's `getObjectId`.
function objectId(object) {
  const name = object.name ?? object.meta?.name;
  if (typeof name !== "string" || !name) return null;
  const version = object.version ?? object.meta?.version;
  return typeof version === "string" && version ? `${name}@${version}` : name;
}

// `Registry::floors`, by package: the oldest version whose rules those that are built in say again. An older one runs its
// own. What evaluates a configuration sets it from its argument.
let floors = {};

// The version of the package called `name` that has the file `module`: what the nearest `package.json` above the file says, of
// those that have a name. One without says what kind of modules a directory has. Not `meta.version` of the plugin, which
// `@next/eslint-plugin-next` has not got, and not what is found from where the configuration is: that can be another copy.
function versionOf(module, name) {
  const { dirname, join } = require("node:path");
  for (let directory = dirname(module), above; ; directory = above) {
    let found;
    try {
      found = JSON.parse(fs.readFileSync(join(directory, "package.json"), "utf8"));
    } catch {}
    if (typeof found?.name === "string")
      return found.name === name && typeof found.version === "string" ? found.version : undefined;
    above = dirname(directory);
    if (above === directory) return undefined;
  }
}

// `Plugin::reproduces`: whether the rules that are built in say what those of `version` of the package `name` say.
function reproduces(name, version) {
  if (!Object.hasOwn(floors, name)) return true;
  // What comes before a release, `15.0.0-canary.3`, is older than it.
  const release = it => {
    const found = /^(\d+)\.(\d+)\.(\d+)(-)?/.exec(it ?? "");
    return found && [+found[1], +found[2], +found[3], found[4] ? 0 : 1];
  };
  const isBefore = (a, b) => {
    const at = a.findIndex((part, index) => part !== b[index]);
    return at >= 0 && a[at] < b[at];
  };
  const [installed, floor, ...changes] = [version, ...floors[name]].map(release);
  if (!installed || isBefore(installed, floor)) return false;
  // Nor one that comes before a release with a change, or with one since the minor version before: it has that or hasn't yet.
  const [major, minor, patch, isRelease] = installed;
  const first = [major, Math.max(minor - 1, 0), minor > 0 ? 1 : 0, 0];
  return isRelease === 1 || !changes.some(it => !isBefore(it, first) && !isBefore([major, minor, patch, 1], it));
}

// How a worker for JavaScript plugins gets hold of a plugin: `{ module, export }`, the file of a module that is loaded and
// the path to the plugin in what it exports. `null` if there is no such module: then it is where the configuration has it.
const located = new Map();
// By object: all the modules that export it, as what they export or as the `default` of that. One re-exports what another has.
const exportedBy = new Map();
// The modules that have been looked at.
const scanned = new Set();
// Those of them that may have more to show next time.
const unfinished = new Set();
// What the module that is the configuration file can be called: its path as the system writes it, and that without links.
let ownNames;
// Of the modules that export an object the one counts that exports nothing else, in whatever order they were loaded.
const order = ({ module, export: path }) => `${path.filter(key => key !== "default").length}${path.length}${module}`;
// Looks at those that were loaded since the last time: a plugin can load its rules when it is asked for them.
function scan() {
  if (ownNames === undefined) {
    ownNames = [path, resolve(path)];
    try {
      ownNames.push(fs.realpathSync(path));
    } catch {
      // It is no file: a name stands in its place.
    }
  }
  for (const [module, { exports }] of Object.entries(require.cache)) {
    // What only the configuration file has is not to be had without running it.
    if (scanned.has(module) && !unfinished.delete(module)) continue;
    if (ownNames.includes(module) || untouched.has(exports)) continue;
    scanned.add(module);
    const entriesOf = object => {
      const all = Object.keys(object ?? {}).map(key => [key, ifLoaded(object, key)]);
      const loaded = all.filter(it => it[1] !== notLoaded);
      if (loaded.length < all.length) unfinished.add(module);
      return loaded;
    };
    const note = (value, path) => {
      if (value === null || typeof value !== "object") return;
      const [before, found] = [located.get(value), { module, export: path }];
      if (before === undefined || order(found) < order(before)) located.set(value, found);
      if (path.length === 0 || (path.length === 1 && path[0] === "default")) {
        if (!exportedBy.has(value)) exportedBy.set(value, []);
        if (!exportedBy.get(value).includes(module)) exportedBy.get(value).push(module);
      }
    };
    try {
      note(exports, []);
      // Until ESLint 8 a rule can be a function.
      if (typeof exports === "function" && !located.has(exports)) located.set(exports, { module, export: [] });
      for (const [name, value] of entriesOf(exports)) {
        note(value, [name]);
        if (name === "default" && !untouched.has(value))
          for (const [inner, it] of entriesOf(value)) note(it, [name, inner]);
      }
    } catch {}
  }
}

function locate(plugin) {
  return located.get(plugin) ?? locateWrapped(plugin);
}

// What a package starts with for who requires it and for who imports it, if `module` is one of the two: two builds of one thing.
function buildsOf(module) {
  const [, above, name] =
    /^(.*[\\/])node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)[\\/](?!.*[\\/]node_modules[\\/])/.exec(module) ?? [];
  if (name === undefined) return [];
  const found = [];
  for (const find of [
    () => require("node:module").createRequire(`${above}noop.js`).resolve(name),
    () => Bun.resolveSync(name, above),
  ]) {
    try {
      found.push(fs.realpathSync(find()));
    } catch {}
  }
  return found.includes(module) ? found : [];
}

// The modules that are `plugin`, if there is more than the one that `locate` has.
function otherModulesOf(plugin) {
  scan();
  const modules = exportedBy.get(plugin) ?? [];
  const all = [...new Set([...modules, ...modules.flatMap(buildsOf)])];
  return all.length > 1 ? all : undefined;
}

// By plugin, parser or processor: what `locateDeep` has found.
const locatedDeep = new Map();

// As `locate`, also for what is further inside: `configs.recommended.plugins.x` of a package with configurations.
function locateDeep(plugin) {
  if (!locatedDeep.has(plugin)) locatedDeep.set(plugin, search(plugin));
  return locatedDeep.get(plugin);
}

const search = plugin => look(() => searchIn(plugin));

function searchIn(plugin) {
  scan();
  // `import * as parser from "parser"` of a CommonJS module: what that exports is the `default` of what is imported.
  const isNamespace = plugin?.[Symbol.toStringTag] === "Module" && plugin.default != null;
  const found = locate(plugin) ?? (isNamespace ? locate(plugin.default) : null);
  if (found !== null) return found;
  const pathIn = (value, depth) => {
    if (value === plugin) return [];
    if (depth === 0 || value === null || typeof value !== "object" || untouched.has(value)) return null;
    const prototype = Object.getPrototypeOf(value);
    const isPlain = prototype === Object.prototype || prototype === null || Array.isArray(value);
    if (!isPlain && value[Symbol.toStringTag] !== "Module") return null;
    for (const key of Object.keys(value)) {
      const inner = pathIn(ifLoaded(value, key), depth - 1);
      if (inner !== null) return [key, ...inner];
    }
    return null;
  };
  for (const module of scanned) {
    // Those of plugins and of configurations, not all that these are made of.
    if (!/[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]*eslint[^\\/]*[\\/]/.test(module)) continue;
    try {
      const inner = pathIn(require.cache[module]?.exports, 5);
      if (inner !== null) return { module, export: inner };
    } catch {}
  }
  return null;
}

// `fixupPluginRules` of the `@eslint/compat` that the configuration has loaded, if it has.
let fixupPluginRules = null;

// Where the plugin is that `fixupPluginRules` has made `plugin` of. What it adds to a rule is for an ESLint without the methods
// of ESLint 8, and the workers have these: the plugin runs as it is, and the configuration file need not be run to get at it.
function locateWrapped(plugin) {
  if (fixupPluginRules === null || !plugin?.rules || untouched.has(plugin.rules)) return null;
  const names = Object.keys(plugin.rules).join();
  for (const [candidate, where] of located) {
    // It answers with what it has made of a plugin before.
    if (!candidate.rules || untouched.has(candidate.rules)) continue;
    if (Object.keys(candidate.rules).join() === names && fixupPluginRules(candidate) === plugin) {
      wrapped.set(plugin, candidate);
      return where;
    }
  }
  return null;
}

// By what `fixupPluginRules` has made: what of.
const wrapped = new Map();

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

// What the linter has to know of a plugin before any of its rules runs, as JSON: `plugin_of` in `js_plugin/host.rs` reads it.
// The rules are in the order in which a worker numbers them. `at`: the module that exports the very rule, if there is one. A worker
// loads that, and not the plugin with all its other rules. `isLazy`: a worker says the rest, if it comes to that.
function describe(name, plugin, isWanted = () => true) {
  const names = Object.keys(plugin.rules ?? {}).sort();
  const waits = new Set(names.filter(it => !isWanted(it) && ifLoaded(plugin.rules, it) === notLoaded));
  for (const it of names) if (!waits.has(it)) void plugin.rules[it];
  locateDeep(plugin);
  look(scan);
  const original = wrapped.get(plugin) ?? plugin;
  const rules = names.map(ruleName => {
    if (waits.has(ruleName)) return { name: ruleName, isLazy: true };
    const meta = plugin.rules[ruleName]?.meta;
    return {
      name: ruleName,
      at: locate(original.rules[ruleName]) ?? undefined,
      type: meta?.type,
      fixable: Boolean(meta?.fixable),
      hasSuggestions: meta?.hasSuggestions === true,
      schema: asJson(meta?.schema),
      defaultOptions: asJson(meta?.defaultOptions),
      deprecated: asJson(meta?.deprecated) || undefined,
      replacedBy: asJson(meta?.replacedBy),
    };
  });
  return stringify({ name, rules });
}

// A path as the system writes it, `system` being `node:path`, with `/`: that is how it is read.
function portablePath(path, system) {
  return path.split(system.sep).join("/");
}

// The setting of a rule. ESLint hands the options on as `structuredClone` makes them: it throws at a function, and an instance of
// a class is an object with its properties.
function serializeRule(setting) {
  if (!Array.isArray(setting)) return serialize(setting);
  // `deepMergeArrays` takes the default for an option that is `undefined`.
  const given = setting.slice(0, Math.max(1, setting.findLastIndex(item => item !== undefined) + 1));
  return given.map((item, index) => (index === 0 ? serialize(item) : serializeOption(item, [setting])) ?? null);
}

function serializeOption(value, ancestors) {
  // As V8 says it.
  const uncloneable = why => ({ ...unserializable(typeof value), why });
  if (typeof value === "function" || typeof value === "symbol")
    return uncloneable(`${String(value)} could not be cloned.`);
  if (typeof value !== "object" || value === null || value instanceof RegExp) return serialize(value);
  if (ancestors.includes(value)) return unserializable("circular");
  const inner = [...ancestors, value];
  if (Array.isArray(value)) return value.map(item => serializeOption(item, inner) ?? null);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    let clone;
    try {
      clone = structuredClone(value);
    } catch {
      return uncloneable("Cannot clone object of unsupported type.");
    }
    // What is more than its properties: a `Map`, a `Date`.
    if (Object.getPrototypeOf(clone) !== Object.prototype && !ArrayBuffer.isView(clone)) return serialize(value);
  }
  const entries = Object.entries(value).map(([key, item]) => [key, serializeOption(item, inner)]);
  return Object.fromEntries(entries.filter(([, item]) => item !== undefined));
}

function serialize(value, ancestors = []) {
  switch (typeof value) {
    case "string":
    case "boolean":
      return value;
    case "number":
      // `stringify` keeps what is infinite.
      return Number.isNaN(value) ? unserializable("number") : value;
    case "undefined":
      return undefined;
    case "object":
      break;
    default:
      return unserializable(typeof value);
  }
  if (value === null) return null;
  if (ancestors.includes(value)) return unserializable("circular");
  const inner = [...ancestors, value];
  if (Array.isArray(value)) return value.map(item => serialize(item, inner) ?? null);
  // Options of rules have them. A worker makes it again.
  if (value instanceof RegExp) return { $regexp: [value.source, value.flags] };
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return unserializable(value.constructor?.name ?? "object");
  const entries = Object.entries(value).map(([key, item]) => [key, serialize(item, inner)]);
  return Object.fromEntries(entries.filter(([, item]) => item !== undefined));
}
