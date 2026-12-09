"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { ch } from "dough";
import { isOnCharBoundary } from "../../bun-core/string/immutable.ts";
import type { CoreString } from "../../bun-core/string/index.ts";

export const MAX_COPY_DATA_LENGTH: usize = 0x3ffffffe - 4;
const MAX_COPY_FAIL_LENGTH: usize = 10000 - 4 - 1;

export function copyFailMessage(message: Bytes): Bytes {
  let end: usize = Math.min(message.length, MAX_COPY_FAIL_LENGTH);
  while (!isOnCharBoundary(message, end)) end--;
  return message.subarray(0, end);
}

/**
 * Whether the first keyword is COPY. Whitespace and comments are the server's: `--` ends with the
 * line, `/*` nests. It drops an empty statement, from a Parse too.
 */
export function startsWithCopy(text: CoreString): boolean {
  const length = text.getLength();
  const at = (i: usize): u16 => {
    if (i < length) return text.charAt(i);
    return 0;
  };
  const is = (i: usize, c: u8): boolean => at(i) === c;
  let i: usize = 0;
  for (;;) {
    const x = at(i);
    let holds: boolean;
    switch (x) {
      case 9:
      case 10:
      case 11:
      case 12:
      case 13:
      case 32:
      case 59:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds) {
      i++;
    } else if (is(i, ch("-")) && is(i + 1, ch("-"))) {
      while (i < length && !is(i, 10) && !is(i, 13)) i++;
    } else if (is(i, ch("/")) && is(i + 1, ch("*"))) {
      let depth: i32 = 0;
      for (;;) {
        if (i >= length) return false;
        if (is(i, ch("/")) && is(i + 1, ch("*"))) {
          depth = (depth + 1) | 0;
          i += 2;
        } else if (is(i, ch("*")) && is(i + 1, ch("/"))) {
          depth = (depth - 1) | 0;
          i += 2;
          if (depth === 0) break;
        } else {
          i++;
        }
      }
    } else {
      break;
    }
  }
  const after = at(i + 4);
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, 4]);
  const from = ref.value[0];
  const end = ref.value[1];
  if (!allFrom(from, end, i2 => (at(i + i2) | 32) === "copy".charCodeAt(i2))) return false;
  let holds = after >= 128;
  if (!holds) {
    switch (after & 255) {
      case 97:
      case 98:
      case 99:
      case 100:
      case 101:
      case 102:
      case 103:
      case 104:
      case 105:
      case 106:
      case 107:
      case 108:
      case 109:
      case 110:
      case 111:
      case 112:
      case 113:
      case 114:
      case 115:
      case 116:
      case 117:
      case 118:
      case 119:
      case 120:
      case 121:
      case 122:
      case 65:
      case 66:
      case 67:
      case 68:
      case 69:
      case 70:
      case 71:
      case 72:
      case 73:
      case 74:
      case 75:
      case 76:
      case 77:
      case 78:
      case 79:
      case 80:
      case 81:
      case 82:
      case 83:
      case 84:
      case 85:
      case 86:
      case 87:
      case 88:
      case 89:
      case 90:
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
      case 95:
      case 36:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return !holds;
}
