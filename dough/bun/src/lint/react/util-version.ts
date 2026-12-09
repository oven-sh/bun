"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch, letters, rawEquals, u64 } from "dough";
import { jsStringToNumber } from "../../bun-core/fmt.ts";
import { immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { settings } from "../ast/index.ts";
import { modules } from "../modules.ts";
import type { File } from "../runner.ts";
import { numberToString } from "../utils/text.ts";
import { type Json, JsonKind, jsonAsStr, jsonGet } from "../../sema/json.ts";
import { VersionType } from "../../semver/version.ts";

export const ULTIMATE_LATEST_SEMVER: [u64, u64, u64] = [999n, 999n, 999n];

function convertConfVerToSemver(confVer: Bytes): [u64, u64, u64] | null {
  const iterator = split(confVer, letters("."));
  const numbers = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    numbers.push(numberToString(jsStringToNumber(next)));
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const number2 of numbers.all()) {
    if (!isFirst) buf.push(ch("."));
    isFirst = false;
    buf.add(number2.bytes());
  }
  const version = VersionType.coerce(buf.bytes());
  if (version === null) return null;
  return [version.major, version.minor, version.patch];
}

/** `String(value)` */
export function stringOf(value: Json): Buf {
  switch (value.kind) {
    case JsonKind.Null:
      return Buf.ofText("null");
    case JsonKind.Bool:
      return Buf.ofText(String(value.value));
    case JsonKind.Number:
      return numberToString(value.value);
    case JsonKind.String:
      return value.value.clone();
    case JsonKind.Array: {
      // In an array, `null` becomes an empty string.
      const all = mappedList<Json, Pinned<Buf>>(value.value.all(), item => (item.kind === JsonKind.Null ? new Buf() : stringOf(item)));
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of all.all()) {
        if (!isFirst) buf.push(ch(","));
        isFirst = false;
        buf.add(item.bytes());
      }
      return buf.moved();
    }
    case JsonKind.Object:
      return Buf.ofText("[object Object]");
  }
}

/** `String(value)`, if `value` is truthy and isn't an object. An object is never a version. */
function truthyText(value: Json): Pinned<Buf> | null {
  switch (value.kind) {
    case JsonKind.Array:
      return stringOf(value);
    case JsonKind.String: {
      const it = value.value;
      if (it.length !== 0) return it.clone();
      break;
    }
    case JsonKind.Number: {
      const it = value.value;
      if (it !== 0 && rawEquals(it, it)) return numberToString(it);
      break;
    }
    case JsonKind.Bool:
      if (value.value) return Buf.ofText("true");
      break;
  }
  return null;
}

function nameIn(packageJson: Json): Bytes | null {
  "use inline";
  const json = jsonGet(packageJson, letters("name"));
  return json !== null ? jsonAsStr(json) : null;
}

/**
 * `detectReactVersion` and `detectFlowVersion`: the version of `package` that's installed for
 * `file`.
 */
function detectVersion(file: File, package_: Bytes): Bytes | null {
  const fileModules = modules(file);
  if (fileModules === null) return null;
  let directory = file.path;
  for (;;) {
    const slash = immutableLastIndexOfChar(directory, ch("/"));
    const lastIndex = immutableLastIndexOfChar(directory, ch("\\"));
    const end = orderOfOptions(lastIndex, slash, (x, y) => orderOf(x, y)) < 0 ? slash : lastIndex;
    if (end === null) return null;
    if (end > directory.length) return null;
    directory = cut(directory, 0, end);
    // This finds the closest `package.json`, which is the project's own if the package isn't installed.
    const path = pinned(concat(directory, letters("/node_modules/"), package_, letters("/package.json")));
    // `"react": "npm:@preact/compat"` installs a package with a different name there.
    const found = fileModules.packageJson(path.bytes());
    if (found !== null) {
      const name = nameIn(found);
      let holds: boolean = name !== null && isSame(name, package_);
      if (!holds) {
        const name = nameIn(found);
        const packageJson2 = fileModules.packageJson(concat(directory, letters("/package.json")).bytes());
        const bytes = packageJson2 !== null ? nameIn(packageJson2) : null;
        holds = !(name === null || bytes === null ? name === null && bytes === null : isSame(name, bytes));
      }
      if (holds) {
        const json = jsonGet(found, letters("version"));
        if (json === null) return null;
        return jsonAsStr(json);
      }
    }
  }
}

/** `String(settings.react[key])`, if it's truthy. */
function setting(file: File, key: Bytes): Pinned<Buf> | null {
  const json = jsonGet(settings(file), letters("react"));
  if (json === null) return null;
  const value = jsonGet(json, key);
  if (value === null) return null;
  return truthyText(value);
}

/** `defaultVersion`, as `readDefaultReactVersionFromContext` sets it. */
function defaultVersion(file: File): [u64, u64, u64] {
  "use inline";
  const configured = setting(file, letters("defaultVersion"));
  const x = configured !== null ? convertConfVerToSemver(configured.bytes()) : null;
  return x ?? ULTIMATE_LATEST_SEMVER;
}

export function getReactVersionFromContext(file: File): [u64, u64, u64] {
  const version2 = setting(file, letters("version"));
  let version: Pinned<Buf> | null;
  if (version2 !== null && isText(version2.bytes(), "detect")) {
    const detectVersion2 = detectVersion(file, letters("react"));
    version = detectVersion2 !== null ? Buf.of(detectVersion2) : null;
  } else {
    version = version2;
  }
  const version3 = version !== null ? convertConfVerToSemver(version.bytes()) : null;
  return version3 ?? defaultVersion(file);
}

/**
 * `getFlowVersionFromContext`. `null` if there's no `settings.react.flowVersion`, where upstream
 * throws.
 */
export function getFlowVersionFromContext(file: File): [u64, u64, u64] | null {
  const version2 = setting(file, letters("flowVersion"));
  if (version2 === null) return null;
  let version: Pinned<Buf>;
  if (isText(version2.bytes(), "detect")) {
    const detected = detectVersion(file, letters("flow-bin"));
    if (detected !== null) version = Buf.of(detected);
    else return ULTIMATE_LATEST_SEMVER;
  } else {
    version = version2;
  }
  return convertConfVerToSemver(version.bytes()) ?? defaultVersion(file);
}
