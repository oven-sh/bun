"use dough";
// The module as a value
import { deepEqual, deepStrictEqual, doesNotMatch, doesNotReject, doesNotThrow, equal, fail, ifError, match, notDeepEqual, notDeepStrictEqual, notEqual, notStrictEqual, ok, rejects, strictEqual, throws } from "typed:assert";
import { AssertionError } from "./assert-error.ts";
import { partialDeepStrictEqual } from "./assert-partial.ts";

const called = name => $$function("Function", name, 0, false, (on, args) => ($$check(args.length > 0), ok(args[0], args[1])), "", 0, 0);
const CallTracker = $$lackedFunction("assert.CallTracker"), Assert = $$lackedFunction("assert.Assert");

export const loose = called("ok"), strict = called("strict");

for (const it of [loose, strict]) {
  Object.assign(it, { AssertionError, CallTracker, ok, fail, equal, notEqual, deepEqual, notDeepEqual, deepStrictEqual, notDeepStrictEqual, strictEqual, notStrictEqual, partialDeepStrictEqual, match, doesNotMatch, throws, rejects, doesNotThrow, doesNotReject, ifError, strict, Assert });
}
Object.assign(strict, { equal: strictEqual, notEqual: notStrictEqual, deepEqual: deepStrictEqual, notDeepEqual: notDeepStrictEqual });
