// Texts that are just too long. None of them takes any memory.
import { StringDecoder } from "node:string_decoder";

async function attempt(make) {
  try {
    console.log((await make()).length);
  } catch (error) {
    console.log(error.name, error.code === "ERR_STRING_TOO_LONG" ? error.message : error.message.slice(0, 13));
  }
}
const forBase64 = Buffer.alloc(3 * 2 ** 29 - process.argv.length + 2);
const forHex = forBase64.subarray(0, 2 ** 30);
await attempt(() => forHex.hexSlice());
await attempt(() => forHex.toString("hex"));
await attempt(() => forHex.toHex());
await attempt(() => new StringDecoder("hex").write(forHex));
await attempt(() => forBase64.toString("base64"));
await attempt(() => forBase64.toString("base64url"));
await attempt(() => forBase64.toBase64());

const megabyte = "x".repeat(2 ** 20);
const chunks = ["€", ...Array(2047).fill(megabyte), megabyte.slice(13)];
await attempt(() => chunks.join(""));
await attempt(() => "€".repeat(2 ** 31 - 12));
const start = controller => (chunks.forEach(chunk => controller.enqueue(chunk)), controller.close());
await attempt(() => Bun.readableStreamToText(new ReadableStream({ start })));
