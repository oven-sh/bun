// The server answers each of argv[2] streams with a 4 MiB setBody(). Both ends
// keep every stream object, so the GC can't free a finished stream's queue.
// Prints the growth in resident memory after the first stream as { deltaMiB }.
import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connect, listen, type SessionOptions } from "node:quic";

const keysDir = join(import.meta.dir, "..", "test", "fixtures", "keys");
const key = createPrivateKey(readFileSync(join(keysDir, "agent1-key.pem")));
const cert = readFileSync(join(keysDir, "agent1-cert.pem"));

const body = Buffer.alloc(4 * 1024 * 1024, "body");
const streams: any[] = [];

const server = await listen(
  (session: any) => {
    session.closed.catch(() => {});
    session.onstream = async (stream: any) => {
      stream.closed.catch(() => {});
      streams.push(stream);
      for await (const _ of stream);
      stream.setBody(body);
    };
  },
  { sni: { "*": { keys: [key], certs: [cert] } }, alpn: ["body-release"] },
);

const client = await connect(server.address!, { alpn: "body-release", verifyPeer: "manual" } as SessionOptions);
client.closed.catch(() => {});
await client.opened;

async function fetchOne() {
  const stream = await client.createBidirectionalStream({ body: Buffer.from("get") });
  stream.closed.catch(() => {});
  streams.push(stream);
  let arrived = 0;
  for await (const batch of stream) for (const chunk of batch) arrived += chunk.byteLength;
  if (arrived !== body.byteLength) throw new Error(`got ${arrived} of ${body.byteLength} bytes`);
}

// A queue is anonymous memory. On Linux the RSS also counts the pages of the
// bun binary that are mapped, and code that runs for the first time maps more
// of them. In a debug build the first FTL compilation maps about 16 MiB, and
// most runs get to it after the first stream. RssAnon leaves them out.
//
// smaps_rollup has the same number, but Linux 6.1 to 6.9 leave out a mapping
// when another thread waits for the mmap lock during the read (fixed by
// torvalds/linux 6d065f507d82). On a busy machine an ASAN build then reads
// about 160 MiB too little.
function residentBytes(): number {
  if (process.platform === "linux") {
    // Linux 4.5 and later have it. gVisor does not.
    const anonymous = /^RssAnon:\s+(\d+) kB$/m.exec(readFileSync("/proc/self/status", "utf8"));
    if (anonymous) return Number(anonymous[1]) * 1024;
  }
  return process.memoryUsage.rss();
}

// Bun.gc(true) leaves returning freed pages to the OS to background scavengers. Bun.shrink() does it as soon as the VM is idle.
async function resident() {
  Bun.gc(true);
  Bun.shrink();
  await new Promise(resolve => setImmediate(resolve));
  return residentBytes();
}

await fetchOne();
const before = await resident();
for (let i = 0; i < Number(process.argv[2]); i++) await fetchOne();
console.log(JSON.stringify({ deltaMiB: ((await resident()) - before) / (1024 * 1024) }));
client.destroy();
server.destroy();
