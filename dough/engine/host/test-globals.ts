"use dough";
// The names that `bun test` gives to the files that use them
import { atom } from "dough";
import { sought } from "../index.ts";

export const GLOBALS = (
  "test it describe expect expectTypeOf beforeAll beforeEach afterEach afterAll jest vi xit xtest xdescribe onTestFinished " +
  "suite vitest onTestFailed assertType aroundEach aroundAll"
).split(" ");
/** Calls of their methods are moved up, wherever they come from. */
export const MOCKERS = ["vi", "jest", "vitest"];

export function seekGlobalsOfTests(): void {
  for (const name of GLOBALS) sought.set(atom(name), MOCKERS.includes(name));
}
