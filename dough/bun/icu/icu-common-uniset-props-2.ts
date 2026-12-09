// Made by tools/from-rust/bun.sh.
import { ch } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { orderOfBytes, zeros } from "../rust/buf.ts";
import { Vec, pinned, vecCopied } from "../rust/vec.ts";
import { i32OfFloat } from "../rust/integers.ts";
import { numberFract } from "../rust/formatting.ts";
import { Records } from "../rust/records.ts";
import {
  UCHAR_AGE,
  UCHAR_CANONICAL_COMBINING_CLASS,
  UCHAR_GENERAL_CATEGORY,
  UCHAR_GENERAL_CATEGORY_MASK,
  UCHAR_IDENTIFIER_TYPE,
  UCHAR_LEAD_CANONICAL_COMBINING_CLASS,
  UCHAR_NAME,
  UCHAR_NUMERIC_VALUE,
} from "./constants-2.ts";
import {
  UCHAR_SCRIPT,
  UCHAR_SCRIPT_EXTENSIONS,
  UCHAR_TRAIL_CANONICAL_COMBINING_CLASS,
  UNISET_PROPS_MAX_DEPTH,
  U_ETHER,
  U_ILLEGAL_ARGUMENT_ERROR,
} from "./constants-3.ts";
import { Lexer } from "./records-5.ts";
import { RuleCharacterIterator, SeparationRuleKind, SetFrame } from "./records-9.ts";
import { UnicodeSet } from "./records-10.ts";
import { ThrownUErrorCode, UnisetPropsTokenKind } from "./records-11.ts";
import { PROPS_TRIE } from "./tables-6.ts";
import { uversionParse } from "./icu-common-uversion.ts";
import { skipWhiteSpace } from "./icu-common-patternprops.ts";
import { unicodeSetAddRange, unicodeSetCombine } from "./icu-common-uniset.ts";
import { binaryPropertySet, setByFilter } from "./icu-common-characterproperties.ts";
import { propnameFindName, uGetPropertyValueEnum } from "./icu-common-propname.ts";
import { uHasIdType, upropsUGetIntPropertyValue } from "./icu-common-uprops-2.ts";
import { lexerAdvance, lexerLookahead2, nextToken } from "./icu-common-uniset-props.ts";
import { unisetPropsStrtod } from "./icu-common-uniset-props-3.ts";
import { uCharFromName } from "./icu-common-unames-2.ts";
import { uCharAge, uGetNumericValue, ucharGet16, uscriptHasScript } from "./icu-common-uchar.ts";
import { deferOom_VecU32 } from "./icu-common-memory.ts";

export function lexerParseUnicodeSet(lexer: Pinned<Lexer>): Pinned<UnicodeSet> | null {
  const set: Pinned<UnicodeSet> | null = lexerAcceptSetToken(lexer);
  if (set !== null) return set;
  const x: Pinned<SetFrame> | null = lexerOpenSet(lexer);
  if (x === null) return null;
  const stack = pinned(new Records<SetFrame>());
  let frame: Pinned<SetFrame> = x as Pinned<SetFrame>;
  let isAfterSet: boolean = false as boolean;
  for (;;) {
    let holds: boolean = isAfterSet && lexerAcceptOperation(lexer, frame);
    if (!holds) {
      const x2: boolean | null = lexerParseContent(lexer, frame);
      if (x2 === null) return null;
      holds = x2;
    }
    const isSetNext = holds;
    let set2: Pinned<UnicodeSet>;
    if (!isSetNext) {
      if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
      const x3 = lexer.ahead!.token;
      let x2: boolean;
      done2: {
        if (x3 !== null && x3.kind === UnisetPropsTokenKind.Operator) {
          const c = x3.value;
          if (c === ch("]")) {
            x2 = true;
            break done2;
          }
        }
        x2 = false;
      }
      if (x2) lexerAdvance(lexer);
      if (!x2) return null;
      const enclosing: Pinned<SetFrame> | null = stack.length > 0 ? pinned(stack.pop()) : null;
      if (enclosing !== null) {
        const old = frame;
        frame = enclosing as Pinned<SetFrame>;
        if (old.isComplement)
          unicodeSetCombine(old.result, pinned(new UnicodeSet(new Vec<u32>(), null)), (a: boolean, given: boolean): boolean => !a);
        set2 = old.result;
      } else {
        const self = frame;
        if (self.isComplement)
          unicodeSetCombine(self.result, pinned(new UnicodeSet(new Vec<u32>(), null)), (a: boolean, given: boolean): boolean => !a);
        return self.result;
      }
    } else {
      if (stack.length >= UNISET_PROPS_MAX_DEPTH) return null;
      const set3: Pinned<UnicodeSet> | null = lexerAcceptSetToken(lexer);
      if (set3 !== null) {
        set2 = set3;
      } else {
        const x2: Pinned<SetFrame> | null = lexerOpenSet(lexer);
        if (x2 === null) return null;
        let result: true | null;
        try {
          const old = frame;
          frame = x2;
          stack.push(old);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = null;
        }
        if (result === null) return null;
        isAfterSet = false as boolean;
        continue;
      }
    }
    frame.operation(frame.result, set2);
    isAfterSet = true as boolean;
  }
}

export function lexerAcceptSetToken(lexer: Pinned<Lexer>): Pinned<UnicodeSet> | null {
  if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
  const x = lexer.ahead!.token;
  if (!(x !== null && x.kind === UnisetPropsTokenKind.Set)) return null;
  const set = x.value;
  const old = pinned(set.moved());
  set.become(new UnicodeSet(new Vec<u32>(), null));
  lexerAdvance(lexer);
  return old;
}

export function lexerOpenSet(lexer: Pinned<Lexer>): Pinned<SetFrame> | null {
  if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
  const x2 = lexer.ahead!.token;
  let x: boolean;
  done: {
    if (x2 !== null && x2.kind === UnisetPropsTokenKind.Operator) {
      const c = x2.value;
      if (c === ch("[")) {
        x = true;
        break done;
      }
    }
    x = false;
  }
  if (x) lexerAdvance(lexer);
  if (!x) return null;
  if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
  const x4 = lexer.ahead!.token;
  let x3: boolean;
  done2: {
    if (x4 !== null && x4.kind === UnisetPropsTokenKind.Operator) {
      const c = x4.value;
      if (c === ch("^")) {
        x3 = true;
        break done2;
      }
    }
    x3 = false;
  }
  if (x3) lexerAdvance(lexer);
  const result = pinned(new UnicodeSet(new Vec<u32>(), null));
  if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
  const x6 = lexer.ahead!.token;
  let x5: boolean;
  done4: {
    if (x6 !== null && x6.kind === UnisetPropsTokenKind.Operator) {
      const c = x6.value;
      if (c === ch("-")) {
        x5 = true;
        break done4;
      }
    }
    x5 = false;
  }
  if (x5) lexerAdvance(lexer);
  if (x5) unicodeSetAddRange(result, 45, 45);
  return pinned(
    new SetFrame(x3, result.moved(), (a: Pinned<UnicodeSet>, b: Pinned<UnicodeSet>): void => {
      unicodeSetCombine(a, b, (a2: boolean, b2: boolean): boolean => a2 || b2);
    }),
  );
}

/** Parses up to the closing bracket (returns `false`) or up to a nested set (returns `true`). */
export function lexerParseContent(lexer: Pinned<Lexer>, frame: Pinned<SetFrame>): boolean | null {
  for (;;) {
    if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
    const x2 = lexer.ahead!.token;
    let x: boolean;
    done2: {
      if (x2 !== null && x2.kind === UnisetPropsTokenKind.Operator) {
        const c = x2.value;
        if (c === ch("-")) {
          x = true;
          break done2;
        }
      }
      x = false;
    }
    if (x) lexerAdvance(lexer);
    if (x) {
      unicodeSetAddRange(frame.result, 45, 45);
      return false;
    }
    if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
    const x4 = lexer.ahead!.token;
    let x3: boolean;
    done3: {
      if (x4 !== null && x4.kind === UnisetPropsTokenKind.Operator) {
        const c = x4.value;
        if (c === ch("$")) {
          x3 = true;
          break done3;
        }
      }
      x3 = false;
    }
    let holds: boolean = x3;
    if (holds) {
      const x6 = lexerLookahead2(lexer).token;
      let x5: boolean;
      done4: {
        if (x6 !== null && x6.kind === UnisetPropsTokenKind.Operator) {
          const c = x6.value;
          if (c === ch("]")) {
            x5 = true;
            break done4;
          }
        }
        x5 = false;
      }
      holds = x5;
    }
    if (holds) {
      lexerAdvance(lexer);
      unicodeSetAddRange(frame.result, U_ETHER, U_ETHER);
      return false;
    }
    if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
    const x6 = lexer.ahead!.token;
    let x5: boolean;
    done4: {
      if (x6 !== null && x6.kind === UnisetPropsTokenKind.Operator) {
        const c = x6.value;
        if (c === ch("]")) {
          x5 = true;
          break done4;
        }
      }
      x5 = false;
    }
    if (x5) return false;
    if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
    const x8 = lexer.ahead!.token;
    if (x8 !== null && ((x8.kind === UnisetPropsTokenKind.Operator && x8.value === 91) || x8.kind === UnisetPropsTokenKind.Set)) {
      frame.operation = (a: Pinned<UnicodeSet>, b: Pinned<UnicodeSet>): void => {
        unicodeSetCombine(a, b, (a2: boolean, b2: boolean): boolean => a2 || b2);
      };
      return true;
    }
    const x7: true | null = lexerParseElements(lexer, frame.result);
    if (x7 === null) return null;
  }
}

/** Consumes `&` or `-` after a nested set. The left operand is `frame.result`. */
export function lexerAcceptOperation(lexer: Pinned<Lexer>, frame: Pinned<SetFrame>): boolean {
  if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
  const x3 = lexer.ahead!.token;
  let x2: boolean;
  done2: {
    if (x3 !== null && x3.kind === UnisetPropsTokenKind.Operator) {
      const c = x3.value;
      if (c === ch("&")) {
        x2 = true;
        break done2;
      }
    }
    x2 = false;
  }
  if (x2) lexerAdvance(lexer);
  let x: (a: Pinned<UnicodeSet>, b: Pinned<UnicodeSet>) => void;
  if (x2) {
    x = (a: Pinned<UnicodeSet>, b: Pinned<UnicodeSet>): void => {
      unicodeSetCombine(a, b, (a2: boolean, b2: boolean): boolean => a2 && b2);
    };
  } else {
    if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
    const x5 = lexer.ahead!.token;
    let x4: boolean;
    done4: {
      if (x5 !== null && x5.kind === UnisetPropsTokenKind.Operator) {
        const c = x5.value;
        if (c === ch("-")) {
          x4 = true;
          break done4;
        }
      }
      x4 = false;
    }
    let holds: boolean = x4;
    if (holds) {
      const x7 = lexerLookahead2(lexer).token;
      let x6: boolean;
      done5: {
        if (x7 !== null && x7.kind === UnisetPropsTokenKind.Operator) {
          const c = x7.value;
          if (c === ch("]")) {
            x6 = true;
            break done5;
          }
        }
        x6 = false;
      }
      holds = x6;
    }
    let holds2: boolean = !holds;
    if (holds2) {
      if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
      const x7 = lexer.ahead!.token;
      let x6: boolean;
      done5: {
        if (x7 !== null && x7.kind === UnisetPropsTokenKind.Operator) {
          const c = x7.value;
          if (c === ch("-")) {
            x6 = true;
            break done5;
          }
        }
        x6 = false;
      }
      if (x6) lexerAdvance(lexer);
      holds2 = x6;
    }
    if (holds2) {
      x = (a: Pinned<UnicodeSet>, b: Pinned<UnicodeSet>): void => {
        unicodeSetCombine(a, b, (a2: boolean, b2: boolean): boolean => a2 && !b2);
      };
    } else {
      return false;
    }
  }
  frame.operation = x;
  return true;
}

/** Parses a string, a code point or a range. */
export function lexerParseElements(lexer: Pinned<Lexer>, result: Pinned<UnicodeSet>): true | null {
  if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
  const x = lexer.ahead!.token;
  if (x !== null && x.kind === UnisetPropsTokenKind.String) {
    const pair = x.value;
    const all: Lasting<u32[]> = pair !== null ? [pair] : [];
    for (const item of all) {
      unicodeSetAddRange(result, item, item);
    }
    lexerAdvance(lexer);
    return true;
  }
  if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
  const x3 = lexer.ahead!.token;
  let x2: u32 | null;
  if (x3 !== null && x3.kind === UnisetPropsTokenKind.CodePoint) {
    const c = x3.first;
    x2 = c;
  } else if (x3 !== null && x3.kind === UnisetPropsTokenKind.Operator && x3.value === 36) {
    x2 = 36;
  } else {
    x2 = null;
  }
  if (x2 === null) return null;
  const first = x2;
  lexerAdvance(lexer);
  let last: u32 = first;
  if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
  const x5 = lexer.ahead!.token;
  let x4: boolean;
  done2: {
    if (x5 !== null && x5.kind === UnisetPropsTokenKind.Operator) {
      const c = x5.value;
      if (c === ch("-")) {
        x4 = true;
        break done2;
      }
    }
    x4 = false;
  }
  let holds: boolean = x4;
  if (holds) {
    const x7 = lexerLookahead2(lexer).token;
    let x6: boolean;
    done3: {
      if (x7 !== null && x7.kind === UnisetPropsTokenKind.Operator) {
        const c = x7.value;
        if (c === ch("]")) {
          x6 = true;
          break done3;
        }
      }
      x6 = false;
    }
    holds = x6;
  }
  let holds2: boolean = !holds;
  if (holds2) {
    if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
    const x7 = lexer.ahead!.token;
    let x6: boolean;
    done3: {
      if (x7 !== null && x7.kind === UnisetPropsTokenKind.Operator) {
        const c = x7.value;
        if (c === ch("-")) {
          x6 = true;
          break done3;
        }
      }
      x6 = false;
    }
    if (x6) lexerAdvance(lexer);
    holds2 = x6;
  }
  if (holds2) {
    if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
    const x7 = lexer.ahead!.token;
    let x6: u32 | null;
    if (x7 !== null && x7.kind === UnisetPropsTokenKind.CodePoint) {
      const c = x7.first;
      x6 = c;
    } else if (x7 !== null && x7.kind === UnisetPropsTokenKind.Operator && x7.value === 36) {
      x6 = 36;
    } else {
      x6 = null;
    }
    if (x6 === null) return null;
    last = x6;
    let holds3: boolean = last <= first;
    if (!holds3) {
      if (lexer.ahead === null) lexer.ahead = nextToken(lexer.chars, lexer.separation);
      const x9 = lexer.ahead!.token;
      let x8: boolean;
      done4: {
        if (x9 !== null && x9.kind === UnisetPropsTokenKind.Operator) {
          const c = x9.value;
          if (c === ch("$")) {
            x8 = true;
            break done4;
          }
        }
        x8 = false;
      }
      let holds4: boolean = x8;
      if (holds4) {
        const x11 = lexerLookahead2(lexer).token;
        let x10: boolean;
        done5: {
          if (x11 !== null && x11.kind === UnisetPropsTokenKind.Operator) {
            const c = x11.value;
            if (c === ch("]")) {
              x10 = true;
              break done5;
            }
          }
          x10 = false;
        }
        holds4 = x10;
      }
      holds3 = holds4;
    }
    if (holds3) return null;
    lexerAdvance(lexer);
  }
  unicodeSetAddRange(result, first, last);
  return true;
}

/** Ignores white space. The strings of the pattern are not added. */
export function unicodeSetFromPattern(pattern: Lasting<u16[]>): UnicodeSet {
  "use cold";
  const lexer = pinned(new Lexer(new RuleCharacterIterator(pattern, 0), { kind: SeparationRuleKind.Unconstrained }, null, null));
  const set: Pinned<UnicodeSet> | null = lexerParseUnicodeSet(lexer);
  if (!(set !== null && skipWhiteSpace(pattern, lexer.chars.pos) === pattern.length)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return set.moved();
}

export function setOfValue(prop: i32, value: i32): Pinned<UnicodeSet> | null {
  let result: Pinned<UnicodeSet> | null;
  try {
    let x: Pinned<UnicodeSet>;
    matched: {
      switch (prop) {
        case UCHAR_GENERAL_CATEGORY_MASK: {
          x = pinned(setByFilter(prop, (c: u32): boolean => ((1 << (ucharGet16(PROPS_TRIE, c) & 31)) & value) !== 0));
          break matched;
        }
        case UCHAR_SCRIPT_EXTENSIONS: {
          x = pinned(setByFilter(prop, (c: u32): boolean => uscriptHasScript(c, value)));
          break matched;
        }
        case UCHAR_IDENTIFIER_TYPE: {
          x = pinned(setByFilter(prop, (c: u32): boolean => uHasIdType(c, value)));
          break matched;
        }
      }
      if (prop >= 0 && prop < 76) {
        const x2 = binaryPropertySet(prop);
        let result2: Pinned<Vec<u32>> | ThrownUErrorCode;
        try {
          result2 = pinned(vecCopied<u32>(x2.list.all()));
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result2 = e;
        }
        const list = deferOom_VecU32(result2) ?? pinned(new Vec<u32>());
        const set = pinned(new UnicodeSet(list.moved(), null));
        if (value === 0) unicodeSetCombine(set, pinned(new UnicodeSet(new Vec<u32>(), null)), (a: boolean, given: boolean): boolean => !a);
        x = set;
        break matched;
      }
      x = pinned(setByFilter(prop, (c: u32): boolean => upropsUGetIntPropertyValue(c, prop) === value));
    }
    result = x;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return result;
}

/** `\p{pname=vname}`. ICU4C: uniset_props.cpp, UnicodeSet::applyPropertyAlias */
export function setOfValueAlias(pname: Bytes, vname: Bytes): Pinned<UnicodeSet> | null {
  const x: i32 | null = propnameFindName(0, pname);
  if (x === null) return null;
  const prop = x === UCHAR_GENERAL_CATEGORY ? UCHAR_GENERAL_CATEGORY_MASK : x;
  let value: i32;
  switch (prop) {
    case UCHAR_CANONICAL_COMBINING_CLASS:
    case UCHAR_TRAIL_CANONICAL_COMBINING_CLASS:
    case UCHAR_LEAD_CANONICAL_COMBINING_CLASS: {
      const x2: i32 | null = uGetPropertyValueEnum(prop, vname);
      let x3: i32 | null;
      if (x2 !== null) {
        x3 = x2;
      } else {
        const x4: number | null = unisetPropsStrtod(vname);
        x3 = x4 !== null && x4 >= 0 && x4 <= 255 && numberFract(+x4) === 0 ? i32OfFloat(x4) : null;
      }
      if (x3 === null) return null;
      value = x3;
      break;
    }
    case UCHAR_SCRIPT_EXTENSIONS: {
      const x2: i32 | null = uGetPropertyValueEnum(UCHAR_SCRIPT, vname);
      if (x2 === null) return null;
      value = x2;
      break;
    }
    case UCHAR_NUMERIC_VALUE: {
      const x2: number | null = unisetPropsStrtod(vname);
      if (x2 === null) return null;
      let result: Pinned<UnicodeSet> | null;
      try {
        result = pinned(setByFilter(prop, (c: u32): boolean => uGetNumericValue(c) === x2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      return result;
    }
    case UCHAR_NAME: {
      const x2: u32 | null = uCharFromName(vname);
      let x3: Pinned<UnicodeSet> | null;
      if (x2 !== null) {
        const set = pinned(new UnicodeSet(new Vec<u32>(), null));
        unicodeSetAddRange(set, x2, x2);
        x3 = set;
      } else {
        x3 = null;
      }
      return x3;
    }
    case UCHAR_AGE: {
      const version: Bytes = uversionParse(vname);
      const isAssignedByThen = (age: Bytes): boolean => orderOfBytes(zeros(4), age) < 0 && orderOfBytes(age, version) <= 0;
      let result: Pinned<UnicodeSet> | null;
      try {
        result = pinned(setByFilter(prop, (c: u32): boolean => isAssignedByThen(uCharAge(c))));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      return result;
    }
    default: {
      const x2: i32 | null = uGetPropertyValueEnum(prop, vname);
      if (x2 === null) return null;
      value = x2;
    }
  }
  return setOfValue(prop, value);
}
