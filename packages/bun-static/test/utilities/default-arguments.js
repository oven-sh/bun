// Also with inference.
// It needs no engine.
import { parseArgs } from "node:util";

console.log(JSON.stringify(parseArgs({ options: { name: { type: "string", default: "a" } } })));
