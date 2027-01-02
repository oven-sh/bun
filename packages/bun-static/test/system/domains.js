import { domainToASCII } from "node:url";
import { checkpoint, log } from "./common.js";

for (const name of ["localhost", "Example.COM", "*.example.com", "*", "_a.-b-.c1", "1.a", "0.0.0.0", "255.249.10.9"])
  log(name, domainToASCII(name));
checkpoint();
// These take the engine.
if (process.env.ENGINE_AT)
  for (const name of "a.1 a.0x1 010.0.0.1 1.2.3 1.2.3.4. 256.0.0.1 XN--a.com é.com \u212a.com a/b a%41 a\n ".split(" "))
    log(name, domainToASCII(name));
