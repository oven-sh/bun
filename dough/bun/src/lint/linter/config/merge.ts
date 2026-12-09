"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { type Aim, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import type { Severity } from "../../context.ts";
import { severityOf } from "../resolved.ts";
import { deepMergeArrays } from "../schema/index.ts";
import type { Plugin } from "../../rule.ts";
import { type Json, JsonKind, getValueOfJson_2, jsonAsObject, jsonClone } from "../../../sema/json.ts";

/** `deepMerge(first, second)`: objects are merged, anything else is replaced. */
function deepMerge(first: Pinned<Vec<[Pinned<Buf>, Json]>>, second: Lasting<[Pinned<Buf>, Json][]>): void {
  for (const [key, value] of second) {
    if (isText(key.bytes(), "__proto__")) continue;
    const all = first.all();
    let existing: Aim<[Pinned<Buf>, Json]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (isSame(all[i][0].bytes(), key.bytes())) {
        existing = oneOf(all, i);
        break;
      }
    }
    if (existing !== null && aimed<[Pinned<Buf>, Json]>(existing)[1].kind === JsonKind.Object) {
      const existing2 = getValueOfJson_2(aimed<[Pinned<Buf>, Json]>(existing)[1]);
      if (value.kind === JsonKind.Object) {
        const bufs = jsonAsObject(value);
        deepMerge(existing2, bufs !== null ? bufs : []);
        continue;
      }
    }
    if (existing !== null) aim<[Pinned<Buf>, Json]>(existing, [aimed<[Pinned<Buf>, Json]>(existing)[0], jsonClone(value)]);
    else first.push([key.clone(), jsonClone(value)]);
  }
}

/** `deepMerge` for two values, either of which can be missing. */
export function deepMergeInto(first: Json, second: Json): Json {
  if (second.kind !== JsonKind.Object) return first;
  const second2 = second.value;
  if (first.kind !== JsonKind.Object) first = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() } as Json;
  const json = first;
  if (json.kind === JsonKind.Object) {
    const jsonFirst = json.value;
    deepMerge(jsonFirst, second2.all());
    return first;
  }
  return first;
}

/** A normalized `rules` entry: the severity and the options after it. */
export class RuleSetting implements Value {
  constructor(
    public id: Bytes,
    /**
     * The plugin that ESLint takes the rule from, as written. Empty for ESLint's own rules and for names that only
     * oxlint has.
     */
    public plugin: Bytes,
    /**
     * The built-in plugin that the written name belongs to, under any of the plugin's aliases. `null` for a JavaScript
     * plugin's rule.
     */
    public builtinPlugin: Plugin | null,
    public severity: Severity,
    readonly options: Inline<Pinned<Vec<Json>>>,
    /** It has no options, so it keeps those of the setting it overrides. */
    public hasOnlySeverity: boolean,
    /** It's ignored if an earlier setting already covers the rule. */
    public yields: boolean,
    /**
     * The rule's default options with no config file: `$defaultOptions` in `bun lint`'s default config. Options from a later
     * setting are merged over them, the way ESLint merges options over a rule's `meta.defaultOptions`. Empty with a config file.
     */
    readonly defaults: Inline<Pinned<Vec<Json>>>,
  ) {}

  moved(): RuleSetting {
    return new RuleSetting(
      this.id,
      this.plugin,
      this.builtinPlugin,
      this.severity,
      this.options.moved(),
      this.hasOnlySeverity,
      this.yields,
      this.defaults.moved(),
    );
  }

  become(this: Pinned<RuleSetting>, other: RuleSetting): void {
    this.id = other.id;
    this.plugin = other.plugin;
    this.builtinPlugin = other.builtinPlugin;
    this.severity = other.severity;
    this.options.become(other.options);
    this.hasOnlySeverity = other.hasOnlySeverity;
    this.yields = other.yields;
    this.defaults.become(other.defaults);
  }

  clone(this: Pinned<RuleSetting>): RuleSetting {
    return new RuleSetting(
      kept(this.id),
      kept(this.plugin),
      this.builtinPlugin,
      this.severity,
      vecOf(this.options.all().map(x => jsonClone(x))),
      this.hasOnlySeverity,
      this.yields,
      vecOf(this.defaults.all().map(x => jsonClone(x))),
    );
  }

  /** `null` if the severity is invalid. */
  static new(id: Bytes, value: Json): Pinned<RuleSetting> | null {
    const jsons: Lasting<Json[]> = value.kind === JsonKind.Array ? value.value.all() : [value];
    if (jsons.length === 0) return null;
    const severity = severityOf(jsons[0]);
    if (severity === null) return null;
    return new RuleSetting(
      kept(id),
      /* plugin */ NOTHING,
      /* builtinPlugin */ null,
      severity,
      /* options */ vecOf<Json>(subarray(jsons, 1).map(x => jsonClone(x))),
      /* hasOnlySeverity */ jsons.length === 1,
      /* yields */ false,
      /* defaults */ new Vec<Json>(),
    );
  }
}

/**
 * `rulesSchema`'s `merge`. With `keepsOptions`, a setting that's only a severity keeps the previous setting's
 * options, as in ESLint. In oxlint it resets them.
 */
export function mergeRules(first: Pinned<Records<RuleSetting>>, second: Lasting<RuleSetting[]>, keepsOptions: boolean): void {
  for (const item of second) {
    // A JavaScript plugin's rule and a built-in rule can share a name: `n/..` with oxlint, which calls the built-in
    // one `node/..`.
    const all = first.all();
    let existing: Pinned<RuleSetting> | null = null;
    for (const item2 of all) {
      if (isSame(item2.id, item.id) && (item2.builtinPlugin !== null) === (item.builtinPlugin !== null)) {
        existing = item2;
        break;
      }
    }
    if (!(existing !== null && item.yields)) {
      if (existing !== null && item.hasOnlySeverity && keepsOptions) {
        existing.severity = item.severity;
      } else if (existing !== null && existing.defaults.length === 0) {
        existing.become(item.clone());
      } else if (existing !== null) {
        const defaults = pinned(existing.defaults.taken());
        existing.become(item.clone());
        existing.options.become(deepMergeArrays(defaults.all(), item.options.all()));
        existing.defaults.become(defaults);
      } else {
        first.push(item.clone());
      }
    }
  }
}
