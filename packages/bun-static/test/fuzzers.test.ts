// The fuzzers must not report their own mistakes.

import { expect, test } from "bun:test";
import { guarded } from "./fuzzers/parts/syntax";

test.each(["log %= 1", "(log)++", "[log] = []", "({ a: log = 1 } = {})", "for (log of []);"])(
  "a case that assigns the harness's log is refused: %s",
  text => expect(() => guarded(text)).toThrow(ReferenceError),
);
test.each(["log(1).a = log", "[[][log(0)] = log] = []", "() => { let log; ({ log } = tools); }"])(
  "one that reads it, or has its own, is not: %s",
  text => expect(() => guarded(text)).not.toThrow(),
);
