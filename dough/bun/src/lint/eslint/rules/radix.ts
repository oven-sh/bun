"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { numberFract } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { PARSE_INT_BIT } from "./tables.ts";
import { type Fix, fixerInsertBefore } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { isReferenceToGlobalVariable } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { isGlobalReference, isLiteral, isSpecificMemberAccess } from "../../utils/ast-utils.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce the use of the radix argument when using `parseInt()`. */
export class Radix implements Value {
  constructor(
    /** `"as-needed"`, which ESLint 10 ignores. */
    readonly isAsNeeded: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("radix", Kind.Suggestion).getHasSuggestions().reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return RADIX_ON;
  }

  static new(options: Lasting<Json[]>): Radix {
    "use inline";
    return new Radix(optionsStr(options, 0) === "as-needed");
  }

  narrow(file: File): On {
    if (mentionsBit(file, PARSE_INT_BIT)) return RADIX_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<Radix>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const isOxlint = cx.base.file.language.isOxlint;
    const kind = callee.kind();
    let global: Expr;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          if (name.is("parseInt")) {
            global = callee;
            break matched;
          }
          break;
        }
        case ExprKindTag.Index: {
          if (isOxlint && !callee.isChainRoot()) return;
          const obj = kind.obj;
          if (isSpecificMemberAccess(callee, "Number", "parseInt")) {
            global = obj;
            break matched;
          }
          break;
        }
        case ExprKindTag.Dot: {
          const obj = kind.obj;
          if (isSpecificMemberAccess(callee, "Number", "parseInt")) {
            global = obj;
            break matched;
          }
          break;
        }
      }
      // oxlint only recognizes `Number["parseInt"]` as the root of an optional chain.
      return;
    }
    const isGlobal = isOxlint ? isReferenceToGlobalVariable(global) : isGlobalReference(global);
    if (!isGlobal) return;
    // oxlint treats `...a` like any other argument, and as an invalid radix.
    const args = call.args();
    if (!isOxlint) {
      const iterator: Pinned<Iter<Expr>> = args.iter();
      let found: boolean = false;
      let count = 0;
      while (count < 2) {
        const next: Expr | null = iterator.next(Expr);
        if (next === null) break;
        count++;
        if (next.tag() === ExprTag.Spread) {
          found = true;
          break;
        }
      }
      if (found) return;
    }
    const isAsNeeded = this.isAsNeeded && cx.base.file.language.eslintMajor < 10;
    const argsExpr = args.first(Expr);
    const radix = args.get(1, Expr);
    if (argsExpr === null) {
      cx.report(e, MISSING_PARAMETERS).drop();
      return;
    }
    if (argsExpr !== null && radix === null && isAsNeeded) return;
    if (argsExpr !== null && radix !== null && isAsNeeded) {
      const radixNumber = radix.asNumber();
      if (radixNumber !== null && radixNumber === 10) {
        cx.report(e, REDUNDANT_RADIX).drop();
        return;
      }
    }
    if (argsExpr !== null && radix === null) {
      const gone = pinned(
        cx.report(e, MISSING_RADIX).suggest(ADD_RADIX_PARAMETER_10, (fixer): Pinned<Fix> | null => {
          const text = fixer.hir.text;
          const closeParen = call.closeParen();
          if (closeParen === null) return null;
          const lastToken = Span.empty(closeParen);
          const argsExpr = args.first(Expr);
          if (argsExpr === null) return null;
          const afterArgument = skipTrivia(text, argsExpr.outerSpan().end);
          const hasTrailingComma = afterArgument < text.length && text[afterArgument] === ch(",");
          return pinned(fixerInsertBefore(fixer, lastToken, hasTrailingComma ? " 10," : ", 10"));
        }),
      );
      gone.drop();
      return;
    }
    if (!(argsExpr !== null && radix !== null)) unreachable();
    if (!(isOxlint ? oxlintIsValidRadix(radix) : isValidRadix(radix))) {
      // oxlint points at the radix.
      cx.report(isOxlint ? radix.outerSpan() : e.span(), INVALID_RADIX).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const MISSING_PARAMETERS: Message = Message.new("missingParameters", "Missing parameters.");
const MISSING_RADIX: Message = Message.new("missingRadix", "Missing radix parameter.");
const INVALID_RADIX: Message = Message.new("invalidRadix", "Invalid radix parameter, must be an integer between 2 and 36.");
const REDUNDANT_RADIX: Message = Message.new("redundantRadix", "Redundant radix parameter.");
const ADD_RADIX_PARAMETER_10: Message = Message.new("addRadixParameter10", "Add radix parameter `10` for parsing decimal numbers.");

function isValidRadixValue(value: number): boolean {
  "use inline";
  return numberFract(+value) === 0 && value >= 2 && value <= 36;
}

/** ESLint's `isValidRadix`: false only for `undefined` and for a literal that isn't an integer between 2 and 36. */
function isValidRadix(radix: Expr): boolean {
  const kind = radix.kind();
  switch (kind.kind) {
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Minus || kind.op === UnOp.Plus) {
        const op = kind.op;
        const kind2 = kind.operand.kind();
        if (kind2.kind === ExprKindTag.Number) {
          const value = kind2.value;
          return isValidRadixValue(op === UnOp.Minus ? -value : value);
        }
        return true;
      }
      break;
    case ExprKindTag.Number:
      return isValidRadixValue(kind.value);
    case ExprKindTag.Ident: {
      const name = kind.value;
      return !(name.is("undefined") && isGlobalReference(radix));
    }
  }
  return !isLiteral(radix);
}

/** oxlint's `isValidRadix`: an integer between 2 and 36, or a name other than `undefined`. */
function oxlintIsValidRadix(radix: Expr): boolean {
  const kind = radix.kind();
  if (radix.isParenthesized()) return false;
  if (kind.kind === ExprKindTag.Number) return isValidRadixValue(kind.value);
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return !name.is("undefined");
  }
  return false;
}

const RADIX_ON: Pinned<On> = On.new().callsNamed(["parseInt"]);
