import * as all from "./polyfill.cjs";
import { parse } from "./polyfill.cjs";

console.log(parse.name, all.parse.name, (await import("./polyfill.cjs")).parse.name);
