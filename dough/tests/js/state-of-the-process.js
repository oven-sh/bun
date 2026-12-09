// What Bun's own functions go by when the program has changed its variables, its directory or what is in `fs`.
const fs = require("fs"), os = require("os"), path = require("path");
const { Worker, isMainThread, parentPort } = require("worker_threads");
const seen = options => Bun.spawnSync(["sh", "-c", "echo $NEW,$OLD,$HTTP_PROXY"], options).stdout.toString().trim();
const below = it => it.replace(/.*state-\w+/, "");
const here = async () => [path.resolve("a"), Bun.pathToFileURL("a").pathname, await Bun.$`pwd`.text()].map(below);
const next = worker => new Promise(resolve => worker.once("message", resolve));

async function main() {
  const root = fs.mkdtempSync(os.tmpdir() + "/state-"), home = os.homedir();
  Object.assign(process.env, { NEW: "new", OLD: "changed", HTTP_PROXY: "proxy", HOME: "/elsewhere", PATH: "/nowhere" });
  console.log(seen(), seen({ env: { ...process.env, PATH: "/usr/bin:/bin" } }), os.homedir() === home);
  for (const name of ["one/x", "two/x", "gone/x"]) fs.mkdirSync(`${root}/${name}`, { recursive: true });
  process.chdir(root + "/one/x");
  const worker = new Worker(__filename, { env: { OLD: "own" } });
  console.log(await next(worker));
  process.chdir(root + "/two/x");
  worker.postMessage(0);
  console.log(await next(worker));
  await worker.terminate();
  process.chdir(root + "/gone/x");
  fs.rmSync(root + "/gone", { recursive: true });
  console.log(await Bun.$`pwd`.text().catch(e => e.code), Bun.pathToFileURL("a").pathname.slice(root.length));
  process.chdir(root);
  fs.writeFileSync("file", "0123456789");
  const fd = fs.openSync("file");
  fs.readSync(fd, Buffer.alloc(3));
  console.log([await Bun.file(fd).text(), await Bun.file(fd).text(), await Bun.file(fd).slice(1, 4).text(), fs.readFileSync(fd, "utf8")]);
  const { rmSync } = fs;
  fs.promises.stat = fs.promises.unlink = path.resolve = Bun.which = () => console.log("replaced");
  console.log((await Bun.file("file").stat()).size, Bun.mmap("file").length, seen(), await Bun.file("file").delete());
  process.chdir("/");
  rmSync(root, { recursive: true });
}

if (!isMainThread) {
  here().then(it => parentPort.postMessage([seen(), ...it]));
  parentPort.on("message", async () => parentPort.postMessage(await here()));
} else if (process.env.OLD === undefined) {
  Bun.spawnSync([process.execPath, __filename], { env: { ...process.env, OLD: "old" }, stdio: ["ignore", "inherit", "inherit"] });
} else {
  main();
}
