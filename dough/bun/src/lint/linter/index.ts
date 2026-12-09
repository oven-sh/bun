"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { allFrom, positionFrom } from "../../../rust/lists.ts";
import { boxed, defined } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, filled, partitionPoint, pinned, rotate, sortPart, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { addressOfElement, bitOf, catchUp, ch, letters, popcount64, subarray, u64 } from "dough";
import { rulesBuild, rulesMETAS, rulesPAIRS, rulesValidate } from "../../ahead.ts";
import { contains, immutableLastIndexOfChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u32Cmp } from "../../common/answers.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import { parsed, slice } from "../ast/index.ts";
import { type ContextClaim, type Diagnostic, Severity, severityCmp } from "../context.ts";
import type { Fix } from "../fix.ts";
import { type Reason, handedBack, setPackageModule } from "../formats.ts";
import { HEAVY } from "../js-plugin/engine.ts";
import { type Failure, type Host, type Report, type ThrownAt, ThrownAtKind, ThrownHostFailure } from "../js-plugin/host.ts";
import { Configured, type RulesRule } from "../js-plugin/rules.ts";
import { globalOf } from "../language.ts";
import { parseJsonLikeConfig, parseListConfig, parseStringConfig } from "./comment.ts";
import { changesOf } from "./config/eslint8.ts";
import { OxlintChanges, isMissingInOxlint, isOxlintRule, isRuleNotBuiltIn, oxlintChanges } from "./config/rc.ts";
import { type ConfigComment, Label } from "./directives.ts";
import { Directive, Input as LinterDisableInput, Kind, Parent, applyDisableDirectives } from "./disable.ts";
import { Input as LinterDisableOxlintInput, apply } from "./disable-oxlint.ts";
import { Instances, type InstancesInstance } from "./instances.ts";
import { EXPECTED_SEVERITY_OF, IS_NOT_A } from "./literals.ts";
import {
  DataKind,
  Details as LinterMessageDetails,
  LintMessage,
  Locator,
  NotNumbers,
  type RuleId,
  RuleIdKind,
  Suggestion,
  type Suppression,
  cloneRuleId,
  ruleIdEq,
  ruleIdToVec,
  writeJsString,
} from "./message.ts";
import { configComments, exportedInComments, ignoreConfigComments, sliceOfComment } from "./per-file.ts";
import { type Registry, missingRuleMessage, parseRuleId } from "./registry.ts";
import { type ConfiguredJsRule, type ConfiguredRule, Prepared, type ResolvedConfig, Skipped, Slot, severityOf } from "./resolved.ts";
import { deepMergeArrays, validate, validateJs, withDefaults, withJsDefaults } from "./schema/index.ts";
import { isEqual } from "./schema/validate.ts";
import { isFlow, parseErrorsAndStage, toleratedErrors as syntaxToleratedErrors } from "./syntax/index.ts";
import { copied24U64 } from "../members.ts";
import { Ran as LintOxlintOrderRan, inRunOrder, oxlintOrderOf } from "../oxlint-order.ts";
import { type Meta, type When, pluginPrefix } from "../rule.ts";
import { RULE_BITS_EMPTY, ruleBitsHas, ruleBitsInsert, ruleBitsIntersects } from "../rule-set.ts";
import {
  Enabled,
  type File,
  Listeners,
  type RuleEntry,
  type RuleInstance,
  eachBit,
  listening as runnerListening,
  run,
  runnerSorted,
} from "../runner.ts";
import { fileScope } from "../semantic/index.ts";
import { expectPositions, lineOf } from "../source.ts";
import type { Position, Span } from "../span.ts";
import { type Cow, CowKind, cowDeref2, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { DynAny } from "../../model/core/any.ts";
import { type Json, JsonKind } from "../../sema/json.ts";
import { Scrap } from "../../../rust/scraps.ts";

const IS_ALREADY_CONFIGURED: Bytes = letters(
  '" is already configured by another configuration comment in the preceding code. This configuration is ignored.',
);

const USE_A_CONFIG: Bytes = letters('". Use a config block with "files" to apply the rule only to supported files, or disable it.\n');

const HAS_NO_EFFECT: Bytes = letters("' has no effect because you have 'noInlineConfig' setting in your config.");

class VecArcRulesRulesAsAny extends DynAny {
  constructor(readonly it: Pinned<Vec<RuleInstance>>) {
    super();
  }
}

/** ESLint's `VerifyOptions`: the command line's linting options. */
export class LintOptions implements Value {
  constructor(
    /** `false` with `--no-inline-config`. Comments are then silently ignored. */
    public allowInlineConfig: boolean,
    /** `--report-unused-disable-directives-severity`, which overrides the config. */
    readonly reportUnusedDisableDirectives: Severity | null,
    /**
     * True if anything reads `LintMessage.fix` and `LintMessage.suggestions`. If not, built-in rules don't
     * produce any. A JavaScript rule's fix functions are still called, as in ESLint and oxlint, because they can have
     * visible side effects and can throw.
     */
    readonly wantsFixes: boolean,
    /** ESLint's `disableFixes`: no rule is asked for a fix or a suggestion. */
    readonly disablesFixes: boolean,
    /** True if anything reads their texts. If not, the texts are empty: see `Sink.dropsFixTexts`. */
    readonly wantsFixTexts: boolean,
    /** True if anything reads `LintMessage.help`. */
    readonly wantsHelp: boolean,
    /**
     * True if anything reads the `LintMessage.message` of built-in rules' reports, and `Suggestion.message`. If
     * not, they're empty.
     */
    readonly wantsMessages: boolean,
    /**
     * True if anything reads the messages' positions and order. If not, built-in rules' messages have no position,
     * unless something else needs it: a fix, or a comment in the file that disables rules.
     */
    readonly wantsPositions: boolean,
    /**
     * True if anything reads the contents of `LintMessage.suppressions`. If not, a message that comments suppress
     * has one entry instead of one per comment in effect: n disabling comments and n messages would make n² entries.
     */
    readonly wantsSuppressions: boolean,
    /** ESLint's `ruleFilter`: which of the enabled rules run. `--quiet` skips the ones that warn. */
    readonly ruleFilter: ((a: RuleId, b: Severity) => boolean) | null,
    /** Runs JavaScript plugins' rules. They're skipped if it's `null`. */
    readonly jsPlugins: Pinned<Host> | null,
    /** For [`Host.runOnBlock`](js_plugin::Host::run_on_block). */
    readonly parseAgain: ((a: (a: File) => void) => void) | null,
    /** The file is being linted a second time, only for the rules that look at several files. */
    readonly again: Again | null,
    /**
     * The length of the prefix of the file's path that is ESLint's `physicalFilename`, if that isn't the whole path.
     * In that case this is a block that a processor extracted from that file.
     */
    readonly physicalPathLen: usize | null,
    /**
     * `false` if `options.respectEslintDisableDirectives` in an `.oxlintrc.json` is `false`. Then only comments that
     * start with `oxlint` count.
     */
    readonly respectsEslintComments: boolean,
  ) {}
}

/**
 * See `LintOptions.again`. Only the rules with `Meta.needsModules` run. The
 * other rules' earlier reports are carried over, and the file's comments are applied to all of them.
 */
export class Again implements Value {
  constructor(
    /** The result of the first `Linter.lint` call. */
    readonly previous: Pinned<LintResult>,
    /** The file had types the first time. */
    readonly hadTypes: boolean,
  ) {}
}

/** The result of `Linter.lint`. */
export class LintResult implements Value {
  constructor(
    /** Sorted by position: see `LintOptions.wantsPositions`. */
    readonly messages: Inline<Pinned<Vec<Pinned<LintMessage>>>>,
    /** ESLint's `suppressedMessages`: the messages that `eslint-disable` comments hide. */
    readonly suppressed: Inline<Pinned<Vec<Pinned<LintMessage>>>>,
    /**
     * Rules that the file's comments mention and that belong to a plugin that's configured but not built in. They're
     * skipped.
     */
    readonly skippedRules: Inline<Pinned<Vec<Bytes>>>,
    /** Why a rule [handed the file back](File::hand_back) to its package's rule, which ran in its place. */
    public handedBack: Reason | null,
    /**
     * The file [may be misread](may_be_misread), or a comment in a non-JavaScript file turns on a rule that isn't for
     * its language, and the caller has another tool that can lint it. The rest of the result is empty.
     */
    readonly needsAnotherLinter: boolean,
    /**
     * ESLint throws this while linting the file, which ends the run with exit code 2. Either a rule rejects options
     * that its schema accepts (`Rule.validate`), or a JavaScript plugin's rule throws.
     * The rest of the result is then empty.
     */
    readonly thrown: Pinned<Buf> | null,
    /** `File.knownLineStarts`, for the caller to keep. */
    public lineStarts: Pinned<Vec<u32>> | null,
    /**
     * With an oxlint config that has a rule for which the file may be linted again: each rule message's position in
     * oxlint's run, indexed by `LintMessage.reported` minus 1.
     */
    readonly runKeys: Inline<Pinned<Vec<[u64, Wide]>>>,
    /**
     * Number of syntax errors in the file that didn't prevent linting. `verifyAndFix` reverts fixes that add one.
     * The code that applies fixes adds the `redeclarations` to it.
     */
    public toleratedErrors: usize,
  ) {}

  moved(): LintResult {
    return new LintResult(
      this.messages.moved(),
      this.suppressed.moved(),
      this.skippedRules.moved(),
      this.handedBack,
      this.needsAnotherLinter,
      this.thrown,
      this.lineStarts,
      this.runKeys.moved(),
      this.toleratedErrors,
    );
  }

  static default(): LintResult {
    "use inline";
    return new LintResult(
      /* messages */ new Vec<Pinned<LintMessage>>(),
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
}

let keptEnabled: PerThread<Pinned<Scrap<Enabled>> | null> = null;

/** `S` is its set of rules. */
export class Linter implements Value {
  constructor(
    readonly registry: Pinned<Registry>,
    /** Each `registry` rule's number in `S`. */
    readonly numbers: Pinned<Vec<u16>>,
    /** The instances that configs refer to by number. */
    readonly instances: Pinned<Instances>,
  ) {}

  /** `registry` holds rules of `S`. */
  static new(registry: Pinned<Registry>): Linter {
    const numbers = pinned(vecOf(filled<u16>(registry.all().length, 0xffff)));
    const all = rulesMETAS();
    let next = 0;
    for (let number = 0; number < all.length; number++) {
      const meta = all[number];
      const index: usize | null =
        meta !== null
          ? next < registry.rules.length && registry.rules.room[next].meta === meta
            ? next
            : registry.indexOfMeta(meta)
          : null;
      next = (index ?? next) + 1;
      if (index !== null) numbers.room[index] = number & 0xffff;
    }
    return new Linter(registry, numbers, Instances.new());
  }

  /** Builds the rule at `index` in the registry from `options`. */
  build(index: usize, options: Lasting<Json[]>): RuleInstance | null {
    "use inline";
    if (!(index < this.numbers.length)) return null;
    return rulesBuild(this.numbers.room[index], options);
  }

  /** `Rule.validate` for `entry`. */
  validate(entry: RuleEntry, options: Lasting<Json[]>): void {
    const index = this.registry.indexOf(entry);
    const number = index !== null ? (index < this.numbers.length ? this.numbers.room[index] : null) : null;
    if (number !== null) rulesValidate(number, options);
  }

  /** The error that `rule`, which is on, throws for its options. */
  optionsError(rule: Pinned<ConfiguredRule>): Bytes | null {
    const ask = (): Bytes | null => {
      let buf: Pinned<Buf> | null;
      try {
        this.validate(rule.entry, rule.options);
        buf = null;
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        buf = e.error;
      }
      if (buf === null) return null;
      return buf.bytes();
    };
    if (rule.optionsErrorAt[0] === undefined) {
      const turn = beginOnce(addressOfElement(rule.optionsErrorAt, 0));
      try {
        if (rule.optionsErrorAt[0] === undefined) {
          rule.optionsErrorAt[0] = undefined as Bytes | null | undefined;
          rule.optionsErrorAt[0] = ask();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return defined(rule.optionsErrorAt[0]);
  }

  /** `ResolvedConfig.prepared` */
  prepare(config: Pinned<ResolvedConfig>): Prepared {
    const on = copied24U64(RULE_BITS_EMPTY);
    const order = pinned(new Vec<[u16, Slot, RuleInstance]>());
    const typed = pinned(new Vec<Pinned<Meta>>());
    let optionsError: Bytes | null = null;
    const all = config.rules.all();
    for (let at = 0; at < all.length; at++) {
      const rule = all[at];
      const instance = this.instance(rule);
      if (instance === null) continue;
      const number = instance.number;
      ruleBitsInsert(on, number);
      const inOxlint = config.language.isOxlint ? oxlintOrderOf(rule.reportedAs) : LintOxlintOrderRan.unknown(rule.entry.meta.reports, 0);
      const slot: Slot = new Slot(at >>> 0, number, inOxlint, rule.severity);
      order.push([inOxlint.number, slot, instance]);
      if (rule.entry.meta.requiresTypes) typed.push(rule.entry.meta);
      if (optionsError === null) {
        const optionsError2 = this.optionsError(rule);
        optionsError = optionsError2 !== null ? kept(optionsError2) : null;
      }
    }
    sortPart(order.room, 0, order.length, (x, y) => {
      return orderOf(x[0], y[0]);
    });
    const slots = order.all();
    const rules = pinned(new Vec<RuleInstance>());
    rules.reserve(slots.length);
    for (const slot of slots) rules.push(slot[2]);
    const orderSlots = order.all();
    const numbers = pinned(new Vec<u16>());
    numbers.reserve(orderSlots.length);
    for (const orderSlot of orderSlots) numbers.push(orderSlot[1].number);
    const x: Lasting<u64[]> = on.slice();
    const x2 = pinned(Listeners.new(numbers.all()));
    const slots2 = order.all();
    const vec = pinned(new Vec<Slot>());
    vec.reserve(slots2.length);
    for (const item of slots2) vec.push(item[1]);
    const vecSlots = vec.all();
    const vecArcRulesRulesAsAny: DynAny = new VecArcRulesRulesAsAny(rules);
    const configuredRules = config.rules.all();
    return new Prepared(
      /* on */ x.slice(),
      /* order */ vecSlots,
      /* listeners */ x2.moved(),
      vecArcRulesRulesAsAny,
      /* optionsError */ optionsError,
      typed.all(),
      configuredRules.some(x => x.entry.meta.needsModules),
    );
  }

  /** `rule` built from its options. `null` if it's off. */
  instance(rule: Pinned<ConfiguredRule>): RuleInstance | null {
    if (rule.severity === Severity.Off) return null;
    const isSet = rule.instanceAt[0] !== null;
    catchUp();
    let at: InstancesInstance;
    if (isSet) {
      at = rule.instanceAt[0]!;
    } else {
      const index = this.registry.indexOf(rule.entry);
      if (index === null) return null;
      const make = (): RuleInstance | null => {
        return this.build(index, rule.options);
      };
      const at2 = this.instances.of(index, rule.options, make);
      if (at2 === null) return null;
      makeOnce(rule.instanceAt, 0, () => at2);
      catchUp();
      at = rule.instanceAt[0]!;
    }
    return this.instances.get(at);
  }

  /** ESLint's `Linter.verify`, starting after the file is parsed. `file` has to be created with `config.language`. */
  lint(file: File, config: Pinned<ResolvedConfig>, options: Pinned<LintOptions>): LintResult {
    const locator = Locator.new(file);
    const problems = pinned(new Vec<Pinned<LintMessage>>());
    let fatal: Pinned<Vec<Pinned<LintMessage>>>;
    let isOfParser: boolean;
    if (parsed(file) !== null) {
      // Its language already parsed it.
      fatal = new Vec<Pinned<LintMessage>>();
      isOfParser = false;
    } else {
      const errorsAndStage = parseErrorsAndStage(file);
      fatal = errorsAndStage[0];
      isOfParser = errorsAndStage[1];
    }
    if (fatal.length !== 0) {
      const isOxlint = file.language.isOxlint;
      if (isOxlint && isOfParser && isFlow(file)) return LintResult.default();
      // oxlint doesn't lint a file that oxc rejects. tsgolint parses the file on its own, and oxlint, which
      // hasn't seen the comments, passes on everything it reports. Bun does the same if the tree is complete,
      // i.e. the error is an early error.
      if (!isOxlint || file.types === null || file.hasParseErrors)
        return new LintResult(
          /* messages */ fatal.moved(),
          /* suppressed */ new Vec<Pinned<LintMessage>>(),
          /* skippedRules */ new Vec<Bytes>(),
          /* handedBack */ null,
          /* needsAnotherLinter */ false,
          /* thrown */ null,
          /* lineStarts */ null,
          /* runKeys */ new Vec<[u64, Wide]>(),
          /* toleratedErrors */ 0,
        );
      problems.add(fatal.all());
      fatal.length = 0;
    }
    const hasFatalError = problems.length !== 0;
    const errors = syntaxToleratedErrors(file);
    const result = pinned(
      new LintResult(
        /* messages */ new Vec<Pinned<LintMessage>>(),
        /* suppressed */ new Vec<Pinned<LintMessage>>(),
        /* skippedRules */ new Vec<Bytes>(),
        /* handedBack */ null,
        /* needsAnotherLinter */ false,
        /* thrown */ null,
        /* lineStarts */ null,
        /* runKeys */ new Vec<[u64, Wide]>(),
        errors,
      ),
    );
    const all = config.jsRules.all();
    const runningJs = pinned(new Records<RunningJs>());
    for (const item of all) {
      if (!(item.severity !== Severity.Off && !hasFatalError)) continue;
      runningJs.push(new RunningJs(item.severity, { kind: CowKind.Borrowed, value: item.configured }));
    }
    // oxlint treats everything except `eslint-disable` and the like as ordinary comments: `/* eslint eqeqeq: 0 */`,
    // `/* global a */`, `/* eslint-env node */`.
    const configuresInComments = !config.understandsOxlintComments;
    if (!options.allowInlineConfig || config.linter.noInlineConfig || !configuresInComments) ignoreConfigComments(file);
    const comments: Lasting<ConfigComment[]> = options.allowInlineConfig && !hasFatalError ? configComments(file) : [];
    const isUnderstood = (it: ConfigComment): boolean => {
      // ESLint treats `oxlint-disable` and the like as ordinary comments. With neither tool's config, both kinds
      // count.
      const hasOxlintPrefix = startsWithText(slice(file, it.labelSpan), "oxlint");
      if (config.understandsOxlintComments as boolean) return hasOxlintPrefix || options.respectsEslintComments;
      return config.hasEveryRule || (!hasOxlintPrefix && !it.isOxlintOnly);
    };
    makeOnce(config.preparedAt, 0, () => pinned(this.prepare(config)));
    const prepared = config.preparedAt[0]!;
    // True if only the config determines which rules run, and how. Then a rule that has nothing to listen for in
    // the file is skipped from the start.
    let holds: boolean = !hasFatalError && options.ruleFilter === null && options.again === null;
    if (holds) {
      let configHolds: boolean = config.linter.noInlineConfig || !configuresInComments;
      if (!configHolds) {
        const found = comments.some(item => {
          if (!isUnderstood(item)) return false;
          return item.label === Label.Rules;
        });
        configHolds = !found;
      }
      holds = configHolds;
    }
    const isPlain2 = holds;
    const listening: Pinned<Vec<u64>> | null = isPlain2 ? prepared.listeners.of(file) : null;
    let count: usize;
    if (listening !== null) {
      const all: Lasting<u64[]> = listening.all();
      let sum: usize = 0;
      for (const item of all) sum = sum + popcount64(item);
      count = sum;
    } else {
      count = prepared.order.length;
    }
    const any_ = prepared.rules;
    const made = any_ instanceof VecArcRulesRulesAsAny ? (any_ as VecArcRulesRulesAsAny).it : null;
    const ruless: Lasting<RuleInstance[]> = made !== null ? made.all() : [];
    // The rules that run, each with its index: into `prepared.order` if `isPlain`, otherwise into `running`.
    const running = pinned(new Records<Running>());
    const enabled = pinned((keptEnabled ??= pinned(new Scrap<Enabled>(true))).roomy(count));
    if (listening !== null) {
      const all: Lasting<u64[]> = listening.all();
      for (let word = 0; word < all.length; word++) {
        const bits = all[word];
        eachBit(bits, bit => {
          const orderIndex = 64 * word + bit;
          if (orderIndex < prepared.order.length && orderIndex < ruless.length) {
            const slot = prepared.order[orderIndex];
            const instance = ruless[orderIndex];
            enabled.push(new Enabled(instance, slot.severity, orderIndex >>> 0));
            return;
          }
        });
      }
    }
    running.reserve(isPlain2 ? 0 : count);
    const preparedOrder = prepared.order;
    const count2 = Math.min(preparedOrder.length, ruless.length);
    for (let i = 0; i < count2; i++) {
      const slot = preparedOrder[i];
      const instance = ruless[i];
      if (isPlain2) continue;
      const at = slot.at;
      if (at >= config.rules.length) continue;
      const rule = config.rules.room[at];
      if (!hasFatalError || rule.entry.meta.requiresTypes) {
        const { entry: x, severity: x2 } = rule;
        const inOxlint = slot.inOxlint;
        const ruleRef: RuleRef = { kind: RuleRefKind.Shared, value: instance };
        const optionsError = this.optionsError(rule);
        running.push(
          new Running(
            /* entry */ x,
            /* configured */ rule,
            /* severity */ x2,
            inOxlint,
            ruleRef,
            optionsError !== null ? { kind: CowKind.Borrowed, value: optionsError } : null,
          ),
        );
      }
    }
    const parents = pinned(new Records<Parent>());
    const disableDirectives = pinned(new Vec<Directive>());
    if (config.linter.noInlineConfig as boolean) {
      for (const comment of comments) {
        if (!isUnderstood(comment)) continue;
        const commentText = slice(file, comment.span);
        const eslint = config.language.eslint8;
        const message =
          eslint !== null
            ? pinned(eslint.noInlineConfigMessage(slice(file, comment.labelSpan), startsWithText(commentText, "/*")))
            : pinned(quoted([letters("'"), commentText, HAS_NO_EFFECT]));
        problems.push(locator.problem(comment.span, Severity.Warn, null, message));
      }
    } else if (comments.length !== 0 && configuresInComments) {
      const inline = pinned(
        new LinterInlineRulesRules(
          /* linter */ this,
          file,
          config,
          locator,
          problems,
          result.skippedRules,
          options.jsPlugins,
          /* configured */ new Vec<Named>(),
          /* byOtherName */ new Vec<Named>(),
        ),
      );
      for (const comment of comments) {
        if (!isUnderstood(comment)) continue;
        inline.withApply(comment, running, runningJs);
      }
      for (const comment of comments) {
        if (!isUnderstood(comment)) continue;
        inline.disableDirectives(comment, parents, disableDirectives);
      }
    }
    // Such a rule belongs to a package, or expects JavaScript that isn't there.
    const holds2 =
      parsed(file) !== null &&
      (running.all().some(x => x.severity !== Severity.Off && x.entry.meta.languages.length === 0) ||
        runningJs.length !== 0 ||
        result.skippedRules.length !== 0);
    if (holds2)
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
    const off = pinned(new Vec<RuleId>());
    if (config.hasEveryRule as boolean) {
      for (const rule of disableDirectives.all()) {
        const id = rule.rule;
        if (id === null) continue;
        if ((id as RuleId).kind === RuleIdKind.Js) {
          if (
            runningJs
              .all()
              .some(
                x =>
                  x.severity !== Severity.Off &&
                  ruleIdEq({ kind: RuleIdKind.Js, value: cowDeref2<Pinned<Configured>>(x.configured).rule }, id),
              )
          )
            continue;
        } else if (isPlain2) {
          const found = config.rules.all().some(item => {
            if (item.severity === Severity.Off) return false;
            return ruleIdEq({ kind: RuleIdKind.Known, value: item.reportedAs }, id);
          });
          if (found) continue;
        } else {
          const found = running.all().some(item => {
            if ((item.severity as Severity) === Severity.Off) return false;
            return ruleIdEq(item.ran().id(), id);
          });
          if (found) continue;
        }
        if (!off.all().some(other => ruleIdEq(other, id))) off.push(cloneRuleId(id));
      }
    }
    for (const id of config.missingRules.all()) {
      const ruleId: RuleId = { kind: RuleIdKind.Unknown, value: kept(id) };
      const message = pinned(missingRuleMessage(id));
      problems.push(
        new LintMessage(
          ruleId,
          Severity.Error,
          message.moved(),
          /* messageId */ null,
          /* line */ 1,
          /* column */ 1,
          /* end */ [1, 2],
          /* isFatal */ false,
          /* claim */ null,
          /* fix */ null,
          /* suggestions */ new Records<Suggestion>(),
          new Vec<Suppression>(),
          /* commentsApplyAt */ null,
          NotNumbers.default(),
          /* details */ null,
          /* constantHelp */ null,
          /* reported */ 0,
        ),
      );
    }
    // ESLint's `markExportedVariables`.
    for (const name of exportedInComments(file)) {
      const symbol = fileScope(file).getBytes(name);
      if (symbol !== null) symbol.markExported();
    }
    const understandsOxlintComments = (config.understandsOxlintComments as boolean) && !config.linter.noInlineConfig;
    const hasDirectives = understandsOxlintComments
      ? comments.some(x => {
          const label = x.label;
          return label === Label.Disable || label === Label.Enable || label === Label.DisableLine || label === Label.DisableNextLine;
        })
      : disableDirectives.length !== 0;
    // Used when the comments are applied.
    const rulesToIgnore = pinned(new Vec<RuleId>());
    // A comment for a rule that was skipped isn't called unused. oxlint does call it unused.
    const ignoresSkippedRules = !config.language.isOxlint;
    const filter = options.ruleFilter;
    if (filter !== null) {
      running.retain(it => {
        const id = it.ran().id();
        const runs = it.severity === Severity.Off || filter(id, it.severity);
        if (!runs && ignoresSkippedRules) rulesToIgnore.push(id);
        return runs;
      });
      runningJs.retain(it => {
        const id: RuleId = { kind: RuleIdKind.Js, value: cowDeref2<Pinned<Configured>>(it.configured).rule };
        const runs = filter(id, it.severity);
        if (!runs && ignoresSkippedRules) rulesToIgnore.push(id);
        return runs;
      });
    }
    // ESLint creates the rules that run, and one of them throws.
    let left = running.all();
    let optionsError: Bytes | null;
    if (isPlain2) {
      optionsError = prepared.optionsError;
    } else {
      let found: Bytes | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if ((item.severity as Severity) === Severity.Off) continue;
        const cow = item.optionsError;
        if (cow === null) continue;
        found = cowDeref_U8s(cow);
        break;
      }
      optionsError = found;
    }
    if (optionsError !== null) {
      const optionsError2 = optionsError as Bytes;
      return new LintResult(
        /* messages */ new Vec<Pinned<LintMessage>>(),
        /* suppressed */ new Vec<Pinned<LintMessage>>(),
        /* skippedRules */ new Vec<Bytes>(),
        /* handedBack */ null,
        /* needsAnotherLinter */ false,
        /* thrown */ concat(optionsError2, letters("\nOccurred while linting "), file.path),
        /* lineStarts */ null,
        /* runKeys */ new Vec<[u64, Wide]>(),
        /* toleratedErrors */ 0,
      );
    }
    // Rules that need types are skipped when there are none.
    const skipsTypedRules = file.types === null && ignoresSkippedRules;
    if (skipsTypedRules && isPlain2) {
      if (hasDirectives) {
        for (const item of prepared.typed) rulesToIgnore.push({ kind: RuleIdKind.Known, value: item });
      }
    } else if (skipsTypedRules && !(options.again !== null && options.again.hadTypes)) {
      for (const item of running.all()) {
        if (!((item.severity as Severity) !== Severity.Off && item.entry.meta.requiresTypes)) continue;
        rulesToIgnore.push({ kind: RuleIdKind.Known, value: item.entry.meta });
      }
    }
    if (options.jsPlugins === null) {
      for (const runningJ of runningJs.all()) {
        rulesToIgnore.push({ kind: RuleIdKind.Js, value: cowDeref2<Pinned<Configured>>(runningJ.configured).rule });
      }
    }
    const beforePrevious = problems.length;
    const again = options.again;
    if (again !== null) {
      running.retain(it => it.entry.meta.needsModules);
      const lintMessages = again.previous.messages.all();
      const againLintMessages = again.previous.suppressed.all();
      for (const lintMessage of lintMessages) {
        if (!(
          (lintMessage.messageId !== null || isThrownError(lintMessage)) &&
          !(lintMessage.ruleId !== null && lintMessage.ruleId.kind === RuleIdKind.Known && lintMessage.ruleId.value.needsModules)
        ))
          continue;
        const base = pinned(lintMessage.clone());
        problems.push(
          new LintMessage(
            base.ruleId,
            base.severity,
            base.message.moved(),
            base.messageId,
            base.line,
            base.column,
            base.end,
            base.isFatal,
            base.claim,
            base.fix,
            base.suggestions.moved(),
            new Vec<Suppression>(),
            base.commentsApplyAt,
            base.notNumbers,
            base.details,
            base.constantHelp,
            base.reported,
          ),
        );
      }
      for (const againLintMessage of againLintMessages) {
        if (!(
          (againLintMessage.messageId !== null || isThrownError(againLintMessage)) &&
          !(
            againLintMessage.ruleId !== null &&
            againLintMessage.ruleId.kind === RuleIdKind.Known &&
            (againLintMessage.ruleId.value.needsModules as boolean)
          )
        ))
          continue;
        const base = pinned(againLintMessage.clone());
        problems.push(
          new LintMessage(
            base.ruleId,
            base.severity,
            base.message.moved(),
            base.messageId,
            base.line,
            base.column,
            base.end,
            base.isFatal,
            base.claim,
            base.fix,
            base.suggestions.moved(),
            new Vec<Suppression>(),
            base.commentsApplyAt,
            base.notNumbers,
            base.details,
            base.constantHelp,
            base.reported,
          ),
        );
      }
    }
    const beforeJs = problems.length;
    const wantsFixes = options.wantsFixes && !options.disablesFixes;
    // These run first, because they can mark variables as used.
    const host = options.jsPlugins;
    const settings = config.jsSettingsOf(file);
    const optionsAgain = options.again;
    if (host !== null && settings !== null && optionsAgain === null && runningJs.length !== 0) {
      // There's no telling what a rule that doesn't run would have reported.
      runningJs.retain(it => {
        const hasAsked = host.hasAskedForTypes(cowDeref2<Pinned<Configured>>(it.configured).rule);
        if (hasAsked) rulesToIgnore.push({ kind: RuleIdKind.Js, value: cowDeref2<Pinned<Configured>>(it.configured).rule });
        return !hasAsked;
      });
      // Runs once more for each rule that asks for types.
      while (runningJs.length !== 0) {
        const runningJss = runningJs.all();
        const enabled = pinned(new Vec<Pinned<Configured>>());
        enabled.reserve(runningJss.length);
        for (const item of runningJss) enabled.push(cowDeref2<Pinned<Configured>>(item.configured));
        const result = caught(
          (): Pinned<Records<Report>> =>
            host.runOnBlock(file, settings, enabled.all(), !options.disablesFixes, options.physicalPathLen, options.parseAgain),
          ThrownHostFailure,
        );
        if (!(result instanceof ThrownHostFailure)) {
          const reports = result as Pinned<Records<Report>>;
          problems.reserve(reports.length);
          for (const report of reports.all()) {
            const at = report.rule;
            if (at < runningJs.length) {
              const rule = runningJs.room[at];
              problems.push(jsMessage(report, rule, wantsFixes));
            }
          }
        } else {
          const failure = result.error;
          const at: usize | null = failure.rule;
          if (
            at !== null &&
            at < runningJs.length &&
            host.asksForTypes(cowDeref2<Pinned<Configured>>(runningJs.room[at].configured).rule, failure.message.bytes())
          ) {
            const removed = pinned(runningJs.remove(at));
            rulesToIgnore.push({ kind: RuleIdKind.Js, value: cowDeref2<Pinned<Configured>>(removed.configured).rule });
            continue;
          }
          const rule: Pinned<RunningJs> | null = at !== null ? (at < runningJs.length ? runningJs.room[at] : null) : null;
          const problem = caught((): Pinned<LintMessage> => jsFailure(failure, rule, file.path, config), ThrownVecU8);
          if (!(problem instanceof ThrownVecU8)) {
            problems.push(problem);
          } else {
            const thrown = problem.error;
            return new LintResult(
              /* messages */ new Vec<Pinned<LintMessage>>(),
              /* suppressed */ new Vec<Pinned<LintMessage>>(),
              /* skippedRules */ new Vec<Bytes>(),
              /* handedBack */ null,
              /* needsAnotherLinter */ false,
              thrown,
              /* lineStarts */ null,
              /* runKeys */ new Vec<[u64, Wide]>(),
              /* toleratedErrors */ 0,
            );
          }
        }
        break;
      }
    }
    const module = config.packageModule;
    if (module !== null) setPackageModule(file, module);
    // A rule that has nothing to listen for in the file isn't started.
    if (!isPlain2) {
      const runnings = running.all();
      const count = runnings.length;
      for (let i = 0; i < count; i++) {
        const it = runnings[i];
        const rule = it.rule;
        const rules: RuleInstance = rule.kind === RuleRefKind.Shared ? rule.value : rule.value.value;
        enabled.push(new Enabled(rules, it.severity, i));
      }
      const on = copied24U64(RULE_BITS_EMPTY);
      for (const it of enabled.all()) {
        if (it.severity === Severity.Off) continue;
        const number = it.rule.number;
        ruleBitsInsert(on, number);
      }
      const onListening = runnerListening(file, on);
      const enableds = enabled.all();
      for (let i = 0; i < enableds.length; i++) {
        if (!ruleBitsHas(onListening, enableds[i].rule.number)) enableds[i] = enableds[i].withSeverity(Severity.Off);
      }
    }
    // See `Pairs`. If the rule without types has the higher severity, both report as usual, because dropping its
    // report would lower the severity.
    const pairs = rulesPAIRS();
    if (file.types !== null && file.language.isOxlint && (!isPlain2 || ruleBitsIntersects(prepared.on, pairs.withoutTypes))) {
      const paired = file.sink.paired;
      const enableds = enabled.all();
      for (let index = 0; index < enableds.length; index++) {
        const it = enableds[index];
        const number = it.rule.number;
        if (it.severity === Severity.Off || !ruleBitsHas(pairs.withoutTypes, number)) continue;
        const typed = pairs.typed[number];
        const enableds2 = enabled.all();
        const withTypes = positionFrom(0, enableds2.length, i => {
          const other = enableds2[i];
          return other.rule.number === typed && severityCmp(other.severity, it.severity) >= 0;
        });
        if (withTypes !== null) {
          const withTypes2 = withTypes & 0xffff;
          const result: [u16, u8, boolean] | null = paired.all().find(item => item[0] === withTypes2) ?? null;
          const known: u8 | null = result !== null ? result[1] : null;
          const pair = known ?? paired.length & 255;
          if (known === null) paired.push([withTypes2, pair, true]);
          paired.push([index & 0xffff, pair, false]);
        }
      }
    }
    const wantsPositions = options.wantsPositions || wantsFixes || hasDirectives;
    const jsReportCount = problems.length - beforeJs;
    const lintMessages = problems.all();
    const lintMessagesCount = lintMessages.length - beforeJs;
    for (let i = 0; i < lintMessagesCount; i++) {
      const reported = 1 + i;
      lintMessages[beforeJs + i].reported = reported;
    }
    file.sink.wantsHelp = options.wantsHelp;
    file.sink.dropsMessages = !options.wantsMessages;
    file.sink.dropsFixTexts = !options.wantsFixTexts;
    const ran = (index: usize): Ran | null => {
      if (!isPlain2) return index < running.length ? running.room[index].ran() : null;
      if (index >= enabled.length) return null;
      const at = enabled.room[index].place;
      if (at >= prepared.order.length) return null;
      const slot = prepared.order[at];
      const slotAt = slot.at;
      if (slotAt >= config.rules.length) return null;
      const rule = config.rules.room[slotAt];
      return new Ran(rule.entry, rule, slot.severity);
    };
    const diagnostics = pinned(run(file, enabled.all(), wantsFixes));
    const thrown = file.sink.thrown;
    file.sink.thrown = null;
    if (thrown !== null) {
      // Where the run ends, "error:" is printed in place of a plain `Error:`.
      const name = thrown.name;
      const errorText =
        name === "Error" && !file.language.isOxlint
          ? thrown.message
          : pinned(concat(bytesNear(name), letters(": "), thrown.message.bytes()));
      const ran2 = ran(thrown.rule);
      const id = ran2 !== null ? pinned(ruleIdToVec(ran2.id())) : pinned(new Buf());
      const at = thrown.at;
      const x: ThrownAt = at !== null ? { kind: ThrownAtKind.Line, value: lineOf(file, at) } : { kind: ThrownAtKind.Unknown };
      const thrownX = thrown.at;
      const error = new ThrownError(errorText.bytes(), x, thrownX !== null ? id.bytes() : null);
      const problem = caught((): Pinned<LintMessage> => error.outcome(file.path, config), ThrownVecU8);
      if (!(problem instanceof ThrownVecU8)) {
        diagnostics.retain((it: Pinned<Diagnostic>): boolean => it.rule !== thrown.rule);
        // oxlint stops at the first error, so a file has one at most. It's placed with the JavaScript
        // plugins' findings.
        if (!problems.all().some(x => isThrownError(x))) {
          problems.push(
            new LintMessage(
              problem.ruleId,
              problem.severity,
              problem.message.moved(),
              problem.messageId,
              problem.line,
              problem.column,
              problem.end,
              problem.isFatal,
              problem.claim,
              problem.fix,
              problem.suggestions.moved(),
              problem.suppressions.moved(),
              problem.commentsApplyAt,
              problem.notNumbers,
              problem.details,
              problem.constantHelp,
              /* reported */ jsReportCount + 1,
            ),
          );
        }
      } else {
        const thrown = problem.error;
        return new LintResult(
          /* messages */ new Vec<Pinned<LintMessage>>(),
          /* suppressed */ new Vec<Pinned<LintMessage>>(),
          /* skippedRules */ new Vec<Bytes>(),
          /* handedBack */ null,
          /* needsAnotherLinter */ false,
          thrown,
          /* lineStarts */ null,
          /* runKeys */ new Vec<[u64, Wide]>(),
          /* toleratedErrors */ 0,
        );
      }
    }
    problems.reserve(diagnostics.length);
    if (wantsPositions) expectPositions(file, diagnostics.length);
    // oxlint doesn't sort. It prints its rules' reports in the order it runs them.
    const followsRun = wantsPositions && file.language.isOxlint && diagnostics.length !== 0;
    // A file is linted again if a rule asked about other files.
    const wantsKeys = followsRun && prepared.needsModules && file.sink.hasRequestedModules;
    const about = (rule: u16): LintOxlintOrderRan | null => {
      const f = (rule: usize): LintOxlintOrderRan | null => {
        if (isPlain2) {
          if (rule >= enabled.length) return null;
          const orderIndex = enabled.room[rule].place;
          if (orderIndex >= prepared.order.length) return null;
          return prepared.order[orderIndex].inOxlint;
        }
        if (rule >= running.length) return null;
        return running.room[rule].inOxlint;
      };
      return f(rule);
    };
    let byRun: Pinned<Vec<u32>>;
    let runKeys: Pinned<Vec<[u64, Wide]>>;
    if (followsRun) {
      const runOrder = inRunOrder(file, diagnostics.all(), about, wantsKeys);
      byRun = runOrder[0];
      runKeys = runOrder[1];
    } else {
      byRun = new Vec<u32>();
      runKeys = new Vec<[u64, Wide]>();
    }
    const ruleReportCount = byRun.length;
    // The reports from the first time the file was linted. The new reports have to be merged into them.
    const again2 = options.again;
    const keysBefore: Lasting<[u64, Wide][]> = again2 !== null ? again2.previous.runKeys.all() : [];
    // Only the comments need them sorted by position. Without comments they're created in the order they're
    // printed.
    // Otherwise, each one's 1-based position in the printed order.
    const inRunOrder2 = followsRun && !hasDirectives;
    const ranks = pinned(vecOf<u32>(filled<u32>(inRunOrder2 ? 0 : byRun.length, 0)));
    const byRunAll = byRun.all();
    const byRunAllCount = byRunAll.length;
    for (let i = 0; i < byRunAllCount; i++) {
      const rank = 1 + i;
      const at = byRunAll[i];
      if (at < ranks.length) {
        const at2 = rank - 1;
        const key: [u64, Wide] | null = at2 < runKeys.length ? runKeys.room[at2] : null;
        const next =
          (rank +
            (key !== null
              ? partitionPoint(keysBefore, 0, keysBefore.length, (it: [u64, Wide]): boolean => {
                  const x = it[0];
                  const keyX = key[0];
                  const x2 = it[1];
                  const x3 = key[1];
                  return (orderOf(x, keyX) || (x2.isBelow(x3) ? -1 : bitOf(x3.isBelow(x2)))) <= 0;
                }) >>> 0
              : 0)) >>>
          0;
        ranks.room[at] = next;
      }
    }
    let order: Pinned<Vec<u32>>;
    if (diagnostics.length === 0) {
      order = new Vec<u32>();
    } else if (inRunOrder2) {
      order = byRun;
    } else if (wantsPositions) {
      const to = followsRun ? Math.max(enabled.length, running.length) : 0;
      const when = pinned(new Vec<When>());
      for (let item = 0; item < to; item++) {
        const f = (it: usize): When | null => {
          const f2 = (rule: usize): LintOxlintOrderRan | null => {
            if (isPlain2) {
              // When oxlint runs a rule, and with which kinds of node it calls it.
              if (rule >= enabled.length) return null;
              const orderIndex = enabled.room[rule].place;
              if (orderIndex >= prepared.order.length) return null;
              return prepared.order[orderIndex].inOxlint;
            }
            if (rule >= running.length) return null;
            return running.room[rule].inOxlint;
          };
          const ran = f2(it);
          if (ran === null) return null;
          return ran.when;
        };
        const f2 = f(item);
        if (f2 === null) break;
        when.push(f2);
      }
      order = runnerSorted(diagnostics.all(), when.all());
    } else {
      const end = diagnostics.length;
      const vec = pinned(new Vec<u32>());
      vec.reserve(end);
      for (let item = 0; item < end; item++) vec.push(item);
      order = vec;
    }
    // Renumbers the earlier reports to make room for the new ones. A JavaScript plugin's report has no key and
    // sorts after all of them, because those plugins run last and the rules that run again run first.
    const problemsLintMessages = problems.all();
    for (let i = beforePrevious; i < problemsLintMessages.length; i++) {
      const it = problemsLintMessages[i];
      if (it.reported !== 0 && it.reported !== 0xffffffff) {
        const at = it.reported - 1;
        let x: u32;
        if (at < keysBefore.length) {
          const key = keysBefore[at];
          x =
            partitionPoint(runKeys.room, 0, runKeys.length, (it: [u64, Wide]): boolean => {
              const x2 = it[0];
              const keyX = key[0];
              const x3 = it[1];
              const x4 = key[1];
              return (orderOf(x2, keyX) || (x3.isBelow(x4) ? -1 : bitOf(x4.isBelow(x3)))) < 0;
            }) >>> 0;
        } else {
          x = ruleReportCount;
        }
        it.reported = (it.reported + x) >>> 0;
      }
    }
    const optionalLocator: Locator | null = wantsPositions ? locator : null;
    // Caches `config::oxlintChanges` for the last rule and `messageId` that had a fix or a suggestion.
    let changes: [[u16, string] | null, OxlintChanges] = [null, OxlintChanges.default()];
    const orderAll = order.all();
    const orderAllCount = orderAll.length;
    for (let i = 0; i < orderAllCount; i++) {
      const step = 1 + i;
      const at = orderAll[i];
      if (at >= diagnostics.length) continue;
      const diagnostic = diagnostics.room[at];
      const rule: Ran | null = ran(diagnostic.rule);
      if (rule === null) continue;
      const details = diagnostic.details;
      const claim: ContextClaim | null = details !== null ? details.claim : null;
      const changesSomething = diagnostic.fix !== null || diagnostic.suggestions.length !== 0;
      const followsOxlint = changesSomething && file.language.isOxlint;
      const key: [u16, string] | null = [diagnostic.rule, diagnostic.messageId];
      if (followsOxlint) {
        const x = changes[0];
        if (!(x === null || key === null ? x === null && key === null : x[0] === key[0] && x[1] === key[1]))
          changes = [key, oxlintChanges(rule.reportedAs(), diagnostic.messageId)];
      }
      let reported: u32;
      if (inRunOrder2) {
        const at = step - 1;
        const key: [u64, Wide] | null = at < runKeys.length ? runKeys.room[at] : null;
        reported =
          (step +
            (key !== null
              ? partitionPoint(keysBefore, 0, keysBefore.length, (it: [u64, Wide]): boolean => {
                  const x = it[0];
                  const keyX = key[0];
                  const x2 = it[1];
                  const x3 = key[1];
                  return (orderOf(x, keyX) || (x2.isBelow(x3) ? -1 : bitOf(x3.isBelow(x2)))) <= 0;
                }) >>> 0
              : 0)) >>>
          0;
      } else {
        reported = at < ranks.length ? ranks.room[at] : 0;
      }
      const base = pinned(toMessage(diagnostic, rule.reportedAs(), optionalLocator));
      problems.push(
        new LintMessage(
          base.ruleId,
          base.severity,
          base.message.moved(),
          base.messageId,
          base.line,
          base.column,
          base.end,
          base.isFatal,
          claim,
          base.fix,
          base.suggestions.moved(),
          base.suppressions.moved(),
          base.commentsApplyAt,
          base.notNumbers,
          base.details,
          base.constantHelp,
          reported,
        ),
      );
      const last = problems.length - 1;
      if (!(problems.length > 0 && (changesSomething || rule.getName() !== null))) continue;
      const message = problems.room[last];
      if (rule.getName() !== null) message.ruleId = rule.id();
      if (followsOxlint) changeAsOxlint(message, changes[1]);
      if (changesSomething && file.language.eslint8 !== null) {
        const [fixes, suggests]: [boolean, boolean] = changesOf(rule.reportedAs());
        const old = message.fix;
        message.fix = null as Pinned<Fix> | null;
        message.fix = old !== null && fixes ? old : null;
        if (!suggests) message.suggestions.length = 0;
      }
    }
    // If the built-in rule can't handle a file the way the package's rule would, the package's rule runs on it.
    const reason = handedBack(file);
    if (reason !== null) {
      result.handedBack = reason as Reason | null;
      // Each with the id of the built-in rule it replaces, which is the id that comments use.
      const end = enabled.length;
      const back = pinned(new Vec<[Pinned<RunningJs>, RuleId]>());
      for (let item = 0; item < end; item++) {
        const it = ran(item);
        if (it === null) continue;
        if (!(it.entry.meta.handsBack && it.severity !== Severity.Off)) continue;
        const f = (it: Ran): [Pinned<RunningJs>, RuleId] | null => {
          const configured = it.configured;
          if (configured === null) return null;
          const orElse = configured.getOrElse();
          if (orElse === null) return null;
          const rule = pinned(new RunningJs(it.severity, { kind: CowKind.Borrowed, value: orElse.configured }));
          return [rule, it.id()];
        };
        const runningJs = f(it);
        if (runningJs === null) continue;
        back.push(runningJs);
      }
      const runningJss = back.all();
      const enabled2 = pinned(new Vec<Pinned<Configured>>());
      enabled2.reserve(runningJss.length);
      for (const item of runningJss) enabled2.push(cowDeref2<Pinned<Configured>>(item[0].configured));
      const host = options.jsPlugins;
      const settings = config.jsSettingsOf(file);
      let reports: Pinned<Records<Report>> | ThrownHostFailure;
      if (host !== null && settings !== null && enabled2.length !== 0) {
        if (file.hir.text.length < HEAVY) host.needsRealm(u64(file.hir.text.length));
        const result = caught(
          (): Pinned<Records<Report>> =>
            host.runOnBlock(file, settings, enabled2.all(), !options.disablesFixes, options.physicalPathLen, options.parseAgain),
          ThrownHostFailure,
        );
        reports = result;
      } else {
        // There's no host to run JavaScript.
        reports = new Records<Report>();
      }
      if (!(reports instanceof ThrownHostFailure)) {
        for (const item of reports.all()) {
          const f = (it: Pinned<Report>): Pinned<LintMessage> | null => {
            const at = it.rule;
            if (at >= back.length) return null;
            const [rule, id] = back.room[at];
            const ruleId = cloneRuleId(id);
            const base = pinned(jsMessage(it, rule, wantsFixes));
            return new LintMessage(
              ruleId,
              base.severity,
              base.message.moved(),
              base.messageId,
              base.line,
              base.column,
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
            );
          };
          const lintMessage = f(item);
          if (lintMessage === null) continue;
          problems.push(lintMessage);
        }
      } else {
        const failure = reports.error;
        const rule = failure.rule;
        let rule2: Pinned<RunningJs> | null;
        if (rule !== null) {
          const f = (it: u32): Pinned<RunningJs> | null => {
            if (it >= back.length) return null;
            return back.room[it][0];
          };
          rule2 = f(rule);
        } else {
          rule2 = null;
        }
        let lintMessage: Pinned<LintMessage> | ThrownVecU8;
        try {
          lintMessage = jsFailure(failure, rule2, file.path, config);
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          lintMessage = e;
        }
        if (!(lintMessage instanceof ThrownVecU8)) {
          problems.push(lintMessage);
        } else {
          const thrown = lintMessage.error;
          return new LintResult(
            /* messages */ new Vec<Pinned<LintMessage>>(),
            /* suppressed */ new Vec<Pinned<LintMessage>>(),
            /* skippedRules */ new Vec<Bytes>(),
            /* handedBack */ null,
            /* needsAnotherLinter */ false,
            thrown,
            /* lineStarts */ null,
            /* runKeys */ new Vec<[u64, Wide]>(),
            /* toleratedErrors */ 0,
          );
        }
      }
    }
    // oxlint runs its own rules first. Comments are applied to reports at the same position in that order.
    if (file.language.isOxlint) {
      rotate(problems.room, beforeJs, problems.length, jsReportCount);
      // When a JavaScript plugin's rule throws, oxlint drops all such rules' reports for the file and keeps its
      // own rules' reports.
      if (problems.all().some(x => isThrownError(x))) {
        problems.retain((it: Pinned<LintMessage>): boolean => {
          const id = it.ruleId;
          return !(id !== null && runsAsJsRuleInOxlint(id));
        });
      }
    }
    // This has to happen before the comments are applied, because they're compared with the position where a report
    // is shown.
    if (file.language.hasNoForeignConfig) {
      for (const problem of problems.all()) problem.clampToFile();
    }
    if (wantsPositions && !inRunOrder2) LintMessage.sort(problems.all());
    const reportUnused = options.reportUnusedDisableDirectives ?? config.linter.reportUnusedDisableDirectives;
    const hasSkippedRules = (): boolean => {
      switch (config.skipped) {
        case Skipped.None:
          return false;
        case Skipped.OnlyJsdoc:
          return contains(file.hir.text, letters("/**"));
        default:
          return true;
      }
    };
    const knowsRule = (name: Bytes): boolean => {
      // Every rule that's on ran, so a comment that silences nothing here silences nothing in oxlint either.
      if (config.findJsRule(name) !== undefined || !hasSkippedRules()) return true;
      // oxlint matches on the part after the last `/`, so the comment may mean a skipped rule with that name.
      const slash = immutableLastIndexOfChar(name, ch("/"));
      const last: Bytes = slash !== null ? cut(name, slash + 1) : name;
      return !isRuleNotBuiltIn(last) && (!isOxlintRule(last) || this.registry.all().some(x => isText(last, x.meta.name)));
    };
    if (hasDirectives) {
      const wantsSuppressions = options.wantsSuppressions;
      if (understandsOxlintComments) {
        // Adds its suppressions to each of `messages`, which are sorted by position.
        const vec = pinned(new Vec<ConfigComment>());
        for (const comment of comments) {
          const label = comment.label;
          if (!(label === Label.Disable || label === Label.Enable || label === Label.DisableLine || label === Label.DisableNextLine))
            continue;
          if (!isUnderstood(comment)) continue;
          vec.push(comment);
        }
        apply(
          new LinterDisableOxlintInput(file, reportUnused, wantsFixes, rulesToIgnore.all(), hasSkippedRules, knowsRule),
          vec.all(),
          problems,
        );
        LintMessage.sort(problems.all());
      } else {
        applyDisableDirectives(
          new LinterDisableInput(
            file,
            parents.all(),
            disableDirectives.all(),
            reportUnused,
            wantsFixes,
            wantsSuppressions,
            rulesToIgnore.all(),
            config.skipped !== Skipped.None,
            off.all(),
          ),
          problems,
        );
      }
    }
    if (
      file.language.isOxlint &&
      !allFrom(1, problems.length, i => {
        return orderOf(problems.room[i - 1].reported, problems.room[i].reported) <= 0;
      })
    ) {
      sortSliceByKey(problems.all(), (it: Pinned<LintMessage>): u32 => it.reported, u32Cmp);
    }
    result.runKeys.become(runKeys);
    if (!hasDirectives) {
      result.messages.become(problems);
    } else {
      const lintMessages = problems.all();
      const yes = pinned(new Vec<Pinned<LintMessage>>());
      const no = pinned(new Vec<Pinned<LintMessage>>());
      for (const lintMessage of lintMessages) {
        if (lintMessage.suppressions.length !== 0) yes.push(lintMessage);
        else no.push(lintMessage);
      }
      result.messages.become(no);
      result.suppressed.become(yes);
    }
    return result.moved();
  }
}

/** A rule as it runs on the file: as configured, or as changed by a comment. */
class Running implements Value {
  constructor(
    public entry: RuleEntry,
    /** Its entry in the config. */
    public configured: Pinned<ConfiguredRule> | null,
    public severity: Severity,
    /** `Slot.inOxlint` */
    public inOxlint: LintOxlintOrderRan,
    public rule: RuleRef,
    /** `ConfiguredRule.optionsError` */
    public optionsError: Cow<Bytes, Pinned<Buf>> | null,
  ) {}

  moved(): Running {
    return new Running(this.entry, this.configured, this.severity, this.inOxlint, this.rule, this.optionsError);
  }

  become(this: Pinned<Running>, other: Running): void {
    this.entry = other.entry;
    this.configured = other.configured;
    this.severity = other.severity;
    this.inOxlint = other.inOxlint;
    this.rule = other.rule;
    this.optionsError = other.optionsError;
  }

  ran(this: Pinned<Running>): Ran {
    return new Ran(this.entry, this.configured, this.severity);
  }
}

/** The parts of a `Running` that are read after the rules have run. */
class Ran implements Value {
  constructor(
    readonly entry: RuleEntry,
    readonly configured: Pinned<ConfiguredRule> | null,
    readonly severity: Severity,
  ) {}

  /** `ConfiguredRule.reportedAs` */
  reportedAs(): Pinned<Meta> {
    "use inline";
    const configured = this.configured;
    return configured !== null ? configured.reportedAs : this.entry.meta;
  }

  /** `ConfiguredRule.name` */
  getName(): Bytes | null {
    "use inline";
    const configured = this.configured;
    return configured !== null ? configured.getName() : null;
  }

  /** The ESLint `ruleId` of its reports. */
  id(): RuleId {
    const name = this.getName();
    if (name !== null) return { kind: RuleIdKind.Named, first: this.entry.meta, second: name };
    return { kind: RuleIdKind.Known, value: this.reportedAs() };
  }
}

const enum RuleRefKind {
  Shared,
  /** Built for this file, from the options in a comment. */
  Own,
}
type RuleRef =
  | { readonly kind: RuleRefKind.Shared; readonly value: RuleInstance }
  | { readonly kind: RuleRefKind.Own; readonly value: Gc<Ref<RuleInstance>> };

/** The same for a JavaScript plugin's rule. */
class RunningJs implements Value {
  constructor(
    public severity: Severity,
    public configured: Cow<Pinned<Configured>, Pinned<Configured>>,
  ) {}

  moved(): RunningJs {
    return new RunningJs(this.severity, this.configured);
  }

  become(this: Pinned<RunningJs>, other: RunningJs): void {
    this.severity = other.severity;
    this.configured = other.configured;
  }
}

/** A rule that a config or a comment refers to. */
const enum NamedKind {
  Native,
  /** One that has a [name](ConfiguredRule::name). */
  Instance,
  Js,
}
type Named =
  | { readonly kind: NamedKind.Native; readonly value: RuleEntry }
  | { readonly kind: NamedKind.Instance; readonly first: Pinned<ConfiguredRule>; readonly second: Bytes }
  | { readonly kind: NamedKind.Js; readonly value: Pinned<RulesRule> };

function namedId(self: Named): RuleId {
  switch (self.kind) {
    case NamedKind.Native: {
      const entry = self.value;
      return { kind: RuleIdKind.Known, value: entry.meta };
    }
    case NamedKind.Instance: {
      const { first: rule, second: name } = self;
      return { kind: RuleIdKind.Named, first: rule.entry.meta, second: name };
    }
    case NamedKind.Js: {
      const rule = self.value;
      return { kind: RuleIdKind.Js, value: rule };
    }
  }
}

function namedIs(self: Named, other: Named): boolean {
  if (self.kind === NamedKind.Native && other.kind === NamedKind.Native) return isSameRule(self.value, other.value);
  if (self.kind === NamedKind.Instance && other.kind === NamedKind.Instance) return isSame(self.second, other.second);
  if (self.kind === NamedKind.Js && other.kind === NamedKind.Js) return self.value === other.value;
  return false;
}

/** `schema::validate`. `Ok` holds the options that a JavaScript plugin's rule receives. */
function namedValidate(self: Named, options: Lasting<Json[]>, hasNoForeignConfig: boolean): Vec<Json> {
  if (self.kind === NamedKind.Native || self.kind === NamedKind.Instance) {
    const entry = self.kind === NamedKind.Native ? self.value : self.kind === NamedKind.Instance ? self.first.entry : unreachable();
    validate(entry.meta, options, hasNoForeignConfig);
    return new Vec<Json>();
  }
  const rule = self.value;
  return validateJs(rule, options);
}

function namedWithDefaults(self: Named, options: Lasting<Json[]>): Vec<Json> {
  if (self.kind === NamedKind.Native || self.kind === NamedKind.Instance) {
    const entry = self.kind === NamedKind.Native ? self.value : self.kind === NamedKind.Instance ? self.first.entry : unreachable();
    return withDefaults(entry.meta, options);
  }
  const rule = self.value;
  return withJsDefaults(rule, options);
}

/** The rule, if it belongs to a JavaScript plugin. */
function namedJs(self: Named): Pinned<RulesRule> | null {
  "use inline";
  if (self.kind === NamedKind.Native || self.kind === NamedKind.Instance) return null;
  return self.value;
}

/** A rule's entry in the config. */
const enum ExistingKind {
  Native,
  Js,
}
type Existing =
  | { readonly kind: ExistingKind.Native; readonly value: Pinned<ConfiguredRule> }
  | { readonly kind: ExistingKind.Js; readonly value: ConfiguredJsRule };

function existingSeverity(self: Existing): Severity {
  "use inline";
  if (self.kind === ExistingKind.Native) return self.value.severity;
  return self.value.severity;
}

function existingOptions_346(self: Existing): Lasting<Json[]> {
  "use inline";
  if (self.kind === ExistingKind.Native) return self.value.options;
  return self.value.options;
}

function quoted(parts: Lasting<Bytes[]>): Buf {
  "use inline";
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  return all.moved();
}

function isSameRule(a: RuleEntry, b: RuleEntry): boolean {
  "use inline";
  return a.meta.plugin === b.meta.plugin && a.meta.name === b.meta.name;
}

/** A fix that becomes a suggestion uses the report's message as its description. */
function changeAsOxlint(message: Pinned<LintMessage>, changes: OxlintChanges): void {
  if (changes.areDropped) {
    message.fix = null as Pinned<Fix> | null;
    message.suggestions.length = 0;
    return;
  }
  const kind = changes.suggestions;
  if (kind !== null) {
    for (const suggestion of message.suggestions.all()) suggestion.kind = kind;
  }
  const changesKind = changes.fix;
  if (changesKind !== null) {
    const fix = message.fix;
    message.fix = null;
    if (fix !== null) {
      const suggestion = pinned(
        new Suggestion(
          /* messageId */ { kind: CowKind.Borrowed, value: "" },
          message.message.clone(),
          { kind: DataKind.None },
          fix.moved(),
          changesKind,
        ),
      );
      message.suggestions.insert(0, suggestion);
    }
  }
}

/** Moves the heap-allocated parts out of `diagnostic`. `locator` is `null` if nothing reads the position. */
function toMessage(diagnostic: Pinned<Diagnostic>, rule: Pinned<Meta>, locator: Locator | null): LintMessage {
  const details = diagnostic.details;
  diagnostic.details = null;
  const x: [[u32, u32], [u32, u32]] =
    locator !== null
      ? locator.positions(diagnostic.span)
      : [
          [0, 0],
          [0, 0],
        ];
  const [start, end] = x;
  const start2: Position | null = details !== null ? details.startPosition : null;
  let line: u32;
  let column: u32;
  if (start2 !== null) {
    line = start2.line;
    column = (start2.column + 1) >>> 0;
  } else {
    line = start[0];
    column = start[1];
  }
  const endPosition: Position | null = details !== null ? details.endPosition : null;
  // ESLint can have a column of -1, which becomes `u32::MAX`.
  const ruleId: RuleId = { kind: RuleIdKind.Known, value: rule };
  const severity = diagnostic.severity;
  const diagnosticX = pinned(diagnostic.message.taken());
  const messageId: Cow<string, string> = { kind: CowKind.Borrowed, value: diagnostic.messageId };
  const x2: [u32, u32] | null = !diagnostic.hasNoEnd
    ? endPosition !== null
      ? [endPosition.line, (endPosition.column + 1) >>> 0]
      : end
    : null;
  const old = diagnostic.fix;
  diagnostic.fix = null;
  const x3 = diagnostic.suggestions.length === 0;
  let suggestions: Pinned<Records<Suggestion>>;
  if (x3) {
    suggestions = new Records<Suggestion>();
  } else {
    const all = diagnostic.suggestions.drainFrom(0);
    const records = pinned(new Records<Suggestion>());
    records.reserve(all.length);
    for (const item of all) records.push(Suggestion.fromContextSuggestion(item.moved()));
    suggestions = records;
  }
  const it: Span | null = details !== null ? details.commentsApplyAt : null;
  let commentsApplyAt: [[u32, u32], [u32, u32]] | null;
  if (it !== null) {
    const offset = it.start;
    const x: [u32, u32] = locator !== null ? locator.position(offset) : [0, 0];
    const offset2 = it.end;
    commentsApplyAt = [x, locator !== null ? locator.position(offset2) : [0, 0]];
  } else {
    commentsApplyAt = null;
  }
  const notNumbers = NotNumbers.default();
  let details2: Gc<Ref<LinterMessageDetails>> | null;
  if (details !== null) {
    const firstLabel = details.firstLabel;
    const all = details.labels.all();
    const labels = pinned(new Vec<[[u32, u32], [u32, u32], Cow<string, string>]>());
    labels.reserve(all.length);
    for (const item of all) {
      const span = item[0];
      const offset = span.start;
      const x: [u32, u32] = locator !== null ? locator.position(offset) : [0, 0];
      const spanOffset = span.end;
      labels.push([x, locator !== null ? locator.position(spanOffset) : [0, 0], item[1]]);
    }
    details2 = boxed(new LinterMessageDetails(firstLabel, labels, details.help, details.note, /* typescriptCode */ 0));
  } else {
    details2 = null;
  }
  return new LintMessage(
    ruleId,
    severity,
    /* message */ diagnosticX.moved(),
    messageId,
    line,
    column,
    /* end */ x2,
    /* isFatal */ false,
    /* claim */ null,
    /* fix */ old,
    suggestions.moved(),
    new Vec<Suppression>(),
    commentsApplyAt,
    notNumbers,
    details2,
    diagnostic.constantHelp,
    /* reported */ 0,
  );
}

/** `wantsFixes` is `LintOptions.wantsFixes`. */
function jsMessage(report: Pinned<Report>, rule: Pinned<RunningJs>, wantsFixes: boolean): LintMessage {
  const id = report.messageId;
  const ruleId: RuleId = { kind: RuleIdKind.Js, value: cowDeref2<Pinned<Configured>>(rule.configured).rule };
  const severity = rule.severity;
  const x = pinned(report.message.moved());
  const messageId: Cow<string, string> = id !== null ? { kind: CowKind.Owned, value: id } : { kind: CowKind.Borrowed, value: "" };
  const line = report.line ?? 0;
  const column = report.column ?? 0;
  const end = report.end;
  const fix = report.fix;
  const fix2 = fix !== null && wantsFixes ? fix : null;
  const all = report.suggestions.all();
  const records = pinned(new Records<Suggestion>());
  for (const item of all) {
    if (!wantsFixes) continue;
    records.push(Suggestion.fromSuggested(item));
  }
  return new LintMessage(
    ruleId,
    severity,
    /* message */ x.moved(),
    messageId,
    line,
    column,
    end,
    /* isFatal */ false,
    /* claim */ null,
    fix2,
    /* suggestions */ records.moved(),
    new Vec<Suppression>(),
    /* commentsApplyAt */ null,
    new NotNumbers(report.line === null, report.column === null),
    /* details */ null,
    /* constantHelp */ null,
    /* reported */ 0,
  );
}

/**
 * Handles a JavaScript plugin's rule that throws. `Err` means ESLint rethrows the error. oxlint reports it for the
 * file.
 */
function jsFailure(failure: Failure, rule: Pinned<RunningJs> | null, path: Bytes, config: Pinned<ResolvedConfig>): LintMessage {
  const error = new ThrownError(
    failure.message.bytes(),
    failure.at,
    rule !== null ? cowDeref2<Pinned<Configured>>(rule.configured).rule.id : null,
  );
  return error.outcome(path, config);
}

/**
 * True if `problem` is what `ThrownError.outcome` produces for oxlint. Every other fatal problem has a position in
 * the file.
 */
function isThrownError(problem: Pinned<LintMessage>): boolean {
  "use inline";
  return problem.isFatal && problem.line === 0;
}

/**
 * True if oxlint could only run the rule as a JavaScript plugin rule: it is one, or it's a native rule that oxlint
 * doesn't have.
 */
function runsAsJsRuleInOxlint(id: RuleId): boolean {
  switch (id.kind) {
    case RuleIdKind.Js:
      return true;
    case RuleIdKind.Known: {
      const meta = id.value;
      return isMissingInOxlint(meta);
    }
    case RuleIdKind.Named: {
      const meta = id.first;
      return isMissingInOxlint(meta);
    }
    case RuleIdKind.Unknown:
      return false;
  }
}

/** An error that a rule has thrown, whether the rule is JavaScript or calls `Cx.throw`. */
class ThrownError implements Value {
  constructor(
    /** The error as the tool prints it, without the stack. */
    readonly errorText: Bytes,
    readonly at: ThrownAt,
    /** ESLint's `ruleId` */
    readonly rule: Bytes | null,
  ) {}

  /**
   * `path` is the file that was being linted. `Ok` means oxlint reports this for the file and continues. `Err` means
   * ESLint ends the run and prints this.
   */
  outcome(path: Bytes, config: Pinned<ResolvedConfig>): LintMessage {
    if (!config.prefersTypescriptRules) {
      const x = this.at;
      let line: string;
      switch (x.kind) {
        case ThrownAtKind.Create: {
          // ESLint's `createRuleListeners` puts the rule's name in the message, and then there's no `Rule:` line.
          const rule = this.rule ?? NOTHING;
          throw new ThrownVecU8(
            concat(letters("Error while loading rule '"), rule, letters("': "), this.errorText, letters("\nOccurred while linting "), path),
          );
        }
        case ThrownAtKind.Line: {
          const line2 = x.value;
          line = `:${line2}`;
          break;
        }
        case ThrownAtKind.Unknown:
          line = "";
          break;
      }
      const rule = this.rule;
      const named: Pinned<Buf> | null = rule !== null ? concat(letters('\nRule: "'), rule, letters('"')) : null;
      const named2 = named ?? pinned(new Buf());
      throw new ThrownVecU8(concat(this.errorText, letters("\nOccurred while linting "), path, bytesNear(line), named2.bytes()));
    }
    return new LintMessage(
      /* ruleId */ null,
      Severity.Error,
      /* message */ concat(letters("Error running JS plugin.\nFile path: "), path, letters("\n"), this.errorText),
      /* messageId */ null,
      /* line */ 0,
      /* column */ 0,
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
}

/** Applies a file's comments to its config. */
class LinterInlineRulesRules implements Value {
  constructor(
    readonly linter: Linter,
    readonly file: File,
    readonly config: Pinned<ResolvedConfig>,
    readonly locator: Locator,
    readonly problems: Pinned<Vec<Pinned<LintMessage>>>,
    readonly skipped: Pinned<Vec<Bytes>>,
    readonly jsPlugins: Pinned<Host> | null,
    /** The rules that a comment has already configured. */
    readonly configured: Inline<Pinned<Vec<Named>>>,
    /** The subset of `configured` that was set [through the paired rule's name](Inline::set_by). */
    readonly byOtherName: Inline<Pinned<Vec<Named>>>,
  ) {}

  error(this: Pinned<LinterInlineRulesRules>, comment: ConfigComment, ruleId: RuleId | null, message: Pinned<Buf>): void {
    "use inline";
    this.problems.push(this.locator.problem(comment.span, Severity.Error, ruleId, message));
  }

  fatal(this: Pinned<LinterInlineRulesRules>, comment: ConfigComment, message: Pinned<Buf>): void {
    "use inline";
    const problem = pinned(this.locator.problem(comment.span, Severity.Error, null, message));
    problem.isFatal = true;
    this.problems.push(problem);
  }

  /**
   * The rule named `id`. If there is none, reports that, unless the config knows the plugin or the rule is left to
   * `bun fmt`. `isTurnedOn` means the comment turns the rule on, so its absence matters.
   */
  find(this: Pinned<LinterInlineRulesRules>, comment: ConfigComment, id: Bytes, isTurnedOn: boolean): Named | null {
    const config = this.config;
    const rule = config.namedRule(id);
    if (rule !== null) {
      const name = rule.getName();
      if (name !== null) return { kind: NamedKind.Instance, first: rule, second: name };
    }
    const js = config.findJsRule(id);
    // ESLint only accepts a rule's own name. `eslint/no-var` is oxlint's name for `no-var`.
    const isOfEslint = !config.hasEveryRule && !config.prefersTypescriptRules;
    const prefix = parseRuleId(id)[0];
    const lacksIt = config.lacksRule(id);
    const isAboutLayout = !lacksIt && config.formattingRule(this.linter.registry, id) !== null;
    let found: Named | null;
    if (lacksIt || isAboutLayout) {
      found = null;
    } else if (js !== undefined && config.skipsUnknownRules && !config.prefersNativeRulesOf(this.linter.registry, parseRuleId(id)[0])) {
      // A plugin in `jsPlugins` hides a built-in plugin with the same name.
      found = js !== null ? { kind: NamedKind.Js, value: js } : null;
    } else if (js !== undefined) {
      const rule = config.findRule(this.linter.registry, id);
      found =
        rule !== null && (!isOfEslint || isText(prefix, pluginPrefix(rule.meta.plugin)))
          ? { kind: NamedKind.Native, value: rule }
          : js !== null
            ? { kind: NamedKind.Js, value: js }
            : null;
    } else {
      const rule = config.findRule(this.linter.registry, id);
      found =
        rule !== null && (!isOfEslint || isText(prefix, pluginPrefix(rule.meta.plugin))) ? { kind: NamedKind.Native, value: rule } : null;
    }
    if (found === null) {
      // All rules of a loaded plugin are known.
      const isKnownToBeMissing = lacksIt || (js !== undefined && !config.skipsUnknownRules);
      // With every rule built in, there's no npm package that could provide the rule a comment enables.
      const mayComeFromPackage = !isKnownToBeMissing && this.config.isForeign(id) && !(config.hasEveryRule && isTurnedOn);
      if (isAboutLayout || mayComeFromPackage) {
        if (isTurnedOn && !this.skipped.all().some(x => isSame(x, id))) this.skipped.push(kept(id));
      } else if (isTurnedOn || !config.hasEveryRule) {
        const message = pinned(missingRuleMessage(id));
        this.error(comment, { kind: RuleIdKind.Unknown, value: kept(id) }, message);
      }
    }
    return found;
  }

  /** Calls `Registry.pairOf`, but only in configs where a pair acts as one rule. */
  pairOf(this: Pinned<LinterInlineRulesRules>, rule: Named): [RuleEntry, RuleEntry] | null {
    "use inline";
    if (rule.kind === NamedKind.Native) {
      const entry = rule.value;
      if (this.config.hasEveryRule) return this.linter.registry.pairOf(entry.meta);
    }
    return null;
  }

  /**
   * Returns the rule that a config comment naming `rule` applies to in this file. `given` are the comment's options.
   * For a [pair](Registry::pair_of) that's the typescript-eslint version in TypeScript files, unless it can't run or
   * only the core rule accepts the options.
   */
  setBy(this: Pinned<LinterInlineRulesRules>, rule: Named, given: Lasting<Json[]>): Named {
    const pairOf = this.pairOf(rule);
    if (pairOf === null) return rule;
    const [base, extension] = pairOf;
    const canRun = !extension.meta.requiresTypes || this.file.types !== null;
    const hasNoForeignConfig = this.file.language.hasNoForeignConfig;
    const isForBase =
      this.file.isJs ||
      !canRun ||
      holdsFor(
        failureOf(() => validate(extension.meta, given, hasNoForeignConfig), ThrownVecU8),
        result =>
          !!(result instanceof ThrownVecU8) &&
          holdsFor(
            failureOf(() => validate(base.meta, given, hasNoForeignConfig), ThrownVecU8),
            result => !(result instanceof ThrownVecU8),
          ),
      );
    return { kind: NamedKind.Native, value: isForBase ? base : extension };
  }

  /** Returns the rule that a disable comment naming `rule` applies to. For a pair that's whichever rule runs on this file. */
  disabledBy(this: Pinned<LinterInlineRulesRules>, rule: Named): Named {
    const pairOf = this.pairOf(rule);
    if (pairOf === null) return rule;
    const [base, extension] = pairOf;
    const set2 =
      this.configured.all().find(item => {
        const ruleEntrys: Lasting<RuleEntry[]> = [base, extension];
        return ruleEntrys.some(x => namedIs(item, { kind: NamedKind.Native, value: x }));
      }) ?? null;
    if (set2 !== null) return set2;
    const rule2 = this.config.rule(base);
    const x = rule2 !== null && rule2.severity !== Severity.Off;
    const rule3 = this.config.rule(extension);
    const x2 = rule3 !== null && rule3.severity !== Severity.Off;
    if (x && !x2) return { kind: NamedKind.Native, value: base };
    if (!x && x2) return { kind: NamedKind.Native, value: extension };
    return this.setBy(rule, []);
  }

  /** The part of ESLint's `applyInlineConfig`, and of what `verify` does with its result, that deals with rules. */
  withApply(
    this: Pinned<LinterInlineRulesRules>,
    comment: ConfigComment,
    running: Pinned<Records<Running>>,
    runningJs: Pinned<Records<RunningJs>>,
  ): void {
    switch (comment.label) {
      case Label.Rules:
        break;
      case Label.Env:
        if (this.file.language.eslint8 !== null) return;
        if (this.file.language.hasNoForeignConfig) return;
        this.fatal(comment, Buf.ofText("/* eslint-env */ comments are no longer supported."));
        return;
      case Label.Global: {
        const all = parseStringConfig(slice(this.file, comment.value)).all();
        for (const [, value] of all) {
          if (value !== null && globalOf(value.bytes()) === null) {
            const message = pinned(quoted([letters("'"), value.bytes(), IS_NOT_A]));
            this.fatal(comment, message);
          }
        }
        return;
      }
      default:
        return;
    }
    const result = caught(
      (): Pinned<Vec<[Pinned<Buf>, Json]>> => parseJsonLikeConfig(sliceOfComment(this.file, comment.value)),
      ThrownVecU8,
    );
    if (result instanceof ThrownVecU8) {
      const message = result.error;
      this.fatal(comment, message);
      return;
    }
    const rules = result;
    const eslint = this.config.language.eslint8;
    const all = rules.all();
    for (const [id, value] of all) {
      const first = value.kind === JsonKind.Array ? (value.value.length > 0 ? value.value.room[0] : null) : value;
      const isTurnedOn = (first !== null ? severityOf(first) : null) !== Severity.Off;
      const named = this.find(comment, id.bytes(), isTurnedOn);
      if (named === null) continue;
      const rule = namedJs(named);
      const host = this.jsPlugins;
      if (rule !== null && host !== null) host.describe(rule);
      const given: Lasting<Json[]> =
        value.kind === JsonKind.Array ? (1 <= value.value.length ? subarray(value.value.room, 1, value.value.length) : []) : [];
      const rule2 = this.setBy(named, given);
      // A setting under the rule's own name beats one under the paired name, in either order.
      if (!namedIs(named, rule2)) {
        if (this.configured.all().some(x => namedIs(x, rule2)) && !this.byOtherName.all().some(x => namedIs(x, rule2))) continue;
        this.byOtherName.push(rule2);
      } else {
        const nameds = this.byOtherName.all();
        const at = positionFrom(0, nameds.length, i => namedIs(nameds[i], rule2));
        if (at !== null) {
          this.byOtherName.swapRemove(at);
          this.configured.retain((it: Named): boolean => !namedIs(it, rule2));
        }
      }
      // In ESLint 8 a comment fully replaces a rule's setting, and the last comment wins.
      let jsons: Pinned<Vec<Json>> | ThrownVecU8 | null;
      if (eslint !== null) {
        const result = caught((): Pinned<Vec<Json>> => eslint.inlineSetting(id.bytes(), value, namedJs(rule2)), ThrownVecU8);
        jsons = result;
      } else {
        jsons = null;
      }
      let value2: Json;
      if (jsons !== null && !(jsons instanceof ThrownVecU8)) {
        value2 = { kind: JsonKind.Array, value: jsons };
      } else {
        if (jsons !== null && jsons instanceof ThrownVecU8) {
          const message = jsons.error;
          this.error(comment, namedId(rule2), message);
          continue;
        }
        value2 = value;
      }
      if (eslint === null && this.configured.all().some(x => namedIs(x, rule2))) {
        const message = pinned(quoted([letters('Rule "'), id.bytes(), IS_ALREADY_CONFIGURED]));
        this.error(comment, null, message);
        continue;
      }
      const inline: Lasting<Json[]> = value2.kind === JsonKind.Array ? value2.value.all() : [value2];
      const severity = inline.length > 0 ? severityOf(inline[0]) : null;
      if (severity === null) {
        // `InvalidRuleSeverityError`'s message, starting after its first colon.
        const full = pinned(quoted([letters('Key "'), id.bytes(), EXPECTED_SEVERITY_OF]));
        const colon = indexOfCharUsize(full.bytes(), ch(":")) ?? 0;
        const passed = pinned(new Buf());
        writeJsString(passed, value2);
        const message = pinned(
          quoted([
            letters('Inline configuration for rule "'),
            id.bytes(),
            letters('" is invalid:\n\t'),
            trimJsWhitespace(cut(full.room, colon + 1, full.length)),
            letters(' You passed "'),
            passed.bytes(),
            letters('".\n'),
          ]),
        );
        this.error(comment, namedId(rule2), message);
        continue;
      }
      let existing: Existing | null;
      switch (rule2.kind) {
        case NamedKind.Native: {
          const entry = rule2.value;
          const rule = this.config.rule(entry);
          existing = rule !== null ? { kind: ExistingKind.Native, value: rule } : null;
          break;
        }
        case NamedKind.Instance: {
          const rule = rule2.first;
          existing = { kind: ExistingKind.Native, value: rule };
          break;
        }
        case NamedKind.Js: {
          const rule = rule2.value;
          const jsRule = this.config.jsRule(rule);
          existing = jsRule !== null ? { kind: ExistingKind.Js, value: jsRule } : null;
          break;
        }
      }
      // A comment that only has a severity keeps the config's options.
      const keepsOptions = inline.length === 1 && eslint === null;
      let overDefaults: Pinned<Vec<Json>>;
      let jsons3: Lasting<Json[]>;
      if (existing !== null && keepsOptions) {
        jsons3 = existingOptions_346(existing);
      } else {
        done2: {
          if (existing !== null && existing.kind === ExistingKind.Native) {
            const existing2 = existing.value;
            if (existing2.defaults.length !== 0) {
              overDefaults = deepMergeArrays(existing2.defaults.all(), subarray(inline, 1));
              jsons3 = overDefaults.all();
              break done2;
            }
          }
          jsons3 = subarray(inline, 1);
        }
      }
      const options = jsons3;
      if (this.config.linter.reportUnusedInlineConfigs !== Severity.Off)
        this.reportIfUnused(comment, id.bytes(), rule2, existing, severity, options, inline.length === 1);
      // The options of a rule that the config enables are already validated.
      const isValidated = eslint !== null || (keepsOptions && existing !== null && existingSeverity(existing) !== Severity.Off);
      const inlineJson = inline.length > 0 ? inline[0] : null;
      const isZero = inlineJson !== null && inlineJson.kind === JsonKind.Number && inlineJson.value === 0;
      // ESLint only skips a rule that's off if that's written as `0`.
      const hasNoForeignConfig = this.file.language.hasNoForeignConfig;
      const x = isValidated || isZero;
      let validated: Pinned<Vec<Json>> | ThrownVecU8 | null;
      if (x) {
        validated = null;
      } else {
        // Options are valid for a pair if either rule accepts them.
        try {
          try {
            validated = namedValidate(rule2, options, hasNoForeignConfig);
          } catch (e) {
            if (!(e instanceof ThrownVecU8)) throw e;
            const lines = e.error;
            const it = this.pairOf(rule2);
            const ruleEntry: [RuleEntry, RuleEntry] | null = it !== null ? [it[0], it[1]] : null;
            const ruleEntrys: Lasting<[RuleEntry, RuleEntry][]> = ruleEntry !== null ? [ruleEntry] : [];
            let found: boolean = false;
            outer2: for (const part of ruleEntrys) {
              const ruleEntrys2: Lasting<RuleEntry[]> = [part[0], part[1]];
              for (const item of ruleEntrys2) {
                const result = failureOf(() => validate(item.meta, options, hasNoForeignConfig), ThrownVecU8);
                if (!(result instanceof ThrownVecU8)) {
                  found = true;
                  break outer2;
                }
              }
            }
            if (found) validated = new Vec<Json>();
            else throw new ThrownVecU8(lines);
          }
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          validated = e;
        }
      }
      if (validated !== null && validated instanceof ThrownVecU8) {
        const lines = validated.error;
        const message = pinned(
          quoted([
            letters('Inline configuration for rule "'),
            id.bytes(),
            letters('" is invalid:\n\t'),
            trimJsWhitespace(lines.bytes()),
            letters("\n"),
          ]),
        );
        this.error(comment, namedId(rule2), message);
        continue;
      }
      let meta: Pinned<Meta> | null;
      if (rule2.kind === NamedKind.Native || rule2.kind === NamedKind.Instance) {
        const entry = rule2.kind === NamedKind.Native ? rule2.value : rule2.kind === NamedKind.Instance ? rule2.first.entry : unreachable();
        meta = entry.meta;
      } else {
        meta = null;
      }
      if (validated !== null && meta !== null && !this.config.supportsLanguage(meta) && this.config.language.eslintMajor >= 10) {
        const message = pinned(
          quoted([
            letters('Inline configuration for rule "'),
            id.bytes(),
            letters('" is invalid:\n\tRule does not support the language "'),
            this.config.normalizedLanguageName(),
            USE_A_CONFIG,
          ]),
        );
        this.error(comment, namedId(rule2), message);
        continue;
      }
      this.configured.push(rule2);
      // Make sure the paired rule doesn't run too.
      const it = this.pairOf(rule2);
      if (it !== null) {
        const [base, extension] = it;
        const rests = namedIs(rule2, { kind: NamedKind.Native, value: base }) ? extension : base;
        running.retain((it: Pinned<Running>): boolean => !isSameRule(it.entry, rests));
      }
      let entry: RuleEntry;
      let existing2: Pinned<ConfiguredRule> | null;
      if (rule2.kind === NamedKind.Native && existing !== null && existing.kind === ExistingKind.Native) {
        const entry2 = rule2.value;
        const existing3 = existing.value;
        entry = entry2;
        existing2 = existing3;
      } else if (rule2.kind === NamedKind.Native) {
        entry = rule2.value;
        existing2 = null;
      } else if (rule2.kind === NamedKind.Instance) {
        const rule = rule2.first;
        entry = rule.entry;
        existing2 = rule;
      } else {
        if (rule2.kind !== NamedKind.Js) unreachable();
        const js = rule2.value;
        if (severity === Severity.Off) {
          runningJs.retain((it: Pinned<RunningJs>): boolean => cowDeref2<Pinned<Configured>>(it.configured).rule !== js);
          continue;
        }
        let configured: Cow<Pinned<Configured>, Pinned<Configured>>;
        done6: {
          if (existing !== null && existing.kind === ExistingKind.Js) {
            const it = existing.value;
            if (keepsOptions) {
              configured = { kind: CowKind.Borrowed, value: it.configured };
              break done6;
            }
          }
          const jsons: Pinned<Vec<Json>> =
            validated !== null && !(validated instanceof ThrownVecU8) ? validated : namedWithDefaults(rule2, options);
          configured = { kind: CowKind.Owned, value: Configured.new(js, jsons.all()) };
        }
        const new_ = pinned(new RunningJs(severity, configured));
        const running = runningJs.all().find(item => cowDeref2<Pinned<Configured>>(item.configured).rule === js) ?? null;
        if (running !== null) running.become(new_);
        else runningJs.push(new_);
        continue;
      }
      const entry2 = entry;
      const name = existing2 !== null ? existing2.getName() : null;
      const linter = this.linter;
      const shared = existing2 !== null && keepsOptions ? linter.instance(existing2) : null;
      let optionsError: Cow<Bytes, Pinned<Buf>> | null;
      if (shared !== null) {
        const bytes = existing2 !== null ? linter.optionsError(existing2) : null;
        optionsError = bytes !== null ? { kind: CowKind.Borrowed, value: bytes } : null;
      } else if (shared === null && severity === Severity.Off) {
        optionsError = null;
      } else {
        let buf: Pinned<Buf> | null;
        try {
          linter.validate(entry2, options);
          buf = null;
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          buf = e.error;
        }
        optionsError = buf !== null ? { kind: CowKind.Owned, value: buf } : null;
      }
      let rule3: RuleRef;
      if (shared !== null) {
        rule3 = { kind: RuleRefKind.Shared, value: shared };
      } else {
        if (shared === null && severity === Severity.Off) {
          running.retain((it: Pinned<Running>): boolean => {
            let sameRule = isSameRule(it.entry, entry2);
            if (sameRule) {
              const name2 = it.ran().getName();
              sameRule = name2 === null || name === null ? name2 === null && name === null : isSame(name2, name);
            }
            return !sameRule;
          });
          continue;
        }
        const index = linter.registry.indexOf(entry2);
        const rule = index !== null ? linter.build(index, options) : null;
        if (rule !== null) rule3 = { kind: RuleRefKind.Own, value: boxed<RuleInstance>(rule) };
        else continue;
      }
      const new_ = pinned(
        new Running(
          entry2,
          /* configured */ existing2,
          severity,
          /* inOxlint */ LintOxlintOrderRan.unknown(entry2.meta.reports, 0xffff),
          rule3,
          optionsError,
        ),
      );
      const runnings = running.all();
      let running2: Pinned<Running> | null = null;
      for (const running of runnings) {
        if (isSameRule(running.entry, entry2)) {
          const runningName = running.ran().getName();
          if (runningName === null || name === null ? runningName === null && name === null : isSame(runningName, name)) {
            running2 = running;
            break;
          }
        }
      }
      if (running2 !== null) running2.become(new_);
      else running.push(new_);
    }
  }

  /** ESLint's `addProblemIfSameSeverityAndOptions`. */
  reportIfUnused(
    this: Pinned<LinterInlineRulesRules>,
    comment: ConfigComment,
    id: Bytes,
    rule: Named,
    existing: Existing | null,
    severity: Severity,
    options: Lasting<Json[]>,
    hasOnlySeverity: boolean,
  ): void {
    if ((existing !== null ? existingSeverity(existing) : Severity.Off) !== severity) return;
    let name: string;
    switch (severity) {
      case Severity.Off:
        name = "off";
        break;
      case Severity.Warn:
        name = "warn";
        break;
      default:
        name = "error";
        break;
    }
    const already = existing !== null ? `is already configured to '${name}'` : "is not enabled so can't be turned off";
    const existingOptions = existing !== null ? pinned(namedWithDefaults(rule, existingOptions_346(existing))) : pinned(new Vec<Json>());
    const options2 = pinned(namedWithDefaults(rule, options));
    let suffix: Bytes;
    if ((existingOptions.length === 0 && options2.length === 0) || severity === Severity.Off) {
      suffix = letters(").");
    } else {
      let holds = options2.length === existingOptions.length;
      if (holds) {
        const all = options2.all();
        const jsons = existingOptions.all();
        const count = Math.min(all.length, jsons.length);
        holds = allFrom(0, count, i => isEqual(all[i], jsons[i]));
      }
      if (holds) {
        if (hasOnlySeverity) suffix = letters(").");
        else suffix = letters(" with the same options).");
      } else {
        return;
      }
    }
    const message = pinned(quoted([letters("Unused inline config ('"), id, letters("' "), bytesNear(already), suffix]));
    const severity2 = this.config.linter.reportUnusedInlineConfigs;
    this.problems.push(this.locator.problem(comment.span, severity2, null, message));
  }

  /** ESLint's `getDisableDirectives` and `createDisableDirectives`. */
  disableDirectives(
    this: Pinned<LinterInlineRulesRules>,
    comment: ConfigComment,
    parents: Pinned<Records<Parent>>,
    directives: Pinned<Vec<Directive>>,
  ): void {
    const label = comment.label;
    let kind: Kind;
    switch (label) {
      case Label.Disable:
        kind = Kind.Disable;
        break;
      case Label.Enable:
        kind = Kind.Enable;
        break;
      case Label.DisableLine:
        kind = Kind.DisableLine;
        break;
      case Label.DisableNextLine:
        kind = Kind.DisableNextLine;
        break;
      default:
        return;
    }
    const kind2 = kind;
    const start = this.locator.position(comment.span.start);
    const end = this.locator.position(comment.span.end);
    if (kind2 === Kind.DisableLine && start[0] !== end[0]) {
      const message = pinned(quoted([slice(this.file, comment.labelSpan), letters(" comment should not span multiple lines.")]));
      this.error(comment, null, message);
      return;
    }
    const text = sliceOfComment(this.file, comment.value);
    const names = pinned(parseListConfig(text));
    let line: u32;
    let column: u32;
    if (kind2 === Kind.DisableNextLine) {
      line = end[0];
      column = end[1];
    } else {
      line = start[0];
      column = start[1];
    }
    const line2 = line;
    const column2 = column;
    const parent = parents.length;
    if (names.length === 0) {
      const rule: RuleId | null = null as RuleId | null;
      directives.push(new Directive(kind2, line2, column2, rule, /* name */ NOTHING, parent));
    }
    // Two names for one rule count once.
    const rules = pinned(new Vec<Named>());
    names.retain(given => {
      const rule = this.find(comment, given, false);
      if (rule === null) return true;
      const rule2 = this.disabledBy(rule);
      const isNew = !rules.all().some(x => namedIs(x, rule2));
      if (isNew) {
        rules.push(rule2);
        const rule: RuleId | null = namedId(rule2);
        directives.push(new Directive(kind2, line2, column2, rule, /* name */ given, parent));
      }
      return isNew;
    });
    const justification = sliceOfComment(this.file, comment.justification);
    const starts = startsWithText(slice(this.file, comment.labelSpan), "oxlint");
    parents.push(
      new Parent(
        comment.span,
        /* list */ text,
        /* listSpan */ comment.value,
        names.moved(),
        justification,
        start,
        /* tool */ starts ? "oxlint" : "eslint",
      ),
    );
  }
}
