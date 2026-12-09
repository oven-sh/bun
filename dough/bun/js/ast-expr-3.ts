import { latin1 } from "dough";
import { bytesOf, isAllAscii } from "../rust/bytes.ts";
import { isSameRef } from "./base/ref.ts";
import { EBigInt } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { ExprTag, exprTagIsPrimitiveLiteral } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { exprDataAsEIdentifier } from "./ast-expr-2.ts";
import { P } from "./parser-p.ts";

const BYTES_0 = bytesOf("0");
const BYTES_1 = bytesOf("1");

export function exprDataToNumber(exprData: ExprData): number | null {
  switch (exprData.kind) {
    case ExprTag.ENull:
      return 0;
    case ExprTag.EUndefined:
      return NaN;
    case ExprTag.EString: {
      const str = exprData.value;
      if (str.next !== null) return null;
      if (!str.isUtf8()) return null;
      // +'1' => 1
      return stringToEquivalentNumberValue(str.slice8());
    }
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean: {
      const b = exprData.value;
      return b ? 1 : 0;
    }
    case ExprTag.ENumber: {
      const n = exprData.value;
      return n;
    }
    case ExprTag.EInlinedEnum: {
      const inlined = exprData.value;
      const data = inlined.value.data;
      if (data.kind === ExprTag.ENumber) {
        const num = data.value;
        return num;
      }
      if (data.kind === ExprTag.EString) {
        const str = data.value;
        if (str.next !== null) return null;
        if (!str.isUtf8()) return null;
        // +'1' => 1
        return stringToEquivalentNumberValue(str.slice8());
      }
      return null;
    }
    default:
      return null;
  }
}

export function exprDataToFiniteNumber(exprData: ExprData): number | null {
  switch (exprData.kind) {
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean: {
      const b = exprData.value;
      return b ? 1 : 0;
    }
    case ExprTag.ENumber: {
      const n = exprData.value;
      if (Number.isFinite(n)) return n;
      return null;
    }
    case ExprTag.EInlinedEnum: {
      const inlined = exprData.value;
      const data = inlined.value.data;
      if (data.kind === ExprTag.ENumber) {
        const num = data.value;
        if (Number.isFinite(num)) return num;
        return null;
      }
      return null;
    }
    default:
      return null;
  }
}

export function exprDataExtractNumericValue(exprData: ExprData): number | null {
  if (exprData.kind === ExprTag.ENumber) {
    const n = exprData.value;
    return n;
  }
  if (exprData.kind === ExprTag.EInlinedEnum) {
    const inlined = exprData.value;
    const data = inlined.value.data;
    if (data.kind === ExprTag.ENumber) {
      const num = data.value;
      return num;
    }
    return null;
  }
  return null;
}

export function exprDataExtractStringValue(data: ExprData): EString | null {
  if (data.kind === ExprTag.EString) {
    const s = data.value;
    return s;
  }
  if (data.kind === ExprTag.EInlinedEnum) {
    const inlined = data.value;
    const data2 = inlined.value.data;
    if (data2.kind === ExprTag.EString) {
      const str = data2.value;
      return str;
    }
    return null;
  }
  return null;
}

export function exprDataIsStringValue(exprData: ExprData): boolean {
  "use inline";
  if (exprData.kind === ExprTag.EString) return true;
  return false;
}

export const enum Equality {
  /** Nothing is known about the equality of the two operands. */
  Unknown,
  Equal,
  NotEqual,
  /**
   * `require.main === module` (or `!==`/`==`/`!=`, in either order); the
   * caller rewrites this to an import_meta_main node.
   */
  RequireMainAndModule,
}

function equalityFrom(equal: boolean): Equality {
  "use inline";
  if (equal) return Equality.Equal;
  return Equality.NotEqual;
}

export function exprDataEqlPLooseEql(left: ExprData, right: ExprData, p: P): Equality {
  // https://dorey.github.io/JavaScript-Equality-Table/
  switch (left.kind) {
    case ExprTag.EInlinedEnum: {
      const inlined = left.value;
      return exprDataEqlPLooseEql(inlined.value.data, right, p);
    }
    case ExprTag.ENull:
    case ExprTag.EUndefined: {
      const rightTag: ExprTag = right.kind;
      if (rightTag !== ExprTag.ENull && rightTag !== ExprTag.EUndefined && !exprTagIsPrimitiveLiteral(rightTag)) return Equality.Unknown;
      return equalityFrom(rightTag === ExprTag.ENull || rightTag === ExprTag.EUndefined);
    }
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean: {
      const l = left.value;
      switch (right.kind) {
        case ExprTag.EBoolean:
        case ExprTag.EBranchBoolean: {
          const r = right.value;
          return equalityFrom(l === r);
        }
        case ExprTag.ENumber: {
          const num = right.value;
          return equalityFrom(l ? num === 1 : num === 0);
        }
        case ExprTag.ENull:
        case ExprTag.EUndefined:
          return Equality.NotEqual;
      }
      break;
    }
    case ExprTag.ENumber: {
      const l = left.value;
      switch (right.kind) {
        case ExprTag.ENumber: {
          const r = right.value;
          return equalityFrom(l === r);
        }
        case ExprTag.EInlinedEnum: {
          const r = right.value;
          const data = r.value.data;
          if (data.kind === ExprTag.ENumber) {
            const rn = data.value;
            return equalityFrom(l === rn);
          }
          break;
        }
        case ExprTag.EBoolean:
        case ExprTag.EBranchBoolean: {
          const r = right.value;
          // "1 == true" is true
          // "0 == false" is true
          return equalityFrom(r ? l === 1 : l === 0);
        }
        case ExprTag.ENull:
        case ExprTag.EUndefined:
          // "(not null or undefined) == undefined" is false
          return Equality.NotEqual;
      }
      break;
    }
    case ExprTag.EBigInt: {
      const l = left.value;
      if (right.kind === ExprTag.EBigInt) {
        const r = right.value;
        const equal = EBigInt.checkEquality(l.value, r.value);
        if (equal !== null) return equalityFrom(equal);
        return Equality.Unknown;
      }
      if (right.kind === ExprTag.ENull || right.kind === ExprTag.EUndefined) return Equality.NotEqual;
      return Equality.Unknown;
    }
    case ExprTag.EString: {
      const l = left.value;
      // `StoreRef<EString>` is a Copy pointer; rebind mutably so
      // `DerefMut` gives `&mut EString` for in-place rope flattening.
      let l2: EString = l;
      switch (right.kind) {
        case ExprTag.EString: {
          const r = right.value;
          let r2: EString = r;
          r2.resolveRopeIfNeeded();
          l2.resolveRopeIfNeeded();
          return equalityFrom(r2.eqlString(l2));
        }
        case ExprTag.EInlinedEnum: {
          const inlined = right.value;
          const data = inlined.value.data;
          if (data.kind === ExprTag.EString) {
            const r = data.value;
            let r2: EString = r;
            r2.resolveRopeIfNeeded();
            l2.resolveRopeIfNeeded();
            return equalityFrom(r2.eqlString(l2));
          }
          break;
        }
        case ExprTag.ENull:
        case ExprTag.EUndefined:
          return Equality.NotEqual;
        case ExprTag.ENumber: {
          const r = right.value;
          l2.resolveRopeIfNeeded();
          if (r === 0 && (l2.isBlank() || l2.eqlComptime(BYTES_0))) return Equality.Equal;
          if (r === 1 && l2.eqlComptime(BYTES_1)) return Equality.Equal;
          // the string could still equal 0 or 1 but it could be hex, binary, octal, ...
          return Equality.Unknown;
        }
      }
      break;
    }
    default:
      if (right.kind === ExprTag.ERequireMain) {
        const id = exprDataAsEIdentifier(left);
        if (id !== null) if (isSameRef(id, p.moduleRef)) return Equality.RequireMainAndModule;
      }
  }
  return Equality.Unknown;
}

export function exprDataEqlPStrictEql(left: ExprData, right: ExprData, p: P): Equality {
  // https://dorey.github.io/JavaScript-Equality-Table/
  switch (left.kind) {
    case ExprTag.EInlinedEnum: {
      const inlined = left.value;
      return exprDataEqlPStrictEql(inlined.value.data, right, p);
    }
    case ExprTag.ENull:
    case ExprTag.EUndefined: {
      const rightTag: ExprTag = right.kind;
      if (rightTag !== ExprTag.ENull && rightTag !== ExprTag.EUndefined && !exprTagIsPrimitiveLiteral(rightTag)) return Equality.Unknown;
      return equalityFrom(rightTag === left.kind);
    }
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean: {
      const l = left.value;
      switch (right.kind) {
        case ExprTag.EBoolean:
        case ExprTag.EBranchBoolean: {
          const r = right.value;
          return equalityFrom(l === r);
        }
        case ExprTag.ENumber: {
          const num = right.value;
          // "true === 1" is false
          // "false === 0" is false
          return Equality.NotEqual;
        }
        case ExprTag.ENull:
        case ExprTag.EUndefined:
          return Equality.NotEqual;
      }
      break;
    }
    case ExprTag.ENumber: {
      const l = left.value;
      switch (right.kind) {
        case ExprTag.ENumber: {
          const r = right.value;
          return equalityFrom(l === r);
        }
        case ExprTag.EInlinedEnum: {
          const r = right.value;
          const data = r.value.data;
          if (data.kind === ExprTag.ENumber) {
            const rn = data.value;
            return equalityFrom(l === rn);
          }
          break;
        }
        case ExprTag.EBoolean:
        case ExprTag.EBranchBoolean: {
          const r = right.value;
          // "1 === true" is false
          // "0 === false" is false
          return Equality.NotEqual;
        }
        case ExprTag.ENull:
        case ExprTag.EUndefined:
          // "(not null or undefined) == undefined" is false
          return Equality.NotEqual;
      }
      break;
    }
    case ExprTag.EBigInt: {
      const l = left.value;
      if (right.kind === ExprTag.EBigInt) {
        const r = right.value;
        const equal = EBigInt.checkEquality(l.value, r.value);
        if (equal !== null) return equalityFrom(equal);
        return Equality.Unknown;
      }
      if (right.kind === ExprTag.ENull || right.kind === ExprTag.EUndefined) return Equality.NotEqual;
      return Equality.Unknown;
    }
    case ExprTag.EString: {
      const l = left.value;
      // `StoreRef<EString>` is a Copy pointer; rebind mutably so
      // `DerefMut` gives `&mut EString` for in-place rope flattening.
      let l2: EString = l;
      switch (right.kind) {
        case ExprTag.EString: {
          const r = right.value;
          let r2: EString = r;
          r2.resolveRopeIfNeeded();
          l2.resolveRopeIfNeeded();
          return equalityFrom(r2.eqlString(l2));
        }
        case ExprTag.EInlinedEnum: {
          const inlined = right.value;
          const data = inlined.value.data;
          if (data.kind === ExprTag.EString) {
            const r = data.value;
            let r2: EString = r;
            r2.resolveRopeIfNeeded();
            l2.resolveRopeIfNeeded();
            return equalityFrom(r2.eqlString(l2));
          }
          break;
        }
        case ExprTag.ENull:
        case ExprTag.EUndefined:
          return Equality.NotEqual;
        case ExprTag.ENumber: {
          const r = right.value;
          return Equality.NotEqual;
        }
      }
      break;
    }
    default:
      if (right.kind === ExprTag.ERequireMain) {
        const id = exprDataAsEIdentifier(left);
        if (id !== null) if (isSameRef(id, p.moduleRef)) return Equality.RequireMainAndModule;
      }
  }
  return Equality.Unknown;
}

/** `Number(str)`. */
function stringToEquivalentNumberValue(str: Uint8Array): number {
  // +"" -> 0
  if (str.length === 0) return 0;
  if (!isAllAscii(str)) return NaN;
  return Number(latin1(str));
}
