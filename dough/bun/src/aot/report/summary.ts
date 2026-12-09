"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { writeParts } from "./format.ts";
import type { AotOptions } from "../../options-types/aot-options.ts";

/** `--aot-harden` is a public flag, so the words that it stands for are not listed. */
function writeDeveloperWords(options: Pinned<AotOptions>, out: Pinned<Buf>): void {
  const all = options.optionWords.all();
  const vec = pinned(new Vec<Bytes>());
  for (const item of all) {
    if (!!options.hardeningWords.all().some(other => isSame(other, item))) continue;
    vec.push(item);
  }
  const words = vec.all();
  if (words.length === 0) return;
  out.addText("Built with developer options:");
  for (const word of words) writeParts(out, [letters(" --aot-"), word]);
  out.push(10);
}

/** For the logs of `Bun.build()`. */
export function writeDeveloperOptions(options: Pinned<AotOptions>, out: Pinned<Buf>): void {
  if (options.hardeningNames.length !== 0) {
    const names = pinned(new Buf());
    let isFirst = true;
    for (const hardeningName of options.hardeningNames.all()) {
      if (!isFirst) names.addShort(0x202cn, 2);
      isFirst = false;
      names.add(hardeningName);
    }
    writeParts(out, [letters("Hardened with "), names.bytes(), letters("\n")]);
  }
  writeDeveloperWords(options, out);
}
