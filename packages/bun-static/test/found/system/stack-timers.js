// As stack-cycles.js, with a signal.
import fs from "node:fs";

const log = (...values) => console.log(...values);
/** Tries it with more and more room until it returns. */
function atOverflow(f) {
  function descend() {
    try {
      return descend() + 1;
    } catch {
      return (f(), 0);
    }
  }
  descend();
}
async function file() {
  let fd, text;
  atOverflow(() => void (fd = fs.openSync("file", "wx+")));
  atOverflow(() => void fs.writeSync(fd, "abc"));
  atOverflow(() => fs.closeSync(fd));
  atOverflow(() => fs.renameSync("file", "other"));
  atOverflow(() => void fs.mkdirSync("file"));
  atOverflow(() => fs.appendFileSync("other", "d", { encoding: "utf8" }));
  fd = fs.openSync("other", "r");
  atOverflow(() => void fs.readSync(fd, Buffer.alloc(1), 0, 1, null));
  atOverflow(() => void (text = fs.readFileSync(fd, "utf8")));
  log(text);
}
async function abort() {
  const controller = new AbortController();
  atOverflow(() => controller.abort(1));
  log(controller.signal.reason);
}
async function timers() {
  let timer;
  atOverflow(() => void (timer = setInterval(() => (log("once"), atOverflow(() => clearInterval(timer))), 1)));
  atOverflow(() => void timer.refresh());
  atOverflow(() => void timer.ref());
  await Bun.sleep(1);
  atOverflow(() => void setImmediate(() => {}));
}

if (process.argv[2]) for (const f of [file, abort, timers]) await f();
else log("all");
