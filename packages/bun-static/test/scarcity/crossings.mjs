// Long texts that cross in both directions, while there is room for copies.
import { peak } from "./peak.mjs";

const bytes = Buffer.alloc(2e7 * process.argv[3], "a");
let size = 0;
for (let n = 0; n < 40; n++) size += new Blob([(await new Response(bytes).text()) + n]).size;
console.log(size, peak());
