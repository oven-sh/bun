"use on demand";
"use among threads";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { letters } from "dough";
import { split } from "../../bun-core/string/immutable.ts";
import {
  BINARY_NAMES,
  BINARY_VERSIONS,
  GENERAL_CATEGORY_NAMES,
  SCRIPT_NAMES,
  SCRIPT_VERSIONS,
  STRING_PROPERTY_NAMES,
} from "./unicode-tables.ts";

/** Index of `name` in `names`, which is a space-separated list. */
function indexOfName(names: Bytes, name: Bytes): usize | null {
  const all = split(names, letters(" "));
  let index: usize = 0;
  for (let candidate = all.next(); candidate !== null; candidate = all.next()) {
    if (isSame(candidate, name)) return index;
    index++;
  }
  return null;
}

/** The ECMAScript version that added `name`. `versions` count from ES2018. */
function since(names: Bytes, versions: Bytes, name: Bytes): u32 | null {
  "use inline";
  const index = indexOfName(names, name);
  if (index === null) return null;
  if (index >= versions.length) return null;
  return 2018 + versions[index];
}

function isGeneralCategory(name: Bytes): boolean {
  "use inline";
  if (isText(name, "General_Category") || isText(name, "gc")) return true;
  return false;
}

function isScript(name: Bytes): boolean {
  "use inline";
  if (isText(name, "Script") || isText(name, "Script_Extensions") || isText(name, "sc") || isText(name, "scx")) return true;
  return false;
}

/** `\p{name=value}` */
export function isValidUnicodeProperty(version: u32, name: Bytes, value: Bytes): boolean {
  if (isGeneralCategory(name)) return version >= 2018 && indexOfName(GENERAL_CATEGORY_NAMES, value) !== null;
  if (isScript(name)) {
    const since2 = since(SCRIPT_NAMES, SCRIPT_VERSIONS, value);
    return since2 !== null && version >= since2;
  }
  return false;
}

/** `\p{value}` */
export function isValidLoneUnicodeProperty(version: u32, value: Bytes): boolean {
  const since2 = since(BINARY_NAMES, BINARY_VERSIONS, value);
  return since2 !== null && version >= since2;
}

/** `\p{value}` with the `v` flag. */
export function isValidLoneUnicodePropertyOfString(version: u32, value: Bytes): boolean {
  "use inline";
  return version >= 2024 && indexOfName(STRING_PROPERTY_NAMES, value) !== null;
}
