// Made by tools/from-rust/cc.sh.
import { ch, latin1 } from "dough";
import { bytesOf, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { indexOfChar, memmem, oneByte, utf8Of } from "../rust/buf.ts";
import { positionFrom } from "../rust/lists.ts";
import { log32 } from "../rust/integers.ts";
import { Arch, Arm64Shape } from "./records.ts";
import { IntrinsicArm64Operand, Last } from "./records-4.ts";
import { Row } from "./records-5.ts";
import { BYTES_24_3E } from "./literals.ts";
import { BYTES_SUPF, BYTES_U_2, BYTES_V, BYTES__HIGH, BYTES__LANE, BYTES__N } from "./literals-2.ts";
import { EXPAND_TABLE, INTRINSIC_ARM64_TABLE, IN_C_TABLE, NAMED_TABLE } from "./tables.ts";
import { indexFind, replaced, splitAtChar } from "./intrinsic.ts";

export function arm64LetterFor(size: u32): u32 {
  return "bhsdq".charCodeAt(log32(size));
}

export function intrinsicArm64OperandScalar(class_: u8, size: u32): IntrinsicArm64Operand {
  return new IntrinsicArm64Operand(class_, size, 0, 0);
}

export function intrinsicArm64OperandNamed(token: Bytes): IntrinsicArm64Operand | null {
  let class_: u8;
  let bits: Bytes;
  if (isText(token, "bf16")) {
    class_ = ch("b");
    bits = token.subarray(2);
  } else if (token.length >= 1 && (token[0] === ch("s") || token[0] === ch("u") || token[0] === ch("p") || token[0] === ch("f"))) {
    const class2 = token[0];
    const bits2: Bytes = token.subarray(1);
    class_ = class2;
    bits = bits2;
  } else {
    return null;
  }
  const x: usize | null = positionFrom(0, 5, i => isSame(NAMED_TABLE[i], bits));
  if (x === null) return null;
  const size = (1 << x) >>> 0;
  const exists = (class_ !== ch("f") || size > 1) && (class_ === ch("p") || size < 16);
  return exists ? intrinsicArm64OperandScalar(class_, size) : null;
}

export function intrinsicArm64OperandIsInteger(intrinsicArm64Operand: IntrinsicArm64Operand): boolean {
  return !(intrinsicArm64Operand.class_ === 102 || intrinsicArm64Operand.class_ === 98);
}

export function intrinsicArm64OperandLanes(intrinsicArm64Operand: IntrinsicArm64Operand): u32 {
  return Math.max(0 + Math.trunc(intrinsicArm64Operand.bytes / intrinsicArm64Operand.size), 1);
}

export function intrinsicArm64OperandArrangement(intrinsicArm64Operand: IntrinsicArm64Operand): string {
  return `${intrinsicArm64OperandLanes(intrinsicArm64Operand)}${utf8Of(arm64LetterFor(intrinsicArm64Operand.size))}`;
}

export function intrinsicArm64OperandInC(intrinsicArm64Operand: IntrinsicArm64Operand, target: Arch): string {
  const bits = intrinsicArm64Operand.size * 8;
  const lanes = intrinsicArm64OperandLanes(intrinsicArm64Operand);
  if (intrinsicArm64Operand.count !== 0) {
    const at = indexOfChar(BYTES_SUPF, intrinsicArm64Operand.class_) ?? 4;
    const name = IN_C_TABLE[at];
    return `${name}${bits}x${lanes}x${intrinsicArm64Operand.count}_t`;
  }
  const of64Bits = "long";
  const integer: string = ["char", "short", "int", of64Bits, "__int128"][log32(intrinsicArm64Operand.size)];
  const element =
    intrinsicArm64Operand.class_ === ch("*")
      ? "void*"
      : intrinsicArm64Operand.class_ === ch("_")
        ? "void"
        : intrinsicArm64Operand.class_ === ch("b")
          ? "__bf16"
          : intrinsicArm64Operand.class_ === ch("f") && intrinsicArm64Operand.size === 2
            ? "__fp16"
            : intrinsicArm64Operand.class_ === ch("f") && intrinsicArm64Operand.size === 4
              ? "float"
              : intrinsicArm64Operand.class_ === ch("f")
                ? "double"
                : intrinsicArm64Operand.class_ === ch("s")
                  ? `signed ${integer}`
                  : `unsigned ${integer}`;
  if (intrinsicArm64Operand.bytes === 0) return element;
  const bytes = intrinsicArm64Operand.bytes;
  return `${element} __attribute__((__vector_size__(${bytes})))`;
}

/** `register` is what follows the percent sign. */
export function intrinsicArm64OperandInText(intrinsicArm64Operand: IntrinsicArm64Operand, register: u32, mark: u8 | null): string {
  const letter = arm64LetterFor(intrinsicArm64Operand.size);
  if (mark !== null && mark === ch("B")) {
    return `%${utf8Of(register)}.${Math.max(intrinsicArm64Operand.bytes, 8)}b`;
  }
  if (mark !== null && mark === ch("H")) {
    return `%${utf8Of(register)}.${0 + Math.trunc(intrinsicArm64OperandLanes(intrinsicArm64Operand) / 2)}${utf8Of(letter)}`;
  }
  if (mark !== null && mark === ch("E")) {
    return `%${utf8Of(register)}.${utf8Of(letter)}`;
  }
  if (mark === null && intrinsicArm64OperandLanes(intrinsicArm64Operand) === 1) {
    return `%${utf8Of(letter)}${utf8Of(register)}`;
  }
  return `%${utf8Of(register)}.${intrinsicArm64OperandArrangement(intrinsicArm64Operand)}`;
}

export function arm64ShapeOperand(arm64Shape: Arm64Shape, it: Bytes): IntrinsicArm64Operand | null {
  const first = arm64Shape.first;
  const last = arm64Shape.last;
  const width = arm64Shape.width;
  let class_: u8;
  let size: u32;
  let bytes: u32;
  const x = it[0];
  switch (x) {
    case ch("v"): {
      class_ = last.class_;
      size = last.size;
      bytes = width;
      break;
    }
    case ch("d"): {
      class_ = last.class_;
      size = last.size;
      bytes = 8;
      break;
    }
    case ch("q"): {
      class_ = last.class_;
      size = last.size;
      bytes = 16;
      break;
    }
    case ch("x"): {
      class_ = last.class_;
      size = last.size;
      bytes = arm64Shape.widthForLane;
      break;
    }
    case ch("u"): {
      class_ = ch("u");
      size = last.size;
      bytes = width;
      break;
    }
    case ch("i"): {
      class_ = ch("s");
      size = last.size;
      bytes = width;
      break;
    }
    case ch("w"): {
      class_ = last.class_;
      size = last.size * 2;
      bytes = 16;
      break;
    }
    case ch("W"): {
      class_ = last.class_;
      size = last.size * 2;
      bytes = width;
      break;
    }
    case ch("n"): {
      class_ = last.class_;
      size = 0 + Math.trunc(last.size / 2);
      bytes = 8;
      break;
    }
    case ch("m"): {
      class_ = ch("u");
      size = 0 + Math.trunc(last.size / 2);
      bytes = 8;
      break;
    }
    case ch("r"): {
      class_ = first.class_;
      size = first.size;
      bytes = width;
      break;
    }
    case ch("s"): {
      class_ = first.class_;
      size = first.size;
      bytes = 8;
      break;
    }
    case ch("R"): {
      class_ = first.class_;
      size = first.size;
      bytes = 16;
      break;
    }
    case ch("c"): {
      class_ = last.class_;
      size = 1;
      bytes = width;
      break;
    }
    case ch("y"): {
      class_ = ch("u");
      size = 1;
      bytes = width;
      break;
    }
    case ch("z"): {
      class_ = ch("s");
      size = 1;
      bytes = width;
      break;
    }
    case ch("b"): {
      class_ = ch("b");
      size = 2;
      bytes = width;
      break;
    }
    case ch("f"): {
      class_ = ch("f");
      size = 4;
      bytes = width;
      break;
    }
    case ch("e"): {
      class_ = last.class_;
      size = last.size;
      bytes = 0;
      break;
    }
    case ch("E"): {
      class_ = last.class_;
      size = last.size * 2;
      bytes = 0;
      break;
    }
    case ch("p"): {
      class_ = ch("*");
      size = 8;
      bytes = 0;
      break;
    }
    case ch("l"): {
      class_ = ch("s");
      size = 4;
      bytes = 0;
      break;
    }
    case ch("L"): {
      class_ = ch("u");
      size = 4;
      bytes = 0;
      break;
    }
    case ch("Q"): {
      class_ = ch("u");
      size = 8;
      bytes = 0;
      break;
    }
    case ch("o"): {
      class_ = ch("p");
      size = 16;
      bytes = 0;
      break;
    }
    case ch("F"): {
      class_ = ch("f");
      size = 4;
      bytes = 0;
      break;
    }
    case ch("G"): {
      class_ = ch("f");
      size = 8;
      bytes = 0;
      break;
    }
    default: {
      class_ = ch("_");
      size = 1;
      bytes = 0;
    }
  }
  const exists = size >= 1 && size <= 16 && (class_ !== ch("f") || (size >= 2 && size <= 8));
  let x2: IntrinsicArm64Operand | null;
  if (exists) {
    const x5 = arm64Shape.isScalar || size === 16 ? 0 : bytes;
    const x4 = it.subarray(1);
    let x3: u32;
    if (x4.length === 1 && x4[0] === ch("#")) {
      x3 = arm64Shape.count;
    } else if (x4.length === 1) {
      const digit = x4[0];
      x3 = digit - ch("0");
    } else {
      x3 = 0;
    }
    x2 = new IntrinsicArm64Operand(class_, size, x5, x3);
  } else {
    x2 = null;
  }
  return x2;
}

/** What is between `$<` and `$>` comes once for each vector of a structure, with its number for `?`, and six more for `!`. */
export function arm64ShapeExpand(arm64Shape: Arm64Shape, text: Bytes, result: IntrinsicArm64Operand, target: Arch): string | null {
  let all: string = "";
  let rest: Bytes = text;
  const x: IntrinsicArm64Operand | null = arm64ShapeOperand(arm64Shape, BYTES_V);
  if (x === null) return null;
  const q = (width: u32): string => EXPAND_TABLE[0 + Math.trunc(width / 16)];
  for (;;) {
    const x2: [Bytes, Bytes | null] = splitAtChar(rest, ch("$"));
    if (!(x2[1] !== null)) break;
    const ahead: Bytes = x2[0];
    const behind: Bytes = x2[1];
    all += latin1(ahead);
    if (!(1 <= behind.length)) return null;
    rest = behind.subarray(1);
    const x4 = behind[0];
    let x3: string;
    switch (x4) {
      case ch("q"): {
        x3 = q(arm64Shape.width);
        break;
      }
      case ch("L"): {
        x3 = q(arm64Shape.widthForLane);
        break;
      }
      case ch("t"): {
        x3 = latin1(arm64Shape.token);
        break;
      }
      case ch("s"): {
        x3 = String(arm64Shape.last.size);
        break;
      }
      case ch("n"): {
        x3 = String(arm64Shape.last.size * 8);
        break;
      }
      case ch("#"): {
        x3 = String(arm64Shape.count);
        break;
      }
      case ch("A"): {
        x3 = intrinsicArm64OperandArrangement(x);
        break;
      }
      case ch("E"): {
        x3 = utf8Of(arm64LetterFor(x.size));
        break;
      }
      case ch("T"): {
        x3 = intrinsicArm64OperandInC(result, target);
        break;
      }
      case ch("V"): {
        x3 = intrinsicArm64OperandInC(x, target);
        break;
      }
      case ch("U"): {
        const x5: IntrinsicArm64Operand | null = arm64ShapeOperand(arm64Shape, BYTES_U_2);
        if (x5 === null) return null;
        x3 = intrinsicArm64OperandInC(x5, target);
        break;
      }
      default: {
        const x5: usize | null = memmem(rest, BYTES_24_3E);
        if (x5 === null) return null;
        const each = rest.subarray(0, x5);
        const behind2 = rest.subarray(x5);
        const each2 = each;
        const behind3 = behind2;
        rest = behind3.subarray(2);
        const x6: string | null = arm64ShapeExpand(arm64Shape, each2, result, target);
        if (x6 === null) return null;
        const end = arm64Shape.count & 255;
        const all2: Gc<string[]> = [];
        for (let i = 0; i < end; i++) {
          const it = replaced(bytesOf(x6), ch("?"), oneByte(ch("0") + i));
          all2.push(latin1(replaced(it.bytes(), ch("!"), oneByte(ch("6") + i)).bytes()));
        }
        x3 = all2.join(",");
      }
    }
    all += x3;
  }
  return all + latin1(rest);
}

export function without(key: Bytes, word: Bytes): Buf | null {
  const x: usize | null = memmem(key, word);
  if (x === null) return null;
  return concat(key.subarray(0, x), key.subarray(x + word.length));
}

export function arm64Find(index: u32[], key: Bytes, holds: (a: u8) => boolean): [Row, Last, boolean] | null {
  const shorter: [[Bytes, Last], [Bytes, Last]] = [
    [BYTES__LANE, Last.Lane],
    [BYTES__N, Last.Scalar],
  ];
  const all2: [Buf, Last][] = [[Buf.of(key), Last.AsItIs]];
  const all3: Gc<[Buf, Last][]> = [];
  for (const item of all2) {
    all3.push(item);
  }
  for (const item of [shorter[0], shorter[1]] as const) {
    const f = (it: [Bytes, Last]): [Buf, Last] | null => {
      const x: Buf | null = without(key, it[0]);
      if (x === null) return null;
      return [x, it[1]];
    };
    const item2: [Buf, Last] | null = f(item);
    if (item2 === null) continue;
    all3.push(item2);
  }
  const all4 = all3;
  let found: [Row, Last, boolean] | null = null;
  for (const item of all4) {
    const key2 = item[0];
    const last = item[1];
    const x: Row | null = indexFind(index, INTRINSIC_ARM64_TABLE, key2.bytes(), holds);
    const asItIs: [Row, Last, boolean] | null = x !== null ? [x, last, false] : null;
    let x2: [Row, Last, boolean] | null;
    if (asItIs !== null) {
      x2 = asItIs;
    } else {
      const f = (): [Row, Last, boolean] | null => {
        const x3: Buf | null = without(key2.bytes(), BYTES__HIGH);
        if (x3 === null) return null;
        const x4: Row | null = indexFind(index, INTRINSIC_ARM64_TABLE, x3.bytes(), holds);
        if (x4 === null) return null;
        return [x4, last, true];
      };
      x2 = f();
    }
    if (x2 !== null) {
      found = x2;
      break;
    }
  }
  return found;
}
