// Unlike script.js it may reach any global, as most large programs may, so it holds much of the library.
import { idioms } from "./idioms.js";
import { work } from "./work.js";

console.log(work().length, typeof globalThis[process.argv[2]], typeof document, Number(process.env.COLUMNS));
if (process.argv[2] === "idioms") await idioms();
