"use dough";
// Files that are only known when the program runs. They are found like in compiler/resolve.ts.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fileFrom } from "./interpreter.ts";
import { askerOf, fetching, fill, missing, ways } from "./loader.ts";
import { isBuiltin } from "node:module";

const ENDS = ["tsx jsx mts ts mjs js cts cjs json", "tsx ts jsx cts cjs js mjs mts json node", "mjs jsx mts js cjs tsx ts cts json", "jsx cjs js mjs mts tsx ts cts json node", "js cjs cts tsx ts jsx json"].map(all => all.split(" ").map(end => "." + end));
const isFile = path => statSync(path, { throwIfNoEntry: false })?.isFile() === true, isDirectory = path => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
const without = (what, text) => text.replace(new RegExp(String.raw`"(?:\\.|[^"\\])*"|` + what, "g"), it => (it[0] === '"' ? it : ""));
const dataIn = path => (isFile(path) ? JSON.parse(without(String.raw`,(?=\s*[}\]])`, without(String.raw`//.*|/\*[^]*?\*/`, readFileSync(path, "utf8")))) : undefined), placeOf = path => relative($$directoryOf(""), path);

function* upFrom(dir) {
  for (let here = dir; ; here = dirname(here)) {
    yield here;
    if (here === dirname(here)) return;
  }
}

function nearest(dir, ...names) {
  return upFrom(dir).flatMap(here => names.map(name => join(here, name))).find(isFile);
}

function asFile(path, ends) {
  const others = /\.jsx?$/.test(path) ? [".ts", ".tsx", ".mts"] : path.includes("/node_modules/") ? [] : path.endsWith(".mjs") ? [".mts"] : path.endsWith(".cjs") ? [".cts"] : [];
  return [path, ...ends.map(end => path + end), ...others.map(end => path.slice(0, path.lastIndexOf(".")) + end)].find(isFile);
}

function inDirectory(dir, ends) {
  const about = dataIn(join(dir, "package.json")), indexIn = (there, all) => all.map(end => join(there, "index" + end)).find(isFile);
  const by = field => about?.[field] && (asFile(join(dir, about[field]), ENDS[4]) ?? indexIn(join(dir, about[field]), ENDS[4]));
  return by("main") || (!about?.main && indexIn(dir, ends)) || by("module") || by("jsnext:main") || indexIn(dir, ends);
}

function atPath(dir, spec, isRequired) {
  const path = resolve(dir, spec), ends = ENDS[(path.includes("/node_modules/") ? 2 : 0) + +isRequired];
  return (!/(^|\/)\.{0,2}$/.test(spec) && asFile(path, ends)) || inDirectory(path, ends);
}

function target(to, star, isRequired) {
  if (typeof to === "string" || to === null) return to?.split("*").join(star) ?? "";
  for (const [key, each] of Object.entries(to)) {
    const got = Array.isArray(to) || ["default", "bun", "node", "node-addons", isRequired ? "require" : "import"].includes(key) ? target(each, star, isRequired) : undefined;
    if (got !== undefined) return got;
  }
}

/** The key that fits best, and what stands for its star */
function bestOf(keys, name) {
  const rank = key => (key.includes("*") ? key.indexOf("*") + key.length / 4096 : 4096);
  const fits = key => (key.includes("*") ? name.length >= key.length - 1 && name.startsWith(key.split("*")[0]) && name.endsWith(key.split("*")[1]) : key === name);
  const [best] = keys.filter(fits).sort((a, b) => rank(b) - rank(a));
  return [best, best?.includes("*") ? name.slice(best.indexOf("*"), name.length - best.split("*")[1].length) : ""];
}

function offered(dir, all, name, isRequired) {
  const keys = typeof all === "object" ? Object.keys(all) : [], isTable = keys.some(key => /^[.#]/.test(key)), [best, star] = bestOf(isTable ? keys : [], name);
  const to = best !== undefined ? target(all[best], star, isRequired) : !isTable && name === "." ? target(all, "", isRequired) : undefined;
  return !to ? undefined : to.startsWith("./") ? asFile(join(dir, to), []) : name.startsWith("#") ? inPackages(dir, to, isRequired) : undefined;
}

function inPackage(dir, rest, isRequired) {
  const all = dataIn(join(dir, "package.json"))?.exports;
  return all == null ? atPath(dir, "." + (rest || "/"), isRequired) : offered(dir, all, "." + rest, isRequired) || (rest === "/package.json" ? dir + rest : undefined);
}

function inPackages(dir, spec, isRequired) {
  const name = spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/"), rest = spec.slice(name.length), own = nearest(dir, "package.json"), about = own && dataIn(own);
  if (about?.name === name && about.exports !== undefined) return inPackage(dirname(own), rest, isRequired);
  for (const here of upFrom(dir)) {
    const there = join(here, "node_modules", name), found = isDirectory(there) ? inPackage(there, rest, isRequired) : asFile(there + rest, ENDS[2 + +isRequired]);
    if (found) return found;
  }
}

/** The option, and the directory of the file that has it */
function option(config, name, depth = 0) {
  const about = dataIn(config), own = about?.compilerOptions?.[name];
  if (own !== undefined || depth > 8) return [own, dirname(config)];
  const above = [about?.extends ?? []].flat().reverse().filter(it => /^[./]/.test(it)).map(it => asFile(resolve(dirname(config), it), [".json"]));
  return above.map(it => (it ? option(it, name, depth + 1) : [])).find(it => it[0] !== undefined) ?? [];
}

function byConfig(dir, spec, isRequired) {
  const config = dir.includes("/node_modules/") ? undefined : nearest(dir, "tsconfig.json", "jsconfig.json");
  if (config === undefined) return;
  const [paths = {}, there] = option(config, "paths"), [url, from] = option(config, "baseUrl"), [best, star] = bestOf(Object.keys(paths), spec), expand = it => it.split("${configDir}").join(dirname(config));
  const base = url === undefined ? there : resolve(from, expand(url));
  return (paths[best] ?? []).map(to => !to.endsWith(".d.ts") && atPath(base, expand(to.split("*").join(star)), isRequired)).find(it => it) || (url !== undefined && atPath(base, spec, isRequired));
}

function found(given, place, isRequired) {
  const dir = $$directoryOf(place), spec = given.startsWith("file://") ? fileURLToPath(given) : given, own = spec.startsWith("#") && nearest(dir, "package.json");
  $$check(!/[:?]|^(node-fetch|isomorphic-fetch|@vercel\/fetch|utf-8-validate|abort-controller(\/polyfill)?)$/.test(spec));
  const path = spec === "" ? undefined : /^[./]/.test(spec) ? atPath(dir, spec, isRequired) : byConfig(dir, spec, isRequired) || (own ? offered(dirname(own), dataIn(own).imports ?? {}, spec, isRequired) : inPackages(dir, spec, isRequired));
  return path ? realpathSync(path) : missing(given, place, isRequired);
}

ways.resolve = (specifier, place, options) => ($$check(typeof specifier === "string" && options === undefined), isBuiltin(specifier) ? specifier : found(specifier, place, true));

const files = new Map();

/** Bun takes more than JSON, and has other words for what it does not take. */
function dataFrom(text) {
  try {
    return JSON.parse(text);
  } catch {
    $$lacking();
  }
}

/** `ask` has the modules of Bun. */
function read(path, ask) {
  if (files.has(path)) return files.get(path);
  $$check(/\.([cm]?[jt]s|json)$/.test(path) && path !== $$pathOf(""));
  const text = readFileSync(path, "utf8").replace(/^﻿/, "").replace(/^#!/, "//"), place = placeOf(path), about = nearest(dirname(path), "package.json"), around = about && dataIn(about).type;
  const require = askerOf(place, spec => (isBuiltin(spec) ? ask(spec) : lateRequired(spec, place, ask)), true), url = pathToFileURL(path).href;
  const meta = { __proto__: null, dir: dirname(path), dirname: dirname(path), file: basename(path), filename: path, path, url, main: false, env: process.env, require, resolve: spec => pathToFileURL(found(spec, place, false)).href };
  const made = { place, require, heedsMark: around !== "module", module: undefined, data: undefined, isBegun: false, space: undefined }, type = /\.c[jt]s$/.test(path) ? "commonjs" : /\.m[jt]s$/.test(path) ? "module" : around;
  const outer = { __proto__: null, require, __filename: path, __dirname: dirname(path), "%meta": () => meta, "%import": spec => fetching(() => lateFetched(spec, place, ask)) };
  if (path.endsWith(".json")) made.data = dataFrom(text);
  else made.module = fileFrom(text, path.endsWith("ts"), type, outer);
  files.set(path, made);
  return made;
}

function common(path, file, isRequired) {
  return $$required(path, function (exports, module) {
    if (file.module === undefined) return void (module.exports = file.data);
    fill(module, file.place, file.require, isRequired, !isRequired, false);
    file.module.run(exports, module);
  });
}

function spaceOf(spec, place, ask) {
  if (isBuiltin(spec)) return [$$spaceOfNode(spec.replace("node:", ""), ask(spec)), ""];
  const path = found(spec, place, false);
  return [linked(path, ask), path];
}

function linked(path, ask) {
  const offer = $$offerFor(path);
  if (offer !== undefined) return (offer[2] ?? $$lacking)();
  const file = read(path, ask), { module } = file;
  if (!module?.isModule) return $$spaceOfCommon(path, common(path, file, false), file.heedsMark);
  if (file.isBegun) return file.space ?? $$lacking();
  const { needs, wanted, stars, spaces, reads, run } = module, paths = new Map(), give = () => (file.space = $$spaceOfFile(path, [...reads.keys()].sort().join("\0"), [...reads.keys()].sort().map(name => reads.get(name))));
  file.isBegun = true;
  if (stars.length === 0) give();
  const link = () => {
    for (const spec of needs) {
      const [space, there] = spaceOf(spec, file.place, ask);
      spaces.set(spec, space);
      paths.set(spec, there);
    }
    for (const spec of stars) for (const name of Reflect.ownKeys(spaces.get(spec))) if (typeof name === "string" && name !== "default" && !reads.has(name)) reads.set(name, () => spaces.get(spec)[name]);
    for (const [spec, name] of wanted) if (!(name in spaces.get(spec))) throw new SyntaxError(name === "default" ? `Missing 'default' export in module '${paths.get(spec)}'.` : `Export named '${name}' not found in module '${paths.get(spec)}'.`);
    give();
  };
  let isLater = module.waits;
  $$evaluated(path, () => {
    link();
    isLater ||= [...paths.values()].some(there => $$endingOf(there) !== undefined);
    if (!isLater) run();
  });
  if (!isLater) return file.space;
  return $$evaluatedLater(path, async () => {
    for (const there of paths.values()) if ($$endingOf(there) !== undefined) await $$endingOf(there), $$mustBeWhole(there);
    await run();
  });
}

export function lateRequired(specifier, place, ask) {
  const path = found(specifier, place, true), offer = $$offerFor(path);
  if (offer?.[0]) return offer[1]();
  const file = offer === undefined ? read(path, ask) : undefined;
  if (file !== undefined && !file.module?.isModule) return common(path, file, true);
  const space = linked(path, ask);
  $$check($$endingOf(path) === undefined);
  return $$marked(space);
}

export function lateFetched(specifier, place, ask) {
  const spec = `${specifier}`;
  if (isBuiltin(spec)) return $$importingNode(spec.replace("node:", ""), ask(spec));
  const path = found(spec, place, false);
  return $$importing(path, false, () => ($$mustBeWhole(path), linked(path, ask)));
}
