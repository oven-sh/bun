"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Severity } from "../../context.ts";
import { Configuration } from "../../js-plugin/eslint.ts";
import { type Plugin, type RulesRule, hasNonJsonValue } from "../../js-plugin/rules.ts";
import { parse } from "../../json.ts";
import type { RuleSetting } from "./merge.ts";
import { parseRuleId } from "../registry.ts";
import { type LinterOptions, findJsRule } from "../resolved.ts";
import { type Json, JsonKind, jsonAsObject, jsonClone, jsonGet } from "../../../sema/json.ts";

/** The merged result of the objects that apply to a file. */
export class Parts implements Value {
  constructor(
    readonly language: Bytes | null,
    readonly languageOptions: Json,
    readonly settings: Json,
    readonly linter: Inline<Pinned<LinterOptions>>,
    readonly rules: Lasting<RuleSetting[]>,
    /** The `$parser` of the object that `languageOptions.parser` came from, if a module exports the parser. */
    readonly parser: Json | null,
    /** The plugins' prefixes. */
    readonly plugins: Lasting<Bytes[]>,
    /** The `$jsPlugins` of all the config's objects: each prefix with its plugin's location. */
    readonly locations: Lasting<[Bytes, Json][]>,
    /** The plugins whose contents are known. */
    readonly jsPlugins: Lasting<Pinned<Plugin>[]>,
  ) {}
}

function forEslintObject(entries: Pinned<Vec<[Bytes, Json]>>): Json {
  const all = entries.all();
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([Buf.of(item[0]), item[1]]);
  return { kind: JsonKind.Object, value: vec };
}

function forEslintNumber(severity: Severity): Json {
  return { kind: JsonKind.Number, value: severity };
}

/** Returns `null` if only running the config file itself can produce the config. */
export function build(parts: Pinned<Parts>): Pinned<Configuration> | null {
  // A parser nested in another parser's options is serialized as its name.
  const parserOptions = jsonGet(parts.languageOptions, letters("parserOptions"));
  if (
    (parserOptions !== null && jsonGet(parserOptions, letters("parser")) !== null) ||
    (parserOptions !== null && jsonGet(parserOptions, letters("programs")) !== null) ||
    hasNonJsonValue(parts.languageOptions) ||
    hasNonJsonValue(parts.settings)
  )
    return null;
  const found = parts.rules.some(item => {
    if (item.severity === Severity.Off) return false;
    return item.options.all().some(x => hasNonJsonValue(x));
  });
  if (found) return null;
  const bufs = jsonAsObject(parts.languageOptions);
  const options: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
  if (parts.parser === null && options.some(x => isText(x[0].bytes(), "parser"))) return null;
  const id = parts.language;
  const languagePlugin = id !== null ? parseRuleId(id)[0] : null;
  const plugins = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (const prefix of parts.plugins) {
    if (isText(prefix, "@") || plugins.all().some(x => isSame(x[0].bytes(), prefix))) continue;
    let isNeeded: boolean = languagePlugin !== null && isSame(languagePlugin, prefix);
    const modules = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const rule of parts.rules) {
      if (rule.severity === Severity.Off) continue;
      if (!isSame(rule.plugin, prefix)) continue;
      const jsRule = findJsRule(parts.jsPlugins, rule.id);
      const rule2 = jsRule !== undefined ? jsRule : null;
      let json: Json | null;
      if (rule2 !== null) {
        const f = (it: Pinned<RulesRule>): Json | null => {
          const text = it.location();
          if (text === null) return null;
          return parse(text);
        };
        json = f(rule2);
      } else {
        json = null;
      }
      if (json !== null) modules.push([Buf.of(parseRuleId(rule.id)[1]), json]);
      else isNeeded = true;
    }
    const result = parts.locations.find(item => isSame(item[0], prefix)) ?? null;
    if (result === null) {
      if (isNeeded) return null;
      continue;
    }
    const location = result[1];
    plugins.push([
      Buf.of(prefix),
      forEslintObject(
        vecOf([
          [letters("location"), jsonClone(location)],
          [letters("rules"), { kind: JsonKind.Object, value: modules }],
          [letters("isNeeded"), { kind: JsonKind.Bool, value: isNeeded }],
        ]),
      ),
    ]);
  }
  const linter = forEslintObject(
    vecOf([
      [letters("noInlineConfig"), { kind: JsonKind.Bool, value: parts.linter.noInlineConfig }],
      [letters("reportUnusedDisableDirectives"), forEslintNumber(parts.linter.reportUnusedDisableDirectives)],
      [letters("reportUnusedInlineConfigs"), forEslintNumber(parts.linter.reportUnusedInlineConfigs)],
    ]),
  );
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (const option of options) {
    if (!!isText(option[0].bytes(), "parser")) continue;
    vec.push([option[0].clone(), jsonClone(option[1])]);
  }
  const json: Json = { kind: JsonKind.Object, value: vec };
  const vec2 = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (const rule of parts.rules) {
    if ((rule.severity as Severity) === Severity.Off) continue;
    const jsons: Lasting<Json[]> = [forEslintNumber(rule.severity)];
    const ruleJsons = rule.options.all();
    const x = pinned(Buf.of(rule.id));
    const vec = pinned(new Vec<Json>());
    vec.add(jsons);
    for (const ruleJson of ruleJsons) vec.push(jsonClone(ruleJson));
    vec2.push([x, { kind: JsonKind.Array, value: vec }]);
  }
  const config = pinned(
    vecOf<[Bytes, Json]>([
      [letters("languageOptions"), json],
      [letters("linterOptions"), linter],
      [letters("rules"), { kind: JsonKind.Object, value: vec2 }],
    ]),
  );
  const language = parts.language;
  if (language !== null) config.push([letters("language"), { kind: JsonKind.String, value: pinned(Buf.of(language)) }]);
  if (parts.settings.kind === JsonKind.Object) config.push([letters("settings"), jsonClone(parts.settings)]);
  const configObject = forEslintObject(config);
  const parser = parts.parser;
  const json2 = parser !== null ? jsonClone(parser) : null;
  return Configuration.new(
    forEslintObject(
      vecOf([
        [letters("object"), configObject],
        [letters("parser"), json2 ?? { kind: JsonKind.Null }],
        [letters("plugins"), { kind: JsonKind.Object, value: plugins }],
      ]),
    ),
  );
}
