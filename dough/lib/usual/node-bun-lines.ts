import * as fs from "../node-fs.ts";
import { Buffer, TextDecoder } from "./bytes.ts";
import { $offThread } from "./timers.ts";

function more(): Buffer {
  const room = new Uint8Array(65536);
  return Buffer.$of(room.slice(0, fs.readSync(0, room, 0, room.length, null)));
}

let chunk = Buffer.alloc(0), end = -1, pending: Buffer | null = null;

/** What `for await` gets out of `console`. A loop that follows one that was left does not get the unfinished line. */
export async function* lines(): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  for (let goesOn = end >= 0; ; goesOn = false) {
    if (!goesOn) {
      const next = await $offThread(more);
      if (next.length === 0) break;
      chunk = pending === null ? next : Buffer.concat([pending, next]);
      pending = null;
    }
    let from = end + 1;
    for (end = chunk.indexOf(10, from); end >= 0; end = chunk.indexOf(10, from)) {
      yield decoder.decode(chunk.subarray(from, end));
      from = end + 1;
    }
    if (!goesOn) pending = chunk.subarray(from);
  }
  if (pending !== null) yield decoder.decode(pending);
}
