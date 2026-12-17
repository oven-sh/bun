const { finish, same, sleep, threw, together } = require("../lib.mjs");
const fs = require("node:fs");
const lockfile = require("proper-lockfile");

const dir = fs.mkdtempSync(require("node:os").tmpdir() + "/lock-");

async function work(id) {
  const file = `${dir}/t${id}`;
  fs.writeFileSync(file, "");
  together();
  const release = await lockfile.lock(file, { stale: 2000, onCompromised: threw });
  const taken = fs.statSync(`${file}.lock`).mtimeMs;
  await sleep(1500);
  same("lock was refreshed", fs.statSync(`${file}.lock`).mtimeMs !== taken, true);
  await release();
  // Then all of them compete for one lock, which the package records in a module-level table.
  together();
  for (let i = 0; i < 100; i++) {
    const release = await lockfile.lock(dir, { onCompromised: threw, retries: { retries: 5000, factor: 1, minTimeout: 1 } });
    fs.writeFileSync(`${dir}/owner`, `${id} ${i}`);
    same("owner", fs.readFileSync(`${dir}/owner`, "utf8"), `${id} ${i}`);
    await release();
  }
}

finish(id => new Thread(() => work(id).catch(threw)));
