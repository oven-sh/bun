"use on demand";
"use among threads";
import { Buf, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiDigit, isSame } from "../../../../rust/bytes.ts";
import { USIZE_MAX } from "../../../../rust/core.ts";
import { numberFract } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, immutableCountChar, indexOfAny, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import type { Literal } from "../../literal.ts";
import { objectBool, objectBoolOr, objectNumber, objectObject, objectUsize, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces a convention of grouping digits using numeric separators. */
export class NumericSeparatorsStyle implements Value {
  constructor(
    public onlyIfContainsSeparator: boolean,
    readonly hexadecimal: NumericBaseConfig,
    readonly binary: NumericBaseConfig,
    readonly octal: NumericBaseConfig,
    readonly number: NumericBaseConfig,
    readonly fractionGroupLength: usize,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "numeric-separators-style", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().numberLiterals();
  }

  /**
   * `raw` doesn't include the `n` of a `BigInt`. `null` means the rule ignores this kind of number when it has no
   * separator.
   */
  format(this: Pinned<NumericSeparatorsStyle>, raw: Bytes): Pinned<Buf> | null {
    "use noinline";
    let prefix: Bytes;
    let digits: Bytes;
    let config: NumericBaseConfig;
    if (raw.length >= 2 && raw[0] === ch("0") && (raw[1] === ch("b") || raw[1] === ch("B"))) {
      const digits2 = cut(raw, 2);
      // `010`, which can't have separators.
      if (2 > raw.length) return null;
      prefix = cut(raw, 0, 2);
      digits = digits2;
      config = this.binary;
    } else if (raw.length >= 2 && raw[0] === ch("0") && (raw[1] === ch("x") || raw[1] === ch("X"))) {
      const digits2 = cut(raw, 2);
      if (2 > raw.length) return null;
      prefix = cut(raw, 0, 2);
      digits = digits2;
      config = this.hexadecimal;
    } else if (raw.length >= 2 && raw[0] === ch("0") && (raw[1] === ch("o") || raw[1] === ch("O"))) {
      const digits2 = cut(raw, 2);
      if (2 > raw.length) return null;
      prefix = cut(raw, 0, 2);
      digits = digits2;
      config = this.octal;
    } else {
      if (raw.length >= 1 && raw[0] === ch("0")) {
        const digits = cut(raw, 1);
        if (digits.length !== 0) {
          let found: boolean = true;
          for (const digit of digits) {
            let holds: boolean;
            switch (digit) {
              case 48:
              case 49:
              case 50:
              case 51:
              case 52:
              case 53:
              case 54:
              case 55:
                holds = true;
                break;
              default:
                holds = false;
            }
            if (!holds) {
              found = false;
              break;
            }
          }
          if (found) return null;
        }
      }
      prefix = NOTHING;
      digits = raw;
      config = this.number;
    }
    if (!containsChar(raw, ch("_")) && (config.onlyIfContainsSeparator ?? this.onlyIfContainsSeparator)) return null;
    const out = pinned(new Buf(raw.length + Math.trunc(raw.length / 2)));
    out.add(prefix);
    if (prefix.length !== 0) {
      config.addSeparators(out, digits, config.groupLength, false);
      return out;
    }
    const at = indexOfAny(raw, letters("eE"));
    let mantissa: Bytes;
    let exponent: Bytes | null;
    if (at !== null) {
      if (at > raw.length) return null;
      mantissa = cut(raw, 0, at);
      exponent = at <= raw.length ? cut(raw, at) : null;
    } else {
      mantissa = raw;
      exponent = null;
    }
    const [integerPart, decimalPart] = splitOnceChar(mantissa, ch(".")) ?? [mantissa, NOTHING];
    config.addSeparators(out, integerPart, config.groupLength, false);
    // Drops the `.` of `1.e2`, like oxlint. Keeps the `.` of `1.`, for `1..toString()`.
    if (decimalPart.length !== 0 || endsWithText(raw, ".")) {
      out.push(ch("."));
      config.addSeparators(out, decimalPart, this.fractionGroupLength, true);
    }
    if (exponent !== null && exponent.length >= 1) {
      const mark = exponent[0];
      const exponent2 = cut(exponent, 1);
      out.push(mark);
      let exponentPart: Bytes;
      if (exponent2.length >= 1 && (exponent2[0] === ch("+") || exponent2[0] === ch("-"))) {
        const sign = exponent2[0];
        const rest = cut(exponent2, 1);
        out.push(sign);
        exponentPart = rest;
      } else {
        exponentPart = exponent2;
      }
      config.addSeparators(out, exponentPart, config.groupLength, false);
    }
    return out;
  }

  static new(options: Lasting<Json[]>): NumericSeparatorsStyle {
    const options2 = optionsObject(options, 0);
    const number = objectObject(options2, "number");
    const number2 = objectNumber(number, "fractionGroupLength");
    const fractionGroupLength = number2 !== null && numberFract(+number2) === 0 ? number2 : null;
    const onlyIfContainsSeparator = objectBoolOr(options2, "onlyIfContainsSeparator", false);
    const hexadecimal = NumericBaseConfig.new(objectObject(options2, "hexadecimal"), 2, 0);
    const binary = NumericBaseConfig.new(objectObject(options2, "binary"), 4, 0);
    const octal = NumericBaseConfig.new(objectObject(options2, "octal"), 4, 0);
    const x = fractionGroupLength !== null ? objectUsize(number, "fractionGroupLength") : null;
    const fractionGroupLength2 = x ?? USIZE_MAX;
    const number3 = NumericBaseConfig.new(number, 3, 5);
    return new NumericSeparatorsStyle(onlyIfContainsSeparator, hexadecimal, binary, octal, number3, fractionGroupLength2);
  }

  onNumberLiteral(this: Pinned<NumericSeparatorsStyle>, number: Literal, cx: Pinned<Cx<Pinned<NumericSeparatorsStyle>>>): void {
    const raw = number.text();
    // Fast path: most numbers are only a few digits.
    const isShort = raw.length <= this.number.groupLength || raw.length < this.number.minimumDigits;
    if (isShort && raw.every(x => isAsciiDigit(x))) return;
    const digits = stripSuffix(raw, "n") ?? raw;
    const formatted = this.format(digits);
    if (formatted === null) return;
    if (!isSame(formatted.bytes(), digits)) {
      formatted.add(digits.length <= raw.length ? cut(raw, digits.length) : NOTHING);
      const report = pinned(cx.report(number, NUMERIC_SEPARATORS_STYLE).calledWithName());
      report.fix((fixer: File): Pinned<Fix> => fixerReplace(fixer, number, formatted)).drop();
    }
  }

  start(this: Pinned<NumericSeparatorsStyle>, given: File): true | null {
    return true;
  }
}

const NUMERIC_SEPARATORS_STYLE: Message = Message.new("", "Invalid group length in numeric value.");

class NumericBaseConfig implements Value {
  constructor(
    readonly onlyIfContainsSeparator: boolean | null,
    readonly groupLength: usize,
    readonly minimumDigits: usize,
  ) {}

  static new(options: Lasting<[Pinned<Buf>, Json][]>, groupLength: usize, minimumDigits: usize): NumericBaseConfig {
    const onlyIfContainsSeparator = objectBool(options, "onlyIfContainsSeparator");
    const key = "groupLength";
    const optionsNumber = objectNumber(options, key);
    const x = optionsNumber !== null && numberFract(+optionsNumber) === 0 ? objectUsize(options, key) : null;
    const x2 = x ?? groupLength;
    const key2 = "minimumDigits";
    const number2 = objectNumber(options, key2);
    const x3 = number2 !== null && numberFract(+number2) === 0 ? objectUsize(options, key2) : null;
    return new NumericBaseConfig(onlyIfContainsSeparator, x2, x3 ?? minimumDigits);
  }

  /** Appends `part`'s digits to `out` in groups of `length`, counted from the right unless `fromLeft`. */
  addSeparators(out: Pinned<Buf>, part: Bytes, length: usize, fromLeft: boolean): void {
    const count = part.length - immutableCountChar(part, ch("_"));
    // oxlint loops forever with a group length of 0.
    const isGrouped = length !== 0 && count >= this.minimumDigits && count > length;
    let count2 = 0;
    for (const item of part) {
      if (item === ch("_")) continue;
      const i = count2++;
      if (isGrouped && i !== 0 && (fromLeft ? i : count - i) % length === 0) out.push(ch("_"));
      out.push(item);
    }
  }
}
