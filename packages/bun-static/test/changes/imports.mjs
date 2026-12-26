// A module from disk imports the built-in modules that it changes.
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import tls from "node:tls";

const path = process.argv[2] + ".mjs";
fs.writeFileSync(
  path,
  `import files from "fs";
  import { promises } from "node:dns";
  import * as web from "node:http";
  import { setDefaultAutoSelectFamily } from "node:net";
  files.existsSync = web.default.get = () => 5;
  promises.setDefaultResultOrder("ipv6first");
  setDefaultAutoSelectFamily(false);
  (await import("node:tls")).default.DEFAULT_MIN_VERSION = "TLSv1.3";`,
);
await import(path);
console.log(fs.existsSync("/"), dns.getDefaultResultOrder(), net.getDefaultAutoSelectFamily());
console.log(tls.DEFAULT_MIN_VERSION, http.get({ port: 1 }) === 5);
