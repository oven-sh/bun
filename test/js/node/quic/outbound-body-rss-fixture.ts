// Hands one body of argv[3] MiB to a QUIC stream and waits until the peer has
// seen the stream, so lsquic was written to at least once with the body still
// queued. Prints how far that raised the peak RSS of this process as
// { peakGrowth }. argv[2] picks how the body is handed over.
import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connect, listen, type SessionOptions } from "node:quic";

const keysDir = join(import.meta.dir, "..", "test", "fixtures", "keys");
const key = createPrivateKey(readFileSync(join(keysDir, "agent1-key.pem")));
const cert = readFileSync(join(keysDir, "agent1-cert.pem"));

// On Linux ru_maxrss survives exec. It starts at the peak of the process that
// spawned this one and hides what this process adds below that. VmHWM starts
// with this process. gVisor has it since google/gvisor 7a15e40b2be3 (2026-11).
// Without it the peak is ru_maxrss, so the test spawns this from a small
// process.
function peakRSS(): number {
  if (process.platform === "linux") {
    const peak = /^VmHWM:\s+(\d+) kB$/m.exec(readFileSync("/proc/self/status", "utf8"));
    if (peak) return Number(peak[1]) * 1024;
  }
  return process.resourceUsage().maxRSS * 1024;
}

const mode = process.argv[2];
const peerGotData = Promise.withResolvers<void>();
const closedEarly = (what: string) => () => peerGotData.reject(new Error(`${what} closed before the peer got data`));

const server = await listen(
  (session: any) => {
    session.closed.then(closedEarly("the server session"), closedEarly("the server session"));
    session.onstream = (stream: any) => {
      stream.closed.catch(() => {});
      peerGotData.resolve();
    };
  },
  { sni: { "*": { keys: [key], certs: [cert] } }, alpn: ["rss-fixture"] },
);

const client = await connect(server.address!, { alpn: "rss-fixture", verifyPeer: "manual" } as SessionOptions);
client.closed.then(closedEarly("the client session"), closedEarly("the client session"));
await client.opened;

// Both peaks are read in this process. The RSS counts the pages of the bun
// binary that are mapped, and two processes of a debug build differ by up to
// 20 MiB in those. The body is new memory, so the RSS is at its peak at the
// first read.
const body = Buffer.alloc(Number(process.argv[3]) * 1024 * 1024, "body");
const before = peakRSS();
let stream: any;
switch (mode) {
  case "open":
    stream = await client.createBidirectionalStream({ body });
    break;
  case "setBody":
    stream = await client.createBidirectionalStream();
    stream.setBody(body);
    break;
  case "writer":
    stream = await client.createBidirectionalStream();
    if (!stream.writer.writeSync(body)) throw new Error("writeSync refused the body");
    break;
  default:
    throw new Error(`unknown mode ${JSON.stringify(mode)}`);
}
stream.closed.then(closedEarly("the stream"), closedEarly("the stream"));
await peerGotData.promise;
const peakGrowth = peakRSS() - before;

console.log(JSON.stringify({ bodyBytes: body.byteLength, bytesSent: Number(stream.stats.bytesSent), peakGrowth }));
client.destroy();
server.destroy();
