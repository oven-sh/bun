"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isText, startsWithText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { parseU32, parseU64 } from "../../../../rust/integers.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import { split } from "../../../bun-core/string/immutable.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { UnclosedKind, unclosed } from "../../../glob/pattern.ts";
import { ConfigError, ThrownFlatConfigError } from "./flat.ts";
import { checkAs, compact, isInteger, writeDebug, writeNumber, wrongType } from "./oxlint-options.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsBool, jsonAsObject, jsonAsStr, jsonClone, jsonEq, jsonGet } from "../../../sema/json.ts";

const VERSION_STRING_IN: Bytes = letters("version string in settings.react.version has too many components, expected major.minor.patch");

const KEYS: Lasting<string[]> = [
  "$schema",
  "plugins",
  "jsPlugins",
  "categories",
  "rules",
  "settings",
  "env",
  "globals",
  "overrides",
  "options",
  "ignorePatterns",
  "extends",
];

const KEYS_OF_OVERRIDES: Lasting<string[]> = ["files", "excludeFiles", "env", "globals", "plugins", "jsPlugins", "rules"];

/** The keys where `null` is the same as leaving the key out. For every other key it's a value of the wrong type. */
const NULLABLE: Lasting<string[]> = ["$schema", "plugins", "jsPlugins"];

const NULLABLE_IN_OVERRIDES: Lasting<string[]> = ["env", "globals", "plugins", "jsPlugins"];

/** `options` and `settings`, in the notation of `oxlint_fields.rs`. The contents of `version` are checked below. */
const OPTIONS: Bytes = bytesOf(
  "(OxlintOptions typeAware:?b typeCheck:?b denyWarnings:?b maxWarnings:?n4 reportUnusedDisableDirectives:?A respectEslintDisableDirectives:?b)",
);

const SETTINGS: Bytes = bytesOf(
  "(WellKnownOxlintSettings~ jsx-a11y:(JSXA11yPluginSettings~ polymorphicPropName+:?s components:{s} attributes:{[s]}) next:(NextPluginSettings~ rootDir:|OneOrMany s[s];) react:(ReactPluginSettings~ formComponents:[|CustomComponent s(C~^ name!:s attribute!:s formAttribute@:s linkAttribute@@:s)(C~^ name!:s attributes!:[s] formAttribute@:[s] linkAttribute@@:[s]);] linkComponents:[|CustomComponent s(C~^ name!:s attribute!:s formAttribute@:s linkAttribute@@:s)(C~^ name!:s attributes!:[s] formAttribute@:[s] linkAttribute@@:[s]);] version:* componentWrapperFunctions:[s]) jsdoc:(JSDocPluginSettings~ ignorePrivate:b ignoreInternal:b ignoreReplacesDocs:b overrideReplacesDocs:b augmentsExtendsReplacesDocs:b implementsReplacesDocs:b exemptDestructuredRootsFromChecks:b tagNamePreference:{|TagNamePreference s(T~^ message!:s replacement!:s)(T~^ message!:s)b;}) vitest:(VitestPluginSettings~ typecheck:b) jest:(JestPluginSettings~ version:*))",
);

const CATEGORIES: Lasting<string[]> = ["correctness", "suspicious", "pedantic", "perf", "style", "restriction", "nursery"];

function parseError(parts: Lasting<Bytes[]>): ConfigError {
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  return ConfigError.new([letters('Failed to parse config with error Error("'), all.bytes(), letters('", line: 0, column: 0)')]);
}

/** Like `parseError`, for text that isn't escaped as a Rust string yet. */
function parseErrorFromText(text: Bytes): ConfigError {
  const message = pinned(Buf.ofText("Failed to parse config with error Error("));
  writeDebug(message, text);
  message.addText(", line: 0, column: 0)");
  return new ConfigError(message);
}

function wrongKind(found: Json, expected: string): ConfigError {
  "use inline";
  return parseErrorFromText(wrongType(found, bytesNear(expected)).bytes());
}

function map(json: Json, expected: string): Lasting<[Pinned<Buf>, Json][]> {
  const bufs = jsonAsObject(json);
  if (bufs === null) throw new ThrownFlatConfigError(wrongKind(json, expected));
  return bufs;
}

function sequence(json: Json): Lasting<Json[]> {
  const array = jsonAsArray(json);
  if (array === null) throw new ThrownFlatConfigError(wrongKind(json, "a sequence"));
  return array;
}

function strings(json: Json): void {
  const other = sequence(json).find(item => jsonAsStr(item) === null) ?? null;
  if (other !== null) throw new ThrownFlatConfigError(wrongKind(other, "a string"));
}

function isPresent(entry: [Pinned<Buf>, Json], nullable: Lasting<string[]>): boolean {
  "use inline";
  return !jsonEq(entry[1], { kind: JsonKind.Null }) || !nullable.some(x => isText(entry[0].bytes(), x));
}

function global(json: Json): void {
  if (json.kind === JsonKind.Bool) return;
  if (json.kind === JsonKind.String) {
    const it = json.value;
    if (
      isText(it.bytes(), "readonly") ||
      isText(it.bytes(), "readable") ||
      isText(it.bytes(), "writable") ||
      isText(it.bytes(), "writeable") ||
      isText(it.bytes(), "off")
    )
      return;
    throw new ThrownFlatConfigError(parseError([letters("Invalid global value")]));
  }
  throw new ThrownFlatConfigError(wrongKind(json, "'readonly', 'writable', 'off', or a boolean"));
}

function shapeBoolean(json: Json): void {
  if (jsonAsBool(json) !== null) return;
  throw new ThrownFlatConfigError(wrongKind(json, "a boolean"));
}

/**
 * `what` is `field` or `variant`. A key that starts with `$` doesn't come from the file: it records how a value from a
 * JavaScript config was serialized.
 */
function knownKeys(entries: Lasting<[Pinned<Buf>, Json][]>, known: Lasting<string[]>, what: string): void {
  const found =
    entries.find(item => {
      const key = item[0].bytes();
      return !(startsWithText(key, "$") || known.some(x => isText(key, x)));
    }) ?? null;
  if (found === null) return;
  const key = found[0];
  const known2 = mappedList<string, string>(known, item => `\`${item}\``);
  throw new ThrownFlatConfigError(
    parseError([
      letters("unknown "),
      bytesNear(what),
      letters(" `"),
      key.bytes(),
      letters("`, expected one of "),
      bytesNear(known2.all().join(", ")),
    ]),
  );
}

/** The error that oxlint and oxfmt give for the pattern `glob`. `null` if they accept it. */
export function globError(glob: Bytes): Pinned<Buf> | null {
  const globUnclosed = unclosed(glob);
  if (globUnclosed === null) return null;
  const { kind, at } = globUnclosed;
  let what: string;
  let open: u32;
  let close: u32;
  switch (kind) {
    case UnclosedKind.Class:
      what = "character class";
      open = ch("[");
      close = ch("]");
      break;
    case UnclosedKind.Braces:
      what = "brace expansion";
      open = ch("{");
      close = ch("}");
      break;
    default: {
      const why = `\`: trailing backslash at byte ${at} has no character to escape (to match a literal '\\', use '\\\\')`;
      return concat(letters("Invalid glob pattern `"), glob, bytesNear(why));
    }
  }
  const why = `\`: unclosed ${what} at byte ${at}; missing '${utf8Of(close)}' (to match a literal '${utf8Of(open)}', escape it as '\\${utf8Of(open)}' or '[${utf8Of(open)}]')`;
  return concat(letters("Invalid glob pattern `"), glob, bytesNear(why));
}

/** Checks a value that both a file and an override can have. */
function shapeValue(key: Bytes, json: Json): void {
  if (isText(key, "plugins") || isText(key, "ignorePatterns")) {
    strings(json);
    return;
  }
  if (isText(key, "files") || isText(key, "excludeFiles")) {
    strings(json);
    const array = jsonAsArray(json);
    const all: Lasting<Json[]> = array !== null ? array : [];
    let why: Pinned<Buf> | null = null;
    for (const item of all) {
      const glob = jsonAsStr(item);
      if (glob === null) continue;
      const error = globError(glob);
      if (error !== null) {
        why = error;
        break;
      }
    }
    if (why !== null) throw new ThrownFlatConfigError(parseError([replaceOwned(why.bytes(), letters("\\"), letters("\\\\")).bytes()]));
    return;
  }
  if (isText(key, "jsPlugins")) {
    sequence(json);
    return;
  }
  if (isText(key, "rules")) {
    const expected = "Record<string, SeverityConf | [SeverityConf, ...any[]]>";
    for (const item of map(json, expected)) rule(item[1]);
    return;
  }
  if (isText(key, "globals")) {
    for (const item of map(json, "a map")) global(item[1]);
    return;
  }
  if (isText(key, "env")) {
    for (const item of map(json, "a map")) shapeBoolean(item[1]);
  }
}

/** `{:?}` for a `serde_json::Value`. */
function writeDebugOfValue(out: Pinned<Buf>, json: Json): void {
  if (!isSafeToRecurse(init())) return;
  switch (json.kind) {
    case JsonKind.Null:
      out.addShort(0x6c6c754en, 4);
      return;
    case JsonKind.Bool:
      if (json.value) {
        out.addText("Bool(true)");
        return;
      }
      if (!(json.value as boolean)) {
        out.addText("Bool(false)");
        return;
      }
      unreachable();
    case JsonKind.Number: {
      const it = json.value as number;
      out.addShort(0x287265626d754en, 7);
      writeNumber(out, it);
      out.push(ch(")"));
      return;
    }
    case JsonKind.String: {
      const it = json.value;
      out.addShort(0x28676e69727453n, 7);
      writeDebug(out, it.bytes());
      out.push(ch(")"));
      return;
    }
    case JsonKind.Array: {
      const items = json.value;
      out.addShort(0x5b207961727241n, 7);
      const all = items.all();
      for (let at = 0; at < all.length; at++) {
        const json = all[at];
        out.add(at === 0 ? NOTHING : letters(", "));
        writeDebugOfValue(out, json);
      }
      out.push(ch("]"));
      return;
    }
    case JsonKind.Object: {
      const entries = json.value;
      out.addShort(0x7b207463656a624fn, 8);
      const all = entries.all();
      for (let at = 0; at < all.length; at++) {
        const [key, item] = all[at];
        out.add(at === 0 ? NOTHING : letters(", "));
        writeDebug(out, key.bytes());
        out.addShort(0x203an, 2);
        writeDebugOfValue(out, item);
      }
      out.push(ch("}"));
      return;
    }
  }
}

/** Checks a rule's severity. */
function severity(json: Json): void {
  const text = pinned(Buf.ofText("Failed to parse rule severity, expected "));
  switch (json.kind) {
    case JsonKind.String: {
      const it = json.value;
      if (
        isText(it.bytes(), "allow") ||
        isText(it.bytes(), "off") ||
        isText(it.bytes(), "deny") ||
        isText(it.bytes(), "error") ||
        isText(it.bytes(), "warn")
      )
        return;
      const jsonIt = json.value;
      text.addText('one of "allow", "off", "deny", "error" or "warn", but got ');
      writeDebug(text, jsonIt.bytes());
      break;
    }
    case JsonKind.Number: {
      const it = json.value;
      if ((it === 0 || it === 1 || it === 2) && isInteger(it)) return;
      const jsonIt = json.value;
      text.addText("one of `0`, `1` or `2`, but got ");
      if (isInteger(jsonIt) && jsonIt < 0) text.addText("a negative number");
      else writeNumber(text, jsonIt);
      break;
    }
    default:
      text.addText("a string or a number, but got ");
      writeDebugOfValue(text, json);
  }
  throw new ThrownFlatConfigError(parseErrorFromText(text.bytes()));
}

/** Checks a rule's setting: a severity, or a list that starts with one. */
function rule(json: Json): void {
  if (json.kind === JsonKind.String || json.kind === JsonKind.Number) {
    severity(json);
    return;
  }
  let expected: Bytes;
  if (json.kind === JsonKind.Array) {
    const items = json.value;
    if (items.length > 0) {
      const first = items.room[0];
      severity(first);
      return;
    }
    expected = letters("[SeverityConf, ...any[]");
  } else {
    expected = letters("SeverityConf | [SeverityConf, ...any[]]");
  }
  const text = pinned(Buf.ofText("Failed to rule value "));
  writeDebug(text, compact(json).bytes());
  text.add(concat(letters(' with error "Type should be `'), expected, letters('`"')).bytes());
  throw new ThrownFlatConfigError(parseErrorFromText(text.bytes()));
}

/** `settings.jest.version`: a number, or a string that starts with one. */
function jestVersion(version: Json): void {
  const why = pinned(new Buf());
  matched: {
    switch (version.kind) {
      case JsonKind.Null:
        return;
      case JsonKind.Number: {
        const it = version.value;
        if (isInteger(it) && it >= 0) return;
        const versionIt = version.value;
        if (isInteger(versionIt)) {
          why.addText("Jest version cannot be negative: ");
          writeNumber(why, versionIt);
          break matched;
        }
        break;
      }
      case JsonKind.String: {
        const text = version.value;
        const numbers = stripPrefix(text.bytes(), "v") ?? text.bytes();
        const major = split(numbers, letters(".")).next() ?? NOTHING;
        if (isUtf8(major) && parseU64(latin1(major), 10) !== null) return;
        why.addText("Invalid Jest version string: ");
        writeDebug(why, text.bytes());
        break matched;
      }
    }
    const expected = "Expected Jest version as a number or string";
    throw new ThrownFlatConfigError(wrongKind(version, expected));
  }
  throw new ThrownFlatConfigError(parseErrorFromText(why.bytes()));
}

/** `settings.react.version` is up to three numbers separated by dots. */
function settings(json: Json): void {
  try {
    checkAs(SETTINGS, json);
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    throw new ThrownFlatConfigError(parseErrorFromText(e.error.bytes()));
  }
  const json2 = jsonGet(json, letters("jest"));
  const version = json2 !== null ? jsonGet(json2, letters("version")) : null;
  if (version !== null) jestVersion(version);
  const json3 = jsonGet(json, letters("react"));
  const version2 = json3 !== null ? jsonGet(json3, letters("version")) : null;
  if (!(version2 !== null && !jsonEq(version2, { kind: JsonKind.Null }))) return;
  const text = jsonAsStr(version2);
  if (text === null) {
    const expected = 'a version string like "18.2.0" or "17.0"';
    throw new ThrownFlatConfigError(wrongKind(version2, expected));
  }
  if (text.length === 0)
    throw new ThrownFlatConfigError(parseError([letters("version string cannot be empty for settings.react.version")]));
  const parts = split(text, letters("."));
  const all: Lasting<string[]> = ["major", "minor", "patch"];
  let count = 0;
  while (count < 3) {
    const part = parts.iteratorNext();
    if (part === null) break;
    const i = count++;
    const name = all[i];
    if (!(isUtf8(part) && parseU32(latin1(part), 10) !== null))
      throw new ThrownFlatConfigError(parseError([letters("invalid "), bytesNear(name), letters(" version in settings.react.version")]));
  }
  if (parts.next() !== null) throw new ThrownFlatConfigError(parseError([VERSION_STRING_IN]));
}

/**
 * oxlint's deserializer accepts a list for a struct, with the fields in order. Some of an override's trailing fields
 * can be omitted.
 */
function checkOverrideList(items: Lasting<Json[]>): void {
  for (let at = 0; at < KEYS_OF_OVERRIDES.length; at++) {
    const key = KEYS_OF_OVERRIDES[at];
    const item = at < items.length ? items[at] : null;
    if (!(item !== null && item.kind === JsonKind.Null && NULLABLE_IN_OVERRIDES.includes(key))) {
      if (item !== null) {
        shapeValue(bytesNear(key), item);
      } else if (item === null && (key === "files" || key === "env" || key === "globals")) {
        const why = `invalid length ${at}, expected struct OxlintOverride with 7 elements`;
        throw new ThrownFlatConfigError(parseErrorFromText(bytesNear(why)));
      }
    }
  }
  if (items.length > KEYS_OF_OVERRIDES.length) {
    const why = `invalid length ${items.length}, expected fewer elements in array`;
    throw new ThrownFlatConfigError(parseErrorFromText(bytesNear(why)));
  }
}

/** If `item` of `overrides` is a list, converts it to an object with its keys. */
export function overrideWithKeys(json: Json): Cow<Json, Json> {
  if (json.kind !== JsonKind.Array) return { kind: CowKind.Borrowed, value: json };
  const all = json.value.all();
  const count = Math.min(KEYS_OF_OVERRIDES.length, all.length);
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (let i = 0; i < count; i++) {
    const item = KEYS_OF_OVERRIDES[i];
    const json = all[i];
    if (jsonEq(json, { kind: JsonKind.Null })) continue;
    vec.push([Buf.ofText(item), jsonClone(json)]);
  }
  return { kind: CowKind.Owned, value: { kind: JsonKind.Object, value: vec } };
}

/** `json` is a whole file. */
export function shapeCheck(json: Json): void {
  const entries = jsonAsObject(json);
  if (entries === null) return;
  knownKeys(entries, KEYS, "field");
  for (const entry of entries) {
    if (!isPresent(entry, NULLABLE)) continue;
    const [key, json] = entry;
    if (isText(key.bytes(), "$schema") && jsonAsStr(json) === null) throw new ThrownFlatConfigError(wrongKind(json, "a string"));
    if (isText(key.bytes(), "categories")) {
      for (const entry of map(json, "a map")) {
        knownKeys([entry], CATEGORIES, "variant");
        try {
          checkAs(letters("A"), entry[1]);
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          throw new ThrownFlatConfigError(parseErrorFromText(e.error.bytes()));
        }
      }
    } else if (isText(key.bytes(), "settings")) {
      settings(json);
    } else if (isText(key.bytes(), "options")) {
      try {
        checkAs(OPTIONS, json);
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        throw new ThrownFlatConfigError(parseErrorFromText(e.error.bytes()));
      }
    } else if (isText(key.bytes(), "extends")) {
      const other = sequence(json).find(item => !(jsonAsStr(item) !== null || jsonAsObject(item) !== null)) ?? null;
      if (other !== null) throw new ThrownFlatConfigError(wrongKind(other, "path string"));
    } else if (isText(key.bytes(), "overrides")) {
      for (const item of sequence(json)) {
        if (item.kind === JsonKind.Array) {
          checkOverrideList(item.value.all());
          continue;
        }
        const entries = map(item, "struct OxlintOverride");
        knownKeys(entries, KEYS_OF_OVERRIDES, "field");
        if (jsonGet(item, letters("files")) === null) throw new ThrownFlatConfigError(parseError([letters("missing field `files`")]));
        for (const entry of entries) {
          if (!isPresent(entry, NULLABLE_IN_OVERRIDES)) continue;
          shapeValue(entry[0].bytes(), entry[1]);
        }
      }
    } else {
      const key2 = key.bytes();
      shapeValue(key2, json);
    }
  }
}
