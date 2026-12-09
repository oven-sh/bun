"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, rawEquals, subarray } from "dough";
import { splitOnceChar } from "../../bun-core/string/immutable.ts";
import { jsonStringify } from "../../bun-core/string/index.ts";
import { Severity } from "../context.ts";
import type { RulesRule } from "../js-plugin/rules.ts";
import { RuleIdKind, ruleIdToVec, writeJson } from "../linter/message.ts";
import { deprecatedInfo, deprecatedRule } from "../linter/registry.ts";
import {
  type ConfiguredJsRule,
  type ConfiguredRule,
  type Entry,
  EntryKind,
  type FormattingRule,
  type ResolvedConfig,
} from "../linter/resolved.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsStr, jsonClone, jsonGet } from "../../sema/json.ts";

/** `getShorthandName(name, "eslint-plugin")` */
function shorthand(name: Bytes): Buf {
  const parts = splitOnceChar(name, ch("/"));
  if (name.length >= 1 && name[0] === ch("@") && parts !== null && isText(parts[1], "eslint-plugin")) {
    const scope = parts[0];
    return Buf.of(scope);
  }
  if (name.length >= 1 && name[0] === ch("@") && parts !== null) {
    const [scope, rest] = parts;
    const rest2 = stripPrefix(rest, "eslint-plugin-");
    if (rest2 !== null && rest2.length !== 0) return concat(scope, letters("/"), rest2);
    return Buf.of(name);
  }
  if (name.length >= 1 && name[0] === ch("@") && parts === null) return Buf.of(name);
  return Buf.of(stripPrefix(name, "eslint-plugin-") ?? name);
}

/** `getDeprecatedRuleReplacements` */
function replacements(deprecated: Json, replacedBy: Json): Json {
  if (deprecated.kind !== JsonKind.Object) {
    switch (replacedBy.kind) {
      case JsonKind.Null:
        return { kind: JsonKind.Array, value: new Vec<Json>() };
      case JsonKind.Bool:
        if (!replacedBy.value) return { kind: JsonKind.Array, value: new Vec<Json>() };
        break;
      case JsonKind.Number: {
        const n = replacedBy.value;
        if (n === 0 || !rawEquals(n, n)) return { kind: JsonKind.Array, value: new Vec<Json>() };
        break;
      }
      case JsonKind.String: {
        const text = replacedBy.value;
        if (text.length === 0) return { kind: JsonKind.Array, value: new Vec<Json>() };
        break;
      }
    }
    return jsonClone(replacedBy);
  }
  const json = jsonGet(deprecated, letters("replacedBy"));
  const all = json !== null ? jsonAsArray(json) : null;
  const jsons: Lasting<Json[]> = all !== null ? all : [];
  const vec = pinned(new Vec<Json>());
  vec.reserve(jsons.length);
  for (const json of jsons) {
    const f = (it: Json, key: Bytes): Pinned<Buf> | null => {
      const json = jsonGet(it, key);
      if (json === null) return null;
      const json2 = jsonGet(json, letters("name"));
      if (json2 === null) return null;
      const str = jsonAsStr(json2);
      if (str === null) return null;
      return Buf.of(str);
    };
    const buf = f(json, letters("plugin"));
    let plugin: Pinned<Buf> | null;
    if (buf !== null) {
      const buffer = pinned(shorthand(buf.bytes()));
      plugin = concat(buffer.bytes(), letters("/"));
    } else {
      plugin = null;
    }
    const f2 = (it: Json, key: Bytes): Pinned<Buf> | null => {
      const json = jsonGet(it, key);
      if (json === null) return null;
      const json2 = jsonGet(json, letters("name"));
      if (json2 === null) return null;
      const str = jsonAsStr(json2);
      if (str === null) return null;
      return Buf.of(str);
    };
    const rule = f2(json, letters("rule")) ?? pinned(new Buf());
    const buf2 = pinned(new Buf());
    const bufs: Lasting<Pinned<Buf>[]> = [plugin ?? pinned(new Buf()), rule];
    for (const buf of bufs) buf2.add(buf.bytes());
    vec.push({ kind: JsonKind.String, value: buf2 });
  }
  return { kind: JsonKind.Array, value: vec };
}

function writeJs(out: Pinned<Buf>, rule: Pinned<RulesRule>, given: [Json, Json]): void {
  const [deprecated, replacedBy] = given;
  out.addText('{"ruleId":');
  jsonStringify(rule.id, out);
  out.addText(',"replacedBy":');
  writeJson(out, replacements(deprecated, replacedBy));
  if (deprecated.kind === JsonKind.Object) {
    out.addShort(0x3a226f666e69222cn, 8);
    writeJson(out, deprecated);
  }
  out.push(ch("}"));
}

function write(out: Pinned<Buf>, rule: [string, u16]): void {
  "use inline";
  const all = rule[0];
  const rest = deprecatedInfo(rule);
  out.add(concat(letters('{"ruleId":"'), bytesNear(all), letters('",'), rest, letters("}")).bytes());
}

/** `JSON.stringify(result.usedDeprecatedRules)` for a file that uses `config`. */
export function writeUsed(out: Pinned<Buf>, config: Pinned<ResolvedConfig> | null): void {
  out.push(ch("["));
  const start = out.length;
  const all: Lasting<Pinned<ResolvedConfig>[]> = config !== null ? [config] : [];
  for (const part of all) {
    const configuredRules = part.rules.all();
    const vec = pinned(new Vec<[usize, Pinned<ConfiguredRule>]>());
    vec.reserve(configuredRules.length);
    for (let item = 0; item < configuredRules.length; item++) vec.push([item, configuredRules[item]]);
    let native = vec.all();
    const configuredJsRules = part.jsRules.all();
    const vec2 = pinned(new Vec<[usize, ConfiguredJsRule]>());
    vec2.reserve(configuredJsRules.length);
    for (let item = 0; item < configuredJsRules.length; item++) vec2.push([item, configuredJsRules[item]]);
    let js = vec2.all();
    let formatting = part.formattingRules.all();
    const next = (): Entry | null => {
      const left = native;
      const left2 = js;
      const seen = left.length > 0 ? left[0][0] : part.rules.length;
      const seen2 = left2.length > 0 ? left2[0][0] : part.jsRules.length;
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
    for (let entry = next(); entry !== null; entry = next()) {
      const before = out.length;
      if (before > start) out.push(ch(","));
      const separated = out.length;
      const entry2 = entry;
      switch (entry2.kind) {
        case EntryKind.Native: {
          const rule = entry2.value;
          if (rule.severity !== Severity.Off && rule.entry.meta.isDeprecated) {
            const id = pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: rule.entry.meta }));
            const deprecated = deprecatedRule(id.bytes());
            const all: Lasting<[string, u16][]> = deprecated !== null ? [deprecated] : [];
            for (const item of all) write(out, item);
            break;
          }
          break;
        }
        case EntryKind.Js: {
          const rule = entry2.value;
          if (rule.severity !== Severity.Off) {
            const rule2 = rule.configured.rule;
            const deprecated = rule2.getAbout().deprecated;
            const jsons: Lasting<[Json, Json][]> = deprecated !== null ? [deprecated.value] : [];
            for (const json of jsons) writeJs(out, rule2, json);
            break;
          }
          break;
        }
        case EntryKind.Formatting: {
          const rule = entry2.value;
          if (rule.severity !== Severity.Off) {
            write(out, rule.rule);
            break;
          }
          break;
        }
      }
      if (out.length === separated) out.truncate(before);
    }
  }
  out.push(ch("]"));
}
