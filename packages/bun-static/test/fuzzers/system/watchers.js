// fs.watch under changes to a tree. How often an event comes is left out.

import fs from "node:fs";
import { call, chance, int, log, main, one, pick, sleep, some, steps } from "./kit.js";

main(async seed => {
  const [root, watchers, seen, abort] = [`r${seed}`, [], new Set(), new AbortController()];
  fs.mkdirSync(`${root}/d/s`, { recursive: true });
  for (const name of ["a", "d/e"]) fs.writeFileSync(`${root}/${name}`, "x");
  const path = () => `${root}/${pick("a", "a", "é", "d", "d/e", "d/s", "d/s/f", "n", "n/e")}`;
  function add(...args) {
    const id = watchers.length;
    watchers.push(
      fs
        .watch(...args, (event, name) => seen.add(`${id} ${event} ${name} ${typeof name}`))
        .on("error", error => seen.add(`${id} ${error.code}`))
        .on("close", () => seen.add(`${id} close`)),
    );
  }
  const watch = () =>
    call("watch", add, pick(root, root, `${root}/`, path(), path()), {
      recursive: chance(0.5),
      ...some({ encoding: pick("buffer", "hex"), signal: abort.signal }, 0.15),
    });
  for (const _ of steps(1)) watch();
  for (const _ of steps(8)) {
    one([
      watch,
      () => call("write", fs.writeFileSync, path(), "y"),
      () => call("append", fs.appendFileSync, path(), "y"),
      () => call("mkdir", fs.mkdirSync, path()),
      () => call("rename", fs.renameSync, path(), path()),
      () => call("rm", fs.rmSync, path(), { recursive: true }),
      () => call("chmod", fs.chmodSync, path(), 0o755),
      () => call("symlink", fs.symlinkSync, pick("a", "d"), path()),
      () => chance(0.5) && call("close", k => (watchers[k] ? watchers[k].close() : abort.abort()), int(3)),
    ]);
    await sleep(6);
    await sleep(2);
    for (const line of [...seen].sort()) log(`event ${line.split(" ")[1]}`, line);
    seen.clear();
  }
  for (const w of watchers) w.close();
});
