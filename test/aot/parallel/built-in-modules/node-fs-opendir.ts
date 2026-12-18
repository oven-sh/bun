// The three openers of node:fs keep the file path of a file: URL in Dir.path, and an error names a Uint8Array path as text.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const openers: Record<string, (dirPath: any) => Promise<fs.Dir>> = {
  "opendirSync": async dirPath => fs.opendirSync(dirPath),
  "opendir": dirPath =>
    new Promise((resolve, reject) => fs.opendir(dirPath, (err, dir) => (err ? reject(err) : resolve(dir)))),
  "promises.opendir": dirPath => fs.promises.opendir(dirPath),
};
const root = fs.mkdtempSync(path.join(os.tmpdir(), "opendir-url-"));
try {
  fs.writeFileSync(path.join(root, "entry.txt"), "");
  for (const [name, open] of Object.entries(openers)) {
    const dir = await open(pathToFileURL(root));
    console.log(name, typeof dir.path, dir.path === root, dir.readSync()?.name);
    dir.closeSync();
    const missing = new Uint8Array(Buffer.from(path.join(root, "missing")));
    const error = await open(missing).then(
      () => undefined,
      error => error,
    );
    console.log(name, error.code, error.message.replace(root, "<root>"), typeof error.path);
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
