"use dough";
// What a file can ask of who has loaded it
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isBuiltin } from "typed:module";

const ENDS = [".tsx", ".jsx", ".mts", ".ts", ".mjs", ".js", ".cts", ".cjs", ".json"];
const ENDS_REQUIRED = [".tsx", ".ts", ".jsx", ".cts", ".cjs", ".js", ".mjs", ".mts", ".json"];
const told = new WeakMap();

function ResolveMessage() {
  throw new TypeError("ResolveMessage is not constructable");
}

const above = Object.create(Error.prototype), hidden = value => ({ value, writable: true, configurable: true });
for (const name of ["code", "column", "importKind", "level", "line", "message", "position", "referrer", "requireStack", "specifier", "stack"]) {
  Object.defineProperty(above, name, {
    get() {
      return told.get(this)[name];
    },
    set(value) {
      told.get(this)[name] = value;
    },
    configurable: true,
  });
}
Object.defineProperties(above, {
  toJSON: hidden(function toJSON() {
    const { position, message, level, specifier, importKind, referrer } = told.get(this);
    return { name: "ResolveMessage", position, message, level, specifier, importKind, referrer };
  }),
  toString: hidden(function toString() {
    return "ResolveMessage: " + this.message;
  }),
  name: hidden("ResolveMessage"),
  constructor: hidden(ResolveMessage),
  [Symbol.toStringTag]: { value: "ResolveMessage", configurable: true },
  [Symbol.for("nodejs.util.inspect.custom")]: hidden(() => $$unreached(0)),
});
ResolveMessage.prototype = above;

export function missing(specifier, place, isRequired) {
  const referrer = $$pathOf(place), isPath = specifier === "" || specifier.startsWith(".") || specifier.startsWith("/"), isOfNode = specifier.startsWith("node:");
  const name = isPath ? specifier : specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
  const message = isOfNode ? "No such built-in module: " + specifier : isRequired ? `Cannot find module '${specifier}'\nRequire stack:\n- ${referrer}` : `Cannot find ${isPath ? "module" : "package"} '${name}' imported from ${referrer}`;
  const code = isOfNode ? "ERR_UNKNOWN_BUILTIN_MODULE" : isRequired ? "MODULE_NOT_FOUND" : "ERR_MODULE_NOT_FOUND", made = Object.create(above);
  told.set(made, { code, column: 0, importKind: isRequired ? "require-call" : "import-statement", level: "error", line: 0, message, position: null, referrer, requireStack: isRequired ? [referrer] : undefined, specifier, stack: "ResolveMessage: " + message });
  throw made;
}

function variantsOf(path, isRequired) {
  const ends = isRequired ? ENDS_REQUIRED : ENDS, others = /\.jsx?$/.test(path) ? [".ts", ".tsx", ".mts"] : path.endsWith(".mjs") ? [".mts"] : path.endsWith(".cjs") ? [".cts"] : [];
  return [path, ...ends.map(end => path + end), ...others.map(end => path.slice(0, path.lastIndexOf(".")) + end), ...ends.map(end => path + "/index" + end)];
}

/** `known`: what has been compiled, names with `=`. `seen`: for a directory its place with a slash, and all that is in it; `=`, and all packages */
export function asked(given, place, isRequired, known, seen, goesOn) {
  if (isRequired && typeof given !== "string") $$unreached(0);
  const specifier = `${given}`, all = known.split("\0"), listed = seen.split("\0"), after = mark => listed.slice(listed.indexOf(mark) + 1), isMark = it => it === "=" || it.endsWith("/");
  const isUrl = specifier.startsWith("file://");
  if (!isUrl && !specifier.startsWith(".") && !specifier.startsWith("/")) {
    const at = all.indexOf("=" + (isBuiltin(specifier) ? specifier.replace("node:", "") : specifier));
    if (at >= 0 || (goesOn && !isBuiltin(specifier))) return at;
    const names = after("="), name = specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/"), found = names.indexOf(name), end = names.findIndex(isMark);
    if (isBuiltin(specifier) || /[:#?]/.test(specifier.replace("node:", "")) || !listed.includes("=") || (found >= 0 && (end < 0 || found < end))) $$unreached(0);
    return missing(specifier, place, isRequired);
  }
  const path = isUrl ? fileURLToPath(specifier) : resolve($$directoryOf(place), specifier), paths = all.map(it => (it.startsWith("=") ? it : $$pathOf(it))), first = variantsOf(path, isRequired).find(it => paths.includes(it));
  const mark = listed.find(it => it.endsWith("/") && resolve($$pathOf("./" + it)) === dirname(path)), name = path.slice(path.lastIndexOf("/") + 1), stem = name.replace(/\.[cm]?jsx?$/, "");
  if (first !== undefined || goesOn) return paths.indexOf(first);
  const names = mark === undefined ? $$unreached(0) : after(mark), end = names.findIndex(isMark);
  if (specifier.includes("?") || (end < 0 ? names : names.slice(0, end)).some(it => it === name || it.startsWith(stem + "."))) $$unreached(0);
  return missing(specifier, place, isRequired);
}

export function fetching(run) {
  try {
    return run();
  } catch (e) {
    return $$importing("", false, () => {
      throw e;
    });
  }
}

export function urlFrom(specifier, place) {
  return new URL(specifier, pathToFileURL($$pathOf(place))).href;
}

export const ways = { resolve: (specifier, place, options) => $$unreached(0) };

const askers = new Map(), unknown = { get: () => $$unreached(0), set: () => $$unreached(0), configurable: true };

export function askerOf(place, ask, isUnderModule) {
  if (askers.has(place)) return askers.get(place);
  const made = ask.bind(undefined);
  Object.defineProperty(made, "name", { value: "bound require", configurable: true });
  made.resolve = function resolve(specifier, options) {
    return ways.resolve(specifier, place, options);
  };
  Object.setPrototypeOf(made, Object.create(Function.prototype, { cache: unknown, extensions: unknown, main: isUnderModule ? { get: () => undefined, configurable: true } : unknown }));
  askers.set(place, made);
  return made;
}

/** `isRequired`, `isImported`: whether any file asks for it like that */
export function fill(module, place, asker, isRequired, isImported, isAtStart) {
  const path = $$pathOf(place), field = value => ({ value, writable: true, enumerable: true, configurable: true });
  const isTakenForMain = isImported && $$isFirstCommon(module), id = !isTakenForMain ? field(path) : isAtStart ? field(".") : unknown;
  const parent = isTakenForMain ? (isAtStart ? field(null) : unknown) : !isRequired ? field(undefined) : isImported ? unknown : field(Object.create(Object.prototype, { children: unknown, exports: unknown, filename: unknown, id: unknown, loaded: unknown, parent: unknown, path: unknown, paths: unknown, require: unknown }));
  Object.setPrototypeOf(module, Object.create(Object.prototype, { _compile: unknown, children: field([]), filename: field(path), id, loaded: field(true), parent, path: field(dirname(path)), paths: unknown }));
  module.require = asker;
}
