"use on demand";
"use among threads";
import { Buf, concat, stripSuffix, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWithText, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { caught, orNull, unreachable } from "../../../rust/core.ts";
import { Records, reverseRecords } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ESLINTRC, evaluateWith } from "../../ahead.ts";
import { HOME } from "../../bun-core/env-var.ts";
import { split, withoutUtf8Bom } from "../../bun-core/string/immutable.ts";
import { zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { ThrownFatal, ThrownVecU8 } from "../../common/records.ts";
import { duplicatedMappingKey } from "./fmt/config.ts";
import { describe, isFile, namedPipesRead, read as driverFsRead } from "./fs.ts";
import type { Environment } from "./run.ts";
import { Notation, parse as lintJsonParse, parseAs } from "../json.ts";
import { LegacyFailure, LegacyFile, LegacyKind, ThrownLegacyFailure } from "../linter/config/eslintrc.ts";
import { parse as linterJsonV8Parse } from "../linter/json-v8.ts";
import { writeJson } from "../linter/message.ts";
import type { Registry } from "../linter/registry.ts";
import { Style, basename, dirname, fromNative, isAbsolute, join, relative, resolve, styleOf } from "../paths.ts";
import { getenvZ } from "../../model/core/util.ts";
import { type Json, JsonKind, jsonAsBool, jsonAsStr, jsonClone, jsonGet } from "../../sema/json.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";

/** In priority order. If a directory has several, the first one wins. */
export const NAMES: Lasting<Bytes[]> = [
  letters(".eslintrc.js"),
  letters(".eslintrc.cjs"),
  letters(".eslintrc.yaml"),
  letters(".eslintrc.yml"),
  letters(".eslintrc.json"),
  letters(".eslintrc"),
  letters("package.json"),
];

/** `ESLINT_USE_FLAT_CONFIG`: `Some(false)` means only these files are read, `Some(true)` means none of them are. */
export function usesFlatConfig(): boolean | null {
  const getenvZ2 = getenvZ(zBoxAsZstr(zBoxFromBytes(letters("ESLINT_USE_FLAT_CONFIG"))));
  if (getenvZ2 === null) return null;
  if (isText(getenvZ2, "true")) return true;
  if (isText(getenvZ2, "false")) return false;
  return null;
}

function cannotRead(path: Bytes, why: Bytes): Buf {
  "use inline";
  const text = pinned(concat(letters("Cannot read config file: "), path, letters("\nError: "), why));
  // `failed-to-read-json`
  if (endsWithText(path, ".json")) return concat(letters("Failed to read JSON file at "), path, letters(":\n\n"), text.bytes());
  return text.moved();
}

/** The error `loadPackageJSONConfigFile` throws for the `package.json` at `path`, which has no `eslintConfig`. */
function lacksField(path: Bytes): Buf {
  "use inline";
  return concat(letters("Cannot read config file: "), path, letters("\nError: package.json file doesn't have 'eslintConfig' field."));
}

/** A failure for something that exists but can't be used. */
function failed(message: Pinned<Buf>): LegacyFailure {
  return new LegacyFailure(message, false);
}

function isProgram(path: Bytes): boolean {
  "use inline";
  return endsWithText(path, ".js") || endsWithText(path, ".cjs");
}

function answer(entries: Pinned<Vec<[Bytes, Json]>>): Json {
  const all = entries.all();
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([Buf.of(item[0]), item[1]]);
  return { kind: JsonKind.Object, value: vec };
}

/**
 * Loads the things that take running JavaScript: config files that are programs, and packages. `evaluate-eslintrc.js`
 * does the loading, for a file and everything it refers to.
 */
export class Modules implements Value {
  constructor(
    readonly environment: Pinned<Environment>,
    readonly registry: Pinned<Registry>,
    /** `--resolve-plugins-relative-to`, absolute. */
    readonly pluginsFrom: Pinned<Buf> | null,
    /**
     * The command line's config, which is treated as a file that can't be read from disk: its placeholder path and its
     * content.
     */
    readonly commandLine: [Pinned<Buf>, Json],
    /** The script's output, keyed by the file it was run for. */
    readonly printed: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    /** `--config` can point to a named pipe. */
    readonly pipes: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>,
  ) {}

  /**
   * `pluginBasePath`: the directory to resolve plugins from, for the plugins listed by `entry`, a file in the
   * cascade, and by the configs it extends. It isn't the directory of the file that lists them.
   */
  withPluginsFrom(this: Pinned<Modules>, entry: Bytes): Bytes {
    const pluginsFrom2 = this.pluginsFrom;
    const given = pluginsFrom2 !== null ? pluginsFrom2.bytes() : null;
    return given ?? dirname(entry);
  }

  /** The value at the nested path `keys` in the output of the run for the file at `path`. */
  printedAt(this: Pinned<Modules>, path: Bytes, keys: Lasting<Bytes[]>): Json | null {
    const result = this.printed.all().find(item => isSame(item[0].bytes(), path)) ?? null;
    if (result === null) return null;
    const printed = result[1];
    let sum: Json | null = printed;
    for (const key of keys) {
      if (sum === null) break;
      sum = jsonGet(sum, key);
    }
    return sum;
  }

  /** Runs the script for the file at `path`, which is `entry` or a config it extends. */
  run(this: Pinned<Modules>, path: Bytes, entry: Bytes): void {
    const pluginsFrom: Json = { kind: JsonKind.String, value: pinned(Buf.of(this.withPluginsFrom(entry))) };
    const argument = pinned(
      vecOf<[Bytes, Json]>([
        [letters("pluginsFrom"), pluginsFrom],
        [letters("cwd"), { kind: JsonKind.String, value: pinned(this.environment.cwd.clone()) }],
      ]),
    );
    if (isSame(this.commandLine[0].bytes(), path)) argument.push([letters("content"), jsonClone(this.commandLine[1])]);
    if (!this.registry.replacesPlugin(letters("@typescript-eslint"))) {
      argument.push([letters("loadsTypescriptEslint"), { kind: JsonKind.Bool, value: true }]);
    }
    const text = pinned(new Buf());
    writeJson(text, answer(argument));
    const printed = caught(() => evaluateWith(this.environment, ESLINTRC, path, text.bytes()), ThrownFatal);
    let printed2: Json;
    try {
      if (printed instanceof ThrownFatal) throw printed;
      printed2 = printed;
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      throw new ThrownVecU8(e.error);
    }
    this.printed.push([Buf.of(path), printed2]);
  }

  /**
   * The value the script prints at `keys`. A single run for `entry`, a file in the cascade, covers everything it
   * refers to, including the plugin configs it extends, so another file's run can't be reused. `from` is the file
   * that refers to the thing being looked up. The script may know it under a different path than this program does,
   * because of a symlink.
   */
  find(this: Pinned<Modules>, keys: Lasting<Bytes[]>, from: Bytes, entry: Bytes): Json | null {
    for (const path of [entry, from] as const) {
      if (!this.printed.all().some(x => isSame(x[0].bytes(), path))) this.run(path, entry);
      const found = this.printedAt(path, keys);
      if (found !== null) return jsonClone(found);
    }
    return null;
  }

  /** The value the script loaded for `keys`, or the failure it reported. */
  loaded(this: Pinned<Modules>, keys: [Bytes, Bytes, Bytes], from: Bytes, entry: Bytes): Json {
    const result = caught(() => this.find([keys[0], keys[1], keys[2]], from, entry), ThrownVecU8);
    if (!(result instanceof ThrownVecU8) && result !== null) {
      const why = errorOf(result);
      if (why !== null) throw new ThrownLegacyFailure(new LegacyFailure(Buf.of(why), jsonGet(result, letters("$missing")) !== null));
      return result;
    }
    if (!(result instanceof ThrownVecU8) && result === null) throw new ThrownLegacyFailure(failed(Buf.of(NOT_LOADED)));
    if (!(result instanceof ThrownVecU8)) unreachable();
    const why = result.error;
    throw new ThrownLegacyFailure(failed(why));
  }
}

/** The `$error` field in the script's output. */
function errorOf(found: Json): Bytes | null {
  "use inline";
  const json = jsonGet(found, letters("$error"));
  return json !== null ? jsonAsStr(json) : null;
}

/** Used when the script's output has nothing for the requested item. */
const NOT_LOADED: Bytes = bytesOf("The file could not be loaded.");

/**
 * `loadConfigFile`: the config in the file at `path`. `null` for a `package.json` without `eslintConfig`, or a program
 * that exports nothing.
 */
function read(path: Bytes, modules: Pinned<Modules>): Json | null {
  const name = basename(path);
  if (isProgram(name)) {
    const found = modules.find([letters("files"), path], path, path);
    if (found !== null && found.kind === JsonKind.Null) return null;
    if (found !== null) {
      // It's already the complete message.
      const why = errorOf(found);
      if (why !== null) throw new ThrownVecU8(Buf.of(why));
      return found;
    }
    throw new ThrownVecU8(cannotRead(path, NOT_LOADED));
  }
  const text = caught((): Pinned<Buf> => namedPipesRead(modules.pipes, path), ThrownSysErrorError);
  let text2: Pinned<Buf>;
  try {
    if (text instanceof ThrownSysErrorError) throw text;
    text2 = text;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownVecU8(cannotRead(path, describe(e.error).bytes()));
  }
  if (isText(name, "package.json")) {
    const package_ = lintJsonParse(text2.bytes());
    if (package_ !== null) {
      // It's nested deeper than a config can be, which only matters if there is a config in it.
      const json = jsonGet(package_, letters("eslintConfig"));
      return json !== null ? jsonClone(json) : null;
    }
    if (package_ === null) {
      let json: Json | ThrownVecU8;
      try {
        json = linterJsonV8Parse(text2.bytes());
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        json = e;
      }
      if (!(json instanceof ThrownVecU8) && jsonGet(json, letters("eslintConfig")) === null) return null;
    }
    throw new ThrownVecU8(cannotRead(path, letters("Invalid JSON.")));
  }
  if (endsWithText(name, ".json")) {
    const json = lintJsonParse(text2.bytes());
    if (json === null) throw new ThrownVecU8(cannotRead(path, letters("Invalid JSON.")));
    return json;
  }
  if (endsWithText(name, ".yaml") || endsWithText(name, ".yml")) {
    let json: Json | ThrownVecU8;
    try {
      json = parseAs(Notation.Yaml, text2.bytes());
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      json = e;
    }
    const mappingKey = duplicatedMappingKey(text2.bytes());
    if (mappingKey !== null) {
      const why = pinned(cannotRead(path, mappingKey.bytes()));
      // js-yaml throws.
      // `yaml.load(text) || {}`
      throw new ThrownVecU8(why);
    }
    if (!(json instanceof ThrownVecU8) && json.kind === JsonKind.Null) {
      return { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
    }
    if (!(json instanceof ThrownVecU8)) return json as Json;
    if (!(json instanceof ThrownVecU8)) unreachable();
    const why = json.error;
    throw new ThrownVecU8(cannotRead(path, why.bytes()));
  }
  // YAML, which is a superset of JSON, plus JavaScript comments.
  const value = lintJsonParse(text2.bytes());
  if (value !== null) {
    const mappingKey = duplicatedMappingKey(text2.bytes());
    if (mappingKey !== null) {
      const why = pinned(cannotRead(path, mappingKey.bytes()));
      throw new ThrownVecU8(why);
    }
  }
  if (value !== null) return value;
  let json: Json | ThrownVecU8;
  try {
    json = parseAs(Notation.Yaml, text2.bytes());
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    json = e;
  }
  const mappingKey = duplicatedMappingKey(text2.bytes());
  if (mappingKey !== null) {
    const why = pinned(cannotRead(path, mappingKey.bytes()));
    throw new ThrownVecU8(why);
  }
  if (!(json instanceof ThrownVecU8) && json.kind === JsonKind.Null) {
    return { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
  }
  if (!(json instanceof ThrownVecU8)) return json as Json;
  if (!(json instanceof ThrownVecU8)) unreachable();
  const why = json.error;
  throw new ThrownVecU8(cannotRead(path, why.bytes()));
}

/** True if the file at `path`, passed with `--config`, is an ESLint 8 config, as far as can be told without running it. */
export function isEslintrcFile(path: Bytes, pipes: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>): boolean {
  const name = basename(path);
  if (startsWithText(name, ".eslintrc") || endsWithText(name, ".yaml") || endsWithText(name, ".yml")) return true;
  if (!endsWithText(name, ".json")) return false;
  const result: Pinned<Buf> | null = orNull(() => namedPipesRead(pipes, path), ThrownSysErrorError);
  const json: Json | null = result !== null ? lintJsonParse(result.bytes()) : null;
  if (json === null) return false;
  // Keys that an `.oxlintrc.json` doesn't have.
  const eslintrcOnlyKeys: Lasting<Bytes[]> = [
    letters("root"),
    letters("parser"),
    letters("parserOptions"),
    letters("noInlineConfig"),
    letters("reportUnusedDisableDirectives"),
    letters("processor"),
    letters("ecmaFeatures"),
  ];
  if (eslintrcOnlyKeys.some(x => jsonGet(json, x) !== null)) return true;
  const one = jsonGet(json, letters("extends"));
  let holds: boolean;
  if (one !== null && one.kind === JsonKind.Array) {
    holds = one.value.all().some(x => {
      const it = jsonAsStr(x);
      return it !== null && (startsWithText(it, "eslint:") || startsWithText(it, "plugin:"));
    });
  } else if (one !== null) {
    const it = jsonAsStr(one);
    holds = it !== null && (startsWithText(it, "eslint:") || startsWithText(it, "plugin:"));
  } else {
    holds = false;
  }
  return holds;
}

/** The name messages use for the file at `path`. */
function eslintrcNameOf(path: Bytes, cwd: Bytes): Buf {
  return relative(cwd, path);
}

/** Loads the file at `path`, passed with `--config`. Its patterns are relative to `basePath`. */
export function named(path: Bytes, basePath: Bytes, modules: Pinned<Modules>): LegacyFile {
  let json2: Json | null;
  try {
    json2 = read(path, modules);
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    throw new ThrownFatal(e.error);
  }
  let json: Json;
  if (json2 !== null) {
    json = json2;
  } else {
    if (json2 === null && isText(basename(path), "package.json")) throw new ThrownFatal(lacksField(path));
    json = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
  }
  return new LegacyFile(Buf.of(path), /* name */ Buf.ofText("--config"), Buf.of(basePath), json);
}

/** `loadInDirectory` */
function inDirectory(directory: Bytes, cwd: Bytes, modules: Pinned<Modules>): Pinned<LegacyFile> | null {
  for (const name of NAMES) {
    const path = pinned(join(directory, name));
    if (isFile(path.bytes())) {
      let json: Json | null;
      try {
        json = read(path.bytes(), modules);
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        throw new ThrownFatal(e.error);
      }
      if (json !== null) {
        const name = pinned(eslintrcNameOf(path.bytes(), cwd));
        const basePath = pinned(Buf.of(directory));
        return new LegacyFile(path.moved(), name.moved(), basePath.moved(), json);
      }
    }
  }
  return null;
}

/** True if `directory` has an ESLint 8 configuration file. */
export function hasEslintrcFile(directory: Bytes): boolean {
  let found: boolean = false;
  for (const item of NAMES) {
    let holds: boolean;
    if (isText(item, "package.json")) {
      // One that can't be parsed counts as a config. The error is reported when it's loaded.
      let file = isFile(join(directory, item).bytes());
      if (file) {
        const result = caught((): Pinned<Buf> => driverFsRead(join(directory, item).bytes()), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          const json = lintJsonParse(result.bytes());
          file = json === null || jsonGet(json, letters("eslintConfig")) !== null;
        } else {
          file = false;
        }
      }
      holds = file;
    } else {
      holds = isFile(join(directory, item).bytes());
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** `os.homedir()` */
function eslintrcHome(): Pinned<Buf> | null {
  const path = HOME.get();
  if (!(path !== null && path.length !== 0)) return null;
  const home = pinned(fromNative(path));
  // `resolve` takes the style of its base: `C:/Users/a` below `/` would be `/C:/Users/a`.
  return styleOf(home.bytes()) === Style.Windows ? resolve(home.bytes(), NOTHING) : resolve(letters("/"), home.bytes());
}

/** `loadInDirectory(os.homedir(), { name: "PersonalConfig" })` */
export function personal(cwd: Bytes, modules: Pinned<Modules>): Pinned<LegacyFile> | null {
  const home = eslintrcHome();
  if (home === null) return null;
  const file = inDirectory(home.bytes(), cwd, modules);
  return file !== null
    ? new LegacyFile(file.path.moved(), /* name */ Buf.ofText("PersonalConfig"), file.basePath.moved(), file.json)
    : null;
}

/** `_loadConfigInAncestors`: the files that apply to `directory`, outermost first. */
export function cascade(directory: Bytes, cwd: Bytes, modules: Pinned<Modules>): Records<LegacyFile> {
  const files = pinned(new Records<LegacyFile>());
  const home = eslintrcHome();
  let next: Bytes | null = directory;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  for (let ancestor = next2(); ancestor !== null; ancestor = next2()) {
    // ESLint stops at the home directory, unless it's running there.
    if (home !== null && isSame(home.bytes(), ancestor) && !isSame(cwd, ancestor)) break;
    const file = inDirectory(ancestor, cwd, modules);
    if (file !== null) {
      const json = jsonGet(file.json, letters("root"));
      const isRoot = (json !== null ? jsonAsBool(json) : null) === true;
      files.push(file);
      if (isRoot) break;
    }
  }
  reverseRecords(files.room, 0, files.length);
  return files.moved();
}

function eslintrcPatterns(name: Bytes, path: Bytes, cwd: Bytes, patterns: Pinned<Vec<Json>>): LegacyFile {
  "use inline";
  return new LegacyFile(Buf.of(path), Buf.of(name), /* basePath */ Buf.of(cwd), {
    kind: JsonKind.Object,
    value: pinned(vecOf([[Buf.ofText("ignorePatterns"), { kind: JsonKind.Array, value: patterns }]])),
  });
}

/**
 * `loadESLintIgnore(path)`, or `loadDefaultESLintIgnore()`: `.eslintignore` in the working directory, or else
 * `eslintIgnore` in its `package.json`.
 */
export function ignoreFile(path: Bytes | null, cwd: Bytes, pipes: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>): Pinned<LegacyFile> | null {
  const default_ = pinned(join(cwd, letters(".eslintignore")));
  let file: Bytes;
  if (path !== null) {
    file = path;
  } else if (path === null && isFile(default_.bytes())) {
    file = default_.bytes();
  } else {
    const package_ = pinned(join(cwd, letters("package.json")));
    const result: Pinned<Buf> | null = orNull(() => driverFsRead(package_.bytes()), ThrownSysErrorError);
    const json: Json | null = result !== null ? lintJsonParse(result.bytes()) : null;
    if (json === null) return null;
    const json2: Json | null = jsonGet(json, letters("eslintIgnore"));
    if (json2 === null) return null;
    if (json2 !== null && json2.kind === JsonKind.Array) {
      const all = json2.value;
      return eslintrcPatterns(letters("eslintIgnore in package.json"), package_.bytes(), cwd, vecOf(all.all().map(x => jsonClone(x))));
    }
    throw new ThrownFatal(Buf.ofText("Package.json eslintIgnore property requires an array of paths"));
  }
  let text2: Pinned<Buf>;
  try {
    text2 = namedPipesRead(pipes, file);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownFatal(concat(letters("Cannot read .eslintignore file: "), file, letters("\nError: "), describe(e.error).bytes()));
  }
  const text = withoutUtf8Bom(text2.bytes());
  const iterator = split(text, letters("\n"));
  const all = pinned(new Vec<Json>());
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const line2 = stripSuffix(line, "\r") ?? line;
    if (!(trimAscii(line2).length !== 0 && !startsWithText(line2, "#"))) continue;
    all.push({ kind: JsonKind.String, value: pinned(Buf.of(line2)) });
  }
  return eslintrcPatterns(letters(".eslintignore"), file, cwd, all);
}

/** The answer for something that's built in and doesn't need loading. */
function builtIn(request: Bytes): Json {
  "use inline";
  return answer(vecOf([[letters("name"), { kind: JsonKind.String, value: pinned(Buf.of(request)) }]]));
}

/** `LoadLegacy`. `short` is the plugin's name as used in rule ids. */
export function load(kind: LegacyKind, request: Bytes, short: Bytes, from: Bytes, entry: Bytes, modules: Pinned<Modules>): Json {
  switch (kind) {
    case LegacyKind.Config: {
      const isPath = startsWithText(request, ".") || isAbsolute(request);
      const file = pinned(resolve(dirname(from), request));
      // It can be read without running JavaScript.
      if (isPath && isFile(file.bytes()) && !isProgram(file.bytes())) {
        const config = viaVecU8(() => read(file.bytes(), modules));
        if (config === null) throw new ThrownLegacyFailure(failed(lacksField(file.bytes())));
        return answer(
          vecOf([
            [letters("path"), { kind: JsonKind.String, value: file }],
            [letters("config"), config],
          ]),
        );
      }
      return modules.loaded([letters("configs"), from, request], from, entry);
    }
    case LegacyKind.Plugin: {
      const directory = pinned(Buf.of(modules.withPluginsFrom(entry)));
      const isBuiltIn =
        (isText(short, "@typescript-eslint") ||
          isText(short, "react-hooks") ||
          isText(short, "import") ||
          (short.length === 1 && short[0] === ch("n"))) &&
        modules.registry.replacesPlugin(short);
      // An installed package takes precedence over the built-in implementation, because it also has configs.
      const loaded = caught(() => modules.loaded([letters("plugins"), directory.bytes(), request], from, entry), ThrownLegacyFailure);
      if (loaded instanceof ThrownLegacyFailure) {
        const failure = loaded.error;
        if (failure.isMissing && isBuiltIn) return builtIn(request);
      }
      if (loaded instanceof ThrownLegacyFailure) throw loaded;
      return loaded;
    }
    default:
      // `evaluate-eslintrc.js` has the same list.
      if (
        isText(request, "espree") ||
        isText(request, "@typescript-eslint/parser") ||
        isText(request, "@babel/eslint-parser") ||
        isText(request, "babel-eslint")
      )
        return builtIn(request);
      return modules.loaded([letters("parsers"), from, request], from, entry);
  }
}

function viaVecU8<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    throw new ThrownLegacyFailure(failed(e.error));
  }
}
