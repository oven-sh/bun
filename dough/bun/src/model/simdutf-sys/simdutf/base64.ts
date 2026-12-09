"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { base64DecodeGroups, base64DecodeLoosely } from "../../../../rust/highway.ts";
import { ch } from "dough";
import { OTHER } from "../simdutf.ts";
import { SIMDUTFResult, STATUS_SUCCESS } from "../../../simdutf-sys/simdutf.ts";

export function decodeLenient(input: Bytes, output: Bytes): SIMDUTFResult {
  return new SIMDUTFResult(STATUS_SUCCESS, base64DecodeLoosely(input, output));
}

export function decode(input: Bytes, output: Bytes, isUrlsafe: boolean): SIMDUTFResult {
  const groups = base64DecodeGroups(input, output, isUrlsafe);
  const count = 3 * groups;
  let bits: u32 = 0;
  let digits: i32 = 0;
  let pads: i32 = 0;
  let count2: usize = count;
  const from = 4 * groups;
  const end = input.length;
  for (let at = from; at < end; at++) {
    const c = input[at];
    let digit: u8;
    matched: {
      switch (c) {
        case ch(" "):
        case 9:
        case 10:
        case 13:
        case 12:
          continue;
        case ch("="):
          if (pads < 2) {
            pads = (pads + 1) | 0;
            continue;
          }
          break;
        case ch("A"):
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
        case ch("Z"):
          digit = (c - ch("A")) & 255;
          break matched;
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
        case ch("z"):
          digit = (((c - ch("a")) & 255) + 26) & 255;
          break matched;
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
          digit = (((c - ch("0")) & 255) + 52) & 255;
          break matched;
      }
      if (c === (isUrlsafe ? ch("-") : ch("+"))) {
        digit = 62;
        break matched;
      }
      if (c === (isUrlsafe ? ch("_") : ch("/"))) {
        digit = 63;
        break matched;
      }
      digit = 64;
    }
    digits = (digits + 1) | 0;
    if (digit === 64 || pads > 0 || (0 + (digits % 4) !== 1 && count2 === output.length)) return new SIMDUTFResult(OTHER, at);
    bits = ((bits << 6) | digit) >>> 0;
    if (0 + (digits % 4) !== 1) {
      output[count2] = (bits >>> (Math.imul(2, (3 - (0 + (((digits - 1) | 0) % 4))) | 0) | 0)) & 255;
      count2++;
    }
  }
  const isWhole = 0 + (digits % 4) !== 1 && (pads === 0 || 0 + (((digits + pads) | 0) % 4) === 0);
  return new SIMDUTFResult(isWhole ? STATUS_SUCCESS : OTHER, count2);
}
