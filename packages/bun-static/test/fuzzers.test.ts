// The fuzzers must not report their own mistakes.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { run } from "./fuzzers/parts/batch";
import { guarded, GUARDS } from "./fuzzers/parts/syntax";

test.each(["log %= 1", "(log)++", "[log] = []", "({ a: log = 1 } = {})", "for (log of []);"])(
  "a case that assigns the harness's log is refused: %s",
  text => expect(() => guarded(text)).toThrow(ReferenceError),
);
test.each(["log(1).a = log", "[[][log(0)] = log] = []", "() => { let log; ({ log } = tools); }"])(
  "one that reads it, or has its own, is not: %s",
  text => expect(() => guarded(text)).not.toThrow(),
);
test.concurrent.each([
  ["new (class extends Returner { a; })(String)", true],
  ["new (class extends Returner { a; })({})", false],
  ["(function f() { return f(1, 2, 3, ...arguments); })()", true],
  ["(function f() { return arguments[20] ?? f(1, 2, 3, ...arguments); })()", false],
])("whether %s spoils its round: %p", async (text, spoils) => {
  const harness = await Bun.file(join(import.meta.dir, "fuzzers/parts/harness.js")).text();
  const source = `${harness}${GUARDS}try { ${guarded(text)} } catch {} console.log(String($isSpoiled()));`;
  expect(await run([process.execPath, "-e", source])).toEqual({ out: spoils + "\n", errors: "", code: 0 });
});
