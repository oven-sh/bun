// How much happens between two calls of an interval that is always due, while there is always more to download.
import { connect } from "node:net";

const [kind, timer, url] = process.argv.slice(2);
const inEngine = new Function("/* bun:jsc */ return (f, n) => setInterval(f, n)")();
const end = isQuick => (console.log(isQuick), process.exit());
let [ticks, streak, chunks, size, polls] = [0, 0, 0, 0, 0];

const response = await fetch(url + (kind === "bytes" || kind === "write" ? "large" : ""));
(timer === "engine" ? inEngine : setInterval)(() => {
  // One read has 64 KB at most. The server may be slow for a while, so a few good ticks in a row will do.
  const isGood = kind === "chunks" ? size > chunks * 1e5 : size > 0 && polls >= 5 && polls <= 6;
  streak = isGood ? streak + 1 : 0;
  if (streak === 4) end(true);
  if (++ticks > 500 && size) end(false);
  chunks = size = polls = 0;
  Bun.sleepSync(2);
}, 1);

if (kind === "bytes" || kind === "write") {
  await (kind === "bytes" ? response.bytes() : Bun.write("/dev/null", response));
  end(ticks > 90);
}
if (kind === "polls") {
  const { port, hostname } = new URL(url);
  const socket = connect(port, hostname).on("data", () => polls++);
  socket.write("GET / HTTP/1.1\r\nHost: a\r\n\r\n");
}
for await (const { length } of response.body) (chunks++, (size += length), Bun.sleepSync(1));
