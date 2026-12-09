"use on demand";
import { type Bytes, bytesOf, isAsciiDigit } from "../../../rust/bytes.ts";
import { orNull } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { isAscii, lengthOfNumber } from "../../../rust/highway.ts";
import { parseDouble } from "../../../rust/numbers.ts";
import { type Aim, aim } from "../../../rust/pointers.ts";
import { Wide } from "../../../rust/wide.ts";
import { ch, latin1, u64 } from "dough";
import { parseWithSign as bunCoreFmtParseWithSign, subCommandFromStr } from "../../ahead.ts";
import { ThrownAddrParseError, ThrownInvalidCharacter, ThrownParseError } from "../../common/records.ts";
import { type IpAddr, ipAddrFromStr, six } from "./net/ip-addr.ts";
import type { SubCommand } from "../../runtime/cli/pm-pkg-command.ts";

export abstract class Debug {}

export abstract class Display {
  abstract fmt(a: Formatter): true | null;
}

export abstract class Write {
  abstract writeStr(a: string): true | null;
  abstract writeChar(a: u32): true | null;
  abstract writeFmt(a: string): true | null;
}

export function parseWithSign(digits: Bytes, radix: u8): Wide {
  if (radix === 10 && digits.length >= 1 && digits.length <= 9 && digits.every(x => isAsciiDigit(x))) {
    let sum: u32 = 0;
    for (const digit of digits) sum = ((Math.imul(sum, 10) >>> 0) + ((digit - ch("0")) & 255)) >>> 0;
    return new Wide(u64(sum), 0n);
  }
  return bunCoreFmtParseWithSign(digits, radix);
}

export function hexBytesFmt<LOWER extends Exact<boolean>>(self: Bytes, f: Formatter, lower: LOWER): true | null {
  const found = self.every(item => {
    let x: true | null;
    if (lower) {
      const how = Formatter.with(1761607712, 2, null);
      f.add(how.number(item.toString(16), "0x"));
      x = true;
    } else {
      const how = Formatter.with(1761607712, 2, null);
      f.add(how.number(item.toString(16).toUpperCase(), "0x"));
      x = true;
    }
    return x !== null;
  });
  return found ? true : null;
}

export function parseAscii(s: Bytes): IpAddr | null {
  "use inline";
  if (isAscii(s)) return orNull(() => ipAddrFromStr(latin1(s)), ThrownAddrParseError);
  return null;
}

export function parseAscii_Ipv6Addr(s: Bytes): Wide | null {
  if (isAscii(s)) {
    try {
      const wide = six(bytesOf(latin1(s)));
      if (wide === null) throw new ThrownAddrParseError(0);
      return wide;
    } catch (e) {
      if (!(e instanceof ThrownAddrParseError)) throw e;
      return null;
    }
  }
  return null;
}

export function parseAscii_SubCommand(s: Bytes): SubCommand | null {
  "use inline";
  if (isAscii(s)) return orNull(() => subCommandFromStr(latin1(s)), ThrownParseError);
  return null;
}

export function WTF__parseDouble(bytes: Bytes, length: usize, counted: Aim<usize> | null): number {
  "use inline";
  const to = counted!;
  aim<usize>(to, lengthOfNumber(bytes.subarray(0, length)));
  return parseDouble(bytes.subarray(0, length)) ?? 0;
}

export function fmtParseDouble(buf: Bytes): number {
  "use inline";
  const double = parseDouble(buf);
  if (double === null) throw new ThrownInvalidCharacter(true);
  return double;
}
