// Makes the call that it is given. A timer ends the stall. The first line says whether there was one.
import fs from "node:fs";
import * as promises from "node:fs/promises";

const sleep = delay => new Promise(resolve => setTimeout(resolve, delay));
const content = (word, size) => Buffer.alloc(size, word);
function sum(text) {
  let hash = 0;
  for (let n = 0; n < text.length; n++) hash = (hash * 31 + text.charCodeAt(n)) | 0;
  return text.length + ":" + hash;
}
async function call(name) {
  const [file, other] = [["slow", "file"].join("/"), ["slow", "other"].join("/")];
  if (name === "stat") return "" + (await promises.stat(file)).size;
  if (name === "missing") return "" + (await promises.lstat(other)).size;
  if (name === "readlink") return promises.readlink("slow/link");
  if (name === "realpath") return (await promises.realpath(process.cwd() + "/slow/link")).slice(-9);
  if (name === "readdir") return "" + (await promises.readdir("slow/directory")).length;
  if (name === "text") return sum(await promises.readFile(file, "utf8"));
  if (name === "bytes") return sum((await promises.readFile(file)).toString("latin1"));
  if (name === "blob") return sum(await Bun.file(file).text());
  if (name === "callback") return new Promise(done => fs.readFile(file, "latin1", (_, text) => done(sum(text))));
  if (name === "callback-change") return new Promise(done => fs.appendFile(file, "more", error => done("" + error)));
  if (name === "mkdir") return ("" + (await promises.mkdir(other + "/é/\u3042", { recursive: true }))).slice(-10);
  if (name === "mkdtemp") await promises.rmdir(await promises.mkdtemp(other));
  if (name === "access") await promises.access(file);
  if (name === "overwrite") await promises.writeFile(file, "short " + name);
  if (name === "create") await promises.writeFile(other, content("new", 2e5), { flag: "wx" });
  if (name === "append") await promises.appendFile(file, "more".repeat(5e4));
  if (name === "rename") await promises.rename(file, other);
  if (name === "unlink") await promises.unlink(file);
  if (name === "refused") await promises.rmdir("slow/directory");
  if (name === "rm") await promises.rm(file);
  if (name === "copy") await promises.copyFile(file, other);
  if (name === "long-text") await promises.writeFile(file, "abc".repeat(1e5) + "defgh".repeat(1e5) + name);
  if (name === "long-blob") await Bun.write(other, content("large", 7e5));
  return "done";
}

async function main() {
  fs.mkdirSync("slow/directory/inner", { recursive: true });
  fs.writeFileSync("slow/file", content("abc", 2e5));
  fs.symlinkSync("file", "slow/link");
  fs.existsSync("/hold/start");
  let result = "";
  const ended = call(process.argv[2]).then(
    value => void (result = value),
    error => void (result = error.message),
  );
  while (!result && !fs.existsSync("/hold/all")) await sleep(1);
  console.log(result ? "not held" : "held");
  fs.existsSync("/hold/end");
  await ended;
  console.log(result);
  for (const name of fs.readdirSync("slow").sort())
    console.log(name, fs.lstatSync("slow/" + name).isFile() ? sum(fs.readFileSync("slow/" + name, "latin1")) : "");
}
main();
