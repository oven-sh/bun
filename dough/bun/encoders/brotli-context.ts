// Made by tools/from-rust/bun.sh.
import { ch } from "dough";
import { pinned } from "../rust/vec.ts";
import { ContextLut, ContextMode } from "./records.ts";
import { LengthCode } from "./records-2.ts";

export function CONTEXT_LUT_ZEROS(): Pinned<ContextLut> {
  return pinned(new ContextLut(new Uint8Array(256), new Uint8Array(256)));
}

export function newContextLut(mode: ContextMode): Pinned<ContextLut> {
  const lut = CONTEXT_LUT_ZEROS();
  let i: usize = 0;
  while (i < 0x100) {
    const byte = i & 255;
    let lhs: u8;
    let lhs2: u8;
    switch (mode) {
      case ContextMode.Lsb6: {
        lhs = byte & 63;
        lhs2 = 0;
        break;
      }
      case ContextMode.Msb6: {
        lhs = byte >> 2;
        lhs2 = 0;
        break;
      }
      case ContextMode.Utf8: {
        const x2 = utf8Last(byte);
        let x: u8;
        matched2: {
          if (byte <= 32 || (byte >= 127 && byte <= 223)) {
            x = 0;
            break matched2;
          }
          if ((byte >= 48 && byte <= 57) || (byte >= 65 && byte <= 90) || byte >= 224) {
            x = 2;
            break matched2;
          }
          switch (byte) {
            case ch("a"):
            case ch("b"):
            case ch("c"):
            case ch("d"):
            case ch("e"):
            case ch("f"):
            case ch("g"):
            case ch("h"):
            case ch("i"):
            case ch("j"):
            case ch("k"):
            case ch("l"):
            case ch("m"):
            case ch("n"):
            case ch("o"):
            case ch("p"):
            case ch("q"):
            case ch("r"):
            case ch("s"):
            case ch("t"):
            case ch("u"):
            case ch("v"):
            case ch("w"):
            case ch("x"):
            case ch("y"):
            case ch("z"): {
              x = 3;
              break matched2;
            }
          }
          x = 1;
        }
        lhs = x2;
        lhs2 = x;
        break;
      }
      default: {
        lhs = (contextSigned(byte) << 3) & 255;
        lhs2 = contextSigned(byte);
        break;
      }
    }
    lut.last[i] = lhs;
    lut.secondLast[i] = lhs2;
    i++;
  }
  return lut;
}

export function utf8Last(byte: u8): u8 {
  {
    switch (byte) {
      case 9:
      case 10:
      case 13: {
        return 4;
      }
    }
    if (byte <= 31 || byte === 127) return 0;
    switch (byte) {
      case ch(" "): {
        return 8;
      }
      case ch('"'):
      case ch("'"): {
        return 16;
      }
      case ch("%"): {
        return 20;
      }
      case ch("("):
      case ch("<"):
      case ch("["):
      case ch("{"): {
        return 24;
      }
      case ch(")"):
      case ch(">"):
      case ch("]"):
      case ch("}"): {
        return 28;
      }
      case ch(","):
      case ch(":"):
      case ch(";"): {
        return 32;
      }
      case ch("."): {
        return 36;
      }
      case ch("="): {
        return 40;
      }
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"): {
        return 44;
      }
      case ch("A"):
      case ch("E"):
      case ch("I"):
      case ch("O"):
      case ch("U"): {
        return 48;
      }
    }
    switch (byte) {
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("G"):
      case ch("H"):
      case ch("I"):
      case ch("J"):
      case ch("K"):
      case ch("L"):
      case ch("M"):
      case ch("N"):
      case ch("O"):
      case ch("P"):
      case ch("Q"):
      case ch("R"):
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"):
      case ch("W"):
      case ch("X"):
      case ch("Y"):
      case ch("Z"): {
        return 52;
      }
      case ch("a"):
      case ch("e"):
      case ch("i"):
      case ch("o"):
      case ch("u"): {
        return 56;
      }
    }
    switch (byte) {
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"): {
        return 60;
      }
    }
    if (byte >= 128 && byte <= 191) return byte & 1;
    if (byte >= 192) return 2 + (byte & 1);
    return 12;
  }
}

export function contextSigned(byte: u8): u8 {
  {
    switch (byte) {
      case 0: {
        return 0;
      }
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
      case 8:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13:
      case 14:
      case 15: {
        return 1;
      }
    }
    if (byte >= 16 && byte <= 63) return 2;
    if (byte >= 64 && byte <= 127) return 3;
    if (byte >= 128 && byte <= 191) return 4;
    if (byte >= 192 && byte <= 239) return 5;
    switch (byte) {
      case 240:
      case 241:
      case 242:
      case 243:
      case 244:
      case 245:
      case 246:
      case 247:
      case 248:
      case 249:
      case 250:
      case 251:
      case 252:
      case 253:
      case 254: {
        return 6;
      }
      default: {
        return 7;
      }
    }
  }
}

export function distanceContext(copy_: LengthCode): u8 {
  if (copy_.base > 4) return 3;
  return ((copy_.base & 255) - 2) & 255;
}
