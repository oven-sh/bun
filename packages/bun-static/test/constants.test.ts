// The numbers that this package has copied from the headers of the runtime, and does not get from --describe.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** A file, then its headers. Each name that both sides have is the same number, but for those with a minus. */
const COPIES = [
  "src/emit.ts object.h",
  "src/frames.ts frames.h",
  "src/image.ts tracing.h mortal.h",
  "src/open/caches.ts dynamic.h",
  "src/open/emit.ts dynamic.h",
  "src/open/image.ts dynamic.h object.h -EXOTIC -MAX_SHARED_KEYS",
  "src/open/lower.ts object.h",
  "src/open/promises.ts promises.h",
  "src/parts/annotations.ts dynamic.h",
  "src/parts/doubts.ts doubts.h",
  "src/parts/emit.ts builtins.h -BITS",
  "src/parts/futures.ts steps.h",
  "src/parts/ir.ts solver/input.h -NUMBER -FUNCTION",
  "src/parts/link.ts pages.h zones.h",
  "src/parts/optimize.ts optimizer/blocks.h optimizer/graph.h",
  "src/parts/outline.ts prebuilt.h doubts.h",
  "src/parts/packing.ts packing.h",
  "src/parts/places.ts optimizer/graph.h",
  "src/parts/prebuilt.ts layout.h prebuilt.h",
  "src/parts/profile.ts parts.h -IS_OWN -IS_ABSENT -IS_ELSEWHERE -HAS_MOVED -IS_PACKED",
  "src/parts/proposals.ts declared.h",
  "src/parts/solver.ts solver/builtins.h",
  "src/parts/stores.ts prebuilt.h -ANYONE -CALLBACKS -BELOW -LOOSE",
  "src/rehearse.ts ahead.h",
  "src/source.ts source.h",
  "src/tools.ts pages.h",
  "src/wording.ts wording.h",
  "runtime/evaluator/instructions.js evaluator.h steps.h",
  "runtime/evaluator/support.js evaluator.h parts.h",
  "runtime/library.js object.h",
  "runtime/open/generators.js steps.h",
  "runtime/open/objects.js dynamic.h object.h -EXOTIC -HOOKS",
  "runtime/open/parts.js tables.h stages.h",
  "runtime/open/reactions.js promises.h",
  "runtime/open/traces.js frames.h",
  "runtime/open/webassembly.js webassembly.h",
  "runtime/prelude.js wording.h chained_tables.h",
  "runtime/regexp.js matches.h",
  "runtime/system/globals.js dynamic.h",
  "runtime/system/printedMembers.js object.h",
  "runtime/system/sql-connections.js rows.h",
  "runtime/system/sqlite.js rows.h",
  "runtime/system/utilities.top.js object.h",
];

/** An expression for each name. */
type Constants = Map<string, string>;
const read = (...path: string[]) => readFileSync(join(import.meta.dir, ...path), "utf8").replace(/\/\/.*/g, "");

function ofHeader(name: string) {
  const [found, text]: [Constants, string] = [new Map(), read("../../../src/jsc/bindings/static_tier", name)];
  for (const [, members, others] of text.matchAll(/\benum\b[^{;]*\{([^}]*)\}|\bconstexpr \w+ ([A-Z\d_]+ = [^;]*);/g)) {
    let last = "-1";
    for (const item of (members ?? others).split(",")) {
      const [name, value = "(" + last + ") + 1"] = item.trim().split(" = ");
      found.set(name, (last = value.replace(/(?<=\d)ul?\b/g, "")));
    }
  }
  return found;
}
function ofScript(path: string) {
  const found: Constants = new Map();
  for (const [, list, single, value] of read("..", path).matchAll(
    /\bconst (?:\[([A-Z\d_,\s]+)\]|([A-Z\d_]+)) =\s([^;]*);/g,
  ))
    if (single) found.set(single, value);
    else list.split(",").forEach((name, n) => name.trim() && found.set(name.trim(), "[..." + value + "][" + n + "]"));
  return found;
}
function valueOf(name: string, all: Constants): number {
  const value = (0, eval)(all.get(name)!.replace(/\b[A-Z][A-Z\d_]+\b/g, other => "(" + valueOf(other, all) + ")"));
  return typeof value === "string" ? value.charCodeAt(0) : value;
}

test.each(COPIES)("%s", row => {
  const [path, ...words] = row.split(" ");
  const copies = ofScript(path);
  for (const originals of words.filter(word => word[0] !== "-").map(ofHeader)) {
    const names = [...copies.keys()].filter(name => originals.has(name) && !words.includes("-" + name));
    const valuesIn = (all: Constants) => Object.fromEntries(names.map(name => [name, valueOf(name, all)]));
    expect(names).not.toBeEmpty();
    expect(valuesIn(copies)).toEqual(valuesIn(originals));
  }
});

test("the runtime has room for the keys of each shape that the image shares", () => {
  const [ofImage, ofRuntime] = [ofScript("src/open/image.ts"), ofHeader("dynamic.h")];
  expect(valueOf("MAX_SHARED_KEYS", ofImage)).toBeLessThanOrEqual(valueOf("MAX_SHARED_KEYS", ofRuntime));
});
