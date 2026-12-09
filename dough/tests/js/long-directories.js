// What is found in and through directories with many entries
const fs = require("node:fs"), { spawnSync } = require("node:child_process");
const top = fs.realpathSync(fs.mkdtempSync(require("node:os").tmpdir() + "/long-"));
function write(files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(`${top}/${name}`.replace(/[^/]*$/, ""), { recursive: true });
    fs.writeFileSync(`${top}/${name}`, text);
  }
}
const fill = where => write(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`${where}/filler-with-a-long-name-${i}.txt`, ""])));
for (const where of [".", "typed", "mapped", "node_modules", "node_modules/.store", "plain", "odd"]) fill(where);
write({
  "typed/package.json": '{ "name": "typed", "type": "module", "imports": { "#own": "./own.js" } }',
  "typed/own.js": 'export default "own"',
  "typed/a/b/main.js": 'console.log(this === undefined); import("#own").then(own => console.log(own.default))',
  "mapped/tsconfig.json": '{ "compilerOptions": { "paths": { "@/*": ["./to/*"] } } }',
  "mapped/to/it.ts": 'export default "mapped"',
  "mapped/a/main.ts": 'import it from "@/it"; console.log(it)',
  "node_modules/flat/index.js": 'module.exports = "flat"',
  "node_modules/file.js": 'module.exports = "file"',
  "node_modules/mapping/package.json": '{ "name": "mapping", "exports": "./x.js" }',
  "node_modules/mapping/x.js": 'module.exports = "mapping"',
  "node_modules/.store/real/node_modules/linked/index.js": 'module.exports = [__filename.split("/node_modules/").slice(1), require("beside")]',
  "node_modules/.store/real/node_modules/beside/index.js": 'module.exports = "beside"',
  "node_modules/.bin/tool": "#!/bin/sh\necho tool\n",
  "plain/real/main.js": 'console.log(__dirname.split("/").slice(-2), require("../beside"), require("../Upper"), require("../folder"), require("../both"))',
  "plain/beside.js": 'module.exports = "beside.js"',
  "plain/Upper.js": 'module.exports = "Upper.js"',
  "plain/folder/index.js": 'module.exports = "folder"',
  "plain/both.js": 'module.exports = "both.js"',
  "plain/both/index.js": 'module.exports = "both/index.js"',
  "plain/a/packages.js": 'console.log(require("mapping"), require("flat"), require("file"), require("linked"))',
  "plain/a/twice.js": 'console.log(require("../folder") === require("../folder/"), require.resolve("../folder") === require.resolve("../folder/index"), require.resolve("../link/main").split("/").slice(-2))',
  "plain/a/later.js": `const fs = require("fs"), tried = name => { try { return require(name); } catch (e) { return e.code; } };
    console.log(tried("../new"), tried("../newer/x"));
    fs.writeFileSync(__dirname + "/../new.js", "module.exports = 1"), fs.mkdirSync(__dirname + "/../newer"), fs.writeFileSync(__dirname + "/../newer/x.js", "module.exports = 2");
    console.log(tried("../new"), tried("../newer/x"), tried("../none"), tried("../upper"), tried("../Folder"));`,
  "plain/a/package.json": '{ "scripts": { "go": "tool" } }',
  "plain/.env": "GIVEN=yes",
  "plain/env.js": 'require("./a/packages.js"); console.log(process.env.GIVEN)',
  "odd/package.json/index.js": "",
  "odd/node_modules": "",
  "odd/a/main.js": 'console.log(require("flat"), this === undefined)',
});
fs.chmodSync(top + "/node_modules/.bin/tool", 0o755);
fs.symlinkSync("real", top + "/plain/link");
fs.symlinkSync(".store/real/node_modules/linked", top + "/node_modules/linked");
fs.symlinkSync("nowhere", top + "/odd/tsconfig.json");
const runs = ["typed/a/b main.js", ". typed/a/b/main.js", "mapped/a main.ts", ". mapped/a/main.ts", "plain/real main.js", "plain/link main.js", ". plain/link/main.js", "plain/a packages.js", "plain/a twice.js",
  "plain/a later.js", "plain/a run --silent go", "plain env.js", "odd/a main.js"];
for (const [where, ...words] of runs.map(it => it.split(" "))) {
  const { stdout, status } = spawnSync(process.execPath, ["--no-install", ...words], { cwd: `${top}/${where}`, encoding: "utf8" });
  console.log(where, words.join(" "), status, stdout.trim());
}
fs.rmSync(top, { recursive: true });
