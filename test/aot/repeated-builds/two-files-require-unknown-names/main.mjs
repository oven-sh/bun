import { readText } from "./text-behind-a-file.mjs";
import { load } from "./code-behind-a-file.mjs";
import { first } from "./imports-first.mjs";
import { second } from "./imports-second.mjs";
import { third } from "./imports-third.mjs";
import { fourth } from "./imports-fourth.mjs";

const [how, name] = process.argv.slice(2);
if (how === "text") console.log(readText(name));
if (how === "code") console.log(load(name));
await first();
await second();
await third();
await fourth();
console.log(globalThis.runs);
