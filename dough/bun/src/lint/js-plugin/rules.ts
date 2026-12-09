"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { numberIsFinite } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, filled, mappedList, only, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { Relaxed, bitOf, ch, floatOf, letters, rawEquals } from "dough";
import { OfBytes2 } from "../../common/manuals.ts";
import { ConfiguredGlobals, IS_IN_LIB, IS_TYPE, IS_VALUE } from "./scopes.ts";
import { Global, type LanguageOptions, SourceType } from "../language.ts";
import { TYPE, VALUE, nameAt } from "../linter/globals/index.ts";
import { writeJson, writeJsonWith } from "../linter/message.ts";
import { validateJs } from "../linter/schema/index.ts";
import type { Kind } from "../rule.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import { configGlobalsInOrder } from "../../model/lint/linter/globals.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { type Json, JsonKind, jsonClone } from "../../sema/json.ts";

/** ESLint's `meta.schema`. */
export const enum SchemaKind {
  /** No schema: the rule takes no options. */
  None,
  /** `false`: the options aren't validated. */
  Any,
  /** An array with one schema per option, or one schema for the whole options array. */
  Json,
}
export type Schema =
  { readonly kind: SchemaKind.None } | { readonly kind: SchemaKind.Any } | { readonly kind: SchemaKind.Json; readonly value: Json };

/** A plugin's rule. */
export class RulesRule implements Value {
  readonly aboutAt: Inline<Lasting<(Pinned<About> | null)[]>, 1>;

  get about(): Pinned<About> | null {
    return this.aboutAt[0];
  }

  set about(x: Pinned<About> | null) {
    this.aboutAt[0] = x;
  }

  constructor(
    /** ESLint's `ruleId`: `<plugin>/<rule>`, or `<rule>` for a plugin without a name. */
    readonly id: Bytes,
    /** Unset until `Host.describe` if the config has no use for the rule and hasn't loaded it. */
    about: Pinned<About> | null,
    /** Its plugin's index among the plugins. */
    readonly plugin: u32,
    /** Its number among the rules of all plugins. */
    readonly index: u32,
  ) {
    this.aboutAt = [about];
  }

  getAbout(this: Pinned<RulesRule>): Pinned<About> {
    return this.aboutAt[0] ?? UNKNOWN;
  }

  /** JSON: the module that exports the rule itself, if there is one. */
  location(this: Pinned<RulesRule>): Bytes | null {
    return this.getAbout().location;
  }

  /** Checks `options` against `meta.schema` like ESLint. Returns `Err` with the lines of ESLint's error message. */
  validate(this: Pinned<RulesRule>, options: Lasting<Json[]>): void {
    pinned(validateJs(this, options));
  }
}

/** What a `Rule` says about itself. */
export class About implements Value {
  constructor(
    /** `meta.type` */
    readonly kind: Kind | null,
    readonly schema: Schema,
    /** `meta.defaultOptions` */
    readonly defaultOptions: Inline<Pinned<Vec<Json>>>,
    /** `meta.deprecated`, if it's truthy in JavaScript, and `meta.replacedBy`. */
    readonly deprecated: Gc<Ref<[Json, Json]>> | null,
    /** No module exports the rule or its plugin, so a realm has to run the whole config file to get it. */
    readonly needsConfigFile: boolean,
    /** JSON: the module that exports the rule itself, if there is one. A realm loads that instead of the plugin. */
    readonly location: Bytes | null,
  ) {}
}

/** A loaded plugin. */
export class Plugin implements Value {
  constructor(
    /** The prefix of its rules. */
    readonly name: Bytes,
    /**
     * `{ module, export }`: the file it's in, with the path as Node.js writes it, and where it is in that file's
     * exports. `null` for a plugin that was found in a config.
     */
    readonly location: Json | null,
    /** `meta.name@meta.version`, as ESLint prints a plugin. */
    readonly id: Bytes | null,
    /** It has none of a plugin's properties: no `meta`, no `rules`. */
    readonly hasNoPluginProperties: boolean,
    /** Sorted by `Rule.id`. */
    readonly rules: Inline<Pinned<Vec<Pinned<RulesRule>>>>,
  ) {}

  /** The rule that the plugin calls `name`. */
  rule(this: Pinned<Plugin>, name: Bytes): Pinned<RulesRule> | null {
    const skipped = this.name.length + bitOf(this.name.length !== 0);
    const at = searchBy(this.rules.all(), it => orderOfBytes(skipped <= it.id.length ? cut(it.id, skipped) : NOTHING, name));
    const result = at instanceof ThrownUsize ? null : at;
    if (result === null) return null;
    return this.rules.room[result];
  }
}

const UNKNOWN: Pinned<About> = new About(
  /* kind */ null,
  { kind: SchemaKind.Any },
  /* defaultOptions */ new Vec<Json>(),
  /* deprecated */ null,
  /* needsConfigFile */ false,
  /* location */ null,
);

const NEXT_ID: Lasting<u32[]> = only<u32>(0);

/** A rule and its options. */
export class Configured implements Value {
  constructor(
    public rule: Pinned<RulesRule>,
    readonly id: u32,
    /** `[rule, options, id, location, plugin]` */
    readonly json: Bytes,
  ) {}

  /** `options` is ESLint's `context.options`, with the rule's default options merged in. */
  static new(rule: Pinned<RulesRule>, options: Lasting<Json[]>): Pinned<Configured> {
    const id = Relaxed.add(NEXT_ID, 0, 1);
    const json = pinned(Buf.ofText(`[${rule.index},[`));
    for (let i = 0; i < options.length; i++) {
      const option = options[i];
      if (i > 0) json.push(ch(","));
      writeOption(json, option);
    }
    json.addShort(0x2c5dn, 2);
    writeJson(json, { kind: JsonKind.String, value: pinned(Buf.of(rule.id)) });
    json.push(ch(","));
    json.add(rule.location() ?? letters("null"));
    json.addText(`,${rule.plugin}]`);
    return new Configured(rule, id, json.bytes());
  }
}

/**
 * `writeJson`, except that it keeps the infinite numbers that default options can have, by writing a number too
 * large for a double.
 */
function writeOption(out: Pinned<Buf>, value: Json): void {
  writeJsonWith(out, value, (out2, number) => {
    if (rawEquals(number, floatOf(0x7ff0000000000000n))) {
      out2.addShort(0x3939396531n, 5);
      return;
    }
    if (rawEquals(number, floatOf(0xfff0000000000000n))) {
      out2.addShort(0x39393965312dn, 6);
      return;
    }
    if (!rawEquals(number, number)) {
      out2.addText('{"$number":"NaN"}');
      return;
    }
    writeJson(out2, { kind: JsonKind.Number, value: number });
  });
}

/** The data a config gives rules besides their options: ESLint's `context.settings` and `context.languageOptions`. */
export class FileSettings implements Value {
  constructor(
    public id: u32,
    /** `{ settings, languageOptions, globals, freezes, isLegacy, parser }` */
    readonly json: Bytes,
    /** ESLint's `configGlobals`, or what oxlint defines, in the key order of `globals` in `json`. */
    readonly globals: ConfiguredGlobals,
    /**
     * JSON: `[{ config, index }, ..]`, the config file objects that the settings were merged from. It's only set if
     * the settings contain something JSON can't represent, like a function. A realm then takes them from those
     * objects.
     */
    readonly sources: Bytes | null,
  ) {}

  needConfigFile(this: Pinned<FileSettings>): boolean {
    return this.sources !== null;
  }

  /**
   * `sources` are the `$source`s of the `eslint.config.js` objects that `language` was merged from, in order.
   * `parser` is the `$parser` of the object that `languageOptions.parser` came from.
   */
  static fromObjects(language: Pinned<LanguageOptions>, sources: Lasting<Json[]>, parser: Json | null): Pinned<FileSettings> {
    let sources2: Bytes | null;
    if (hasNonJsonValue(language.settings)) {
      const sourcesJson = pinned(new Buf());
      writeJson(sourcesJson, { kind: JsonKind.Array, value: mappedList<Json, Json>(sources, item => jsonClone(item)) });
      sources2 = sourcesJson.bytes();
    } else {
      sources2 = null;
    }
    const id = Relaxed.add(NEXT_ID, 0, 1);
    // oxlint only puts the entries of `globals` itself there.
    const configGlobals = (language.isOxlint as boolean) ? language.ownGlobals : language.globals;
    const all = configGlobals.all();
    const sourceType = language.sourceType;
    let sourceType2: Bytes;
    switch (sourceType) {
      case SourceType.Module:
        sourceType2 = letters("module");
        break;
      case SourceType.Script:
        sourceType2 = letters("script");
        break;
      default:
        sourceType2 = letters("commonjs");
        break;
    }
    const ofText = pinned(Buf.ofText("ecmaVersion"));
    const json2: Json = { kind: JsonKind.Number, value: language.ecmaVersion as number };
    const text = pinned(Buf.ofText("sourceType"));
    const json3: Json = { kind: JsonKind.String, value: pinned(Buf.of(sourceType2)) };
    const ofText2 = pinned(Buf.ofText("globals"));
    const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
    vec.reserve(all.length);
    for (const [name, setting] of all) {
      let setting2: Bytes;
      switch (setting) {
        case Global.Readonly:
          setting2 = letters("readonly");
          break;
        case Global.Writable:
          setting2 = letters("writable");
          break;
        default:
          setting2 = letters("off");
          break;
      }
      vec.push([Buf.of(name), { kind: JsonKind.String, value: pinned(Buf.of(setting2)) }]);
    }
    const options = language.parserOptions;
    const languageOptions = pinned(
      vecOf<[Pinned<Buf>, Json]>([
        [ofText, json2],
        [text, json3],
        [ofText2, { kind: JsonKind.Object, value: vec }],
        [
          Buf.ofText("parserOptions"),
          options.kind === JsonKind.Null ? { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() } : jsonClone(options),
        ],
      ]),
    );
    if (language.isOxlint as boolean) {
      const bytess = language.envs.all();
      const ofText = pinned(Buf.ofText("env"));
      const allGlobals = mappedList<Bytes, [Pinned<Buf>, Json]>(bytess, item => [Buf.of(item), { kind: JsonKind.Bool, value: true }]);
      languageOptions.push([ofText, { kind: JsonKind.Object, value: allGlobals }]);
    }
    const languageOptions2: Json = { kind: JsonKind.Object, value: languageOptions };
    const languageSettings = language.settings;
    let settings: Json;
    if (languageSettings.kind === JsonKind.Null) {
      settings = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
    } else if (languageSettings.kind === JsonKind.Object) {
      const entries = languageSettings.value;
      // Keys that begin with `$` are Bun's own.
      const bufs = entries.all();
      const allGlobals = pinned(new Vec<[Pinned<Buf>, Json]>());
      for (const buf of bufs) {
        if (!!startsWithText(buf[0].bytes(), "$")) continue;
        allGlobals.push([buf[0].clone(), jsonClone(buf[1])]);
      }
      settings = { kind: JsonKind.Object, value: allGlobals };
    } else {
      settings = jsonClone(languageSettings);
    }
    let globals: ConfiguredGlobals;
    if (language.isOxlint as boolean) {
      globals = ConfiguredGlobals.new(language.oxlintPluginGlobals());
    } else {
      const configGlobals = configGlobalsInOrder(language).all();
      const list = pinned(new Vec<[Bytes, Global]>());
      list.reserve(configGlobals.length);
      for (const configGlobal of configGlobals) {
        const x = configGlobal[0];
        const buf: Pinned<Buf> = x.kind === CowKind.Borrowed ? Buf.of(x.value) : x.value;
        list.push([buf.bytes(), configGlobal[1]]);
      }
      const languageConfigGlobals = language.getConfigGlobals();
      const libs = languageConfigGlobals.libs;
      const libOrder = languageConfigGlobals.libOrder;
      const bytess = list.all();
      const count = bytess.length;
      const map = pinned(HashMap.default2<Bytes, usize, typeof OfBytes2>(OfBytes2));
      for (let i = 0; i < count; i++) {
        const k = kept(bytess[i][0]);
        map.insert(k, i);
      }
      const libFlags = pinned(vecOf<u32>(filled<u32>(list.length, 0)));
      for (const item of libOrder) {
        const flags = (libs[Math.trunc(item / 4)] >> ((item % 4) * 2)) & 3;
        const name = nameAt(item);
        const isType = (flags & TYPE) !== 0;
        const isValue = (flags & VALUE) !== 0;
        const index = map.lookUp(name);
        if (index !== undefined) {
          libFlags.room[index] = IS_IN_LIB | (bitOf(isType) * IS_TYPE) | (bitOf(isValue) * IS_VALUE);
        }
      }
      globals = new ConfiguredGlobals(list, map, libFlags);
    }
    const bytess = globals.list.all();
    const allGlobals = pinned(new Vec<[Pinned<Buf>, Json]>());
    allGlobals.reserve(bytess.length);
    for (const item of bytess) {
      const name = item[0] as Bytes;
      const setting = item[1];
      const x = pinned(Buf.of(name));
      const global = setting as Global;
      let bytes: Bytes;
      switch (global) {
        case Global.Readonly:
          // ESLint's `configGlobals`.
          bytes = letters("readonly");
          break;
        case Global.Writable:
          bytes = letters("writable");
          break;
        default:
          bytes = letters("off");
          break;
      }
      allGlobals.push([x, { kind: JsonKind.String, value: pinned(Buf.of(bytes)) }]);
    }
    const ofText3 = pinned(Buf.ofText("settings"));
    const ofText4 = pinned(Buf.ofText("languageOptions"));
    const ofText5 = pinned(Buf.ofText("globals"));
    const json4: Json = { kind: JsonKind.Object, value: allGlobals };
    const ofText6 = pinned(Buf.ofText("freezes"));
    const json5: Json = { kind: JsonKind.Bool, value: language.isOxlint };
    const ofText7 = pinned(Buf.ofText("isLegacy"));
    const json6: Json = { kind: JsonKind.Bool, value: language.eslint8 !== null };
    const ofText8 = pinned(Buf.ofText("parser"));
    const json7 = parser !== null ? jsonClone(parser) : null;
    const json8: Json = {
      kind: JsonKind.Object,
      value: pinned(
        vecOf<[Pinned<Buf>, Json]>([
          [ofText3, settings],
          [ofText4, languageOptions2],
          [ofText5, json4],
          [ofText6, json5],
          [ofText7, json6],
          [ofText8, json7 ?? { kind: JsonKind.Null }],
        ]),
      ),
    };
    const json = pinned(new Buf());
    writeJson(json, json8);
    return new FileSettings(id, json.bytes(), globals, sources2);
  }
}

/** True if `json` contains a value from the config file that JSON can't represent. */
export function hasNonJsonValue(json: Json): boolean {
  switch (json.kind) {
    case JsonKind.Array:
      return json.value.all().some(x => hasNonJsonValue(x));
    case JsonKind.Object: {
      const entries = json.value;
      return entries.all().some(x => isText(x[0].bytes(), "$unserializable") || hasNonJsonValue(x[1]));
    }
    case JsonKind.Number:
      return !numberIsFinite(+json.value);
    default:
      return false;
  }
}
