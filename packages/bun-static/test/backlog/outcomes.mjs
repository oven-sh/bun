// Many reads of a server are pending at once, and end in any order.

import { mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

const names = ["missing", "folder", "empty", "0/below"];
(mkdirSync("folder"), writeFileSync("empty", ""));
for (let n = 0; n < 13; n++) {
  const text = JSON.stringify([n, (n % 3 ? "a" : "\u3042").repeat(3 ** n)]);
  (names.push("" + n), writeFileSync("" + n, n % 5 ? text : text.slice(1)));
}
const ends = text => text.length + " " + text.slice(0, 5) + text.slice(-5);
const readers = [
  async name => ends(await readFile(name, "utf8")),
  async name => ends(await readFile(name, "base64")),
  async name => ends((await readFile(name)).toString("latin1")),
  async name => ends(await Bun.file(name).text()),
  async name => (await Bun.file(name).bytes()).subarray(0, 5).join(),
  async name => ends((await Bun.file(name).json())[1]),
];

const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
const read = n => readers[n % readers.length](names[n % names.length]).catch(error => error.code ?? error.name);
// Each starts another amid the outcomes of the rest.
const lines = await Promise.all(
  Array.from({ length: 800 }, async (_, n) => (await read(n)) + " " + (await read(7 * n))),
);
(console.log(lines.join("\n")), server.stop());
