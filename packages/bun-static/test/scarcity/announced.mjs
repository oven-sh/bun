import { readFileSync } from "node:fs";
import { gunzip } from "node:zlib";
import { peak } from "./peak.mjs";

const input = readFileSync(process.argv[2]);
const refuse = () => new Promise(done => gunzip(input, { maxOutputLength: 16e6 }, error => done(error.code)));
const codes = await Promise.all(Array.from({ length: 6 }, () => refuse().then(refuse).then(refuse)));
console.log(codes.every(code => code === "ERR_BUFFER_TOO_LARGE") && peak());
