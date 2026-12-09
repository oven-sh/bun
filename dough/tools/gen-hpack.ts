// Prints the lengths of the codes of RFC 7541, appendix B, as Bun's HTTP/2 client uses them: bun tools/gen-hpack.ts
import http2 from "node:http2";
import net from "node:net";

const PAD = 40;
const sizes: number[] = [];
let done: () => void;
const server = net.createServer(socket => {
  let all = Buffer.alloc(0);
  socket.write(Buffer.of(0, 0, 0, 4, 0, 0, 0, 0, 0));
  socket.on("data", chunk => {
    all = Buffer.concat([all, chunk]);
    if (all.subarray(0, 3).toString() === "PRI") all = all.subarray(24);
    while (all.length >= 9 && all.length >= 9 + all.readUIntBE(0, 3)) {
      if (all[3] === 1) (sizes.push(all.readUIntBE(0, 3)), done());
      all = all.subarray(9 + all.readUIntBE(0, 3));
    }
  });
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const client = http2.connect(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, { maxSessionMemory: 100 });
const sizeWith = async (value: string): Promise<number> => {
  const sent = new Promise<void>(resolve => (done = resolve));
  client.request({ x: value, [http2.sensitiveHeaders]: ["x"] }).on("error", () => {});
  await sent;
  return sizes.at(-1)!;
};
await sizeWith("0");
// Eight of a byte take as many bytes as its code has bits. The zeros make the whole worth coding, and as long as to need two bytes for its length.
const zeros = "0".repeat(8 * PAD);
const without = await sizeWith(zeros);
const lengths: number[] = [];
for (let b = 0; b < 256; b++)
  lengths.push([0, 10, 13].includes(b) ? 0 : (await sizeWith("0" + String.fromCharCode(b).repeat(8) + zeros.slice(1))) - without);
// What cannot be sent fills the gaps.
[lengths[0], lengths[10], lengths[13], lengths[256]] = [13, 30, 30, 30];
if (lengths.reduce((sum, n) => sum + 2 ** -n, 0) !== 1) throw new Error("The code is not complete");
console.log(lengths.map(n => n.toString(36)).join(""));
process.exit(0);
