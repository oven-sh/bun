import fs from "node:fs";
import { tmpdir } from "node:os";
import { below, pick, report } from "./random.js";
const root = fs.mkdtempSync(`${tmpdir()}/static-files-`);
process.chdir(root);
const some = () => pick("a", "b", "a/b", "a/b/c", "b/", "./c", "é", "a//c", "", "x\0");
const brief = s =>
  s && [
    s.isFile() && s.size,
    s.isDirectory(),
    s.mode,
    s.mtime.getTime() - Math.floor(s.mtimeMs) < 2,
    s instanceof fs.Stats,
  ];
for (let round = 0; round < 3000; round++) {
  const [a, b] = [some(), some()];
  const calls = [
    () => fs.writeFileSync(a, pick("text é", Buffer.from([1, 2]))),
    () => fs.appendFileSync(a, "4142", pick("hex", { encoding: "utf8" })),
    () => `${fs.readFileSync(a, pick(undefined, "utf8", { encoding: "base64" }))}`,
    () => [fs.existsSync(a), fs.accessSync(a, fs.constants.X_OK)],
    () => brief(fs.statSync(a, { throwIfNoEntry: !below(2) })),
    () => brief(fs.lstatSync(a)),
    () => [
      fs.readdirSync(a).sort(),
      fs
        .readdirSync(a, { withFileTypes: true })
        .map(e => e.name + e.parentPath + e.isFile())
        .sort(),
    ],
    () => fs.mkdirSync(a),
    () => fs.mkdirSync(a, { recursive: true })?.replace(root, "<root>"),
    () => fs.readlinkSync(pick(a, "/proc/self/cwd")).replace(root, ""),
    () => fs.chmodSync(a, pick(0o700, 0o755)),
    () => fs.rmdirSync(a),
    () => fs.unlinkSync(a),
    () => fs.renameSync(a, b),
    () => fs.realpathSync(a).replace(root, ""),
    () => below(4) || fs.rmSync(pick("a", "b"), { recursive: true, force: true }),
    (fd = fs.openSync(a, pick("r+", "w+", "a+")), bytes = Buffer.alloc(4)) => [
      fs.writeSync(fd, "ab"),
      fs.readSync(fd, bytes, 1, 3, pick(0, null)),
      bytes.join(),
      brief(fs.fstatSync(fd)),
      fs.closeSync(fd),
    ],
  ];
  const n = below(calls.length);
  report([n, a, b], calls[n]);
}
fs.rmSync(root, { recursive: true });
