import "./dependency.mjs";
import { read as readBelow } from "./between.mjs";
export function read() {
  return readBelow();
}
console.log("two-files-deep, run to its end:", read());
