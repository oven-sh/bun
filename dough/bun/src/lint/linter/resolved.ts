"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Ref, failureOf, orderOf } from "../../../rust/core.ts";
import { boxed, identityOf } from "../../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../rust/vec.ts";
import { int, letters, subarray, u64 } from "dough";
import { ThrownVecU8 } from "../../common/records.ts";
import { Severity } from "../context.ts";
import type { Configuration } from "../js-plugin/eslint.ts";
import { type Processor, Route } from "../js-plugin/processor.ts";
import type { Configured, FileSettings, Plugin as JsPluginRulesPlugin, RulesRule } from "../js-plugin/rules.ts";
import { LanguageOptions, Parser } from "../language.ts";
import type { Dialect } from "../languages.ts";
import { type Eslint8, isBuiltInPlugin } from "./config/eslintrc.ts";
import type { InstancesInstance } from "./instances.ts";
import { RuleIdKind, ruleIdToVec } from "./message.ts";
import { type Registry, formattingRule, parseRuleId } from "./registry.ts";
import { placeholder, validate } from "./schema/index.ts";
import type { Ran } from "../oxlint-order.ts";
import {
  type Meta,
  PLUGIN_ALL,
  Plugin as LintRulePlugin,
  pluginFromPrefix,
  pluginIsAlwaysAvailable,
  pluginIsWhole,
  pluginSpellings,
} from "../rule.ts";
import type { File, Listeners, RuleEntry } from "../runner.ts";
import { LineBreaks } from "../source.ts";
import type { DynAny } from "../../model/core/any.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsBool, jsonAsObject, jsonAsStr, jsonClone, jsonEq, jsonGet } from "../../sema/json.ts";
import { scriptKindFromFileName } from "../../sema/resolve.ts";

export function ptrResolvedConfigEq(self: Pinned<ResolvedConfig> | null, other: Pinned<ResolvedConfig> | null): boolean {
  return self === other;
}

export function ptrResolvedConfigHash(self: Pinned<ResolvedConfig> | null, other: Pinned<FxHasher>): void {
  other.writeUsize(identityOf(self));
}

/** ESLint's `linterOptions`. */
export class LinterOptions implements Value {
  constructor(
    /** Config comments are ignored, and each one is reported. */
    public noInlineConfig: boolean,
    public reportUnusedDisableDirectives: Severity,
    public reportUnusedInlineConfigs: Severity,
  ) {}

  copy(): LinterOptions {
    return new LinterOptions(this.noInlineConfig, this.reportUnusedDisableDirectives, this.reportUnusedInlineConfigs);
  }

  become(this: Pinned<LinterOptions>, other: LinterOptions): void {
    this.noInlineConfig = other.noInlineConfig;
    this.reportUnusedDisableDirectives = other.reportUnusedDisableDirectives;
    this.reportUnusedInlineConfigs = other.reportUnusedInlineConfigs;
  }

  /** Matches ESLint's default config. */
  static default(): LinterOptions {
    return new LinterOptions(false, Severity.Warn, Severity.Off);
  }

  /** Merges ESLint's `linterOptions` into `self`. Missing keys keep their current value. */
  mergeJson(this: Pinned<LinterOptions>, json: Json): void {
    const json2 = jsonGet(json, letters("noInlineConfig"));
    const value = json2 !== null ? jsonAsBool(json2) : null;
    if (value !== null) this.noInlineConfig = value;
    const value2 = jsonGet(json, letters("reportUnusedDisableDirectives"));
    if (value2 !== null && value2.kind === JsonKind.Bool) {
      this.reportUnusedDisableDirectives = value2.value ? Severity.Warn : Severity.Off;
    } else if (value2 !== null) {
      const severity = severityOf(value2);
      if (severity !== null) this.reportUnusedDisableDirectives = severity;
    }
    const json3 = jsonGet(json, letters("reportUnusedInlineConfigs"));
    const severity = json3 !== null ? severityOf(json3) : null;
    if (severity !== null) this.reportUnusedInlineConfigs = severity;
  }
}

/** `0`, `1`, `2`, `"off"`, `"warn"`, `"error"` */
export function severityOf(value: Json): Severity | null {
  switch (value.kind) {
    case JsonKind.Number:
      if (value.value === 0) return Severity.Off;
      if (value.value === 1) return Severity.Warn;
      if (value.value === 2) return Severity.Error;
      break;
    case JsonKind.String: {
      const s = value.value;
      if (isText(s.bytes(), "off")) return Severity.Off;
      if (isText(s.bytes(), "warn")) return Severity.Warn;
      if (isText(s.bytes(), "error")) return Severity.Error;
      return null;
    }
  }
  return null;
}

/** An entry of ESLint's `rules`. */
export class ConfiguredRule implements Value {
  readonly instanceAt: Inline<Lasting<(u32 | null)[]>, 1>;

  get instance(): InstancesInstance | null {
    return this.instanceAt[0];
  }

  set instance(x: InstancesInstance | null) {
    this.instanceAt[0] = x;
  }

  readonly optionsErrorAt: Inline<Lasting<(Bytes | null | undefined)[]>, 1>;

  get optionsError(): Bytes | null | undefined {
    return this.optionsErrorAt[0];
  }

  set optionsError(x: Bytes | null | undefined) {
    this.optionsErrorAt[0] = x;
  }

  constructor(
    public entry: RuleEntry,
    public severity: Severity,
    /** The array elements after the severity. */
    public options: Lasting<Json[]>,
    /** `RuleSetting.defaults`. A config comment's options are merged over these. `options` already includes them. */
    readonly defaults: Inline<Pinned<Vec<Json>>>,
    /**
     * The rule built from `options`, set the first time a linter runs it. It points into that linter's table, so a
     * config belongs to one linter.
     */
    instance: InstancesInstance | null,
    /**
     * The error ESLint's rule throws for these options even though its schema accepts them, from
     * `Rule.validate`. ESLint stops at the first file the rule runs on (see
     * `LintResult.thrown`). Computed the first time a linter runs the rule.
     */
    optionsError: Bytes | null | undefined,
    /** See `ConfiguredRule.reportedAs`. */
    public reportedAs: Pinned<Meta>,
    /** See `ConfiguredRule.name`. */
    public name: Bytes | null,
    /** See `ConfiguredRule.orElse`. */
    public orElse: Gc<Ref<ConfiguredJsRule>> | null,
  ) {
    this.instanceAt = [instance];
    this.optionsErrorAt = [optionsError];
  }

  moved(): ConfiguredRule {
    return new ConfiguredRule(
      this.entry,
      this.severity,
      this.options,
      this.defaults.moved(),
      this.instance,
      this.optionsError,
      this.reportedAs,
      this.name,
      this.orElse,
    );
  }

  become(this: Pinned<ConfiguredRule>, other: ConfiguredRule): void {
    this.entry = other.entry;
    this.severity = other.severity;
    this.options = other.options;
    this.defaults.become(other.defaults);
    this.instance = other.instance;
    this.optionsError = other.optionsError;
    this.reportedAs = other.reportedAs;
    this.name = other.name;
    this.orElse = other.orElse;
  }

  clone(this: Pinned<ConfiguredRule>): ConfiguredRule {
    const orElse = this.orElse;
    return new ConfiguredRule(
      this.entry,
      this.severity,
      this.options,
      vecOf(this.defaults.all().map(x => jsonClone(x))),
      this.instance,
      this.optionsError,
      this.reportedAs,
      this.name,
      orElse !== null ? boxed(orElse.value) : null,
    );
  }

  static new(entry: RuleEntry, severity: Severity, options: Lasting<Json[]>): ConfiguredRule {
    "use inline";
    return new ConfiguredRule(
      entry,
      severity,
      options,
      /* defaults */ new Vec<Json>(),
      /* instance */ null,
      /* optionsError */ undefined,
      /* reportedAs */ entry.meta,
      /* name */ null,
      /* orElse */ null,
    );
  }

  withDefaults(this: Pinned<ConfiguredRule>, defaults: Pinned<Vec<Json>>): ConfiguredRule {
    "use inline";
    this.defaults.become(defaults);
    return this.moved();
  }

  reportAs(this: Pinned<ConfiguredRule>, meta: Pinned<Meta>): ConfiguredRule {
    "use inline";
    this.reportedAs = meta;
    return this.moved();
  }

  /**
   * The name the config gave it, if it's an extra named instance of the rule. See
   * `RuleId.Named`.
   */
  getName(this: Pinned<ConfiguredRule>): Bytes | null {
    return this.name;
  }

  named(this: Pinned<ConfiguredRule>, name: Bytes | null): ConfiguredRule {
    "use inline";
    this.name = name;
    return this.moved();
  }

  /**
   * The package's rule that this one replaces. It runs on the files this one [hands
   * back](crate::ast::File::hand_back).
   */
  getOrElse(this: Pinned<ConfiguredRule>): ConfiguredJsRule | null {
    "use inline";
    const orElse2 = this.orElse;
    return orElse2 !== null ? orElse2.value : null;
  }

  or(this: Pinned<ConfiguredRule>, rule: ConfiguredJsRule | null): ConfiguredRule {
    "use inline";
    this.orElse = rule !== null ? boxed(rule) : null;
    return this.moved();
  }
}

/** An entry of ESLint's `rules` for a rule of a JavaScript plugin. */
export class ConfiguredJsRule implements Value {
  constructor(
    /** The rule, with its default options merged into `options`. */
    readonly configured: Pinned<Configured>,
    readonly severity: Severity,
    /** The array elements after the severity. */
    readonly options: Lasting<Json[]>,
    /** How many of `ResolvedConfig.rules` come before it in the config. */
    readonly position: usize,
  ) {}
}

/** An entry of ESLint's `rules` for a [formatting rule](formatting_rule), which never runs. */
export class FormattingRule implements Value {
  constructor(
    readonly rule: [string, u16],
    readonly severity: Severity,
    /** The array elements after the severity. Not validated. */
    readonly options: Pinned<Vec<Json>>,
    /** How many of `ResolvedConfig.rules` and of `ResolvedConfig.jsRules` come before it in the config. */
    readonly position: [usize, usize],
  ) {}

  clone(): FormattingRule {
    return new FormattingRule(this.rule, this.severity, vecOf(this.options.all().map(x => jsonClone(x))), this.position);
  }
}

/** An entry of ESLint's `rules`. */
export const enum EntryKind {
  Native,
  Js,
  Formatting,
}
export type Entry =
  | { readonly kind: EntryKind.Native; readonly value: Pinned<ConfiguredRule> }
  | { readonly kind: EntryKind.Js; readonly value: ConfiguredJsRule }
  | { readonly kind: EntryKind.Formatting; readonly value: FormattingRule };

/**
 * Like `formattingRule`, but returns `null` if `id` refers to some other rule: one from a plugin the built-in rules
 * don't replace (which includes every plugin in `foreign`), or one from `--rulesdir`.
 */
export function findFormattingRule(
  registry: Pinned<Registry>,
  id: Bytes,
  foreign: Lasting<Bytes[]>,
  jsPlugins: Lasting<Pinned<JsPluginRulesPlugin>[]>,
): [string, u16] | null {
  const rule = formattingRule(id);
  if (rule === null) return null;
  const prefix = parseRuleId(id)[0];
  const isOtherRule =
    !registry.replacesPlugin(prefix) ||
    foreign.some(x => isSame(x, prefix)) ||
    (prefix.length === 0 && findJsRule(jsPlugins, id) !== undefined);
  return !isOtherRule ? rule : null;
}

export function findJsRule(plugins: Lasting<Pinned<JsPluginRulesPlugin>[]>, id: Bytes): Pinned<RulesRule> | null | undefined {
  const [prefix, name] = parseRuleId(id);
  const plugin = plugins.find(item => isSame(item.name, prefix)) ?? null;
  if (plugin === null) return undefined;
  // `--rulesdir` rules have no prefix, and neither do ESLint's core rules.
  const found = plugin.rule(name);
  if (found === null && prefix.length === 0) return undefined;
  return found;
}

/** State shared by every file that uses a config. */
export class Prepared implements Value {
  constructor(
    /** The enabled rules. */
    readonly on: Inline<Lasting<u64[]>, 24>,
    /** The enabled rules in config order. With an oxlint config, they're sorted by oxlint's rule numbers instead. */
    readonly order: Lasting<Slot[]>,
    /** Each rule's listeners, indexed like `order`. */
    readonly listeners: Inline<Pinned<Listeners>>,
    /** The rule instances, indexed like `order`. The linter builds this list and knows its concrete type. */
    readonly rules: DynAny,
    /** The error thrown by the first rule that rejects its options. */
    readonly optionsError: Bytes | null,
    /** The enabled rules that need types. */
    readonly typed: Lasting<Pinned<Meta>[]>,
    /** True if an enabled rule needs the module graph, which means a file may be linted again. */
    readonly needsModules: boolean,
  ) {}

  clone(this: Pinned<Prepared>): Prepared {
    return new Prepared(
      this.on.slice(),
      this.order.map(x => x.clone()),
      this.listeners.clone(),
      this.rules,
      this.optionsError,
      this.typed.slice(),
      this.needsModules,
    );
  }
}

export class Slot implements Value {
  constructor(
    /** Index in `ResolvedConfig.rules`. */
    readonly at: u32,
    /** The rule's number in the linter's rule set. */
    readonly number: u16,
    /** With an oxlint config, how oxlint runs the rule. Otherwise only `when` is meaningful. */
    readonly inOxlint: Ran,
    readonly severity: Severity,
  ) {}

  clone(): Slot {
    return new Slot(this.at, this.number, this.inOxlint.clone(), this.severity);
  }
}

/** True if the rule resolves imports according to `settings["import/resolver"]`. */
export function needsResolver(meta: Pinned<Meta>): boolean {
  return meta.plugin === LintRulePlugin.Import && meta.needsModules;
}

function skippedCmp(self: Skipped, other: Skipped): int {
  return orderOf(self, other);
}

/** `ResolvedConfig.skipped` */
export const enum Skipped {
  None,
  /** Only rules of oxlint's `jsdoc` plugin, which report nothing in a file without a `/**` comment. */
  OnlyJsdoc,
  Any,
}

/** A file's config. Equivalent to what ESLint's `configs.getConfig(path)` returns. */
export class ResolvedConfig implements Value {
  readonly preparedAt: Inline<Lasting<(Pinned<Prepared> | null)[]>, 1>;

  get prepared(): Pinned<Prepared> | null {
    return this.preparedAt[0];
  }

  set prepared(x: Pinned<Prepared> | null) {
    this.preparedAt[0] = x;
  }

  constructor(
    /** `languageOptions` and `settings`. */
    readonly language: Inline<Pinned<LanguageOptions>>,
    readonly linter: Inline<Pinned<LinterOptions>>,
    /** In config order, which is the order the rules run in. */
    readonly rules: Inline<Pinned<Records<ConfiguredRule>>>,
    /** Built from `rules` the first time a linter uses this config. A config belongs to one linter. */
    prepared: Pinned<Prepared> | null,
    /** True if any of `rules` has a [name](ConfiguredRule::name). */
    public hasNamedRules: boolean,
    /** `ResolvedConfig.mayHandBack` */
    public mayHandBack: boolean,
    /**
     * The file the plugin was loaded from, for the first enabled rule that [replaces a package's
     * rule](ConfiguredRule::or_else). `null` if the config didn't load the plugin from a module file.
     */
    public packageModule: Bytes | null,
    /** True if `settings["import/resolver"]` lists a resolver the built-in rules can't emulate. */
    public hasUnknownResolver: boolean,
    /**
     * JavaScript plugin rules, including disabled ones. They run only if
     * `LintOptions.jsPlugins` is set.
     */
    readonly jsRules: Inline<Pinned<Vec<ConfiguredJsRule>>>,
    /** Formatting rules, including disabled ones. `bun fmt` does their job. */
    readonly formattingRules: Inline<Pinned<Vec<FormattingRule>>>,
    /** Plugins with [no built-in rules](Plugin::has_no_rules) whose rules oxlint's `categories` turn on. */
    readonly pluginsWithoutRules: Inline<Pinned<Vec<LintRulePlugin>>>,
    /** The parts of `language` that JavaScript plugin rules see. Set if `jsPlugins` isn't empty. */
    public jsSettings: Pinned<FileSettings> | null,
    /** Like `jsSettings`, for `LanguageOptions.withoutModuleSyntax`. */
    public jsSettingsWithoutModuleSyntax: Pinned<FileSettings> | null,
    /**
     * The JavaScript plugins whose rules the config and the file's comments can refer to. Each one shadows the
     * built-in plugin with the same name.
     */
    readonly jsPlugins: Inline<Pinned<Vec<Pinned<JsPluginRulesPlugin>>>>,
    /** Configured plugins that aren't built in, by rule prefix. Their rules are skipped. */
    readonly foreignPlugins: Inline<Pinned<Vec<Bytes>>>,
    /** An `eslint.config.js`'s plugins as `--print-config` prints them (`prefix:name@version`), without ESLint's own. */
    readonly printedPlugins: Inline<Pinned<Vec<Bytes>>>,
    /** True if any rule that doesn't exist is skipped, whatever its name. */
    readonly skipsUnknownRules: boolean,
    /**
     * Tells whether any enabled rule is skipped for this file. If so, we can't know that an `eslint-disable` without
     * rule names is unused.
     */
    public skipped: Skipped,
    /**
     * With ESLint 8 config files: the enabled rules that have no definition, in config order. Each one is reported at
     * the start of the file.
     */
    readonly missingRules: Inline<Pinned<Vec<Bytes>>>,
    /** True if an ESLint rule that typescript-eslint extends resolves to the extension, as in oxlint. */
    readonly prefersTypescriptRules: boolean,
    /**
     * True if there's no ESLint or oxlint config, so every built-in rule is available [under any of its
     * names](Registry::find_by_any_name).
     */
    readonly hasEveryRule: boolean,
    /**
     * True if `oxlint-disable` and the like work as `eslint-disable` does. ESLint ignores them, so they're ignored
     * with an ESLint config.
     */
    readonly understandsOxlintComments: boolean,
    /**
     * The built-in plugins registered by the config objects that apply to the file. For ESLint, no other plugin's
     * rules exist there, so a comment can't refer to them. `null` means all plugins, as with `.oxlintrc.json`.
     */
    public plugins: Pinned<Vec<LintRulePlugin>> | null,
    /** `language`, if it's configured: `js/js`, `json/json`, .. */
    public languageName: Bytes | null,
    /** `languageOptions`, if the language isn't JavaScript. That language defines their meaning. */
    public otherLanguageOptions: Json | null,
    /**
     * The language that `languageName` refers to, if it isn't JavaScript and Bun lints the file itself:
     * `Route.Language`.
     */
    public dialect: Dialect | null,
    /** The language's line breaks, for every `Route`. Defaults to ECMAScript's if Bun doesn't know the language. */
    public lineBreaks: LineBreaks,
    /** The name of the `processor`, if one is configured. */
    public processor: Bytes | null,
    /** Where to load the processor from, if the config is an `eslint.config.js`. */
    public processorLocation: Pinned<Processor> | null,
    /**
     * True if one of the plugins is eslint-plugin-html. Loading it patches ESLint's `Linter` to extract the scripts
     * from an HTML file.
     */
    public changesLinter: boolean,
    /**
     * This whole config for ESLint's own `Linter`, if that's what lints the file (`Route.Eslint`) and the config
     * can be serialized as JSON.
     */
    public forEslint: Pinned<Configuration> | null,
    /** ESLint's error message, if the config is invalid and ESLint would refuse to run. */
    public error: Pinned<Buf> | null,
  ) {
    this.preparedAt = [prepared];
  }

  moved(): ResolvedConfig {
    return new ResolvedConfig(
      this.language.moved(),
      this.linter.copy(),
      this.rules.moved(),
      this.prepared,
      this.hasNamedRules,
      this.mayHandBack,
      this.packageModule,
      this.hasUnknownResolver,
      this.jsRules.moved(),
      this.formattingRules.moved(),
      this.pluginsWithoutRules.moved(),
      this.jsSettings,
      this.jsSettingsWithoutModuleSyntax,
      this.jsPlugins.moved(),
      this.foreignPlugins.moved(),
      this.printedPlugins.moved(),
      this.skipsUnknownRules,
      this.skipped,
      this.missingRules.moved(),
      this.prefersTypescriptRules,
      this.hasEveryRule,
      this.understandsOxlintComments,
      this.plugins,
      this.languageName,
      this.otherLanguageOptions,
      this.dialect,
      this.lineBreaks,
      this.processor,
      this.processorLocation,
      this.changesLinter,
      this.forEslint,
      this.error,
    );
  }

  clone(this: Pinned<ResolvedConfig>): ResolvedConfig {
    const prepared = this.prepared;
    const plugins = this.plugins;
    const languageName = this.languageName;
    const json = this.otherLanguageOptions;
    const processor = this.processor;
    const error = this.error;
    return new ResolvedConfig(
      this.language.clone(),
      this.linter.copy(),
      recordsOver(recordsMade(this.rules.length, i => pinned(this.rules.room[i].clone()))),
      prepared !== null ? prepared.clone() : null,
      this.hasNamedRules,
      this.mayHandBack,
      this.packageModule,
      this.hasUnknownResolver,
      this.jsRules.clone(),
      vecOf(this.formattingRules.all().map(x => x.clone())),
      this.pluginsWithoutRules.clone(),
      this.jsSettings,
      this.jsSettingsWithoutModuleSyntax,
      this.jsPlugins.clone(),
      vecOf(this.foreignPlugins.all().map(x => kept(x))),
      vecOf(this.printedPlugins.all().map(x => kept(x))),
      this.skipsUnknownRules,
      this.skipped,
      vecOf(this.missingRules.all().map(x => kept(x))),
      this.prefersTypescriptRules,
      this.hasEveryRule,
      this.understandsOxlintComments,
      plugins !== null ? plugins.clone() : null,
      languageName !== null ? kept(languageName) : null,
      /* otherLanguageOptions */ json !== null ? jsonClone(json) : null,
      this.dialect,
      this.lineBreaks,
      processor !== null ? kept(processor) : null,
      this.processorLocation,
      this.changesLinter,
      this.forEslint,
      error !== null ? error.clone() : null,
    );
  }

  rule(this: Pinned<ResolvedConfig>, entry: RuleEntry): Pinned<ConfiguredRule> | null {
    const { plugin, name } = entry.meta;
    return this.rules.all().find(item => item.name === null && item.entry.meta.plugin === plugin && item.entry.meta.name === name) ?? null;
  }

  /** True if any enabled rule satisfies `isMatch`. */
  hasEnabled(this: Pinned<ResolvedConfig>, isMatch: (a: Pinned<Meta>) => boolean): boolean {
    let left = this.rules.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (item.severity === Severity.Off) continue;
      if (isMatch(item.entry.meta)) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** Returns the rule instance whose `ConfiguredRule.name` is `id`. Only the config can create named instances. */
  namedRule(this: Pinned<ResolvedConfig>, id: Bytes): Pinned<ConfiguredRule> | null {
    let left = this.rules.all();
    let found: Pinned<ConfiguredRule> | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (!this.hasNamedRules) continue;
      const name = item.name;
      if (name !== null && isSame(name, id)) {
        found = item;
        break;
      }
    }
    return found;
  }

  /**
   * Returns `jsSettings` or `jsSettingsWithoutModuleSyntax`, whichever matches `file`'s source type. `file`
   * must use this config.
   */
  jsSettingsOf(this: Pinned<ResolvedConfig>, file: File): Pinned<FileSettings> | null {
    "use inline";
    if (file.language.sourceType === this.language.sourceType) return this.jsSettings;
    return this.jsSettingsWithoutModuleSyntax;
  }

  validateLanguageOptions(this: Pinned<ResolvedConfig>, languageOptions: Json): void {
    const result = failureOf(() => LanguageOptions.validateJson(languageOptions), ThrownVecU8);
    if (result instanceof ThrownVecU8) {
      const message = result.error;
      this.error = concat(letters('Key "languageOptions": '), message.bytes());
    }
  }

  /** ESLint's `validateRulesConfig` for one rule. The first error is kept. */
  validate(this: Pinned<ResolvedConfig>, entry: RuleEntry, name: Bytes | null, severity: Severity, options: Lasting<Json[]>): void {
    // The schemas come from ESLint's rules and don't predict what oxlint rejects. Its rules accept other values and
    // shapes (`"import/max-dependencies": ["error", 2]`, `"sort-keys": ["asc", { "minKeys": 1 }]`) and ignore what
    // they don't recognize. Rejecting options oxlint accepts would fail a run that works with oxlint, so with an
    // oxlint config nothing is validated and the rule gets the options as they are.
    if (severity === Severity.Off || this.error !== null || entry.meta.followsOxlint || this.prefersTypescriptRules || this.hasEveryRule)
      return;
    // No schema allows a BigInt, and `JSON.stringify` throws on it while ESLint builds the error message.
    let found: Bytes | null = null;
    for (const option of options) {
      const optionPlaceholder = placeholder(option);
      if (optionPlaceholder !== null) {
        found = optionPlaceholder;
        break;
      }
    }
    if (found !== null && isText(found, "bigint")) {
      this.error = Buf.ofText("TypeError: Do not know how to serialize a BigInt");
      // The driver has already validated these options and prints its own error messages.
      return;
    }
    const result2 = failureOf(() => validate(entry.meta, options, false), ThrownVecU8);
    if (result2 instanceof ThrownVecU8) {
      const lines = result2.error;
      const id = name !== null ? pinned(Buf.of(name)) : pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: entry.meta }));
      this.error = concat(letters('Key "rules": Key "'), id.bytes(), letters('":\n'), lines.bytes());
    }
  }

  /**
   * Looks up the JavaScript plugin rule that the config, or a comment in one of its files, calls `id`. Returns
   * `Some(None)` if the plugin exists but has no such rule.
   */
  findJsRule(this: Pinned<ResolvedConfig>, id: Bytes): Pinned<RulesRule> | null | undefined {
    return findJsRule(this.jsPlugins.all(), id);
  }

  jsRule(this: Pinned<ResolvedConfig>, rule: Pinned<RulesRule>): ConfiguredJsRule | null {
    return this.jsRules.all().find(item => item.configured.rule === rule) ?? null;
  }

  /** Looks up the built-in rule that the config, or a comment in one of its files, calls `id`. */
  findRule(this: Pinned<ResolvedConfig>, registry: Pinned<Registry>, id: Bytes): RuleEntry | null {
    // A foreign plugin shadows the built-in plugin with the same prefix.
    const prefix = parseRuleId(id)[0];
    if (this.foreignPlugins.all().some(x => isSame(x, prefix))) return null;
    if (this.hasEveryRule) return registry.findByAnyName(id);
    const preferring = registry.findPreferring(id, this.prefersTypescriptRules);
    const found = preferring !== null && !(this.hasUnknownResolver && needsResolver(preferring.meta)) ? preferring : null;
    const plugins = this.plugins;
    if (plugins !== null) {
      if (found !== null) {
        const plugin = found.meta.plugin;
        return pluginIsAlwaysAvailable(plugin) || plugins.all().includes(plugin) ? found : null;
      }
      return null;
    }
    if (found !== null || !this.prefersTypescriptRules) return found;
    // For these two plugins oxlint ignores the prefix and looks the rule up by name: `no-explicit-any` is
    // `typescript/no-explicit-any`, and `@typescript-eslint/no-undef` is `no-undef`.
    const [plugin, name] = parseRuleId(id);
    const isKnown =
      plugin.length === 0 ||
      isText(plugin, "eslint") ||
      isText(plugin, "typescript") ||
      isText(plugin, "typescript-eslint") ||
      isText(plugin, "@typescript-eslint");
    if (!isKnown) return null;
    return registry.get(LintRulePlugin.TypeScript, name) ?? registry.get(LintRulePlugin.Eslint, name);
  }

  /** Records that `categories` turn on rules of `plugin`, which has [no built-in rules](Plugin::has_no_rules). */
  skipRulesOf(this: Pinned<ResolvedConfig>, plugin: LintRulePlugin): void {
    if (!this.pluginsWithoutRules.all().includes(plugin)) this.pluginsWithoutRules.push(plugin);
    this.skip(plugin === LintRulePlugin.Jsdoc);
  }

  /** Records that an enabled rule is skipped. `isJsdocRule` is true for a rule of oxlint's `jsdoc` plugin. */
  skip(this: Pinned<ResolvedConfig>, isJsdocRule: boolean): void {
    "use inline";
    const other = this.skipped;
    const resolvedSkipped = isJsdocRule ? Skipped.OnlyJsdoc : Skipped.Any;
    this.skipped = skippedCmp(resolvedSkipped, other) < 0 ? other : resolvedSkipped;
  }

  /**
   * Looks up the formatting rule that a comment in one of the config's files calls `id`. See
   * `findFormattingRule`. oxlint has no such rules.
   */
  formattingRule(this: Pinned<ResolvedConfig>, registry: Pinned<Registry>, id: Bytes): [string, u16] | null {
    const rule = findFormattingRule(registry, id, this.foreignPlugins.all(), this.jsPlugins.all());
    if (rule === null) return null;
    const plugin = pluginFromPrefix(parseRuleId(id)[0]);
    if (plugin === null) return null;
    const hasPlugin = pluginIsAlwaysAvailable(plugin) || this.plugins === null || this.plugins.all().includes(plugin);
    return hasPlugin && !this.prefersTypescriptRules ? rule : null;
  }

  /**
   * True if the rule `id`, which isn't built in, is skipped silently. That's the case if its plugin is configured
   * and is either not built in or only partly built in.
   */
  isForeign(this: Pinned<ResolvedConfig>, id: Bytes): boolean {
    const prefix = parseRuleId(id)[0];
    let isImplementedInPart: boolean;
    if (this.hasEveryRule) {
      let found: boolean = false;
      for (const item of PLUGIN_ALL) {
        if (!pluginSpellings(item).some(x => isText(prefix, x))) continue;
        if (!pluginIsWhole(item)) {
          found = true;
          break;
        }
      }
      isImplementedInPart = found;
    } else {
      const plugin = pluginFromPrefix(prefix);
      isImplementedInPart = plugin !== null && !pluginIsWhole(plugin) && (this.plugins === null || this.plugins.all().includes(plugin));
    }
    return this.skipsUnknownRules || isImplementedInPart || this.foreignPlugins.all().some(x => isSame(x, prefix));
  }

  /** True if `language` is ESLint's own JavaScript language. */
  isJavascript(this: Pinned<ResolvedConfig>): boolean {
    "use inline";
    const languageName = this.languageName;
    return languageName === null || isText(languageName, "@/js") || isText(languageName, "js/js");
  }

  /** ESLint's `normalizeLanguageName` */
  normalizedLanguageName(this: Pinned<ResolvedConfig>): Bytes {
    "use inline";
    const name = this.languageName;
    if (name === null || (name !== null && isText(name, "@/js"))) return letters("js/js");
    return name;
  }

  /** ESLint's `doesRuleSupportLanguage` */
  supportsLanguage(this: Pinned<ResolvedConfig>, rule: Pinned<Meta>): boolean {
    const name = this.normalizedLanguageName();
    return rule.languages.length === 0 || rule.isOnInAnyLanguage || rule.languages.some(x => isText(name, x));
  }

  /** True if some files with this config may take `Route.Eslint`. */
  mayRouteToEslint(this: Pinned<ResolvedConfig>): boolean {
    return !this.isJavascript() || this.language.parser === Parser.Other || this.changesLinter;
  }

  /**
   * Returns how the file at `path` is linted, ignoring any processor. This is also the route of a processor's
   * output.
   */
  routeWithoutProcessor(this: Pinned<ResolvedConfig>, path: Bytes): Route {
    const isParsedNatively = (this.language.parser !== Parser.Other && !this.changesLinter) || scriptKindFromFileName(path) !== null;
    const x = this.isJavascript() && isParsedNatively;
    if (x) return Route.Native;
    if (!x && this.dialect !== null) return Route.Language;
    return Route.Eslint;
  }

  /**
   * Returns how the file at `path` is linted. With a processor, neither the language nor the parser reads the file
   * itself.
   */
  route(this: Pinned<ResolvedConfig>, path: Bytes): Route {
    "use inline";
    const route = this.routeWithoutProcessor(path);
    const processor = this.processor;
    if ((route === Route.Native || route === Route.Language || route === Route.Eslint) && processor !== null) return Route.Processor;
    return route;
  }

  /**
   * Builds a config from a single ESLint config object, without matching `files` or `ignores`. Reads `rules`,
   * `languageOptions`, `linterOptions`, `settings`, and `plugins` as an array of the prefixes of plugins that aren't
   * built in. Rules that don't exist are added to `unknown`.
   */
  static fromJson(registry: Pinned<Registry>, json: Json, unknown_: Pinned<Vec<Bytes>>): ResolvedConfig {
    const null_: Json = { kind: JsonKind.Null };
    const language = pinned(
      LanguageOptions.fromJson(jsonGet(json, letters("languageOptions")) ?? null_, jsonGet(json, letters("settings")) ?? null_),
    );
    const config = pinned(
      new ResolvedConfig(
        language.moved(),
        LinterOptions.default(),
        /* rules */ new Records<ConfiguredRule>(),
        /* prepared */ null,
        /* hasNamedRules */ false,
        /* mayHandBack */ false,
        /* packageModule */ null,
        /* hasUnknownResolver */ false,
        /* jsRules */ new Vec<ConfiguredJsRule>(),
        new Vec<FormattingRule>(),
        /* pluginsWithoutRules */ new Vec<LintRulePlugin>(),
        /* jsSettings */ null,
        /* jsSettingsWithoutModuleSyntax */ null,
        /* jsPlugins */ new Vec<Pinned<JsPluginRulesPlugin>>(),
        /* foreignPlugins */ new Vec<Bytes>(),
        /* printedPlugins */ new Vec<Bytes>(),
        /* skipsUnknownRules */ false,
        Skipped.None,
        /* missingRules */ new Vec<Bytes>(),
        /* prefersTypescriptRules */ false,
        /* hasEveryRule */ false,
        /* understandsOxlintComments */ false,
        /* plugins */ null,
        /* languageName */ null,
        /* otherLanguageOptions */ null,
        /* dialect */ null,
        LineBreaks.EcmaScript,
        /* processor */ null,
        /* processorLocation */ null,
        /* changesLinter */ false,
        /* forEslint */ null,
        /* error */ null,
      ),
    );
    config.validateLanguageOptions(jsonGet(json, letters("languageOptions")) ?? null_);
    const linter = jsonGet(json, letters("linterOptions"));
    if (linter !== null) config.linter.mergeJson(linter);
    const json2 = jsonGet(json, letters("plugins"));
    const jsons = json2 !== null ? jsonAsArray(json2) : null;
    const all: Lasting<Json[]> = jsons !== null ? jsons : [];
    for (const plugin of all) {
      const plugin2 = jsonAsStr(plugin);
      if (plugin2 !== null) config.foreignPlugins.push(kept(plugin2));
    }
    const json3 = jsonGet(json, letters("rules"));
    const bufs = json3 !== null ? jsonAsObject(json3) : null;
    const bufs2: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    for (const [id, value] of bufs2) {
      const entry = registry.find(id.bytes());
      if (entry === null) {
        unknown_.push(kept(id.bytes()));
        continue;
      }
      const jsons: Lasting<Json[]> = value.kind === JsonKind.Array ? value.value.all() : [value];
      const severity: Severity | null = jsons.length > 0 ? severityOf(jsons[0]) : null;
      if (severity === null) continue;
      config.configure(entry, severity, subarray(jsons, 1));
    }
    return config.moved();
  }

  /**
   * Adds one `rules` entry for a caller that has the rule itself instead of its name. Only the test suites use it,
   * and it's not a second way to read `rules`. `options` are the array elements after the severity.
   */
  configure(this: Pinned<ResolvedConfig>, entry: RuleEntry, severity: Severity, options: Lasting<Json[]>): void {
    const options2 = vecOf(options.map(x => jsonClone(x))).all();
    this.validate(entry, null, severity, options2);
    this.rules.push(ConfiguredRule.new(entry, severity, options2));
    this.preparedAt[0] = null;
  }

  /** True if `rule` is off and has the options that `Legacy.defaults` has for it, i.e. no file turned it on. */
  onlyHasDefaults(this: Pinned<ResolvedConfig>, rule: Pinned<ConfiguredRule>): boolean {
    const id = pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: rule.entry.meta }));
    const eslint = this.language.eslint8;
    let defaults: Lasting<Json[]> | null;
    if (eslint !== null) {
      const f = (it: Pinned<Eslint8>): Lasting<Json[]> | null => {
        const json = jsonGet(it.defaults, id.bytes());
        if (json === null) return null;
        return jsonAsArray(json);
      };
      defaults = f(eslint);
    } else {
      defaults = null;
    }
    return rule.severity === Severity.Off && defaults !== null && isSameList(defaults, rule.options, (x, y) => jsonEq(x, y));
  }

  /** True if the config is an ESLint 8 config that has no definition for the rule that it or a comment calls `id`. */
  lacksRule(this: Pinned<ResolvedConfig>, id: Bytes): boolean {
    const eslint8 = this.language.eslint8;
    return eslint8 !== null && eslint8.lacksRule(id, this.jsPlugins.all());
  }

  /**
   * True if the built-in rules of the plugin `prefix` run in place of the package's, as with an `eslint.config.js`.
   * That's the case with an ESLint 8 config, where the package is only loaded for the rules that aren't built in.
   */
  prefersNativeRulesOf(this: Pinned<ResolvedConfig>, registry: Pinned<Registry>, prefix: Bytes): boolean {
    "use inline";
    return this.language.eslint8 !== null && isBuiltInPlugin(registry, prefix);
  }
}
