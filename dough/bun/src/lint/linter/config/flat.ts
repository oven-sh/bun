"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { caught, orderOf, unreachable } from "../../../../rust/core.ts";
import { orderOfOptions } from "../../../../rust/formatting.ts";
import { type Aim, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { Severity } from "../../context.ts";
import { Processor } from "../../js-plugin/processor.ts";
import type { Plugin as JsPluginRulesPlugin } from "../../js-plugin/rules.ts";
import { InferGlobals } from "../../language.ts";
import { LintCache } from "./cache.ts";
import { IgnoreLines } from "./ignore-lines.ts";
import { Config, ConfigObject, Heads, Pattern, oxlintJsOptionsError } from "./index.ts";
import { RuleSetting } from "./merge.ts";
import { find } from "./presets.ts";
import { stringsOf } from "./rc.ts";
import { EXPECTED_SEVERITY_OF } from "../literals.ts";
import { RuleIdKind, ruleIdToVec, writeJson } from "../message.ts";
import { MissingKind, type Registry, parseRuleId } from "../registry.ts";
import { findFormattingRule, findJsRule, needsResolver, severityOf } from "../resolved.ts";
import { placeholder, validateJs } from "../schema/index.ts";
import { IS_LOADED_TWICE } from "../../literals.ts";
import { packageOf, portable, resolve } from "../../paths.ts";
import {
  FRAMEWORKS_PACKAGES,
  FRAMEWORKS_TYPE_MODULE,
  Kind,
  type Plugin as LintRulePlugin,
  minorOf,
  pluginFollows,
  pluginFromOxlintPrefix,
  pluginFromPrefix,
  pluginReplacesPackage,
} from "../../rule.ts";
import type { RuleEntry } from "../../runner.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import {
  type Json,
  JsonKind,
  jsonAsArray,
  jsonAsBool,
  jsonAsObject,
  jsonAsStr,
  jsonClone,
  jsonEq,
  jsonGet,
  jsonIntoObject,
  jsonIsTruthy,
} from "../../../sema/json.ts";

const OPTIONS_FOR_A: Bytes = letters('": Options for a rule that runs in JavaScript must be JSON, not ');

const FLATCOMPAT_FROM_ESLINT: Bytes = letters(
  '.\nFlatCompat from @eslint/eslintrc creates one for each "overrides" and "ignorePatterns" entry.',
);

const EXPECTED_ONE_OF: Bytes = letters('Expected one of: "error", "warn", "off", 0, 1, 2, or a boolean.');
const ITEMS_MUST_BE: Bytes = letters("Items must be a string, a function, or an array of strings and functions");

/** Why a config can't be used. The text is ESLint's where ESLint has one. */
export class ConfigError implements Value {
  constructor(readonly message: Pinned<Buf>) {}

  static new(parts: Lasting<Bytes[]>): ConfigError {
    "use inline";
    const message = pinned(new Buf());
    for (const part of parts) message.add(part);
    return new ConfigError(message);
  }
}

/** The settings that depend on the kind of config file. See the `Config` fields with the same names. */
export class Semantics implements Value {
  constructor(
    readonly keepsOptions: boolean,
    readonly acceptsAllPlugins: boolean,
    readonly isLegacy: boolean,
  ) {}
}

/** State collected while the objects are read. */
export class Reader implements Value {
  constructor(
    readonly registry: Pinned<Registry>,
    readonly basePath: Inline<Pinned<Buf>>,
    readonly prefersTypescriptRules: boolean,
    /** `ResolvedConfig.hasEveryRule` */
    readonly hasEveryRule: boolean,
    readonly objects: Inline<Pinned<Vec<Pinned<ConfigObject>>>>,
    readonly notes: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `Config.advice` */
    readonly advice: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly unknownRules: Inline<Pinned<Vec<Bytes>>>,
    /** The loaded JavaScript plugins. */
    readonly jsPlugins: Inline<Pinned<Vec<Pinned<JsPluginRulesPlugin>>>>,
    /** Each one's index in `jsLocations`. */
    readonly jsPluginLocationIndices: Inline<Pinned<Vec<u32>>>,
    /** `$jsPlugins`: each prefix with the location its plugin can be loaded from. */
    readonly jsLocations: Inline<Pinned<Vec<[Bytes, Json]>>>,
    /** How many of the objects are ESLint's own. */
    public defaults: usize,
    /** The names of the config's plugins that aren't [built in](is_built_in). */
    readonly foreignPrefixes: Inline<Pinned<Vec<Bytes>>>,
    /** How many leading entries of `jsPlugins` and of `jsLocations` are `NamedPlugin`s. */
    public named: usize,
    /** `settingsHaveUnknownResolver` is true for some object. */
    public hasUnknownResolver: boolean,
    /** The names of the plugins with an enabled rule that's built in and can hand a file back to the package. */
    readonly pluginsHandingBack: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  moved(): Reader {
    return new Reader(
      this.registry,
      this.basePath.moved(),
      this.prefersTypescriptRules,
      this.hasEveryRule,
      this.objects.moved(),
      this.notes.moved(),
      this.advice.moved(),
      this.unknownRules.moved(),
      this.jsPlugins.moved(),
      this.jsPluginLocationIndices.moved(),
      this.jsLocations.moved(),
      this.defaults,
      this.foreignPrefixes.moved(),
      this.named,
      this.hasUnknownResolver,
      this.pluginsHandingBack.moved(),
    );
  }

  note(this: Pinned<Reader>, parts: Lasting<Bytes[]>): void {
    "use inline";
    const note2 = pinned(new Buf());
    for (const part of parts) note2.add(part);
    if (!this.notes.all().some(other => isSame(other.bytes(), note2.bytes()))) this.notes.push(note2);
  }

  /**
   * Warns that an oxlint config turns off `id`, which isn't a rule. oxlint rejects such a config. Bun has the rules
   * of one oxlint version, so a config for a later version can list a rule that Bun doesn't know.
   */
  noteUnknownDisabledRule(this: Pinned<Reader>, id: Bytes): void {
    const whyMissing = this.registry.whyMissing(id);
    let hint: Pinned<Buf>;
    switch (whyMissing.kind) {
      case MissingKind.PluginHasNoRules:
        return;
      case MissingKind.Unknown:
        if (whyMissing.value !== null) {
          const close = whyMissing.value;
          hint = concat(letters('Did you mean "'), close.bytes(), letters('"?'));
          break;
        }
        if (whyMissing.value === null) {
          hint = Buf.ofText("It has no effect. Fix the name or remove it.");
          break;
        }
        unreachable();
      case MissingKind.Formatting:
        hint = Buf.ofText("It has no effect. Fix the name or remove it.");
        break;
    }
    this.note([letters('Unknown rule "'), id, letters('" is turned off in the oxlint config\n  '), hint.bytes()]);
  }

  /**
   * Adds advice if the built-in rules that replace the plugin registered as `prefix` follow a later version than the
   * installed one. `name` is the plugin's own name: `<package>@<version>`.
   */
  adviseAboutVersion(this: Pinned<Reader>, prefix: Bytes, name: Bytes): void {
    const at = immutableLastIndexOfChar(name, ch("@"));
    if (!(at !== null && at > 0)) return;
    const package_ = cut(name, 0, at);
    const installed = cut(name, at + 1);
    const rulePlugin = pluginFromPrefix(prefix);
    const ours = rulePlugin !== null ? pluginFollows(rulePlugin) : null;
    if (ours === null) return;
    const minor = minorOf(installed);
    if (
      minor === null ||
      orderOfOptions(minor, minorOf(bytesNear(ours)), (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      }) >= 0
    ) {
      return;
    }
    const line = pinned(
      concat(package_, letters(" "), installed, letters(" is installed, but bun lint's built-in rules match "), bytesNear(ours)),
    );
    if (!this.advice.all().some(other => isSame(other.bytes(), line.bytes()))) this.advice.push(line);
  }

  /** The patterns in `items`, which are already validated. `json` is the object that has them. */
  patterns(this: Pinned<Reader>, json: Json, key: string, items: Lasting<Json[]>): Records<Pattern> {
    // Overrides from bunfig.toml are marked with `$globsOfBun`.
    const areBunGlobs = jsonGet(json, letters("$globsOfBun")) !== null;
    const all = pinned(new Records<Pattern>());
    all.reserve(items.length);
    for (const item of items) {
      let pattern: Pinned<Pattern>;
      if (item.kind === JsonKind.String && areBunGlobs) {
        const pattern2 = item.value;
        pattern = Pattern.ofBunfig(pattern2.bytes());
      } else if (item.kind === JsonKind.String) {
        const pattern2 = item.value;
        pattern = Pattern.new(pattern2.bytes());
      } else {
        // There's no way to tell which files a function matches. Linting fewer files than ESLint and finding no
        // problems is worse than not linting.
        const index = String(Math.max(this.objects.length - this.defaults, 0));
        throw new ThrownFlatConfigError(
          ConfigError.new([
            configName(json).bytes(),
            letters('Key "'),
            bytesNear(key),
            letters('": Functions are not supported, at user-defined index '),
            bytesNear(index),
            FLATCOMPAT_FROM_ESLINT,
          ]),
        );
      }
      all.push(pattern);
    }
    return all.moved();
  }

  /** The built-in rule that replaces `id`. If there is none, the plugin that the config has for it is loaded. */
  nativeRule(this: Pinned<Reader>, id: Bytes): RuleEntry | null {
    if (this.hasEveryRule) return this.registry.findByAnyName(id);
    const prefix = parseRuleId(id)[0];
    const isForeign = this.foreignPrefixes.all().some(x => isSame(x, prefix));
    const preferring = this.registry.findPreferring(id, this.prefersTypescriptRules);
    return preferring !== null && !isForeign && !(this.hasUnknownResolver && needsResolver(preferring.meta)) ? preferring : null;
  }

  /** `findFormattingRule`. oxlint has no such rules. */
  formattingRule(this: Pinned<Reader>, id: Bytes): [string, u16] | null {
    "use inline";
    const rule = findFormattingRule(this.registry, id, this.foreignPrefixes.all(), this.jsPlugins.all());
    return rule !== null && !this.prefersTypescriptRules ? rule : null;
  }

  /** Reads an object's rules. */
  rules(this: Pinned<Reader>, rules: Json): Records<RuleSetting> {
    const settings = pinned(new Records<RuleSetting>());
    const bufs = jsonAsObject(rules);
    const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    for (const [id, value] of all) {
      if (isText(id.bytes(), "__proto__")) continue;
      const id2 = id.bytes();
      const [prefix, name] = parseRuleId(id2);
      const setting = RuleSetting.new(id2, value);
      if (setting === null) throw new ThrownFlatConfigError(ConfigError.new([letters('Key "rules": Key "'), id2, EXPECTED_SEVERITY_OF]));
      const isAboutLayout = this.formattingRule(id2) !== null;
      if (!isAboutLayout) {
        const found = findJsRule(this.jsPlugins.all(), id2);
        if (found !== undefined) {
          // This also applies to a rule that's off, as in oxlint. ESLint doesn't look at such a rule.
          if (found === null) {
            if (!this.prefersTypescriptRules && setting.severity === Severity.Off) continue;
            throw new ThrownFlatConfigError(
              ConfigError.new([letters("Rule '"), name, letters("' not found in plugin '"), prefix, letters("'")]),
            );
          }
          // oxlint checks every entry's options before it lints, even if the entry is off or in an override that
          // matches no file. ESLint only checks them for the files where the rule is on.
          if (this.prefersTypescriptRules) {
            const result = caught((): Pinned<Vec<Json>> => validateJs(found, setting.options.all()), ThrownVecU8);
            if (result instanceof ThrownVecU8) {
              const lines = result.error;
              const message = pinned(oxlintJsOptionsError(found, setting.options.all(), lines.bytes()));
              throw new ThrownFlatConfigError(new ConfigError(message));
            }
          }
          // A worker only gets JSON.
          const jsons = setting.options.all();
          let kind: Bytes | null = null;
          for (const json of jsons) {
            const jsonPlaceholder = placeholder(json);
            if (jsonPlaceholder !== null) {
              kind = jsonPlaceholder;
              break;
            }
          }
          const x = setting.severity !== Severity.Off;
          if (kind !== null && x)
            throw new ThrownFlatConfigError(ConfigError.new([letters('Key "rules": Key "'), id2, OPTIONS_FOR_A, kind, letters(".")]));
          setting.plugin = kept(prefix);
          settings.push(setting);
          continue;
        }
      }
      const isForeign = this.foreignPrefixes.all().some(x => isSame(x, prefix));
      let plugin: LintRulePlugin | null;
      if (isForeign) {
        plugin = null;
      } else if (this.hasEveryRule) {
        const nativeRule = this.nativeRule(id2);
        plugin = nativeRule !== null ? nativeRule.meta.plugin : null;
      } else if (this.prefersTypescriptRules) {
        plugin = pluginFromOxlintPrefix(prefix);
      } else {
        plugin = pluginFromPrefix(prefix);
      }
      setting.builtinPlugin = plugin;
      if (!(isText(prefix, "eslint") || isText(prefix, "typescript") || isText(prefix, "typescript-eslint")))
        setting.plugin = kept(parseRuleId(id2)[0]);
      const entry = this.nativeRule(id2);
      if (entry !== null) {
        const isNew = !this.pluginsHandingBack.all().some(x => isSame(x, prefix));
        if (entry.meta.handsBack && setting.severity !== Severity.Off && isNew) this.pluginsHandingBack.push(kept(prefix));
        const buffer = pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: entry.meta }));
        setting.id = buffer.bytes();
      } else if (entry === null && !isForeign && this.registry.baseOf(id2) !== null) {
        // An extra instance of one of ESLint's own rules, which don't belong to a plugin.
        setting.plugin = NOTHING;
      } else if (!(entry === null && isAboutLayout)) {
        const isNew = !this.unknownRules.all().some(x => isSame(x, id2));
        if (setting.severity !== Severity.Off && isNew) this.unknownRules.push(kept(id2));
        if (setting.severity === Severity.Off && this.prefersTypescriptRules) this.noteUnknownDisabledRule(id2);
      }
      settings.push(setting);
    }
    return settings.moved();
  }

  /**
   * `$severityByKind`, which `bun lint`'s default config sets. Enabled `Kind.Problem` rules become errors, except those in
   * `WARN_BY_DEFAULT`. Every other enabled rule becomes a warning.
   */
  setSeverityByKind(this: Pinned<Reader>, settings: Lasting<RuleSetting[]>): void {
    for (const setting of settings) {
      if (setting.severity === Severity.Off) continue;
      const nativeRule = this.nativeRule(setting.id);
      const kind = nativeRule !== null ? nativeRule.meta.kind : null;
      setting.severity =
        kind !== null && kind === Kind.Problem && !WARN_BY_DEFAULT.some(other => isSame(other, setting.id))
          ? Severity.Error
          : Severity.Warn;
    }
  }

  /**
   * `$withoutWarnings`, which `bun lint`'s default config sets for declaration files. Turns off every rule that the config
   * objects so far set to warn.
   */
  withoutWarnings(this: Pinned<Reader>): Records<RuleSetting> {
    const all = this.objects.all();
    const records = pinned(new Records<RuleSetting>());
    for (const part of all) {
      for (const rule of part.rules.all()) {
        if (rule.severity !== Severity.Warn) continue;
        const base = pinned(rule.clone());
        records.push(
          new RuleSetting(
            base.id,
            base.plugin,
            base.builtinPlugin,
            Severity.Off,
            /* options */ new Vec<Json>(),
            /* hasOnlySeverity */ true,
            base.yields,
            base.defaults.moved(),
          ),
        );
      }
    }
    return records.moved();
  }

  /** `assertValidBaseConfig`, plus what `wrapConfigErrorWithDetails` adds. */
  validateBase(this: Pinned<Reader>, json: Json): void {
    const problem: [Bytes, Bytes] | null =
      json.kind === JsonKind.Null
        ? [NOTHING, letters("Unexpected null config")]
        : json.kind === JsonKind.Object
          ? null
          : [NOTHING, letters("Unexpected non-object config")];
    let problem2: [Bytes, Bytes] | null;
    if (problem !== null) {
      problem2 = problem;
    } else {
      const f = (): [Bytes, Bytes] | null => {
        const basePath = jsonGet(json, letters("basePath"));
        if (basePath === null) return null;
        return jsonAsStr(basePath) === null ? [letters("basePath"), letters("Expected value to be a string")] : null;
      };
      problem2 = f();
    }
    let problem3: [Bytes, Bytes] | null;
    if (problem2 !== null) {
      problem3 = problem2;
    } else {
      const f = (): [Bytes, Bytes] | null => {
        const json2 = jsonGet(json, letters("files"));
        if (json2 === null) return null;
        const files = jsonAsArray(json2);
        if (!(files !== null && files.length !== 0)) return [letters("files"), letters("Expected value to be a non-empty array")];
        let found: [Bytes, Bytes] | null = null;
        for (const file of files) {
          let bytes: [Bytes, Bytes] | null;
          if (
            file.kind === JsonKind.Array &&
            file.value.all().every(x => jsonAsStr(x) !== null || jsonGet(x, letters("$unserializable")) !== null)
          ) {
            bytes = null;
          } else {
            if (file.kind === JsonKind.Array) bytes = [letters("files"), letters("Expected array to only contain strings and functions")];
            else if (jsonAsStr(file) !== null || jsonGet(file, letters("$unserializable")) !== null) bytes = null;
            else bytes = [letters("files"), ITEMS_MUST_BE];
          }
          if (bytes !== null) {
            found = bytes;
            break;
          }
        }
        return found;
      };
      problem3 = f();
    }
    let problem4: [Bytes, Bytes] | null;
    if (problem3 !== null) {
      problem4 = problem3;
    } else {
      const f = (): [Bytes, Bytes] | null => {
        const json2 = jsonGet(json, letters("ignores"));
        if (json2 === null) return null;
        const all = jsonAsArray(json2);
        if (all === null) return [letters("ignores"), letters("Expected value to be an array")];
        if (all !== null && all.every(x => jsonAsStr(x) !== null || jsonGet(x, letters("$unserializable")) !== null)) return null;
        return [letters("ignores"), letters("Expected array to only contain strings and functions")];
      };
      problem4 = f();
    }
    if (problem4 === null) return;
    const [key, message] = problem4;
    const key2 = key.length === 0 ? pinned(new Buf()) : pinned(concat(letters('Key "'), key, letters('": ')));
    const index = String(Math.max(this.objects.length - this.defaults, 0));
    throw new ThrownFlatConfigError(
      ConfigError.new([
        configName(json).bytes(),
        key2.bytes(),
        message,
        letters(" at user-defined index "),
        bytesNear(index),
        letters("."),
      ]),
    );
  }

  /** Reads one object of a flat config, without its `extends`. */
  object(this: Pinned<Reader>, json: Json): ConfigObject {
    this.validateBase(json);
    const bufs = jsonAsObject(json);
    const entries: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    const object = pinned(ConfigObject.default());
    const json2 = jsonGet(json, letters("basePath"));
    const basePath = json2 !== null ? jsonAsStr(json2) : null;
    if (basePath !== null) {
      const basePath2 = pinned(portable(this.basePath.bytes(), basePath));
      object.basePath = resolve(this.basePath.bytes(), basePath2.bytes());
    }
    const json3 = jsonGet(json, letters("files"));
    const files = json3 !== null ? jsonAsArray(json3) : null;
    if (files !== null) {
      const alternatives = pinned(roomy<Pinned<Records<Pattern>>>(files.length));
      for (const file of files) {
        const patterns: Pinned<Records<Pattern>> =
          file.kind === JsonKind.Array ? this.patterns(json, "files", file.value.all()) : this.patterns(json, "files", [file]);
        alternatives.push(patterns);
      }
      object.files = alternatives;
    }
    const json4 = jsonGet(json, letters("ignores"));
    const ignores = json4 !== null ? jsonAsArray(json4) : null;
    if (ignores !== null) {
      object.ignores = this.patterns(json, "ignores", ignores);
      let count = 0;
      for (const entry of entries) {
        const wanted = entry[0].bytes();
        if (!!(isSame(wanted, META_KEYS[0]) || isSame(wanted, META_KEYS[1]))) continue;
        count++;
      }
      object.isGlobalIgnores = count === 1;
    }
    const lines = jsonGet(json, letters("$ignorePatterns"));
    if (lines !== null) {
      object.ignoreLines = IgnoreLines.ofEslint8(stringsOf(lines).all());
      object.isGlobalIgnores = true;
    }
    const lines2 = jsonGet(json, letters("$gitignoreLines"));
    if (lines2 !== null) {
      object.ignoreLines = IgnoreLines.ofBunfig(stringsOf(lines2).all());
      object.isGlobalIgnores = true;
    }
    const message = validateObject(entries) ?? uncloneableOption(json);
    if (message !== null) {
      const buffer = pinned(configName(json));
      object.error = concat(buffer.bytes(), message.bytes());
      return object.moved();
    }
    const json5 = jsonGet(json, letters("plugins"));
    const bufs2 = json5 !== null ? jsonAsObject(json5) : null;
    const all: Lasting<[Pinned<Buf>, Json][]> = bufs2 !== null ? bufs2 : [];
    for (const [prefix, name] of all) {
      const json2 = jsonGet(json, letters("$jsPlugins"));
      const located = json2 !== null ? jsonGet(json2, prefix.bytes()) : null;
      const canBeLoaded = located !== null || this.jsLocations.all().some(x => isSame(x[0], prefix.bytes()));
      if (isBuiltIn(this.registry, prefix.bytes(), pluginDisplayName(name, located), canBeLoaded)) {
        object.plugins.push(kept(prefix.bytes()));
        const name2 = jsonAsStr(name);
        if (name2 !== null) this.adviseAboutVersion(prefix.bytes(), name2);
      } else {
        object.foreignPlugins.push(kept(prefix.bytes()));
      }
      if (!isText(prefix.bytes(), "@")) {
        const name2 = jsonAsStr(name);
        let bytes: Bytes;
        if (name2 !== null) {
          const buffer = pinned(concat(prefix.bytes(), letters(":"), name2));
          bytes = buffer.bytes();
        } else {
          bytes = kept(prefix.bytes());
        }
        object.printedPlugins.push(bytes);
      }
    }
    const json6 = jsonGet(json, letters("$otherPlugins"));
    const others = json6 !== null ? jsonAsObject(json6) : null;
    const bufs3: Lasting<[Pinned<Buf>, Json][]> = others !== null ? others : [];
    for (const [prefix, location] of bufs3) {
      const f = (prefix: Bytes): Json | null => {
        const json2 = jsonGet(json, letters("$pluginModules"));
        if (json2 === null) return null;
        return jsonGet(json2, prefix);
      };
      this.rejectDuplicatePlugin(prefix.bytes(), location, f(prefix.bytes()));
    }
    const json7 = jsonGet(json, letters("$jsPlugins"));
    const bufs4 = json7 !== null ? jsonAsObject(json7) : null;
    const bufs5: Lasting<[Pinned<Buf>, Json][]> = bufs4 !== null ? bufs4 : [];
    for (const [prefix, location] of bufs5) {
      const f = (prefix: Bytes): Json | null => {
        const json2 = jsonGet(json, letters("$pluginModules"));
        if (json2 === null) return null;
        return jsonGet(json2, prefix);
      };
      this.rejectDuplicatePlugin(prefix.bytes(), location, f(prefix.bytes()));
      // `twin` distinguishes the plugins that different objects register under the same name.
      const bytess = this.jsLocations.all();
      let known: usize | null = null;
      let count = 0;
      for (const item of bytess) {
        if (isSame(item[0], prefix.bytes())) {
          const json = jsonGet(item[1], letters("twin"));
          const other = jsonGet(location, letters("twin"));
          if (json === null || other === null ? json === null && other === null : jsonEq(json, other)) {
            known = count;
            break;
          }
        }
        count++;
      }
      object.jsPlugins.push((known ?? this.jsLocations.length) >>> 0);
      if (known === null) this.jsLocations.push([kept(prefix.bytes()), jsonClone(location)]);
    }
    const rules = jsonGet(json, letters("rules"));
    if (rules !== null) object.rules.become(this.rules(rules));
    if (jsonGet(json, letters("$severityByKind")) !== null) this.setSeverityByKind(object.rules.all());
    if (jsonGet(json, letters("$defaultOptions")) !== null) {
      for (const rule of object.rules.all()) rule.defaults.become(vecOf(rule.options.all().map(x => jsonClone(x))));
    }
    if (jsonGet(json, letters("$withoutWarnings")) !== null) object.rules.become(this.withoutWarnings());
    const json8 = jsonGet(json, letters("languageOptions"));
    const json9 = json8 !== null ? jsonClone(json8) : null;
    object.languageOptions = json9 ?? { kind: JsonKind.Null };
    const json10 = jsonGet(json, letters("linterOptions"));
    const json11 = json10 !== null ? jsonClone(json10) : null;
    object.linterOptions = json11 ?? { kind: JsonKind.Null };
    const json12 = jsonGet(json, letters("settings"));
    const json13 = json12 !== null ? jsonClone(json12) : null;
    object.settings = ConfigObject.settingsOf(json13 ?? { kind: JsonKind.Null });
    const json14 = jsonGet(json, letters("language"));
    const bytes = json14 !== null ? jsonAsStr(json14) : null;
    object.language = bytes !== null ? kept(bytes) : null;
    const json15 = jsonGet(json, letters("processor"));
    const bytes2 = json15 !== null ? jsonAsStr(json15) : null;
    object.processor = bytes2 !== null ? kept(bytes2) : null;
    const json16 = jsonGet(json, letters("$source"));
    object.source = json16 !== null ? jsonClone(json16) : null;
    const json17 = jsonGet(json, letters("$parser"));
    object.parserLocation = json17 !== null ? jsonClone(json17) : null;
    object.changesLinter = jsonGet(json, letters("$changesLinter")) !== null;
    const json18 = jsonGet(json, letters("$framework"));
    const framework = json18 !== null ? jsonAsStr(json18) : null;
    let found: [string, u8] | null = null;
    for (const item of [FRAMEWORKS_PACKAGES[0], FRAMEWORKS_PACKAGES[1], FRAMEWORKS_PACKAGES[2], FRAMEWORKS_PACKAGES[3]] as const) {
      if (framework !== null && isText(framework, item[0])) {
        found = item;
        break;
      }
    }
    object.requiredFramework = found !== null ? found[1] : 0;
    const json19 = jsonGet(json, letters("$packageType"));
    const bytes3 = json19 !== null ? jsonAsStr(json19) : null;
    if (bytes3 !== null && isText(bytes3, "module")) object.requiredFramework |= FRAMEWORKS_TYPE_MODULE;
    const json20 = jsonGet(json, letters("$processor"));
    object.processorLocation = json20 !== null && jsonAsObject(json20) !== null ? Processor.new(json20) : null;
    return object.moved();
  }

  /**
   * `processExtends` in `@eslint/config-helpers`: adds an object after the objects it extends. An element of
   * `extends` is an object, an array of objects, or the name of one of the configs that ESLint and typescript-eslint
   * publish.
   */
  objectWithExtends(this: Pinned<Reader>, json: Json): void {
    const extends_ = jsonGet(json, letters("extends"));
    if (extends_ === null) {
      const object = pinned(this.object(json));
      this.objects.push(object);
      return;
    }
    const extends2 = jsonAsArray(extends_);
    if (extends2 === null) throw new ThrownFlatConfigError(ConfigError.new([letters("The `extends` property must be an array.")]));
    const bufs = jsonAsObject(json);
    const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    const own = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const item of all) {
      if (!!isText(item[0].bytes(), "extends")) continue;
      own.push([item[0].clone(), jsonClone(item[1])]);
    }
    const ownJson: Json = {
      kind: JsonKind.Object,
      value: vecOf<[Pinned<Buf>, Json]>(own.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
    };
    const extensions = pinned(new Vec<Json>());
    for (const element of extends2) {
      if (element.kind === JsonKind.String) {
        const name = element.value;
        const preset = find(name.bytes());
        if (preset !== null) extensions.add(preset.all());
        else throw new ThrownFlatConfigError(ConfigError.new([letters('Plugin config "'), name.bytes(), letters('" not found.')]));
      } else if (element.kind === JsonKind.Array) {
        for (const item of element.value.all()) extensions.push(jsonClone(item));
      } else {
        extensions.push(jsonClone(element));
      }
    }
    for (const extension of extensions.all()) {
      const entries = jsonIntoObject(extension);
      if (entries === null) throw new ThrownFlatConfigError(ConfigError.new([letters("Unexpected non-object config.")]));
      if (entries.all().some(x => isText(x[0].bytes(), "basePath")))
        throw new ThrownFlatConfigError(ConfigError.new([letters("'basePath' in `extends` is not allowed.")]));
      if (entries.all().some(x => isText(x[0].bytes(), "extends")))
        throw new ThrownFlatConfigError(ConfigError.new([letters("Nested 'extends' is not allowed.")]));
      const entries2 = entries.all();
      if (
        !entries2.every(([all]) => {
          return isText(all.bytes(), "basePath") || isText(all.bytes(), "ignores") || isText(all.bytes(), "name");
        })
      ) {
        const json = jsonGet(ownJson, letters("files"));
        if (json !== null && json.kind === JsonKind.Array) {
          const baseFiles = json.value;
          const entries2 = entries.all();
          const result = entries2.find(item => isText(item[0].bytes(), "files")) ?? null;
          const extensionFiles = result !== null ? jsonClone(result[1]) : null;
          const jsons = extensionFiles !== null ? jsonAsArray(extensionFiles) : null;
          const extensionFiles2: Lasting<Json[]> = jsons !== null ? jsons : [];
          const value: Json = { kind: JsonKind.Array, value: extendFiles(baseFiles.all(), extensionFiles2) };
          const bufs = entries.all();
          let buf: Aim<[Pinned<Buf>, Json]> | null = null;
          for (let i = 0; i < bufs.length; i++) {
            if (isText(bufs[i][0].bytes(), "files")) {
              buf = oneOf<[Pinned<Buf>, Json]>(bufs, i);
              break;
            }
          }
          if (buf !== null) aim<[Pinned<Buf>, Json]>(buf, [aimed<[Pinned<Buf>, Json]>(buf)[0], value]);
          else entries.push([Buf.ofText("files"), value]);
        }
        const json2 = jsonGet(ownJson, letters("ignores"));
        if (json2 !== null && json2.kind === JsonKind.Array) {
          const baseIgnores = json2.value;
          const all = pinned(vecOf<Json>(baseIgnores.all().map(x => jsonClone(x))));
          const entries2 = entries.all();
          const result = entries2.find(item => isText(item[0].bytes(), "ignores")) ?? null;
          const json = result !== null ? jsonClone(result[1]) : null;
          const jsons = json !== null ? jsonAsArray(json) : null;
          const jsons2: Lasting<Json[]> = jsons !== null ? jsons : [];
          for (const item of jsons2) all.push(jsonClone(item));
          const value: Json = { kind: JsonKind.Array, value: all };
          const bufs = entries.all();
          let buf: Aim<[Pinned<Buf>, Json]> | null = null;
          for (let i = 0; i < bufs.length; i++) {
            if (isText(bufs[i][0].bytes(), "ignores")) {
              buf = oneOf<[Pinned<Buf>, Json]>(bufs, i);
              break;
            }
          }
          if (buf !== null) aim<[Pinned<Buf>, Json]>(buf, [aimed<[Pinned<Buf>, Json]>(buf)[0], value]);
          else entries.push([Buf.ofText("ignores"), value]);
        }
        const byKind = jsonGet(ownJson, letters("$severityByKind"));
        if (byKind !== null) {
          const value = jsonClone(byKind);
          const bufs = entries.all();
          let entry: Aim<[Pinned<Buf>, Json]> | null = null;
          for (let i = 0; i < bufs.length; i++) {
            if (isText(bufs[i][0].bytes(), "$severityByKind")) {
              entry = oneOf<[Pinned<Buf>, Json]>(bufs, i);
              break;
            }
          }
          if (entry !== null) aim<[Pinned<Buf>, Json]>(entry, [aimed<[Pinned<Buf>, Json]>(entry)[0], value]);
          else entries.push([Buf.ofText("$severityByKind"), value]);
        }
      }
      const basePath = jsonGet(ownJson, letters("basePath"));
      if (basePath !== null) {
        const value = jsonClone(basePath);
        const bufs = entries.all();
        let entry: Aim<[Pinned<Buf>, Json]> | null = null;
        for (let i = 0; i < bufs.length; i++) {
          if (isText(bufs[i][0].bytes(), "basePath")) {
            entry = oneOf<[Pinned<Buf>, Json]>(bufs, i);
            break;
          }
        }
        if (entry !== null) aim<[Pinned<Buf>, Json]>(entry, [aimed<[Pinned<Buf>, Json]>(entry)[0], value]);
        else entries.push([Buf.ofText("basePath"), value]);
      }
      const object = pinned(this.object({ kind: JsonKind.Object, value: entries }));
      this.objects.push(object);
    }
    const entries = own.all();
    if (
      !entries.every(([all]) => {
        return isText(all.bytes(), "basePath") || isText(all.bytes(), "ignores") || isText(all.bytes(), "name");
      })
    ) {
      const object = pinned(this.object(ownJson));
      this.objects.push(object);
    }
  }

  /**
   * ESLint's `Cannot redefine plugin`, for a plugin that the config registers as `prefix` and a `NamedPlugin` with
   * that name. `location` is where the config's plugin is, or `null` if no module exports it. The config may have
   * imported the same package, and then ESLint also treats them as one plugin. `modules` lists all the modules that
   * are the config's plugin, if there are more than the one in `location`: one module can re-export another's
   * exports, and a package can have one build for `import` and one for `require`.
   */
  rejectDuplicatePlugin(this: Pinned<Reader>, prefix: Bytes, location: Json, modules: Json | null): void {
    const jsons = modules !== null ? jsonAsArray(modules) : null;
    const modules2: Lasting<Json[]> = jsons !== null ? jsons : [];
    const all = this.jsLocations.all();
    const count = Math.min(all.length, this.named);
    let found: boolean = false;
    for (let i = 0; i < count; i++) {
      const it = all[i];
      if (isSame(it[0], prefix)) {
        const json = it[1];
        const json2 = jsonGet(json, letters("module"));
        let holds: boolean;
        let json3: Json | null;
        if (json2 !== null) {
          const json4 = jsonGet(json, letters("export"));
          const path: Lasting<Json[]> | null = json4 !== null ? jsonAsArray(json4) : null;
          json3 =
            path !== null &&
            path.length <= 1 &&
            path.every(x => {
              const str = jsonAsStr(x);
              return str !== null && isText(str, "default");
            })
              ? json2
              : null;
        } else {
          json3 = null;
        }
        if (json3 === null) {
          holds = false;
        } else {
          const module = json3;
          let some: boolean = modules2.some(other => jsonEq(other, module));
          if (!some) {
            const json = jsonGet(location, letters("module"));
            let holds: boolean = json !== null && jsonEq(json, module);
            if (holds) {
              // `[]` and `["default"]` are the same for a module without a `default`.
              const json = jsonGet(location, letters("export"));
              const path: Lasting<Json[]> | null = json !== null ? jsonAsArray(json) : null;
              holds =
                path !== null &&
                path.length <= 1 &&
                path.every(x => {
                  const str = jsonAsStr(x);
                  return str !== null && isText(str, "default");
                });
            }
            some = holds;
          }
          holds = some;
        }
        if (!holds) {
          found = true;
          break;
        }
      }
    }
    if (found) throw new ThrownFlatConfigError(ConfigError.new([letters('The plugin "'), prefix, IS_LOADED_TWICE]));
  }

  /** Call this before anything is read. */
  addNamed(this: Pinned<Reader>, named: Pinned<Vec<[Pinned<JsPluginRulesPlugin>, Json]>>): void {
    this.named = named.length;
    const all = named.all();
    for (const [plugin, location] of all) {
      this.jsPluginLocationIndices.push(this.jsLocations.length);
      this.jsLocations.push([kept(plugin.name), location]);
      // It was requested by name, so nothing built in replaces it: `@stylistic` isn't left to `bun fmt`.
      this.foreignPrefixes.push(kept(plugin.name));
      this.jsPlugins.push(plugin);
    }
  }

  /**
   * Loads the plugins that have an enabled rule that isn't built in. Also registers the plugins that the config has
   * described, without loading anything: a comment can mention one of their rules, and Bun has to know whether that
   * rule exists.
   */
  loadJsPlugins(this: Pinned<Reader>, load: (a: Json, b: Bytes) => Pinned<JsPluginRulesPlugin>): void {
    const all = this.objects.all();
    const inJs = pinned(new Vec<Bytes>());
    for (const part of all) {
      for (const rule of part.rules.all()) {
        const nativeRule = this.nativeRule(rule.id);
        if (!(nativeRule === null || nativeRule.meta.handsBack)) continue;
        inJs.push(kept(rule.id));
      }
    }
    const bytess = this.jsLocations.all();
    for (let locationIndex = 0; locationIndex < bytess.length; locationIndex++) {
      const item = bytess[locationIndex];
      // A `NamedPlugin`.
      const x = locationIndex >>> 0;
      if (this.jsPluginLocationIndices.all().includes(x)) continue;
      const bytess2 = this.unknownRules.all();
      const inJsBytess = inJs.all();
      const vec = pinned(new Vec<Bytes>());
      for (const item of inJsBytess) {
        const ruleId = parseRuleId(item);
        if (!isSame(ruleId[0], bytess[locationIndex][0])) continue;
        vec.push(ruleId[1]);
      }
      let names = vec.all();
      const json = jsonGet(bytess[locationIndex][1], letters("described"));
      const described = json !== null ? jsonAsStr(json) : null;
      let found: boolean = false;
      for (;;) {
        const left = names;
        if (left.length === 0) break;
        names = subarray(left, 1);
        const name = left[0];
        const entry = pinned(Buf.ofText('{"name":'));
        writeJson(entry, { kind: JsonKind.String, value: pinned(Buf.of(name)) });
        entry.addText(',"isLazy":true}');
        if (described !== null && contains(described, entry.bytes())) {
          found = true;
          break;
        }
      }
      if (found) {
        const x = bytess[locationIndex][1];
        if (x.kind === JsonKind.Object) {
          const entries = x.value;
          const bufs = entries.all();
          for (let i = 0; i < bufs.length; i++) {
            if (!isText(bufs[i][0].bytes(), "described")) continue;
            bufs[i] = [bufs[i][0], { kind: JsonKind.Null }];
          }
        }
      }
      // A `--rulesdir` rule has no prefix, so it can have the same name as a built-in rule.
      let holds: boolean =
        bytess[locationIndex][0].length === 0 ||
        bytess2.some(x => {
          return isSame(parseRuleId(x)[0], bytess[locationIndex][0]);
        });
      if (!holds) {
        const bytes = bytess[locationIndex][0];
        holds = this.pluginsHandingBack.all().some(other => isSame(other, bytes));
      }
      if (holds || jsonGet(bytess[locationIndex][1], letters("described")) !== null) {
        let result: Pinned<JsPluginRulesPlugin>;
        try {
          result = load(bytess[locationIndex][1], bytess[locationIndex][0]);
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          throw new ThrownFlatConfigError(
            ConfigError.new([letters('Failed to load the plugin "'), bytess[locationIndex][0], letters('": '), e.error.bytes()]),
          );
        }
        this.jsPlugins.push(result);
        this.jsPluginLocationIndices.push(locationIndex >>> 0);
      }
      // From here on only its location is needed.
      const bytessX = bytess[locationIndex][1] as Json;
      if (bytessX.kind === JsonKind.Object) {
        const entries = bytessX.value;
        entries.retain(it => !isText(it[0].bytes(), "described"));
      }
    }
    const plugins = this.jsPlugins;
    this.unknownRules.retain(id => findJsRule(plugins.all(), id) === undefined);
  }

  finish(this: Pinned<Reader>, semantics: Semantics): Config {
    const x = pinned(this.basePath.moved());
    const x2 = pinned(Heads.new(this.objects.all()));
    const x3 = pinned(this.objects.moved());
    const { keepsOptions: x4, acceptsAllPlugins: x5, isLegacy: x6 } = semantics;
    const eslintMajor = semantics.isLegacy ? 8 : 10;
    const { prefersTypescriptRules: x7, hasEveryRule: x8 } = this;
    const x9 = pinned(this.notes.moved());
    const x10 = pinned(this.advice.moved());
    const x11 = pinned(this.unknownRules.moved());
    const x12 = pinned(this.jsPlugins.moved());
    const x13 = pinned(this.jsPluginLocationIndices.moved());
    const hasTwins = this.jsLocations.all().some(x => jsonGet(x[1], letters("twin")) !== null);
    const jsLocations = pinned(this.jsLocations.moved());
    const cache = LintCache.default();
    return new Config(
      /* basePath */ x.moved(),
      /* objects */ x3.moved(),
      /* keepsOptions */ x4,
      /* acceptsAllPlugins */ x5,
      /* isLegacy */ x6,
      eslintMajor,
      /* withoutModules */ false,
      /* infersGlobals */ InferGlobals.No,
      /* lintsAllNamedFiles */ false,
      /* dotPatterns */ null,
      /* prefersTypescriptRules */ x7,
      /* hasEveryRule */ x8,
      /* oxlintrcOptions */ new Vec<[Pinned<Buf>, Json]>(),
      /* oxlintPrintConfig */ new Vec<[Pinned<Buf>, Json]>(),
      /* notes */ x9.moved(),
      /* advice */ x10.moved(),
      /* unknownRules */ x11.moved(),
      /* jsPlugins */ x12.moved(),
      /* jsPluginLocationIndices */ x13.moved(),
      jsLocations.moved(),
      hasTwins,
      /* heads */ x2.moved(),
      cache,
    );
  }
}

/**
 * True if the plugin that a config registers as `prefix` is the one Bun implements, which requires its usual name.
 * `name` is the plugin's own name with its version, if it has one. Under another name, like `ts` or `node` in
 * `@antfu/eslint-config`, or if a different plugin uses the name, like `import-x` as `import` there, it runs as plain
 * JavaScript. That way its rules keep the names the config gives them, in reports and in comments. The same happens if
 * the built-in rules [don't replace it](Registry::replaces_plugin) and `canBeLoaded`, i.e. the config tells where
 * the plugin's own rules are.
 */
function isBuiltIn(registry: Pinned<Registry>, prefix: Bytes, name: Bytes | null, canBeLoaded: boolean): boolean {
  let package_: Bytes | null;
  if (name !== null) {
    const at = immutableLastIndexOfChar(name, ch("@"));
    package_ = at !== null && at > 0 ? cut(name, 0, at) : name;
  } else {
    package_ = null;
  }
  // ESLint keeps its own rules in a plugin named `@`.
  const answers = registry.replacesPlugin(prefix) || !canBeLoaded;
  return isText(prefix, "@") || (answers && pluginReplacesPackage(prefix, package_));
}

/**
 * A plugin's name: the name it declares, with its version, or else the package that exports it, if it was found in a
 * module. `name` and `located` are its entries in the object's `plugins` and `$jsPlugins`. eslint-plugin-import,
 * eslint-plugin-react and eslint-plugin-import-lite, which `@antfu/eslint-config` registers as `import`, don't declare
 * a name.
 */
function pluginDisplayName(name: Json, located: Json | null): Bytes | null {
  const str = jsonAsStr(name);
  if (str !== null) return str;
  const f = (): Bytes | null => {
    if (located === null) return null;
    const json = jsonGet(located, letters("module"));
    if (json === null) return null;
    return jsonAsStr(json);
  };
  const f2 = f();
  return f2 !== null ? packageOf(f2) : null;
}

/**
 * Adds the names of the plugins in `json` that aren't [built in](is_built_in). `json` is a config file's export or
 * part of it. An object can configure rules of a plugin that a later object registers.
 */
export function addForeignPrefixes(registry: Pinned<Registry>, json: Json, into: Pinned<Vec<Bytes>>): void {
  if (!isSafeToRecurse(init())) return;
  if (json.kind === JsonKind.Array) {
    for (const item of json.value.all()) addForeignPrefixes(registry, item, into);
    return;
  }
  const json2 = jsonGet(json, letters("plugins"));
  const plugins = json2 !== null ? jsonAsObject(json2) : null;
  const located = jsonGet(json, letters("$jsPlugins"));
  const all: Lasting<[Pinned<Buf>, Json][]> = plugins !== null ? plugins : [];
  for (const [prefix, name] of all) {
    const located2 = located !== null ? jsonGet(located, prefix.bytes()) : null;
    if (
      !isBuiltIn(registry, prefix.bytes(), pluginDisplayName(name, located2), located2 !== null) &&
      !into.all().some(x => isSame(x, prefix.bytes()))
    )
      into.push(kept(prefix.bytes()));
  }
  const extends_ = jsonGet(json, letters("extends"));
  if (extends_ !== null) addForeignPrefixes(registry, extends_, into);
}

/**
 * True if `settings` has an `import/resolver` or an `import/parsers` parser that the built-in rules don't emulate, or
 * a regular expression that isn't written as a string, which they don't read. The package's rules run in that case.
 */
export function settingsHaveUnknownResolver(settings: Json): boolean {
  const json = jsonGet(settings, letters("import/ignore"));
  const ignored = json !== null ? jsonAsArray(json) : null;
  const all: Lasting<Json[]> = ignored !== null ? ignored : [];
  if (all.some(x => jsonGet(x, letters("$regexp")) !== null)) return true;
  const json2 = jsonGet(settings, letters("import/internal-regex"));
  if (json2 !== null && jsonGet(json2, letters("$regexp")) !== null) return true;
  const json3 = jsonGet(settings, letters("import/parsers"));
  const parsers = json3 !== null ? jsonAsObject(json3) : null;
  const bufs: Lasting<[Pinned<Buf>, Json][]> = parsers !== null ? parsers : [];
  if (
    bufs.some(x => {
      const name = x[0].bytes();
      const namePackageOf = packageOf(name);
      return !(
        isText(namePackageOf, "espree") ||
        isText(namePackageOf, "@typescript-eslint/parser") ||
        isText(namePackageOf, "@typescript-eslint\\parser")
      );
    })
  ) {
    return true;
  }
  // `new Set(..)` throws on these.
  const coreModules = jsonGet(settings, letters("import/core-modules"));
  if (
    coreModules !== null &&
    (coreModules.kind === JsonKind.Bool || coreModules.kind === JsonKind.Number || coreModules.kind === JsonKind.Object)
  )
    return true;
  // `resolverReducer` recurses into arrays, and throws on anything that isn't a string or an object.
  const resolverSetting = jsonGet(settings, letters("import/resolver"));
  const jsons: Lasting<Json[]> = resolverSetting !== null && jsonIsTruthy(resolverSetting) ? [resolverSetting] : [];
  const pending = pinned(vecOf(jsons));
  while (pending.length > 0) {
    const it = pending.pop();
    switch (it.kind) {
      case JsonKind.Array:
        pending.add(it.value.all());
        continue;
      case JsonKind.String: {
        const name = it.value;
        const name2 = name.bytes();
        const name3 = packageOf(name2);
        const name4 = stripPrefix(name3, "eslint-import-resolver-") ?? name3;
        if (isText(name4, "node") || isText(name4, "typescript")) continue;
        break;
      }
      case JsonKind.Object: {
        const entries = it.value;
        if (
          entries.all().every(x => {
            const name = x[0].bytes();
            const name2 = packageOf(name);
            const name3 = stripPrefix(name2, "eslint-import-resolver-") ?? name2;
            return isText(name3, "node") || isText(name3, "typescript");
          })
        ) {
          continue;
        }
        break;
      }
      case JsonKind.Null:
        continue;
    }
    return true;
  }
  return false;
}

/** `settingsHaveUnknownResolver` for a config file's export, or part of it. */
export function hasUnknownResolver(json: Json): boolean {
  if (!isSafeToRecurse(init())) return false;
  if (json.kind === JsonKind.Array) return json.value.all().some(x => hasUnknownResolver(x));
  const settings = jsonGet(json, letters("settings"));
  if (settings !== null && settingsHaveUnknownResolver(settings)) return true;
  const json2 = jsonGet(json, letters("extends"));
  return json2 !== null && hasUnknownResolver(json2);
}

const META_KEYS: [Bytes, Bytes] = [letters("name"), letters("basePath")];

/**
 * `Kind.Problem` rules that [warn by default](Reader::set_severity_by_kind) anyway. An error fails CI, so it has to be right nearly
 * every time. These find unused or useless code, or code that people often write on purpose: `while (match = re.exec(text))`,
 * `object.hasOwnProperty(key)`, a regular expression that strips ANSI escapes.
 */
const WARN_BY_DEFAULT: Lasting<Bytes[]> = [
  letters("@typescript-eslint/await-thenable"),
  letters("@typescript-eslint/ban-ts-comment"),
  letters("@typescript-eslint/no-duplicate-enum-values"),
  letters("@typescript-eslint/no-extra-non-null-assertion"),
  letters("@typescript-eslint/no-non-null-asserted-optional-chain"),
  letters("@typescript-eslint/no-unsafe-argument"),
  letters("@typescript-eslint/no-unsafe-assignment"),
  letters("@typescript-eslint/no-unsafe-call"),
  letters("@typescript-eslint/no-unsafe-declaration-merging"),
  letters("@typescript-eslint/no-unsafe-function-type"),
  letters("@typescript-eslint/no-unsafe-member-access"),
  letters("@typescript-eslint/no-unsafe-return"),
  letters("@typescript-eslint/no-unused-vars"),
  letters("@typescript-eslint/no-wrapper-object-types"),
  letters("no-cond-assign"),
  letters("no-constant-condition"),
  letters("no-control-regex"),
  letters("no-empty-character-class"),
  letters("no-empty-pattern"),
  letters("no-ex-assign"),
  letters("no-prototype-builtins"),
  letters("no-self-assign"),
  letters("no-setter-return"),
  letters("no-unassigned-vars"),
  letters("no-unreachable"),
  letters("no-unused-private-class-members"),
  letters("no-unused-vars"),
  letters("no-useless-assignment"),
  letters("no-useless-backreference"),
];

/** `Config "name": ` or `Config (unnamed): `, the prefix of a `ConfigError`'s message. */
function configName(json: Json): Buf {
  const json2 = jsonGet(json, letters("name"));
  const name = json2 !== null ? jsonAsStr(json2) : null;
  if (name !== null && name.length !== 0) return concat(letters('Config "'), name, letters('": '));
  return Buf.ofText("Config (unnamed): ");
}

/** The error that `structuredClone` throws for a rule's options. See `serializeOption` in evaluate-describe.js. */
function uncloneableOption(json: Json): Pinned<Buf> | null {
  const json2 = jsonGet(json, letters("rules"));
  if (json2 === null) return null;
  const rules = jsonAsObject(json2);
  if (rules === null) return null;
  let found: [Pinned<Buf>, Bytes] | null = null;
  for (const rule of rules) {
    const f = (it: [Pinned<Buf>, Json]): [Pinned<Buf>, Bytes] | null => {
      const x = it[0];
      const why2 = uncloneableOptionWhy(it[1]);
      if (why2 === null) return null;
      return [x, why2];
    };
    const buf = f(rule);
    if (buf !== null) {
      found = buf;
      break;
    }
  }
  if (found === null) return null;
  const [id, why] = found;
  return concat(letters('Key "rules": Key "'), id.bytes(), letters('": '), why);
}

function uncloneableOptionWhy(json: Json): Bytes | null {
  switch (json.kind) {
    case JsonKind.Array: {
      const all = json.value.all();
      let found: Bytes | null = null;
      for (const item of all) {
        const why2 = uncloneableOptionWhy(item);
        if (why2 !== null) {
          found = why2;
          break;
        }
      }
      return found;
    }
    case JsonKind.Object: {
      if (jsonGet(json, letters("$unserializable")) !== null) {
        const json2 = jsonGet(json, letters("why"));
        if (json2 === null) return null;
        return jsonAsStr(json2);
      }
      const entries = json.value;
      const all = entries.all();
      let found: Bytes | null = null;
      for (const item of all) {
        const why2 = uncloneableOptionWhy(item[1]);
        if (why2 !== null) {
          found = why2;
          break;
        }
      }
      return found;
    }
    default:
      return null;
  }
}

/** `ValidationStrategy.object` */
function isObject(value: Json): boolean {
  "use inline";
  if (value.kind === JsonKind.Object || value.kind === JsonKind.Array) return true;
  return false;
}

/** How `flatConfigSchema` validates `linterOptions`. */
function validateLinterOptions(value: Json): Pinned<Buf> | null {
  if (!isObject(value)) return Buf.ofText("Expected an object.");
  const bufs = jsonAsObject(value);
  const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
  for (const [key, value] of all) {
    let problem: Bytes | null;
    if (isText(key.bytes(), "noInlineConfig")) {
      problem = jsonAsBool(value) === null ? letters("Expected a boolean.") : null;
    } else if (isText(key.bytes(), "reportUnusedDisableDirectives")) {
      problem = severityOf(value) === null && jsonAsBool(value) === null ? EXPECTED_ONE_OF : null;
    } else if (isText(key.bytes(), "reportUnusedInlineConfigs")) {
      problem = severityOf(value) === null ? letters('Expected one of: "error", "warn", "off", 0, 1, or 2.') : null;
    } else {
      return concat(letters('Unexpected key "'), key.bytes(), letters('" found.'));
    }
    if (problem !== null) return concat(letters('Key "'), key.bytes(), letters('": '), problem);
  }
  return null;
}

/**
 * `ObjectSchema.validate` with `flatConfigSchema`. Returns what's wrong with a config object. ESLint only validates an
 * object when it's merged, so only if it matches a file.
 */
function validateObject(entries: Lasting<[Pinned<Buf>, Json][]>): Pinned<Buf> | null {
  for (const [key, value] of entries) {
    let problem: Pinned<Buf> | null;
    if (
      isText(key.bytes(), "basePath") ||
      isText(key.bytes(), "files") ||
      isText(key.bytes(), "ignores") ||
      isText(key.bytes(), "language") ||
      isText(key.bytes(), "processor")
    ) {
      problem = null;
    } else if (isText(key.bytes(), "name") && jsonAsStr(value) === null) {
      problem = Buf.ofText("Property must be a string.");
    } else if (isText(key.bytes(), "name")) {
      problem = null;
    } else if ((isText(key.bytes(), "settings") || isText(key.bytes(), "languageOptions")) && !isObject(value)) {
      problem = Buf.ofText("Expected an object.");
    } else if (isText(key.bytes(), "settings") || isText(key.bytes(), "languageOptions")) {
      problem = null;
    } else if (isText(key.bytes(), "linterOptions")) {
      problem = validateLinterOptions(value);
    } else if (isText(key.bytes(), "plugins")) {
      if (value.kind === JsonKind.Object) {
        problem = null;
      } else if (value.kind === JsonKind.Array) {
        problem = Buf.ofText("This appears to be in eslintrc format (array of strings) rather than flat config format (object).");
      } else {
        problem = Buf.ofText("Expected an object.");
      }
    } else if (
      isText(key.bytes(), "$changesLinter") ||
      isText(key.bytes(), "$defaultOptions") ||
      isText(key.bytes(), "$framework") ||
      isText(key.bytes(), "$gitignoreLines") ||
      isText(key.bytes(), "$globsOfBun") ||
      isText(key.bytes(), "$ignorePatterns") ||
      isText(key.bytes(), "$jsPlugins") ||
      isText(key.bytes(), "$otherPlugins") ||
      isText(key.bytes(), "$packageType") ||
      isText(key.bytes(), "$parser") ||
      isText(key.bytes(), "$pluginModules") ||
      isText(key.bytes(), "$processor") ||
      isText(key.bytes(), "$severityByKind") ||
      isText(key.bytes(), "$source") ||
      isText(key.bytes(), "$withoutWarnings")
    ) {
      // Bun's own keys. See `Config.fromFlatJsonWithPlugins`.
      problem = null;
    } else if (isText(key.bytes(), "rules") && !isObject(value)) {
      problem = Buf.ofText("Expected an object.");
    } else if (isText(key.bytes(), "rules")) {
      const bufs = jsonAsObject(value);
      const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
      const result: [Pinned<Buf>, Json] | null =
        all.find(item => !isText(item[0].bytes(), "__proto__") && RuleSetting.new(item[0].bytes(), item[1]) === null) ?? null;
      const buf: Pinned<Buf> | null = result !== null ? concat(letters('Key "'), result[0].bytes(), EXPECTED_SEVERITY_OF) : null;
      problem = buf;
    } else if (
      isText(key.bytes(), "env") ||
      isText(key.bytes(), "extends") ||
      isText(key.bytes(), "globals") ||
      isText(key.bytes(), "ignorePatterns") ||
      isText(key.bytes(), "noInlineConfig") ||
      isText(key.bytes(), "overrides") ||
      isText(key.bytes(), "parser") ||
      isText(key.bytes(), "parserOptions") ||
      isText(key.bytes(), "reportUnusedDisableDirectives") ||
      isText(key.bytes(), "root")
    ) {
      problem = Buf.ofText("This appears to be in eslintrc format rather than flat config format.");
    } else {
      return concat(letters('Unexpected key "'), key.bytes(), letters('" found.'));
    }
    if (problem !== null) return concat(letters('Key "'), key.bytes(), letters('": '), problem.bytes());
  }
  return null;
}

/** `extendConfigFiles`: every combination of a pattern from one list and a pattern from the other. */
function extendFiles(base: Lasting<Json[]>, extension: Lasting<Json[]>): Vec<Json> {
  if (extension.length === 0) return vecOf<Json>(base.map(x => jsonClone(x)));
  if (base.length === 0) return vecOf<Json>(extension.map(x => jsonClone(x)));
  const out = pinned(roomy<Json>(base.length * extension.length));
  for (const a of base) {
    for (const b of extension) {
      const all = pinned(new Vec<Json>());
      const jsons: Pinned<Vec<Json>> =
        a.kind === JsonKind.Array ? vecOf(a.value.all().map(x => jsonClone(x))) : vecOf<Json>([jsonClone(a)]);
      all.add(jsons.all());
      const jsons2: Pinned<Vec<Json>> =
        b.kind === JsonKind.Array ? vecOf(b.value.all().map(x => jsonClone(x))) : vecOf<Json>([jsonClone(b)]);
      all.add(jsons2.all());
      out.push({ kind: JsonKind.Array, value: all });
    }
  }
  return out.moved();
}

/** ESLint's `defaultConfig`. */
export const DEFAULT_CONFIG: Bytes = bytesOf(
  '[\n    { "language": "@/js", "linterOptions": { "reportUnusedDisableDirectives": 1 } },\n    { "ignores": ["**/node_modules/", ".git/"] },\n    { "files": ["**/*.js", "**/*.mjs"] },\n    { "files": ["**/*.cjs"], "languageOptions": { "sourceType": "commonjs", "ecmaVersion": "latest" } }\n]',
);

export function read(reader: Pinned<Reader>, json: Json): void {
  if (json.kind === JsonKind.Array) {
    const items = json.value;
    if (isSafeToRecurse(init())) {
      for (const item of items.all()) read(reader, item);
      return;
    }
  }
  reader.objectWithExtends(json);
}

export class ThrownFlatConfigError {
  constructor(readonly error: ConfigError) {}
}
