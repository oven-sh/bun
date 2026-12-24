// A wrapper that copies the private symbol under which `promisify` finds the names of the results.
const fs = require("node:fs");
const { promisify } = require("node:util");

const read = (...args) => fs.read(...args);
for (const key of Object.getOwnPropertySymbols(fs.read)) read[key] = fs.read[key];
const attempt = () => promisify(read)(fs.openSync("/dev/zero"), Buffer.alloc(2), 0, 2, null).then(console.log);
attempt().then(attempt);
