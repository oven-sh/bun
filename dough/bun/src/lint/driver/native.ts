"use on demand";
"use among threads";
import { Buf, concat, oneByte, utf8Of } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { Data, Kind0, Location, MetadataKind, Msg } from "../../ast/index.ts";
import { trim } from "../../bun-alloc/index.ts";
import {
  editDistance_U8CopiedIterU8,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOfCharUsize,
  withoutUtf8Bom,
} from "../../bun-core/string/immutable.ts";
import { utf8DecodedLenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import { Severity } from "../context.ts";
import type { BunfigRule, ValueOffsets } from "./bunfig.ts";
import { type Options, Wildcard } from "./cli.ts";
import { CATEGORIES, isCategory, pluginLonghand, severityName } from "./configs.ts";
import { read } from "./fs.ts";
import { printConfigObject } from "./print-config.ts";
import type { Plugin as JsPluginRulesPlugin } from "../js-plugin/rules.ts";
import { oxlintCategory } from "../linter/config/rc.ts";
import type { Linter } from "../linter/index.ts";
import { RuleIdKind, ruleIdToVec, writeJson } from "../linter/message.ts";
import { MissingKind, type Registry, parseRuleId } from "../linter/registry.ts";
import { severityOf } from "../linter/resolved.ts";
import { mistakeInOptions } from "../linter/schema/index.ts";
import { type Step, StepKind, cloneStep } from "../linter/schema/validate.ts";
import { resolve } from "../paths.ts";
import {
  FRAMEWORKS_PACKAGES,
  type Frameworks,
  type Meta,
  PLUGIN_ALL,
  Plugin as LintRulePlugin,
  pluginFramework,
  pluginIsAlwaysAvailable,
  pluginPrefix,
  pluginSpellings,
} from "../rule.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsObject, jsonAsStr, jsonClone, jsonEq, jsonGet, jsonIntoObject } from "../../sema/json.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";

const IS_BUILT_IN: Bytes = letters(
  ' is built in and has no rule of that name\n  To run a rule of the package, load it under another name in [lint]: plugins = [{ name = "',
);

/** An invalid rule setting, or a plugin that can't be used. */
export class Mistake implements Value {
  constructor(
    /** The text printed after `error: `. */
    readonly message: Pinned<Buf>,
    /** Byte offset in the bunfig. `null` if it came from the command line. */
    readonly at: usize | null,
  ) {}

  static new(message: Pinned<Buf>, at: usize | null): Mistake {
    return new Mistake(message, at);
  }

  /** Formats the error like Bun's other errors, with a code frame from `bunfig` (`Options.bunfig`). */
  print(cwd: Bytes, bunfig: Bytes, colors: boolean): Buf {
    let text2: Pinned<Buf>;
    try {
      text2 = read(resolve(cwd, bunfig).bytes());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      text2 = new Buf();
    }
    const text = withoutUtf8Bom(text2.bytes());
    const x = this.at;
    let location: Location | null;
    if (x !== null) {
      const f = (at: usize): Location | null => {
        if (at > text.length) return null;
        const before = cut(text, 0, at);
        const lastIndex = immutableLastIndexOfChar(before, 10);
        const start = lastIndex !== null ? lastIndex + 1 : 0;
        if (start > text.length) return null;
        const line = cut(text, start);
        const end = indexOfCharUsize(line, 10) ?? line.length;
        const buffer = pinned(Buf.of(bunfig));
        const x = ((immutableCountChar(before, 10) | 0) + 1) | 0;
        if (start > before.length) return null;
        const column = ((utf8DecodedLenUtf16(cut(before, start)) | 0) + 1) | 0;
        if (end > line.length) return null;
        const buffer2 = pinned(Buf.of(cut(line, 0, end)));
        return new Location(
          /* file */ buffer.bytes(),
          /* namespace */ letters("file"),
          /* lineText */ buffer2.bytes(),
          /* length */ 0,
          /* offset */ 0,
          /* line */ x,
          column,
        );
      };
      location = f(x);
    } else {
      location = null;
    }
    const message = new Msg(
      Kind0.Err,
      new Data({ kind: CowKind.Owned, value: pinned(this.message.clone()) }, location),
      { kind: MetadataKind.Build },
      /* notes */ [],
      /* redactSensitiveInformation */ false,
    );
    let printed: string = "";
    let x2: true | null;
    if (colors) {
      const ref = new Ref<string>(printed);
      const writeFormatString = message.writeFormatString(ref, true);
      printed = ref.value;
      x2 = writeFormatString;
    } else {
      const ref = new Ref<string>(printed);
      const writeFormatString = message.writeFormatString(ref, false);
      printed = ref.value;
      x2 = writeFormatString;
    }
    printed += utf8Of(10);
    return Buf.ofText(printed);
  }
}

/**
 * Error message for `id`, which is `name` with `plugin`'s prefix, when the plugin has no such rule. It's printed after
 * `error: `.
 */
function unknownPluginRule(plugin: Pinned<JsPluginRulesPlugin>, id: Bytes, name: Bytes): Buf {
  const skipped = plugin.name.length + 1;
  const all = plugin.rules.all();
  let best: [usize, Bytes] | null = null;
  let top: usize | null = null;
  for (const item of all) {
    const item2 = editDistance_U8CopiedIterU8(name, skipped <= item.id.length ? cut(item.id, skipped) : NOTHING);
    if (top === null || orderOf(item2, top) < 0) {
      best = [item2, item.id];
      top = item2;
    }
  }
  const closest = best !== null && best[0] <= Math.trunc(Math.max(name.length, 3) / 3) ? best : null;
  const message = pinned(concat(letters('Unknown rule "'), id, letters('"\n  ')));
  if (closest !== null) {
    const closest2 = closest[1];
    const buffer = pinned(concat(letters('Did you mean "'), closest2, letters('"?')));
    message.add(buffer.bytes());
  } else {
    const buffer = pinned(concat(letters('The plugin "'), plugin.name, letters('" has no rule by that name')));
    message.add(buffer.bytes());
  }
  return message.moved();
}

/** Where an unknown rule name came from. */
export const enum NameSource {
  Bunfig,
  Flag,
  Explain,
}

/** Error message for `id`, which isn't the name of any rule. Goes after `error: `. */
export function unknownRule(registry: Pinned<Registry>, id: Bytes, nameSource: NameSource): Buf {
  const prefix = parseRuleId(id)[0];
  // A rule for JSON or Markdown. `--rules` lists it, but only an ESLint config can assign its language to files.
  const ruleEntry = registry.find(id);
  const language = ruleEntry !== null ? (ruleEntry.meta.languages.length > 0 ? ruleEntry.meta.languages[0] : null) : null;
  if (language !== null)
    return concat(
      letters('"'),
      id,
      letters('" needs an ESLint config\n  Set language: "'),
      bytesNear(language),
      letters('" for the files in an eslint.config.js'),
    );
  const whyMissing = registry.whyMissing(id);
  switch (whyMissing.kind) {
    case MissingKind.Formatting:
      return concat(letters('"'), id, letters('" is a formatting rule\n  bun fmt does that'));
    case MissingKind.PluginHasNoRules: {
      const plugin = whyMissing.value;
      return concat(
        letters('"'),
        id,
        letters('" is not supported\n  bun lint has no '),
        bytesNear(pluginPrefix(plugin)),
        letters(" rules. To run eslint-plugin-"),
        bytesNear(pluginPrefix(plugin)),
        letters(", add it to plugins in [lint]"),
      );
    }
    case MissingKind.Unknown:
      if (whyMissing.value === null) {
        // `react` is also a name for the rules of react-hooks.
        let found: LintRulePlugin | null = null;
        for (const item of PLUGIN_ALL) {
          if (!pluginSpellings(item).some(x => isText(prefix, x))) continue;
          if (isText(prefix, pluginPrefix(item))) {
            found = item;
            break;
          }
        }
        let builtIn: LintRulePlugin | null;
        if (found !== null) {
          builtIn = found;
        } else {
          let plugin: LintRulePlugin | null = null;
          for (const item of PLUGIN_ALL) {
            if (!pluginSpellings(item).some(x => isText(prefix, x))) continue;
            plugin = item;
            break;
          }
          builtIn = plugin;
        }
        let hint: Pinned<Buf>;
        if (prefix.length === 0) {
          // These rules don't come from a package.
          hint = new Buf();
        } else if (builtIn !== null && (builtIn === LintRulePlugin.Eslint || builtIn === LintRulePlugin.Oxc)) {
          hint = new Buf();
        } else {
          done4: {
            if (builtIn !== null) {
              const plugin = builtIn as LintRulePlugin;
              if (pluginIsAlwaysAvailable(plugin)) {
                hint = new Buf();
                break done4;
              }
            }
            if (builtIn !== null && nameSource === NameSource.Explain) {
              hint = new Buf();
            } else if (builtIn !== null) {
              const plugin = builtIn as LintRulePlugin;
              const package_ = bytesNear(pluginPrefix(plugin));
              const package2 = pluginLonghand(package_) ?? pinned(Buf.of(package_));
              const all = pinned(new Buf());
              const bytess: Lasting<Bytes[]> = [
                letters("\n  "),
                prefix,
                IS_BUILT_IN,
                prefix,
                letters('-js", specifier = "'),
                package2.bytes(),
                letters('" }]'),
              ];
              for (const item of bytess) all.add(item);
              hint = all;
            } else if (builtIn === null && nameSource === NameSource.Bunfig) {
              hint = Buf.ofText("\n  To use a rule from an ESLint plugin, add the plugin to plugins in [lint]");
            } else if (builtIn === null && nameSource === NameSource.Flag) {
              hint = Buf.ofText("\n  To use a rule from an ESLint plugin, load the plugin with --plugin");
            } else {
              // Loaded or not, a plugin's rules are documented by the plugin itself.
              hint = Buf.ofText("\n  --explain has the built-in rules. For a rule from a plugin, see the plugin's docs");
            }
          }
        }
        return concat(letters('Unknown rule "'), id, letters('"'), hint.bytes());
      }
      if (whyMissing.value !== null) {
        const close = whyMissing.value;
        return concat(letters('Unknown rule "'), id, letters('"\n  Did you mean "'), close.bytes(), letters('"?'));
      }
      unreachable();
  }
  unreachable();
}

/** Error message for `invalid_value`, which isn't a valid severity. `rule` is the rule or category it was set for. */
export function invalidSeverity(rule: Bytes, invalidValue: Json): Buf {
  "use inline";
  const message = pinned(new Buf());
  writeJson(message, invalidValue);
  message.addText(" is not a valid severity for ");
  message.add(rule);
  message.addText('\n  Expected "off", "warn", or "error"');
  return message.moved();
}

/**
 * Returns the first mistake in `[lint.rules]`, `--rule`, `-A` / `-W` / `-D` or the `rules` of `[[lint.overrides]]`: an
 * unknown rule, an invalid severity, or options the rule doesn't accept. Turning off a rule that Bun left out on
 * purpose is fine. `plugins` holds the loaded JavaScript plugins. `onlyPluginRules` is set if there's a config file,
 * whose tool has its own messages for the other rules. `Some(true)` means the tool is ESLint, which doesn't validate a
 * rule that's off.
 */
export function checkRules(
  linter: Linter,
  options: Pinned<Options>,
  plugins: Lasting<[Pinned<JsPluginRulesPlugin>, Json][]>,
  onlyPluginRules: boolean | null,
): void {
  const all = options.filters.all();
  const filters = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (const item of all) {
    if (!!isCategory(item[1].bytes())) continue;
    const [severity, rule] = item;
    filters.push([rule.clone(), severityName(severity)]);
  }
  const rules = filters.all();
  const bunfigRules: Lasting<BunfigRule[]> = [];
  const ruleLocations = bunfigRules;
  nativeCheck(linter, plugins, rules, ruleLocations, onlyPluginRules);
  const optionsRules = options.rule.all();
  const optionsRuleLocations = options.bunfigRules.all();
  nativeCheck(linter, plugins, optionsRules, optionsRuleLocations, onlyPluginRules);
  for (const override of options.overrides.all()) {
    const rules = override.rules.all();
    const ruleLocations = override.ruleLocations.all();
    nativeCheck(linter, plugins, rules, ruleLocations, onlyPluginRules);
  }
  if (onlyPluginRules !== null) return;
  const overrides = options.overrides.all();
  const wildcards = options.wildcards.all();
  for (const wildcard of wildcards) checkWildcard(linter.registry, plugins, wildcard);
  for (const override of overrides) {
    for (const wildcard of override.wildcards.all()) checkWildcard(linter.registry, plugins, wildcard);
  }
}

/**
 * Returns a mistake if `wildcard` names a plugin that doesn't exist. Turning off a plugin that Bun left out on purpose is
 * fine, like turning off one of its rules.
 */
function checkWildcard(registry: Pinned<Registry>, jsPlugins: Lasting<[Pinned<JsPluginRulesPlugin>, Json][]>, wildcard: Wildcard): void {
  const plugin = wildcard.plugin();
  const id = wildcard.id.bytes();
  const isIntentionallyMissing = registry.whyMissing(id).kind !== MissingKind.Unknown;
  if (isIntentionallyMissing || pinned(rulesOfPlugin(registry, jsPlugins, plugin)).length !== 0) return;
  const similar = similarPlugin(registry, jsPlugins, plugin);
  let message: Pinned<Buf>;
  if (similar !== null) {
    const hint = pinned(concat(letters('Did you mean "'), similar, letters('/*"?')));
    message = concat(letters('Unknown plugin "'), plugin, letters('"\n  '), hint.bytes());
  } else {
    const nameSource = wildcard.keyAt !== null ? NameSource.Bunfig : NameSource.Flag;
    message = unknownRule(registry, id, nameSource);
  }
  throw new ThrownMistake(Mistake.new(message, wildcard.keyAt));
}

/**
 * `ruleLocations` has the bunfig.toml locations of the first `ruleLocations.len()` rules. The rest came from
 * `--rule`.
 */
function nativeCheck(
  linter: Linter,
  plugins: Lasting<[Pinned<JsPluginRulesPlugin>, Json][]>,
  rules: Lasting<[Pinned<Buf>, Json][]>,
  ruleLocations: Lasting<BunfigRule[]>,
  onlyPluginRules: boolean | null,
): void {
  const registry = linter.registry;
  for (let at = 0; at < rules.length; at++) {
    const [id, setting] = rules[at];
    // `--rule` may have replaced this entry, so its bunfig.toml location no longer applies.
    const ruleLocation = at < ruleLocations.length ? ruleLocations[at] : null;
    const ruleLocation2: Pinned<BunfigRule> | null =
      ruleLocation !== null && ruleLocation.setting !== null && jsonEq(ruleLocation.setting, setting) ? ruleLocation : null;
    const jsons: Lasting<Json[]> = setting.kind === JsonKind.Array ? setting.value.all() : [setting];
    const severity = jsons.length > 0 ? severityOf(jsons[0]) : null;
    const [prefix, name] = parseRuleId(id.bytes());
    const result = plugins.find(item => isSame(item[0].name, prefix)) ?? null;
    if (result !== null) {
      const plugin = result[0];
      const rule = plugin.rule(name);
      if (rule === null) {
        if (onlyPluginRules === true && severity === Severity.Off) continue;
        throw new ThrownMistake(
          new Mistake(unknownPluginRule(plugin, id.bytes(), name), ruleLocation2 !== null ? ruleLocation2.keyAt : null),
        );
      }
      const given: Lasting<Json[]> = 1 <= jsons.length ? subarray(jsons, 1) : [];
      if (severity === null) {
        const severityLocation: Pinned<ValueOffsets> | null =
          ruleLocation2 !== null
            ? ruleLocation2.offsets.items.length > 0
              ? ruleLocation2.offsets.items.room[0]
              : ruleLocation2.offsets
            : null;
        throw new ThrownMistake(
          new Mistake(
            invalidSeverity(id.bytes(), jsons.length > 0 ? jsons[0] : { kind: JsonKind.Null }),
            severityLocation !== null ? severityLocation.at : null,
          ),
        );
      }
      if (severity !== null && severity === Severity.Off) continue;
      const result2 = failureOf(() => rule.validate(given), ThrownVecU8);
      if (!(result2 instanceof ThrownVecU8)) continue;
      const lines = result2.error;
      // ESLint indents with tabs.
      const all = trim(lines.bytes(), letters("\n"));
      const lines2 = pinned(new Buf());
      for (const part of all) {
        for (const item of part === 9 ? letters("  ") : oneByte(part)) lines2.push(item);
      }
      throw new ThrownMistake(
        new Mistake(
          concat(letters("Invalid options for "), id.bytes(), letters("\n"), lines2.bytes()),
          ruleLocation2 !== null ? ruleLocation2.offsets.find([{ kind: StepKind.Index, value: 1 }], false) : null,
        ),
      );
    }
    if (onlyPluginRules !== null) continue;
    const byAnyName = registry.findByAnyName(id.bytes());
    if ((byAnyName ?? registry.baseOf(id.bytes())) === null) {
      const isIntentionallyMissing = registry.whyMissing(id.bytes()).kind !== MissingKind.Unknown;
      if (isIntentionallyMissing && severity === Severity.Off) continue;
      throw new ThrownMistake(
        new Mistake(
          unknownRule(registry, id.bytes(), ruleLocation2 !== null ? NameSource.Bunfig : NameSource.Flag),
          ruleLocation2 !== null ? ruleLocation2.keyAt : null,
        ),
      );
    }
    if (severity === null) {
      const severityLocation: Pinned<ValueOffsets> | null =
        ruleLocation2 !== null
          ? ruleLocation2.offsets.items.length > 0
            ? ruleLocation2.offsets.items.room[0]
            : ruleLocation2.offsets
          : null;
      throw new ThrownMistake(
        new Mistake(
          invalidSeverity(id.bytes(), jsons.length > 0 ? jsons[0] : { kind: JsonKind.Null }),
          severityLocation !== null ? severityLocation.at : null,
        ),
      );
    }
    const given: Lasting<Json[]> = 1 <= jsons.length ? subarray(jsons, 1) : [];
    const entry = byAnyName !== null && severity !== Severity.Off ? byAnyName : null;
    // Options are valid for a pair if either rule accepts them.
    if (entry !== null) {
      const pairOf = registry.pairOf(entry.meta);
      const optionMistake =
        pairOf !== null
          ? mistakeInOptions(pairOf[0].meta, id.bytes(), given) !== null
            ? mistakeInOptions(pairOf[1].meta, id.bytes(), given)
            : null
          : mistakeInOptions(entry.meta, id.bytes(), given);
      if (optionMistake !== null) {
        const all = optionMistake.path.all();
        const path = pinned(new Vec<Step>());
        path.reserve(all.length);
        for (let i = 0; i < all.length; i++) {
          const step = all[i];
          const step3: Step = step.kind === StepKind.Index && i === 0 ? { kind: StepKind.Index, value: step.value + 1 } : cloneStep(step);
          path.push(step3);
        }
        throw new ThrownMistake(
          new Mistake(
            optionMistake.message,
            ruleLocation2 !== null ? ruleLocation2.offsets.find(path.all(), optionMistake.isAboutKey) : null,
          ),
        );
      }
    }
    // Some errors get past the schema, like an invalid selector or regular expression.
    let x: true | ThrownVecU8 | null;
    if (entry !== null) {
      const result = failureOf(() => linter.validate(entry, given), ThrownVecU8);
      x = result;
    } else {
      x = null;
    }
    if (x !== null && x instanceof ThrownVecU8) {
      const thrown = x.error;
      throw new ThrownMistake(
        new Mistake(
          concat(letters("Invalid options for "), id.bytes(), letters("\n  "), thrown.bytes()),
          ruleLocation2 !== null ? ruleLocation2.offsets.find([{ kind: StepKind.Index, value: 1 }], false) : null,
        ),
      );
    }
  }
}

/** Returns the severity that `[lint.categories]` sets for rules in oxlint's `category`. */
function severityIn(options: Pinned<Options>, category: Bytes): Severity | null {
  const all = options.filters.all();
  let found: [Severity, Pinned<Buf>] | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    const name = item[1].bytes();
    if (
      isSame(name, category) ||
      (isText(name, "all") &&
        (isSame(category, CATEGORIES[0]) ||
          isSame(category, CATEGORIES[1]) ||
          isSame(category, CATEGORIES[2]) ||
          isSame(category, CATEGORIES[3]) ||
          isSame(category, CATEGORIES[4]) ||
          isSame(category, CATEGORIES[5])))
    ) {
      found = item;
      break;
    }
  }
  return found !== null ? found[0] : null;
}

const TYPESCRIPT: Bytes = bytesOf("**/*.{ts,mts,cts,tsx}");

/** Controls whether TypeScript files get type information in this run. */
export const enum Types {
  /** `--type-aware`, `typeAware = true` or `--type-check`. */
  On,
  /** `--no-type-aware` or `typeAware = false`. */
  Off,
  /**
   * Neither flag was given, so files are type checked only if a rule that needs types is on. Naming the core rule of a
   * pair doesn't count. It isn't worth a type check on its own.
   */
  WhenNeeded,
}

/** Returns true if `object` turns on a rule that needs types, under that rule's own name. */
function turnsOnTypedRule(registry: Pinned<Registry>, object: Json): boolean {
  const json = jsonGet(object, letters("rules"));
  const rules = json !== null ? jsonAsObject(json) : null;
  const all: Lasting<[Pinned<Buf>, Json][]> = rules !== null ? rules : [];
  const found = all.some(([name, setting]) => {
    const setting2 = setting;
    const severity =
      setting2.kind === JsonKind.Array ? (setting2.value.length > 0 ? severityOf(setting2.value.room[0]) : null) : severityOf(setting2);
    const byAnyName = registry.findByAnyName(name.bytes());
    const needsTypes = byAnyName !== null && byAnyName.meta.requiresTypes;
    return needsTypes && severity !== null && severity !== Severity.Off;
  });
  return found;
}

/**
 * Makes a core rule and its typescript-eslint version (`Registry.pairOf`) behave as one rule, so a problem is never
 * reported twice. Setting either name sets both. The core rule runs on JavaScript and the typescript-eslint version on
 * TypeScript. If a config object sets both names, each one applies to its own language.
 *
 * The core rule also runs on TypeScript if only it accepts the options, or if the typescript-eslint version needs type
 * information and won't get it. See `Types`.
 */
export function splitPairs(registry: Pinned<Registry>, objects: Pinned<Vec<Json>>, types: Types): Vec<Json> {
  let hasTypes: boolean;
  switch (types) {
    case Types.On:
      hasTypes = true;
      break;
    case Types.Off:
      hasTypes = false;
      break;
    default:
      hasTypes = objects.all().some(x => turnsOnTypedRule(registry, x));
      break;
  }
  const split = pinned(roomy<Json>(objects.length));
  for (const object of objects.all()) {
    const json = jsonGet(object, letters("rules"));
    const rules = json !== null ? jsonAsObject(json) : null;
    // The two rules of each pair, and the setting found under each name.
    const pairs = pinned(new Vec<[[Pinned<Meta>, Pinned<Meta>], [Json | null, Json | null]]>());
    const everywhere = pinned(new Vec<[Pinned<Buf>, Json]>());
    const bufs: Lasting<[Pinned<Buf>, Json][]> = rules !== null ? rules : [];
    for (const [name, setting] of bufs) {
      const found = registry.findByAnyName(name.bytes());
      const ruleEntry = found !== null ? registry.pairOf(found.meta) : null;
      if (ruleEntry === null) {
        everywhere.push([name.clone(), jsonClone(setting)]);
        continue;
      }
      const [base, extension] = ruleEntry;
      const isExtension = found !== null && found.meta.plugin === LintRulePlugin.TypeScript;
      const pairSettings: [Json | null, Json | null] = isExtension ? [null, setting] : [setting, null];
      const metas = pairs.all();
      let one: One<[[Pinned<Meta>, Pinned<Meta>], [Json | null, Json | null]]> | null = null;
      for (let i = 0; i < metas.length; i++) {
        if (metas[i][0][0].name === base.meta.name) {
          one = oneOf(metas, i);
          break;
        }
      }
      if (one !== null) {
        const [json, pairSettingsJson] = pairSettings;
        one[0] = [one[0][0], [json ?? one[0][1][0], pairSettingsJson ?? one[0][1][1]]];
      } else {
        pairs.push([[base.meta, extension.meta], pairSettings]);
      }
    }
    if (pairs.length === 0) {
      split.push(object);
      continue;
    }
    const inTypescript = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const pair of pairs.all()) {
      const base = pair[0][0];
      const extension = pair[0][1];
      const baseSetting = pair[1][0];
      const extensionSetting = pair[1][1];
      const forJavascript = baseSetting !== null ? baseSetting : extensionSetting;
      const forTypescript = extensionSetting !== null ? extensionSetting : baseSetting;
      if (!(forJavascript !== null && forTypescript !== null)) continue;
      everywhere.push([ruleIdToVec({ kind: RuleIdKind.Known, value: base }), jsonClone(forJavascript)]);
      everywhere.push([ruleIdToVec({ kind: RuleIdKind.Known, value: extension }), severityName(Severity.Off)]);
      const array = jsonAsArray(forTypescript);
      const given = array !== null ? (1 <= array.length ? subarray(array, 1) : null) : null;
      const canRun = hasTypes || !extension.requiresTypes;
      let runs: Pinned<Meta>;
      let rests: Pinned<Meta>;
      if (
        canRun &&
        (mistakeInOptions(extension, NOTHING, given !== null ? given : []) === null ||
          mistakeInOptions(base, NOTHING, given !== null ? given : []) !== null)
      ) {
        runs = extension;
        rests = base;
      } else {
        runs = base;
        rests = extension;
      }
      // Leave a typed rule on if the user asked for it by name. It can't run, but the "Skipped" warning counts it.
      const isSkipped = !canRun && extensionSetting !== null;
      inTypescript.push([
        ruleIdToVec({ kind: RuleIdKind.Known, value: rests }),
        isSkipped ? jsonClone(forTypescript) : severityName(Severity.Off),
      ]);
      inTypescript.push([ruleIdToVec({ kind: RuleIdKind.Known, value: runs }), jsonClone(forTypescript)]);
    }
    const json2 = jsonGet(object, letters("files"));
    const files2 = json2 !== null ? jsonAsArray(json2) : null;
    let files: Pinned<Vec<Json>>;
    if (files2 !== null) {
      const vec = pinned(new Vec<Json>());
      vec.reserve(files2.length);
      for (const one of files2) {
        let jsons: Pinned<Vec<Json>>;
        if (one.kind === JsonKind.Array) {
          const oneJsons = one.value.all();
          const jsons2: Lasting<Json[]> = [{ kind: JsonKind.String, value: pinned(Buf.of(TYPESCRIPT)) }];
          const vec = pinned(new Vec<Json>());
          for (const oneJson of oneJsons) vec.push(jsonClone(oneJson));
          vec.add(jsons2);
          jsons = vec;
        } else {
          jsons = vecOf([jsonClone(one), { kind: JsonKind.String, value: pinned(Buf.of(TYPESCRIPT)) }]);
        }
        vec.push({ kind: JsonKind.Array, value: jsons });
      }
      files = vec;
    } else {
      files = vecOf([{ kind: JsonKind.String, value: pinned(Buf.of(TYPESCRIPT)) }]);
    }
    const second = pinned(vecOf<[Bytes, Json]>([[letters("files"), { kind: JsonKind.Array, value: files }]]));
    const bytess: Lasting<Bytes[]> = [letters("ignores"), letters("basePath"), letters("$globsOfBun"), letters("$framework")];
    for (const key of [letters("ignores"), letters("basePath"), letters("$globsOfBun"), letters("$framework")] as const) {
      const json = jsonGet(object, key);
      const bytes: [Bytes, Json] | null = json !== null ? [key, jsonClone(json)] : null;
      if (bytes !== null) second.push(bytes);
    }
    second.push([letters("rules"), { kind: JsonKind.Object, value: inTypescript }]);
    const first = jsonIntoObject(object);
    if (first === null) continue;
    first.retain(it => !isText(it[0].bytes(), "rules"));
    first.push([Buf.ofText("rules"), { kind: JsonKind.Object, value: everywhere }]);
    split.push({ kind: JsonKind.Object, value: first });
    split.push(printConfigObject(second));
  }
  return split.moved();
}

/**
 * Converts `[lint.categories]` to config objects. They go after the defaults and before `[lint.rules]`.
 * typescript-eslint rules only apply to TypeScript files. Rules of a framework plugin (`Plugin.framework`) only apply in
 * projects that use the framework. Pass the result through `splitPairs`.
 */
export function categories(registry: Pinned<Registry>, options: Pinned<Options>): Vec<Json> {
  if (!options.filters.all().some(x => isCategory(x[1].bytes()))) return new Vec<Json>();
  const everywhere = pinned(new Vec<[Pinned<Buf>, Json]>());
  const inTypescript = pinned(new Vec<[Pinned<Buf>, Json]>());
  const [x, x2]: [string, Frameworks] = FRAMEWORKS_PACKAGES[0];
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  const [x3, x4]: [string, Frameworks] = FRAMEWORKS_PACKAGES[1];
  const vec2 = pinned(new Vec<[Pinned<Buf>, Json]>());
  const [x5, x6]: [string, Frameworks] = FRAMEWORKS_PACKAGES[2];
  const vec3 = pinned(new Vec<[Pinned<Buf>, Json]>());
  const [x7, x8]: [string, Frameworks] = FRAMEWORKS_PACKAGES[3];
  const vec4 = pinned(new Vec<[Pinned<Buf>, Json]>());
  const byFramework: Lasting<[string, u8, Pinned<Vec<[Pinned<Buf>, Json]>>][]> = [
    [x, x2, vec],
    [x3, x4, vec2],
    [x5, x6, vec3],
    [x7, x8, vec4],
  ];
  for (const item of registry.all()) {
    const meta = item.meta;
    const id = pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: meta }));
    const buffer = registry.namesOf(meta).id;
    if (!isSame(buffer.bytes(), id.bytes())) continue;
    const category = oxlintCategory(meta.plugin, meta.name);
    const severity = category !== null ? severityIn(options, bytesNear(category)) : null;
    if (severity === null) continue;
    const framework = pluginFramework(meta.plugin);
    let found: One<[string, u8, Pinned<Vec<[Pinned<Buf>, Json]>>]> | null = null;
    for (let i = 0; i < 4; i++) {
      if (byFramework[i][1] === framework) {
        found = oneOf(byFramework, i);
        break;
      }
    }
    const rules = found !== null ? found[0][2] : found === null && meta.plugin === LintRulePlugin.TypeScript ? inTypescript : everywhere;
    rules.push([id, severityName(severity)]);
  }
  const typescript: Json = {
    kind: JsonKind.Array,
    value: pinned(vecOf([{ kind: JsonKind.String, value: pinned(Buf.of(TYPESCRIPT)) }])),
  };
  const objects = pinned(
    vecOf([
      printConfigObject(vecOf([[letters("rules"), { kind: JsonKind.Object, value: everywhere }]])),
      printConfigObject(
        vecOf([
          [letters("files"), typescript],
          [letters("rules"), { kind: JsonKind.Object, value: inTypescript }],
        ]),
      ),
    ]),
  );
  for (const [package_, , rules] of byFramework) {
    objects.push(
      printConfigObject(
        vecOf([
          [letters("$framework"), { kind: JsonKind.String, value: Buf.ofText(package_) }],
          [letters("rules"), { kind: JsonKind.Object, value: rules }],
        ]),
      ),
    );
  }
  return objects.moved();
}

/**
 * Returns the IDs of all rules in the plugin named `prefix`: a loaded JavaScript plugin, or a built-in one under any
 * of its spellings. Empty if there's no such plugin.
 */
function rulesOfPlugin(
  registry: Pinned<Registry>,
  jsPlugins: Lasting<[Pinned<JsPluginRulesPlugin>, Json][]>,
  prefix: Bytes,
): Vec<Pinned<Buf>> {
  const result = jsPlugins.find(item => isSame(item[0].name, prefix)) ?? null;
  if (result !== null) {
    const plugin = result[0];
    const all = plugin.rules.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    vec.reserve(all.length);
    for (const item of all) vec.push(Buf.of(item.id));
    return vec.moved();
  }
  // `react/rules-of-hooks` is accepted as a name for the react-hooks rule, but `react/*` covers only
  // eslint-plugin-react.
  let plugin: LintRulePlugin | null = null;
  for (const item of PLUGIN_ALL) {
    if (!pluginSpellings(item).some(x => isText(prefix, x))) continue;
    if (isText(prefix, pluginPrefix(item))) {
      plugin = item;
      break;
    }
  }
  // `react/jsx-uses-react` reports nothing. It keeps `no-unused-vars` quiet about `React`, so turning it off adds reports.
  const all = registry.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const item of all) {
    const meta = item.meta;
    const id = pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: meta }));
    const buffer = registry.namesOf(meta).id;
    if (!isSame(buffer.bytes(), id.bytes())) continue;
    if (!!isText(id.bytes(), "react/jsx-uses-react")) continue;
    let holds: boolean;
    if (plugin !== null) {
      holds = meta.plugin === plugin;
    } else {
      let holds2: boolean = false;
      for (const item of PLUGIN_ALL) {
        if (!pluginSpellings(item).some(x => isText(prefix, x))) continue;
        if (item === meta.plugin) {
          holds2 = true;
          break;
        }
      }
      holds = holds2;
    }
    if (!holds) continue;
    vec.push(id);
  }
  return vec.moved();
}

/** Returns the plugin name closest to `prefix`, for a "Did you mean" hint. `null` if nothing is close. */
function similarPlugin(registry: Pinned<Registry>, jsPlugins: Lasting<[Pinned<JsPluginRulesPlugin>, Json][]>, prefix: Bytes): Bytes | null {
  const all = registry.all();
  // ESLint's own rules have no prefix.
  let best: [usize, Bytes] | null = null;
  let top: usize | null = null;
  for (const item of all) {
    const meta = item.meta;
    const id = pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: meta }));
    const buffer = registry.namesOf(meta).id;
    if (!isSame(buffer.bytes(), id.bytes())) continue;
    for (const item of pluginSpellings(meta.plugin)) {
      if (item.length === 0) continue;
      const distance = editDistance_U8CopiedIterU8(prefix, bytesNear(item));
      if (top === null || orderOf(distance, top) < 0) {
        best = [distance, bytesNear(item)];
        top = distance;
      }
    }
  }
  for (const jsPlugin of jsPlugins) {
    const it = jsPlugin[0].name;
    if (it.length === 0) continue;
    const distance = editDistance_U8CopiedIterU8(prefix, it);
    if (top === null || orderOf(distance, top) < 0) {
      best = [distance, it];
      top = distance;
    }
  }
  return best !== null && best[0] <= Math.trunc(Math.max(prefix.length, 3) / 3) ? best[1] : null;
}

/** Returns the first wildcard in `[lint.rules]`, `[[lint.overrides]]`, `--rule` or `-A`. */
export function firstWildcard(options: Pinned<Options>): Wildcard | null {
  const all = options.overrides.all();
  const wildcards = options.wildcards.all();
  const optionsWildcards = options.wildcards.all();
  let found: Wildcard | null = null;
  outer: {
    for (const optionsWildcard of optionsWildcards) {
      found = optionsWildcard;
      break outer;
    }
    for (const item of all) {
      for (const wildcard of item.wildcards.all()) {
        found = wildcard;
        break outer;
      }
    }
  }
  return found;
}

/** Config object key for the IDs of its `Wildcard`s. `expandWildcards` replaces it. */
export const WILDCARDS: Bytes = bytesOf("$wildcards");

/**
 * Moves the `WILDCARDS` of each config object into a new object that turns off every rule of those plugins. The new
 * object matches the same files and goes first, so the single rules of the original object override it.
 *
 * Call after `splitPairs`. A wildcard covers one plugin, so `"@typescript-eslint/*"` must not turn `no-unused-vars`
 * off in JavaScript files, which naming `@typescript-eslint/no-unused-vars` does.
 */
export function expandWildcards(
  registry: Pinned<Registry>,
  jsPlugins: Lasting<[Pinned<JsPluginRulesPlugin>, Json][]>,
  objects: Pinned<Vec<Json>>,
): Vec<Json> {
  const expanded = pinned(roomy<Json>(objects.length));
  for (const object of objects.all()) {
    const entries = object.kind === JsonKind.Object ? object.value : pinned(new Vec<[Pinned<Buf>, Json]>());
    const bufs = entries.all();
    const at = positionFrom(0, bufs.length, i => isSame(bufs[i][0].bytes(), WILDCARDS));
    if (at === null) {
      expanded.push(object);
      continue;
    }
    const wildcards = entries.remove(at)[1];
    const array = jsonAsArray(wildcards);
    const jsons: Lasting<Json[]> = array !== null ? array : [];
    const entriesBufs = entries.all();
    const turnedOff = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const entriesBuf of entriesBufs) {
      const wanted = entriesBuf[0].bytes();
      if (!(
        isSame(wanted, letters("files")) ||
        isSame(wanted, letters("ignores")) ||
        isSame(wanted, letters("basePath")) ||
        isSame(wanted, letters("$globsOfBun")) ||
        isSame(wanted, letters("$framework"))
      ))
        continue;
      turnedOff.push([entriesBuf[0].clone(), jsonClone(entriesBuf[1])]);
    }
    const ofText = pinned(Buf.ofText("rules"));
    const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const part of jsons) {
      const f = (it: Json): Bytes | null => {
        const str = jsonAsStr(it);
        if (str === null) return null;
        return Wildcard.pluginOf(str);
      };
      const prefix = f(part);
      if (prefix === null) continue;
      for (const item of rulesOfPlugin(registry, jsPlugins, prefix).all()) vec.push([item, severityName(Severity.Off)]);
    }
    turnedOff.push([ofText, { kind: JsonKind.Object, value: vec }]);
    expanded.push({ kind: JsonKind.Object, value: turnedOff });
    expanded.push(object);
  }
  return expanded.moved();
}

export class ThrownMistake {
  constructor(readonly error: Mistake) {}
}
