"use dough";
import { asciiLower } from "dough";
import { isUtf8 } from "../../bun/simd/utf8.ts";
import * as fs from "../../bun/sys/fs.ts";
import { parseJSON } from "../builtins/json-quick.ts";
import * as E from "../index.ts";
import { JSArray, JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { readUnits } from "../units.ts";
import { carried, dataAt, Held, heldAt, isInside } from "./carried.ts";
import { isHidden, records, unitAt } from "./compiled.ts";
import { aboutEntry, aboutText, sameDirectory } from "./facts.ts";
import { relaxedJSON, textsUnder } from "./formats.ts";
import { variable } from "./net/shared.ts";
import { exported, field, imported, joinAsWritten, keysOf, Leads, packageName, Target, withSlashes } from "./package-maps.ts";
import { dirname, extensionOf, join } from "./system.ts";
import { withGlobal } from "./renewal.ts";

const enum Entry {
  None,
  File,
  Directory,
}

/** The files that were compiled into this executable. The first is the program. */
export const embedded: string[] = E.embeddedText(E.Embedded.Files)?.split("\n") ?? [];

function entryAt(path: string): Entry {
  return E.imaging.isOn ? aboutEntry<Entry>("e", path, true, () => entryNowAt(path)) : entryNowAt(path);
}

function entryNowAt(path: string): Entry {
  if (carried.has(path) || records.has(path)) return Entry.File;
  if (isInside(path) && heldAt(path) === Held.Directory) return Entry.Directory;
  try {
    const kind = fs.kindOf(path, true);
    return kind !== 0 ? (kind === 0o40000 ? Entry.Directory : Entry.File) : embedded.includes(path) ? Entry.File : Entry.None;
  } catch {
    return Entry.None;
  }
}

/** Null if it cannot be read. */
export function readText(path: string): string | null {
  const i = embedded.indexOf(path);
  if (i >= 0) return E.embeddedText(E.Embedded.Files + 1 + i);
  return E.imaging.isOn ? aboutText("t", path, () => textNowAt(path)) : textNowAt(path);
}

/** Null if it has to be read as a text. */
export function readSource(path: string, base: string): E.Source | null {
  const file = withoutQuery(path);
  if (E.imaging.isOn || embedded.includes(file) || carried.has(file) || dataAt(file) !== undefined) return null;
  let digest = "";
  const units = readUnits(file, all => void (digest = E.digestOfUtf8(all)));
  if (units === null) return null;
  const made = new E.Source(path, units, base);
  made.digest = digest;
  return made;
}

/** It is not UTF-8. Bun has ways of its own to read that. */
export function isGarbled(file: string, text: string): boolean {
  if (!text.includes("\ufffd") || !file.startsWith("/")) return false;
  return (E.imaging.isOn ? aboutText("u", file, () => encodingOf(file)) : encodingOf(file)) === "";
}

function encodingOf(file: string): string {
  try {
    return isUtf8(fs.readBytes(file)) ? "utf8" : "";
  } catch {
    return "none";
  }
}

function textNowAt(path: string): string | null {
  const file = carried.get(path) ?? dataAt(path);
  if (file !== undefined) return file.text;
  try {
    return fs.readText(path);
  } catch {
    return null;
  }
}

const realDirectories: Gc<Map<string, string>> = new Map<string, string>();

function followed(path: string, links: int): string {
  if (path === "/") return path;
  const above = dirname(path);
  let real = realDirectories.get(above);
  if (real === undefined) {
    real = followed(above, links);
    realDirectories.set(above, real);
  }
  const here = join(real, path.slice(path.lastIndexOf("/") + 1));
  const target = links > 40 ? null : E.imaging.isOn ? aboutEntry<string | null>("l", here, false, () => linkAt(here)) : linkAt(here);
  return target === null ? here : followed(join(real, target), links + 1);
}

function linkAt(path: string): string | null {
  return fs.kindOf(path, false) === 0o120000 ? fs.readlinkSync(path) : null;
}

export function realPath(path: string): string {
  try {
    return followed(path, 0);
  } catch {
    return path;
  }
}

// ── package.json and tsconfig.json ──

const packages: Gc<Map<string, JSObject | null>> = new Map<string, JSObject | null>();
withGlobal(() => packages.clear());

function packageIn(directory: string): JSObject | null {
  let known = packages.get(directory);
  if (known === undefined) {
    const text = readText(join(directory, "package.json"));
    const made = text === null ? null : E.attempt<JS>(() => parseJSON(text), () => relaxedJSON(text));
    known = made instanceof JSObject && !(made instanceof JSArray) ? made : null;
    packages.set(directory, known);
  }
  return known;
}

/** The directory of the package that has `directory`, or "". */
function packageAround(directory: string): string {
  for (let d = directory; ; d = dirname(d)) {
    if (packageIn(d) !== null) return d;
    if (d === "/") return "";
  }
}

/** "module", "commonjs" or "" */
export function packageType(path: string): string {
  const unit = unitAt(path);
  if (unit !== null) return unit.packageType;
  const type = typeFor(dirname(path));
  return type === "module" || type === "commonjs" ? type : "";
}

const NAME_AND_TYPE = ["name", "type"];
const heads: Gc<Map<string, Gc<string[]> | null>> = new Map<string, Gc<string[]> | null>();
withGlobal(() => heads.clear());

function headIn(directory: string): Gc<string[]> | null {
  let known = heads.get(directory);
  if (known === undefined) {
    const text = readText(join(directory, "package.json"));
    known = text === null ? null : (textsUnder(text, NAME_AND_TYPE) ?? headOf(packageIn(directory)));
    heads.set(directory, known);
  }
  return known;
}

function headOf(found: JSObject | null): Gc<string[]> | null {
  return found && NAME_AND_TYPE.map(key => field(found, key)).map(it => (typeof it === "string" ? it : ""));
}

/** Further up, one without a name does not count. */
function typeFor(directory: string): string {
  for (let d = directory; ; d = dirname(d)) {
    const found = headIn(d);
    if (found !== null && (d === directory || found[0] !== "")) return found[1];
    if (d === dirname(d)) return "";
  }
}

export class Options {
  paths: Gc<Map<string, Gc<string[]>>> = new Map<string, Gc<string[]>>();
  /** What `paths` are relative to. */
  pathsBase = "";
  baseUrl = "";
  private readonly others = new Map<string, JS>();

  get(name: string): JS {
    return this.others.get(name);
  }

  /** As Bun does it, which is not as TypeScript does it */
  read(path: string, depth: int): void {
    const config = relaxedJSON(readText(path) ?? "");
    const directory = dirname(path);
    const parent = field(config, "extends");
    const above = typeof parent === "string" && depth <= 16 && !isInPackage(path) ? joinAsWritten(directory, asPath(parent)) : "/";
    const isExtension = entryAt(above) === Entry.File;
    if (isExtension) this.read(above, depth + 1);
    const options = field(config, "compilerOptions");
    if (!(options instanceof JSObject)) return;
    for (const name of keysOf(options)) {
      const stays = name === "experimentalDecorators" ? isExtension : name === "emitDecoratorMetadata" && this.get(name) === true;
      if (!stays) this.others.set(name, field(options, name));
    }
    const base = field(options, "baseUrl"), paths = field(options, "paths");
    const filled = (text: string): string => asPath(text).split("${configDir}").join(directory + "/");
    if (typeof base === "string" && base !== "") this.baseUrl = join(directory, filled(base));
    if (!(paths instanceof JSObject) || paths instanceof JSArray) return;
    const isValid = (to: string): boolean => hasOneStarAtMost(to) && (typeof base === "string" || isRelative(to));
    this.paths = new Map<string, Gc<string[]>>();
    this.pathsBase = directory;
    for (const key of keysOf(paths).filter(hasOneStarAtMost)) {
      const list = field(paths, key), targets: string[] = [];
      for (const to of list instanceof JSArray ? E.listOf(list) : []) if (typeof to === "string") targets.push(filled(to));
      if (targets.some(isValid)) this.paths.set(key, targets.filter(isValid));
    }
  }
}

const isInPackage = (path: string): boolean => path.includes("/node_modules/");
const asPath = (written: string): string => (written.startsWith("/") ? written : withSlashes(written));
const hasOneStarAtMost = (pattern: string): boolean => pattern.indexOf("*") === pattern.lastIndexOf("*");

const NO_OPTIONS = new Options();
const optionsByDirectory: Gc<Map<string, Options>> = new Map<string, Options>();

/** What the nearest tsconfig.json says about how to read a file */
export function optionsIn(directory: string): Options {
  return isInPackage(directory) ? NO_OPTIONS : nearestOptions(directory);
}

const configIn = (directory: string): string | undefined => ["tsconfig.json", "jsconfig.json"].map(name => join(directory, name)).find(p => entryAt(p) === Entry.File);

/** What is in no directory goes by those of the program. */
export function optionsFor(path: string): Options {
  if (!isURL(path)) return optionsIn(dirname(path));
  const startedIn = (started.directory ??= process.cwd());
  return configIn(startedIn) === undefined ? NO_OPTIONS : optionsIn(startedIn);
}

function nearestOptions(directory: string): Options {
  const known = optionsByDirectory.get(directory);
  if (known !== undefined) return known;
  optionsByDirectory.set(directory, NO_OPTIONS);
  const path = configIn(directory);
  const made = path !== undefined ? new Options() : directory === "/" ? NO_OPTIONS : nearestOptions(dirname(directory));
  if (path !== undefined) made.read(path, 0);
  optionsByDirectory.set(directory, made);
  return made;
}

/** It is noted when it is first asked for, or left. */
export const started = { directory: null as string | null };

/** Bun reads all files by what the tsconfig.json says that is right where it has been started. */
export function differsFromProgram(directory: string, startedIn: string, names: string[]): boolean {
  const nearest = optionsIn(directory), found = optionsIn(startedIn);
  const ofProgram = startedIn === "/" || found !== optionsIn(dirname(startedIn)) ? found : NO_OPTIONS;
  return nearest !== ofProgram && names.some(name => nearest.get(name) !== ofProgram.get(name));
}

// ── files ──

const FOR_IMPORT: Gc<string[]> = [".tsx", ".jsx", ".mts", ".ts", ".mjs", ".js", ".cts", ".cjs", ".json"];
const FOR_REQUIRE: Gc<string[]> = [".tsx", ".ts", ".jsx", ".cts", ".cjs", ".js", ".mjs", ".mts", ".json", ".node"];
const FOR_IMPORT_IN_PACKAGES: Gc<string[]> = [".mjs", ".jsx", ".mts", ".js", ".cjs", ".tsx", ".ts", ".cts", ".json"];
const FOR_REQUIRE_IN_PACKAGES: Gc<string[]> = [".jsx", ".cjs", ".js", ".mjs", ".mts", ".tsx", ".ts", ".cts", ".json", ".node"];
const FOR_MAIN = [".js", ".cjs", ".cts", ".tsx", ".ts", ".jsx", ".json"];

function orderFor(isRequire: boolean, inPackage: boolean): Gc<string[]> {
  return isRequire ? (inPackage ? FOR_REQUIRE_IN_PACKAGES : FOR_REQUIRE) : inPackage ? FOR_IMPORT_IN_PACKAGES : FOR_IMPORT;
}

function withOneOf(extensions: string[], path: string): string | null {
  for (const e of extensions) if (entryAt(path + e) === Entry.File) return path + e;
  return null;
}

/** `./a.js` also stands for `./a.ts`. */
function asTypeScript(path: string): string | null {
  const e = extensionOf(path), stem = path.slice(0, path.length - e.length);
  if (e === ".js" || e === ".jsx") return withOneOf([".ts", ".tsx", ".mts"], stem);
  return (e !== ".mjs" && e !== ".cjs") || isInPackage(path) ? null : withOneOf([e === ".mjs" ? ".mts" : ".cts"], stem);
}

/** A `/` at the end only keeps extensions from being added. */
function asFile(written: string, order: string[]): string | null {
  const path = join("/", written);
  return entryAt(path) === Entry.File ? path : ((path === written ? withOneOf(order, path) : null) ?? asTypeScript(path));
}

function byField(directory: string, name: string, order: string[]): string | null {
  const value = field(packageIn(directory), name);
  if (typeof value !== "string" || value === "") return null;
  const path = joinAsWritten(directory, asPath(value));
  return asFile(path, order) ?? withOneOf(order, join(path, "index"));
}

function inDirectory(directory: string, order: string[]): string | null {
  const named = field(packageIn(directory), "main"), index = join(directory, "index");
  const main = byField(directory, "main", FOR_MAIN);
  if (main !== null) return main;
  const other = byField(directory, "module", order) ?? byField(directory, "jsnext:main", order);
  const comesFirst = other === null || (typeof named === "string" && named !== "") ? null : withOneOf(FOR_MAIN, index);
  return comesFirst ?? other ?? withOneOf(order, index);
}

function fileOrDirectory(written: string, order: string[]): string | null {
  const path = join("/", written);
  return asFile(written, order) ?? (entryAt(path) === Entry.Directory ? inDirectory(path, order) : null);
}

// ── `exports`, `imports` and `paths` ──

function atTarget(target: Target, home: string, order: string[], isRequire: boolean): string | null {
  const leads = target.leads, path = join(home, "." + target.path);
  if (leads === Leads.Nowhere) return null;
  if (leads === Leads.ToFileOrDirectory) return fileOrDirectory(path, order);
  const entry = entryAt(path);
  if (entry === Entry.File) return path;
  if (leads === Leads.ToFile) return entry === Entry.None ? asTypeScript(path) : null;
  return (extensionOf(path) === "" ? withOneOf(orderFor(isRequire, isInPackage(dirname(path))), path) : null) ?? asTypeScript(path);
}

function byExports(exports: JS, subpath: string, home: string, isRequire: boolean): string | null {
  const at = (it: string): string | null => atTarget(exported(exports, it, isRequire), home, orderFor(isRequire, true), isRequire);
  const found = at(subpath) ?? (extensionOf(subpath) === ".js" ? at(subpath.slice(0, -3)) : null);
  return found ?? (subpath === "./package.json" ? join(home, subpath) : null);
}

function byImports(imports: JS, name: string, home: string, isRequire: boolean): string | null {
  const target = imported(imports, name, isRequire);
  if (target.leads !== Leads.ToPackage) return atTarget(target, home, orderFor(isRequire, false), isRequire);
  return keyOfBuiltin(target.path) ?? inPackages(target.path, home, isRequire, true);
}

/** The key with a `*` that fits `name` best, or "". */
function bestPattern(keys: string[], name: string): string {
  let best = "";
  for (const key of keys) {
    const star = key.indexOf("*");
    if (star < 0 || name.length < key.length - 1 || !name.startsWith(key.slice(0, star)) || !name.endsWith(key.slice(star + 1))) continue;
    const old = best.indexOf("*");
    if (star > old || (star === old && key.length > best.length)) best = key;
  }
  return best;
}

function byPaths(options: Options, name: string, order: string[]): string | null {
  const paths = options.paths, base = options.baseUrl || options.pathsBase;
  if (paths.size === 0) return null;
  const key = bestPattern([...paths.keys()], name), star = key.indexOf("*");
  const matched = key === "" ? "" : withSlashes(name.slice(star, name.length - (key.length - star - 1)));
  const first = (targets: string[], isPattern: boolean): string | null => {
    for (const to of targets.filter(it => ![".d.ts", ".d.mts", ".d.cts"].some(end => asciiLower(it.slice(-end.length)) === end))) {
      const filled = isPattern ? to.split("*").join(matched) : to;
      const found = fileOrDirectory(joinAsWritten(base, to.startsWith("/") ? filled : "./" + filled), order);
      if (found !== null) return found;
    }
    return null;
  };
  return first(paths.get(name) ?? [], false) ?? first(key === "" ? [] : paths.get(key)!, true);
}

export function searchPaths(directory: string): string[] {
  const all: string[] = [];
  for (let d = directory; ; d = dirname(d)) {
    if (!d.endsWith("/node_modules")) all.push(join(d, "node_modules"));
    if (d === "/") return all;
  }
}

export function hasPackages(directory: string): boolean {
  return searchPaths(directory).some(it => entryAt(it) === Entry.Directory);
}

function byOptions(name: string, directory: string, order: string[]): string | null {
  const options = nearestOptions(directory), base = options.baseUrl;
  return byPaths(options, name, order) ?? (base === "" ? null : fileOrDirectory(joinAsWritten(base, withSlashes(name)), order));
}

function inPackages(name: string, directory: string, isRequire: boolean, isOfImports: boolean): string | null {
  const usual = orderFor(isRequire, false), told = byOptions(name, directory, usual);
  if (told !== null) return told;
  const around = packageAround(directory), own = around === "" ? null : packageIn(around);
  const imports = field(own, "imports"), ownExports = field(own, "exports");
  if (name.startsWith("#") && !isOfImports && imports != null) return byImports(imports, name, around, isRequire);
  const written = packageName(name), subpath = "." + name.slice(written.length), version = written.indexOf("@", 1);
  const isProper = written !== "" && !written.startsWith(".") && !written.includes("\\") && !written.includes("%");
  if (isProper && field(own, "name") === written && ownExports != null) return byExports(ownExports, subpath, around, isRequire);
  const path = isRequire && !isOfImports ? name : withSlashes(name);
  for (const modules of searchPaths(directory)) {
    if (entryAt(modules) !== Entry.Directory) continue;
    const home = join(modules, version < 0 ? written : written.slice(0, version));
    const isThere = isProper && entryAt(home) === Entry.Directory, exports = isThere ? field(packageIn(home), "exports") : null;
    if (exports != null) return byExports(exports, subpath, home, isRequire);
    const found = fileOrDirectory(joinAsWritten(modules, path), orderFor(isRequire, isThere));
    if (found !== null) return found;
  }
  for (const place of variable("NODE_PATH").split(":").filter(it => it !== "")) {
    const from = place.startsWith("/") ? "/" : E.imaging.isOn ? sameDirectory() : process.cwd();
    const found = fileOrDirectory(joinAsWritten(join(from, place), path), usual);
    if (found !== null) return found;
  }
  return null;
}

export function isRelative(name: string): boolean {
  return name.startsWith("./") || name.startsWith("../") || name.startsWith("/") || name === "." || name === "..";
}

function locate(name: string, directory: string, isRequire: boolean): string | null {
  if (!isRelative(name)) return name === "" ? null : inPackages(name, directory, isRequire, false);
  const last = name.slice(name.lastIndexOf("/") + 1);
  const path = joinAsWritten(directory, (isRequire ? name : asPath(name)) + (last === "." || last === ".." ? "/" : ""));
  if (!name.startsWith("/")) return fileOrDirectory(path, orderFor(isRequire, isInPackage(join("/", path))));
  return byPaths(nearestOptions(directory), path, orderFor(isRequire, false)) ?? fileOrDirectory(path, orderFor(isRequire, false));
}

export const builtinNames = new Set<string>();
const resolved: Gc<Map<string, string>> = new Map<string, string>();
if (E.imaging.isOn) E.ledgers.push(new E.Register<string, string>(realDirectories, true), new E.Register<string, string>(resolved, true));
if (E.imaging.isOn) E.ledgers.push(new E.Register<string, JSObject | null>(packages, true), new E.Register<string, Options>(optionsByDirectory, true));

/** It has the text, or stands for it. */
export function isURL(name: string): boolean {
  return name.startsWith("data:") || name.startsWith("blob:");
}

export function withoutQuery(path: string): string {
  const i = path.indexOf("?");
  if (i >= 0 && isHidden(path) && !records.has(path.slice(0, i)) && !carried.has(path.slice(0, i))) return path;
  return i < 0 || (entryAt(path.slice(0, i)) !== Entry.File && entryAt(path) === Entry.File) ? path : path.slice(0, i);
}

const NOT_OF_NODE = "bun ws undici node-fetch isomorphic-fetch @vercel/fetch utf-8-validate abort-controller".split(" ");
export const aliases = new Map<string, string>([
  ["sys", "node:util"],
  ["node:sys", "node:util"],
  ["ffi", "bun:ffi"],
  ["ws/lib/websocket", "ws"],
  ["abort-controller/polyfill", "abort-controller"],
  ["next/dist/compiled/ws", "ws"],
  ["next/dist/compiled/node-fetch", "node-fetch"],
  ["next/dist/compiled/undici", "undici"],
]);

function isOfNode(name: string): boolean {
  return builtinNames.has(name) && !name.includes(":") && !name.startsWith("internal/") && !NOT_OF_NODE.includes(name);
}

export const internals = { areExposed: (): boolean => false, has: (name: string): boolean => false };

function exposedAs(name: string): string | null {
  const isPublic = name === "internal/cluster/round_robin_handle";
  const own = isPublic ? "internal/bun/cluster/RoundRobinHandle" : "internal/bun/" + name.slice(9);
  return internals.has(own) && (isPublic || internals.areExposed()) ? own : null;
}

/** What a built-in module is registered as */
export function keyOfBuiltin(name: string): string | null {
  if (name.startsWith(".") || name.startsWith("/")) return null;
  const alias = aliases.get(name);
  if (alias !== undefined) return alias;
  if (builtinNames.has(name)) return isOfNode(name) ? "node:" + name : name;
  if (name.startsWith("internal/")) return exposedAs(name) === null ? null : name;
  return name.startsWith("node:") && isOfNode(name.slice(5)) ? name : null;
}

/** `bun:fs` stands for `fs`. */
export function withoutPrefixOfBun(name: string): string {
  const rest = name.slice(4);
  const isBehind = name.startsWith("bun:") && !builtinNames.has(name) && (isOfNode(rest) || rest === "sys") && !rest.endsWith("/iter");
  return isBehind ? rest : name;
}

/** What `builtin` takes */
export function nameOfBuiltin(key: string): string | null {
  if (key.startsWith("/") || (key === "bun:internal-for-testing" && !internals.areExposed())) return null;
  if (key.startsWith("internal/")) return exposedAs(key);
  return builtinNames.has(key) ? key : key.startsWith("node:") && isOfNode(key.slice(5)) ? key.slice(5) : null;
}

/** The real path of the file, or the key of a built-in module. */
export function resolve(name: string, from: string, isRequire: boolean): string | null {
  const key = keyOfBuiltin(name);
  if (key !== null) return key;
  if (isURL(name)) return name;
  const query = name.indexOf("?");
  if (query < 0) return resolveFile(name, from, isRequire);
  const file = resolveFile(name.slice(0, query), from, isRequire);
  return file === null ? null : file + name.slice(query);
}

export function resolveFile(name: string, from: string, isRequire: boolean): string | null {
  const directory = isURL(from) ? process.cwd() : dirname(from);
  const key = (isRequire ? "r" : "i") + directory + "\0" + name;
  const known = resolved.get(key);
  if (known !== undefined) return known;
  const found = locate(name, directory, isRequire);
  if (found === null) return null;
  const real = found.startsWith("/") ? realPath(found) : found;
  if (E.imaging.isOn && real !== found && variable("NODE_PRESERVE_SYMLINKS") === "1") E.refuse("links are kept");
  resolved.set(key, real);
  if (E.isTiered) E.noteImport(from, real);
  return real;
}

function forgetFrom<T>(all: Map<string, T>, size: int): void {
  for (const key of [...all.keys()].slice(size)) all.delete(key);
}

/** All that they would stand for now. It may be something else by the time they are asked for. */
export function resolveAhead(names: Set<string>, from: string): string[] {
  const sizes = [resolved.size, packages.size, realDirectories.size];
  const all = [...names].flatMap(name => [true, false].map(isRequire => E.attempt<string | null>(() => resolve(name, from, isRequire), () => null) ?? ""));
  forgetFrom(resolved, sizes[0]);
  forgetFrom(packages, sizes[1]);
  forgetFrom(realDirectories, sizes[2]);
  return [...new Set<string>(all)].filter(E.isInPackage);
}
