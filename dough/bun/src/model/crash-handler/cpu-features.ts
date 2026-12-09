"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, startsWithText } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { fdCwd } from "../../bun-core/util.ts";
import { Split } from "../core/slice/iter.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";

const BUN_CPU_FEATURES_TABLE: Inline<Lasting<Bytes[]>, 5> = [
  letters("sse4_2"),
  letters("popcnt"),
  letters("avx"),
  letters("avx2"),
  letters("avx512f"),
];

export function bunCpuFeatures(): u8 {
  let text: Pinned<Buf>;
  try {
    text = File.readFromFd(fdCwd(), letters("/proc/cpuinfo"));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    text = new Buf();
  }
  const iterator = pinned(new Split<u8, Bytes>(text.bytes(), it => it === 10, false));
  let found: Bytes | null = null;
  for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
    if (startsWithText(next, "flags")) {
      found = next;
      break;
    }
  }
  const flags = found ?? NOTHING;
  let sum: u8 = 0;
  for (let item = 0; item < 5; item++) {
    const iterator = pinned(new Split<u8, Bytes>(flags, it => it === ch(" "), false));
    let holds: boolean = false;
    for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
      if (isSame(next, BUN_CPU_FEATURES_TABLE[item])) {
        holds = true;
        break;
      }
    }
    if (!holds) continue;
    sum |= (2 << item) & 255;
  }
  return sum;
}
