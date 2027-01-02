// The built-ins that may get an owned value, or make one. Whatever any other gets escapes, even if the solver has a model of it.
//
// Each has a shortcut, which releases the region before it leaves anything to the prelude. So only a mistake about a shortcut is a use after free.
// Add one after reading whether that returns or keeps an operand, or calls what the program has written. Give it cases in test/lending.test.ts.

import { modelsOf as anyModelsOf } from "./models";
import { shortcutOf } from "./owned";
import { WALKS } from "./sealed";

export const BORROWERS = new Set(
  Object.entries({
    "Array.prototype.": `${WALKS.join(" ")} at entries flat includes indexOf join pop push
      reduce reverse shift slice sort splice unshift`,
    "String.prototype.": `charAt charCodeAt codePointAt endsWith includes indexOf isWellFormed lastIndexOf match replace replaceAll
      slice split startsWith substring toLowerCase toUpperCase trim`,
    "Array.": "from isArray",
    "Map.prototype.": "delete get has keys set values",
    "Set.prototype.": "add delete has",
    "RegExp.prototype.": "exec test",
    "Object.": "entries fromEntries getOwnPropertySymbols getPrototypeOf hasOwn is keys values",
    "JSON.": "stringify",
    "PATH.": "basename dirname isAbsolute join normalize parse relative resolve",
    "Buffer.": "byteLength",
    "Reflect.": "ownKeys",
    "Generator#": "next",
    "new ": "Map Promise Set",
    "": "Boolean Object String isStillListed namesOf takeNothing takeRest throwAbout",
    "runtime:": "abandon append clone close iterate next next_pair spread spread_alone take taken",
  }).flatMap(([prefix, names]) => names.split(/\s+/).map(name => prefix + name)),
);
/** Only these may get an object of a frame, which nothing can release. They convert no operand, and never ask the engine. */
export const TRUSTED = new Set([
  ...[...WALKS, "reduce", "push", "pop"].map(name => "Array.prototype." + name),
  ...["append", "close", "abandon", "iterate", "next", "next_pair", "take", "taken"].map(name => "runtime:" + name),
  ...["Array.isArray", "Boolean", "takeNothing"],
]);
export const modelsOf = (name: string) =>
  BORROWERS.has(name) && (shortcutOf(name) || name.startsWith("runtime:")) ? anyModelsOf(name) : undefined;
