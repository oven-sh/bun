"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiLower, isAsciiUpper, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref, orNull } from "../../../../rust/core.ts";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { Vec, mappedList } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Call, type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { getStaticPropertyName, isGlobalReference } from "../../utils/ast-utils.ts";
import { checksNameOnly } from "../../utils/oxlint.ts";
import { toLowerCase, toUpperCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const GLOBAL_OBJECT_NAMES: [string, string, string, string] = ["global", "globalThis", "self", "window"];

const IS_GLOBAL_BUILT_IN_TABLE: Lasting<string[]> = [
  GLOBAL_OBJECT_NAMES[0],
  GLOBAL_OBJECT_NAMES[1],
  GLOBAL_OBJECT_NAMES[2],
  GLOBAL_OBJECT_NAMES[3],
];

/** Require constructor names to begin with a capital letter. */
export class NewCap implements Value {
  constructor(
    public newIsCap: boolean,
    readonly capIsNew: boolean,
    readonly newIsCapExceptions: Exceptions,
    readonly capIsNewExceptions: Exceptions,
    readonly skipsProperties: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("new-cap", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New, ExprTag.Call]);
  }

  /** ESLint's `isCapAllowed` */
  isCapAllowed(this: Pinned<NewCap>, exceptions: Exceptions, callee: Expr, name: Bytes): boolean {
    const source = callee.text();
    const isBefore10 = callee.file.language.eslintMajor < 10;
    const holds = exceptions.has(name) || exceptions.has(source) || (exceptions.pattern !== null && exceptions.pattern.test(source));
    if (holds || (isBefore10 && KEYS_OF_EVERY_OBJECT.some(x => isText(name, x) || isText(source, x)))) return true;
    const kind = callee.kind();
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
      const obj = kind.obj;
      // Before ESLint 10, `properties` doesn't affect `a.UTC()`.
      if (isText(name, "UTC")) {
        return (
          (checksNameOnly(callee.file.language) ? obj.isIdent("Date") : isGlobalBuiltIn(obj, letters("Date"))) ||
          (this.skipsProperties && !isBefore10)
        );
      }
      return this.skipsProperties;
    }
    return false;
  }

  checkNew(this: Pinned<NewCap>, e: Expr, cx: Pinned<Cx<Pinned<NewCap>>>): void {
    "use noinline";
    const call = e.asNew();
    if (call !== null) {
      const callee = calleeOf(call);
      const name = extractName(callee);
      if (
        name !== null &&
        getCap(cowDeref_U8s(name)) === Cap.Lower &&
        !this.isCapAllowed(this.newIsCapExceptions, callee, cowDeref_U8s(name))
      ) {
        report(e, callee, LOWER, cx);
      }
    }
  }

  checkCall(this: Pinned<NewCap>, e: Expr, cx: Pinned<Cx<Pinned<NewCap>>>): void {
    "use noinline";
    const call = e.asCall();
    if (call !== null) {
      const callee = calleeOf(call);
      const name = extractName(callee);
      if (
        name !== null &&
        getCap(cowDeref_U8s(name)) === Cap.Upper &&
        !this.isCapAllowed(this.capIsNewExceptions, callee, cowDeref_U8s(name)) &&
        !(
          CAPS_ALLOWED.some(x => isText(cowDeref_U8s(name), x)) &&
          (checksNameOnly(cx.base.file.language) || isGlobalBuiltIn(callee, cowDeref_U8s(name)))
        )
      ) {
        report(e, callee, UPPER, cx);
      }
    }
  }

  static new(options: Lasting<Json[]>): NewCap {
    const options2 = optionsObject(options, 0);
    return new NewCap(
      /* newIsCap */ objectBoolOr(options2, "newIsCap", true),
      /* capIsNew */ objectBoolOr(options2, "capIsNew", true),
      Exceptions.new(options2, "newIsCapExceptions", "newIsCapExceptionPattern"),
      Exceptions.new(options2, "capIsNewExceptions", "capIsNewExceptionPattern"),
      /* skipsProperties */ !objectBoolOr(options2, "properties", true),
    );
  }

  narrow(this: Pinned<NewCap>, given: File): On {
    let on: Pinned<On> = On.new();
    if (this.newIsCap) on = on.withExprs([ExprTag.New]);
    if (this.capIsNew) on = on.withExprs([ExprTag.Call]);
    return on.copy();
  }

  onExpr(this: Pinned<NewCap>, e: Expr, cx: Pinned<Cx<Pinned<NewCap>>>): void {
    const tag = e.tag();
    // The first byte of a name's source text is nearly always the first byte of the name.
    const callee = e.callee();
    if (callee !== null) {
      const start = callee.memberNameStart() ?? (callee.asIdent() !== null ? callee.span().start : null);
      if (start !== null && start < cx.base.file.hir.text.length) {
        const first = cx.base.file.hir.text[start];
        if (isAsciiCode(first) && first !== ch("\\") && !(tag === ExprTag.New ? isAsciiLower(first) : isAsciiUpper(first))) return;
      }
    }
    if (tag === ExprTag.New) {
      this.checkNew(e, cx);
      return;
    }
    if (tag === ExprTag.Call) this.checkCall(e, cx);
  }

  start(this: Pinned<NewCap>, given: File): true | null {
    return true;
  }
}

class Exceptions implements Value {
  constructor(
    readonly names: Pinned<Vec<Pinned<Buf>>>,
    readonly pattern: Pinned<Regex> | null,
  ) {}

  static new(options: Lasting<[Pinned<Buf>, Json][]>, names: string, pattern: string): Exceptions {
    const list = mappedList<string, Pinned<Buf>>(objectStrings(options, names).all(), item => Buf.ofText(item));
    const optionsStr = objectStr(options, pattern);
    const regex: Pinned<Regex> | null =
      optionsStr !== null && optionsStr !== "" ? orNull(() => Regex.new(optionsStr, "u"), ThrownValidatorSyntaxError) : null;
    return new Exceptions(list, regex);
  }

  has(name: Bytes): boolean {
    "use inline";
    return this.names.all().some(x => isSame(x.bytes(), name));
  }
}

const UPPER: Message = Message.new(
  "upper",
  "A function with a name starting with an uppercase letter should only be used as a constructor.",
);

const LOWER: Message = Message.new("lower", "A constructor name should not start with a lowercase letter.");

const CAPS_ALLOWED: Lasting<string[]> = [
  "Array",
  "Boolean",
  "Date",
  "Error",
  "Function",
  "Number",
  "Object",
  "RegExp",
  "String",
  "Symbol",
  "BigInt",
];

/**
 * Before ESLint 10 the exceptions are the keys of an object, which also has these inherited keys: `new constructor()`.
 * The other inherited keys don't start with a letter.
 */
const KEYS_OF_EVERY_OBJECT: Lasting<string[]> = [
  "constructor",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "toString",
  "valueOf",
];

const enum Cap {
  NonAlpha,
  Lower,
  Upper,
}

/** ESLint's `getCap`, applied to the first character of `name`. */
function getCap(name: Bytes): Cap {
  if (name.length > 0 && name[0] >= ch("a") && name[0] <= ch("z")) return Cap.Lower;
  if (name.length > 0 && name[0] >= ch("A") && name[0] <= ch("Z")) return Cap.Upper;
  if (!(name.length > 0 && name[0] >= 128)) return Cap.NonAlpha;
  const ref: Gc<Ref<Wtf8Codepoints>> = new Ref<Wtf8Codepoints>(wtf8Codepoints(name));
  let found: [usize, u32] | null = null;
  let count = 0;
  for (let next = wtf8CodepointsNext(ref); next !== null; next = wtf8CodepointsNext(ref)) {
    if (!(count++ >= 1)) continue;
    found = next;
    break;
  }
  const end = found !== null ? found[0] : name.length;
  const first = end <= name.length ? cut(name, 0, end) : NOTHING;
  const lower = toLowerCase(first);
  const other = toUpperCase(first);
  if (isSame(cowDeref_U8s(lower), cowDeref_U8s(other))) return Cap.NonAlpha;
  if (isSame(cowDeref_U8s(lower), first)) return Cap.Lower;
  return Cap.Upper;
}

/** ESLint's `extractNameFromExpression`. `null` where that returns an empty string. */
function extractName(callee: Expr): Cow<Bytes, Pinned<Buf>> | null {
  const kind = callee.kind();
  let name: Cow<Bytes, Pinned<Buf>>;
  if (kind.kind === ExprKindTag.Ident) {
    const name2 = kind.value;
    name = { kind: CowKind.Borrowed, value: name2.bytes() };
  } else {
    const staticPropertyName = getStaticPropertyName(callee);
    if (staticPropertyName === null) return null;
    name = staticPropertyName;
  }
  return cowDeref_U8s(name).length !== 0 ? name : null;
}

/** ESLint's `isGlobalBuiltIn`: `name`, `globalThis.name` */
function isGlobalBuiltIn(e: Expr, name: Bytes): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Ident) return isSame(kind.value.bytes(), name) && isGlobalReference(e);
  if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
    const obj = kind.obj;
    const cow = getStaticPropertyName(e);
    return (
      cow !== null && isSame(cowDeref_U8s(cow), name) && obj.asIdent()?.isAny(IS_GLOBAL_BUILT_IN_TABLE) === true && isGlobalReference(obj)
    );
  }
  return false;
}

/** Returns the callee. oxlint also finds a name inside type-only wrappers: `(A as any)()`, `A!()`. */
function calleeOf(call: Call): Expr {
  const callee = call.callee();
  if (callee.file.language.isOxlint) {
    const innerExpression = getInnerExpression(callee);
    const expr = innerExpression.tag() === ExprTag.Ident ? innerExpression : null;
    return expr ?? callee;
  }
  return callee;
}

/** Reports the call `e` at the property, or otherwise at the callee. */
function report(e: Expr, callee: Expr, message: Message, cx: Pinned<Cx<Pinned<NewCap>>>): void {
  const kind = callee.kind();
  const at = kind.kind === ExprKindTag.Dot ? kind.name.span() : kind.kind === ExprKindTag.Index ? kind.index.span() : callee.span();
  cx.report(at, message).calledWith(e).drop();
}
