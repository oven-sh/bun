// A module of bytes has a default export, and is not the array itself.
import { again } from "./again";
import * as namespace from "./data.txt" with { type: "bytes" };
console.log(namespace.default, again.default.length);
