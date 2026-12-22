import { execFile } from "node:child_process";
import fs from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
const [root, bun] = process.argv.slice(2);
const run = promisify(execFile);
fs.mkdirSync(root, { recursive: true });
async function timed(name, work) {
  const began = performance.now();
  await work();
  console.log(`${root} ${name}: ${((performance.now() - began) / 1000).toFixed(1)} s`);
}
const fourAtATime = (count, work) => {
  let next = 0;
  return Promise.all(
    [0, 1, 2, 3].map(async () => {
      while (next < count) await work(next++);
    }),
  );
};
await timed("checkout on one core", () =>
  run("git", ["worktree", "add", "--detach", join(root, "w1"), "HEAD"], { maxBuffer: 1e9 }),
);
await timed("checkout on all cores", () =>
  run("git", ["-c", "checkout.workers=0", "worktree", "add", "--detach", join(root, "w0"), "HEAD"], { maxBuffer: 1e9 }),
);
await timed("60 executables written, run and removed", () =>
  fourAtATime(60, async n => {
    const exe = join(root, `x${n}.exe`);
    await fs.promises.copyFile(bun, exe);
    await run(exe, ["--version"]);
    await fs.promises.rm(exe, { maxRetries: 10 });
  }),
);
await timed("20,000 small files written, read and removed", () => {
  for (let d = 0; d < 1000; d++) {
    const folder = join(root, `d${d}`);
    fs.mkdirSync(folder);
    for (let f = 0; f < 20; f++) fs.writeFileSync(join(folder, `a-file-with-a-long-name-${f}.js`), "x".repeat(2000));
    for (let f = 0; f < 20; f++) fs.readFileSync(join(folder, `a-file-with-a-long-name-${f}.js`));
    fs.rmSync(folder, { recursive: true });
  }
});
await timed("300 fsyncs", () => {
  for (let n = 0; n < 300; n++) {
    const fd = fs.openSync(join(root, `f${n}`), "w");
    fs.writeSync(fd, "x");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
  }
});
await timed("one checkout removed", () => run("cmd", ["/c", "rmdir", "/s", "/q", join(root, "w1")]));
