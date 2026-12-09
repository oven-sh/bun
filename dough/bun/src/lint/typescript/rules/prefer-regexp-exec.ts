"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../../../rust/bytes.ts";
import { caught, holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeAsStmt } from "../../ast/node.ts";
import type { Pat } from "../../ast/pat.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { DeclarationTag, type SemanticSymbol, fileScope, newDeclaration, variables } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import { typesGetAccessedPropertyName } from "../../types/index.ts";
import { unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getTypeName } from "../../types/utils/get-type-name.ts";
import { findVariableOf } from "../../utils/eslint-utils/find-variable.ts";
import { getStaticValue } from "../../utils/eslint-utils/get-static-value.ts";
import { staticValueAsRegex, staticValueAsStr } from "../../utils/eslint-utils/static-value.ts";
import { isStaticMemberAccessOfValue_ExprExprStr } from "../../utils/ts-utils/member-access.ts";
import { needsPrecedingSemicolon } from "../../utils/ts-utils/statement-start.ts";
import { WrappingFixerParams, getWrappingFixerForChainElement } from "../../utils/ts-utils/wrapping-fixer.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, UnOp, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Enforce `RegExp#exec` over `String#match` if no global flag is provided. */
export class PreferRegexpExec implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-regexp-exec", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_STYLISTIC_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): PreferRegexpExec {
    return new PreferRegexpExec();
  }

  start(given: File): Pinned<IdMap<SemanticSymbol, boolean>> | null {
    return IdMap.default<SemanticSymbol, boolean>(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32));
  }

  onExpr(callNode: Expr, cx: Pinned<Cx<PreferRegexpExec, Pinned<IdMap<SemanticSymbol, boolean>>>>): void {
    const kind = callNode.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const memberNode = call.callee();
    const memberNodeKind = memberNode.kind();
    let objectNode: Expr;
    let property: Span;
    if (memberNodeKind.kind === ExprKindTag.Dot) {
      const { obj, name } = memberNodeKind;
      objectNode = obj;
      property = name.span();
    } else if (memberNodeKind.kind === ExprKindTag.Index) {
      const { obj, index } = memberNodeKind;
      objectNode = obj;
      property = index.span();
    } else {
      return;
    }
    const objectNode2 = objectNode;
    const argumentNode = call.args().first(Expr);
    if (!(argumentNode !== null && call.args().getLen(Expr) === 1)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    if (isOxlint) {
      // `(a?.match)(b)` calls a `ChainExpression`.
      if (!(
        !memberNode.isChainRoot() &&
        isSomeAnd(typesGetAccessedPropertyName(cx.base.file, memberNode), accessedPropertyName => isText(accessedPropertyName, "match"))
      ))
        return;
    } else {
      // `(a?.match)(b)` calls a `ChainExpression`.
      if (!(!memberNode.isChainRoot() && isStaticMemberAccessOfValue_ExprExprStr(memberNode, ["match"]))) return;
    }
    if (!isStringType(objectNode2.ty())) return;
    // Regular expressions with the global flag aren't reported.
    let isStaticValueUnknown: boolean;
    if (isOxlint) {
      const value = getStaticArgumentValue(argumentNode);
      if (value.kind === StaticArgumentValueKind.RegExp) {
        const flags = value.flags;
        if (containsChar(flags, ch("g"))) return;
      }
      if (value.kind === StaticArgumentValueKind.Unknown) isStaticValueUnknown = true;
      else isStaticValueUnknown = false;
    } else {
      const scope = fileScope(cx.base.file);
      const canHaveGlobalFlag = (): boolean => {
        const value = getStaticValue(argumentNode, scope);
        if (value === null) return !definitelyDoesNotContainGlobalFlag(argumentNode);
        const regex = staticValueAsRegex(value);
        return regex !== null && containsChar(regex[1], ch("g"));
      };
      const variable = findVariableOf(argumentNode);
      const canHaveGlobalFlag2 =
        variable !== null
          ? holdsFor(cx.state.ids.getOrInsertWithVec(variable.index, canHaveGlobalFlag), to => aimed(to))
          : canHaveGlobalFlag();
      if (canHaveGlobalFlag2) return;
      isStaticValueUnknown = false;
    }
    const argumentNodeKind = argumentNode.kind();
    if (argumentNodeKind.kind === ExprKindTag.String) {
      const pattern = argumentNodeKind.value;
      if (!(isOxlint && argumentNode.isParenthesized())) {
        // tsgolint doesn't treat a parenthesized string literal as one.
        const regExp = caught((): Pinned<Regex> => Regex.fromBytes(pattern.bytes(), NOTHING), ThrownValidatorSyntaxError);
        if (regExp instanceof ThrownValidatorSyntaxError) return;
        const gone = pinned(
          cx.report(property, REG_EXP_EXEC_OVER_STRING_MATCH).fix((fixer: File): Pinned<Fix> => {
            if (isOxlint) {
              const literal = pinned(buildStringToRegExpLiteral(regExp, pattern.bytes()));
              const object = innerCode(objectNode2);
              const code = pinned(concat(literal.bytes(), letters(".exec("), cowDeref_U8s(object), letters(")")));
              return buildWrappingFix(fixer, callNode, code);
            }
            return getWrappingFixerForChainElement(
              fixer,
              new WrappingFixerParams(callNode, [objectNode2], (code: Lasting<Bytes[]>): Pinned<Buf> =>
                concat(letters("/"), regExp.source, letters("/.exec("), code[0], letters(")")),
              ),
            );
          }),
        );
        gone.drop();
        return;
      }
    }
    const argumentTypes = collectArgumentTypes(argumentNode.ty());
    // tsgolint only gives up on an unknown value if its type includes `RegExp`.
    if (
      isStaticValueUnknown &&
      (argumentTypes === ArgumentType.RegExp || argumentTypes === ArgumentType.Both) &&
      !definitelyDoesNotContainGlobalFlag(argumentNode)
    )
      return;
    let bytes: Bytes;
    switch (argumentTypes) {
      case ArgumentType.RegExp:
        bytes = NOTHING;
        break;
      case ArgumentType.String:
        bytes = letters("RegExp(");
        break;
      default:
        return;
    }
    const prefix = bytes;
    if (isOxlint && isRegExpOfGlobalLiteral(argumentNode)) {
      cx.report(property, REG_EXP_EXEC_OVER_STRING_MATCH).drop();
      return;
    }
    const gone = pinned(
      cx.report(property, REG_EXP_EXEC_OVER_STRING_MATCH).fix((fixer: File): Pinned<Fix> => {
        if (isOxlint) {
          const object = innerCode(objectNode2);
          const argument = innerCode(argumentNode);
          const suffix = prefix.length === 0 ? NOTHING : letters(")");
          const code = pinned(concat(prefix, cowDeref_U8s(argument), suffix, letters(".exec("), cowDeref_U8s(object), letters(")")));
          return buildWrappingFix(fixer, callNode, code);
        }
        return getWrappingFixerForChainElement(
          fixer,
          new WrappingFixerParams(callNode, [objectNode2, argumentNode], (code: Lasting<Bytes[]>): Pinned<Buf> => {
            const suffix = prefix.length === 0 ? NOTHING : letters(")");
            return concat(prefix, code[1], suffix, letters(".exec("), code[0], letters(")"));
          }),
        );
      }),
    );
    gone.drop();
  }
}

const REG_EXP_EXEC_OVER_STRING_MATCH: Message = Message.new("regExpExecOverStringMatch", "Use the `RegExp#exec()` method instead.");

const enum ArgumentType {
  Other,
  String,
  RegExp,
  Both,
}

function isStringType(ty: Type): boolean {
  "use inline";
  const buffer = pinned(getTypeName(ty));
  return isText(buffer.bytes(), "string");
}

function collectArgumentTypes(ty: Type): ArgumentType {
  let hasString: boolean = false;
  let hasRegExp: boolean = false;
  const iterator = pinned(unionConstituents(ty).intoIter());
  for (let part = iterator.next(); part !== null; part = iterator.next()) {
    const buffer = pinned(getTypeName(part));
    if (isText(buffer.bytes(), "RegExp")) hasRegExp = true;
    else if (isText(buffer.bytes(), "string")) hasString = true;
  }
  if (!hasString && !hasRegExp) return ArgumentType.Other;
  if (hasString && !hasRegExp) return ArgumentType.String;
  if (!hasString && hasRegExp) return ArgumentType.RegExp;
  return ArgumentType.Both;
}

/** tsgolint's `staticArgumentValue`. */
const enum StaticArgumentValueKind {
  Unknown,
  String,
  RegExp,
  Other,
}
type StaticArgumentValue =
  | { readonly kind: StaticArgumentValueKind.Unknown }
  | { readonly kind: StaticArgumentValueKind.String }
  | { readonly kind: StaticArgumentValueKind.RegExp; readonly flags: Bytes }
  | { readonly kind: StaticArgumentValueKind.Other };

/** tsgolint's `isStringLiteral`: the value of an unparenthesized string literal. */
function asStringLiteral(node: Expr): Name | null {
  "use inline";
  const kind = node.kind();
  if (kind.kind === ExprKindTag.String) {
    const value = kind.value;
    if (!node.isParenthesized()) return value;
  }
  return null;
}

/** tsgolint's `isRegExpConstructorCall`: `RegExp(..)`, `new RegExp(..)`, also `RegExp?.(..)`. */
function asRegExpConstructorCall(node: Expr): Call | null {
  const kind = node.kind();
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return null;
  const call = kind.value;
  const callee = call.callee();
  return callee.isIdent("RegExp") ? call : null;
}

/** The variable's initializer, if it's declared with `const`. */
function initializerOfConst(variable: SemanticSymbol): Expr | null {
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  let found: Pat | null = null;
  for (const item of all) {
    const it = newDeclaration(file, item);
    const pat = it.kind === DeclarationTag.Var ? it.value : null;
    if (pat !== null) {
      found = pat;
      break;
    }
  }
  if (found === null) return null;
  const parent = found.parent();
  if (parent.kind === NodeKind.VarDecl) {
    const declaration = parent.value;
    const varKind = declaration.varKind();
    if (varKind === VarKind.Const || varKind === VarKind.AwaitUsing) return declaration.init();
  }
  return null;
}

/** The value of a `RegExp` constructor call, which tsgolint only evaluates if the arguments are string literals. */
function getStaticRegExpConstructorCallValue(node: Expr): StaticArgumentValue {
  const call = asRegExpConstructorCall(node);
  if (call === null) return { kind: StaticArgumentValueKind.Unknown };
  const args = call.args();
  const patternNode = args.first(Expr);
  const flagsNode = args.get(1, Expr);
  const pattern = patternNode !== null ? asStringLiteral(patternNode) : null;
  const flags = flagsNode !== null ? asStringLiteral(flagsNode) : null;
  if ((patternNode !== null) !== (pattern !== null) || (flagsNode !== null) !== (flags !== null)) {
    return { kind: StaticArgumentValueKind.Unknown };
  }
  if (
    pattern !== null &&
    caught((): Pinned<Regex> => Regex.fromBytes(pattern.bytes(), NOTHING), ThrownValidatorSyntaxError) instanceof ThrownValidatorSyntaxError
  ) {
    return { kind: StaticArgumentValueKind.Unknown };
  }
  return { kind: StaticArgumentValueKind.RegExp, flags: flags !== null ? flags.bytes() : NOTHING };
}

/** tsgolint's `getStaticArgumentValue`. */
function getStaticArgumentValue(node: Expr): StaticArgumentValue {
  const visited = pinned(IdSet.new<SemanticSymbol>());
  for (;;) {
    const kind = node.kind();
    let expr: Expr;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.String:
          return { kind: StaticArgumentValueKind.String };
        case ExprKindTag.Regex: {
          const literal = kind.value;
          return { kind: StaticArgumentValueKind.RegExp, flags: literal.flags() };
        }
        case ExprKindTag.Number:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Null:
          return { kind: StaticArgumentValueKind.Other };
        case ExprKindTag.Template: {
          const template = kind.value;
          if (template.quasiCount() === 1) return { kind: StaticArgumentValueKind.Other };
          break;
        }
        case ExprKindTag.As:
          expr = kind.expr;
          break matched;
        case ExprKindTag.AsConst:
          expr = kind.value;
          break matched;
        case ExprKindTag.NonNull:
          expr = kind.value;
          break matched;
        case ExprKindTag.Ident: {
          const it = findVariableOf(node);
          const variable = it !== null && visited.insert(it) ? it : null;
          const initializer = variable !== null ? initializerOfConst(variable) : null;
          if (initializer === null) return { kind: StaticArgumentValueKind.Unknown };
          expr = initializer;
          break matched;
        }
      }
      return getStaticRegExpConstructorCallValue(node);
    }
    node = expr;
  }
}

/**
 * `new RegExp(/a/g)`, also with `undefined` as the flags. tsgolint treats it as a pattern without flags, so its fix
 * would return one match where `match` returned all of them.
 */
function isRegExpOfGlobalLiteral(node: Expr): boolean {
  const call = asRegExpConstructorCall(node);
  if (call === null) return false;
  const args = call.args();
  const expr = args.get(1, Expr);
  const exprKind = expr !== null ? expr.kind() : null;
  const keepsFlagsOfLiteral =
    exprKind === null || (exprKind !== null && exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Void)
      ? true
      : exprKind !== null && exprKind.kind === ExprKindTag.Ident
        ? exprKind.value.is("undefined")
        : false;
  if (!keepsFlagsOfLiteral) return false;
  const argsExpr = args.first(Expr);
  const exprKind2 = argsExpr !== null ? argsExpr.kind() : null;
  return exprKind2 !== null && exprKind2.kind === ExprKindTag.Regex && containsChar(exprKind2.value.flags(), ch("g"));
}

/** True if the syntax proves that there's no `g` flag. False means there may or may not be one. */
function definitelyDoesNotContainGlobalFlag(node: Expr): boolean {
  if (node.file.language.isOxlint) {
    // tsgolint only looks at the syntax of the flags.
    const call = asRegExpConstructorCall(node);
    if (call === null) return false;
    const args = call.args().get(1, Expr);
    const exprKind = args !== null ? args.kind() : null;
    if (exprKind === null) return true;
    if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
      const flags = exprKind.value;
      return !containsChar(flags.bytes(), ch("g"));
    }
    if (exprKind !== null && exprKind.kind === ExprKindTag.Ident) return exprKind.value.is("undefined");
    if (exprKind !== null && exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Void) return true;
    return false;
  }
  const kind = node.kind();
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return false;
  const call = kind.value;
  if (node.isChainRoot() || !call.callee().isIdent("RegExp")) return false;
  const flags = call.args().get(1, Expr);
  if (flags === null) return true;
  const value = getStaticValue(flags, fileScope(node.file));
  if (value === null) return false;
  const self_ = staticValueAsStr(value);
  return !(self_ !== null && containsChar(self_, ch("g")));
}

/**
 * tsgolint's `buildStringToRegExpLiteral`, which puts a `\` before every `/`. Unlike tsgolint, this doesn't escape a
 * `/` that's already escaped, and it prints an empty pattern or a line terminator the way `source` does.
 */
function buildStringToRegExpLiteral(regExp: Pinned<Regex>, pattern: Bytes): Buf {
  const literal = pinned(new Buf(pattern.length + 4));
  literal.push(ch("/"));
  if (pattern.length === 0 || indexOfAny(pattern, letters("\n\r\xe2")) !== null) {
    literal.add(regExp.source);
  } else {
    let isEscaped: boolean = false;
    for (const byte of pattern) {
      if (byte === ch("/") && !isEscaped) literal.push(ch("\\"));
      isEscaped = !isEscaped && byte === ch("\\");
      literal.push(byte);
    }
  }
  literal.push(ch("/"));
  return literal.moved();
}

/**
 * tsgolint's `IsStrongPrecedenceNode`, which also accepts a whole optional chain and a template without substitutions.
 * Unlike tsgolint, this rejects `new C`, because `new C.exec(a)` is `new (C.exec)(a)`.
 */
function isStrongPrecedenceNode(node: Expr): boolean {
  switch (node.tag()) {
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Number:
    case ExprTag.String:
    case ExprTag.BigInt:
    case ExprTag.Regex:
    case ExprTag.Ident:
    case ExprTag.Array:
    case ExprTag.Object:
    case ExprTag.Call:
    case ExprTag.Dot:
    case ExprTag.Index:
    case ExprTag.TaggedTemplate:
    case ExprTag.Instantiation:
      return true;
    case ExprTag.New: {
      const kind = node.kind();
      if (kind.kind === ExprKindTag.New) {
        const call = kind.value;
        if (call.closeParen() !== null) return true;
      }
      return false;
    }
    case ExprTag.Template: {
      const kind = node.kind();
      if (kind.kind === ExprKindTag.Template) {
        const template = kind.value;
        if (template.quasiCount() === 1) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * tsgolint's `isWeakPrecedenceParent`, which also accepts an assignment and `,`, but not `typeof`, `void` and
 * `delete`.
 */
function isWeakPrecedenceParent(node: Expr): boolean {
  const nodeParent = node.parent();
  if (nodeParent.kind !== NodeKind.Expr) return false;
  const parent = nodeParent.value;
  const kind = parent.kind();
  switch (kind.kind) {
    case ExprKindTag.Unary: {
      const op = kind.op;
      return !(op === UnOp.Typeof || op === UnOp.Void || op === UnOp.Delete);
    }
    case ExprKindTag.Binary:
    case ExprKindTag.Assign:
    case ExprKindTag.Cond:
    case ExprKindTag.Await:
      return true;
    case ExprKindTag.Dot:
      return kind.obj.eq2(node);
    case ExprKindTag.Index:
      return kind.obj.eq2(node);
    case ExprKindTag.Call:
      return kind.value.callee().eq2(node);
    case ExprKindTag.New:
      return kind.value.callee().eq2(node);
    case ExprKindTag.TaggedTemplate:
      return kind.value.callee().eq2(node);
    default:
      return false;
  }
}

/**
 * The code of an inner node in tsgolint's `buildWrappingFix`. It keeps its own parentheses, or gets new ones if it
 * isn't a strong precedence node.
 */
function innerCode(node: Expr): Cow<Bytes, Pinned<Buf>> {
  if (node.isParenthesized()) return { kind: CowKind.Borrowed, value: slice(node.file, node.outerSpan()) };
  if (isStrongPrecedenceNode(node)) return { kind: CowKind.Borrowed, value: node.text() };
  return { kind: CowKind.Owned, value: pinned(concat(letters("("), node.text(), letters(")"))) };
}

/**
 * tsgolint's `buildWrappingFix`. Unlike tsgolint, this adds a `;` before code that would otherwise continue the
 * previous statement.
 */
function buildWrappingFix(fixer: File, node: Expr, code: Pinned<Buf>): Fix {
  if (isWeakPrecedenceParent(node) && !node.isParenthesized()) {
    code.insert(0, ch("("));
    code.push(ch(")"));
  }
  if (code.length > 0 && (code.room[0] === 40 || code.room[0] === 91 || code.room[0] === 96 || code.room[0] === 47)) {
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: node }));
    let statement: Stmt | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const stmt = nodeAsStmt(next);
      if (stmt !== null) {
        statement = stmt;
        break;
      }
    }
    if (
      statement !== null &&
      statement.tag() === StmtTag.Expr &&
      statement.span().start === node.span().start &&
      needsPrecedingSemicolon(node)
    )
      code.insert(0, ch(";"));
  }
  return fixerReplace<Expr, Pinned<Buf>>(fixer, node, code);
}
