"use dough";
import { AssertionError as Typed } from "typed:assert";

export const AssertionError = $$library("AssertionError", 1, options => new Typed(options), undefined, x => x instanceof Typed, {});

$$unordered(AssertionError.prototype);
