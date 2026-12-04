import { expect, it } from "bun:test";
import { bunEnv, bunExe, isMacOS, nodeExe, tempDir } from "harness";

const script = `
const fs = require("fs"), cp = require("child_process");
const { O_WRONLY, O_NONBLOCK } = fs.constants;
const how = process.argv[2], names = Array.from({ length: 20000 }, (_, i) => "p" + i);
for (let i = 0; i < names.length; i += 2000) cp.execFileSync("mkfifo", names.slice(i, i + 2000));
const sleep = ms => new Promise(r => setTimeout(r, ms, "stuck"));
const within = (p, ms) => { let t; return Promise.race([p, new Promise(r => (t = setTimeout(r, ms, "stuck")))]).finally(() => clearTimeout(t)); };
const spin = us => { const end = performance.now() + us / 1000; while (performance.now() < end); };
(async () => {
  const end = Date.now() + 14000, stuck = [];
  let rounds = 0;
  for (const path of names) {
    if (Date.now() > end) break;
    rounds++;
    const read = fs.promises.readFile(path, "utf8");
    spin(Math.random() * 150);
    let fd, tries = 0;
    if (how == "poll") for (;;) { try { tries++; fd = fs.openSync(path, O_WRONLY | O_NONBLOCK); break; } catch (e) { if (e.code != "ENXIO") throw e; await sleep(1); } }
    if (how == "block") fd = fs.openSync(path, O_WRONLY);
    if (how == "async") fd = await new Promise((r, j) => fs.open(path, O_WRONLY, (e, fd) => (e ? j(e) : r(fd))));
    spin(Math.random() * 150);
    fs.writeSync(fd, "text"), fs.closeSync(fd);
    const result = await within(read, 500);
    if (result == "text") continue;
    const ino = fs.statSync(path).ino;
    const open = fs.readdirSync("/dev/fd").filter(it => { try { return fs.fstatSync(+it).ino == ino; } catch { return false; } });
    let again;
    try { fs.closeSync(fs.openSync(path, O_WRONLY | O_NONBLOCK)); again = await within(read, 300); } catch (e) { again = e.code; }
    stuck.push({ result, tries, fd, open, again });
  }
  console.log(JSON.stringify({ how, rounds, stuck: stuck.length, first: stuck.slice(0, 4) }));
  process.kill(process.pid, "SIGKILL");
})();
`;

it.skipIf(!isMacOS && !process.env.TMP_STAGES)(
  "report",
  async () => {
    const lines = await Promise.all(
      [bunExe(), nodeExe()!].flatMap(exe =>
        ["poll", "block", "async"].map(async how => {
          using dir = tempDir("tmp-pool-stages", { "race.cjs": script });
          await using proc = Bun.spawn({
            cmd: [exe, "race.cjs", how],
            cwd: String(dir),
            env: { ...bunEnv, UV_THREADPOOL_SIZE: exe === bunExe() ? "2" : "64" },
            stderr: "inherit",
          });
          return (exe === bunExe() ? "bun " : "node ") + (await proc.stdout.text());
        }),
      ),
    );
    expect(lines.join("")).toBe("");
  },
  80_000,
);
