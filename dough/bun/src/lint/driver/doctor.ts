"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { Formatter, tinted } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, chunkByList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, subarray } from "dough";
import { modulesIn } from "../../ahead.ts";
import { mergeSortSliceBy, sortSliceUnstable_DoctorReasonAndVecU8, sortSliceUnstable_VecU8 } from "../../collections/index-sort.ts";
import { vecVecU8Default } from "../../common/answers.ts";
import { OfMaybeResolvedConfig } from "../../common/manuals.ts";
import { ThrownFatal } from "../../common/records.ts";
import { Severity } from "../context.ts";
import type { Options } from "./cli.ts";
import { Flavor, type Loader, pluginShorthand } from "./configs.ts";
import { StatusKind, findFiles } from "./discover.ts";
import { NeedKind, Packages, isForLinting } from "./doctor/packages.ts";
import { extensionOrName } from "./fmt/index.ts";
import { printConfigObject, printConfigText } from "./print-config.ts";
import { Environment, type Outcome, type Pool, Script } from "./run.ts";
import type { Host } from "../js-plugin/host.ts";
import { Route } from "../js-plugin/processor.ts";
import type { Plugin, RulesRule } from "../js-plugin/rules.ts";
import { FileConfigKind } from "../linter/config/index.ts";
import { RuleIdKind, ruleIdToVec, writeJsonIndented } from "../linter/message.ts";
import { parseRuleId } from "../linter/registry.ts";
import type { ResolvedConfig } from "../linter/resolved.ts";
import { fromNative, isAbsolute, join, packageOf, relative, resolve } from "../paths.ts";
import { pluginPrefix } from "../rule.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsStr, jsonGet } from "../../sema/json.ts";
import { GuardedBy } from "../../threading/guarded.ts";

/** How the report is printed. */
export class How implements Value {
  constructor(
    /** `-f json` */
    readonly asJson: boolean,
    readonly colors: boolean,
  ) {}
}

/** The packages those modules belong to. */
export function modulesPackages(self: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>): Vec<Pinned<Buf>> {
  using modules = self.lock();
  const all = modules.unsynchronizedValue.all();
  const names = pinned(new Vec<Pinned<Buf>>());
  for (const item of all) {
    const packageOfFile2 = packageOfFile(item.bytes());
    if (packageOfFile2 === null) continue;
    names.push(Buf.of(packageOfFile2));
  }
  return sorted(names);
}

/** Calls `run` with an `Environment` that records every module loaded by the scripts that evaluate config files. */
export function watching(
  environment: Pinned<Environment>,
  run: (a: Pinned<Environment>, b: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>) => Pinned<Outcome>,
): Outcome {
  const modules = GuardedBy.default_2<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(vecVecU8Default);
  const runScript = environment.runScript;
  const watched = (script: Script): Pinned<Buf> => {
    const printed = runScript(new Script(script.head, script.source, script.cwd, /* loadsAll */ true));
    using made = modules.lock();
    const list = pinned(modulesIn(printed.bytes()));
    made.unsynchronizedValue.add(list.all());
    return printed;
  };
  const environment2 = pinned(
    new Environment(
      environment.cwd.clone(),
      environment.stdout,
      environment.stderr,
      environment.columns,
      environment.isAiAgent,
      environment.isGithubAction,
      environment.libs,
      /* runScript */ watched,
      environment.runGit,
      environment.commandLine,
      environment.jsEngine,
      environment.version,
      environment.memory,
    ),
  );
  return run(environment2, modules).moved();
}

export function sorted(names: Pinned<Vec<Pinned<Buf>>>): Vec<Pinned<Buf>> {
  "use inline";
  sortSliceUnstable_VecU8(names.all());
  names.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  return names.moved();
}

/** The package that contains the file at `path`, if any. */
function packageOfFile(path: Bytes): Bytes | null {
  "use inline";
  const package_ = packageOf(path);
  return package_.length < path.length ? package_ : null;
}

export function texts(all: Lasting<Pinned<Buf>[]>): Json {
  "use inline";
  const vec = pinned(new Vec<Json>());
  vec.reserve(all.length);
  for (const item of all) vec.push(printConfigText(item.bytes()));
  return { kind: JsonKind.Array, value: vec };
}

export function kindsAdd(self: Pinned<Vec<[Pinned<Buf>, usize]>>, path: Bytes): void {
  "use inline";
  kindsAddEnding(self, extensionOrName(path), 1);
}

/** Adds `count` files with the extension `ending`. For a file without a dot, `ending` is its whole name. */
export function kindsAddEnding(self: Pinned<Vec<[Pinned<Buf>, usize]>>, ending: Bytes, count: usize): void {
  const star = startsWithText(ending, ".") ? letters("*") : NOTHING;
  const kind = pinned(concat(star, ending));
  const all = self.all();
  let known: One<[Pinned<Buf>, usize]> | null = null;
  for (let i = 0; i < all.length; i++) {
    if (isSame(all[i][0].bytes(), kind.bytes())) {
      known = oneOf(all, i);
      break;
    }
  }
  if (known !== null) {
    known[0] = [known[0][0], known[0][1] + count];
    return;
  }
  self.push([kind, count]);
}

export function kindsCount(self: Pinned<Vec<[Pinned<Buf>, usize]>>): usize {
  "use inline";
  const all = self.all();
  let sum: usize = 0;
  for (const item of all) sum += item[1];
  return sum;
}

/** Most frequent first. */
function kindsInOrder(self: Pinned<Vec<[Pinned<Buf>, usize]>>): Vec<[Pinned<Buf>, usize]> {
  const all = self.all();
  const all2 = pinned(vecOf(all.slice()));
  mergeSortSliceBy<[Pinned<Buf>, usize]>(all2.all(), (a, b) => {
    const order = orderOf(b[1], a[1]);
    return order !== 0 ? order : orderOfBytes(a[0].bytes(), b[0].bytes());
  });
  return all2.moved();
}

/** `2 *.md, 1 *.json` */
export function kindsSummary(self: Pinned<Vec<[Pinned<Buf>, usize]>>): string {
  const all = kindsInOrder(self).all();
  const vec = pinned(new Vec<string>());
  vec.reserve(all.length);
  for (const item of all) {
    vec.push(`${item[1]} ${asUtf8(item[0].bytes())}`);
  }
  return vec.all().join(", ");
}

export function kindsJson(self: Pinned<Vec<[Pinned<Buf>, usize]>>): Json {
  const all = kindsInOrder(self).all();
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([item[0].clone(), { kind: JsonKind.Number, value: item[1] }]);
  return { kind: JsonKind.Object, value: vec };
}

/** `   12 rules run natively` */
export function writeCount(out: Pinned<Buf>, colors: boolean, number: usize, what: string): void {
  let x: true | null;
  if (colors) {
    const how = Formatter.with(671088672, 5, null);
    out.addShort(0x6d315b1bn, 4);
    out.addText(how.number(String(number)));
    out.addShort(0x206d305b1bn, 5);
    out.addText(what);
    out.push(10);
    x = true;
  } else {
    const how = Formatter.with(671088672, 5, null);
    out.addText(how.number(String(number)));
    out.push(32);
    out.addText(what);
    out.push(10);
    x = true;
  }
}

/** Goes below a `writeCount` line. Each row is a name followed by a number. */
function writeTable(out: Pinned<Buf>, colors: boolean, rows: Lasting<[Pinned<Buf>, usize][]>): void {
  let best: usize | null = null;
  let top: usize | null = null;
  for (const row of rows) {
    const item = row[0].length;
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const width = best ?? 0;
  for (const [name, number] of rows) {
    const name2 = pinned(name.clone());
    name2.resize(width, ch(" "));
    const how = Formatter.with(671088672, 3, null);
    const number2 = how.number(String(number));
    let x: true | null;
    if (colors) {
      out.addText("        \u001b[2m");
      addAsUtf8(out, name2.bytes());
      out.addShort(0x2020n, 2);
      out.addText(number2);
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      out.addShort(0x2020202020202020n, 8);
      addAsUtf8(out, name2.bytes());
      out.addShort(0x2020n, 2);
      out.addText(number2);
      out.push(10);
      x = true;
    }
  }
}

/** The warnings and advice a run prints besides its results. */
export function writeNotes(out: Pinned<Buf>, colors: boolean, notes: Lasting<Pinned<Buf>[]>): void {
  if (notes.length !== 0) out.push(10);
  for (const note of notes) {
    let x: true | null;
    if (colors) {
      out.addText("\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m ");
      addAsUtf8(out, note.bytes());
      out.push(10);
      x = true;
    } else {
      out.addShort(0x203a65746f6en, 6);
      addAsUtf8(out, note.bytes());
      out.push(10);
      x = true;
    }
  }
}

export function reasonCmp(self: Reason, other: Reason): int {
  return orderOf(self, other);
}

/** Why a rule that's turned on doesn't run. */
export const enum Reason {
  /** It isn't built in, and none of the config's plugins has it. */
  NotSupported,
  /** Same, but for an ESLint 8 config. ESLint 8 reports the missing definition in every file. */
  NotDefined,
  /** `bun fmt` does its job. */
  Formatting,
  /** It needs types, and nothing turned them on. */
  NeedsTypes,
}

function reasonKey(self: Reason): Bytes {
  "use inline";
  switch (self) {
    case Reason.NotSupported:
      return letters("not_supported");
    case Reason.NotDefined:
      return letters("not_defined");
    case Reason.Formatting:
      return letters("formatting");
    default:
      return letters("needs_types");
  }
}

/** Printed after the number of rules, `count`. */
function reasonExplanation_201(self: Reason, count: usize): string {
  if (self === Reason.NotSupported && count === 1) return "is not supported";
  if (self === Reason.NotSupported) return "are not supported";
  if (self === Reason.NotDefined && count === 1) return "is not defined by any plugin";
  if (self === Reason.NotDefined) return "are not defined by any plugin";
  if (self === Reason.Formatting && count === 1) return "is a formatting rule, use bun fmt";
  if (self === Reason.Formatting) return "are formatting rules, use bun fmt";
  if (self === Reason.NeedsTypes && count === 1) return "needs types, use --type-aware";
  return "need types, use --type-aware";
}

/** True if not running these rules loses nothing, so the report only lists a few. `-f json` lists them all. */
function reasonIsHarmless(self: Reason): boolean {
  "use inline";
  if (self === Reason.Formatting || self === Reason.NeedsTypes) return true;
  return false;
}

/** Every rule that's on for at least one file the run would lint. */
class Rules implements Value {
  constructor(
    /** IDs as they appear in reports. */
    readonly native: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly javascript: Inline<Pinned<Vec<Pinned<RulesRule>>>>,
    readonly notRun: Inline<Pinned<Vec<[Reason, Pinned<Buf>]>>>,
    /** At least one rule needs types and gets them. */
    public hasTypes: boolean,
  ) {}

  static default(): Rules {
    "use inline";
    return new Rules(
      /* native */ new Vec<Pinned<Buf>>(),
      /* javascript */ new Vec<Pinned<RulesRule>>(),
      /* notRun */ new Vec<[Reason, Pinned<Buf>]>(),
      /* hasTypes */ false,
    );
  }

  /** `wantsTypes` says whether rules that need types run under `config`. */
  add(this: Pinned<Rules>, config: Pinned<ResolvedConfig>, wantsTypes: boolean): void {
    for (const rule of config.rules.all()) {
      if (rule.severity === Severity.Off) continue;
      const name = rule.getName();
      const id = name !== null ? pinned(Buf.of(name)) : pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: rule.reportedAs }));
      if (rule.entry.meta.requiresTypes && !wantsTypes) this.notRun.push([Reason.NeedsTypes, id]);
      else this.native.push(id);
      this.hasTypes ||= rule.entry.meta.requiresTypes && wantsTypes;
    }
    for (const jsRule of config.jsRules.all()) {
      if (jsRule.severity === Severity.Off) continue;
      this.javascript.push(jsRule.configured.rule);
    }
    for (const formattingRule of config.formattingRules.all()) {
      if (formattingRule.severity === Severity.Off) continue;
      this.notRun.push([Reason.Formatting, Buf.ofText(formattingRule.rule[0])]);
    }
    for (const missingRule of config.missingRules.all()) this.notRun.push([Reason.NotDefined, Buf.of(missingRule)]);
    for (const pluginsWithoutRule of config.pluginsWithoutRules.all()) {
      this.notRun.push([Reason.NotSupported, concat(bytesNear(pluginPrefix(pluginsWithoutRule)), letters("/*"))]);
    }
  }

  finish(this: Pinned<Rules>): void {
    const names = pinned(this.native.taken());
    this.native.become(sorted(names));
    sortSliceUnstable_DoctorReasonAndVecU8(this.notRun.all());
    this.notRun.dedup((x, y) => {
      const buffer = x[1];
      const buffer2 = y[1];
      return x[0] === y[0] && isSame(buffer.bytes(), buffer2.bytes());
    });
    mergeSortSliceBy(this.javascript.all(), (a, b) => orderOfBytes(a.id, b.id));
    const list = this.javascript;
    list.dedupAt((i, k) => list.room[i] === list.room[k]);
  }

  /** Number of built-in rules per plugin, largest first. */
  nativeByPlugin(this: Pinned<Rules>): Vec<[Pinned<Buf>, usize]> {
    const plugins = pinned(new Vec<[Pinned<Buf>, usize]>());
    for (const id of this.native.all()) {
      const plugin2 = parseRuleId(id.bytes())[0];
      const plugin = plugin2.length === 0 ? letters("eslint") : plugin2;
      const bufs = plugins.all();
      let known: One<[Pinned<Buf>, usize]> | null = null;
      for (let i = 0; i < bufs.length; i++) {
        if (isSame(bufs[i][0].bytes(), plugin)) {
          known = oneOf(bufs, i);
          break;
        }
      }
      if (known !== null) known[0] = [known[0][0], known[0][1] + 1];
      else plugins.push([Buf.of(plugin), 1]);
    }
    mergeSortSliceBy<[Pinned<Buf>, usize]>(plugins.all(), (a, b) => {
      return orderOf(b[1], a[1]);
    });
    return plugins.moved();
  }
}

/**
 * Where a plugin comes from, for display: its package name, or its file path relative to `cwd` if it isn't in a
 * package. `location` comes from `Host.plugins`.
 */
function sourceOf(location: Json, cwd: Bytes): Pinned<Buf> | null {
  const array = jsonAsArray(location);
  if (array === null) return null;
  const item = array.length >= 2 ? array[0] : null;
  const arrayItem = array.length >= 2 ? array[1] : null;
  if (array.length >= 2 && item !== null && item.kind === JsonKind.String && arrayItem !== null && arrayItem.kind === JsonKind.String) {
    const directory = item.value;
    const specifier = arrayItem.value;
    const isPath = startsWithText(specifier.bytes(), ".") || isAbsolute(specifier.bytes());
    if (isPath) {
      const path = resolve(directory.bytes(), specifier.bytes()).bytes();
      const path2 = pinned(fromNative(path));
      const packageOfFile2 = packageOfFile(path2.bytes());
      return packageOfFile2 !== null ? Buf.of(packageOfFile2) : relative(cwd, path2.bytes());
    }
    const path = concat(letters("node_modules/"), specifier.bytes()).bytes();
    const path2 = pinned(fromNative(path));
    const packageOfFile2 = packageOfFile(path2.bytes());
    return packageOfFile2 !== null ? Buf.of(packageOfFile2) : relative(cwd, path2.bytes());
  }
  if (array.length >= 1) {
    const origin = array[0];
    const json = jsonGet(origin, letters("module")) ?? jsonGet(origin, letters("config"));
    if (json === null) return null;
    const path2 = jsonAsStr(json);
    if (path2 === null) return null;
    const path = pinned(fromNative(path2));
    const packageOfFile2 = packageOfFile(path.bytes());
    return packageOfFile2 !== null ? Buf.of(packageOfFile2) : relative(cwd, path.bytes());
  }
  return null;
}

/**
 * Some packages never export the plugin object their own configs use (eslint-plugin-unicorn is one), so `location`
 * only has the config file. In that case the plugin comes from the package, among those the config loaded, whose name
 * shortens to its prefix.
 */
function packageOfPrefix(location: Json, loaded: Lasting<Pinned<Buf>[]>): Pinned<Buf> | null {
  const array = jsonAsArray(location);
  if (array === null) return null;
  const item = array.length === 3 ? array[2] : null;
  if (!(array.length === 3 && item !== null && item.kind === JsonKind.String)) return null;
  const origin = array[0];
  const prefix = item.value;
  if (jsonGet(origin, letters("module")) !== null || jsonGet(origin, letters("config")) === null) return null;
  let left = loaded;
  let found: Pinned<Buf> | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const it = left2[0];
    if (isSame(it.bytes(), prefix.bytes())) continue;
    const buffer = pinned(pluginShorthand(it.bytes()));
    if (!isSame(buffer.bytes(), prefix.bytes())) continue;
    found = it;
    break;
  }
  return found !== null ? found.clone() : null;
}

function kindOf(flavor: Flavor): [Bytes, string] {
  switch (flavor) {
    case Flavor.Eslint:
      return [letters("eslint"), "ESLint flat config"];
    case Flavor.EslintRc:
      return [letters("eslintrc"), "ESLint 8 config"];
    case Flavor.Oxlint:
      return [letters("oxlint"), "oxlint config"];
    default:
      return [letters("none"), "Bun's defaults"];
  }
}

/** Builds the `bun lint --doctor` report. */
export function lint(
  given: [Pinned<Loader>, Pinned<Options>],
  pool: Pool,
  jsPlugins: Pinned<Host>,
  modules: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>,
  how: How,
): Buf {
  const [loader, options] = given;
  const cwd = loader.environment.cwd.bytes();
  const own = loader.forDirectory(cwd);
  const dot = pinned(Buf.ofText("."));
  let patterns: Lasting<Pinned<Buf>[]>;
  if (options.patterns.length === 0) {
    patterns = [dot];
  } else {
    const optionsPatterns = options.patterns.all();
    patterns = optionsPatterns;
  }
  const targets = pinned(findFiles(loader, pool, patterns, false));
  const rules = pinned(Rules.default());
  let files: usize = 0;
  const byEslint = pinned(new Vec<[Pinned<Buf>, usize]>());
  const notLinted = pinned(new Vec<[Pinned<Buf>, usize]>());
  const allLoaded = pinned(vecOf([own]));
  const seen = pinned(HashSet.default2<Pinned<ResolvedConfig> | null, typeof OfMaybeResolvedConfig>(OfMaybeResolvedConfig));
  // Some files are skipped only because the `eslint` package isn't installed.
  let lacksEslint: boolean = false;
  for (const target of targets.all()) {
    const status = target.status;
    if (status.kind !== StatusKind.Matched) continue;
    const config = status.value;
    switch (target.route()) {
      case Route.Eslint:
        files++;
        kindsAdd(byEslint, target.path.bytes());
        break;
      case Route.Unsupported: {
        kindsAdd(notLinted, target.path.bytes());
        const more = target.loaded.flavor === Flavor.Eslint && config.routeWithoutProcessor(target.path.bytes()) === Route.Eslint;
        lacksEslint ||= more;
        break;
      }
      default:
        files++;
        if (seen.insert(config)) {
          const error = config.error;
          if (error !== null) throw new ThrownFatal(error.clone());
          rules.add(config, loader.withWantsTypes(target.loaded, config));
        }
        break;
    }
    if (!allLoaded.all().some(x => x === target.loaded)) allLoaded.push(target.loaded);
  }
  // No files yet, so report the rules a new `.js` and `.ts` file would get.
  for (const name of [letters("a.js"), letters("a.ts")] as const) {
    if (targets.length !== 0) continue;
    const configOf = loader.configOf(own, join(cwd, name).bytes());
    if (configOf.kind === FileConfigKind.Matched) {
      const config = configOf.value;
      rules.add(config, loader.withWantsTypes(own, config));
    }
  }
  for (const part of allLoaded.all()) {
    for (const item of part.config.getUnknownRules()) rules.notRun.push([Reason.NotSupported, Buf.of(item)]);
  }
  rules.finish();
  if (rules.hasTypes && own.flavor !== Flavor.Oxlint) loader.adviseAboutTypescript();
  const plugins = pinned(jsPlugins.plugins());
  const loaded = pinned(modulesPackages(modules));
  const plugins2 = plugins.all();
  const sources = pinned(new Vec<[Pinned<Plugin>, Pinned<Buf>]>());
  for (const item of plugins2) {
    const f = ([x, location]: [Pinned<Plugin>, Json]): [Pinned<Plugin>, Pinned<Buf>] | null => {
      const sourceOf2 = packageOfPrefix(location, loaded.all()) ?? sourceOf(location, cwd);
      if (sourceOf2 === null) return null;
      return [x, sourceOf2];
    };
    const plugin = f(item);
    if (plugin === null) continue;
    sources.push(plugin);
  }
  const javascript = pinned(new Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>());
  for (const rule of rules.javascript.all()) {
    const found =
      sources.all().find(([plugin]) => {
        return plugin.rules.all().some(x => x === rule);
      }) ?? null;
    const source = found !== null ? found[1].bytes() : null;
    // Only `--rulesdir` adds rules without a prefix.
    let source2: Bytes;
    if (source !== null) {
      source2 = source;
    } else {
      const prefix = parseRuleId(rule.id)[0];
      source2 = prefix.length === 0 ? letters("--rulesdir") : prefix;
    }
    const bufs = javascript.all();
    let ones: One<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]> | null = null;
    for (let i = 0; i < bufs.length; i++) {
      if (isSame(bufs[i][0].bytes(), source2)) {
        ones = oneOf(bufs, i);
        break;
      }
    }
    if (ones !== null) ones[0][1].push(Buf.of(rule.id));
    else javascript.push([Buf.of(source2), vecOf([Buf.of(rule.id)])]);
  }
  mergeSortSliceBy<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>(javascript.all(), (a, b) => {
    const order = orderOf(b[1].length, a[1].length);
    return order !== 0 ? order : orderOfBytes(a[0].bytes(), b[0].bytes());
  });
  const ownFile = own.file;
  const file: Pinned<Buf> | null = ownFile !== null ? relative(cwd, ownFile.bytes()) : null;
  const loadeds = allLoaded.all();
  const names = pinned(new Vec<Pinned<Buf>>());
  for (let i = 1; i < loadeds.length; i++) {
    const file = loadeds[i].file;
    if (file === null) continue;
    names.push(relative(cwd, file.bytes()));
  }
  const nested = pinned(sorted(names));
  const packages = pinned(
    Packages.new(cwd, isForLinting, name => {
      if (javascript.all().some(x => isSame(x[0].bytes(), name))) return { kind: NeedKind.Rules };
      if (isText(name, "eslint") && (kindsCount(byEslint) > 0 || lacksEslint)) return { kind: NeedKind.Files };
      const file2: Pinned<Buf> | null = file ?? (nested.length > 0 ? nested.room[0] : null);
      if (file2 !== null) {
        return loaded.all().some(x => isSame(x.bytes(), name)) || sources.all().some(x => isSame(x[1].bytes(), name))
          ? { kind: NeedKind.Configuration, value: pinned(file2.clone()) }
          : null;
      }
      const decides = (own.flavor as Flavor) === Flavor.Oxlint && (isText(name, "oxlint") || isText(name, "vite-plus"));
      return decides ? { kind: NeedKind.Defaults } : null;
    }),
  );
  const made = loader.warnings.lock();
  let notes: Pinned<Vec<Pinned<Buf>>>;
  try {
    notes = pinned(made.unsynchronizedValue.taken());
  } finally {
    made.drop();
  }
  {
    using made = loader.advice.lock();
    notes.add(made.unsynchronizedValue.all());
    made.unsynchronizedValue.length = 0;
  }
  const ignoredEslintConfig = loader.getIgnoredEslintConfig();
  const ignored = ignoredEslintConfig !== null ? ignoredEslintConfig[0].bytes() : null;
  const bunfig = options.hasBunfigSection ? options.bunfig.bytes() : null;
  const out = pinned(new Buf());
  if (how.asJson) {
    const bufs = javascript.all();
    const reasons = rules.notRun.all();
    const json2 = printConfigObject(
      vecOf([
        [letters("path"), file !== null ? printConfigText(file.bytes()) : { kind: JsonKind.Null }],
        [letters("kind"), printConfigText(kindOf(own.flavor)[0])],
        [letters("nested"), texts(nested.all())],
        [letters("ignored"), ignored !== null ? printConfigText(ignored) : { kind: JsonKind.Null }],
        [letters("bunfig"), bunfig !== null ? printConfigText(bunfig) : { kind: JsonKind.Null }],
      ]),
    );
    const object2 = printConfigObject(
      vecOf([
        [letters("linted"), { kind: JsonKind.Number, value: files as number }],
        [letters("by_eslint"), kindsJson(byEslint)],
        [letters("not_linted"), kindsJson(notLinted)],
      ]),
    );
    const texts2 = texts(rules.native.all());
    const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
    vec.reserve(bufs.length);
    for (const buf of bufs) vec.push([buf[0].clone(), texts(buf[1].all())]);
    const json3: Json = { kind: JsonKind.Object, value: vec };
    const vec2 = pinned(new Vec<Json>());
    vec2.reserve(reasons.length);
    for (const [reason, id] of reasons) {
      vec2.push(
        printConfigObject(
          vecOf([
            [letters("rule"), printConfigText(id.bytes())],
            [letters("reason"), printConfigText(reasonKey(reason))],
          ]),
        ),
      );
    }
    const report = printConfigObject(
      vecOf([
        [letters("config"), json2],
        [letters("files"), object2],
        [
          letters("rules"),
          printConfigObject(
            vecOf([
              [letters("native"), texts2],
              [letters("javascript"), json3],
              [letters("not_run"), { kind: JsonKind.Array, value: vec2 }],
            ]),
          ),
        ],
        [letters("packages"), packages.json()],
        [letters("notes"), texts(notes.all())],
      ]),
    );
    writeJsonIndented(out, report, 0);
    out.push(10);
    return out.moved();
  }
  const colors = how.colors;
  const isNative = (own.flavor as Flavor) === Flavor.BuiltIn;
  const flavor = own.flavor as Flavor;
  if (file !== null) {
    let x: true | null;
    if (colors) {
      out.addText("Using \u001b[1m");
      addAsUtf8(out, file.bytes());
      out.addText("\u001b[0m \u001b[2m(");
      out.addText(kindOf(flavor)[1]);
      out.addShort(0xa6d305b1b29n, 6);
      x = true;
    } else {
      out.addShort(0x20676e697355n, 6);
      addAsUtf8(out, file.bytes());
      out.addShort(0x2820n, 2);
      out.addText(kindOf(flavor)[1]);
      out.addShort(0xa29n, 2);
      x = true;
    }
  } else if (!(file === null && flavor === Flavor.BuiltIn && bunfig !== null)) {
    if (file === null && flavor === Flavor.BuiltIn) out.addText("No ESLint or oxlint config found. Using Bun's defaults.\n");
    else if (file === null && flavor === Flavor.Oxlint) out.addText("No config file found. Using oxlint's defaults.\n");
    else out.addText("No config file is used. Only the command line sets rules.\n");
  }
  if (bunfig !== null) {
    const what = isNative ? "[lint], on top of Bun's defaults" : "[lint]";
    let x: true | null;
    if (colors) {
      out.addText("Using \u001b[1m");
      addAsUtf8(out, bunfig);
      out.addText("\u001b[0m \u001b[2m(");
      out.addText(what);
      out.addShort(0xa6d305b1b29n, 6);
      x = true;
    } else {
      out.addShort(0x20676e697355n, 6);
      addAsUtf8(out, bunfig);
      out.addShort(0x2820n, 2);
      out.addText(what);
      out.addShort(0xa29n, 2);
      x = true;
    }
  }
  if (ignored !== null) {
    let x: true | null;
    if (colors) {
      out.addShort(0x6d325b1bn, 4);
      addAsUtf8(out, ignored);
      out.addText(" is ignored because the project also has an oxlint config. Use --config to pick it.\u001b[0m\n");
      x = true;
    } else {
      addAsUtf8(out, ignored);
      out.addText(" is ignored because the project also has an oxlint config. Use --config to pick it.\n");
      x = true;
    }
  }
  if (nested.length !== 0) {
    let x: true | null;
    if (colors) {
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of nested.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item.bytes());
      }
      out.addText("\u001b[2mAlso ");
      addAsUtf8(out, buf.bytes());
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of nested.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item.bytes());
      }
      out.addShort(0x206f736c41n, 5);
      addAsUtf8(out, buf.bytes());
      out.push(10);
      x = true;
    }
  }
  out.push(10);
  writeCount(out, colors, files, files === 1 ? "file to lint" : "files to lint");
  if (kindsCount(byEslint) > 0) {
    const count = kindsCount(byEslint);
    const what = count === 1 ? "of them goes" : "of them go";
    const what2 = `${what} to your installed ESLint: ${kindsSummary(byEslint)}`;
    writeCount(out, colors, kindsCount(byEslint), what2);
  }
  if (kindsCount(notLinted) > 0) {
    const count = kindsCount(notLinted);
    const what = count === 1 ? "file" : "files";
    const what2 = `${what} cannot be linted: ${kindsSummary(notLinted)}`;
    writeCount(out, colors, kindsCount(notLinted), what2);
    if (lacksEslint) {
      out.addText(tinted(colors, c => `        ${c.d}Install eslint to lint them${c.r}\n`));
    }
  }
  out.push(10);
  const native = rules.native.length;
  if (isNative) {
    writeCount(out, colors, native, native === 1 ? "rule is on" : "rules are on");
    writeTable(out, colors, rules.nativeByPlugin().all());
  } else {
    writeCount(out, colors, native, native === 1 ? "rule runs natively" : "rules run natively");
  }
  const inJavascript = rules.javascript.length;
  if (inJavascript > 0 || !isNative) {
    const what = inJavascript === 1 ? "rule runs in JavaScript" : "rules run in JavaScript";
    writeCount(out, colors, inJavascript, what);
    const bufs = javascript.all();
    const rows = pinned(new Vec<[Pinned<Buf>, usize]>());
    rows.reserve(bufs.length);
    for (const buf of bufs) rows.push([buf[0].clone(), buf[1].length]);
    writeTable(out, colors, rows.all());
  }
  if (rules.notRun.length !== 0) {
    const what = rules.notRun.length === 1 ? "rule does not run" : "rules do not run";
    writeCount(out, colors, rules.notRun.length, what);
    for (const group of chunkByList(rules.notRun.all(), (a, b) => a[0] === b[0])) {
      if (group.length === 0) continue;
      const reason = group[0][0];
      const listedCount = reasonIsHarmless(reason) ? 3 : group.length;
      const count = Math.min(group.length, listedCount);
      const ids = pinned(new Vec<Bytes>());
      ids.reserve(count);
      for (let i = 0; i < count; i++) ids.push(group[i][1].bytes());
      let x: true | null;
      if (colors) {
        const groupX = group.length;
        const reasonExplanation = reasonExplanation_201(reason, group.length);
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const id of ids.all()) {
          if (!isFirst) buf.addShort(0x202cn, 2);
          isFirst = false;
          buf.add(id);
        }
        const how = Formatter.with(671088672, 3, null);
        out.addShort(0x202020202020n, 6);
        out.addText(how.number(String(groupX)));
        out.addShort(0x6d325b1b20n, 5);
        out.addText(reasonExplanation);
        out.addShort(0x206d305b1b3an, 6);
        addAsUtf8(out, buf.bytes());
        out.addText(listedCount < group.length ? ", .." : "");
        out.push(10);
        x = true;
      } else {
        const groupX = group.length;
        const reasonExplanation = reasonExplanation_201(reason, group.length);
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const id of ids.all()) {
          if (!isFirst) buf.addShort(0x202cn, 2);
          isFirst = false;
          buf.add(id);
        }
        const how = Formatter.with(671088672, 3, null);
        out.addShort(0x202020202020n, 6);
        out.addText(how.number(String(groupX)));
        out.push(32);
        out.addText(reasonExplanation);
        out.addShort(0x203an, 2);
        addAsUtf8(out, buf.bytes());
        out.addText(listedCount < group.length ? ", .." : "");
        out.push(10);
        x = true;
      }
    }
  }
  packages.write(out, colors);
  if (isNative && bunfig === null) out.addText("\nRun bun lint --init to add a [lint] section to bunfig.toml\n");
  writeNotes(out, colors, notes.all());
  return out.moved();
}
