// What the plain modules that deal with terminals stand on
import { leaveTerminal, load32, store32, sys } from "dough";
import { stringWidth } from "../../bun/text/width.ts";

const atFirst = new Uint8Array(36);

export function widthOf(text: string): number {
  return stringWidth(text, false, false);
}

/** Of the input. It is negative if it has failed. */
export function setRaw(yes: boolean): number {
  if (!yes) return sys.setTerminal(0, 0x5403, atFirst);
  const result = sys.getTerminal(0, 0x5401, atFirst), wanted = atFirst.slice();
  if (result < 0) return result;
  leaveTerminal(0, atFirst);
  store32(wanted, 0, (load32(wanted, 0) & ~0o2462) >>> 0);
  store32(wanted, 4, (load32(wanted, 4) | 0o4) >>> 0);
  store32(wanted, 8, (load32(wanted, 8) | 0o60) >>> 0);
  store32(wanted, 12, (load32(wanted, 12) & ~0o100013) >>> 0);
  wanted[22] = 0;
  wanted[23] = 1;
  return sys.setTerminal(0, 0x5403, wanted);
}
