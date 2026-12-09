"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Pulled, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, splitOnceChar } from "../../bun-core/string/immutable.ts";
import { settings } from "../ast/index.ts";
import type { File } from "../runner.ts";
import { type Json, jsonAsArray, jsonAsBool, jsonAsStr, jsonGet } from "../../sema/json.ts";

/** `func[key]`, if it's a string. */
function stringOf(func: Json, key: Bytes): Bytes | null {
  "use inline";
  const json = jsonGet(func, key);
  if (json === null) return null;
  return jsonAsStr(json);
}

function searchPropWrapperFunctions(name: Bytes, propWrapperFunctions: Pulled<Json>): boolean {
  // `null` if `splitName.length` isn't 2.
  const splitName = splitOnceChar(name, ch("."));
  const splitName2 = splitName !== null && !containsChar(splitName[1], ch(".")) ? splitName : null;
  while (!!propWrapperFunctions.has()) {
    const func = propWrapperFunctions.take();
    if (splitName2 !== null) {
      const [object, property] = splitName2;
      const funcStringOf = stringOf(func, letters("object"));
      if (funcStringOf !== null && isSame(funcStringOf, object)) {
        const stringOf2 = stringOf(func, letters("property"));
        if (stringOf2 !== null && isSame(stringOf2, property)) return true;
      }
    }
    const str = jsonAsStr(func);
    if (str !== null && isSame(str, name)) return true;
    const funcStringOf = stringOf(func, letters("property"));
    if (funcStringOf !== null && isSame(funcStringOf, name)) return true;
  }
  return false;
}

/**
 * `getPropWrapperFunctions`. Empty if the setting isn't an array, where upstream throws or
 * iterates over a string's characters.
 */
export function getPropWrapperFunctions(file: File): Lasting<Json[]> {
  const propWrapperFunctions = jsonGet(settings(file), letters("propWrapperFunctions"));
  const jsons = propWrapperFunctions !== null ? jsonAsArray(propWrapperFunctions) : null;
  return jsons !== null ? jsons : [];
}

export function isPropWrapperFunction(file: File, name: Bytes): boolean {
  "use inline";
  return searchPropWrapperFunctions(name, new Pulled<Json>(getPropWrapperFunctions(file)));
}

export function isExactPropWrapperFunction(file: File, name: Bytes): boolean {
  const all = getPropWrapperFunctions(file);
  return searchPropWrapperFunctions(
    name,
    new Pulled<Json>(
      [],
      (function* (): Generator<Json> {
        for (const item of all) {
          const json = jsonGet(item, letters("exact"));
          if ((json !== null ? jsonAsBool(json) : null) !== true) continue;
          yield item;
        }
      })(),
    ),
  );
}

/** `formatPropWrapperFunctions(getExactPropWrapperFunctions(context))`. `null` if there are none. */
export function formatExactPropWrapperFunctions(file: File): Pinned<Buf> | null {
  const formatted = pinned(new Buf());
  for (const func of getPropWrapperFunctions(file)) {
    const json = jsonGet(func, letters("exact"));
    if ((json !== null ? jsonAsBool(json) : null) !== true) continue;
    const opening = formatted.length === 0 ? letters("'") : letters(", '");
    formatted.add(opening);
    const funcStringOf = stringOf(func, letters("object"));
    const object2 = funcStringOf !== null && funcStringOf.length !== 0 ? funcStringOf : null;
    const property = stringOf(func, letters("property"));
    if (object2 !== null && property !== null && property.length !== 0) {
      formatted.add(object2);
      formatted.push(ch("."));
      formatted.add(property);
    } else if (object2 === null && property !== null && property.length !== 0) {
      formatted.add(property);
    } else {
      formatted.addText("[object Object]");
    }
    formatted.push(ch("'"));
  }
  return formatted.length !== 0 ? formatted : null;
}
