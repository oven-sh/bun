import "./dependency.mjs";
import { count, text } from "./constants.mjs";
export function read() {
  return `${count + 1} ${text}`;
}
console.log("a-hook-that-requires, run to its end:", read());
