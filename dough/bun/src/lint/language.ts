"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../rust/buf.ts";
import { type Bytes, cut, isSame, isText, kept, lower } from "../../rust/bytes.ts";
import { u32OfFloat } from "../../rust/formatting.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { mappedBytes } from "../../rust/rare.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, pinned, reversePart, searchBy, vecOf } from "../../rust/vec.ts";
import { catchUp, ch, letters, rawEquals } from "dough";
import { immutableLastIndexOfChar } from "../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../bun-core/string/immutable/whitespace.ts";
import { mergeSortSliceBy, sortSliceUnstable_BoxU8s } from "../collections/index-sort.ts";
import { OfBytes4 } from "../common/manuals.ts";
import { ThrownVecU8 } from "../common/records.ts";
import type { Eslint8 } from "./linter/config/eslintrc.ts";
import { ConfigGlobals, Tables, environment, idOf, nameAt } from "./linter/globals/index.ts";
import type { Meta } from "./rule.ts";
import { HashMap } from "../model/std/collections/hash/map.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsBool, jsonAsObject, jsonAsStr, jsonClone, jsonGet } from "../sema/json.ts";
import { Dialect, ScriptKind, scriptKindFromFileName } from "../sema/resolve.ts";

const FROM_JSON_WITH_TABLE: Lasting<Bytes[]> = [letters("project"), letters("projectService"), letters("programs")];

/** ESLint's `languageOptions.sourceType`. */
export const enum SourceType {
  Module,
  Script,
  /**
   * A script whose top level is a function body: `return` is allowed there, and top-level declarations aren't
   * global.
   */
  CommonJs,
}

/** How a global variable may be used. */
export const enum Global {
  /** `"readonly"`, `"readable"`, `false` */
  Readonly,
  /** `"writable"`, `"writeable"`, `true` */
  Writable,
  /** `"off"`: the variable doesn't exist. */
  Off,
}

/** ESLint's `normalizeConfigGlobal` for a string. */
export function globalOf(value: Bytes): Global | null {
  if (isText(value, "off")) return Global.Off;
  if (isText(value, "true") || isText(value, "writeable") || isText(value, "writable")) return Global.Writable;
  if (isText(value, "false") || isText(value, "readable") || isText(value, "readonly")) return Global.Readonly;
  return null;
}

/** ESLint's `normalizeConfigGlobal`. */
export function globalFromConfigValue(value: Json): Global | null {
  switch (value.kind) {
    case JsonKind.Null:
      return Global.Readonly;
    case JsonKind.Bool:
      if (!value.value) return Global.Readonly;
      if (value.value as boolean) return Global.Writable;
      break;
    case JsonKind.String:
      return globalOf((value.value as Pinned<Buf>).bytes());
  }
  return null;
}

/**
 * `languageOptions.parser`. Bun parses all code with one parser. Which parser ESLint would use only matters where the
 * two give rules different information.
 */
export const enum Parser {
  /** ESLint's default. */
  Espree,
  /** `@typescript-eslint/parser` */
  TypeScript,
  Other,
}

/**
 * Controls whether a file's globals come from the declarations in its program's types. See
 * `File.inferredGlobals`.
 */
export const enum InferGlobals {
  No,
  /** The inferred globals are added to the config's. */
  Besides,
  /**
   * The inferred globals plus the config's own `globals` entries, without its `env`s. A file that isn't in any
   * program uses the config.
   */
  Instead,
  /**
   * JavaScript files only. The project's options pick which of the linter's tables replace the config's globals, so
   * none of the project's files are read. The types are only consulted when a name that's in no table is about to be
   * reported: `File.isDeclaredByTypes`. TypeScript files use the config.
   */
  ByOptions,
}

/** True if globals are inferred for a file, given whether it's JavaScript. */
export function inferGlobalsIsFor(self: InferGlobals, isJavascript: boolean): boolean {
  "use inline";
  switch (self) {
    case InferGlobals.No:
      return false;
    case InferGlobals.Besides:
    case InferGlobals.Instead:
      return true;
    default:
      return isJavascript;
  }
}

/**
 * The `LanguageOptions` fields computed from `$env` and `globals` in `languageOptions`. Most configs in a run share
 * the same values, and `all` is long.
 */
export class GlobalsFromOptions implements Value {
  constructor(
    readonly all: Pinned<Vec<[Bytes, Global]>>,
    readonly enabledOwn: Pinned<Vec<Bytes>>,
    readonly shadowedEnvGlobals: Pinned<Vec<[Bytes, Global]>>,
    readonly envs: Pinned<Vec<Bytes>>,
    readonly own: Pinned<Vec<[Bytes, Global]>>,
  ) {}

  clone(): GlobalsFromOptions {
    return new GlobalsFromOptions(
      this.all,
      vecOf(this.enabledOwn.all().map(x => kept(x))),
      vecOf(this.shadowedEnvGlobals.all().map(x => [kept(x[0]), x[1]])),
      vecOf(this.envs.all().map(x => kept(x))),
      vecOf(this.own.all().map(x => [kept(x[0]), x[1]])),
    );
  }

  /** `envTables` selects the tool whose environment tables `$env` refers to. */
  static new(languageOptions: Json, envTables: Tables): GlobalsFromOptions {
    const globals = pinned(new Vec<[Bytes, Global]>());
    const enabledOwnGlobals = pinned(new Vec<Bytes>());
    const envs = pinned(new Vec<Bytes>());
    const ownGlobals = pinned(new Vec<[Bytes, Global]>());
    // `env` from an `.eslintrc` or an `.oxlintrc.json`.
    const json = jsonGet(languageOptions, letters("$env"));
    const bufs = json !== null ? jsonAsObject(json) : null;
    const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    for (const [name, isEnabled] of all) {
      // oxlint has its own `es6` table.
      const name2 =
        (envTables === Tables.Today || envTables === Tables.Eslint8) && isText(name.bytes(), "es6") ? letters("es2015") : name.bytes();
      if (jsonAsBool(isEnabled) === true) {
        envs.push(kept(name2));
        const bytess = environment(name2, envTables);
        const bytess2: Lasting<Lasting<[Bytes, Global][]>[]> = bytess !== null ? [bytess] : [];
        for (const part of bytess2) {
          for (const item of part) globals.push([kept(item[0]), item[1]]);
        }
      }
    }
    const json2 = jsonGet(languageOptions, letters("globals"));
    const bufs2 = json2 !== null ? jsonAsObject(json2) : null;
    const bufs3: Lasting<[Pinned<Buf>, Json][]> = bufs2 !== null ? bufs2 : [];
    for (const item of bufs3) {
      const name = item[0];
      const value = globalFromConfigValue(item[1]);
      if (value !== null) {
        globals.push([kept(name.bytes()), value]);
        ownGlobals.push([kept(name.bytes()), value]);
        if (value !== Global.Off) enabledOwnGlobals.push(kept(name.bytes()));
      }
    }
    sortSliceUnstable_BoxU8s(enabledOwnGlobals.all());
    sortSliceUnstable_BoxU8s(envs.all());
    mergeSortSliceBy<[Bytes, Global]>(ownGlobals.all(), (a, b) => orderOfBytes(a[0], b[0]));
    // If two entries have the same name, the last one wins.
    reversePart(globals.room, 0, globals.length);
    mergeSortSliceBy<[Bytes, Global]>(globals.all(), (a, b) => orderOfBytes(a[0], b[0]));
    const shadowedEnvGlobals = pinned(new Vec<[Bytes, Global]>());
    globals.dedupAt((i, k) => {
      const same = isSame(globals.room[i][0], globals.room[k][0]);
      if (same && envTables === Tables.Oxlint && globals.room[k][1] === Global.Off) {
        const global = globals.room[i];
        shadowedEnvGlobals.push([kept(global[0]), global[1]]);
      }
      return same;
    });
    return new GlobalsFromOptions(/* all */ globals, enabledOwnGlobals, shadowedEnvGlobals, envs, ownGlobals);
  }
}

export class LanguageOptions implements Value {
  readonly configGlobalsAt: Inline<Lasting<(ConfigGlobals | null)[]>, 1>;

  get configGlobals(): ConfigGlobals | null {
    return this.configGlobalsAt[0];
  }

  set configGlobals(x: ConfigGlobals | null) {
    this.configGlobalsAt[0] = x;
  }

  constructor(
    /** The year: 2015, 2016, .. For ES3 and ES5, 3 and 5. */
    public ecmaVersion: u32,
    public sourceType: SourceType,
    /** `languageOptions.globals`, sorted by name. The globals that the ECMAScript version defines aren't listed. */
    public globals: Pinned<Vec<[Bytes, Global]>>,
    /** The names that `globals` itself enables, not those from an `env`. Sorted. */
    readonly enabledOwnGlobals: Inline<Pinned<Vec<Bytes>>>,
    /**
     * With an oxlint config: the `env` setting of each variable that `globals` turns off. See
     * `File.global`.
     */
    readonly shadowedEnvGlobals: Inline<Pinned<Vec<[Bytes, Global]>>>,
    /**
     * The enabled `env` names, sorted. oxlint exposes them to JavaScript plugins and defines their variables for those
     * plugins.
     */
    readonly envs: Inline<Pinned<Vec<Bytes>>>,
    /**
     * The entries of `globals` itself, including the ones it turns off and excluding what an `env` defines. Sorted by
     * name.
     */
    readonly ownGlobals: Inline<Pinned<Vec<[Bytes, Global]>>>,
    public parser: Parser,
    /**
     * The parser is `@babel/eslint-parser`, which does its own scope analysis. See
     * `LanguageOptions.hasFunctionScopeAtTopLevel`.
     */
    public isBabel: boolean,
    /** `parserOptions.ecmaFeatures.globalReturn` */
    public globalReturn: boolean,
    /** `parserOptions.ecmaFeatures.impliedStrict` */
    public impliedStrict: boolean,
    /** `parserOptions.ecmaFeatures.jsx` */
    public jsx: boolean,
    /** `parserOptions.sourceType`, which is what `@typescript-eslint/parser` reads. */
    public parserSourceType: SourceType | null,
    /**
     * `parserOptions.lib`, lowercased: the TypeScript libraries whose declarations are available. `null` if it isn't
     * configured.
     */
    public lib: Pinned<Vec<Bytes>> | null,
    /** `parserOptions.jsxPragma`: the name a JSX element refers to. Defaults to `React`. `null` if it's `null`. */
    public jsxPragma: Bytes | null,
    /** `parserOptions.jsxFragmentName`: the name a JSX fragment refers to. */
    public jsxFragmentName: Bytes | null,
    /** `parserOptions.emitDecoratorMetadata` */
    public emitDecoratorMetadata: boolean,
    /** `parserOptions.experimentalDecorators` */
    public experimentalDecorators: boolean,
    /** `parserOptions.project`, `projectService` or `programs` requests types. */
    public wantsTypes: boolean,
    /**
     * Reject a file that `parser` would throw on, with that parser's message:
     * `parseError`. `false` with an oxlint config, because oxlint has its own parser
     * and no `parser` option. Then only files that Bun can't parse are rejected.
     */
    public rejectsWhatParserRejects: boolean,
    /**
     * The config is an oxlint config. Where an oxlint rule behaves differently from the ESLint or plugin rule it's a
     * port of, follow oxlint.
     */
    public isOxlint: boolean,
    /** There's no ESLint or oxlint config, so no rule has to match an installed package's behavior. */
    public hasNoForeignConfig: boolean,
    /**
     * Set with `hasNoForeignConfig` when each file's syntax decides whether it's a module. `self` then applies to
     * files with module syntax, and this copy applies to files without it, which are CommonJS.
     * `File.new` picks one, so `File.language` is correct for
     * the file. See `LanguageOptions.resolveSourceType`.
     */
    public withoutModuleSyntax: Pinned<LanguageOptions> | null,
    /**
     * With an oxlint config. Scopes follow oxc where it differs from typescript-eslint: `namespace A.B { }` is a
     * namespace `B` declared in the scope of a namespace `A`; outside strict code, a function that JavaScript declares
     * in a block is a variable of the enclosing function; the name in a JSX closing tag is a reference; the type of a
     * `catch` parameter and the options of an import type are visited. This doesn't apply to JavaScript plugins, which
     * oxlint gives typescript-eslint's scopes, or to `rulesMissingInOxlint`. In those cases a file has [two
     * analyses](crate::semantic#two-analyses).
     */
    public hasOxcScopes: boolean,
    /** With an oxlint config: the enabled rules that oxlint could only run as JavaScript plugin rules. */
    readonly rulesMissingInOxlint: Inline<Pinned<Vec<Pinned<Meta>>>>,
    /** A rule is on that can't run without types. */
    public hasRuleThatRequiresTypes: boolean,
    /**
     * With an oxlint config where no rule forces every file's variables to be built: the parser itself watches for
     * names that may be declared twice, which is an error in oxlint. See `Dialect.oxcNames`.
     */
    public parserTracksNames: boolean,
    /**
     * Set for an ESLint 8 config: the settings that only ESLint 8 has. There, `/* eslint-env mocha * /` defines an
     * environment's variables, and espree only accepts syntax up to the configured `ecmaVersion`.
     */
    public eslint8: Pinned<Eslint8> | null,
    /**
     * The ESLint major version whose rule defaults, report positions and messages are used: 8 with ESLint 8 config
     * files, 9 with an `eslint.config.js` if the installed `eslint` is older than 10, and 10 otherwise. It's also 10
     * with an oxlint config, where `isOxlint` decides instead.
     */
    public eslintMajor: u8,
    /** Don't read any file other than the one being linted. oxlint only does that with its `import` plugin. */
    public withoutModules: boolean,
    public infersGlobals: InferGlobals,
    /** All of `languageOptions.parserOptions`. */
    public parserOptions: Json,
    /** ESLint's `settings`. */
    public settings: Json,
    /** Computed lazily from the fields above, which must not change afterwards. */
    configGlobals: ConfigGlobals | null,
  ) {
    this.configGlobalsAt = [configGlobals];
  }

  moved(): LanguageOptions {
    return new LanguageOptions(
      this.ecmaVersion,
      this.sourceType,
      this.globals,
      this.enabledOwnGlobals.moved(),
      this.shadowedEnvGlobals.moved(),
      this.envs.moved(),
      this.ownGlobals.moved(),
      this.parser,
      this.isBabel,
      this.globalReturn,
      this.impliedStrict,
      this.jsx,
      this.parserSourceType,
      this.lib,
      this.jsxPragma,
      this.jsxFragmentName,
      this.emitDecoratorMetadata,
      this.experimentalDecorators,
      this.wantsTypes,
      this.rejectsWhatParserRejects,
      this.isOxlint,
      this.hasNoForeignConfig,
      this.withoutModuleSyntax,
      this.hasOxcScopes,
      this.rulesMissingInOxlint.moved(),
      this.hasRuleThatRequiresTypes,
      this.parserTracksNames,
      this.eslint8,
      this.eslintMajor,
      this.withoutModules,
      this.infersGlobals,
      this.parserOptions,
      this.settings,
      this.configGlobals,
    );
  }

  become(this: Pinned<LanguageOptions>, other: LanguageOptions): void {
    this.ecmaVersion = other.ecmaVersion;
    this.sourceType = other.sourceType;
    this.globals = other.globals;
    this.enabledOwnGlobals.become(other.enabledOwnGlobals);
    this.shadowedEnvGlobals.become(other.shadowedEnvGlobals);
    this.envs.become(other.envs);
    this.ownGlobals.become(other.ownGlobals);
    this.parser = other.parser;
    this.isBabel = other.isBabel;
    this.globalReturn = other.globalReturn;
    this.impliedStrict = other.impliedStrict;
    this.jsx = other.jsx;
    this.parserSourceType = other.parserSourceType;
    this.lib = other.lib;
    this.jsxPragma = other.jsxPragma;
    this.jsxFragmentName = other.jsxFragmentName;
    this.emitDecoratorMetadata = other.emitDecoratorMetadata;
    this.experimentalDecorators = other.experimentalDecorators;
    this.wantsTypes = other.wantsTypes;
    this.rejectsWhatParserRejects = other.rejectsWhatParserRejects;
    this.isOxlint = other.isOxlint;
    this.hasNoForeignConfig = other.hasNoForeignConfig;
    this.withoutModuleSyntax = other.withoutModuleSyntax;
    this.hasOxcScopes = other.hasOxcScopes;
    this.rulesMissingInOxlint.become(other.rulesMissingInOxlint);
    this.hasRuleThatRequiresTypes = other.hasRuleThatRequiresTypes;
    this.parserTracksNames = other.parserTracksNames;
    this.eslint8 = other.eslint8;
    this.eslintMajor = other.eslintMajor;
    this.withoutModules = other.withoutModules;
    this.infersGlobals = other.infersGlobals;
    this.parserOptions = other.parserOptions;
    this.settings = other.settings;
    this.configGlobals = other.configGlobals;
  }

  clone(this: Pinned<LanguageOptions>): LanguageOptions {
    const lib = this.lib;
    const jsxPragma = this.jsxPragma;
    const jsxFragmentName = this.jsxFragmentName;
    const withoutModuleSyntax = this.withoutModuleSyntax;
    const configGlobals = this.configGlobals;
    return new LanguageOptions(
      this.ecmaVersion,
      this.sourceType,
      this.globals,
      vecOf(this.enabledOwnGlobals.all().map(x => kept(x))),
      vecOf(this.shadowedEnvGlobals.all().map(x => [kept(x[0]), x[1]])),
      vecOf(this.envs.all().map(x => kept(x))),
      vecOf(this.ownGlobals.all().map(x => [kept(x[0]), x[1]])),
      this.parser,
      this.isBabel,
      this.globalReturn,
      this.impliedStrict,
      this.jsx,
      this.parserSourceType,
      lib !== null ? vecOf(lib.all().map(x => kept(x))) : null,
      jsxPragma !== null ? kept(jsxPragma) : null,
      jsxFragmentName !== null ? kept(jsxFragmentName) : null,
      this.emitDecoratorMetadata,
      this.experimentalDecorators,
      this.wantsTypes,
      this.rejectsWhatParserRejects,
      this.isOxlint,
      this.hasNoForeignConfig,
      withoutModuleSyntax !== null ? withoutModuleSyntax.clone() : null,
      this.hasOxcScopes,
      this.rulesMissingInOxlint.clone(),
      this.hasRuleThatRequiresTypes,
      this.parserTracksNames,
      this.eslint8,
      this.eslintMajor,
      this.withoutModules,
      this.infersGlobals,
      jsonClone(this.parserOptions),
      this.settings,
      configGlobals !== null ? configGlobals.clone() : null,
    );
  }

  /**
   * The variables that oxlint's `addGlobals` defines for a plugin, in its order: for each enabled `env` the
   * read-only variables and then the writable ones, followed by the entries of `globals`. A name in `globals` only
   * appears in that last group, and not at all if it's `"off"`. Unlike oxlint's own rules, plugins only get `Array`
   * and the like if the `builtin` env is on. oxlint iterates the `env`s and `globals` in hash map order. Here
   * they're sorted by name.
   * A native rule that has to behave like a plugin rule uses this instead of `File.global`, which has the variables
   * of oxlint's own rules.
   */
  oxlintPluginGlobals(this: Pinned<LanguageOptions>): Vec<[Bytes, Global]> {
    const own = this.ownGlobals;
    const all = pinned(new Vec<[Bytes, Global]>());
    const indexOf2 = pinned(HashMap.default2<Bytes, usize, typeof OfBytes4>(OfBytes4));
    for (const env of this.envs.all()) {
      const bytess = environment(env, Tables.Oxlint);
      const bytess2: Lasting<Lasting<[Bytes, Global][]>[]> = bytess !== null ? [bytess] : [];
      const variables = pinned(new Vec<[Bytes, Global]>());
      for (const part of bytess2) {
        for (const item of part) {
          const name = item[0];
          if (!(searchBy(own.all(), it => orderOfBytes(it[0], name)) instanceof ThrownUsize)) continue;
          variables.push(item);
        }
      }
      const globals: Lasting<Global[]> = [Global.Readonly, Global.Writable];
      for (const wanted of globals) {
        for (const variable of variables.all()) {
          if (variable[1] !== wanted) continue;
          const [name, setting] = variable;
          // An existing entry keeps its position.
          const at = indexOf2.getOrInsertWith(name, () => {
            all.push([kept(name), setting]);

            return all.length - 1;
          });
          all.room[at] = [all.room[at][0], setting];
        }
      }
    }
    for (const item of own.all()) {
      if (item[1] === Global.Off) continue;
      all.push([kept(item[0]), item[1]]);
    }
    return all.moved();
  }

  /** ESLint's `normalizeEcmaVersionForLanguageOptions`. */
  static normalizeEcmaVersion(version: Json | null): u32 {
    if (version === null) return 5;
    if (version !== null && version.kind === JsonKind.Number) {
      const n = version.value;
      if (n === 3 || n === 5 || n >= 2015) return u32OfFloat(n);
    }
    if (version !== null && version.kind === JsonKind.Number) {
      const n = version.value;
      if (n >= 0) return (u32OfFloat(n) + 2009) >>> 0;
    }
    return LANGUAGE_OPTIONS_LATEST_ECMA_VERSION;
  }

  /** The name with the number `id`. Empty if there is none. */
  static libName(id: usize): Bytes {
    return nameAt(id);
  }

  /**
   * ESLint's `validateLanguageOptions`. `Err` holds the message, which ESLint prefixes with
   * `Key "languageOptions": `.
   */
  static validateJson(languageOptions: Json): void {
    const json = jsonGet(languageOptions, letters("ecmaVersion"));
    if (!(json === null || (json !== null && json.kind === JsonKind.Number))) {
      if (json === null || json.kind !== JsonKind.String || !isText(json.value.bytes(), "latest")) {
        throw new ThrownVecU8(Buf.ofText('Key "ecmaVersion": Expected a number or "latest".'));
      }
    }
    if (jsonGet(languageOptions, letters("sourceType")) !== null && sourceTypeOf(jsonGet(languageOptions, letters("sourceType"))) === null)
      throw new ThrownVecU8(Buf.ofText('Key "sourceType": Expected "script", "module", or "commonjs".'));
    const globals = jsonGet(languageOptions, letters("globals"));
    if (globals !== null) {
      const globals2 = jsonAsObject(globals);
      if (globals2 === null) throw new ThrownVecU8(Buf.ofText('Key "globals": Expected an object.'));
      for (const item of globals2) {
        if (!!isText(item[0].bytes(), "__proto__")) continue;
        const [name, value] = item;
        if (!isSame(trimJsWhitespace(name.bytes()), name.bytes()))
          throw new ThrownVecU8(concat(letters('Key "globals": Global "'), name.bytes(), letters('" has leading or trailing whitespace.')));
        if (globalFromConfigValue(value) === null)
          throw new ThrownVecU8(
            concat(letters('Key "globals": Key "'), name.bytes(), letters('": Expected "readonly", "writable", or "off".')),
          );
      }
    }
    const json2 = jsonGet(languageOptions, letters("parserOptions"));
    if (json2 !== null && jsonAsObject(json2) === null) throw new ThrownVecU8(Buf.ofText('Key "parserOptions": Expected an object.'));
    const known: Lasting<Bytes[]> = [
      letters("ecmaVersion"),
      letters("sourceType"),
      letters("globals"),
      letters("parser"),
      letters("parserOptions"),
      letters("$env"),
      letters("$sourceTypeBySyntax"),
      letters("$packageIsModule"),
    ];
    const bufs = jsonAsObject(languageOptions);
    const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    const found: [Pinned<Buf>, Json] | null =
      all.find(item => {
        const wanted = item[0].bytes();
        return !(
          isSame(wanted, known[0]) ||
          isSame(wanted, known[1]) ||
          isSame(wanted, known[2]) ||
          isSame(wanted, known[3]) ||
          isSame(wanted, known[4]) ||
          isSame(wanted, known[5]) ||
          isSame(wanted, known[6]) ||
          isSame(wanted, known[7])
        );
      }) ?? null;
    if (found !== null) {
      const key = found[0];
      throw new ThrownVecU8(concat(letters('Unexpected key "'), key.bytes(), letters('" found.')));
    }
  }

  /** The `lib_variable_entries` entry for `name`. */
  libVariableEntry(this: Pinned<LanguageOptions>, name: Bytes): u32 | null {
    const id = idOf(name);
    if (id === null) return null;
    const flags = (this.getConfigGlobals().libs[Math.trunc(id / 4)] >> ((id % 4) * 2)) & 3;
    return flags !== 0 ? ((id << 2) | flags) >>> 0 : null;
  }

  /**
   * Built from ESLint's `languageOptions` and `settings` after all config objects are merged. Missing options get
   * ESLint's defaults, and invalid ones are ignored.
   *
   * `$env` is the `env` of an `.eslintrc`. The variables of each environment that's `true` become globals, which
   * `globals` can override.
   *
   * `parser` is a string: `"espree"`, `"@typescript-eslint/parser"`, `"typescript-eslint/parser"` or `"typescript"`,
   * each with or without `@version`. Anything else is `Parser.Other`.
   */
  static fromJson(languageOptions: Json, settings: Json): LanguageOptions {
    return LanguageOptions.fromJsonFor(languageOptions, jsonClone(settings), Tables.Today);
  }

  /** Like `LanguageOptions.fromJson`. `envTables` selects the tool whose environment tables `$env` refers to. */
  static fromJsonFor(languageOptions: Json, settings: Json, envTables: Tables): LanguageOptions {
    "use inline";
    const globals = GlobalsFromOptions.new(languageOptions, envTables);
    return LanguageOptions.fromJsonWith(languageOptions, settings, globals);
  }

  /**
   * Like `LanguageOptions.fromJson`, for a caller that already has `GlobalsFromOptions.new` of
   * `languageOptions`.
   */
  static fromJsonWith(languageOptions: Json, settings: Json, globals: GlobalsFromOptions): LanguageOptions {
    const json = jsonGet(languageOptions, letters("parserOptions"));
    const json2 = json !== null ? jsonClone(json) : null;
    const parserOptions = json2 ?? { kind: JsonKind.Null };
    const features = jsonGet(parserOptions, letters("ecmaFeatures"));
    const json3 = jsonGet(languageOptions, letters("parser"));
    const parserName = json3 !== null ? jsonAsStr(json3) : null;
    let parserName2: Bytes | null;
    if (parserName !== null) {
      const lastIndex = immutableLastIndexOfChar(parserName, ch("@"));
      const version = lastIndex !== null && lastIndex > 0 ? lastIndex : null;
      parserName2 = cut(parserName, 0, version ?? parserName.length);
    } else {
      parserName2 = null;
    }
    const parser =
      parserName2 === null || (parserName2 !== null && isText(parserName2, "espree"))
        ? Parser.Espree
        : parserName2 !== null &&
            (isText(parserName2, "typescript") ||
              isText(parserName2, "@typescript-eslint/parser") ||
              isText(parserName2, "typescript-eslint/parser"))
          ? Parser.TypeScript
          : Parser.Other;
    const isBabel = parserName2 !== null && isText(parserName2, "@babel/eslint-parser");
    const sourceType = sourceTypeOf(jsonGet(languageOptions, letters("sourceType"))) ?? SourceType.Module;
    const version = jsonGet(languageOptions, letters("ecmaVersion"));
    const ecmaVersion = version === null ? LANGUAGE_OPTIONS_LATEST_ECMA_VERSION : LanguageOptions.normalizeEcmaVersion(version);
    const { all: x, enabledOwn: x2, shadowedEnvGlobals: x3, envs: x4, own: x5 } = globals;
    const json4 = features !== null ? jsonGet(features, letters("impliedStrict")) : null;
    const impliedStrict = (json4 !== null ? jsonAsBool(json4) : null) === true;
    const json5 = features !== null ? jsonGet(features, letters("jsx")) : null;
    const jsx = (json5 !== null ? jsonAsBool(json5) : null) === true;
    const parserSourceType = sourceTypeOf(jsonGet(parserOptions, letters("sourceType")));
    const json6 = jsonGet(parserOptions, letters("lib"));
    const libs = json6 !== null ? jsonAsArray(json6) : null;
    let lib: Pinned<Vec<Bytes>> | null;
    if (libs !== null) {
      const all = pinned(new Vec<Bytes>());
      for (const lib of libs) {
        const str = jsonAsStr(lib);
        if (str === null) continue;
        const buffer = pinned(mappedBytes(str, lower));
        all.push(buffer.bytes());
      }
      lib = all;
    } else {
      lib = null;
    }
    const pragma = jsonGet(parserOptions, letters("jsxPragma"));
    let jsxPragma: Bytes | null;
    if (pragma === null) {
      jsxPragma = letters("React");
    } else {
      const bytes = pragma !== null ? jsonAsStr(pragma) : null;
      jsxPragma = bytes !== null ? kept(bytes) : null;
    }
    const value = jsonGet(parserOptions, letters("jsxFragmentName"));
    const bytes = value !== null ? jsonAsStr(value) : null;
    const jsxFragmentName = bytes !== null ? kept(bytes) : null;
    const json7 = jsonGet(parserOptions, letters("emitDecoratorMetadata"));
    const emitDecoratorMetadata = (json7 !== null ? jsonAsBool(json7) : null) === true;
    const json8 = jsonGet(parserOptions, letters("experimentalDecorators"));
    const experimentalDecorators = (json8 !== null ? jsonAsBool(json8) : null) === true;
    jsonGet(parserOptions, letters("isolatedDeclarations"));
    const options = pinned(
      new LanguageOptions(
        ecmaVersion,
        sourceType,
        /* globals */ x,
        /* enabledOwnGlobals */ x2.moved(),
        /* shadowedEnvGlobals */ x3.moved(),
        /* envs */ x4.moved(),
        /* ownGlobals */ x5.moved(),
        parser,
        isBabel,
        /* globalReturn */ false,
        impliedStrict,
        jsx,
        parserSourceType,
        lib,
        jsxPragma,
        jsxFragmentName,
        emitDecoratorMetadata,
        experimentalDecorators,
        /* wantsTypes */ FROM_JSON_WITH_TABLE.some(x => languageIsTruthy(jsonGet(parserOptions, x))),
        /* rejectsWhatParserRejects */ true,
        /* isOxlint */ false,
        /* hasNoForeignConfig */ false,
        /* withoutModuleSyntax */ null,
        /* hasOxcScopes */ false,
        /* rulesMissingInOxlint */ new Vec<Pinned<Meta>>(),
        /* hasRuleThatRequiresTypes */ false,
        /* parserTracksNames */ false,
        /* eslint8 */ null,
        /* eslintMajor */ 10,
        /* withoutModules */ false,
        /* infersGlobals */ InferGlobals.No,
        parserOptions,
        settings,
        /* configGlobals */ null,
      ),
    );
    options.setSourceType(sourceType);
    return options.moved();
  }

  setSourceType(this: Pinned<LanguageOptions>, sourceType: SourceType): void {
    "use inline";
    this.sourceType = sourceType;
    // ESLint turns `globalReturn` off for espree in a module. Babel's parser ignores it there.
    this.globalReturn =
      wantsGlobalReturn(this.parserOptions) && !((this.parser === Parser.Espree || this.isBabel) && sourceType === SourceType.Module);
    this.configGlobalsAt[0] = null;
  }

  /**
   * With `hasNoForeignConfig`, picks `sourceType` the way Node does when it runs the file. `languageOptions` is
   * the JSON that these options were built from. In order of precedence:
   *
   * 1. `parserOptions.sourceType`, from `--parser-options` or `[lint.parserOptions]`. It applies to every file, like
   *    `languageOptions.sourceType` in an ESLint config object without `files`.
   * 2. The extension. The built-in config sets `sourceType` for `.mjs`, `.mts`, `.cjs` and `.cts`, and
   *    `$sourceTypeBySyntax` for the others.
   * 3. `"type": "module"` in the nearest package.json, which the built-in config passes on as `$packageIsModule`.
   *    It's ignored with `ecmaFeatures.globalReturn`, because ESLint turns that option off in a module.
   * 4. The syntax. `"type": "commonjs"` ends up here too. Bun runs a file with an `import` in a CommonJS package as
   *    a module, and that's how TypeScript and bundled projects are written.
   *
   * Returns `true` in case 4. The caller must then call `LanguageOptions.decideBySyntax`, which clones these
   * options, after its last change to them. `Err` describes an invalid `parserOptions.sourceType`.
   */
  resolveSourceType(this: Pinned<LanguageOptions>, languageOptions: Json): boolean {
    const explicitSourceType = this.parserSourceType;
    if (explicitSourceType !== null) {
      this.setSourceType(explicitSourceType);
      return false;
    }
    if (jsonGet(this.parserOptions, letters("sourceType")) !== null)
      throw new ThrownVecU8(
        Buf.ofText('Key "languageOptions": Key "parserOptions": Key "sourceType": Expected "script", "module", or "commonjs".'),
      );
    const json = jsonGet(languageOptions, letters("$sourceTypeBySyntax"));
    if ((json !== null ? jsonAsBool(json) : null) !== true) return false;
    const json2 = jsonGet(languageOptions, letters("$packageIsModule"));
    return (json2 !== null ? jsonAsBool(json2) : null) !== true || wantsGlobalReturn(this.parserOptions);
  }

  /** Sets `LanguageOptions.withoutModuleSyntax`. */
  decideBySyntax(this: Pinned<LanguageOptions>): void {
    this.setSourceType(SourceType.Module);
    const commonjs = pinned(this.clone());
    commonjs.setSourceType(SourceType.CommonJs);
    this.withoutModuleSyntax = commonjs;
  }

  /** Returns a copy of these options with a different parser. */
  withParser(this: Pinned<LanguageOptions>, parser: Parser): LanguageOptions {
    "use inline";
    const other = pinned(this.clone());
    other.parser = parser;
    const commonjs = other.withoutModuleSyntax;
    if (commonjs !== null) commonjs.parser = parser;
    return other.moved();
  }

  /** oxlint's `ctx.globals().isEnabled(name)`: `globals` itself lists `name`, and not as `"off"`. */
  isEnabledOwnGlobal(this: Pinned<LanguageOptions>, name: Bytes): boolean {
    "use inline";
    return !(searchBy(this.enabledOwnGlobals.all(), it => orderOfBytes(it, name)) instanceof ThrownUsize);
  }

  getConfigGlobals(this: Pinned<LanguageOptions>): ConfigGlobals {
    makeOnce(this.configGlobalsAt, 0, () => ConfigGlobals.new(this));
    catchUp();
    return this.configGlobalsAt[0]!;
  }

  /**
   * Returns the `sourceType` used for scope analysis. `@typescript-eslint/parser` prefers
   * `parserOptions.sourceType`, and treats `"commonjs"` as `"script"`. With `hasNoForeignConfig`, a CommonJS file
   * written in TypeScript gets a function scope around it like any other CommonJS file.
   */
  scopeSourceType(this: Pinned<LanguageOptions>): SourceType {
    const parser = this.parser;
    if (parser === Parser.TypeScript && this.hasNoForeignConfig) return this.sourceType;
    if (parser === Parser.TypeScript) {
      if ((this.parserSourceType ?? this.sourceType) === SourceType.Module) return SourceType.Module;
      return SourceType.Script;
    }
    return this.sourceType;
  }

  /**
   * ESLint's `scopeManager.isGlobalReturn()`: there's a function scope between the global scope and the file's code.
   * With Babel's parser, `"commonjs"` by itself doesn't create one, so `const { Symbol } = a;` at the top level
   * defines the global variable.
   */
  hasFunctionScopeAtTopLevel(this: Pinned<LanguageOptions>): boolean {
    "use inline";
    return this.globalReturn || (this.scopeSourceType() === SourceType.CommonJs && !this.isBabel);
  }

  /** The parser settings for the file at `path`. */
  parseOptions(this: Pinned<LanguageOptions>, path: Bytes): ParseOptions {
    const byName = scriptKindFromFileName(path);
    // typescript-estree's `getScriptKind`
    // ESLint 8's espree ignores the file name.
    const parser = this.parser;
    const scriptKind =
      parser === Parser.TypeScript || parser === Parser.Other
        ? byName !== null
          ? null
          : this.jsx
            ? ScriptKind.Tsx
            : ScriptKind.Ts
        : byName !== null && this.eslint8 === null
          ? null
          : this.jsx
            ? ScriptKind.Jsx
            : ScriptKind.Js;
    const isScript = this.scopeSourceType() !== SourceType.Module;
    const base = this.parser === Parser.Espree ? Dialect.espree(isScript) : Dialect.typescriptEstree(isScript);
    return new ParseOptions(
      new Dialect(
        base.typescript5,
        base.ecmascript,
        base.babel,
        base.script,
        base.flow,
        /* oxc */ !this.rejectsWhatParserRejects,
        /* oxcNames */ !this.rejectsWhatParserRejects && this.parserTracksNames,
        /* moduleOrScript */ this.withoutModuleSyntax !== null,
      ),
      scriptKind,
      this.experimentalDecorators,
      this.scopeSourceType() === SourceType.Module,
    );
  }

  static default(): LanguageOptions {
    "use inline";
    return new LanguageOptions(
      LANGUAGE_OPTIONS_LATEST_ECMA_VERSION,
      SourceType.Module,
      new Vec<[Bytes, Global]>(),
      /* enabledOwnGlobals */ new Vec<Bytes>(),
      new Vec<[Bytes, Global]>(),
      /* envs */ new Vec<Bytes>(),
      new Vec<[Bytes, Global]>(),
      Parser.Espree,
      /* isBabel */ false,
      /* globalReturn */ false,
      /* impliedStrict */ false,
      /* jsx */ false,
      /* parserSourceType */ null,
      /* lib */ null,
      /* jsxPragma */ letters("React"),
      /* jsxFragmentName */ null,
      /* emitDecoratorMetadata */ false,
      /* experimentalDecorators */ false,
      /* wantsTypes */ false,
      /* rejectsWhatParserRejects */ true,
      /* isOxlint */ false,
      /* hasNoForeignConfig */ false,
      /* withoutModuleSyntax */ null,
      /* hasOxcScopes */ false,
      /* rulesMissingInOxlint */ new Vec<Pinned<Meta>>(),
      /* hasRuleThatRequiresTypes */ false,
      /* parserTracksNames */ false,
      /* eslint8 */ null,
      /* eslintMajor */ 10,
      /* withoutModules */ false,
      /* infersGlobals */ InferGlobals.No,
      /* parserOptions */ { kind: JsonKind.Null },
      /* settings */ { kind: JsonKind.Null },
      /* configGlobals */ null,
    );
  }
}

/** The per-file parser settings, passed to `summarizeAs`. */
export class ParseOptions implements Value {
  constructor(
    /** The parser whose behavior to follow where parsers disagree about syntax. For espree that's acorn. */
    readonly dialect: Dialect,
    /** The language, if it differs from what the file name implies. */
    readonly scriptKind: ScriptKind | null,
    readonly experimentalDecorators: boolean,
    readonly everyFileIsAModule: boolean,
  ) {}
}

function languageIsTruthy(value: Json | null): boolean {
  if (value === null || (value !== null && (value.kind === JsonKind.Null || (value.kind === JsonKind.Bool && !value.value)))) return false;
  if (value !== null && value.kind === JsonKind.Number) {
    const n = value.value;
    return n !== 0 && rawEquals(n, n);
  }
  if (value !== null && value.kind === JsonKind.String) {
    const s = value.value;
    return s.length !== 0;
  }
  return true;
}

/** `parserOptions.ecmaFeatures.globalReturn` */
function wantsGlobalReturn(parserOptions: Json): boolean {
  const features = jsonGet(parserOptions, letters("ecmaFeatures"));
  let x: boolean | null;
  if (features !== null) {
    const f = (it: Json): boolean | null => {
      const json = jsonGet(it, letters("globalReturn"));
      if (json === null) return null;
      return jsonAsBool(json);
    };
    x = f(features);
  } else {
    x = null;
  }
  return x === true;
}

function sourceTypeOf(value: Json | null): SourceType | null {
  if (value === null) return null;
  const str = jsonAsStr(value);
  if (str === null) return null;
  if (isText(str, "module")) return SourceType.Module;
  if (isText(str, "script")) return SourceType.Script;
  if (isText(str, "commonjs")) return SourceType.CommonJs;
  return null;
}

export const LANGUAGE_OPTIONS_LATEST_ECMA_VERSION: u32 = 2026;
