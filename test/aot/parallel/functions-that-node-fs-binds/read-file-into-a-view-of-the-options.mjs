// readFile reads into the view under `buffer` of its options: the Buffer that it answers lies over the bytes of that view, and a function there is called with the size of the file.
import { promises, readFile, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const folder = mkdtempSync(join(tmpdir(), "read-file-into-a-view-"));
const file = join(folder, "text.txt");
writeFileSync(file, "hello world");
const viaCallback = options => new Promise((resolve, reject) => readFile(file, options, (error, data) => (error ? reject(error) : resolve(data))));
const forms = { readFileSync: async options => readFileSync(file, options), readFile: viaCallback, "promises.readFile": options => promises.readFile(file, options) };

for (const [form, read] of Object.entries(forms)) {
  // A store through the view is read through the Buffer, and a store through the Buffer through the view.
  const view = new Uint8Array(16);
  const data = await read({ buffer: view });
  const before = data[0];
  view[0] = 72;
  data[1] = 69;
  console.log(form, data.length, before, data[0], view[1], data.toString());

  // What the function stores is seen behind the call.
  let asked = 0;
  let made = null;
  const text = await read({ encoding: "utf8", buffer: size => ((asked += size), (made = new Uint8Array(size + 1))) });
  console.log(form, asked, made.length, made[0], made[asked], text);

  const small = await read({ buffer: new Uint8Array(3) }).then(() => "read", error => error.code);
  const none = await read({ buffer: 1 }).then(() => "read", error => error.code);
  console.log(form, small, none, String(await read()), await read("utf8"), await read({ encoding: "utf8" }));
}
rmSync(folder, { recursive: true });
