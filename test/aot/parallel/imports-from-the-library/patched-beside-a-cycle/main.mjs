// Where a CommonJS file leads back to its importer, such files run before the graph takes the names of the library.
import "./patch.cjs";
import { describe } from "./reader.mjs";
import "./cycle.mjs";
console.log(describe());
