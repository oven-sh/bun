// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { listed } from "../rust/buf.ts";
import { nextMultipleOf } from "../rust/integers.ts";
import { reversed } from "../rust/formatting.ts";
import { METHOD_AND_WINDOW } from "./constants.ts";

export function zlibHeader(cpu: D, level: u8): Bytes {
  let effort: u16;
  matched: {
    if (level < 2) {
      effort = 0;
      break matched;
    }
    switch (level) {
      case 2:
      case 3:
      case 4:
      case 5: {
        effort = 1;
        break matched;
      }
      case 6:
      case 7: {
        effort = 2;
        break matched;
      }
    }
    effort = 3;
  }
  const header = (METHOD_AND_WINDOW << 8) | (effort << 6);
  const x = nextMultipleOf(header, 31);
  return reversed(listed([(x >>> 0) & 255, (x >>> 8) & 255]));
}
