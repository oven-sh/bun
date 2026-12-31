import "./dependency.mjs";
import { count, text } from "./constants.mjs";
export function read() {
  return `${count + 1} ${text}`;
}
console.log("import-meta-require-of-a-name-put-together, run to its end:", read());
