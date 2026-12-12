// node test/js/node/path/fixtures/record.cjs
// Keeps the inputs in node-path-results.jsonl and rewrites the expected results with those of the Node.js that runs this.
const { readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");

function record([platform, name, args]) {
  const { cwd, env } = process;
  process.cwd = () => (platform === "posix" ? "/home/me" : "C:\\Users\\me");
  process.env = { "=D:": "D:\\work", "=d:": "d:\\work", "=Z:": "Y:\\elsewhere" };
  const result = path[platform][name](...args);
  Object.assign(process, { cwd, env });
  return [platform, name, args, name === "parse" ? Object.values(result) : result];
}

const file = path.join(__dirname, "node-path-results.jsonl");
const rows = readFileSync(file, "utf8").trim().split(/\r?\n/).map(JSON.parse).map(record);
const escape = unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0");
writeFileSync(file, rows.map(row => JSON.stringify(row).replace(/[\x7f-\uffff]/g, escape) + "\n").join(""));
