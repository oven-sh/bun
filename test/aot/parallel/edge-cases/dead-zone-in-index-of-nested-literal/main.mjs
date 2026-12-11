// A read out of a literal inside a literal reads a variable of an import cycle that has no value yet.
import { answers, readAll } from "./reader.mjs";
export const first = 0;
console.log(answers, readAll());
