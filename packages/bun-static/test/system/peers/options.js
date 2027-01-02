// Prints what the options of Bun have a say in.
import dns from "node:dns";
import http from "node:http";
import tls from "node:tls";
import { checkpoint, log } from "../common.js";

log(process.execArgv, process.argv.slice(2), tls.DEFAULT_MIN_VERSION, http.maxHeaderSize, dns.getDefaultResultOrder());
log(tls.getCACertificates().length > 0, process.versions);
let leftovers = 0;
for (let n = 0; n < 2000; n++) {
  const bytes = Buffer[n & 1 ? "allocUnsafe" : "allocUnsafeSlow"](1 << (n % 17));
  leftovers += bytes.includes(7);
  bytes.fill(7);
}
log(leftovers);
checkpoint();
log(process.noDeprecation);
