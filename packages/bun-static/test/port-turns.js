// One random scene for each process: bursts and chains of messages on two channels, among timers, immediates and closes.
// The arguments are a seed, and the step before which the engine starts.
const { receiveMessageOnPort } = require("node:worker_threads");

const [first, engineAt] = process.argv.slice(2).map(Number);
let seed = Math.imul(first + 1, 0x9e3779b1);
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 12) % n;
const pick = list => list[below(list.length)];
const reach = step => step === engineAt && new Function("/* bun:jsc */")();
reach(0);

const seen = [];
const channels = [0, 1].map(() => ({ sent: 0, got: 0, chain: 0 }));
const note = what => seen.push(`${what}:${channels.map(it => it.got).join("/")}`);
const send = channel => channel.port2.postMessage(channel.sent++);
process.on("uncaughtException", error => error === 1 || seen.push(`${error}`));
process.on("exit", () => (note("exit"), console.log(seen.join(" "))));

setImmediate(async () => {
  for (const channel of channels) {
    ({ port1: channel.port1, port2: channel.port2 } = new MessageChannel());
    channel.port1.onmessage = ({ data }) => {
      if (data !== channel.got++) seen.push("lost");
      if (channel.chain > 0) (channel.chain--, send(channel));
      if (data % 1499 === 1023) throw 1;
    };
    channel.port1.on("close", () => note("closed"));
  }
  for (let step = 1; step <= 10; step++) {
    reach(step);
    const [channel, size, kind] = [pick(channels), pick([1, 1023, 1024, 1025, 2048, 3000, 7000]), below(20)];
    if (kind < 5) for (let n = 0; n < size; n++) send(channel);
    else if (kind < 10) ((channel.chain += size - 1), send(channel));
    else if (kind === 10) channel.port2.close();
    else if (kind === 11 && receiveMessageOnPort(channel.port1)) channel.got++;
    else if (kind === 13) channel.port1.unref();
    const wait = below(3);
    if (wait === 0) (await new Promise(setImmediate), note("immediate"));
    if (wait !== 1) continue;
    const timeout = new Promise(resolve => setTimeout(resolve, 1));
    for (const end = performance.now() + 2.1; performance.now() < end;);
    (await timeout, note("timeout"));
  }
  const total = () => channels[0].got + channels[1].got;
  for (let before; before !== total();) {
    before = total();
    for (let n = 0; n < 3; n++) await new Promise(setImmediate);
  }
  for (const { port1 } of channels) port1.close();
});
