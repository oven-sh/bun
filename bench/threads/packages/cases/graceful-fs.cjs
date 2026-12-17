const { joinAll, same, together } = require("../lib.mjs");
const { mkdtempSync, realpathSync } = require("node:fs");
const { promisify } = require("node:util");
const fs = require("graceful-fs");

const dir = realpathSync(mkdtempSync(require("node:os").tmpdir() + "/gfs-"));

async function work(id) {
  together();
  for (let i = 0; i < 500; i++) {
    await promisify(fs.writeFile)(`${dir}/t${id}`, `${id} ${i}`);
    same("contents", await promisify(fs.readFile)(`${dir}/t${id}`, "utf8"), `${id} ${i}`);
    fs.closeSync(fs.openSync(`${dir}/t${id}`, "r"));
  }
}

joinAll(id => new Thread(work, id)).then(() => {
  process.chdir(dir);
  same("cwd", process.cwd(), dir);
  console.log("ok");
});
