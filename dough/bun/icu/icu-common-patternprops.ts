// Made by tools/from-rust/bun.sh.

/** Returns the index after the white space at `start`. */
export function skipWhiteSpace(s: Lasting<u16[]>, start: usize): usize {
  let i: usize = start;
  for (;;) {
    const at = i;
    let holds: boolean;
    if (at < s.length) {
      const x2 = s[at];
      let x: boolean;
      switch (x2) {
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
        case 32:
        case 133:
        case 8206:
        case 8207:
        case 8232:
        case 8233: {
          x = true;
          break;
        }
        default: {
          x = false;
        }
      }
      holds = x;
    } else {
      holds = false;
    }
    if (!holds) break;
    i++;
  }
  return i;
}
