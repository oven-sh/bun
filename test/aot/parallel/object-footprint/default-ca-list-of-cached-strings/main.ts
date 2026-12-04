// tls.setDefaultCACertificates() keeps the strings that getCACertificates("extra") holds, and getCACertificates("default") hands them out: no text is copied.
// Env: NODE_EXTRA_CA_CERTS=./extra.pem
import { heapStats } from "bun:jsc";
import tls from "node:tls";

const stringBytes = () => (Bun.gc(true), heapStats().extraMemorySize);
const list = tls.getCACertificates("extra");
tls.setDefaultCACertificates([list[0]]);
const before = stringBytes();
tls.setDefaultCACertificates(list);
const now = tls.getCACertificates("default");
const grown = stringBytes() - before;
const text = list.join("");
console.log(now.length, now.join("") === text);
console.log("the strings of the default list take less than a tenth of its text:", grown < text.length / 10);
