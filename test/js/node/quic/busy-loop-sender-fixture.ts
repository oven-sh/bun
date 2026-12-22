// Connects to 127.0.0.1:argv[2], streams 512 KiB chunks from a busy event loop,
// and prints how often the congestion window shrank without a loss, and the smallest one of the second half.
import { connect, type SessionOptions } from "node:quic";

const ITERATIONS = 60;
const chunk = Buffer.alloc(512 * 1024, "cwnd");
let iterations = 0;
let minCwnd = Infinity;
let shrankWithoutLoss = 0;

// The Initial is on the wire when connect() returns. Blocking here makes the first RTT sample 30 ms.
const connecting = connect(`127.0.0.1:${process.argv[2]}`, {
  alpn: "quic-test",
  verifyPeer: "manual",
} as SessionOptions);
Bun.sleepSync(30);
const session = await connecting;
session.closed.catch(() => {});
await session.opened;

// A few rounds of ACKs on a free loop, so the controller also sees the real loopback RTT.
function freeRun() {
  if (Number(session.stats.bytesSent) < 256 * 1024) setImmediate(freeRun);
  else busyLoop();
}

// A peer that is silent for this long (MIN_RTO_DELAY of lsquic) has lost everything in flight, for all the sender knows.
const RETRANSMISSION_TIMEOUT = 200;
let last = { cwnd: 0n, pktLost: 0n, pktRecv: 0n };
let heardAt = Infinity;

function busyLoop() {
  const { cwnd, pktLost, pktRecv } = session.stats;
  if (performance.now() - heardAt >= RETRANSMISSION_TIMEOUT) {
    // Start over, a few turns behind the one in which the window drops for it.
    iterations = -5;
    minCwnd = Infinity;
  }
  if (pktRecv !== last.pktRecv) heardAt = performance.now();
  iterations++;
  // Cubic can go back to the start of its curve, which is a fifth below the top.
  if (iterations > 0 && pktLost === last.pktLost && cwnd < (last.cwnd * 4n) / 5n) shrankWithoutLoss++;
  if (iterations > ITERATIONS / 2) minCwnd = Math.min(minCwnd, Number(cwnd));
  last = { cwnd, pktLost, pktRecv };
  if (iterations === ITERATIONS) {
    console.log(JSON.stringify({ shrankWithoutLoss, minCwnd }));
    session.close();
    return;
  }
  Bun.sleepSync(12);
  setImmediate(busyLoop);
}

const stream = await session.createBidirectionalStream();
stream.closed.catch(() => {});
stream.setBody(
  (async function* () {
    setImmediate(freeRun);
    while (iterations < ITERATIONS) yield chunk;
  })(),
);
