// Modules whose names the program does not spell.
const CASES = {
  baseClass() {
    const { Readable } = require("node:stream");
    const { Http2ServerRequest } = require(["node:ht", "tp2"].join(process.argv[3] ?? ""));
    console.log(Object.getPrototypeOf(Http2ServerRequest.prototype) === Readable.prototype);
  },
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
