// Runs the case that its argument names. Each prints the same as in Bun.
import { cases, special } from "./cases.mjs";

const name = process.argv[2];
if (name) await (cases[name] ?? special[name])();
else console.log(Object.keys(cases).join(" "));
