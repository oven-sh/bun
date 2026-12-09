"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiLetter, isSame, isText, lower, startsWith, startsWithText } from "../../../../rust/bytes.ts";
import { type One, boxed, defined, oneOf } from "../../../../rust/pointers.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { beginOnce, endOnce, makeOnce } from "../../../../rust/threads.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../../rust/vec.ts";
import { addressOfElement, bitOf, catchUp, ch, letters, subarray, u64 } from "dough";
import { replaceOwned, withoutTrailingSlash } from "../../../bun-core/index.ts";
import { isIdentifier } from "../../../bun-core/string/identifier.ts";
import { containsChar, immutableCountChar, indexOfCharUsize, isNonEmptyField, split } from "../../../bun-core/string/immutable.ts";
import { CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { allocSliceFillIter } from "../../../model/alloc/mimalloc-arena.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { fromPortableSpecifier } from "../../../paths/portable.ts";
import { type Interner, atomIsSome } from "../../atom.ts";
import { JsxPragmas } from "../../hir.ts";
import { type Json, jsonAsArray, jsonAsBool, jsonAsObject, jsonAsStr } from "../../json.ts";
import {
  Memo,
  type Resolver,
  ancestors,
  basename,
  containsPath,
  inside,
  isJavascriptFile,
  join,
  parentDirectory,
  pathIsRelative,
} from "../../resolve.ts";
import { getFirst, resolverCodeHost, resolverCodeOptions, resolverConfigCaches } from "../code.ts";
import { isInside, splitAfterLastSlash } from "./computed.ts";
import { resolverAotPackageDirectory } from "./manifest.ts";
import { isInNodeModules, joinUnrooted } from "./search.ts";
import "../../session.ts";

const CONFIG_FILE_NAMES: [Bytes, Bytes] = [letters("tsconfig.json"), letters("jsconfig.json")];

const FIND_CONFIG_FILE_TABLE: Lasting<Bytes[]> = [CONFIG_FILE_NAMES[0], CONFIG_FILE_NAMES[1]];

const MAX_EXTENDED_CONFIGS: usize = 64;

function jsxRuntimeHash(self: JsxRuntime, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum JsxRuntime {
  Automatic,
  Classic,
}

export class JsxSettings implements Value {
  constructor(
    readonly runtime: JsxRuntime,
    readonly isDevelopment: boolean,
    readonly factory: Pinned<Vec<Pinned<Buf>>>,
    readonly fragment: Pinned<Vec<Pinned<Buf>>>,
    readonly importSource: Pinned<Buf>,
  ) {}

  clone(): JsxSettings {
    return new JsxSettings(
      this.runtime,
      this.isDevelopment,
      vecOf(this.factory.all().map(x => pinned(x.clone()))),
      vecOf(this.fragment.all().map(x => pinned(x.clone()))),
      this.importSource.clone(),
    );
  }

  equals(jsxSettings: JsxSettings): boolean {
    return (
      this.runtime === jsxSettings.runtime &&
      this.isDevelopment === jsxSettings.isDevelopment &&
      isSameList(this.factory.all(), jsxSettings.factory.all(), (x, y) => isSame(x.bytes(), y.bytes())) &&
      isSameList(this.fragment.all(), jsxSettings.fragment.all(), (x, y) => isSame(x.bytes(), y.bytes())) &&
      isSame(this.importSource.bytes(), jsxSettings.importSource.bytes())
    );
  }

  hash(state: Pinned<FxHasher>): void {
    jsxRuntimeHash(this.runtime, state);
    state.writeU8(bitOf(this.isDevelopment));
    state.writeUsize(this.factory.length);
    for (const item of this.factory.all()) {
      state.writeUsize(item.length);
      state.write(item.bytes());
    }
    state.writeUsize(this.fragment.length);
    for (const item of this.fragment.all()) {
      state.writeUsize(item.length);
      state.write(item.bytes());
    }
    state.writeUsize(this.importSource.length);
    state.write(this.importSource.bytes());
  }

  static default(): JsxSettings {
    return new JsxSettings(
      JsxRuntime.Automatic,
      /* isDevelopment */ true,
      /* factory */ vecOf<Pinned<Buf>>([Buf.ofText("React"), Buf.ofText("createElement")]),
      /* fragment */ vecOf<Pinned<Buf>>([Buf.ofText("React"), Buf.ofText("Fragment")]),
      /* importSource */ Buf.ofText("react"),
    );
  }

  runtimeSpecifier(): Buf {
    "use inline";
    const subpath = this.isDevelopment ? letters("/jsx-dev-runtime") : letters("/jsx-runtime");
    return concat(this.importSource.bytes(), subpath);
  }

  withPragmas(pragmas: Pinned<JsxPragmas>, atoms: Pinned<Interner>): JsxSettings | null {
    if (pragmas.equals(JsxPragmas.default())) return null;
    const isClassic = pragmas.classic;
    const runtime = isClassic !== null ? (isClassic ? JsxRuntime.Classic : JsxRuntime.Automatic) : null;
    const isDevelopment = pragmas.isDevelopment;
    const atom = pragmas.factory;
    const text = atomIsSome(atom) ? atoms.bytes(atom) : null;
    const factory = text !== null ? splitMembers(text) : null;
    const pragmasAtom = pragmas.fragmentFactory;
    const bytes = atomIsSome(pragmasAtom) ? atoms.bytes(pragmasAtom) : null;
    const fragment = bytes !== null ? splitMembers(bytes) : null;
    const atom2 = pragmas.importSource;
    const bytes2 = atomIsSome(atom2) ? atoms.bytes(atom2) : null;
    const fields = pinned(
      new JsxFields(runtime, isDevelopment, factory, fragment, /* importSource */ bytes2 !== null ? Buf.of(bytes2) : null),
    );
    return fields.applyTo(this);
  }
}

export class TranspileSettings implements Value {
  constructor(
    readonly jsx: JsxSettings,
    public experimentalDecorators: boolean,
    readonly emitsDecoratorMetadata: boolean,
    readonly useDefineForClassFields: boolean | null,
    readonly bunRunAssignsClassFields: boolean,
  ) {}

  clone(this: Pinned<TranspileSettings>): TranspileSettings {
    return new TranspileSettings(
      this.jsx.clone(),
      this.experimentalDecorators,
      this.emitsDecoratorMetadata,
      this.useDefineForClassFields,
      this.bunRunAssignsClassFields,
    );
  }

  equals(this: Pinned<TranspileSettings>, transpileSettings: Pinned<TranspileSettings>): boolean {
    return (
      this.jsx.equals(transpileSettings.jsx) &&
      this.experimentalDecorators === transpileSettings.experimentalDecorators &&
      this.emitsDecoratorMetadata === transpileSettings.emitsDecoratorMetadata &&
      this.useDefineForClassFields === transpileSettings.useDefineForClassFields &&
      this.bunRunAssignsClassFields === transpileSettings.bunRunAssignsClassFields
    );
  }

  eq(this: Pinned<TranspileSettings>, other: Pinned<TranspileSettings>): boolean {
    return this.equals(other);
  }

  hash(this: Pinned<TranspileSettings>, other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(this: Pinned<TranspileSettings>): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(this: Pinned<TranspileSettings>, state: Pinned<FxHasher>): void {
    this.jsx.hash(state);
    state.writeU8(bitOf(this.experimentalDecorators));
    state.writeU8(bitOf(this.emitsDecoratorMetadata));
    const useDefineForClassFields = this.useDefineForClassFields;
    state.writeIsize(bitOf(useDefineForClassFields !== null));
    if (useDefineForClassFields !== null) state.writeU8(bitOf(useDefineForClassFields));
    state.writeU8(bitOf(this.bunRunAssignsClassFields));
  }
}

export class CodeConfig implements Value {
  constructor(
    readonly baseUrl: Bytes | null,
    readonly paths: Lasting<[Bytes, Lasting<Bytes[]>][]>,
    readonly pathsDirectory: Bytes,
    readonly settings: Pinned<TranspileSettings>,
  ) {}

  canMatchPrefix(prefix: Bytes): boolean {
    return this.paths.some(x => canMatch(x[0], prefix));
  }

  findNamesThatBeginWith(prefix: Bytes): Pinned<Vec<ConfiguredName>> | null {
    const names = pinned(new Vec<ConfiguredName>());
    for (const path of this.paths) {
      if (!canMatch(path[0], prefix)) continue;
      const [key, substitutions] = path;
      const written = stripSuffix(key, "*");
      if (written === null) {
        if (containsChar(key, ch("*"))) return null;
        names.push({ kind: ConfiguredNameKind.Whole, value: key });
        continue;
      }
      for (const substitution of substitutions) {
        const directory = stripSuffix(substitution, "/*");
        if (directory === null) return null;
        const remaining = stripPrefixBytes(prefix, written) ?? NOTHING;
        const root = pinned(joinUnrooted(directory, splitAfterLastSlash(remaining)[0]));
        const namesFolder = !isInside(this.pathsDirectory, withoutTrailingSlash(root.bytes()));
        if (!namesFolder) return null;
        names.push({ kind: ConfiguredNameKind.Below, written, directory });
      }
    }
    const baseUrl = this.baseUrl;
    if (baseUrl !== null) {
      const remaining = stripPrefix(prefix, "") ?? NOTHING;
      const root = pinned(joinUnrooted(baseUrl, splitAfterLastSlash(remaining)[0]));
      const namesFolder = !isInside(baseUrl, withoutTrailingSlash(root.bytes()));
      if (!namesFolder) return null;
      names.push({ kind: ConfiguredNameKind.Below, written: NOTHING, directory: baseUrl });
    }
    return names;
  }
}

export const enum ConfiguredNameKind {
  Whole,
  Below,
}
export type ConfiguredName =
  | { readonly kind: ConfiguredNameKind.Whole; readonly value: Bytes }
  | { readonly kind: ConfiguredNameKind.Below; readonly written: Bytes; readonly directory: Bytes };

function canMatch(key: Bytes, prefix: Bytes): boolean {
  const star = indexOfCharUsize(key, ch("*"));
  if (star === null) return startsWith(key, prefix);
  const keyPrefix = cut(key, 0, star);
  return startsWith(keyPrefix, prefix) || startsWith(prefix, keyPrefix);
}

export class ConfigCaches implements Value {
  readonly overrideConfigAt: Inline<Lasting<(CodeConfig | null | undefined)[]>, 1>;

  get overrideConfig(): CodeConfig | null | undefined {
    return this.overrideConfigAt[0];
  }

  set overrideConfig(x: CodeConfig | null | undefined) {
    this.overrideConfigAt[0] = x;
  }

  readonly inWorkingDirectoryAt: Inline<Lasting<(CodeConfig | null | undefined)[]>, 1>;

  get inWorkingDirectory(): CodeConfig | null | undefined {
    return this.inWorkingDirectoryAt[0];
  }

  set inWorkingDirectory(x: CodeConfig | null | undefined) {
    this.inWorkingDirectoryAt[0] = x;
  }

  readonly defaultSettingsAt: Inline<Lasting<(Pinned<TranspileSettings> | null)[]>, 1>;

  get defaultSettings(): Pinned<TranspileSettings> | null {
    return this.defaultSettingsAt[0];
  }

  set defaultSettings(x: Pinned<TranspileSettings> | null) {
    this.defaultSettingsAt[0] = x;
  }

  readonly isDevelopmentAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get isDevelopment(): boolean | null {
    return this.isDevelopmentAt[0];
  }

  set isDevelopment(x: boolean | null) {
    this.isDevelopmentAt[0] = x;
  }

  readonly bunRunAssignsClassFieldsAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get bunRunAssignsClassFields(): boolean | null {
    return this.bunRunAssignsClassFieldsAt[0];
  }

  set bunRunAssignsClassFields(x: boolean | null) {
    this.bunRunAssignsClassFieldsAt[0] = x;
  }

  constructor(
    readonly byDirectory: Memo<CodeConfig | null>,
    overrideConfig: CodeConfig | null | undefined,
    inWorkingDirectory: CodeConfig | null | undefined,
    defaultSettings: Pinned<TranspileSettings> | null,
    readonly aotPackageSettings: Memo<Pinned<TranspileSettings>>,
    isDevelopment: boolean | null,
    bunRunAssignsClassFields: boolean | null,
  ) {
    this.overrideConfigAt = [overrideConfig];
    this.inWorkingDirectoryAt = [inWorkingDirectory];
    this.defaultSettingsAt = [defaultSettings];
    this.isDevelopmentAt = [isDevelopment];
    this.bunRunAssignsClassFieldsAt = [bunRunAssignsClassFields];
  }

  static new(areSmall: boolean): ConfigCaches {
    "use inline";
    return new ConfigCaches(
      /* byDirectory */ Memo.new<CodeConfig | null>(areSmall),
      /* overrideConfig */ undefined,
      /* inWorkingDirectory */ undefined,
      /* defaultSettings */ null,
      /* aotPackageSettings */ Memo.new<Pinned<TranspileSettings>>(areSmall),
      /* isDevelopment */ null,
      /* bunRunAssignsClassFields */ null,
    );
  }
}

class JsxFields implements Value {
  constructor(
    public runtime: JsxRuntime | null,
    public isDevelopment: boolean | null,
    public factory: Pinned<Vec<Pinned<Buf>>> | null,
    public fragment: Pinned<Vec<Pinned<Buf>>> | null,
    public importSource: Pinned<Buf> | null,
  ) {}

  moved(): JsxFields {
    return new JsxFields(this.runtime, this.isDevelopment, this.factory, this.fragment, this.importSource);
  }

  static default(): JsxFields {
    return new JsxFields(/* runtime */ null, /* isDevelopment */ null, /* factory */ null, /* fragment */ null, /* importSource */ null);
  }

  static parse(options: Json): JsxFields {
    const name = stringEntry(options, letters("jsx"));
    const emit = name !== null ? parseJsxEmit(name) : null;
    const runtime = emit !== null ? emit[0] : null;
    const isDevelopment = emit !== null ? emit[1] : null;
    const f = (key: Bytes): Pinned<Vec<Pinned<Buf>>> | null => {
      const text = stringEntry(options, key);
      if (text === null) return null;
      const members = splitMembers(text);
      if (members === null) return null;
      const areIdentifiers = members.all().every(x => isIdentifier(x.bytes()));
      return areIdentifiers ? members : null;
    };
    const factory = f(letters("jsxFactory"));
    const f2 = (key: Bytes): Pinned<Vec<Pinned<Buf>>> | null => {
      const text = stringEntry(options, key);
      if (text === null) return null;
      const members = splitMembers(text);
      if (members === null) return null;
      const areIdentifiers = members.all().every(x => isIdentifier(x.bytes()));
      return areIdentifiers ? members : null;
    };
    const fragment = f2(letters("jsxFragmentFactory"));
    const text = stringEntry(options, letters("jsxImportSource"));
    let importSource: Pinned<Buf> | null;
    if (text !== null) {
      const portableSpecifier = fromPortableSpecifier(text);
      const buf: Pinned<Buf> = portableSpecifier.kind === CowKind.Borrowed ? Buf.of(portableSpecifier.value) : portableSpecifier.value;
      importSource = buf;
    } else {
      importSource = null;
    }
    return new JsxFields(runtime, isDevelopment, factory, fragment, importSource);
  }

  inherit(this: Pinned<JsxFields>, parent: Pinned<JsxFields>): void {
    this.runtime = this.runtime ?? parent.runtime;
    this.isDevelopment = this.isDevelopment ?? parent.isDevelopment;
    const old = this.factory;
    this.factory = null as Pinned<Vec<Pinned<Buf>>> | null;
    this.factory = old ?? parent.factory;
    const oldFragment = this.fragment;
    this.fragment = null as Pinned<Vec<Pinned<Buf>>> | null;
    this.fragment = oldFragment ?? parent.fragment;
    const oldImportSource = this.importSource;
    this.importSource = null as Pinned<Buf> | null;
    this.importSource = oldImportSource ?? parent.importSource;
  }

  applyTo(this: Pinned<JsxFields>, base: JsxSettings): JsxSettings {
    const factory = this.factory ?? base.factory;
    const fragment = this.fragment ?? base.fragment;
    const importSource = this.importSource ?? base.importSource;
    return new JsxSettings(
      this.runtime ?? base.runtime,
      this.isDevelopment ?? base.isDevelopment,
      vecOf(factory.all().map(x => pinned(x.clone()))),
      vecOf(fragment.all().map(x => pinned(x.clone()))),
      importSource.clone(),
    );
  }
}

class ParsedConfig implements Value {
  constructor(
    public extends_: Pinned<Buf> | null,
    public baseUrl: Pinned<Buf> | null,
    public paths: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> | null,
    readonly pathsDirectory: Inline<Pinned<Buf>>,
    readonly jsx: Inline<Pinned<JsxFields>>,
    public emitsDecoratorMetadata: boolean,
    public experimentalDecorators: boolean,
    public useDefineForClassFields: boolean | null,
    readonly hasCompilerOptions: boolean,
  ) {}

  static default(): ParsedConfig {
    "use inline";
    return new ParsedConfig(
      /* extends_ */ null,
      /* baseUrl */ null,
      /* paths */ null,
      /* pathsDirectory */ new Buf(),
      JsxFields.default(),
      /* emitsDecoratorMetadata */ false,
      /* experimentalDecorators */ false,
      /* useDefineForClassFields */ null,
      /* hasCompilerOptions */ false,
    );
  }

  static parse(path: Bytes, json: Json): ParsedConfig {
    const configDir = parentDirectory(path);
    const entry = stringEntry(json, letters("extends"));
    const rest = entry !== null && entry.length !== 0 && !isInNodeModules(configDir) ? entry : null;
    const extends_: Pinned<Buf> | null = rest !== null ? join(configDir, rest) : null;
    const options = getFirst(json, letters("compilerOptions"));
    if (options === null)
      return new ParsedConfig(
        extends_,
        /* baseUrl */ null,
        /* paths */ null,
        /* pathsDirectory */ new Buf(),
        JsxFields.default(),
        /* emitsDecoratorMetadata */ false,
        /* experimentalDecorators */ false,
        /* useDefineForClassFields */ null,
        /* hasCompilerOptions */ false,
      );
    const writtenBaseUrl = stringEntry(options, letters("baseUrl"));
    const hasBaseUrl = writtenBaseUrl !== null;
    const buf: Pinned<Buf> | null = writtenBaseUrl !== null ? replaceConfigDir(writtenBaseUrl, configDir) : null;
    const baseUrl: Pinned<Buf> | null = buf !== null && buf.length !== 0 ? join(configDir, buf.bytes()) : null;
    const json2 = getFirst(options, letters("paths"));
    const paths = json2 !== null ? jsonAsObject(json2) : null;
    const bufs: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> | null =
      paths !== null ? parsePaths(paths, configDir, hasBaseUrl) : null;
    const buf2: Pinned<Buf> | null = baseUrl !== null ? baseUrl.clone() : null;
    const pathsDirectory = buf2 ?? pinned(Buf.of(configDir));
    const jsx = pinned(JsxFields.parse(options));
    const emitsDecoratorMetadata = boolEntry(options, letters("emitDecoratorMetadata")) === true;
    const experimentalDecorators = boolEntry(options, letters("experimentalDecorators")) === true;
    const useDefineForClassFields = boolEntry(options, letters("useDefineForClassFields"));
    return new ParsedConfig(
      extends_,
      baseUrl,
      /* paths */ bufs,
      pathsDirectory.moved(),
      jsx.moved(),
      emitsDecoratorMetadata,
      experimentalDecorators,
      useDefineForClassFields,
      /* hasCompilerOptions */ true,
    );
  }

  inherit(this: Pinned<ParsedConfig>, parent: Pinned<ParsedConfig>): void {
    this.extends_ = parent.extends_;
    const old = this.baseUrl;
    this.baseUrl = null as Pinned<Buf> | null;
    this.baseUrl = old ?? parent.baseUrl;
    if (this.paths === null) {
      this.paths = parent.paths;
      this.pathsDirectory.become(parent.pathsDirectory.moved());
    }
    this.jsx.inherit(parent.jsx.moved());
    this.emitsDecoratorMetadata ||= parent.emitsDecoratorMetadata;
    this.experimentalDecorators = parent.experimentalDecorators;
    const useDefine = parent.useDefineForClassFields;
    this.useDefineForClassFields = this.useDefineForClassFields ?? useDefine;
  }
}

export function resolverEnclosingCodeConfig(self: Pinned<Resolver>, directory: Bytes): CodeConfig | null {
  if (!resolverIsUnderTsconfigOverride(self, directory)) return resolverNearestCodeConfig(self, directory);
  const load = (): CodeConfig | null => {
    const path = resolverOverridePath(self);
    if (path === null) return null;
    return resolverLoadConfig(self, path.bytes());
  };
  const configcaches = resolverConfigCaches(self);
  if (configcaches.overrideConfigAt[0] === undefined) {
    const turn = beginOnce(addressOfElement(configcaches.overrideConfigAt, 0));
    try {
      if (configcaches.overrideConfigAt[0] === undefined) {
        configcaches.overrideConfigAt[0] = undefined as CodeConfig | null | undefined;
        configcaches.overrideConfigAt[0] = load();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return defined(configcaches.overrideConfigAt[0]);
}

export function resolverIsUnderTsconfigOverride(self: Pinned<Resolver>, directory: Bytes): boolean {
  return resolverCodeOptions(self).tsconfigOverride !== null;
}

export function resolverTranspilesByWorkingDirectory(self: Pinned<Resolver>): boolean {
  return resolverCodeOptions(self).transpilesByWorkingDirectory;
}

export function resolverTranspileSettings(self: Pinned<Resolver>, path: Bytes): Pinned<TranspileSettings> {
  return resolverTranspileSettingsAs(self, path, () => isJavascriptFile(self.host, path));
}

export function resolverTranspileSettingsAs(self: Pinned<Resolver>, path: Bytes, isJavascript: () => boolean): Pinned<TranspileSettings> {
  if (resolverIsAotSourceOfDependency(self, path, isJavascript)) return resolverAotPackageSettings(self, parentDirectory(path));
  return resolverConfiguredTranspileSettings(self, path);
}

function resolverConfiguredTranspileSettings(self: Pinned<Resolver>, path: Bytes): Pinned<TranspileSettings> {
  const transpiles = resolverTranspilesByWorkingDirectory(self);
  const config = transpiles
    ? resolverCodeConfigInWorkingDirectory(self)
    : !transpiles && resolverCodeHost(self).isGivenInMemory(path)
      ? null
      : resolverEnclosingCodeConfig(self, cowDeref_U8s(resolverCodeHost(self).directoryOf(path)));
  const createDefault = (): Pinned<TranspileSettings> => resolverCreateSettings(self, ParsedConfig.default());
  const configcaches = resolverConfigCaches(self);
  if (config !== null) return config.settings;
  makeOnce(configcaches.defaultSettingsAt, 0, () => createDefault());
  return configcaches.defaultSettingsAt[0]!;
}

function resolverCodeConfigInWorkingDirectory(self: Pinned<Resolver>): CodeConfig | null {
  const find = (): CodeConfig | null => {
    const directory = resolverCodeOptions(self).workingDirectory;
    const liesThere = resolverIsUnderTsconfigOverride(self, directory.bytes()) || resolverFindConfigFile(self, directory.bytes()) !== null;
    const codeConfig = liesThere ? resolverEnclosingCodeConfig(self, directory.bytes()) : undefined;
    if (codeConfig === undefined) return null;
    return codeConfig;
  };
  const configcaches = resolverConfigCaches(self);
  if (configcaches.inWorkingDirectoryAt[0] === undefined) {
    const turn = beginOnce(addressOfElement(configcaches.inWorkingDirectoryAt, 0));
    try {
      if (configcaches.inWorkingDirectoryAt[0] === undefined) {
        configcaches.inWorkingDirectoryAt[0] = undefined as CodeConfig | null | undefined;
        configcaches.inWorkingDirectoryAt[0] = find();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return defined(configcaches.inWorkingDirectoryAt[0]);
}

function resolverIsAotSourceOfDependency(self: Pinned<Resolver>, path: Bytes, isJavascript: () => boolean): boolean {
  const workingDirectory = resolverCodeOptions(self).workingDirectory;
  if (!!isJavascript()) return false;
  const parent = resolverAotPackageDirectory(self, path);
  return parent !== null && !containsPath(parent, workingDirectory.bytes(), self.host.isCaseSensitive());
}

function resolverAotPackageSettings(self: Pinned<Resolver>, directory: Bytes): Pinned<TranspileSettings> {
  const byDirectory = resolverConfigCaches(self).aotPackageSettings;
  const known = byDirectory.get(directory);
  if (known !== null) return known;
  const iterator = pinned(ancestors(directory));
  let stated2: Pinned<ParsedConfig> | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (isText(basename(next), "node_modules")) break;
    const path = pinned(inside(next, letters("package.json")));
    if (!self.isFile(path.bytes())) continue;
    const config = resolverReadConfig(self, path.bytes());
    if (config !== null && config.hasCompilerOptions) {
      stated2 = config;
      break;
    }
  }
  const stated = stated2 ?? pinned(ParsedConfig.default());
  const options = resolverCodeOptions(self);
  const isDevelopment = options.forcedJsxDevelopment ?? stated.jsx.isDevelopment ?? options.jsx.isDevelopment;
  const base = stated.jsx.applyTo(JsxSettings.default());
  const settings = pinned(
    new TranspileSettings(
      new JsxSettings(base.runtime, isDevelopment, base.factory, base.fragment, base.importSource),
      stated.experimentalDecorators,
      stated.emitsDecoratorMetadata,
      stated.useDefineForClassFields,
      resolverBunRunAssignsClassFields(self),
    ),
  );
  return byDirectory.insert(directory, settings);
}

function resolverNearestCodeConfig(self: Pinned<Resolver>, directory: Bytes): CodeConfig | null {
  const byDirectory = resolverConfigCaches(self).byDirectory;
  let config: CodeConfig | null = null;
  let unknownCount: usize = 0;
  const iterator = pinned(ancestors(directory));
  for (let ancestor = iterator.iteratorNext(); ancestor !== null; ancestor = iterator.iteratorNext()) {
    const known = byDirectory.lookUp(ancestor);
    if (known !== undefined) {
      config = known;
      break;
    }
    unknownCount++;
    const path = resolverFindConfigFile(self, ancestor);
    if (path !== null) {
      config = resolverLoadConfig(self, path.bytes());
      break;
    }
  }
  const iterator2 = pinned(ancestors(directory));
  let count = 0;
  while (count < unknownCount) {
    const ancestor = iterator2.iteratorNext();
    if (ancestor === null) break;
    count++;
    byDirectory.insert(ancestor, config);
  }
  return config;
}

function resolverFindConfigFile(self: Pinned<Resolver>, directory: Bytes): Pinned<Buf> | null {
  if (!startsWithText(directory, "/")) return null;
  let left = FIND_CONFIG_FILE_TABLE;
  let found: Pinned<Buf> | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const directoryInside = pinned(inside(directory, left2[0]));
    if (self.isFile(directoryInside.bytes())) {
      found = directoryInside;
      break;
    }
  }
  return found;
}

function resolverOverridePath(self: Pinned<Resolver>): Pinned<Buf> | null {
  const codeoptions = resolverCodeOptions(self);
  const tsconfigOverride = codeoptions.tsconfigOverride;
  if (tsconfigOverride === null) return null;
  const path = tsconfigOverride.bytes();
  return self.host.isDir(path) ? inside(path, letters("tsconfig.json")) : Buf.of(path);
}

function resolverLoadConfig(self: Pinned<Resolver>, path: Bytes): CodeConfig | null {
  const merged = resolverLoadMerged(self, path);
  if (merged === null) return null;
  const session = self.session;
  const paths = merged.paths;
  const entries: Lasting<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>][]> = paths !== null ? paths.all() : [];
  const baseUrl = merged.baseUrl;
  const bytes = baseUrl !== null ? self.keep(baseUrl.bytes()) : null;
  const all = pinned(new Vec<[Bytes, Lasting<Bytes[]>]>());
  all.reserve(entries.length);
  for (const [key, substitutions] of entries) {
    const bufs = substitutions.all();
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(bufs.length);
    for (const buf of bufs) vec.push(self.keep(join(merged.pathsDirectory.bytes(), buf.bytes()).bytes()));
    const absolute = allocSliceFillIter(vec.all());
    all.push([self.keep(key.bytes()), absolute]);
  }
  const box = boxed(
    new CodeConfig(
      /* baseUrl */ bytes,
      /* paths */ all.all(),
      self.keep(merged.pathsDirectory.bytes()),
      resolverCreateSettings(self, merged),
    ),
  );
  return box.value;
}

function resolverLoadMerged(self: Pinned<Resolver>, path: Bytes): Pinned<ParsedConfig> | null {
  const merged = resolverReadConfig(self, path);
  if (merged === null) return null;
  let configCount: usize = 1;
  for (;;) {
    const old = merged.extends_;
    merged.extends_ = null;
    const parent = old !== null ? resolverReadConfig(self, old.bytes()) : null;
    if (parent === null) break;
    if (configCount === MAX_EXTENDED_CONFIGS) return null;
    configCount++;
    merged.inherit(parent);
  }
  return merged;
}

function resolverReadConfig(self: Pinned<Resolver>, path: Bytes): Pinned<ParsedConfig> | null {
  const text = self.host.read(path);
  if (text === null) return null;
  const json = resolverCodeHost(self).parseRuntimeTsconfig(cowDeref_U8s(text));
  if (json === null) return null;
  return ParsedConfig.parse(path, json);
}

function resolverCreateSettings(self: Pinned<Resolver>, config: Pinned<ParsedConfig>): Pinned<TranspileSettings> {
  const session = self.session;
  const base = config.jsx.applyTo(resolverCodeOptions(self).jsx);
  return pinned(
    new TranspileSettings(
      new JsxSettings(base.runtime, /* isDevelopment */ resolverIsJsxDevelopment(self), base.factory, base.fragment, base.importSource),
      config.experimentalDecorators,
      config.emitsDecoratorMetadata,
      config.useDefineForClassFields,
      resolverBunRunAssignsClassFields(self),
    ),
  );
}

function resolverLoadConfigThatBunRunTakes(self: Pinned<Resolver>): Pinned<ParsedConfig> | null {
  const workingDirectory = resolverCodeOptions(self).workingDirectory;
  const path = resolverOverridePath(self) ?? resolverFindConfigFile(self, workingDirectory.bytes());
  return path !== null ? resolverLoadMerged(self, path.bytes()) : null;
}

function resolverBunRunAssignsClassFields(self: Pinned<Resolver>): boolean {
  const caches = resolverConfigCaches(self);
  makeOnce(caches.bunRunAssignsClassFieldsAt, 0, () => {
    const taken = resolverLoadConfigThatBunRunTakes(self);
    return (taken !== null ? taken.useDefineForClassFields : null) === false;
  });
  catchUp();
  return caches.bunRunAssignsClassFieldsAt[0]!;
}

function resolverIsJsxDevelopment(self: Pinned<Resolver>): boolean {
  const configcaches = resolverConfigCaches(self);
  makeOnce(configcaches.isDevelopmentAt, 0, () => {
    const options = resolverCodeOptions(self);
    const forced = options.forcedJsxDevelopment;
    if (forced !== null) return forced;
    const taken = resolverLoadConfigThatBunRunTakes(self);
    const written = taken !== null ? taken.jsx.isDevelopment : null;
    return written ?? options.jsx.isDevelopment;
  });
  catchUp();
  return configcaches.isDevelopmentAt[0]!;
}

function stringEntry(json: Json, key: Bytes): Bytes | null {
  "use inline";
  const json2 = getFirst(json, key);
  if (json2 === null) return null;
  return jsonAsStr(json2);
}

function boolEntry(json: Json, key: Bytes): boolean | null {
  "use inline";
  const json2 = getFirst(json, key);
  if (json2 === null) return null;
  return jsonAsBool(json2);
}

function parseJsxEmit(name: Bytes): [JsxRuntime, boolean | null] | null {
  const buffer = pinned(mappedBytes(name, lower));
  if (isText(buffer.bytes(), "classic") || isText(buffer.bytes(), "react")) return [JsxRuntime.Classic, null];
  if (isText(buffer.bytes(), "automatic")) return [JsxRuntime.Automatic, null];
  if (isText(buffer.bytes(), "react-jsx")) return [JsxRuntime.Automatic, false];
  if (isText(buffer.bytes(), "react-jsxdev")) return [JsxRuntime.Automatic, true];
  return null;
}

function splitMembers(text: Bytes): Pinned<Vec<Pinned<Buf>>> | null {
  const iterator = split(text, letters("."));
  const members = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!isNonEmptyField(next)) continue;
    members.push(Buf.of(next));
  }
  return members.length !== 0 ? members : null;
}

function parsePaths(
  entries: Lasting<[Pinned<Buf>, Json][]>,
  configDir: Bytes,
  hasBaseUrl: boolean,
): Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]> {
  const paths = pinned(new Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>());
  for (const entry of entries) {
    if (!isValidPattern(entry[0].bytes())) continue;
    const key = entry[0];
    const items = jsonAsArray(entry[1]);
    if (items === null) continue;
    const substitutions = pinned(new Vec<Pinned<Buf>>());
    for (const item of items) {
      const text = jsonAsStr(item);
      if (text === null) continue;
      const text2 = pinned(replaceConfigDir(text, configDir));
      if (!(isValidPattern(text2.bytes()) && (hasBaseUrl || isRelativeOrRooted(text2.bytes())))) continue;
      substitutions.push(text2);
    }
    if (substitutions.length === 0) continue;
    const bufs = paths.all();
    let entry2: One<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]> | null = null;
    for (let i = 0; i < bufs.length; i++) {
      if (isSame(bufs[i][0].bytes(), key.bytes())) {
        entry2 = oneOf(bufs, i);
        break;
      }
    }
    if (entry2 !== null) entry2[0] = [entry2[0][0], substitutions];
    else paths.push([key.clone(), substitutions]);
  }
  return paths.moved();
}

function replaceConfigDir(text: Bytes, configDir: Bytes): Buf {
  const directory = pinned(inside(configDir, NOTHING));
  const text2 = pinned(replaceOwned(text, letters("${configDir}/"), directory.bytes()));
  return replaceOwned(text2.bytes(), letters("${configDir}"), directory.bytes());
}

function isValidPattern(text: Bytes): boolean {
  "use inline";
  return immutableCountChar(text, ch("*")) <= 1;
}

function isRelativeOrRooted(text: Bytes): boolean {
  const holds =
    pathIsRelative(text) ||
    (text.length >= 3 && (text[0] === ch("/") || text[0] === ch("\\"))) ||
    (text.length >= 3 && text[1] === ch(":") && (text[2] === ch("/") || text[2] === ch("\\")) && isAsciiLetter(text[0]));
  return holds;
}

export class OfTranspileSettings {
  static hashOne(self: Pinned<TranspileSettings>): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Pinned<TranspileSettings>, other: Pinned<TranspileSettings>): boolean {
    "use inline";
    return self.eq(other);
  }
}
