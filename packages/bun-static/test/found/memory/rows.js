// parts
import { check, zero } from "./common.js";

// A full collection reads all elements, so there must not be one for every few megabytes of them.
const row = Array.from({ length: 4000 + zero }, (_, n) => "cell " + n);
const endless = (...cells) => endless(...cells) + cells.length;
try {
  endless(...row);
} catch (error) {
  check("an overflow", error instanceof RangeError);
}
check("the time", process.cpuUsage().user < 30e6);
console.log("done");
