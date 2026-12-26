// Also with inference.
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { parse } from "node:url";
import { parseArgs } from "node:util";
import { checkpoint, log } from "../system/common.js";

for (const [encoding, ...chunks] of [
  ["utf8", "f0", "9f", "9880"],
  ["utf8", "f0", "9fe2"],
  ["utf8", "efbb", "bf41"],
  ["base64", "fb", "ff", "fe01"],
  ["base64URL", "fb", "ff", "fe01"],
  ["ucs-2", "41", "003dd8", "00", "de"],
]) {
  const decoder = new StringDecoder(encoding);
  for (const chunk of chunks)
    log(
      decoder.write(Buffer.from(chunk, "hex")),
      decoder.lastNeed,
      decoder.lastTotal,
      decoder.lastChar.toString("hex"),
    );
}
for (const chunk of [undefined, "a", new ArrayBuffer(1), new Uint16Array([0xe241])])
  try {
    log(new StringDecoder().end(chunk));
  } catch (error) {
    log(error.message);
  }
const heir = StringDecoder.call(Object.create(StringDecoder.prototype), "hex");
log(Object.keys(heir), heir.encoding, heir.write(Buffer.from("a")));
checkpoint();
const noisy = text => Object.assign(new String(text), { toString: () => (log(text), text) });
log(path.resolve(noisy("a"), noisy("/b"), noisy("c")));

process.argv = ["bun", "--a", "--b"];
process.execArgv = ["-e"];
log(parseArgs({ strict: false }).values);

process.noDeprecation = true;
log(parse("http://é\x01a_b.c\x02/").hostname);

log(new Buffer().length, new (class extends Buffer {})().length);
for (const source of [{ length: 1, 0: 4 }, [1], new Number(1), { type: "Buffer", data: [1] }])
  log(Buffer.from(Object.assign(source, { valueOf: () => "text" })));
