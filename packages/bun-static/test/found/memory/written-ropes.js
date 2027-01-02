// parts, sealed
import fs from "node:fs";
import { check, peak, zero } from "./common.js";

const [fd, shared, before] = [fs.openSync("/dev/null", "w"), "a".repeat(1e6 + zero), peak()];
const kept = Array.from({ length: 200 + zero }, (_, n) => shared + n);
for (const rope of kept) check("written", fs.writeSync(fd, rope) === rope.length);
check("peak, " + (peak() - before), peak() - before < 100 && kept[zero].endsWith("a0"));
console.log("done");
