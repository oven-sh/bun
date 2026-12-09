"use on demand";
"use among threads";
import { stripPrefixOfText } from "../../../rust/formatting.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { Expr, ExprKindTag, OfExprExpr } from "../ast/expr.ts";
import type { List } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { NodeKind } from "../ast/walk.ts";
import {
  getInnerExpression,
  getMemberExpr,
  isGlobalReference,
  isGlobalReferenceName,
  isMethodCall,
  staticPropertyInfo,
  staticPropertyName,
} from "./ast-util.ts";
import { Regex } from "../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../regex/validator.ts";
import {
  type Declaration,
  DeclarationTag,
  declarationIsCatchParameter,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  variables,
} from "../semantic/index.ts";
import type { Span } from "../span.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { Decl } from "../../sema/bind/index.ts";
import { Chain, ExprTag } from "../../sema/hir.ts";

/**
 * If `e` calls `method` with a regular expression that's known not to have the `g` flag, returns the spans of the
 * method name and of the regular expression.
 */
export function methodCalledWithoutGlobalFlag(e: Expr, method: string): [Span, Span] | null {
  const call = e.asCall();
  if (call === null) return null;
  if (!isMethodCall(call, null, [method], 1, null)) return null;
  const regexpArgument = call.args().first(Expr);
  if (!(regexpArgument !== null && regexpArgument.tag() !== ExprTag.Spread)) return null;
  const callee = call.callee();
  const regexFlags = resolveRegexFlags(regexpArgument);
  if (regexFlags === null) return null;
  const [flags, regexSpan] = regexFlags;
  if (flags.isGlobal || callee.isParenthesized()) return null;
  const propertyInfo = staticPropertyInfo(callee);
  return propertyInfo !== null ? [propertyInfo[0], regexSpan] : null;
}

class RegExpFlags implements Value {
  constructor(readonly isGlobal: boolean) {}
}

/**
 * The flags and span of the regular expression that `e` is, or that the variable `e` holds. `null` if that can't be
 * determined.
 */
function resolveRegexFlags(e: Expr): [RegExpFlags, Span] | null {
  let at = e;
  // `const a = b, b = a` is a cycle.
  const seen = pinned(HashSet.default2<Expr, typeof OfExprExpr>(OfExprExpr));
  while (seen.insert(at)) {
    const kind = at.kind();
    let flags: RegExpFlags | null;
    switch (kind.kind) {
      case ExprKindTag.Regex: {
        const regex = kind.value;
        flags = new RegExpFlags(containsChar(regex.flags(), ch("g")));
        break;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        if (isRegexpCallee(call.callee())) {
          flags = extractRegexFlags(call.args());
          break;
        }
        flags = null;
        break;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        if (call.chain() === Chain.No && isRegexpCallee(call.callee())) {
          flags = extractRegexFlags(call.args());
          break;
        }
        flags = null;
        break;
      }
      case ExprKindTag.Ident: {
        const atSymbol = at.symbol();
        if (atSymbol === null) return null;
        const file = atSymbol.file;
        const variable = atSymbol.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const symbol2 = at.symbol();
        if (symbol2 === null) return null;
        const file2 = symbol2.file;
        const variable2 = symbol2.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
        let declaration: Declaration | null = null;
        for (const decl of decls) {
          declaration = newDeclaration(file2, decl);
          break;
        }
        if (!(declaration !== null && !declarationIsCatchParameter(declaration))) return null;
        const declarationNode = lintSemanticDeclarationNode(declaration);
        if (!(declaration.kind === DeclarationTag.Var && declarationNode !== null && declarationNode.kind === NodeKind.VarDecl))
          return null;
        const declarator = declarationNode.value;
        const init = declarator.init();
        if (init === null) return null;
        at = init;
        continue;
      }
      default:
        flags = null;
    }
    return flags !== null ? [flags, at.span()] : null;
  }
  return null;
}

function extractRegexFlags(args: List<Expr>): RegExpFlags | null {
  const flagArg = args.get(1, Expr);
  if (flagArg === null) return new RegExpFlags(false);
  const kind = flagArg.kind();
  if (flagArg.isParenthesized()) return null;
  let flags: Name;
  if (kind.kind === ExprKindTag.String) {
    flags = kind.value;
  } else if (kind.kind === ExprKindTag.Template) {
    const template = kind.value;
    const templateStatic = template.asStatic();
    if (templateStatic === null) return null;
    flags = templateStatic;
  } else {
    return null;
  }
  const flags2 = flags.bytes();
  let found: boolean = true;
  for (const item of flags2) {
    let holds: boolean;
    switch (item) {
      case 103:
      case 105:
      case 109:
      case 115:
      case 117:
      case 121:
      case 100:
      case 118:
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
  return found ? new RegExpFlags(containsChar(flags2, ch("g"))) : null;
}

/** `RegExp`, `globalThis.RegExp`, `window["RegExp"]`, `global.RegExp` */
export function isRegexpCallee(callee: Expr): boolean {
  if (isGlobalReferenceName(callee, "RegExp")) return true;
  const member = getMemberExpr(callee);
  if (member === null) return false;
  if (staticPropertyName(member)?.is("RegExp") !== true) return false;
  const memberObject = member.object();
  const object2 = memberObject !== null ? getInnerExpression(memberObject) : null;
  return object2 !== null && object2.asIdent()?.isAny(["globalThis", "window", "global"]) === true && isGlobalReference(object2);
}

/** Approximates a pattern for the `regex` crate, which is Unicode-aware, with a JavaScript regular expression. */
export function rustRegex(pattern: string, ignoresCase: boolean): Pinned<Regex> | null {
  let unicode: string;
  let plain: string;
  if (ignoresCase) {
    unicode = "iu";
    plain = "i";
  } else {
    unicode = "u";
    plain = "";
  }
  // With the `u` flag JavaScript rejects unnecessary escapes such as `\-`.
  try {
    try {
      return Regex.new(pattern, unicode);
    } catch (e) {
      if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
      return Regex.new(pattern, plain);
    }
  } catch (e) {
    if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
    return null;
  }
}

/**
 * Compiles an option's pattern that oxlint compiles with the `regex` crate. `null` if it isn't a valid JavaScript
 * pattern.
 */
export function optionRegex(pattern: string): Pinned<Regex> | null {
  "use inline";
  // The crate supports `(?i)`, but JavaScript doesn't.
  const pattern2 = stripPrefixOfText(pattern, "(?i)");
  if (pattern2 !== null) return rustRegex(pattern2, true);
  return rustRegex(pattern, false);
}
