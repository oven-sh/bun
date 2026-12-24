// A result arrives while the program is busy, long before its timeout is due.
import { pbkdf2 } from "node:crypto";
import { writeFileSync } from "node:fs";

const [kind, timer, url, directory] = process.argv.slice(2);
const inEngine = new Function("/* bun:jsc */ return [(f, n) => setTimeout(f, n), n => AbortSignal.timeout(n)]")();
const [after, signalOf] = timer.startsWith("engine") ? inEngine : [setTimeout, n => AbortSignal.timeout(n)];
/** The server answers once that file is there. */
const get = async (size, busy) =>
  (await fetch(url, { headers: { size, busy }, tls: { rejectUnauthorized: false } })).bytes();
const end = text => (console.log(text), process.exit());
const [busy, late] = [`${directory}/${kind} ${timer}`, () => end("timeout")];

// Widens the window of the connection.
await get(4e6, "/");
if (kind !== "thread") get(kind === "small" ? 1 : 3e5, busy).then(body => end(body.length));
await Bun.sleep(20);
if (kind === "thread") pbkdf2("a", "b", 5000, 8, "sha1", (_, key) => end(key.length));
timer.endsWith("signal") ? (signalOf(1500).onabort = late) : after(late, 1500);
(writeFileSync(busy, ""), Bun.sleepSync(2000));
