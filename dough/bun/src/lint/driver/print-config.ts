"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import type { Severity } from "../context.ts";
import { Global, Parser, SourceType } from "../language.ts";
import { RuleIdKind, ruleIdToVec, writeJsonIndented } from "../linter/message.ts";
import {
  type ConfiguredJsRule,
  type ConfiguredRule,
  type Entry,
  EntryKind,
  type FormattingRule,
  type ResolvedConfig,
} from "../linter/resolved.ts";
import { type Plugin, pluginPrefix } from "../rule.ts";
import { type Json, JsonKind, jsonClone, jsonEq } from "../../sema/json.ts";

export function printConfigText(text: Bytes): Json {
  "use noinline";
  return { kind: JsonKind.String, value: pinned(Buf.of(text)) };
}

export function printConfigObject(entries: Pinned<Vec<[Bytes, Json]>>): Json {
  "use noinline";
  const all = entries.all();
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([Buf.of(item[0]), item[1]]);
  return { kind: JsonKind.Object, value: vec };
}

/**
 * Returns what ESLint prints for a file with `config`, except for the rules' default options, which ESLint fills in.
 * `null` means the file isn't linted.
 */
export function print(config: Pinned<ResolvedConfig> | null): Buf {
  if (config === null) return Buf.ofText("undefined");
  const linterOptions = pinned(new Vec<[Bytes, Json]>());
  if (config.linter.noInlineConfig) linterOptions.push([letters("noInlineConfig"), { kind: JsonKind.Bool, value: true }]);
  linterOptions.push([
    letters("reportUnusedDisableDirectives"),
    { kind: JsonKind.Number, value: config.linter.reportUnusedDisableDirectives },
  ]);
  if (config.linter.reportUnusedInlineConfigs !== 0) {
    linterOptions.push([letters("reportUnusedInlineConfigs"), { kind: JsonKind.Number, value: config.linter.reportUnusedInlineConfigs }]);
  }
  const all = config.rules.all();
  const vec = pinned(new Vec<[usize, Pinned<ConfiguredRule>]>());
  vec.reserve(all.length);
  for (let item = 0; item < all.length; item++) vec.push([item, all[item]]);
  let native = vec.all();
  const configuredJsRules = config.jsRules.all();
  const vec2 = pinned(new Vec<[usize, ConfiguredJsRule]>());
  vec2.reserve(configuredJsRules.length);
  for (let item = 0; item < configuredJsRules.length; item++) vec2.push([item, configuredJsRules[item]]);
  let js = vec2.all();
  let formatting = config.formattingRules.all();
  const next = (): Entry | null => {
    const left = native;
    const left2 = js;
    const seen = left.length > 0 ? left[0][0] : config.rules.length;
    const seen2 = left2.length > 0 ? left2[0][0] : config.jsRules.length;
    const left3 = formatting;
    const holds = left3.length > 0 && holdsFor(left3[0], it => it.position[0] <= seen && it.position[1] <= seen2);
    let formattingRule: FormattingRule | null;
    if (holds) {
      formatting = subarray(left3, 1);
      formattingRule = left3[0];
    } else {
      formattingRule = null;
    }
    const rule = formattingRule;
    if (rule !== null) return { kind: EntryKind.Formatting, value: rule };
    const left4 = js;
    let configuredJsRule: [usize, ConfiguredJsRule] | null;
    if (left4.length > 0 && left4[0][1].position <= seen) {
      js = subarray(left4, 1);
      configuredJsRule = left4[0];
    } else {
      configuredJsRule = null;
    }
    if (configuredJsRule !== null) {
      const rule = configuredJsRule[1];
      return { kind: EntryKind.Js, value: rule };
    }
    const left5 = native;
    if (left5.length > 0) native = subarray(left5, 1);
    if (left5.length === 0) return null;
    return { kind: EntryKind.Native, value: left5[0][1] };
  };
  const plugins = pinned(vecOf([printConfigText(letters("@"))]));
  const configuredRules = config.rules.all();
  const configPlugins = config.plugins;
  const plugins2: Pinned<Vec<Plugin>> | null = configPlugins !== null ? configPlugins.clone() : null;
  let plugins3: Pinned<Vec<Plugin>>;
  if (plugins2 !== null) {
    plugins3 = plugins2;
  } else {
    const vec = pinned(new Vec<Plugin>());
    vec.reserve(configuredRules.length);
    for (const configuredRule of configuredRules) vec.push(configuredRule.entry.meta.plugin);
    plugins3 = vec;
  }
  for (const item of plugins3.all()) {
    const prefix = printConfigText(bytesNear(pluginPrefix(item)));
    if (!jsonEq(prefix, printConfigText(NOTHING)) && !plugins.all().some(other => jsonEq(other, prefix))) plugins.push(prefix);
  }
  for (const foreignPlugin of config.foreignPlugins.all()) plugins.push(printConfigText(foreignPlugin));
  if (config.printedPlugins.length !== 0) {
    plugins.truncate(1);
    for (const printedPlugin of config.printedPlugins.all()) plugins.push(printConfigText(printedPlugin));
  }
  const language = config.language;
  const sourceType = language.sourceType;
  let bytes: Bytes;
  if (language.withoutModuleSyntax !== null) {
    // Babel's and oxc's name for a source type that's decided by the file's syntax.
    bytes = letters("unambiguous");
  } else {
    switch (sourceType) {
      case SourceType.Module:
        bytes = letters("module");
        break;
      case SourceType.Script:
        bytes = letters("script");
        break;
      default:
        bytes = letters("commonjs");
        break;
    }
  }
  const json = printConfigText(bytes);
  const json2: Json = { kind: JsonKind.Number, value: language.ecmaVersion as number };
  const parser = language.parser;
  let bytes2: Bytes;
  switch (parser) {
    case Parser.Espree:
      bytes2 = letters("espree");
      break;
    case Parser.TypeScript:
      bytes2 = letters("typescript-eslint/parser");
      break;
    default:
      bytes2 = letters("unknown");
      break;
  }
  const parserOptions = language.parserOptions;
  const languageOptions = pinned(
    vecOf<[Bytes, Json]>([
      [letters("sourceType"), json],
      [letters("ecmaVersion"), json2],
      [letters("parser"), printConfigText(bytes2)],
      [
        letters("parserOptions"),
        parserOptions.kind === JsonKind.Null ? printConfigObject(new Vec<[Bytes, Json]>()) : jsonClone(language.parserOptions),
      ],
    ]),
  );
  if (language.globals.length !== 0) {
    const bytess = language.globals.all();
    const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
    vec.reserve(bytess.length);
    for (const [name, global] of bytess) {
      let value: Bytes;
      switch (global) {
        case Global.Readonly:
          value = letters("readonly");
          break;
        case Global.Writable:
          value = letters("writable");
          break;
        default:
          value = letters("off");
          break;
      }
      vec.push([Buf.of(name), printConfigText(value)]);
    }
    languageOptions.push([letters("globals"), { kind: JsonKind.Object, value: vec }]);
  }
  const entries = pinned(vecOf<[Bytes, Json]>([[letters("linterOptions"), printConfigObject(linterOptions)]]));
  if (language.settings.kind !== JsonKind.Null) entries.push([letters("settings"), jsonClone(language.settings)]);
  const vec3 = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (let item = next(); item !== null; item = next()) {
    const f = (entry: Entry): [Pinned<Buf>, Json] | null => {
      let id: Pinned<Buf>;
      let severity: Severity;
      let options: Lasting<Json[]>;
      switch (entry.kind) {
        case EntryKind.Native: {
          const rule = entry.value;
          if (config.onlyHasDefaults(rule)) return null;
          const entryRule = entry.value;
          const name = entryRule.getName();
          const id2 = name !== null ? pinned(Buf.of(name)) : pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: entryRule.entry.meta }));
          id = id2;
          severity = entryRule.severity;
          options = entryRule.options;
          break;
        }
        case EntryKind.Js: {
          const rule = entry.value;
          const id2 = pinned(Buf.of(rule.configured.rule.id));
          id = id2;
          severity = rule.severity;
          options = rule.options;
          break;
        }
        case EntryKind.Formatting: {
          const rule = entry.value;
          id = Buf.ofText(rule.rule[0]);
          severity = rule.severity;
          options = rule.options.all();
          break;
        }
      }
      const jsons: Lasting<Json[]> = [{ kind: JsonKind.Number, value: severity as number }];
      const vec = pinned(new Vec<Json>());
      vec.add(jsons);
      for (const item of options) vec.push(jsonClone(item));
      return [id, { kind: JsonKind.Array, value: vec }];
    };
    const buf = f(item);
    if (buf === null) continue;
    vec3.push(buf);
  }
  entries.push([letters("rules"), { kind: JsonKind.Object, value: vec3 }]);
  entries.push([letters("plugins"), { kind: JsonKind.Array, value: plugins }]);
  const languageName = config.languageName;
  entries.push([letters("language"), printConfigText(languageName ?? letters("@/js"))]);
  const options = config.otherLanguageOptions;
  entries.push([
    letters("languageOptions"),
    options !== null && options.kind === JsonKind.Null
      ? printConfigObject(new Vec<[Bytes, Json]>())
      : options !== null
        ? jsonClone(options)
        : printConfigObject(languageOptions),
  ]);
  const processor = config.processor;
  if (processor !== null) entries.push([letters("processor"), printConfigText(processor)]);
  const out = pinned(new Buf());
  writeJsonIndented(out, printConfigObject(entries), 0);
  return out.moved();
}
