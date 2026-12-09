"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isSame, isText, kept, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, orNull, orderOf } from "../../../rust/core.ts";
import { u32OfFloat } from "../../../rust/formatting.ts";
import { i64OfFloat, parseUsize, u64OfFloat } from "../../../rust/integers.ts";
import { ToRef, boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, pinned, roomy, sortPart, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { Relaxed, bitOf, ch, int, latin1, letters, load32, subarray, u64, wrapU64 } from "dough";
import { Utf16OffsetTable } from "../../bun-core/string/immutable/utf16-offsets.ts";
import { jsonStringify } from "../../bun-core/string/index.ts";
import { mergeSortSliceBy } from "../../collections/index-sort.ts";
import { OfBytes2, OfBytes4 } from "../../common/manuals.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import { analyze } from "../code-path/estree.ts";
import { Dialect, dialectOf, hasStartEnd } from "../estree/index.ts";
import type { Fix } from "../fix.ts";
import { type Numbered, shortensNodes } from "./ast.ts";
import { Known, listen } from "./calls.ts";
import { write as jsPluginDirectivesWrite } from "./directives.ts";
import { DynWork, type Engine, type Vm, finishHere } from "./engine.ts";
import {
  CONFIGURE,
  type Configuration,
  EslintFailureKind,
  LINT as ESLINT_LINT,
  Linted,
  NEEDS_CONFIGURATION,
  NOT_INSTALLED,
  PLUGIN_PROTOCOL_ERROR as JS_PLUGIN_ESLINT_PLUGIN_PROTOCOL_ERROR,
  type Text,
  ThrownEslintFailure,
  eslintFailureFrom,
  viaVecU8,
} from "./eslint.ts";
import { write as jsPluginLayoutsWrite } from "./layouts.ts";
import { FORMAT, MESSAGE, ThrownUnformatted, UnformattedKind, unformattedFrom } from "./prettier.ts";
import {
  type Block,
  BlockKind,
  LOAD_PROCESSOR,
  NEEDS_PROCESSOR,
  PLUGIN_PROTOCOL_ERROR as JS_PLUGIN_PROCESSOR_PLUGIN_PROTOCOL_ERROR,
  POSTPROCESS,
  PREPROCESS,
  type Processor,
  readMessages,
} from "./processor.ts";
import { read } from "./reports.ts";
import { About, type Configured, type FileSettings, Plugin, RulesRule, type Schema, SchemaKind } from "./rules.ts";
import { writeStart } from "./schema.ts";
import { markUsed, write as jsPluginScopesWrite } from "./scopes.ts";
import { write as tokensWrite, writeComments } from "./tokens.ts";
import {
  CODE_PATHS,
  COMMENTS,
  CONFIGURED,
  CONFIG_COMMENTS,
  DONE,
  FAILED,
  LAYOUTS,
  LIB_NAME,
  LIB_VARIABLE,
  LIB_VARIABLES,
  LINT as WIRE_LINT,
  LISTEN,
  LOAD,
  LOADED,
  LOAD_SETTINGS,
  NEEDS_PLUGINS,
  NEEDS_SETTINGS,
  PRINTED,
  REPORTS,
  SCOPES,
  SELECTORS,
  SETTINGS,
  START,
  TOKENS,
  wireWords,
} from "./wire.ts";
import { parse } from "../json.ts";
import { LanguageOptions, SourceType } from "../language.ts";
import { type RuleId, writeJson } from "../linter/message.ts";
import { normalizePluginName } from "../linter/registry.ts";
import { ThrownU8s } from "../records.ts";
import { Kind } from "../rule.ts";
import type { File } from "../runner.ts";
import { Selector, ThrownLintSelectorError } from "../selector/index.ts";
import { sourceType as utilsOxlintSourceType } from "../utils/oxlint.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { packageOf } from "../../paths/index.ts";
import {
  type Json,
  JsonKind,
  jsonAsArray,
  jsonAsBool,
  jsonAsObject,
  jsonAsStr,
  jsonClone,
  jsonGet,
  jsonIntoArray,
} from "../../sema/json.ts";
import { GuardedBy } from "../../threading/guarded.ts";

class IndexedWorkAsWork extends DynWork {
  constructor(readonly it: Pinned<IndexedWork>) {
    super();
  }

  hasHeavy(): boolean {
    return this.it.hasHeavy();
  }

  heavy(): boolean {
    return this.it.heavy();
  }

  light(a: usize): boolean {
    return this.it.light(a);
  }

  needsRealms(): boolean {
    return this.it.needsRealms();
  }

  finishHere(): void {
    finishHere(this.it);
  }
}

/** ESLint's `context.report()`. */
export class Report implements Value {
  constructor(
    /** The rule's index among the rules that were run. */
    public rule: u32,
    readonly message: Inline<Pinned<Buf>>,
    public messageId: string | null,
    /** 1-based. `null` if the rule passed something that isn't a number. */
    public line: u32 | null,
    /** 1-based, in UTF-16 code units. `null` in the same case as `line`. */
    public column: u32 | null,
    /** `endLine` and `endColumn`. */
    public end: [u32, u32] | null,
    public fix: Pinned<Fix> | null,
    readonly suggestions: Inline<Pinned<Records<Suggested>>>,
  ) {}

  moved(): Report {
    return new Report(
      this.rule,
      this.message.moved(),
      this.messageId,
      this.line,
      this.column,
      this.end,
      this.fix,
      this.suggestions.moved(),
    );
  }

  become(this: Pinned<Report>, other: Report): void {
    this.rule = other.rule;
    this.message.become(other.message);
    this.messageId = other.messageId;
    this.line = other.line;
    this.column = other.column;
    this.end = other.end;
    this.fix = other.fix;
    this.suggestions.become(other.suggestions);
  }
}

/** An element of ESLint's `suggestions`. */
export class Suggested implements Value {
  constructor(
    public messageId: string | null,
    /** `desc` */
    readonly message: Inline<Pinned<Buf>>,
    /** `data` as JSON, if the rule passed any. */
    public data: Pinned<Buf> | null,
    readonly fix: Inline<Pinned<Fix>>,
  ) {}

  moved(): Suggested {
    return new Suggested(this.messageId, this.message.moved(), this.data, this.fix.moved());
  }

  become(this: Pinned<Suggested>, other: Suggested): void {
    this.messageId = other.messageId;
    this.message.become(other.message);
    this.data = other.data;
    this.fix.become(other.fix);
  }
}

/** Why a file has no reports. */
export class Failure implements Value {
  constructor(
    /** The index of the rule that threw, among the rules that were run. */
    readonly rule: u32 | null,
    readonly at: ThrownAt,
    readonly message: Pinned<Buf>,
  ) {}

  static from(message: Pinned<Buf>): Failure {
    return new Failure(null, { kind: ThrownAtKind.Unknown }, message);
  }
}

/** Where a rule was when it threw. */
export const enum ThrownAtKind {
  /** In its `create`. */
  Create,
  /** In a listener, at a node on this line. */
  Line,
  /** At a node whose line can't be read, in a listener for code paths, or not in a rule at all. */
  Unknown,
}
export type ThrownAt =
  | { readonly kind: ThrownAtKind.Create }
  | { readonly kind: ThrownAtKind.Line; readonly value: u32 }
  | { readonly kind: ThrownAtKind.Unknown };

/** The JavaScript that a run has loaded, summed over all realms. */
export class Loading implements Value {
  constructor(
    public realms: u32,
    /** Files. A file that two realms load counts twice. */
    public modules: u64,
    /** Their total size. */
    public bytes: u64,
    /** The time it took to load plugins and processors. */
    public milliseconds: number,
    /** The things that only the config file has, so a realm has to run the whole file to get them. */
    readonly needConfigFile: Inline<Pinned<Vec<Bytes>>>,
    /** How many texts were passed to ESLint's own `Linter`. */
    public lintedByEslint: u64,
    /** `Engine.sizes` */
    readonly sizes: [usize, usize],
  ) {}

  moved(): Loading {
    return new Loading(
      this.realms,
      this.modules,
      this.bytes,
      this.milliseconds,
      this.needConfigFile.moved(),
      this.lintedByEslint,
      this.sizes,
    );
  }

  clone(this: Pinned<Loading>): Loading {
    return new Loading(
      this.realms,
      this.modules,
      this.bytes,
      this.milliseconds,
      vecOf(this.needConfigFile.all().map(x => kept(x))),
      this.lintedByEslint,
      this.sizes,
    );
  }

  static default(): Loading {
    "use inline";
    return new Loading(
      /* realms */ 0,
      /* modules */ 0n,
      /* bytes */ 0n,
      /* milliseconds */ 0,
      /* needConfigFile */ new Vec<Bytes>(),
      /* lintedByEslint */ 0n,
      /* sizes */ [0, 0],
    );
  }

  needsConfigFileFor(this: Pinned<Loading>, what: Bytes): void {
    "use inline";
    if (!this.needConfigFile.all().some(x => isSame(x, what))) this.needConfigFile.push(kept(what));
  }
}

class Loaded implements Value {
  constructor(
    /** JSON: its location. */
    readonly location: Pinned<Buf>,
    /** Only the config file has it. */
    readonly needsConfigFile: boolean,
    readonly firstRule: u32,
    readonly plugin: Pinned<Plugin>,
  ) {}
}

class State implements Value {
  constructor(
    readonly plugins: Inline<Pinned<Vec<Loaded>>>,
    public rules: u32,
    /** See `ask::PRINTED` */
    readonly printed: Inline<Pinned<HashSet<Bytes, typeof OfBytes2>>>,
    /** See `Engine.allowExtraRealm` */
    public hasExtraRealm: boolean,
    /** The selectors that rules have listened for, indexed by number. `null` if it can't be parsed. */
    readonly selectors: Inline<Pinned<Vec<Pinned<Selector> | null>>>,
    /** Keyed by selector text. */
    readonly selectorNumbers: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes2>>>,
    readonly loading: Inline<Pinned<Loading>>,
    /** `Host.rulesThatAskedForTypes` */
    readonly askedForTypes: Inline<Pinned<Vec<Pinned<RulesRule>>>>,
  ) {}

  moved(): State {
    return new State(
      this.plugins.moved(),
      this.rules,
      this.printed.moved(),
      this.hasExtraRealm,
      this.selectors.moved(),
      this.selectorNumbers.moved(),
      this.loading.moved(),
      this.askedForTypes.moved(),
    );
  }

  static default(): State {
    "use inline";
    return new State(
      /* plugins */ new Vec<Loaded>(),
      /* rules */ 0,
      /* printed */ HashSet.default2(OfBytes2),
      /* hasExtraRealm */ false,
      new Vec<Pinned<Selector> | null>(),
      /* selectorNumbers */ HashMap.default2(OfBytes2),
      Loading.default(),
      /* askedForTypes */ new Vec<Pinned<RulesRule>>(),
    );
  }
}

/** The start of the error that `getParserServices` in `@typescript-eslint/utils` throws, in every version. */
const NEEDS_TYPES_ERROR_PREFIX: Bytes = bytesOf("You have used a rule which requires ");

/** A run's plugins, shared by all threads. */
export class Host implements Value {
  readonly hasBeenAskedForTypesAt: Inline<Lasting<boolean[]>, 1>;

  get hasBeenAskedForTypes(): boolean {
    return this.hasBeenAskedForTypesAt[0];
  }

  set hasBeenAskedForTypes(x: boolean) {
    this.hasBeenAskedForTypesAt[0] = x;
  }

  constructor(
    readonly engine: Engine,
    readonly cwd: Inline<Pinned<Buf>>,
    /** True if `Host.loading` will be read. */
    readonly measures: boolean,
    /** True if any rule [has asked for types](Host::has_asked_for_types). */
    hasBeenAskedForTypes: boolean,
    readonly state: Inline<Pinned<GuardedBy<Pinned<State>, State>>>,
  ) {
    this.hasBeenAskedForTypesAt = [hasBeenAskedForTypes];
  }

  /** Calls `prettier.format(text, ..)`. `how` is the JSON that `formatWithPrettier` in `worker/prettier.js` reads. */
  formatWithPrettier(this: Pinned<Host>, how: Bytes, text: Bytes): Buf {
    const message = pinned(new Buf(4 + how.length + text.length));
    wireWords(message, [how.length >>> 0]);
    message.add(how);
    message.add(text);
    let returned: Pinned<Buf> | ThrownVecU8 = new ThrownVecU8(Buf.of(JS_PLUGIN_ESLINT_PLUGIN_PROTOCOL_ERROR)) as Pinned<Buf> | ThrownVecU8;
    try {
      this.engine.withVm(text.length, vm => {
        const serve = (request: u32, details: Bytes, out: Pinned<Buf>): void => {
          this.serveCommon(request, details, out);
        };
        returned = caught((): Pinned<Buf> => vm.call(FORMAT, message.bytes(), serve), ThrownVecU8);
      });
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      throw new ThrownUnformatted(unformattedFrom(e.error));
    }
    let buf: Pinned<Buf>;
    try {
      const result = returned;
      if (result instanceof ThrownVecU8) throw result;
      buf = result;
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      throw new ThrownUnformatted(unformattedFrom(e.error));
    }
    if (buf.length > 0 && buf.room[0] === DONE) {
      const formatted = cut(buf.room, 1, buf.length);
      return Buf.of(formatted);
    }
    if (buf.length > 0 && buf.room[0] === NOT_INSTALLED) throw new ThrownUnformatted({ kind: UnformattedKind.NotInstalled });
    if (buf.length > 0 && buf.room[0] === MESSAGE) {
      const message = cut(buf.room, 1, buf.length);
      throw new ThrownUnformatted({ kind: UnformattedKind.Message, value: pinned(Buf.of(message)) });
    }
    if (buf.length > 0 && buf.room[0] === FAILED) {
      const why = cut(buf.room, 1, buf.length);
      throw new ThrownUnformatted(unformattedFrom(Buf.of(why)));
    }
    throw new ThrownUnformatted(unformattedFrom(Buf.of(JS_PLUGIN_ESLINT_PLUGIN_PROTOCOL_ERROR)));
  }

  /** Calls `vm` with `message`, sending it the config first if it doesn't have it yet. Returns JSON. */
  lintIn(this: Pinned<Host>, vm: Vm, message: Bytes, configuration: Pinned<Configuration>, run: Bytes): Buf {
    const serve = (request: u32, details: Bytes, out: Pinned<Buf>): void => {
      this.serveCommon(request, details, out);
    };
    for (let i = 0; i < 2; i++) {
      const returned = viaVecU8(() => vm.call(ESLINT_LINT, message, serve));
      if (returned.length > 0 && returned.room[0] === DONE) {
        const json = cut(returned.room, 1, returned.length);
        return Buf.of(json);
      }
      if (returned.length > 0 && returned.room[0] === FAILED) {
        const why = cut(returned.room, 1, returned.length);
        throw new ThrownEslintFailure(eslintFailureFrom(Buf.of(why)));
      }
      if (!(returned.length > 0 && returned.room[0] === NEEDS_CONFIGURATION)) break;
      const id = String(configuration.id);
      let configured: Pinned<Buf>;
      try {
        const all = pinned(new Buf());
        const bytess: Lasting<Bytes[]> = [letters("["), bytesNear(id), letters(","), run, letters(","), configuration.json, letters("]")];
        for (const item of bytess) all.add(item);
        configured = vm.call(CONFIGURE, all.bytes(), serve);
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        throw new ThrownEslintFailure(eslintFailureFrom(e.error));
      }
      if (!(configured.length > 0 && configured.room[0] === DONE)) {
        if (configured.length > 0 && configured.room[0] === NOT_INSTALLED) {
          throw new ThrownEslintFailure({ kind: EslintFailureKind.NotInstalled });
        }
        if (configured.length > 0 && configured.room[0] === FAILED) {
          const why = cut(configured.room, 1, configured.length);
          throw new ThrownEslintFailure(eslintFailureFrom(Buf.of(why)));
        }
        break;
      }
    }
    throw new ThrownEslintFailure(eslintFailureFrom(Buf.of(JS_PLUGIN_ESLINT_PLUGIN_PROTOCOL_ERROR)));
  }

  /**
   * Calls ESLint's `Linter.verify`. `run` is JSON with what all files of a config file share: `from`, `basePath`,
   * `allowInlineConfig`, `onlyErrors`, `aboutLayout`, and for `Configuration.whole` `file`, `ignores` and `added`.
   * `reviveOverride` in `worker/eslint.js` turns each object in `added` into one that every ESLint 9 and 10 accepts.
   */
  lintWithEslint(this: Pinned<Host>, configuration: Pinned<Configuration>, run: Bytes, file: Text, findRule: (a: Bytes) => RuleId): Linted {
    const message = pinned(new Buf(16 + file.path.length + file.text.length));
    wireWords(message, [bitOf(file.withoutFixes), configuration.id, file.path.length >>> 0, file.physicalPathLen >>> 0]);
    message.add(file.path);
    message.add(file.text);
    this.countEslintRun();
    let returned: Pinned<Buf> | ThrownEslintFailure = new ThrownEslintFailure(
      eslintFailureFrom(Buf.of(JS_PLUGIN_ESLINT_PLUGIN_PROTOCOL_ERROR)),
    ) as Pinned<Buf> | ThrownEslintFailure;
    try {
      this.engine.withVm(file.text.length, (vm: Vm): void => {
        returned = caught((): Pinned<Buf> => this.lintIn(vm, message.bytes(), configuration, run), ThrownEslintFailure);
      });
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      throw new ThrownEslintFailure(eslintFailureFrom(e.error));
    }
    const result = returned;
    if (result instanceof ThrownEslintFailure) throw result;
    const json = parse(result.bytes());
    const parts = json !== null ? jsonIntoArray(json) : null;
    if (parts === null) throw new ThrownEslintFailure(eslintFailureFrom(Buf.of(JS_PLUGIN_ESLINT_PLUGIN_PROTOCOL_ERROR)));
    if (parts.length !== 3) throw new ThrownEslintFailure(eslintFailureFrom(Buf.of(JS_PLUGIN_ESLINT_PLUGIN_PROTOCOL_ERROR)));
    const shown = parts.room[0];
    const suppressed = parts.room[1];
    const deprecated = parts.room[2];
    const deprecatedJson = pinned(new Buf());
    writeJson(deprecatedJson, deprecated);
    return new Linted(readMessages(shown, file.text, findRule)[0], readMessages(suppressed, file.text, findRule)[1], deprecatedJson);
  }

  /** `cwd` is ESLint's `context.cwd`. */
  static withEngine(engine: Engine, cwd: Bytes): Host {
    "use inline";
    return new Host(
      engine,
      Buf.of(cwd),
      /* measures */ false,
      /* hasBeenAskedForTypes */ false,
      GuardedBy.new<Pinned<State>, State>(State.default()).moved(),
    );
  }

  /** Returns the same host, which tracks what's loaded if `measures` is set. */
  measuring(this: Pinned<Host>, measures: boolean): Host {
    "use inline";
    return new Host(this.engine, this.cwd.moved(), measures, this.hasBeenAskedForTypesAt[0], this.state.moved());
  }

  countEslintRun(this: Pinned<Host>): void {
    using made = this.state.lock();
    made.unsynchronizedValue.loading.lintedByEslint = wrapU64(made.unsynchronizedValue.loading.lintedByEslint + 1n);
  }

  /**
   * ESLint's `_verifyWithFlatConfigArrayAndProcessor` for the file at `path`. `lint` gets whether the processor has
   * `supportsAutofix` and the blocks. It returns JSON with what `writeMessages` writes for each block, or the
   * thrown error. Returns ESLint's messages about `text`, for `readMessages`.
   */
  process(
    this: Pinned<Host>,
    processor: Pinned<Processor>,
    path: Bytes,
    text: Bytes,
    lint: (a: boolean, b: Pinned<Vec<Block>>) => Pinned<Buf>,
  ): Json {
    let outcome: Json | ThrownVecU8 = new ThrownVecU8(Buf.of(JS_PLUGIN_PROCESSOR_PLUGIN_PROTOCOL_ERROR)) as Json | ThrownVecU8;
    // Both calls have to go to the same realm, because a processor remembers a file's blocks.
    this.engine.withVm(text.length, (vm: Vm): void => {
      outcome = caught((): Json => this.processIn(vm, processor, path, text, lint), ThrownVecU8) as Json | ThrownVecU8;
    });
    const result = outcome;
    if (result instanceof ThrownVecU8) throw result;
    return result;
  }

  /**
   * Returns what has been loaded so far. Unless the host is [measuring](Host::measuring), only the number of realms
   * is known.
   */
  loading(this: Pinned<Host>): Loading {
    using made = this.state.lock();
    const base = pinned(made.unsynchronizedValue.loading.clone());
    return new Loading(
      base.realms,
      base.modules,
      base.bytes,
      base.milliseconds,
      base.needConfigFile.moved(),
      base.lintedByEslint,
      this.engine.sizes(),
    );
  }

  /** Answers the requests that a realm can make during any kind of call. Returns `false` for any other request. */
  serveCommon(this: Pinned<Host>, request: u32, details: Bytes, out: Pinned<Buf>): boolean {
    switch (request) {
      case START:
        {
          using made = this.state.lock();
          made.unsynchronizedValue.loading.realms = (made.unsynchronizedValue.loading.realms + 1) >>> 0;
        }
        writeStart(this.cwd.bytes(), this.measures, out);
        break;
      case LAYOUTS:
        jsPluginLayoutsWrite(out);
        break;
      case PRINTED: {
        using state = this.state.lock();
        if (state.unsynchronizedValue.hasExtraRealm && !state.unsynchronizedValue.printed.insert(kept(details))) out.push(ch("1"));
        break;
      }
      case LOADED: {
        const parts = parse(details);
        const jsons = parts !== null ? jsonAsArray(parts) : null;
        const item = jsons !== null && jsons.length === 3 ? jsons[0] : null;
        const item2 = jsons !== null && jsons.length === 3 ? jsons[1] : null;
        const item3 = jsons !== null && jsons.length === 3 ? jsons[2] : null;
        if (
          jsons !== null &&
          jsons.length === 3 &&
          item !== null &&
          item.kind === JsonKind.Number &&
          item2 !== null &&
          item2.kind === JsonKind.Number &&
          item3 !== null &&
          item3.kind === JsonKind.Number
        ) {
          const modules = item.value;
          const bytes = item2.value;
          const time = item3.value;
          using made = this.state.lock();
          const loading = made.unsynchronizedValue.loading;
          loading.modules = wrapU64(loading.modules + u64OfFloat(modules));
          loading.bytes = wrapU64(loading.bytes + u64OfFloat(bytes));
          loading.milliseconds += time;
        }
        break;
      }
      default:
        return false;
    }
    return true;
  }

  /**
   * Calls `vm` with `rest` for the file at `path`, loading the processor first if the realm doesn't have it yet.
   * Returns JSON.
   */
  callProcessor(this: Pinned<Host>, vm: Vm, kind: u32, processor: Pinned<Processor>, path: Bytes, rest: Bytes): Json {
    const message = pinned(new Buf(8 + path.length + rest.length));
    wireWords(message, [processor.id, path.length >>> 0]);
    message.add(path);
    message.add(rest);
    const serve = (request: u32, details: Bytes, out: Pinned<Buf>): void => {
      this.serveCommon(request, details, out);
    };
    for (let i = 0; i < 2; i++) {
      const returned = vm.call(kind, message.bytes(), serve);
      if (returned.length > 0 && returned.room[0] === DONE) {
        const json = cut(returned.room, 1, returned.length);
        const parse2 = parse(json);
        if (parse2 === null) throw new ThrownVecU8(Buf.of(JS_PLUGIN_PROCESSOR_PLUGIN_PROTOCOL_ERROR));
        return parse2;
      }
      if (returned.length > 0 && returned.room[0] === FAILED) {
        const why = cut(returned.room, 1, returned.length);
        throw new ThrownVecU8(Buf.of(why));
      }
      if (!(returned.length > 0 && returned.room[0] === NEEDS_PROCESSOR)) break;
      const loaded = vm.call(LOAD_PROCESSOR, processor.json, serve);
      if (!(loaded.length > 0 && loaded.room[0] === DONE)) {
        if (loaded.length > 0 && loaded.room[0] === FAILED) {
          const why = cut(loaded.room, 1, loaded.length);
          throw new ThrownVecU8(Buf.of(why));
        }
        break;
      }
    }
    throw new ThrownVecU8(Buf.of(JS_PLUGIN_PROCESSOR_PLUGIN_PROTOCOL_ERROR));
  }

  /** `Engine.expect` */
  expect(this: Pinned<Host>, files: usize, size: u64, most: usize): void {
    this.engine.expect(files, size, most);
  }

  processIn(
    this: Pinned<Host>,
    vm: Vm,
    processor: Pinned<Processor>,
    path: Bytes,
    text: Bytes,
    lint: (a: boolean, b: Pinned<Vec<Block>>) => Pinned<Buf>,
  ): Json {
    const returned = this.callProcessor(vm, PREPROCESS, processor, path, text);
    const parts = jsonIntoArray(returned);
    if (parts === null) throw new ThrownVecU8(Buf.of(JS_PLUGIN_PROCESSOR_PLUGIN_PROTOCOL_ERROR));
    const found = parts.length > 0 ? parts.pop() : null;
    const supportsAutofix = parts.length > 0 ? parts.pop() : null;
    if (!(found !== null && supportsAutofix !== null)) throw new ThrownVecU8(Buf.of(JS_PLUGIN_PROCESSOR_PLUGIN_PROTOCOL_ERROR));
    // The processor threw, so that error is the file's only message.
    const supportsAutofix2 = jsonAsBool(supportsAutofix);
    if (supportsAutofix2 === null) return { kind: JsonKind.Array, value: pinned(vecOf([found])) };
    const array = jsonIntoArray(found);
    if (array === null) throw new ThrownVecU8(Buf.of(JS_PLUGIN_PROCESSOR_PLUGIN_PROTOCOL_ERROR));
    const blocks = pinned(roomy<Block>(array.length));
    for (const block of array.all()) {
      let block3: Block;
      if (block.kind === JsonKind.String) {
        const text = block.value;
        block3 = { kind: BlockKind.Unnamed, value: pinned(text.taken()) };
      } else if (block.kind === JsonKind.Array) {
        const parts = block.value;
        const item = parts.length === 2 ? parts.room[0] : null;
        const partsItem = parts.length === 2 ? parts.room[1] : null;
        if (
          parts.length === 2 &&
          item !== null &&
          item.kind === JsonKind.String &&
          partsItem !== null &&
          partsItem.kind === JsonKind.String
        ) {
          const path = item.value;
          const text = partsItem.value;
          block3 = { kind: BlockKind.Named, path: pinned(path.taken()), text: pinned(text.taken()) };
        } else {
          throw new ThrownVecU8(Buf.of(JS_PLUGIN_PROCESSOR_PLUGIN_PROTOCOL_ERROR));
        }
      } else {
        throw new ThrownVecU8(Buf.of(JS_PLUGIN_PROCESSOR_PLUGIN_PROTOCOL_ERROR));
      }
      blocks.push(block3);
    }
    const lists = lint(supportsAutofix2, blocks);
    return this.callProcessor(vm, POSTPROCESS, processor, path, lists.bytes());
  }

  /**
   * Announces rules that are going to run. Returns true if their modules leave memory to spare.
   * `loadsMore`: a realm also needs a parser, a processor or a config file.
   */
  expectRules(this: Pinned<Host>, rules: Lasting<Pinned<RulesRule>[]>, loadsMore: boolean): boolean {
    const state = this.state.lock();
    let stateLives = true;
    try {
      const seen = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      const paths = pinned(new Vec<Pinned<Buf>>());
      const areAllKnown = !loadsMore;
      const saves = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      let areAllKnown2 = areAllKnown;
      for (const rule of rules) {
        const ruleLocation = rule.location();
        let location2: Bytes | null;
        if (ruleLocation !== null) {
          location2 = ruleLocation;
        } else {
          const f = (): Bytes | null => {
            const at = rule.plugin;
            if (at >= state.unsynchronizedValue.plugins.length) return null;
            return state.unsynchronizedValue.plugins.room[at].location.bytes();
          };
          location2 = f();
        }
        if (location2 !== null && !seen.insert(location2)) continue;
        const location = location2 !== null ? parse(location2) : null;
        let location3: Json | null;
        if (location !== null) {
          const array = jsonAsArray(location);
          const json = array !== null ? (array.length > 0 ? array[0] : null) : null;
          location3 = json ?? location;
        } else {
          location3 = null;
        }
        let path: Bytes | null;
        if (location3 !== null) {
          const f = (it: Json): Bytes | null => {
            const json = jsonGet(it, letters("module")) ?? jsonGet(it, letters("config"));
            if (json === null) return null;
            return jsonAsStr(json);
          };
          path = f(location3);
        } else {
          path = null;
        }
        const known = path !== null ? savesMemory(path) : undefined;
        areAllKnown2 &&= known !== undefined;
        saves.extend2(known !== undefined ? known : null);
        if (path !== null) paths.push(Buf.of(path));
      }
      const hasExtraRealm = areAllKnown2 && saves.all.length !== 0;
      state.unsynchronizedValue.hasExtraRealm = hasExtraRealm;
      stateLives = false;
      state.drop();
      if (hasExtraRealm) this.engine.allowExtraRealm();
      this.engine.expectModules(paths, areAllKnown2 && saves.all.length > 1);
      return hasExtraRealm;
    } finally {
      if (stateLives) state.drop();
    }
  }

  /** `Engine.mayNeedRealm` */
  mayNeedRealm(this: Pinned<Host>, size: u64): void {
    this.engine.mayNeedRealm(size);
  }

  /** `Engine.needsRealm` */
  needsRealm(this: Pinned<Host>, size: u64): void {
    this.engine.needsRealm(size);
  }

  /** `Engine.reportRealmNeed` */
  reportRealmNeed(this: Pinned<Host>, size: u64, neededRealm: boolean): void {
    this.engine.reportRealmNeed(size, neededRealm);
  }

  /** `Engine.workOff` */
  workOff(this: Pinned<Host>, work: DynWork, meanwhile: () => void): void {
    this.engine.workOff(work, meanwhile);
  }

  /** `Engine.realmsThatFit` */
  realmsThatFit(this: Pinned<Host>): usize {
    return this.engine.realmsThatFit();
  }

  /** `Engine.busy` */
  busy(this: Pinned<Host>): usize {
    return this.engine.busy();
  }

  /**
   * Calls `work` with every number below `count`, on threads that have a realm. `isHeavy` tells whether the file
   * with that number is `HEAVY`.
   */
  forEach(this: Pinned<Host>, count: usize, isHeavy: (a: usize) => boolean, work: (a: usize) => void): void {
    const yes = pinned(new Vec<usize>());
    const no = pinned(new Vec<usize>());
    for (let item = 0; item < count; item++) {
      if (isHeavy(item)) yes.push(item);
      else no.push(item);
    }
    const indexedWork = pinned(new IndexedWork([yes, no], [0, 0], work));
    // Without a realm, each file fails with a message that explains why.
    let result: true | ThrownVecU8;
    try {
      this.engine.workOff(new IndexedWorkAsWork(indexedWork), () => {});
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      result = e;
    }
    if (result instanceof ThrownVecU8) finishHere(indexedWork);
  }

  /** True if `rule` has asked for types, which JavaScript rules can't get. It isn't run on any more files. */
  hasAskedForTypes(this: Pinned<Host>, rule: Pinned<RulesRule>): boolean {
    if (!this.hasBeenAskedForTypesAt[0]) return false;
    using made = this.state.lock();
    return made.unsynchronizedValue.askedForTypes.all().some(x => x === rule);
  }

  /**
   * True if `thrown`, the message of an error that `rule` threw, means the rule needs types. From then on the rule
   * [has asked](Host::has_asked_for_types).
   */
  asksForTypes(this: Pinned<Host>, rule: Pinned<RulesRule>, thrown: Bytes): boolean {
    // With an oxlint config, the error's class precedes the message.
    const message = stripPrefix(thrown, "Error: ") ?? thrown;
    if (!startsWith(message, NEEDS_TYPES_ERROR_PREFIX)) return false;
    if (!this.hasAskedForTypes(rule)) {
      {
        using made = this.state.lock();
        made.unsynchronizedValue.askedForTypes.push(rule);
      }
      this.hasBeenAskedForTypesAt[0] = true;
    }
    return true;
  }

  /** The rules that [have asked for types](Host::has_asked_for_types), sorted by name. */
  rulesThatAskedForTypes(this: Pinned<Host>): Vec<Pinned<RulesRule>> {
    const made = this.state.lock();
    let rules: Pinned<Vec<Pinned<RulesRule>>>;
    try {
      rules = made.unsynchronizedValue.askedForTypes.clone();
    } finally {
      made.drop();
    }
    mergeSortSliceBy(rules.all(), (a, b) => orderOfBytes(a.id, b.id));
    rules.dedupAt((i, k) => rules.room[i] === rules.room[k]);
    return rules.moved();
  }

  /**
   * The known plugins, each with its location: the `[directory, specifier, alias]` of `Host.load`, or the
   * `[location, null, prefix]` of `Host.loadLocated`.
   */
  plugins(this: Pinned<Host>): Vec<[Pinned<Plugin>, Json]> {
    using state = this.state.lock();
    const all = state.unsynchronizedValue.plugins.all();
    const vec = pinned(new Vec<[Pinned<Plugin>, Json]>());
    for (const item of all) {
      const f = (it: Loaded): [Pinned<Plugin>, Json] | null => {
        const plugin = it.plugin;
        const json = parse(it.location.bytes());
        if (json === null) return null;
        return [plugin, json];
      };
      const plugin = f(item);
      if (plugin === null) continue;
      vec.push(plugin);
    }
    return vec.moved();
  }

  /**
   * Loads a plugin. `specifier` is a path relative to `directory`, or a package name that's resolved from there.
   * `alias` is the prefix of its rules, if that isn't the plugin's own name.
   */
  load(this: Pinned<Host>, directory: Bytes, specifier: Bytes, alias: Bytes | null): Pinned<Plugin> {
    const location = pinned(Buf.ofText("["));
    for (const part of [directory, specifier, alias] as const) {
      if (part !== null) jsonStringify(part, location);
      else location.addShort(0x6c6c756en, 4);
      location.push(ch(","));
    }
    if (location.length > 0) location.pop();
    location.push(ch("]"));
    return this.loadFrom(location);
  }

  /** Returns the file that `Host.load` would load, with the path as Node.js writes it. Doesn't load anything. */
  resolve(this: Pinned<Host>, directory: Bytes, specifier: Bytes): Buf {
    const message = pinned(Buf.ofText("[["));
    jsonStringify(directory, message);
    message.push(ch(","));
    jsonStringify(specifier, message);
    // `ONLY_RESOLVE`
    message.addText(",null],-1,null]");
    let found: Pinned<Buf> | ThrownVecU8 = new ThrownVecU8(Buf.of(PLUGIN_PROTOCOL_ERROR)) as Pinned<Buf> | ThrownVecU8;
    this.engine.withVm(0, (vm: Vm): void => {
      found = caught((): Pinned<Buf> => this.askToLoad(vm, message.bytes()), ThrownVecU8);
    });
    const result = found;
    if (result instanceof ThrownVecU8) throw result;
    const json = parse(result.bytes());
    let file: Bytes | null;
    if (json !== null) {
      const f = (it: Json): Bytes | null => {
        const json = jsonGet(it, letters("file"));
        if (json === null) return null;
        return jsonAsStr(json);
      };
      file = f(json);
    } else {
      file = null;
    }
    if (file === null) throw new ThrownVecU8(Buf.of(PLUGIN_PROTOCOL_ERROR));
    return Buf.of(file);
  }

  /**
   * Loads a plugin that an `eslint.config.js` has under `prefix`. `location` is its entry in `$jsPlugins`, where the
   * script that evaluates such a file records where the plugin is. If it has `described`, a string with JSON that
   * describes the plugin's contents, nothing is loaded yet.
   */
  loadLocated(this: Pinned<Host>, location: Json, prefix: Bytes): Pinned<Plugin> {
    const bufs = jsonAsObject(location);
    const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    const locationEntries = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const item of all) {
      if (!!isText(item[0].bytes(), "described")) continue;
      locationEntries.push([item[0].clone(), jsonClone(item[1])]);
    }
    const locationJson = pinned(Buf.ofText("["));
    writeJson(locationJson, { kind: JsonKind.Object, value: locationEntries });
    locationJson.addShort(0x2c6c6c756e2cn, 6);
    jsonStringify(prefix, locationJson);
    locationJson.push(ch("]"));
    const json = jsonGet(location, letters("described"));
    const described = json !== null ? jsonAsStr(json) : null;
    const described2 = described !== null ? parse(described) : null;
    if (described2 !== null) return this.register(locationJson, described2, jsonGet(location, letters("config")) !== null);
    return this.loadFrom(locationJson);
  }

  /** Registers the plugin at `location`, whose contents are `described`. */
  register(this: Pinned<Host>, location: Pinned<Buf>, described: Json, needsConfigFile: boolean): Pinned<Plugin> {
    using state = this.state.lock();
    const known = state.unsynchronizedValue.plugins.all().find(item => isSame(item.location.bytes(), location.bytes())) ?? null;
    if (known !== null) return known.plugin;
    const numbering = state.unsynchronizedValue.plugins.length;
    const stateNumbering = state.unsynchronizedValue.rules;
    const plugin = pinned(pluginFromDescription(described, [numbering, stateNumbering], needsConfigFile));
    const firstRule = state.unsynchronizedValue.rules;
    state.unsynchronizedValue.rules = (state.unsynchronizedValue.rules + plugin.rules.length) >>> 0;
    state.unsynchronizedValue.plugins.push(new Loaded(location, needsConfigFile, firstRule, plugin));
    return plugin;
  }

  loadFrom(this: Pinned<Host>, location: Pinned<Buf>): Pinned<Plugin> {
    {
      using made = this.state.lock();
      const state = made.unsynchronizedValue;
      const result = state.plugins.all().find(item => isSame(item.location.bytes(), location.bytes())) ?? null;
      if (result !== null) return result.plugin;
    }
    let loaded: Pinned<Buf> | ThrownVecU8 = new ThrownVecU8(Buf.of(PLUGIN_PROTOCOL_ERROR)) as Pinned<Buf> | ThrownVecU8;
    this.engine.withVm(0, (vm: Vm): void => {
      const result = caught((): Pinned<Buf> => this.loadIn(vm, location.bytes(), null), ThrownVecU8);
      loaded = result;
    });
    let described: Json;
    try {
      const result = loaded;
      if (result instanceof ThrownVecU8) throw result;
      const json = parse(result.bytes());
      if (json === null) throw new ThrownU8s(PLUGIN_PROTOCOL_ERROR);
      described = json;
    } catch (e) {
      if (!(e instanceof ThrownU8s)) throw e;
      throw new ThrownVecU8(Buf.of(e.error));
    }
    return this.register(location, described, false);
  }

  /** `Rule.about`, also of a rule that no config object has a setting for. */
  describe(this: Pinned<Host>, rule: Pinned<RulesRule>): Pinned<About> {
    "use inline";
    if (rule.aboutAt[0] === null) this.describePluginOf(rule);
    return rule.getAbout();
  }

  describePluginOf(this: Pinned<Host>, rule: Pinned<RulesRule>): void {
    const state = this.state.lock();
    let stateLives = true;
    try {
      const at = rule.plugin;
      if (at >= state.unsynchronizedValue.plugins.length) return;
      const loaded = state.unsynchronizedValue.plugins.room[at];
      const location = pinned(loaded.location.clone());
      const { plugin, needsConfigFile } = loaded;
      stateLives = false;
      state.drop();
      let described: Pinned<Buf> | null = null as Pinned<Buf> | null;
      // If it can't be loaded, the attempt to run the rule says why.
      let result: true | ThrownVecU8;
      try {
        this.engine.withVm(0, vm => {
          described = orNull(() => this.loadIn(vm, location.bytes(), null), ThrownVecU8);
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        result = e;
      }
      const buf = described;
      const described2 = buf !== null ? parse(buf.bytes()) : null;
      let rules: Lasting<Json[]> | null;
      if (described2 !== null) {
        const f = (it: Json): Lasting<Json[]> | null => {
          const json = jsonGet(it, letters("rules"));
          if (json === null) return null;
          return jsonAsArray(json);
        };
        rules = f(described2);
      } else {
        rules = null;
      }
      const all: Lasting<Json[]> = rules !== null ? rules : [];
      for (const it of all) {
        const json = jsonGet(it, letters("name"));
        const name = json !== null ? jsonAsStr(json) : null;
        const rule = name !== null ? plugin.rule(name) : null;
        if (rule !== null) makeOnce(rule.aboutAt, 0, () => pinned(about(it, needsConfigFile)));
      }
      return;
    } finally {
      if (stateLives) state.drop();
    }
  }

  /**
   * Makes `vm` load the plugin at `location`. `numbering` is its index among the plugins and the number of its first
   * rule, once it has them. Returns the plugin's description.
   */
  loadIn(this: Pinned<Host>, vm: Vm, location: Bytes, numbering: [usize, u32] | null): Buf {
    "use inline";
    const numberingJson = numbering !== null ? `${numbering[0]},${numbering[1]}` : "null,null";
    return this.askToLoad(vm, concat(letters("["), location, letters(","), bytesNear(numberingJson), letters("]")).bytes());
  }

  askToLoad(this: Pinned<Host>, vm: Vm, message: Bytes): Buf {
    const returned = vm.call(LOAD, message, (request, details, out) => {
      this.serveCommon(request, details, out);
    });
    if (returned.length > 0 && returned.room[0] === DONE) {
      const described = cut(returned.room, 1, returned.length);
      return Buf.of(described);
    }
    if (returned.length > 0 && returned.room[0] === FAILED) {
      const why = cut(returned.room, 1, returned.length);
      throw new ThrownVecU8(Buf.of(why));
    }
    throw new ThrownVecU8(Buf.of(PLUGIN_PROTOCOL_ERROR));
  }

  /** Takes a JSON list of selector strings and appends the answer to `ask::SELECTORS`. */
  describeSelectors(this: Pinned<Host>, texts: Bytes, out: Pinned<Buf>): void {
    const texts2 = parse(texts);
    const state = this.state.lock();
    let stateLives = true;
    try {
      out.push(ch("["));
      const jsons = texts2 !== null ? jsonAsArray(texts2) : null;
      const all: Lasting<Json[]> = jsons !== null ? jsons : [];
      for (let i = 0; i < all.length; i++) {
        const text = all[i];
        if (i > 0) out.push(ch(","));
        const text2: Bytes = jsonAsStr(text) ?? NOTHING;
        const stateIsSame = state.unsynchronizedValue.selectorNumbers.find(text2);
        let known: [u32, Pinned<Selector>] | null;
        if (stateIsSame !== null) {
          const f = (given: u32): [u32, Pinned<Selector>] | null => {
            if (given >= state.unsynchronizedValue.selectors.length) return null;
            const selector = state.unsynchronizedValue.selectors.room[given];
            if (selector === null) return null;
            return [given, selector];
          };
          known = f(state.unsynchronizedValue.selectorNumbers.rows.values.room[stateIsSame]);
        } else {
          known = null;
        }
        let parsed: [u32, Pinned<Selector>] | ThrownLintSelectorError;
        if (known !== null) {
          parsed = known;
        } else {
          try {
            const selector = pinned(Selector.parse(text2));
            const number = state.unsynchronizedValue.selectors.length;
            state.unsynchronizedValue.selectors.push(selector);
            state.unsynchronizedValue.selectorNumbers.insert(kept(text2), number);
            parsed = [number, selector];
          } catch (e) {
            if (!(e instanceof ThrownLintSelectorError)) throw e;
            parsed = e;
          }
        }
        if (!(parsed instanceof ThrownLintSelectorError)) {
          const number = parsed[0];
          out.addText(String(number));
        } else {
          const error = parsed.error;
          jsonStringify(error.message, out);
        }
      }
      out.push(ch("]"));
      return;
    } finally {
      if (stateLives) state.drop();
    }
  }

  selectorsAt(this: Pinned<Host>, numbers: Lasting<u32[]>): Vec<Pinned<Selector> | null> {
    if (numbers.length === 0) return new Vec<Pinned<Selector> | null>();
    const state = this.state.lock();
    let stateLives = true;
    try {
      const all = pinned(new Vec<Pinned<Selector> | null>());
      all.reserve(numbers.length);
      for (const item of numbers) {
        const f = (it: u32): Pinned<Selector> | null => {
          if (it >= state.unsynchronizedValue.selectors.length) return null;
          return state.unsynchronizedValue.selectors.room[it];
        };
        all.push(f(item));
      }
      return all.moved();
    } finally {
      if (stateLives) state.drop();
    }
  }

  /** The indices of the plugins that a realm has to load for the rules `enabled`, ascending. */
  static pluginsToLoad(enabled: Lasting<Pinned<Configured>[]>): Vec<u32> {
    const positions = pinned(new Vec<u32>());
    for (const item of enabled) {
      if (item.rule.location() !== null) continue;
      positions.push(item.rule.plugin);
    }
    sortPart(positions.room, 0, positions.length, (x, y) => orderOf(x, y));
    positions.dedup((x, y) => x === y);
    return positions.moved();
  }

  /**
   * Runs the rules `enabled` on `file`. `physicalPathLen` is the length of the prefix of the file's path that is
   * ESLint's `physicalFilename`, if that isn't the whole path. `wantsFixes: false` is ESLint's `disableFixes`. It
   * doesn't depend on whether anyone reads the fixes, because being asked for a fix is part of what a rule does.
   * `parseAgain` is used if the calling thread has no realm: the thread that has one then parses the text itself.
   */
  runOnBlock(
    this: Pinned<Host>,
    file: File,
    settings: Pinned<FileSettings>,
    enabled: Lasting<Pinned<Configured>[]>,
    wantsFixes: boolean,
    physicalPathLen: usize | null,
    parseAgain: ((a: (a: File) => void) => void) | null,
  ): Records<Report> {
    const runOptions = new RunOptions(settings, enabled, wantsFixes, physicalPathLen);
    const size = file.hir.text.length;
    let outcome: [Pinned<Records<Report>>, Pinned<Vec<u32>>] | ThrownHostFailure = new ThrownHostFailure(
      Failure.from(Buf.of(PLUGIN_PROTOCOL_ERROR)),
    ) as [Pinned<Records<Report>>, Pinned<Vec<u32>>] | ThrownHostFailure;
    if (this.engine.threadHasRealm()) {
      try {
        this.engine.withVmHere(size, (vm: Vm): void => {
          outcome = caught((): [Pinned<Records<Report>>, Pinned<Vec<u32>>] => this.runIn(vm, file, runOptions), ThrownHostFailure);
        });
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        throw new ThrownHostFailure(Failure.from(e.error));
      }
    } else if (parseAgain !== null) {
      try {
        this.engine.withVm(size, (vm: Vm): void => {
          parseAgain((file: File): void => {
            outcome = caught((): [Pinned<Records<Report>>, Pinned<Vec<u32>>] => this.runIn(vm, file, runOptions), ThrownHostFailure);
          });
        });
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        throw new ThrownHostFailure(Failure.from(e.error));
      }
    }
    const result = outcome;
    if (result instanceof ThrownHostFailure) throw result;
    const [reports, used] = result;
    markUsed(file, vecOf(used.all()).all());
    return reports.moved();
  }

  /** Returns the reports and the indices of the variables that rules marked as used. */
  runIn(this: Pinned<Host>, vm: Vm, file: File, runOptions: RunOptions): [Pinned<Records<Report>>, Pinned<Vec<u32>>] {
    const settings = runOptions.settings;
    const enabled = runOptions.enabled;
    const { wantsFixes, physicalPathLen } = runOptions;
    const text = file.hir.text;
    const offsets = Utf16OffsetTable.withoutBom(text);
    const hasBom = startsWithText(text, "\xef\xbb\xbf");
    const path = file.path;
    const plugins = pinned(Host.pluginsToLoad(enabled));
    const message = pinned(new Buf(24 + (plugins.length + enabled.length) * 4 + path.length + text.length));
    const isEspree = dialectOf(file) === Dialect.Espree;
    const flags =
      (bitOf(wantsFixes) |
        (bitOf(hasBom) << 1) |
        (bitOf(isEspree) << 2) |
        (bitOf(settings.sources !== null) << 3) |
        (bitOf(file.language.isOxlint) << 4) |
        (sourceTypeForOxlint(file) << 5) |
        (bitOf(shortensNodes(file)) << 8) |
        (bitOf(hasStartEnd(file)) << 9)) >>>
      0;
    wireWords(message, [
      flags,
      plugins.length,
      settings.id,
      enabled.length,
      path.length >>> 0,
      Math.min(physicalPathLen ?? path.length, path.length) >>> 0,
    ]);
    wireWords(message, plugins.all());
    for (const configured of enabled) wireWords(message, [configured.id]);
    message.add(path);
    message.add(hasBom ? cut(text, 3) : text);
    const nodes: Gc<Ref<Pinned<Numbered> | null>> = new Ref<Pinned<Numbered> | null>(null);
    let nodesLives = true;
    try {
      // The result of `code_path::estree::analyze` for the file.
      const codePaths: Gc<Ref<Pinned<Vec<u32>> | null>> = new Ref<Pinned<Vec<u32>> | null>(null);
      let reported: Pinned<Records<Report>> = new Records<Report>();
      const serve = (request: u32, details: Bytes, out: Pinned<Buf>): void => {
        if (this.serveCommon(request, details, out)) return;
        switch (request) {
          case SETTINGS:
            out.add(settings.json);
            return;
          case CONFIGURED: {
            const position = isUtf8(details) ? parseUsize(latin1(details), 10) : null;
            const configured = position !== null ? (position < enabled.length ? enabled[position] : null) : null;
            if (configured !== null) {
              out.add(configured.json);
              return;
            }
            return;
          }
          case SELECTORS:
            this.describeSelectors(details, out);
            return;
          case LISTEN: {
            const count = Math.trunc(details.length / 4);
            const words2 = pinned(new Vec<u32>());
            words2.reserve(count);
            for (let i = 0; i < count; i++) words2.push(load32(details.subarray(i * 4, (i + 1) * 4), 0));
            const all: Lasting<u32[]> = 1 <= words2.length ? subarray(words2.room, 1, words2.length) : [];
            const count2 = Math.trunc(all.length / 2);
            const vec = pinned(new Vec<u32>());
            for (let i = 0; i < count2; i++) {
              const item = [all[i * 2], all[i * 2 + 1]];
              if (item[0] !== 2) continue;
              vec.push(item[1]);
            }
            const selectors = pinned(this.selectorsAt(vec.all()));
            const selectors2 = selectors.all();
            const selectors3 = pinned(new Vec<Pinned<Selector> | null>());
            selectors3.reserve(selectors2.length);
            for (const item of selectors2) selectors3.push(item !== null ? item : null);
            const known = new Known(nodes, new ToRef<Pinned<Vec<u32>> | null>(codePaths));
            listen(file, offsets, words2.all(), selectors3.all(), known, out);
            return;
          }
          case REPORTS:
            read(details, offsets, reported);
            return;
          case CONFIG_COMMENTS:
            jsPluginDirectivesWrite(file, offsets, out);
            return;
          case TOKENS:
            tokensWrite(file, offsets, out);
            return;
          case COMMENTS:
            writeComments(file, offsets, out);
            return;
          case SCOPES: {
            const numbered = nodes.value;
            if (numbered !== null) {
              jsPluginScopesWrite(file, offsets, numbered, settings.globals, out);
              return;
            }
            return;
          }
          case LIB_VARIABLES: {
            // typescript-eslint defines the `const` in `x as const` after the libraries.
            const forConst = 2992;
            const words = pinned(vecOf<u32>([forConst + 1, 0]));
            const configGlobals = file.language.getConfigGlobals();
            const libs = configGlobals.libs;
            const libOrder = configGlobals.libOrder;
            for (const item of libOrder) {
              const flags = (libs[Math.trunc(item / 4)] >> ((item % 4) * 2)) & 3;
              words.push((item << 2) | flags);
            }
            words.push((forConst << 2) | 1);
            words.room[1] = (words.length - 2) >>> 0;
            wireWords(out, words.all());
            return;
          }
          case LIB_VARIABLE: {
            const entry = isText(details, "const") ? 11969 : file.language.libVariableEntry(details);
            wireWords(out, entry !== null ? [entry] : []);
            return;
          }
          case LIB_NAME:
            if (details.length === 4) {
              const id = kept(details);
              const id2 = load32(id, 0);
              const all = id2 === 2992 ? letters("const") : LanguageOptions.libName(id2);
              out.add(all);
              return;
            }
            return;
          case CODE_PATHS: {
            const numbered = nodes.value;
            if (numbered !== null) {
              if (codePaths.value === null) codePaths.value = analyze(file, numbered.view());
              const analyzed = codePaths.value!;
              wireWords(out, analyzed.all());
              return;
            }
            return;
          }
        }
        return;
      };
      for (;;) {
        let returned: Pinned<Buf>;
        try {
          returned = vm.call(WIRE_LINT, message.bytes(), serve);
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          throw new ThrownHostFailure(Failure.from(e.error));
        }
        if (returned.length === 0) throw new ThrownHostFailure(Failure.from(Buf.of(PLUGIN_PROTOCOL_ERROR)));
        const kind = returned.room[0];
        const content = cut(returned.room, 1, returned.length);
        if (kind === DONE && content.length === 0) {
          const old = reported;
          reported = new Records<Report>();
          return [old, new Vec<u32>()];
        }
        const json = parse(content);
        const parts = json !== null ? jsonIntoArray(json) : null;
        if (parts === null) throw new ThrownHostFailure(Failure.from(Buf.of(PLUGIN_PROTOCOL_ERROR)));
        switch (kind) {
          case DONE: {
            const all = parts.all();
            const old = reported;
            reported = new Records<Report>();
            const vec = pinned(new Vec<u32>());
            for (const item of all) {
              const number2 = hostNumber(item);
              if (number2 === null) continue;
              vec.push(number2);
            }
            return [old, vec];
          }
          case FAILED: {
            const json: Json | null = 2 < parts.length ? parts.room[2] : null;
            const line = hostNumber(2 < parts.length ? parts.room[2] : null);
            const bytes: Bytes | null = 1 < parts.length ? jsonAsStr(parts.room[1]) : null;
            throw new ThrownHostFailure(
              new Failure(
                hostNumber(parts.length > 0 ? parts.room[0] : null),
                json !== null && json.kind === JsonKind.String
                  ? { kind: ThrownAtKind.Create }
                  : line !== null
                    ? { kind: ThrownAtKind.Line, value: line }
                    : { kind: ThrownAtKind.Unknown },
                Buf.of(bytes ?? NOTHING),
              ),
            );
          }
          case NEEDS_PLUGINS:
            if (parts.length !== 0) {
              for (const position of parts.all()) {
                const position2 = hostNumber(position);
                if (position2 === null) continue;
                const state = this.state.lock();
                let stateLives = true;
                try {
                  if (position2 >= state.unsynchronizedValue.plugins.length)
                    throw new ThrownHostFailure(Failure.from(Buf.of(PLUGIN_PROTOCOL_ERROR)));
                  const plugin = state.unsynchronizedValue.plugins.room[position2];
                  const location = pinned(plugin.location.clone());
                  const firstRule = plugin.firstRule;
                  if (plugin.needsConfigFile) {
                    const what = pinned(concat(letters('the plugin "'), plugin.plugin.name, letters('"')));
                    state.unsynchronizedValue.loading.needsConfigFileFor(what.bytes());
                  }
                  stateLives = false;
                  state.drop();
                  let loaded: Pinned<Buf>;
                  try {
                    loaded = this.loadIn(vm, location.bytes(), [position2, firstRule]);
                  } catch (e) {
                    if (!(e instanceof ThrownVecU8)) throw e;
                    throw new ThrownHostFailure(Failure.from(e.error));
                  }
                } finally {
                  if (stateLives) state.drop();
                }
              }
              continue;
            }
            break;
          case NEEDS_SETTINGS: {
            const sources = settings.sources;
            if (sources === null) throw new ThrownHostFailure(Failure.from(Buf.of(PLUGIN_PROTOCOL_ERROR)));
            const id = String(settings.id);
            let loaded: Pinned<Buf>;
            try {
              const all = pinned(new Buf());
              const bytess: Lasting<Bytes[]> = [
                letters("["),
                bytesNear(id),
                letters(","),
                settings.json,
                letters(","),
                sources,
                letters("]"),
              ];
              for (const item of bytess) all.add(item);
              loaded = vm.call(LOAD_SETTINGS, all.bytes(), serve);
            } catch (e) {
              if (!(e instanceof ThrownVecU8)) throw e;
              throw new ThrownHostFailure(Failure.from(e.error));
            }
            if (!(loaded.length > 0 && loaded.room[0] === DONE)) {
              if (loaded.length > 0 && loaded.room[0] === FAILED) {
                const why = cut(loaded.room, 1, loaded.length);
                throw new ThrownHostFailure(Failure.from(Buf.of(why)));
              }
              throw new ThrownHostFailure(Failure.from(Buf.of(PLUGIN_PROTOCOL_ERROR)));
            }
            using made = this.state.lock();
            made.unsynchronizedValue.loading.needsConfigFileFor(letters('"settings"'));
            continue;
          }
        }
        throw new ThrownHostFailure(Failure.from(Buf.of(PLUGIN_PROTOCOL_ERROR)));
      }
    } finally {
      if (nodesLives) {
        if (nodes.value !== null) nodes.value.drop();
      }
    }
  }
}

export function hostNumber(json: Json | null): u32 | null {
  // ESLint can have a column of -1, which becomes `u32::MAX`.
  if (json !== null && json.kind === JsonKind.Number) {
    const n = json.value;
    if (n < 0) return int(i64OfFloat(n) & 0xffffffffn);
  }
  if (json !== null && json.kind === JsonKind.Number) return u32OfFloat(json.value);
  return null;
}

/** The work of `Host.forEach`. */
export class IndexedWork implements Value {
  constructor(
    /** The heavy files, then the others. */
    readonly lists: Inline<Lasting<Pinned<Vec<usize>>[]>, 2>,
    /** How many of each have been taken. */
    readonly next: Inline<Lasting<usize[]>, 2>,
    readonly work: (a: usize) => void,
  ) {}

  hasRemaining(this: Pinned<IndexedWork>, list: usize): boolean {
    return this.next[list] < this.lists[list].length;
  }

  take(this: Pinned<IndexedWork>, list: usize): boolean {
    const all = this.lists[list];
    let was: usize = this.next[list];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.next, list, was, was + 1);
      isDone = old === was;
      was = old;
    }
    const next = was < all.length ? all.room[was] : null;
    let x: true | null;
    if (next !== null) {
      this.work(next);
      x = true;
    } else {
      x = null;
    }
    return x !== null;
  }

  hasHeavy(this: Pinned<IndexedWork>): boolean {
    return this.hasRemaining(0);
  }

  heavy(this: Pinned<IndexedWork>): boolean {
    return this.take(0);
  }

  light(this: Pinned<IndexedWork>, realm: usize): boolean {
    return this.take(1);
  }

  needsRealms(this: Pinned<IndexedWork>): boolean {
    return this.hasRemaining(1);
  }
}

/** The arguments of `Host.runOnBlock` other than the file. */
class RunOptions implements Value {
  constructor(
    readonly settings: Pinned<FileSettings>,
    readonly enabled: Lasting<Pinned<Configured>[]>,
    readonly wantsFixes: boolean,
    readonly physicalPathLen: usize | null,
  ) {}
}

const PLUGIN_PROTOCOL_ERROR: Bytes = bytesOf("Internal error while running JavaScript plugins. This is a bug in Bun.");

/**
 * How oxlint treats the file: 0 for a module, 1 for a script, 2 for CommonJS, plus 4 if it can't have JSX. 0 with any
 * other config.
 */
function sourceTypeForOxlint(file: File): u32 {
  if (!file.language.isOxlint) return 0;
  const fileSourceType = utilsOxlintSourceType(file);
  let sourceType: u32;
  switch (fileSourceType) {
    case SourceType.Module:
      sourceType = 0;
      break;
    case SourceType.Script:
      sourceType = 1;
      break;
    default:
      sourceType = 2;
      break;
  }
  const path = file.path;
  const hasNoJsx =
    (path.length >= 3 && path[path.length - 3] === ch(".") && path[path.length - 2] === ch("t") && path[path.length - 1] === ch("s")) ||
    (path.length >= 4 &&
      path[path.length - 4] === ch(".") &&
      (path[path.length - 3] === ch("c") || path[path.length - 3] === ch("m")) &&
      path[path.length - 2] === ch("t") &&
      path[path.length - 1] === ch("s"));
  return sourceType | (bitOf(hasNoJsx) << 2);
}

/**
 * `Some` if the module at `path` is of a package whose rules don't compare a file with those that were linted before, and take
 * little memory. It has the name if the package requires more that isn't used than a realm takes.
 */
function savesMemory(path: Bytes): Bytes | null | undefined {
  const package_ = packageOf(path);
  if (package_ === null) return undefined;
  let found: [Bytes, boolean] | null = null;
  for (const item of PACKAGES) {
    if (isSame(item[0], package_.bytes())) {
      found = item;
      break;
    }
  }
  if (found === null) return undefined;
  const [name, saves] = found;
  return saves ? name : null;
}

const PACKAGES: Lasting<[Bytes, boolean][]> = [
  [letters("@eslint-community/eslint-plugin-eslint-comments"), false],
  [letters("@next/eslint-plugin-next"), true],
  [letters("@tanstack/eslint-plugin-query"), true],
  [letters("@typescript-eslint/eslint-plugin"), true],
  [letters("@vitest/eslint-plugin"), true],
  [letters("eslint"), false],
  [letters("eslint-plugin-ava"), false],
  [letters("eslint-plugin-es-x"), true],
  [letters("eslint-plugin-flowtype"), false],
  [letters("eslint-plugin-i18next"), false],
  [letters("eslint-plugin-jest"), true],
  [letters("eslint-plugin-jsx-a11y"), true],
  [letters("eslint-plugin-no-only-tests"), false],
  [letters("eslint-plugin-playwright"), false],
  [letters("eslint-plugin-promise"), false],
  [letters("eslint-plugin-react"), true],
  [letters("eslint-plugin-react-hooks"), true],
  [letters("eslint-plugin-react-refresh"), false],
  [letters("eslint-plugin-regexp"), true],
  [letters("eslint-plugin-simple-import-sort"), false],
  [letters("eslint-plugin-storybook"), false],
  [letters("eslint-plugin-testing-library"), true],
  [letters("eslint-plugin-unicorn"), true],
  [letters("eslint-plugin-unused-imports"), true],
];

/** `it` is an entry of the `rules` of `pluginFromDescription`. */
function about(it: Json, needsConfigFile: boolean): About {
  const json = jsonGet(it, letters("type"));
  const bytes = json !== null ? jsonAsStr(json) : null;
  const kind =
    bytes !== null && isText(bytes, "problem")
      ? Kind.Problem
      : bytes !== null && isText(bytes, "suggestion")
        ? Kind.Suggestion
        : bytes !== null && isText(bytes, "layout")
          ? Kind.Layout
          : null;
  jsonGet(it, letters("fixable"));
  jsonGet(it, letters("hasSuggestions"));
  const schema = jsonGet(it, letters("schema"));
  const schema2: Schema =
    schema === null || (schema !== null && schema.kind === JsonKind.Null)
      ? { kind: SchemaKind.None }
      : schema !== null && schema.kind === JsonKind.Bool && !schema.value
        ? { kind: SchemaKind.Any }
        : { kind: SchemaKind.Json, value: jsonClone(schema) };
  const json2 = jsonGet(it, letters("defaultOptions"));
  const jsons = json2 !== null ? jsonAsArray(json2) : null;
  const x = pinned(vecOf((jsons !== null ? jsons : []).map(x => jsonClone(x))));
  const json3 = jsonGet(it, letters("deprecated"));
  let deprecated: Gc<Ref<[Json, Json]>> | null;
  if (json3 !== null) {
    const json = jsonGet(it, letters("replacedBy"));
    const json2 = json !== null ? jsonClone(json) : null;
    const replacedBy = json2 ?? { kind: JsonKind.Null };
    deprecated = boxed([jsonClone(json3), replacedBy]);
  } else {
    deprecated = null;
  }
  const x2 = needsConfigFile && jsonGet(it, letters("at")) === null;
  const at = jsonGet(it, letters("at"));
  let location: Bytes | null;
  if (at !== null) {
    const ruleLocationJson = pinned(new Buf());
    writeJson(ruleLocationJson, at);
    location = ruleLocationJson.bytes();
  } else {
    location = null;
  }
  return new About(kind, schema2, /* defaultOptions */ x.moved(), deprecated, /* needsConfigFile */ x2, location);
}

/**
 * Reads a plugin's description:
 * `{ name, isAlias, id, file, export, hasNothing, rules: [{ name, at, type, fixable, hasSuggestions, schema, .. }] }`,
 * where `..` is `defaultOptions`, `deprecated` and `replacedBy`. The rules are numbered from `first`, in that order.
 * `position` is the plugin's index. `needsConfigFile` means no module exports it.
 */
function pluginFromDescription(described: Json, given: [u32, u32], needsConfigFile: boolean): Plugin {
  const [position, first] = given;
  const json = jsonGet(described, letters("name"));
  const bytes = json !== null ? jsonAsStr(json) : null;
  const name: Bytes = bytes ?? NOTHING;
  const json2 = jsonGet(described, letters("isAlias"));
  const x = json2 !== null ? jsonAsBool(json2) : null;
  const name2: Cow<Bytes, Pinned<Buf>> = x !== null && x ? { kind: CowKind.Borrowed, value: name } : normalizePluginName(name);
  const name3 = cowDeref_U8s(name2);
  const json3 = jsonGet(described, letters("rules"));
  const jsons = json3 !== null ? jsonAsArray(json3) : null;
  const rules: Lasting<Json[]> = jsons !== null ? jsons : [];
  // `--rulesdir` rules belong to a plugin without a name and have no prefix.
  const separator = name3.length === 0 ? NOTHING : letters("/");
  const rules2 = pinned(new Vec<Pinned<RulesRule>>());
  rules2.reserve(rules.length);
  for (let i = 0; i < rules.length; i++) {
    const json = rules[i];
    const json2 = jsonGet(json, letters("name"));
    const bytes: Bytes | null = json2 !== null ? jsonAsStr(json2) : null;
    const buffer = pinned(concat(name3, separator, bytes ?? NOTHING));
    const json3 = jsonGet(json, letters("isLazy"));
    rules2.push(
      new RulesRule(
        /* id */ buffer.bytes(),
        json3 !== null ? null : about(json, needsConfigFile),
        /* plugin */ position,
        /* index */ (first + (i >>> 0)) >>> 0,
      ),
    );
  }
  mergeSortSliceBy(rules2.all(), (a, b) => orderOfBytes(a.id, b.id));
  const bytes2 = kept(name3);
  const json4 = jsonGet(described, letters("file"));
  let location: Json | null;
  if (json4 !== null) {
    const json = jsonGet(described, letters("export"));
    const exported = json !== null ? jsonClone(json) : null;
    location = {
      kind: JsonKind.Object,
      value: pinned(
        vecOf([
          [Buf.ofText("module"), jsonClone(json4)],
          [Buf.ofText("export"), exported ?? { kind: JsonKind.Array, value: new Vec<Json>() }],
        ]),
      ),
    };
  } else {
    location = null;
  }
  const json5 = jsonGet(described, letters("id"));
  const bytes3 = json5 !== null ? jsonAsStr(json5) : null;
  const id: Bytes | null = bytes3 !== null ? kept(bytes3) : null;
  const json6 = jsonGet(described, letters("hasNothing"));
  return new Plugin(
    /* name */ bytes2,
    location,
    id,
    /* hasNoPluginProperties */ (json6 !== null ? jsonAsBool(json6) : null) === true,
    rules2.moved(),
  );
}

export class ThrownHostFailure {
  constructor(readonly error: Failure) {}
}
