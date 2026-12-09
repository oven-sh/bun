"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { saturatingSubU64 } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { Vec, pinned, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { Relaxed, bitOf, ch, latin1, letters, subarray, u64 } from "dough";
import { isValidUtf8, split } from "../../bun-core/string/immutable.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u32AndU32CmpOrd2, u32Cmp } from "../../common/answers.ts";
import { ThrownFatal, ThrownVecU8 } from "../../common/records.ts";
import { inLanguage, newFile, setLaterScript } from "../ast/index.ts";
import { Severity } from "../context.ts";
import { FixType, type Options } from "./cli.ts";
import { Flavor, type Loaded } from "./configs.ts";
import { type Status, StatusKind, type Target } from "./discover.ts";
import { type Framework, Origin, frameworkOf, runs, scriptsOf } from "./embedded.ts";
import { describe, kind } from "./fs.ts";
import { type Files, read } from "./git.ts";
import { type Inferred, InferredAsInferredGlobals } from "./inferred.ts";
import {
  Text as DriverProcessorText,
  needsEslint as processorNeedsEslint,
  noSuchProcessor,
  thrown as driverProcessorThrown,
} from "./processor.ts";
import { Counts, FileResult, Linted as DriverResultsLinted } from "./results.ts";
import type { Timing } from "./run.ts";
import { type InvalidTsconfigs, type NotTypeChecked, isTypeError } from "./typed.ts";
import { type Fix, SuggestionKind } from "../fix.ts";
import { type Formats, type Reason, setFormatter } from "../formats.ts";
import { type Graph, LintGraphGraphAsModules } from "../graph/index.ts";
import { HEAVY } from "../js-plugin/engine.ts";
import { EslintFailureKind, Text as JsPluginEslintText, ThrownEslintFailure } from "../js-plugin/eslint.ts";
import type { Host } from "../js-plugin/host.ts";
import { type Block, BlockKind, type Processor, Route, readMessages, writeMessages } from "../js-plugin/processor.ts";
import { Parser } from "../language.ts";
import type { Dialect, Parsed } from "../languages.ts";
import { FileConfigKind } from "../linter/config/index.ts";
import { applyFixes, isParseError, isRedeclaration, verifyAndFix } from "../linter/fixer.ts";
import { setInferredGlobals } from "../linter/globals/inferred.ts";
import { Again, LintOptions, LintResult, type Linter } from "../linter/index.ts";
import { LintMessage, NotNumbers, type RuleId, RuleIdKind, type Suggestion, type Suppression, ruleIdEq } from "../linter/message.ts";
import type { ResolvedConfig } from "../linter/resolved.ts";
import { mayBeMisread, redeclarations } from "../linter/syntax/index.ts";
import { setModules } from "../modules.ts";
import { extname, fromNative, relative as lintPathsRelative, toNative } from "../paths.ts";
import { ThrownVecLanguagesSyntaxError } from "../records.ts";
import { Kind, Plugin } from "../rule.ts";
import type { File } from "../runner.ts";
import { type LineBreaks, knownLineStarts } from "../source.ts";
import { VERIFY_WITH_PROCESSOR_TABLE } from "../tables.ts";
import { Utf8Chunks } from "../../model/core/str/lossy.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import type { Instant } from "../../model/std/time.ts";
import type { InternForAll } from "../../sema/atom.ts";
import { BindOptions, Recycled, bindForLintIn } from "../../sema/bind/index.ts";
import type { WithoutInclude } from "../../sema/driver/index.ts";
import type { Json } from "../../sema/json.ts";
import { withSummary } from "../../sema/parser/summarize.ts";
import { ScriptKind } from "../../sema/resolve.ts";
import { type Session } from "../../sema/session.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import type { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";

const BYTES_FILE_IGNORED_BECAUSE_OF_A_MATC: Bytes = letters(
  'File ignored because of a matching ignore pattern. Use "--no-ignore" to override.',
);

const BYTES_FILE_IGNORED_BECAUSE_OF_A_MATC_2: Bytes = letters(
  'File ignored because of a matching ignore pattern. Use "--no-ignore" to disable file ignore settings or use "--no-warn-ignored" to suppress this warning.',
);

const FILE_IGNORED_BY_DEFAULT_BECAUSE: Bytes = letters(
  'File ignored by default because it is located under the node_modules directory. Use ignore pattern "!**/node_modules/" to disable file ignore settings or use "--no-warn-ignored" to suppress this warning.',
);

const FILE_IGNORED_BY_DEFAULT_USE_A_NEGATED_IGNORE: Bytes = letters(
  "File ignored by default.  Use a negated ignore pattern (like \"--ignore-pattern '!<relative/path/to/filename>'\") to override.",
);

const FILE_IGNORED_BY_DEFAULT_USE_IGNORE_PATTERN_NODE: Bytes = letters(
  "File ignored by default. Use \"--ignore-pattern '!node_modules/*'\" to override.",
);

/** State shared by all files in a run. */
export class Context implements Value {
  constructor(
    readonly linter: Linter,
    public options: Pinned<Options>,
    readonly cwd: Bytes,
    /** `--staged`, `--changed` */
    readonly only: Pinned<Files> | null,
    /** The working directory's config, if it's an oxlint config. */
    readonly oxlintConfig: Pinned<Loaded> | null,
    /** `--type-check`: also report the type checker's errors. */
    readonly checksTypes: boolean,
    /** True if `FileResult.text` is read. */
    readonly keepsText: boolean,
    /** True if the messages' fixes and suggestions are read, even if only to count them. */
    readonly readsFixes: boolean,
    /** True if they're printed. */
    readonly readsFixTexts: boolean,
    /** True if oxlint's help is read. */
    readonly readsHelp: boolean,
    /**
     * Help is only read for the few problems that are shown with their code. Generating it for every problem takes
     * longer than finding the problems, so it's generated when one is printed. See `Context.withHelp`.
     */
    readonly helpOnDemand: boolean,
    /** True if the output shows which comments suppress a message. */
    readonly readsSuppressions: boolean,
    /** Runs the rules written in JavaScript. */
    readonly jsPlugins: Pinned<Host>,
    /** Rules that comments turn on but that didn't run, because their plugins aren't loaded. */
    readonly skippedInComments: Pinned<GuardedBy<Pinned<Vec<Bytes>>, never>>,
    /** Files that the type checker didn't check in full. */
    readonly notTypeChecked: Pinned<GuardedBy<Pinned<Vec<NotTypeChecked>>, never>>,
    /** Programs whose config file has no `include`, with native paths. See `typed::isOutOfProportion`. */
    readonly withoutInclude: Pinned<GuardedBy<Pinned<Records<WithoutInclude>>, never>>,
    /**
     * Files that fixes would have left with a syntax error, each with the rules whose fixes were dropped because of
     * it.
     */
    readonly brokenFixes: Pinned<GuardedBy<Pinned<Vec<[Pinned<Buf>, Pinned<Vec<RuleId>>]>>, never>>,
    /** Files and blocks that [may be misread](may_be_misread), when nothing else is available to parse them. */
    readonly unread: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>,
    /**
     * The files that only the `eslint` package can lint, when it isn't installed or the config isn't an `eslint.config.js`,
     * which is the only kind that files are handed to `eslint` with. They get no result. Also the blocks that processors
     * find in files, like `a.md/0_0.css`.
     */
    readonly needsEslint: Pinned<GuardedBy<Pinned<Vec<[Pinned<Buf>, Flavor]>>, never>>,
    /** Why files were [handed back](LintResult::handed_back), and how many for each reason. */
    readonly handedBack: Pinned<GuardedBy<Pinned<Vec<[Reason, usize]>>, never>>,
    /**
     * oxlint's errors about TypeScript config files that produced no program, so no rule that needs types ran on their
     * files: `typescript(tsconfig-error)`.
     */
    readonly invalidTsconfigs: Pinned<GuardedBy2<InvalidTsconfigs>>,
    /** The import graph, for rules that look at several files. */
    readonly modules: Pinned<Graph>,
    /** `bun fmt`, for the rules that compare a file with its formatted text. */
    readonly formatter: Formats,
    /** The globals of the files' programs. `null` if no file in the run can look them up. */
    readonly inferred: Pinned<Inferred> | null,
    readonly timing: Pinned<Timing>,
    /**
     * The names in all files that are linted without types. They're freed when the run ends. Their size is bounded by
     * the project's distinct names and strings.
     */
    readonly atoms: InternForAll,
    /**
     * Holds a file's lists while it's linted. They're freed one by one when the file is done, because a separate heap
     * per file would start with fresh pages every time.
     */
    readonly memory: Pinned<Session>,
  ) {}

  /** Resolves the rule ID in a message about a file with `config`. */
  findRule(this: Pinned<Context>, config: Pinned<ResolvedConfig>, id: Bytes): RuleId {
    const entry = config.findRule(this.linter.registry, id);
    if (entry !== null) return { kind: RuleIdKind.Known, value: entry.meta };
    const rule = config.findJsRule(id);
    if (rule !== undefined && rule !== null) return { kind: RuleIdKind.Js, value: rule };
    return { kind: RuleIdKind.Unknown, value: kept(id) };
  }

  /** Lints `text` as the file at `path`, which is inside `file`. */
  verifyNatively(
    this: Pinned<Context>,
    loaded: Pinned<Loaded>,
    file: DriverProcessorText,
    path: Bytes,
    text: Bytes,
    config: Pinned<ResolvedConfig>,
  ): LintResult {
    if (!config.isJavascript()) return processorNeedsEslint();
    const len = file.physicalPathLen;
    // Text that only the config's parser can parse goes to ESLint's own `Linter`, which has that parser.
    const verifyBlockIfRead = this.verifyBlockIfRead(path, len, text, config, file.fixes);
    let lintResult: Pinned<LintResult>;
    if (verifyBlockIfRead !== null) {
      lintResult = verifyBlockIfRead;
    } else {
      if (loaded.forEslint !== null) {
        lintResult = this.verifyWithEslint(loaded, new DriverProcessorText(path, file.physicalPathLen, text, file.fixes), config)[0];
      } else {
        {
          using made = this.unread.lock();
          made.unsynchronizedValue.push(Buf.of(path));
        }
        lintResult = LintResult.default();
      }
    }
    return lintResult.moved();
  }

  /** Lints a block that a processor found in `file`, which has `config`. */
  verifyBlock(
    this: Pinned<Context>,
    loaded: Pinned<Loaded>,
    file: DriverProcessorText,
    config: Pinned<ResolvedConfig>,
    block: Block,
  ): LintResult {
    if (block.kind === BlockKind.Unnamed) {
      const text = block.value;
      return this.verifyWithoutProcessor(
        loaded,
        new DriverProcessorText(file.path, file.physicalPathLen, text.bytes(), file.fixes),
        config,
      );
    }
    const { path: path2, text: text2 } = block;
    const path: Pinned<Buf> = fromNative(path2.bytes());
    // ESLint's `filterCodeBlock`. ESLint 8 calls `isTargetPath`, which checks whether it would lint a file with
    // that name in a directory.
    const registry = this.linter.registry;
    const found =
      loaded.flavor === Flavor.EslintRc
        ? loaded.config.getUnlessIgnored(registry, path.bytes())
        : loaded.config.get(registry, path.bytes());
    if (found.kind !== FileConfigKind.Matched) return LintResult.default();
    const own = found.value;
    if (isSame(text2.bytes(), file.text) && isSame(extname(path.bytes()), extname(file.path)))
      return this.verifyWithoutProcessor(
        loaded,
        new DriverProcessorText(path.bytes(), file.physicalPathLen, text2.bytes(), file.fixes),
        config,
      );
    const block2 = new DriverProcessorText(path.bytes(), file.physicalPathLen, text2.bytes(), file.fixes);
    const result = pinned(this.verifyRouted(loaded, block2, own));
    // The file's other blocks are still linted, so the warning lists only this one.
    if (result.needsAnotherLinter) {
      {
        using made = this.needsEslint.lock();
        made.unsynchronizedValue.push([path, loaded.flavor]);
      }
      return LintResult.default();
    }
    return result.moved();
  }

  /** ESLint's `_verifyWithFlatConfigArrayAndWithoutProcessors`. */
  verifyWithoutProcessor(
    this: Pinned<Context>,
    loaded: Pinned<Loaded>,
    it: DriverProcessorText,
    config: Pinned<ResolvedConfig>,
  ): LintResult {
    const routeWithoutProcessor = config.routeWithoutProcessor(it.path);
    if (routeWithoutProcessor === Route.Eslint && loaded.forEslint !== null) return this.verifyWithEslint(loaded, it, config)[0].moved();
    if (routeWithoutProcessor === Route.Language) return this.verifyInConfigLanguage(loaded, it, config);
    return this.verifyNatively(loaded, it, it.path, it.text, config);
  }

  /** Lints with the built-in rules for the language of `config`, which isn't JavaScript. */
  verifyInConfigLanguage(
    this: Pinned<Context>,
    loaded: Pinned<Loaded>,
    it: DriverProcessorText,
    config: Pinned<ResolvedConfig>,
  ): LintResult {
    const len: usize | null = it.physicalPathLen < it.path.length ? it.physicalPathLen : null;
    const dialect = config.dialect;
    const linted: Pinned<LintResult> | null =
      dialect !== null ? this.verifyInLanguage(it.path, len, it.text, [config, dialect], it.fixes) : null;
    const forEslint = loaded.forEslint;
    if (linted !== null && !linted.needsAnotherLinter) return linted.moved();
    if (!(linted !== null && !linted.needsAnotherLinter) && forEslint !== null) return this.verifyWithEslint(loaded, it, config)[0].moved();
    return processorNeedsEslint();
  }

  lintOptions(this: Pinned<Context>): Pinned<LintOptions> {
    // It's part of the config. See `Loader.overrideConfig`.
    // Warnings have to be counted for `--max-warnings`, and for oxlint, where `--quiet` only hides them from
    // the report.
    const x = this.options.quiet && this.options.maxWarnings === -1n && this.oxlintConfig === null;
    const oxlintConfig = this.oxlintConfig;
    return new LintOptions(
      this.options.inlineConfig,
      /* reportUnusedDisableDirectives */ null,
      this.fixes() || this.readsFixes,
      /* disablesFixes */ false,
      /* wantsFixTexts */ this.fixes() || this.readsFixTexts,
      /* wantsHelp */ this.readsHelp,
      /* wantsMessages */ !this.options.silent,
      /* wantsPositions */ !this.options.silent,
      /* wantsSuppressions */ this.readsSuppressions,
      /* ruleFilter */ x ? onlyErrors : null,
      this.jsPlugins,
      /* parseAgain */ null,
      /* again */ null,
      /* physicalPathLen */ null,
      oxlintConfig === null || oxlintConfig.respectsEslintComments,
    );
  }

  verifyWithProcessor(
    this: Pinned<Context>,
    loaded: Pinned<Loaded>,
    it: DriverProcessorText,
    config: Pinned<ResolvedConfig>,
    processor: Pinned<Processor>,
  ): LintResult {
    const path = pinned(toNative(Buf.of(it.path)));
    let needsAnotherLinter: boolean = false;
    const lint = (supportsAutofix: boolean, blocks: Pinned<Vec<Block>>): Pinned<Buf> => {
      const x = supportsAutofix && it.fixes !== Fixes.Disabled;
      const file = new DriverProcessorText(it.path, it.physicalPathLen, it.text, x ? Fixes.ForProcessor : Fixes.Disabled);
      const lists = pinned(Buf.of(VERIFY_WITH_PROCESSOR_TABLE));
      const all = blocks.all();
      for (let i = 0; i < all.length; i++) {
        const block = all[i];
        if (i > 0) lists.push(ch(","));
        const result = pinned(this.verifyBlock(loaded, file, config, block));
        const thrown = result.thrown;
        if (thrown !== null) throw new ThrownVecU8(thrown);
        // An unread result only gets here if the block is the whole file.
        needsAnotherLinter ||= result.needsAnotherLinter;
        const text = block.kind === BlockKind.Unnamed ? block.value : block.kind === BlockKind.Named ? block.text : unreachable();
        writeMessages(lists, result.messages.all(), result.suppressed.all(), text.bytes());
      }
      lists.push(ch("]"));
      return lists;
    };
    const result = caught(() => this.jsPlugins.process(processor, path.bytes(), it.text, lint), ThrownVecU8);
    if (!(result instanceof ThrownVecU8) && needsAnotherLinter) return processorNeedsEslint();
    if (!(result instanceof ThrownVecU8)) {
      const messages = result as Json;
      const [messages2, suppressed]: [Pinned<Vec<Pinned<LintMessage>>>, Pinned<Vec<Pinned<LintMessage>>>] = readMessages(
        messages,
        it.text,
        id => this.findRule(config, id),
      );
      return new LintResult(
        messages2.moved(),
        suppressed.moved(),
        /* skippedRules */ new Vec<Bytes>(),
        /* handedBack */ null,
        /* needsAnotherLinter */ false,
        /* thrown */ null,
        /* lineStarts */ null,
        /* runKeys */ new Vec<[u64, Wide]>(),
        /* toleratedErrors */ 0,
      );
    }
    if (!(result instanceof ThrownVecU8)) unreachable();
    const message = result.error;
    return driverProcessorThrown(message);
  }

  fixes(this: Pinned<Context>): boolean {
    return this.options.fix || this.options.fixDryRun;
  }

  /**
   * True if fixes are applied to the file at `path`. A partly staged file won't be written, so its problems are
   * reported unfixed.
   */
  fixesFile(this: Pinned<Context>, path: Bytes): boolean {
    const writesFiles = this.options.fix;
    return this.fixes() && !(writesFiles && this.only !== null && this.only.isPartlyStaged(path));
  }

  /**
   * oxlint's `--fix-suggestions` and `--fix-dangerously`: a suggestion of a kind they allow is treated as a fix.
   * `--fix-suggestions` on its own applies nothing else, except JavaScript plugins' fixes, which oxlint applies
   * under any of the three flags. `--fix-dangerously` applies everything.
   */
  promoteSuggestions(this: Pinned<Context>, result: Pinned<LintResult>): void {
    const options = this.options;
    if (!options.fixSuggestions && !options.fixDangerously) return;
    for (const message of result.messages.all()) {
      const ruleId = message.ruleId;
      const isFromJsPlugin2 = ruleId !== null && ruleId.kind === RuleIdKind.Js;
      if (!options.fixSafely && !options.fixDangerously && !isFromJsPlugin2) message.fix = null as Pinned<Fix> | null;
      if (message.fix === null) {
        const suggestions = message.suggestions.all();
        const at = positionFrom(0, suggestions.length, i => {
          return suggestions[i].kind === SuggestionKind.Suggestion || options.fixDangerously;
        });
        if (at !== null) {
          message.fix = pinned(message.suggestions.swapRemove(at)).fix;
          message.suggestions.length = 0;
        }
      }
    }
  }

  /** Lints with ESLint's own `Linter`. Also returns ESLint's `usedDeprecatedRules` as JSON. */
  verifyWithEslint(
    this: Pinned<Context>,
    loaded: Pinned<Loaded>,
    it: DriverProcessorText,
    config: Pinned<ResolvedConfig>,
  ): [Pinned<LintResult>, Pinned<Buf> | null] {
    const forEslint = loaded.forEslint;
    if (forEslint === null) return [LintResult.default(), null];
    const path = pinned(toNative(Buf.of(it.path)));
    const text = new JsPluginEslintText(path.bytes(), it.physicalPathLen, it.text, it.fixes === Fixes.Disabled);
    const configuration = config.forEslint ?? forEslint.whole;
    const linted = caught(
      () => this.jsPlugins.lintWithEslint(configuration, forEslint.run.bytes(), text, id => this.findRule(config, id)),
      ThrownEslintFailure,
    );
    if (!(linted instanceof ThrownEslintFailure)) {
      return [
        new LintResult(
          linted.messages.moved(),
          linted.suppressed.moved(),
          /* skippedRules */ new Vec<Bytes>(),
          /* handedBack */ null,
          /* needsAnotherLinter */ false,
          /* thrown */ null,
          /* lineStarts */ null,
          /* runKeys */ new Vec<[u64, Wide]>(),
          /* toleratedErrors */ 0,
        ),
        linted.deprecated,
      ];
    }
    if (linted instanceof ThrownEslintFailure && linted.error.kind === EslintFailureKind.NotInstalled)
      return [processorNeedsEslint(), null];
    if (!(linted instanceof ThrownEslintFailure && linted.error.kind === EslintFailureKind.Thrown)) unreachable();
    const message = linted.error.value;
    return [driverProcessorThrown(message), null];
  }

  /** True if warnings are fixed even with `--quiet`, which only hides them from oxlint's report. */
  fixesWarnings(this: Pinned<Context>): boolean {
    "use inline";
    return this.oxlintConfig !== null && this.fixes();
  }

  /** ESLint's `fix` option as built by `getFixerForFixTypes`. */
  shouldFix(this: Pinned<Context>, message: Pinned<LintMessage>): boolean {
    if (this.options.quiet && message.severity !== Severity.Error && !this.fixesWarnings()) return false;
    const types = this.options.fixType;
    if (types === null) return true;
    const ruleId = message.ruleId;
    let fixType: FixType;
    if (ruleId === null) {
      fixType = FixType.Directive;
    } else if (ruleId !== null && (ruleId.kind === RuleIdKind.Known || ruleId.kind === RuleIdKind.Named)) {
      const meta = ruleId.kind === RuleIdKind.Known ? ruleId.value : ruleId.kind === RuleIdKind.Named ? ruleId.first : unreachable();
      switch (meta.kind) {
        case Kind.Problem:
          fixType = FixType.Problem;
          break;
        case Kind.Suggestion:
          fixType = FixType.Suggestion;
          break;
        case Kind.Layout:
          fixType = FixType.Layout;
          break;
        default:
          return false;
      }
    } else if (ruleId !== null && ruleId.kind === RuleIdKind.Js) {
      const rule = ruleId.value;
      const kind = this.jsPlugins.describe(rule).kind;
      if (kind !== null && kind === Kind.Problem) fixType = FixType.Problem;
      else if (kind !== null && kind === Kind.Suggestion) fixType = FixType.Suggestion;
      else if (kind !== null && kind === Kind.Layout) fixType = FixType.Layout;
      else return false;
    } else {
      return false;
    }
    return types.all().includes(fixType);
  }

  /** ESLint's `_verifyWithFlatConfigArray`. */
  verifyRouted(this: Pinned<Context>, loaded: Pinned<Loaded>, it: DriverProcessorText, config: Pinned<ResolvedConfig>): LintResult {
    const route = loaded.routes(config, it.path);
    if (route === Route.Eslint) return this.verifyWithEslint(loaded, it, config)[0].moved();
    const error = config.error;
    if (error !== null) return driverProcessorThrown(error.clone());
    const route2 = route as Route;
    const processor = config.processorLocation;
    switch (route2) {
      case Route.Native:
        return this.verifyNatively(loaded, it, it.path, it.text, config);
      case Route.Language:
        return this.verifyInConfigLanguage(loaded, it, config);
      case Route.Processor:
        if (!isSafeToRecurse(init())) return LintResult.default();
        if (processor !== null) return this.verifyWithProcessor(loaded, it, config, processor);
        if (processor === null) return driverProcessorThrown(noSuchProcessor(config));
        unreachable();
      case Route.Unsupported:
        if (config.routeWithoutProcessor(it.path) === Route.Eslint) return processorNeedsEslint();
        // A processor can find a file for a processor in a file, and so on forever. ESLint overflows its stack.
        // Same as for a file of that kind.
        return LintResult.default();
      default:
        return LintResult.default();
    }
  }

  /** ESLint's `createIgnoreResult`. `flavor` is the flavor of the config that ignores the file. */
  ignored(this: Pinned<Context>, path: Bytes, status: Status, flavor: Flavor): FileResult {
    let message: Bytes;
    if (status.kind === StatusKind.External) {
      message = letters("File ignored because outside of base path.");
    } else if (status.kind === StatusKind.Unconfigured) {
      message = letters("File ignored because no matching configuration was supplied.");
    } else if (flavor === Flavor.EslintRc) {
      // ESLint 8's version looks at the whole path.
      const iterator = split(path, letters("/"));
      let found: boolean = false;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (startsWithText(next, ".")) {
          found = true;
          break;
        }
      }
      if (found) {
        message = FILE_IGNORED_BY_DEFAULT_USE_A_NEGATED_IGNORE;
      } else {
        const buffer = pinned(lintPathsRelative(this.cwd, path));
        if (startsWithText(buffer.bytes(), "node_modules")) message = FILE_IGNORED_BY_DEFAULT_USE_IGNORE_PATTERN_NODE;
        else message = BYTES_FILE_IGNORED_BECAUSE_OF_A_MATC;
      }
    } else {
      const relative = pinned(lintPathsRelative(this.cwd, path));
      const iterator = split(relative.bytes(), letters("/"));
      const directories2 = pinned(new Vec<Bytes>());
      for (let next: Bytes | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) directories2.push(next);
      const bytess: [Bytes, Lasting<Bytes[]>] =
        directories2.length > 0
          ? [directories2.room[directories2.length - 1], subarray(directories2.room, 0, directories2.length - 1)]
          : [NOTHING, []];
      const directories = bytess[1];
      if (directories.some(other => isText(other, "node_modules"))) message = FILE_IGNORED_BY_DEFAULT_BECAUSE;
      else message = BYTES_FILE_IGNORED_BECAUSE_OF_A_MATC_2;
    }
    return FileResult.ignored(toNative(Buf.of(path)), message);
  }

  /**
   * `Context.verifyText` for a file with a processor. `loaded` is where `config` came from. `null` if the file
   * [needs `eslint`](Context::needs_eslint).
   */
  verifyProcessedText(
    this: Pinned<Context>,
    loaded: Pinned<Loaded>,
    path: Pinned<Buf>,
    pathToVerify: Bytes,
    text: Pinned<Buf>,
    config: Pinned<ResolvedConfig>,
    onCircularFixes: (a: Bytes) => void,
  ): Pinned<FileResult> | null {
    const readsFixes = this.lintOptions().wantsFixes;
    let deprecated: Pinned<Buf> | null = null as Pinned<Buf> | null;
    let needsAnotherLinter: boolean = false;
    // ESLint reads files as UTF-8, so invalid bytes become U+FFFD.
    const isReadHere = loaded.routes(config, pathToVerify) === Route.Language;
    const x = isReadHere && !isValidUtf8(text.bytes());
    let text2: Pinned<Buf>;
    if (x) {
      const read = pinned(new Buf(text.length));
      const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(text.bytes());
      for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
        read.addText(latin1(chunk.valid));
        if (chunk.invalid.length !== 0) read.addShort(0xbdbfefn, 3);
      }
      text2 = read;
    } else {
      text2 = text;
    }
    const verify = (text: Bytes, given: boolean): Pinned<LintResult> => {
      const it = new DriverProcessorText(pathToVerify, /* physicalPathLen */ pathToVerify.length, text, Fixes.IfRead);
      const routes = loaded.routes(config, pathToVerify);
      let result: Pinned<LintResult>;
      if (routes === Route.Eslint) {
        const [verifyWithEslintResult, used] = this.verifyWithEslint(loaded, it, config);
        deprecated = used;
        result = verifyWithEslintResult;
      } else {
        result = this.verifyRouted(loaded, it, config);
      }
      needsAnotherLinter ||= result.needsAnotherLinter;
      // ESLint and processors always produce fixes, whether or not they're read.
      if (!readsFixes) {
        const all = result.messages.all();
        const lintMessages = result.suppressed.all();
        for (const message of all) {
          message.fix = null as Pinned<Fix> | null;
          message.suggestions.become(new Records<Suggestion>());
        }
        for (const message of lintMessages) {
          message.fix = null;
          message.suggestions.become(new Records<Suggestion>());
        }
      }
      return result;
    };
    const result = pinned(this.verifyTextBy(path, pathToVerify, [text2, false], config, onCircularFixes, verify));
    if (needsAnotherLinter) {
      const file = pinned(Buf.of(pathToVerify));
      const loadedFile = loaded.flavor;
      using made = this.needsEslint.lock();
      made.unsynchronizedValue.push([file, loadedFile]);
      return null;
    }
    result.deprecated = deprecated;
    return result;
  }

  /** Parses `text` as the file at `path` and lints it, without types. */
  verify(this: Pinned<Context>, path: Bytes, text: Bytes, config: Pinned<ResolvedConfig>): LintResult {
    return this.verifyAs(path, text, config, How.default());
  }

  /**
   * Lints `text` for one pass of `--fix`, like `verify`. `isFixed` is true if the previous pass produced
   * `text`.
   */
  verifyPass(this: Pinned<Context>, path: Bytes, text: Bytes, config: Pinned<ResolvedConfig>, isFixed: boolean): LintResult {
    "use inline";
    const how = pinned(
      new How(
        /* again */ null,
        Fixes.IfRead,
        /* physicalPathLen */ null,
        /* script */ null,
        /* isLaterScript */ false,
        /* inLanguage */ null,
        /* rules */ whichDefault(),
        isFixed,
      ),
    );
    return this.verifyAs(path, text, config, how);
  }

  /**
   * Adds `file`'s `redeclarations` to `LintResult.toleratedErrors`, so that fixes that declare a name twice
   * are reverted. Only counts them when two texts will be compared: fixes produced this one (`isFixed`), or it has
   * a fix that will be applied.
   */
  countRedeclarations(this: Pinned<Context>, file: File, result: Pinned<LintResult>, isFixed: boolean): void {
    // oxlint only runs one fix pass, and it does write `const a = 1; const a = 2;` for two `var`s.
    const isCompared = this.fixes() && !file.language.isOxlint;
    if (!isCompared || result.messages.all().some(x => x.isFatal)) return;
    if (isFixed || result.messages.all().some(x => x.fix !== null && this.shouldFix(x))) {
      const more = redeclarations(file);
      result.toleratedErrors += more;
    }
  }

  /**
   * Lints the text behind `result`'s messages again, this time generating oxlint's help for each message. Returns
   * nothing if the help was generated the first time or there isn't any. See `Context.helpOnDemand`. `only`
   * lists the rules to run.
   */
  withHelp(this: Pinned<Context>, result: Pinned<FileResult>, only: Lasting<RuleId[]>): Vec<Pinned<LintMessage>> {
    const { linted, text } = result;
    if (!(linted !== null && text !== null)) return new Vec<Pinned<LintMessage>>();
    const path = pinned(fromNative(result.path.bytes()));
    const wasMade = result.hadTypes || frameworkOf(path.bytes()) !== null;
    let hasHelp = linted.config.language.isOxlint;
    if (!hasHelp) {
      const all = result.messages.all();
      let found: boolean = false;
      for (const item of all) {
        const ruleId = item.ruleId;
        if (ruleId !== null && (ruleId.kind === RuleIdKind.Known || ruleId.kind === RuleIdKind.Named)) {
          const meta = ruleId.kind === RuleIdKind.Known ? ruleId.value : ruleId.kind === RuleIdKind.Named ? ruleId.first : unreachable();
          if (meta.plugin === Plugin.BunTest || meta.followsOxlint || meta.hasHints) {
            found = true;
            break;
          }
        }
      }
      hasHelp = found;
    }
    if (wasMade || !hasHelp || linted.config.dialect !== null) return new Vec<Pinned<LintMessage>>();
    const isRequested = (id: RuleId, given: Severity): boolean => only.some(other => ruleIdEq(other, id));
    const how = pinned(
      new How(
        /* again */ null,
        Fixes.IfRead,
        /* physicalPathLen */ null,
        /* script */ null,
        /* isLaterScript */ false,
        /* inLanguage */ null,
        /* rules */ { kind: WhichKind.WithHelp, value: isRequested },
        /* isFixed */ false,
      ),
    );
    return pinned(this.verifyAs(path.bytes(), text.bytes(), linted.config, how)).messages.moved();
  }

  /** True if `text` parses as the file at `path`. */
  parses(this: Pinned<Context>, path: Bytes, text: Bytes, config: Pinned<ResolvedConfig>): boolean {
    const how = pinned(
      new How(
        /* again */ null,
        Fixes.IfRead,
        /* physicalPathLen */ null,
        /* script */ null,
        /* isLaterScript */ false,
        /* inLanguage */ null,
        /* rules */ { kind: WhichKind.None },
        /* isFixed */ false,
      ),
    );
    const framework = frameworkOf(path);
    const result =
      framework !== null && config.language.isOxlint
        ? pinned(this.verifyScriptsFiltered(framework, path, text, config, noRule))
        : pinned(this.verifyAs(path, text, config, how));
    // oxc's parser accepts a name that's declared twice, and oxlint writes `const a = 1; const a = 2;` for two
    // `var`s.
    return !result.messages.all().some(x => isParseError(x) && !isRedeclaration(x));
  }

  /** Lints the scripts in `text`, which is the file at `path`. */
  verifyScripts(this: Pinned<Context>, framework: Framework, path: Bytes, text: Bytes, config: Pinned<ResolvedConfig>): LintResult {
    "use inline";
    const outer = this.lintOptions().ruleFilter;
    return this.verifyScriptsFiltered(framework, path, text, config, outer);
  }

  /** Records that the fixes of `rules` would have left the file at `path` with a syntax error. */
  noteBrokenFixes(this: Pinned<Context>, path: Bytes, rules: Pinned<Vec<RuleId>>): void {
    using made = this.brokenFixes.lock();
    made.unsynchronizedValue.push([Buf.of(path), rules]);
  }

  /** Same. `outer` selects which rules run, among those that run on such a script. */
  verifyScriptsFiltered(
    this: Pinned<Context>,
    framework: Framework,
    path: Bytes,
    text: Bytes,
    config: Pinned<ResolvedConfig>,
    outer: ((a: RuleId, b: Severity) => boolean) | null,
  ): LintResult {
    const all = pinned(LintResult.default());
    const scripts = pinned(scriptsOf(framework, text));
    const scripts2 = scripts.all();
    for (let index = 0; index < scripts2.length; index++) {
      const script = scripts2[index];
      const kind = script.kind;
      const isTypescript = kind === ScriptKind.Ts || kind === ScriptKind.Tsx;
      const filter = (rule: RuleId, severity: Severity): boolean =>
        runs(framework, isTypescript, rule) && (outer === null || outer(rule, severity));
      const code = cut(text, script.start, script.end);
      const how = script.kind;
      const how2 = index > 0;
      const result = pinned(this.verifyScript(path, code, config, [how, how2], filter));
      if (result.thrown !== null) return result.moved();
      const origin = Origin.of(text, script.start);
      const lintMessages = result.messages.all();
      const lintMessages2 = result.suppressed.all();
      for (const message of lintMessages) origin.message(message);
      for (const message of lintMessages2) origin.message(message);
      all.messages.add(result.messages.all());
      result.messages.length = 0;
      all.suppressed.add(result.suppressed.all());
      result.suppressed.length = 0;
      all.skippedRules.add(result.skippedRules.all());
      result.skippedRules.length = 0;
      all.handedBack = all.handedBack ?? result.handedBack;
    }
    return all.moved();
  }

  /**
   * Like `verify`, for a block that a processor found in a file. The file's path is the first
   * `physicalPathLen` bytes of `path`. `null` if the block [may be misread](may_be_misread), in which case no rule
   * ran.
   */
  verifyBlockIfRead(
    this: Pinned<Context>,
    path: Bytes,
    physicalPathLen: usize,
    text: Bytes,
    config: Pinned<ResolvedConfig>,
    fixes: Fixes,
  ): Pinned<LintResult> | null {
    "use inline";
    const how = pinned(
      new How(
        /* again */ null,
        fixes,
        physicalPathLen,
        /* script */ null,
        /* isLaterScript */ false,
        /* inLanguage */ null,
        /* rules */ whichDefault(),
        /* isFixed */ false,
      ),
    );
    const verifyAs = pinned(this.verifyAs(path, text, config, how));
    return !verifyAs.needsAnotherLinter ? verifyAs : null;
  }

  /**
   * Like `verify`, for text in `dialect`, which isn't JavaScript. `physicalPathLen` is set if the text is
   * a block that a processor found, as in `verifyBlockIfRead`.
   */
  verifyInLanguage(
    this: Pinned<Context>,
    path: Bytes,
    physicalPathLen: usize | null,
    text: Bytes,
    given: [Pinned<ResolvedConfig>, Dialect],
    fixes: Fixes,
  ): LintResult {
    const [config, dialect] = given;
    const started = this.timing.now();
    const body = stripPrefix(text, "\xef\xbb\xbf") ?? text;
    const parsed = caught(() => dialect.language.parse(body, dialect.configured), ThrownVecLanguagesSyntaxError);
    if (parsed instanceof ThrownVecLanguagesSyntaxError) {
      const errors = parsed.error;
      this.timing.add(this.timing.parseAt, started);
      const all = errors.all();
      const vec = pinned(new Vec<Pinned<LintMessage>>());
      vec.reserve(all.length);
      for (const item of all) {
        const base = pinned(tooDeep());
        vec.push(
          new LintMessage(
            base.ruleId,
            base.severity,
            concat(letters("Parsing error: "), item.message.bytes()),
            base.messageId,
            item.line,
            item.column,
            base.end,
            base.isFatal,
            base.claim,
            base.fix,
            base.suggestions.moved(),
            base.suppressions.moved(),
            base.commentsApplyAt,
            base.notNumbers,
            base.details,
            base.constantHelp,
            base.reported,
          ),
        );
      }
      return new LintResult(
        /* messages */ vec.moved(),
        /* suppressed */ new Vec<Pinned<LintMessage>>(),
        /* skippedRules */ new Vec<Bytes>(),
        /* handedBack */ null,
        /* needsAnotherLinter */ false,
        /* thrown */ null,
        /* lineStarts */ null,
        /* runKeys */ new Vec<[u64, Wide]>(),
        /* toleratedErrors */ 0,
      );
    }
    this.timing.add(this.timing.parseAt, started);
    const inLanguage = dialect.language.lineBreaks();
    const how = pinned(
      new How(
        /* again */ null,
        fixes,
        physicalPathLen,
        /* script */ null,
        /* isLaterScript */ false,
        [body, parsed, inLanguage],
        /* rules */ whichDefault(),
        /* isFixed */ false,
      ),
    );
    const verifyAs = pinned(this.verifyAs(path, body, config, how));
    // The language parsed the text without the byte order mark, so shift the fixes by its length.
    const mark = (text.length - body.length) >>> 0;
    if (mark > 0) {
      verifyAs.lineStarts = null;
      const all = verifyAs.messages.all();
      const lintMessages = verifyAs.suppressed.all();
      for (const message of all) {
        const suggestions = message.suggestions.all();
        const fix = message.fix;
        const count = bitOf(fix !== null);
        for (let i = 0; i < count; i++) {
          const fix2 = fix!;
          fix2.span = fix2.span.withStart((fix2.span.start + mark) >>> 0);
          fix2.span = fix2.span.withEnd((fix2.span.end + mark) >>> 0);
        }
        for (const suggestion of suggestions) {
          const fix = suggestion.fix;
          fix.span = fix.span.withStart((fix.span.start + mark) >>> 0);
          fix.span = fix.span.withEnd((fix.span.end + mark) >>> 0);
        }
      }
      for (const message of lintMessages) {
        const suggestions = message.suggestions.all();
        const fix = message.fix;
        const count = bitOf(fix !== null);
        for (let i = 0; i < count; i++) {
          const fix2 = fix!;
          fix2.span = fix2.span.withStart((fix2.span.start + mark) >>> 0);
          fix2.span = fix2.span.withEnd((fix2.span.end + mark) >>> 0);
        }
        for (const suggestion of suggestions) {
          const fix = suggestion.fix;
          fix.span = fix.span.withStart((fix.span.start + mark) >>> 0);
          fix.span = fix.span.withEnd((fix.span.end + mark) >>> 0);
        }
      }
    }
    return verifyAs.moved();
  }

  /**
   * Like `verify`, for a script in the file at `path`, in the language `kind`. Only the rules that `filter`
   * accepts run.
   */
  verifyScript(
    this: Pinned<Context>,
    path: Bytes,
    text: Bytes,
    config: Pinned<ResolvedConfig>,
    given: [ScriptKind, boolean],
    filter: (a: RuleId, b: Severity) => boolean,
  ): LintResult {
    const [kind, isLaterScript] = given;
    const how = pinned(
      new How(
        /* again */ null,
        Fixes.IfRead,
        /* physicalPathLen */ null,
        /* script */ [kind, filter],
        isLaterScript,
        /* inLanguage */ null,
        /* rules */ whichDefault(),
        /* isFixed */ false,
      ),
    );
    return this.verifyAs(path, text, config, how);
  }

  /** Lints a file again. `modules` lists the files that need it once every file has been linted. */
  lintAgain(this: Pinned<Context>, result: Pinned<FileResult>): void {
    const linted2 = result.linted;
    if (linted2 === null) return;
    const config = linted2.config;
    const path = pinned(fromNative(result.path.bytes()));
    const text2 = result.text;
    result.text = null;
    let text: Pinned<Buf>;
    if (text2 !== null) {
      text = text2;
    } else {
      try {
        text = read(this.only, path.bytes());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownFatal(concat(letters("Cannot read "), path.bytes(), letters(": "), describe(e.error).bytes()));
      }
    }
    // Type errors don't come from a rule, so the second pass can't carry them over. No comment disables them either.
    const all = result.messages.taken().all();
    const yes = pinned(new Vec<Pinned<LintMessage>>());
    const no = pinned(new Vec<Pinned<LintMessage>>());
    for (const item of all) {
      if (isTypeError(item)) yes.push(item);
      else no.push(item);
    }
    const x = pinned(result.suppressed.taken());
    const x2 = pinned(result.runKeys.taken());
    const previous = pinned(
      new LintResult(
        /* messages */ no.moved(),
        /* suppressed */ x.moved(),
        /* skippedRules */ new Vec<Bytes>(),
        /* handedBack */ null,
        /* needsAnotherLinter */ false,
        /* thrown */ null,
        /* lineStarts */ null,
        /* runKeys */ x2.moved(),
        /* toleratedErrors */ 0,
      ),
    );
    const again = new Again(previous, result.hadTypes);
    const how = pinned(
      new How(
        again,
        Fixes.IfRead,
        /* physicalPathLen */ null,
        /* script */ null,
        /* isLaterScript */ false,
        /* inLanguage */ null,
        /* rules */ whichDefault(),
        /* isFixed */ false,
      ),
    );
    const framework2 = frameworkOf(path.bytes());
    const framework = framework2 !== null && config.language.isOxlint ? framework2 : null;
    // Its scripts are linted one by one, so all the rules run again.
    const linted =
      framework !== null
        ? pinned(this.verifyScripts(framework, path.bytes(), text.bytes(), config))
        : pinned(this.verifyAs(path.bytes(), text.bytes(), config, how));
    if (yes.length !== 0) {
      linted.messages.add(yes.all());
      LintMessage.sort(linted.messages.all());
    }
    const { hadTypes, isFixed: wasFixed, fixes, fixedText } = result;
    result.fixedText = null as Pinned<Buf> | null;
    const displayPath = pinned(result.path.taken());
    // The other files' exports are known now, so all the rules can run on the fixed text. Its types are gone.
    let left = linted.messages.all();
    const isFixedNow = this.fixesFile(path.bytes()) && !hadTypes;
    let x4 = isFixedNow;
    if (x4) {
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (item.fix === null) continue;
        if (this.shouldFix(item)) {
          found = true;
          break;
        }
      }
      x4 = found;
    }
    let fileResult: Pinned<FileResult>;
    if (x4) {
      const verify = (text: Bytes, isFixed: boolean): Pinned<LintResult> => {
        if (framework !== null) return this.verifyScripts(framework, path.bytes(), text, config);
        return this.verifyPass(path.bytes(), text, config, isFixed);
      };
      fileResult = this.verifyTextBy(displayPath, path.bytes(), [text, wasFixed], config, given => {}, verify);
    } else {
      fileResult = this.result(displayPath, linted, text, wasFixed, config);
    }
    result.become(fileResult);
    const old = result.fixedText;
    result.fixedText = null as Pinned<Buf> | null;
    result.fixedText = old ?? fixedText;
    result.fixes += fixes;
    result.hadTypes = hadTypes;
  }

  /**
   * Parses `text` as the file at `path` on the calling thread, and calls `then` with the file. `then` gets `null` if the
   * code is nested too deeply.
   */
  parse(
    this: Pinned<Context>,
    path: Bytes,
    text: Bytes,
    config: Pinned<ResolvedConfig>,
    asWhat: Pinned<How>,
    then: (a: File | null) => void,
  ): void {
    const started = this.timing.now();
    const session = this.memory;
    const how = config.language.parseOptions(path);
    let scriptKind: ScriptKind | null;
    let text2: Bytes;
    if (asWhat.inLanguage !== null) {
      scriptKind = ScriptKind.Js;
      text2 = NOTHING;
    } else {
      const script: [ScriptKind, (a: RuleId, b: Severity) => boolean] | null = asWhat.script;
      scriptKind = script !== null ? script[0] : how.scriptKind;
      text2 = text;
    }
    withSummary(
      how.dialect,
      [true, session],
      path,
      scriptKind,
      text2,
      this.atoms.forCurrentThread(),
      how.experimentalDecorators,
      how.everyFileIsAModule,
      (hir, atoms) => {
        const bindOptions = new BindOptions(
          /* emitStandardClassFields */ true,
          /* beforeEs2020 */ false,
          /* beforeEs2017 */ false,
          /* runtime */ null,
        );
        using recycled = pinned(Recycled.forCurrentThread());
        const bound = bindForLintIn(hir, bindOptions, atoms, recycled);
        this.timing.add(this.timing.parseAt, started);
        if (hir.mentioned.length === 0) {
          if (this.timing.isOn) {
            const old: u64 = Relaxed.add(this.timing.withoutFilterAt, 0, 1n);
          }
        }
        if (hir.ranOutOfStack || bound.ranOutOfStack) {
          then(null);
          return;
        }
        const file = newFile(path, hir, bound, atoms, config.language, null);
        const asWhatInLanguage = asWhat.inLanguage;
        const file2: File =
          asWhatInLanguage !== null ? inLanguage(file, asWhatInLanguage[0], asWhatInLanguage[1], asWhatInLanguage[2]) : file;
        setModules(file2, new LintGraphGraphAsModules(this.modules));
        // Given the component's file name, the formatter would print one of its scripts as a component.
        if (asWhat.script === null) setFormatter(file2, this.formatter, asWhat.physicalPathLen);
        const inferred = this.inferred;
        if (inferred !== null) setInferredGlobals(file2, new InferredAsInferredGlobals(inferred));
        setLaterScript(file2, asWhat.isLaterScript);
        then(file2);
        return;
      },
    );
  }

  /** `ParseAgain` for the file at `path`. */
  parseAgain(this: Pinned<Context>, path: Bytes, text: Bytes, config: Pinned<ResolvedConfig>, then: (a: File) => void): void {
    this.parseAgainAs(path, text, config, How.default(), then);
  }

  parseAgainAs(
    this: Pinned<Context>,
    path: Bytes,
    text: Bytes,
    config: Pinned<ResolvedConfig>,
    asWhat: Pinned<How>,
    then: (a: File) => void,
  ): void {
    "use inline";
    this.parse(path, text, config, asWhat, file => {
      if (file !== null) {
        then(file);
        return;
      }
    });
  }

  verifyAs(this: Pinned<Context>, path: Bytes, text: Bytes, config: Pinned<ResolvedConfig>, asWhat: Pinned<How>): LintResult {
    const parseAgain = (then: (a: File) => void): void => {
      this.parseAgainAs(path, text, config, asWhat, then);
    };
    let result: Pinned<LintResult> = LintResult.default();
    this.parse(path, text, config, asWhat, (file): void => {
      result =
        file !== null
          ? this.verifyParsed(file, config, asWhat, parseAgain)
          : new LintResult(
              /* messages */ vecOf<Pinned<LintMessage>>([tooDeep()]),
              /* suppressed */ new Vec<Pinned<LintMessage>>(),
              /* skippedRules */ new Vec<Bytes>(),
              /* handedBack */ null,
              /* needsAnotherLinter */ false,
              /* thrown */ null,
              /* lineStarts */ null,
              /* runKeys */ new Vec<[u64, Wide]>(),
              /* toleratedErrors */ 0,
            );
    });
    return result.moved();
  }

  verifyParsed(
    this: Pinned<Context>,
    file: File,
    config: Pinned<ResolvedConfig>,
    asWhat: Pinned<How>,
    parseAgain: (a: (a: File) => void) => void,
  ): LintResult {
    const parsed = this.timing.now();
    // This is a processor's block that may be misread. Don't lint it. The caller decides what to do with it.
    if (asWhat.physicalPathLen !== null && mayBeMisread(file))
      return new LintResult(
        /* messages */ new Vec<Pinned<LintMessage>>(),
        /* suppressed */ new Vec<Pinned<LintMessage>>(),
        /* skippedRules */ new Vec<Bytes>(),
        /* handedBack */ null,
        /* needsAnotherLinter */ true,
        /* thrown */ null,
        /* lineStarts */ null,
        /* runKeys */ new Vec<[u64, Wide]>(),
        /* toleratedErrors */ 0,
      );
    const options = this.lintOptions();
    // Help on demand lints the text a second time. That only works for a file that's linted in one piece.
    const isWhole = asWhat.script === null && asWhat.physicalPathLen === null;
    const isForHelp = asWhat.rules.kind === WhichKind.WithHelp;
    const defersHelp = this.helpOnDemand && isWhole && !isForHelp;
    const again = asWhat.again;
    const fixes = asWhat.fixes;
    let wantsFixes: boolean;
    switch (fixes) {
      case Fixes.IfRead:
        wantsFixes = options.wantsFixes;
        break;
      case Fixes.ForProcessor:
        wantsFixes = true;
        break;
      default:
        wantsFixes = false;
        break;
    }
    const disablesFixes = asWhat.fixes === Fixes.Disabled;
    const wantsFixTexts = options.wantsFixTexts || asWhat.physicalPathLen !== null;
    const wantsHelp = options.wantsHelp && !defersHelp;
    const wantsMessages = options.wantsMessages || asWhat.physicalPathLen !== null;
    const wantsPositions = options.wantsPositions || asWhat.physicalPathLen !== null;
    const jsPlugins = options.jsPlugins;
    const host = jsPlugins !== null && !isForHelp ? jsPlugins : null;
    const physicalPathLen = asWhat.physicalPathLen;
    const rules = asWhat.rules;
    const script = asWhat.script;
    let ruleFilter: ((a: RuleId, b: Severity) => boolean) | null;
    if (rules.kind === WhichKind.None) {
      // A block's messages are handed to its processor, so they have to be complete.
      // JavaScript rules have no help, so there's no reason to run them again.
      ruleFilter = noRule;
    } else if (script !== null) {
      ruleFilter = script[1];
    } else if (rules.kind === WhichKind.WithHelp && script === null) {
      ruleFilter = rules.value;
    } else {
      ruleFilter = options.ruleFilter;
    }
    const options2 = pinned(
      new LintOptions(
        options.allowInlineConfig,
        options.reportUnusedDisableDirectives,
        wantsFixes,
        disablesFixes,
        wantsFixTexts,
        wantsHelp,
        wantsMessages,
        wantsPositions,
        options.wantsSuppressions,
        ruleFilter,
        /* jsPlugins */ host,
        parseAgain,
        again,
        physicalPathLen,
        options.respectsEslintComments,
      ),
    );
    const result = pinned(this.linter.lint(file, config, options2));
    if (config.language.isOxlint) unusedDirectivesAsOxlint(result, asWhat.script !== null);
    this.promoteSuggestions(result);
    if (isWhole) this.countRedeclarations(file, result, asWhat.isFixed);
    // Fixes change the text, so these line starts wouldn't match the final one.
    if (this.keepsText && isWhole && !this.fixes()) {
      const lineStarts = knownLineStarts(file);
      result.lineStarts = lineStarts !== null ? vecCopied(lineStarts) : null;
    }
    this.timing.add(this.timing.rulesAt, parsed);
    return result.moved();
  }

  /** ESLint's `verifyText`. `path` is the path to print. `pathToVerify` is the path the file is linted as. */
  verifyText(
    this: Pinned<Context>,
    path: Pinned<Buf>,
    pathToVerify: Bytes,
    text: Pinned<Buf>,
    config: Pinned<ResolvedConfig>,
    onCircularFixes: (a: Bytes) => void,
  ): FileResult {
    return this.verifyTextBy(path, pathToVerify, [text, false], config, onCircularFixes, (text, isFixed) =>
      this.verifyPass(pathToVerify, text, config, isFixed),
    );
  }

  /**
   * Like `verifyText`, but the caller supplies `verify`, which lints a text and is told whether the fixes
   * being tried now produced that text. `wasFixed` is true if `text` isn't the file's content but the output of
   * earlier fixes. It then has to be written even if the fixes tried now are reverted.
   */
  verifyTextBy(
    this: Pinned<Context>,
    path: Pinned<Buf>,
    pathToVerify: Bytes,
    given: [Pinned<Buf>, boolean],
    config: Pinned<ResolvedConfig>,
    onCircularFixes: (a: Bytes) => void,
    verify: (a: Bytes, b: boolean) => Pinned<LintResult>,
  ): FileResult {
    const [text, wasFixed] = given;
    const fixesFile = this.fixesFile(pathToVerify);
    let result: Pinned<LintResult>;
    let text2: Pinned<Buf>;
    let isFixed: boolean;
    let fixes: usize;
    if (!fixesFile) {
      result = verify(text.bytes(), false);
      text2 = text;
      isFixed = false;
      fixes = 0;
    } else {
      if (fixesFile && config.language.isOxlint) {
        const verify2 = verify(text.bytes(), false);
        const messages = pinned(verify2.messages.taken());
        orderFixesAsOxlint(messages.all());
        const fixed = applyFixes(text.bytes(), messages, message => this.shouldFix(message));
        if (fixed.isFixed && !this.parses(pathToVerify, fixed.output.bytes(), config)) {
          this.noteBrokenFixes(pathToVerify, fixed.applied);
          return this.result(path, verify(text.bytes(), false), text, wasFixed, config);
        }
        verify2.messages.become(fixed.remaining);
        // They're sorted by location now, so put them back in reported order.
        sortSliceByKey(verify2.messages.all(), it => it.reported, u32Cmp);
        const isFixed = fixed.isFixed || wasFixed;
        const result = pinned(this.result(path, verify2, text, isFixed, config));
        result.fixedText = fixed.isFixed ? fixed.output : null;
        result.fixes = fixed.count;
        return result.moved();
      }
      const report = verifyAndFix(text.bytes(), message => this.shouldFix(message), verify);
      if (report.isCircular) onCircularFixes(pathToVerify);
      const rules = report.brokenBy;
      if (rules !== null) this.noteBrokenFixes(pathToVerify, rules);
      result = report.result;
      text2 = report.output;
      isFixed = report.isFixed;
      fixes = report.fixes;
    }
    const pathResult = pinned(this.result(path, result, text2, isFixed || wasFixed, config));
    pathResult.fixes = fixes;
    return pathResult.moved();
  }

  result(
    this: Pinned<Context>,
    path: Pinned<Buf>,
    result: Pinned<LintResult>,
    text: Pinned<Buf>,
    isFixed: boolean,
    config: Pinned<ResolvedConfig>,
  ): FileResult {
    const counts = pinned(Counts.of(result.messages.all()));
    const isReported = result.messages.length !== 0 || result.suppressed.length !== 0;
    if (config.mayHandBack && text.length < HEAVY) this.jsPlugins.reportRealmNeed(u64(text.length), result.handedBack !== null);
    const reason = result.handedBack;
    if (reason !== null) {
      using all = this.handedBack.lock();
      const reasons = all.unsynchronizedValue.all();
      let entry: One<[Reason, usize]> | null = null;
      for (let i = 0; i < reasons.length; i++) {
        if (reasons[i][0] === reason) {
          entry = oneOf(reasons, i);
          break;
        }
      }
      if (entry !== null) entry[0] = [entry[0][0], entry[0][1] + 1];
      else all.unsynchronizedValue.push([reason, 1]);
    }
    if (result.skippedRules.length !== 0) {
      const all = this.skippedInComments.lock();
      try {
        for (const rule of result.skippedRules.all()) {
          if (!all.unsynchronizedValue.all().some(other => isSame(other, rule))) all.unsynchronizedValue.push(rule);
        }
      } finally {
        all.drop();
      }
    }
    const lineStarts = result.lineStarts;
    return new FileResult(
      path.moved(),
      result.messages.moved(),
      result.suppressed.moved(),
      result.thrown,
      /* hadTypes */ false,
      counts.copy(),
      isFixed || (this.keepsText && isReported) ? text : null,
      lineStarts !== null && !isFixed && isReported ? lineStarts : null,
      result.runKeys.moved(),
      isFixed,
      /* fixes */ 0,
      /* fixedText */ null,
      new DriverResultsLinted(config, !isFixed && counts.errors + counts.warnings > 0),
      /* deprecated */ null,
    );
  }

  /** ESLint's `lintFile`. `null` if there's nothing to report about the file. */
  lintFile(this: Pinned<Context>, target: Pinned<Target>, onCircularFixes: (a: Bytes) => void): Pinned<FileResult> | null {
    const status = target.status;
    if (status.kind !== StatusKind.Matched) {
      // oxlint silently skips such a file.
      const warns = this.options.warnIgnored && target.loaded.flavor !== Flavor.Oxlint;
      const flavor = target.loaded.flavor;
      return warns ? this.ignored(target.path.bytes(), target.status, flavor) : null;
    }
    const config = status.value;
    const started = this.timing.now();
    const room = roomForText ?? NOTHING;
    roomForText = null;
    const text2 = caught((): Pinned<Buf> => read(this.only, target.path.bytes(), room), ThrownSysErrorError);
    if (text2 instanceof ThrownSysErrorError) {
      if (text2 instanceof ThrownSysErrorError) {
        const error = text2.error;
        const flavor = target.loaded.flavor;
        if (flavor === Flavor.Oxlint || flavor === Flavor.BuiltIn) {
          // The file was deleted after it was found. oxlint skips missing files.
          if (kind(target.path.bytes()) === null) return null;
          const number = ` (os error ${error.errno})`;
          const printed = pinned(concat(error.msg() ?? letters("unknown error"), bytesNear(number)));
          const displayPath = pinned(toNative(target.path.clone()));
          const belongsToFile = target.loaded.flavor !== Flavor.Oxlint;
          return FileResult.unopened(displayPath, printed.bytes(), belongsToFile);
        }
      }
      if (!(text2 instanceof ThrownSysErrorError)) unreachable();
      const error = text2.error;
      throw new ThrownFatal(concat(letters("Cannot read "), target.path.bytes(), letters(": "), describe(error).bytes()));
    }
    const text = text2;
    this.timing.add(this.timing.readAt, started);
    const displayPath = pinned(toNative(target.path.clone()));
    const framework = target.framework();
    if (framework !== null)
      return this.verifyTextBy(
        displayPath,
        target.path.bytes(),
        [text, false],
        config,
        onCircularFixes,
        (text: Bytes, given: boolean): Pinned<LintResult> => this.verifyScripts(framework, target.path.bytes(), text, config),
      );
    // With another parser, whether the file can be parsed here is only known once it's read.
    if (target.route() !== Route.Native || config.language.parser === Parser.Other)
      return this.verifyProcessedText(target.loaded, displayPath, target.path.bytes(), text, config, onCircularFixes);
    const result = pinned(this.verifyText(displayPath, target.path.bytes(), text, config, onCircularFixes));
    if (config.jsRules.length !== 0 || this.fixesFile(target.path.bytes()) || text.room.length > 0x400000) return result;
    if (result.text === text) result.text = pinned(text.clone());
    roomForText = text.room.length > room.length ? text.room : room;
    return result;
  }
}

/** Where the last file was read to, if nothing refers to it any more */
let roomForText: PerThread<Bytes | null> = null;

/** Selects the fixes and suggestions that the built-in rules produce. */
export const enum Fixes {
  /** The ones the run reads. */
  IfRead,
  /** All of them, because they're passed to a processor. */
  ForProcessor,
  /** ESLint's `disableFixes`: none, and JavaScript rules aren't asked for any either. */
  Disabled,
}

function whichDefault(): Which {
  return { kind: WhichKind.All };
}

/** Selects the rules to run. */
const enum WhichKind {
  /** The config's rules. */
  All,
  /** None. The caller only wants to know whether the text parses. */
  None,
  /** `Context.withHelp` */
  WithHelp,
}
type Which =
  | { readonly kind: WhichKind.All }
  | { readonly kind: WhichKind.None }
  | { readonly kind: WhichKind.WithHelp; readonly value: (a: RuleId, b: Severity) => boolean };

/** Overrides for linting a text differently from a plain file. */
class How implements Value {
  constructor(
    /** See `LintOptions.again`. */
    readonly again: Again | null,
    readonly fixes: Fixes,
    /** See `LintOptions.physicalPathLen`. */
    public physicalPathLen: usize | null,
    /** Set if it's a script inside a file: its language, and which rules run. */
    readonly script: [ScriptKind, (a: RuleId, b: Severity) => boolean] | null,
    /** `File.isLaterScript` */
    readonly isLaterScript: boolean,
    /** Set if the file isn't JavaScript: the arguments of `File.inLanguage`. */
    readonly inLanguage: [Bytes, Parsed, LineBreaks] | null,
    readonly rules: Which,
    /** True if the text is the output of a fix pass. */
    readonly isFixed: boolean,
  ) {}

  static default(): Pinned<How> {
    "use inline";
    return new How(
      /* again */ null,
      Fixes.IfRead,
      /* physicalPathLen */ null,
      /* script */ null,
      /* isLaterScript */ false,
      /* inLanguage */ null,
      /* rules */ whichDefault(),
      /* isFixed */ false,
    );
  }
}

function onlyErrors(given: RuleId, severity: Severity): boolean {
  return severity === Severity.Error;
}

function noRule(given: RuleId, given2: Severity): boolean {
  return false;
}

/**
 * Treats the removal of a disable comment that disables nothing the way oxlint does. In a script in a `.vue`, `.astro`
 * or `.svelte` file, `--fix` and the two other flags all remove it. In any other file it's never removed.
 */
export function unusedDirectivesAsOxlint(result: Pinned<LintResult>, isScript: boolean): void {
  for (const message of result.messages.all()) {
    if (message.ruleId !== null) continue;
    if (isScript) message.fix = message.suggestions.length > 0 ? message.suggestions.room[0].fix.clone() : null;
    else message.suggestions.length = 0;
  }
}

/**
 * Takes the messages in the order oxlint reports them, and sorts them like its `Fixer::fix` does if one has a fix: by
 * the fix's range, with messages without a fix first. oxlint applies the fixes in that order and prints the remaining
 * messages in it.
 *
 * oxlint's sort isn't stable, which shows from 33 messages up: messages without a fix don't keep their order. Here
 * they do.
 */
export function orderFixesAsOxlint(messages: Lasting<Pinned<LintMessage>[]>): void {
  if (messages.every(x => x.fix === null)) return;
  sortSliceByKey(
    messages,
    (it: Pinned<LintMessage>): [u32, u32] => {
      const fix = it.fix;
      return fix !== null ? [fix.span.start, fix.span.end] : [0, 0];
    },
    u32AndU32CmpOrd2,
  );
  const count = messages.length;
  for (let i = 0; i < count; i++) {
    const reported = 1 + i;
    messages[i].reported = reported;
  }
}

function tooDeep(): LintMessage {
  "use inline";
  return new LintMessage(
    /* ruleId */ null,
    Severity.Error,
    /* message */ Buf.ofText("Parsing error: The code is nested too deeply."),
    /* messageId */ null,
    /* line */ 1,
    /* column */ 1,
    /* end */ null,
    /* isFatal */ true,
    /* claim */ null,
    /* fix */ null,
    /* suggestions */ new Records<Suggestion>(),
    new Vec<Suppression>(),
    /* commentsApplyAt */ null,
    NotNumbers.default(),
    /* details */ null,
    /* constantHelp */ null,
    /* reported */ 0,
  );
}

/** Nanoseconds since `started`, or 0 if time isn't measured. */
export function elapsed(started: Instant | null): u64 {
  "use inline";
  return started !== null ? new Wide(saturatingSubU64(nanoseconds(true), started), 0n).low : 0n;
}
