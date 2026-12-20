// node:zlib.

import zlib from "node:zlib";
import { called, chunk, drain, repeat } from "./common.js";

await repeat(4000, async n => {
  if (n % 4) return n % 2 ? zlib.gunzipSync(zlib.gzipSync(chunk(n))) : zlib.inflateSync(zlib.deflateSync(chunk(n)));
  if (n % 8) return called(done => zlib.gzip(chunk(n), done));
  await drain(zlib.createGzip().end(chunk(n)).pipe(zlib.createGunzip()));
});
