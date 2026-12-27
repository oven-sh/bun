import "./dependency.mjs";
import { count, text } from "./constants.mjs";
export function read() {
  return `${count + 1} ${text}`;
}
console.log("import-meta-require-of-an-unknown-name, run to its end:", read());
