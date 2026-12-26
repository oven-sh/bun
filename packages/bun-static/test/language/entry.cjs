const fs = require("node:fs");
const path = require("node:path");
var main = (exports.main = main);
function main() {
  return [require.main.filename === __filename, module.path === __dirname];
}
console.log(main(), require("./files/returns.cjs"));

const load = typeof bundled === "function" ? bundled : require;
console.log(typeof load.cache, load.main === module, fs.existsSync(load.resolve("./files/returns.cjs")), path.sep);

class Worker {
  constructor(job) {
    this.job = job;
  }
}
console.log(new Worker("./files/returns.cjs").job, new Worker(Object.create(null)).job);
