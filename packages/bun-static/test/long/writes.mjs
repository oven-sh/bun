// Nothing else in it tells the build that it may have many bytes.

import { statSync, writeFileSync } from "node:fs";

writeFileSync("out", "a" + "\u{1f600}".repeat(Number(process.argv[2])));
console.log(statSync("out").size);
