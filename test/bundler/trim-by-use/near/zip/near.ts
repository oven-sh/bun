import { gunzipSync, gzipSync } from "node:zlib";

console.log(await Bun.write("out.gz", gzipSync("text")), gunzipSync(await Bun.file("out.gz").bytes()).toString());
