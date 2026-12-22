import * as self from "./lib.mjs";
export function unused(text) {
  return eval(text);
}
console.log("SAID while", typeof self.__esModule);
globalThis.kept = self;
throw new RangeError("mine");
