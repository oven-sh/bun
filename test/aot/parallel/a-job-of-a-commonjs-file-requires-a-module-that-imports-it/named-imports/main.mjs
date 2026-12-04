// The file runs once when both modules import a name of it.
import { number } from "./counter.cjs";
console.log("main", number);
