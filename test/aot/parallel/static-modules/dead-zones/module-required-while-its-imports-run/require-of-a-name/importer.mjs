import "./dependency.mjs";
import { count, text } from "./constants.mjs";
export function read() {
  return `${count + 1} ${text}`;
}
console.log("require-of-a-name, run to its end:", read());
