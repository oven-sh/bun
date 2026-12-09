"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref, failureOf, holdsFor, orNull } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import { ThrownFatal } from "../../../common/records.ts";
import { ParserKind } from "../../../format/html/index.ts";
import { FormatOptions } from "../../../format/options.ts";
import type { Tailwind } from "../../../format/tailwind.ts";
import { Options } from "./cli.ts";
import { Configs, Flavor, type Resolved, type Scope, asFlags, isMissingPlugin } from "./config.ts";
import { FilesKindKind, Ignored, Language, kindWithOptions } from "./files.ts";
import { FailureKind, Scratches, ThrownFmtFailure, format, languageOf } from "./index.ts";
import { onlyWhereSorted, versionIn, versionOfPackage } from "./tailwind.ts";
import { isFile, read, realPath } from "../fs.ts";
import type { Environment } from "../run.ts";
import { Formats, type Formatted, FormattedKind, FormatterKind, Reason, type Request, ThrownFormatsReason } from "../../formats.ts";
import { parse } from "../../json.ts";
import { dirname, join, relative as lintPathsRelative } from "../../paths.ts";
import { LocalKey } from "../../../model/std/thread/local.ts";
import { AtomInternerAsIntern, type InternForAll, Interner } from "../../../sema/atom.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsBool, jsonAsStr, jsonClone, jsonEq, jsonGet } from "../../../sema/json.ts";
import { Session } from "../../../sema/session.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

let FORMAT_LEFT_HERE: PerThread<Pinned<LocalKey<Scratches | null>> | null> = null;
function LEFT(): Pinned<LocalKey<Scratches | null>> {
  return (FORMAT_LEFT_HERE ??= pinned(new LocalKey<Scratches | null>(__RUST_STD_INTERNAL_INIT())));
}

export class ForRulesAsFormats extends Formats {
  constructor(readonly it: Gc<Ref<ForRules>>) {
    super();
  }

  formatted(a: Pinned<Request>): Formatted {
    return this.it.value.formatted(a);
  }
}

/** One rule's options, plus the state that's read once and shared by every file checked with them. */
class ForRulesSet implements Value {
  constructor(
    readonly formatterKind: FormatterKind,
    readonly options: Json | null,
    public usesConfiguration: boolean,
    readonly fileInfoOptions: Json | null,
    /** `Err` means no file can be formatted with these options. */
    readonly read: Read | ThrownFormatsReason,
  ) {}

  static new(request: Pinned<Request>, environment: Pinned<Environment>, defaults: Pinned<Options> | null): ForRulesSet {
    let e: ThrownFormatsReason;
    let read: Read | ThrownFormatsReason;
    tried: {
      failed: {
        const options = commandLine(request, defaults);
        if (options instanceof ThrownFormatsReason) {
          e = options;
          break failed;
        }
        const configs = pinned(Configs.owning(options.clone(), environment));
        // Prettier doesn't read oxfmt's config files.
        const isOxfmtConfig = request.formatterKind === FormatterKind.InstalledPrettier && configs.flavor === Flavor.Oxfmt;
        if (
          isOxfmtConfig ||
          holdsFor(
            failureOf(() => configs.check(), ThrownFatal),
            result => result instanceof ThrownFatal,
          )
        ) {
          e = new ThrownFormatsReason(Reason.Configuration);
          break failed;
        }
        let ignored: Pinned<Ignored>;
        try {
          ignored = Ignored.new(options, environment.cwd.bytes(), configs.flavor, configs.isNative());
        } catch (e2) {
          if (!(e2 instanceof ThrownFatal)) throw e2;
          e = new ThrownFormatsReason(Reason.Configuration);
          break failed;
        }
        read = new Read(
          configs,
          ignored,
          options.withNodeModules,
          /* allowsUnsupported */ request.formatterKind === FormatterKind.BunFormat && options.allowUnsupported,
        );
        break tried;
      }
      read = e;
    }
    const json = request.options;
    const options = json !== null ? jsonClone(json) : null;
    const fileInfoOptions = request.fileInfoOptions;
    return new ForRulesSet(
      request.formatterKind,
      options,
      request.usesConfiguration,
      fileInfoOptions !== null ? jsonClone(fileInfoOptions) : null,
      read,
    );
  }

  isFor(this: Pinned<ForRulesSet>, request: Pinned<Request>): boolean {
    return (
      this.formatterKind === request.formatterKind &&
      this.usesConfiguration === request.usesConfiguration &&
      (this.options === null || request.options === null
        ? this.options === null && request.options === null
        : jsonEq(this.options, request.options)) &&
      (this.fileInfoOptions === null || request.fileInfoOptions === null
        ? this.fileInfoOptions === null && request.fileInfoOptions === null
        : jsonEq(this.fileInfoOptions, request.fileInfoOptions))
    );
  }
}

class Read implements Value {
  constructor(
    readonly configs: Pinned<Configs>,
    readonly ignored: Pinned<Ignored>,
    readonly withNodeModules: boolean,
    /** `allowUnsupported` from `[fmt]`. Only `bun/format` uses it. */
    readonly allowsUnsupported: boolean,
  ) {}
}

/** Returns the names in `plugins`. `Err` if an entry isn't a string or is a plugin that could change how files print. */
function pluginNames(json: Json | null): Pinned<Vec<Pinned<Buf>>> | ThrownFormatsReason {
  const plugins = json !== null ? jsonGet(json, letters("plugins")) : null;
  const jsons = plugins !== null ? jsonAsArray(plugins) : null;
  const all: Lasting<Json[]> = jsons !== null ? jsons : [];
  const vec = pinned(new Vec<Pinned<Buf>>());
  vec.reserve(all.length);
  for (const item of all) {
    const name = jsonAsStr(item);
    if (!(name !== null && !isMissingPlugin(name))) return new ThrownFormatsReason(Reason.Plugin);
    vec.push(Buf.of(name));
  }
  return vec;
}

/**
 * Builds the `bun fmt` command line equivalent to the rule's options. `defaults` supplies `bun fmt`'s own flags, which
 * Prettier doesn't have.
 */
function commandLine(request: Pinned<Request>, defaults: Pinned<Options> | null): Pinned<Options> | ThrownFormatsReason {
  const defaults2 = defaults !== null && request.formatterKind === FormatterKind.BunFormat ? defaults : null;
  const options = defaults2 !== null ? pinned(defaults2.clone()) : pinned(Options.default());
  // `resolveConfig(file, { editorconfig: true })`, or no config at all.
  if (!request.usesConfiguration) options.ignoreConfiguration();
  const json = request.fileInfoOptions;
  const withNodeModules = json !== null ? jsonGet(json, letters("withNodeModules")) : null;
  if (withNodeModules !== null) options.withNodeModules = jsonAsBool(withNodeModules) === true;
  const fileInfoOptions = request.fileInfoOptions;
  const json2 = fileInfoOptions !== null ? jsonGet(fileInfoOptions, letters("ignorePath")) : null;
  let ignorePath: Pinned<Vec<Pinned<Buf>>> | null;
  if (json2 !== null && json2.kind === JsonKind.String) {
    const path = json2.value;
    ignorePath = vecOf([path.clone()]);
  } else if (json2 !== null && json2.kind === JsonKind.Array) {
    const jsons = json2.value.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    vec.reserve(jsons.length);
    for (const json of jsons) {
      const str = jsonAsStr(json);
      if (str === null) return new ThrownFormatsReason(Reason.Option);
      vec.push(Buf.of(str));
    }
    ignorePath = vec;
  } else {
    if (json2 !== null) return new ThrownFormatsReason(Reason.Option);
    if (json2 === null && request.formatterKind === FormatterKind.InstalledPrettier) {
      // The plugin passes `.prettierignore`, so `.gitignore` isn't read.
      ignorePath = vecOf([Buf.ofText(".prettierignore")]);
    } else {
      const old = options.ignorePath;
      options.ignorePath = null as Pinned<Vec<Pinned<Buf>>> | null;
      ignorePath = old;
    }
  }
  options.ignorePath = ignorePath;
  if (request.formatterKind === FormatterKind.InstalledPrettier) options.isLikeOxfmt = false as boolean | null;
  const ruleOptions = request.options;
  if (ruleOptions !== null) {
    const ruleFlags = asFlags(ruleOptions);
    if (ruleFlags === null) return new ThrownFormatsReason(Reason.Option);
    options.format.retain(default_ => {
      return !ruleFlags.all().some(x => isSame(x[0], default_[0]));
    });
    options.format.add(ruleFlags.all());
  }
  const result = pluginNames(request.options);
  if (result instanceof ThrownFormatsReason) return result;
  options.plugins.become(result);
  const names = pluginNames(request.fileInfoOptions);
  if (names instanceof ThrownFormatsReason) return names;
  options.plugins.add(names.all());
  return options;
}

function __RUST_STD_INTERNAL_INIT(): Scratches | null {
  return null;
}

/** Returns the directory and version of the `eslint-plugin-prettier` package that contains the file `module`. */
function pluginContaining(module: Bytes): [Pinned<Buf>, Lasting<u64[]>] | null {
  let next: Bytes | null = dirname(module);
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let found: [Pinned<Buf>, Lasting<u64[]>] | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    const f = (directory: Bytes): [Pinned<Buf>, Lasting<u64[]>] | null => {
      const package_: Pinned<Buf> | null = orNull(() => read(join(directory, letters("package.json")).bytes()), ThrownSysErrorError);
      if (package_ === null) return null;
      const package_2: Json | null = parse(package_.bytes());
      if (package_2 === null) return null;
      const json: Json | null = jsonGet(package_2, letters("name"));
      if (json === null) return null;
      const str: Bytes | null = jsonAsStr(json);
      if (str === null) return null;
      const isThePlugin = isText(str, "eslint-plugin-prettier");
      const version: Lasting<u64[]> | null = versionIn(package_2);
      if (!(version !== null && isThePlugin)) return null;
      return [Buf.of(directory), version.slice()];
    };
    const bufs = f(item);
    if (bufs !== null) {
      found = bufs;
      break;
    }
  }
  return found;
}

/** Same, for the package that resolves from `cwd`. */
function pluginResolvedFrom(cwd: Bytes): [Pinned<Buf>, Lasting<u64[]>] | null {
  let next: Bytes | null = cwd;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let plugin: Pinned<Buf> | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    const join2 = pinned(join(item, letters("node_modules/eslint-plugin-prettier")));
    if (isFile(join(join2.bytes(), letters("package.json")).bytes())) {
      plugin = join2;
      break;
    }
  }
  if (plugin === null) return null;
  const version = versionOfPackage(letters("eslint-plugin-prettier"), cwd);
  if (version === null) return null;
  // Resolve a package manager's symlink, because the plugin's dependencies sit next to the real directory.
  return [realPath(plugin.bytes()) ?? plugin, version.slice()];
}

/**
 * Checks that `eslint-plugin-prettier` and the `prettier` it loads are versions that `bun fmt` matches. `module` is
 * `Request.packageModule`. Without it, the plugin is resolved from `cwd`.
 */
function checkPackages(cwd: Bytes, module: Bytes | null): true | ThrownFormatsReason {
  const found = module !== null ? pluginContaining(module) : pluginResolvedFrom(cwd);
  if (found === null) return new ThrownFormatsReason(Reason.PluginNotFound);
  if (found[1][0] !== 5n) return new ThrownFormatsReason(Reason.PluginVersion);
  const plugin = found[0];
  const version = versionOfPackage(letters("prettier"), plugin.bytes());
  if (version !== null && version[0] === 3n && version[1] === 9n) return true;
  return new ThrownFormatsReason(Reason.Version);
}

/** Implements `Formats` for one `bun lint` run. */
export class ForRules implements Value {
  constructor(
    readonly environment: Pinned<Environment>,
    /** The `[fmt]` section of bunfig.toml. */
    readonly defaults: Pinned<Options> | null,
    /** A run has one or two. */
    readonly sets: Pinned<GuardedBy<Pinned<Vec<Pinned<ForRulesSet>>>, never>>,
    /** Cached `checkPackages` results, keyed by `Request.packageModule`. Nearly every run has just one. */
    readonly packages: Pinned<GuardedBy<Pinned<Vec<[Pinned<Buf> | null, true | ThrownFormatsReason]>>, never>>,
  ) {}

  static new(environment: Pinned<Environment>, defaults: Pinned<Options> | null): ForRules {
    return new ForRules(
      environment,
      defaults,
      /* sets */ GuardedBy.new<Pinned<Vec<Pinned<ForRulesSet>>>, never>(new Vec<Pinned<ForRulesSet>>()),
      /* packages */ GuardedBy.new<Pinned<Vec<[Pinned<Buf> | null, true | ThrownFormatsReason]>>, never>(
        new Vec<[Pinned<Buf> | null, true | ThrownFormatsReason]>(),
      ),
    );
  }

  setFor(request: Pinned<Request>): Pinned<ForRulesSet> {
    using sets = this.sets.lock();
    const setsSet = sets.unsynchronizedValue.all().find(item => item.isFor(request)) ?? null;
    if (setsSet !== null) return setsSet;
    const set = pinned(ForRulesSet.new(request, this.environment, this.defaults));
    sets.unsynchronizedValue.push(set);
    return set;
  }

  format(request: Pinned<Request>): Formatted | ThrownFormatsReason {
    const isPrettier = request.formatterKind === FormatterKind.InstalledPrettier;
    if (isPrettier && request.followsPackages) {
      const module = request.packageModule;
      const packages = this.packages.lock();
      let packagesLives = true;
      try {
        const all = packages.unsynchronizedValue.all();
        let found: [Pinned<Buf> | null, true | ThrownFormatsReason] | null = null;
        for (const item of all) {
          const buf = item[0];
          const bytes = buf !== null ? buf.bytes() : null;
          if (bytes === null || module === null ? bytes === null && module === null : isSame(bytes, module)) {
            found = item;
            break;
          }
        }
        const known = found !== null ? found[1] : null;
        if (known !== null) {
          if (known instanceof ThrownFormatsReason) return known;
        } else {
          const checked = checkPackages(this.environment.cwd.bytes(), module);
          packages.unsynchronizedValue.push([module !== null ? Buf.of(module) : null, checked]);
          if (checked instanceof ThrownFormatsReason) return checked;
        }
      } finally {
        if (packagesLives) packages.drop();
      }
    }
    const set = this.setFor(request);
    const read = set.read;
    let e: ThrownFormatsReason;
    if (read instanceof ThrownFormatsReason) {
      e = read;
      return new ThrownFormatsReason(e.error);
    }
    const { configs, ignored, withNodeModules, allowsUnsupported } = read;
    const path = request.pathOnDisk;
    // `getFileInfo(file).ignored`
    const relative = pinned(lintPathsRelative(this.environment.cwd.bytes(), path));
    let isInNodeModules2 = !withNodeModules;
    if (isInNodeModules2) {
      const iterator = split(relative.bytes(), letters("/"));
      let found: boolean = false;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (isText(next, "node_modules")) {
          found = true;
          break;
        }
      }
      isInNodeModules2 = found;
    }
    if (isInNodeModules2 || ignored.ignoresFile(path, null)) return { kind: FormattedKind.Skipped };
    // A block extracted by a processor. The plugin skips blocks from files that Prettier formats as a whole.
    if (!isSame(request.path, path)) {
      const options = kindWithOptions(path, FormatOptions.default());
      if (
        options !== null &&
        (options.kind === FilesKindKind.Script ||
          options.kind === FilesKindKind.Markdown ||
          options.kind === FilesKindKind.Mdx ||
          (options.kind === FilesKindKind.Html &&
            (options.value.kind === ParserKind.Html || options.value.kind === ParserKind.Vue || options.value.kind === ParserKind.Angular)))
      ) {
        return { kind: FormattedKind.Skipped };
      }
      return new ThrownFormatsReason(Reason.Language);
    }
    let scope: Pinned<Scope>;
    try {
      scope = configs.forDirectory(dirname(path));
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      return new ThrownFormatsReason(Reason.Configuration);
    }
    if (ignored.ignoresFile(path, configs.configIgnores(scope))) return { kind: FormattedKind.Skipped };
    if (isPrettier && configs.isOxfmtFor(scope)) return new ThrownFormatsReason(Reason.Configuration);
    if (!allowsUnsupported && configs.missingPlugins(scope, path).length !== 0) return new ThrownFormatsReason(Reason.Plugin);
    switch (languageOf(configs, scope, path)) {
      case Language.Supported:
        break;
      case Language.Unknown:
        if (isPrettier) break;
        // `parser: inferredParser ?? 'babel'`
        return new ThrownFormatsReason(Reason.Language);
      default:
        return new ThrownFormatsReason(Reason.Language);
    }
    let resolved: Pinned<Resolved>;
    try {
      resolved = configs.optionsFor(scope, path);
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      return new ThrownFormatsReason(Reason.Configuration);
    }
    if (!allowsUnsupported && resolved.hasUnsupportedOption) return new ThrownFormatsReason(Reason.Option);
    if (kindWithOptions(path, resolved.options) === null) resolved.options.set(letters("parser"), letters("babel"));
    const kind = kindWithOptions(path, resolved.options);
    onlyWhereSorted(resolved.options, kind);
    // `bun fmt` does the same, and then doesn't sort the classes.
    if (allowsUnsupported) {
      const tailwind = resolved.options.tailwind;
      if (tailwind !== null && !tailwind.orders.hasTailwind()) resolved.options.tailwind = null as Pinned<Tailwind> | null;
    }
    const localkey = LEFT();
    const old = localkey.value;
    localkey.value = null;
    const scratch = old ?? Scratches.default();
    using names = pinned(Session.new());
    const names2: InternForAll = new AtomInternerAsIntern(Interner.newIn(names));
    let formatted: [Pinned<Buf>, u32 | null] | ThrownFmtFailure;
    try {
      formatted = format(path, request.text, resolved, [names2, names], scratch, false);
    } catch (e) {
      if (!(e instanceof ThrownFmtFailure)) throw e;
      formatted = e;
    }
    const localkey2 = LEFT();
    localkey2.value = scratch;
    // Asking Tailwind means spawning a process, which takes about a second. `bun fmt` does that once for all files.
    // Here it would happen for every file with a class that no earlier file had.
    const tailwind = resolved.options.tailwind;
    if (tailwind !== null && tailwind.getHasMissed()) return new ThrownFormatsReason(Reason.Classes);
    if (!(formatted instanceof ThrownFmtFailure)) {
      const text = formatted[0];
      if (isSame(text.bytes(), request.text)) return { kind: FormattedKind.Same };
    }
    if (!(formatted instanceof ThrownFmtFailure)) {
      const text = formatted[0];
      return { kind: FormattedKind.Text, value: text };
    }
    if (formatted instanceof ThrownFmtFailure && formatted.error.kind === FailureKind.Syntax)
      return new ThrownFormatsReason(Reason.SyntaxError);
    return new ThrownFormatsReason(Reason.Unverified);
  }

  formatted(request: Pinned<Request>): Formatted {
    const format = this.format(request);
    let e: ThrownFormatsReason;
    if (format instanceof ThrownFormatsReason) {
      e = format;
      return { kind: FormattedKind.NotNative, value: e.error };
    }
    return format;
  }
}
