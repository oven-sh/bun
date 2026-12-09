"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isSame } from "../../../../rust/bytes.ts";
import { USIZE_MAX, isSomeAnd, orNull } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, indexOfAny, isValidUtf8 } from "../../../bun-core/string/immutable.ts";
import { pushCodepointWtf8Joined } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, slice } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import { type Ast, type Node as RegexAstNode, type RegexAstKind, RegexAstKindKind } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind as LintRuleKind, Message, Meta, On, PRESETS_STYLISTIC_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { DeclarationTag, type SemanticSymbol, fileScope, newDeclaration, variables } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import type { Queries } from "../../types/index.ts";
import { nameOfTsSymbol } from "../../types/locate.ts";
import { TsNode } from "../../types/node.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { getStaticValue } from "../../utils/eslint-utils/get-static-value.ts";
import { staticValueAsNumber, staticValueAsRegex } from "../../utils/eslint-utils/static-value.ts";
import { isStaticMemberAccessOfValue_ExprExprStr } from "../../utils/ts-utils/member-access.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { query } from "../../../model/lint/ast.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import type { NodeRef } from "../../../sema/check/services/vocabulary.ts";
import { BinOp, Chain, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind, kindIsFunctionLike } from "../../../sema/node.ts";

/** Enforce `includes` method over `indexOf` method. */
export class PreferIncludes implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-includes", LintRuleKind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_STYLISTIC_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Binary, ExprTag.Call]);
  }

  /** `a.indexOf(b) !== -1` */
  checkComparison(compareNode: Expr, cx: Pinned<Cx<PreferIncludes>>): void {
    const kind = compareNode.kind();
    if (kind.kind !== ExprKindTag.Binary) return;
    const { op, left: callNode, right } = kind;
    let negative: boolean;
    let number: number;
    switch (op) {
      case BinOp.NotEqEq:
      case BinOp.NotEq:
      case BinOp.Gt:
        negative = false;
        number = -1;
        break;
      case BinOp.Ge:
        negative = false;
        number = 0;
        break;
      case BinOp.EqEqEq:
      case BinOp.EqEq:
      case BinOp.Le:
        negative = true;
        number = -1;
        break;
      case BinOp.Lt:
        negative = true;
        number = 0;
        break;
      default:
        return;
    }
    const negative2 = negative;
    const callNodeKind = callNode.kind();
    if (callNodeKind.kind !== ExprKindTag.Call) return;
    const call = callNodeKind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    // tsgolint requires the call on the left to be unparenthesized.
    if (isOxlint && callNode.isParenthesized()) return;
    // Upstream's selector matches every `MemberExpression` directly in the call, including arguments. tsgolint only
    // matches the callee.
    const candidates = isOxlint ? 1 : USIZE_MAX;
    const all: Lasting<Expr[]> = [call.callee()];
    const iterator: Pinned<Iter<Expr>> = call.args().intoIter();
    let count = 0;
    const vec = pinned(new Vec<Expr>());
    vec.add(all);
    for (let node: Expr | null = iterator.next(Expr); node !== null; node = iterator.next(Expr)) vec.push(node);
    for (const node of vec.all()) {
      if (count >= candidates) break;
      count++;
      if (isOxlint) {
        // An unparenthesized property access whose name isn't the private `#indexOf`.
        const kind = node.kind();
        if (!(
          kind.kind === ExprKindTag.Dot &&
          kind.name.name.is("indexOf") &&
          !node.isParenthesized() &&
          tsgolintIsNumberLiteral(right, number)
        ))
          continue;
      } else {
        // `(a?.indexOf)(b)` calls a `ChainExpression`.
        const tag = node.tag();
        if (!(
          (tag === ExprTag.Dot || tag === ExprTag.Index) &&
          !node.isChainRoot() &&
          isStaticMemberAccessOfValue_ExprExprStr(node, ["indexOf"]) &&
          preferIncludesIsNumber(right, number)
        ))
          continue;
      }
      const kind = node.kind();
      let property: Span;
      let symbol: TsSymbol | null;
      if (kind.kind === ExprKindTag.Dot) {
        property = kind.name.span();
        symbol = nameOfTsSymbol(node);
      } else if (kind.kind === ExprKindTag.Index) {
        const index = kind.index;
        property = index.span();
        symbol = index.tsSymbol();
      } else {
        continue;
      }
      const property22 = property;
      const symbol2 = symbol;
      if (symbol2 === null) continue;
      const file = symbol2.file;
      const declarations = query(file, q => q.declarations(symbol2.id));
      const file2 = symbol2.file;
      const declarations2 = query(file2, q => q.declarations(symbol2.id));
      if (0 >= declarations2.length) continue;
      const file3 = symbol2.file;
      const declarations3 = query(file3, q => q.declarations(symbol2.id));
      if (!declarations3.every(x => hasMatchingIncludesMethod(TsNode.of(file3, x)))) continue;
      const report = pinned(cx.report(compareNode, PREFER_INCLUDES).claims(compareNode));
      let reportLives = true;
      try {
        // `a?.indexOf(b) !== -1` isn't equivalent to `a?.includes(b)`, but tsgolint rewrites it anyway.
        if (callNode.isChainRoot() && !isOxlint) continue;
        reportLives = false;
        const gone = pinned(
          report.fix(fixer => {
            const fixes = pinned(
              vecOf([
                pinned(fixerReplace(fixer, property22, "includes")),
                pinned(fixerRemove(fixer, Span.new(callNode.span().end, compareNode.span().end))),
              ]),
            );
            if (negative2) fixes.push(pinned(fixerInsertBefore(fixer, callNode, "!")));
            return fixes;
          }),
        );
        gone.drop();
      } finally {
        if (reportLives) report.drop();
      }
    }
  }

  /** `/bar/.test(foo)` */
  checkTestCall(callNode: Expr, cx: Pinned<Cx<PreferIncludes>>): void {
    const kind = callNode.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const callee = call.callee();
    const calleeKind = callee.kind();
    if (calleeKind.kind !== ExprKindTag.Dot) return;
    const { obj, name, chain } = calleeKind;
    if (!name.name.isAny(["test", "#test"]) || callee.isChainRoot()) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // tsgolint requires an unparenthesized property access whose name isn't the private `#test`.
    if (isOxlint && (callee.isParenthesized() || !name.name.is("test"))) return;
    const argument = call.args().first(Expr);
    if (!(argument !== null && call.args().getLen(Expr) === 1)) return;
    // tsgolint uses the pattern's source text and neither evaluates nor parses it.
    let resolved: [Expr, Cow<Bytes, Pinned<Buf>>] | null;
    if (isOxlint) {
      const resolveRegexPattern = tsgolintResolveRegexPattern(obj);
      resolved = resolveRegexPattern !== null ? [resolveRegexPattern[0], { kind: CowKind.Borrowed, value: resolveRegexPattern[1] }] : null;
    } else {
      const regExp = parseRegExp(obj, letters("ig"));
      resolved = regExp !== null ? [obj, { kind: CowKind.Owned, value: regExp }] : null;
    }
    if (resolved === null) return;
    const [regex, text] = resolved;
    const includes = getConstrainedTypeAtLocation(argument).getProperty(letters("includes"));
    if (includes === null) return;
    const file = includes.file;
    const declarations = query(file, (q: Queries): Lasting<NodeRef[]> => q.declarations(includes.id));
    const includesFile = includes.file;
    const declarations2 = query(includesFile, (q: Queries): Lasting<NodeRef[]> => q.declarations(includes.id));
    if (0 >= declarations2.length) return;
    const gone = pinned(
      cx.report(callNode, PREFER_STRING_INCLUDES).fix((fixer: File): Pinned<Fix> | null => {
        if (isOxlint) return tsgolintFixTestCall(fixer, callNode, obj, regex, argument, cowDeref_U8s(text));
        const kind = argument.kind();
        let needsParen: boolean;
        switch (kind.kind) {
          case ExprKindTag.String:
          case ExprKindTag.Number:
          case ExprKindTag.BigInt:
          case ExprKindTag.Regex:
          case ExprKindTag.True:
          case ExprKindTag.False:
          case ExprKindTag.Null:
          case ExprKindTag.Template:
          case ExprKindTag.Ident:
            needsParen = false;
            break;
          case ExprKindTag.Dot:
          case ExprKindTag.Index:
          case ExprKindTag.Call:
            needsParen = argument.isChainRoot();
            break;
          default:
            needsParen = true;
        }
        const open = needsParen ? letters("(") : NOTHING;
        const close = needsParen ? letters(")") : NOTHING;
        const dot = chain === Chain.Start ? letters("?.") : letters(".");
        const escaped = pinned(escapeString(cowDeref_U8s(text)));
        return fixerReplace<Expr, Pinned<Buf>>(
          fixer,
          callNode,
          concat(open, argument.text(), close, dot, letters("includes('"), escaped.bytes(), letters("')")),
        );
      }),
    );
    gone.drop();
  }

  static new(given: Lasting<Json[]>): PreferIncludes {
    return new PreferIncludes();
  }

  onExpr(expr: Expr, cx: Pinned<Cx<PreferIncludes>>): void {
    "use inline";
    const tag = expr.tag();
    if (tag === ExprTag.Binary) {
      this.checkComparison(expr, cx);
      return;
    }
    if (tag === ExprTag.Call) this.checkTestCall(expr, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_INCLUDES: Message = Message.new("preferIncludes", "Use 'includes()' method instead.");
const PREFER_STRING_INCLUDES: Message = Message.new("preferStringIncludes", "Use `String#includes()` method with a string instead.");

function preferIncludesIsNumber(node: Expr, value: number): boolean {
  const staticValue2 = getStaticValue(node, fileScope(node.file));
  const x = staticValue2 !== null ? staticValueAsNumber(staticValue2) : null;
  return x !== null && x === value;
}

/** tsgolint's `isNumberLiteral`: a numeric literal, or `-` before one. Nothing is evaluated. */
function tsgolintIsNumberLiteral(node: Expr, value: number): boolean {
  if (node.isParenthesized()) return false;
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus) {
    const operand = kind.operand;
    if (!!operand.isParenthesized()) return false;
    const operandNumber = operand.asNumber();
    return operandNumber !== null && -operandNumber === value;
  }
  const nodeNumber = node.asNumber();
  return nodeNumber !== null && nodeNumber === value;
}

/** `param.getText()`: the name, the question token and the type in one string. */
function getText(param: TsNode): Cow<Bytes, Pinned<Buf>> {
  const text = param.getSourceText();
  if (text.length !== 0) return { kind: CowKind.Borrowed, value: text };
  // TODO(api): replace with types::TsNode::get_source_text, which returns nothing for the default library. Every
  // `indexOf` and `includes` parameter there is written `name?: T`.
  const text2 = pinned(new Buf());
  if (param.hasDotDotDotToken()) text2.addShort(0x2e2e2en, 3);
  const name = param.getName();
  if (name !== null) text2.add(name.text());
  if (param.hasQuestionToken()) text2.push(ch("?"));
  const ty = param.typeNode();
  if (ty !== null) {
    text2.addShort(0x203an, 2);
    text2.add(ty.getTypeFromTypeNode().toText().bytes());
  }
  return { kind: CowKind.Owned, value: text2 };
}

function hasSameParameters(nodeA: TsNode, nodeB: TsNode): boolean {
  if (!(kindIsFunctionLike(nodeA.kind()) && kindIsFunctionLike(nodeB.kind()))) return false;
  const children = query(nodeA.file, q => q.nodeChildren(nodeA.raw));
  let count = 0;
  for (const item of children) {
    if (TsNode.new(nodeA.file, nodeA.raw.file, item).kind() !== SemaNodeKind.Parameter) continue;
    count++;
  }
  const children3 = query(nodeB.file, q => q.nodeChildren(nodeB.raw));
  let count3 = 0;
  for (const item of children3) {
    if (TsNode.new(nodeB.file, nodeB.raw.file, item).kind() !== SemaNodeKind.Parameter) continue;
    count3++;
  }
  if (count !== count3) return false;
  const children2 = query(nodeA.file, q => q.nodeChildren(nodeA.raw));
  const children4 = query(nodeB.file, q => q.nodeChildren(nodeB.raw));
  const all = pinned(new Vec<TsNode>());
  for (const item of children4) {
    const item2 = TsNode.new(nodeB.file, nodeB.raw.file, item);
    if (item2.kind() !== SemaNodeKind.Parameter) continue;
    all.push(item2);
  }
  const tsNodes = all.all();
  let found: boolean = true;
  let count2 = 0;
  for (const item of children2) {
    const param = TsNode.new(nodeA.file, nodeA.raw.file, item);
    if (param.kind() !== SemaNodeKind.Parameter) continue;
    if (count2 >= tsNodes.length) break;
    const i = count2++;
    const self = getText(param);
    const other = getText(tsNodes[i]);
    if (!isSame(cowDeref_U8s(self), cowDeref_U8s(other))) {
      found = false;
      break;
    }
  }
  return found;
}

/** True if the type that declares the `indexOf` method also has an `includes` method with the same parameters. */
function hasMatchingIncludesMethod(indexOfMethodDecl: TsNode): boolean {
  const typeDecl = indexOfMethodDecl.parent();
  if (typeDecl === null) return false;
  const includes = typeDecl.getTypeAtLocation().getProperty(letters("includes"));
  if (includes === null) return false;
  const file = includes.file;
  const declarations = query(file, q => q.declarations(includes.id));
  return declarations.some(x => hasSameParameters(TsNode.of(file, x), indexOfMethodDecl));
}

/** tsgolint's `isSimpleLiteralPattern`, which only looks at the previous character to detect an escape. */
function tsgolintIsSimpleLiteralPattern(pattern: Bytes): boolean {
  let before: u8 = 0;
  for (const byte of pattern) {
    const notSimple = before === ch("\\") ? letters("dDwWsSbBcxu") : letters(".*+?|^$[](){}");
    if (containsChar(notSimple, byte)) return false;
    before = byte;
  }
  return pattern.length !== 0;
}

/** tsgolint's `extractRegexLiteralPattern`: the source text between the slashes of a `/a/` without flags. */
function tsgolintExtractRegexLiteralPattern(node: Expr): Bytes | null {
  const regex = node.asRegex();
  if (!(regex !== null && !node.isParenthesized())) return null;
  const pattern = regex.pattern();
  return regex.flags().length === 0 && tsgolintIsSimpleLiteralPattern(pattern) ? pattern : null;
}

/**
 * tsgolint's `extractRegExpConstructorPattern`: the first argument of `new RegExp("a")`. It doesn't check what
 * `RegExp` resolves to and ignores the other arguments.
 */
function tsgolintExtractRegExpConstructorPattern(node: Expr): Bytes | null {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.New) return null;
  const call = kind.value;
  if (node.isParenthesized() || call.callee().isParenthesized() || !call.callee().isIdent("RegExp")) return null;
  const args = call.args().first(Expr);
  if (!(args !== null && !args.isParenthesized())) return null;
  const argsString = args.asString();
  if (argsString === null) return null;
  const pattern = argsString.bytes();
  return tsgolintIsSimpleLiteralPattern(pattern) ? pattern : null;
}

/**
 * tsgolint's `resolveRegexPattern`, which evaluates nothing. Returns the pattern of `/a/`, or of a variable whose
 * `valueDeclaration` is initialized with that or with `new RegExp("a")`, even if the variable is reassigned later.
 * Also returns the expression the pattern was read from.
 */
function tsgolintResolveRegexPattern(node: Expr): [Expr, Bytes] | null {
  const pattern = tsgolintExtractRegexLiteralPattern(node);
  if (pattern !== null) return [node, pattern];
  if (node.isParenthesized() || node.tag() !== ExprTag.Ident) return null;
  const tsSymbol = node.tsSymbol();
  if (tsSymbol === null) return null;
  const valueDeclaration = tsSymbol.valueDeclaration();
  if (valueDeclaration === null) return null;
  const ast = valueDeclaration.toAst();
  if (!(ast !== null && ast.kind === NodeKind.VarDecl)) return null;
  const declaration = ast.value;
  const init = declaration.init();
  if (init === null) return null;
  const initPattern = tsgolintExtractRegexLiteralPattern(init) ?? tsgolintExtractRegExpConstructorPattern(init);
  if (initPattern === null) return null;
  return [init, initPattern];
}

/**
 * Returns the only string `node` matches, if it's a `RegExp` that matches exactly one string and has none of
 * `excludedFlags`.
 */
function parseRegExp(node: Expr, excludedFlags: Bytes): Pinned<Buf> | null {
  const evaluated = getStaticValue(node, fileScope(node.file));
  if (evaluated === null) return null;
  const regex = staticValueAsRegex(evaluated);
  if (regex === null) return null;
  const pattern = regex[0];
  const flags: Bytes = regex[1];
  if (indexOfAny(flags, excludedFlags) !== null) return null;
  const ast: Pinned<Ast> | null = orNull(() => parsePattern(pattern, Mode.fromFlags(flags), Options.default()), ThrownValidatorSyntaxError);
  if (ast === null) return null;
  const kind: RegexAstKind = ast.pattern().kind();
  if (kind.kind !== RegexAstKindKind.Pattern) return null;
  const alternatives = kind.alternatives;
  if (alternatives.len() !== 1) return null;
  const alternativesNode: RegexAstNode | null = alternatives.first();
  if (alternativesNode === null) return null;
  const alternativesNodeKind: RegexAstKind = alternativesNode.kind();
  if (alternativesNodeKind.kind !== RegexAstKindKind.Alternative) return null;
  const elements = alternativesNodeKind.elements;
  const text = pinned(new Buf(elements.len()));
  const iterator = pinned(elements.intoIter());
  for (let element = iterator.next(); element !== null; element = iterator.next()) {
    const kind: RegexAstKind = element.kind();
    if (kind.kind !== RegexAstKindKind.Character) return null;
    // Without the `u` flag a character outside the BMP is parsed as two surrogates.
    pushCodepointWtf8Joined(text, kind.value);
  }
  return text;
}

function escapeString(text: Bytes): Buf {
  const out = pinned(new Buf(text.length));
  for (const byte of text) {
    switch (byte) {
      case 0:
        out.addShort(0x305cn, 2);
        break;
      case 9:
        out.addShort(0x745cn, 2);
        break;
      case 10:
        out.addShort(0x6e5cn, 2);
        break;
      case 11:
        out.addShort(0x765cn, 2);
        break;
      case 12:
        out.addShort(0x665cn, 2);
        break;
      case 13:
        out.addShort(0x725cn, 2);
        break;
      case ch("'"):
        out.addShort(0x275cn, 2);
        break;
      case ch("\\"):
        out.addShort(0x5c5cn, 2);
        break;
      default:
        out.push(byte);
    }
  }
  return out.moved();
}

/** tsgolint's `escapeString`. It copies the pattern's source text and only escapes `'`. */
function tsgolintEscapeString(text: Bytes): Buf {
  "use inline";
  const out = pinned(new Buf(text.length));
  for (const byte of text) {
    if (byte === ch("'")) out.push(ch("\\"));
    out.push(byte);
  }
  return out.moved();
}

/**
 * Evaluates the string literal `'{body}'` as module code. Returns `null` if that isn't a valid literal, or if it has
 * an escape that `tsgolintIsSimpleLiteralPattern` never accepts.
 */
function stringLiteralValue(body: Bytes): Pinned<Buf> | null {
  const value = pinned(new Buf(body.length));
  let rest = body;
  for (;;) {
    if (rest.length < 1) break;
    const byte = rest[0];
    const after = cut(rest, 1);
    rest = after;
    if (byte === ch("'") || byte === 10 || byte === 13) return null;
    if (byte === ch("\\")) {
      if (rest.length < 1) return null;
      const escaped = rest[0];
      const after = cut(rest, 1);
      rest = after;
      let x2: u8;
      matched: {
        switch (escaped) {
          case ch("n"):
            x2 = 10;
            break matched;
          case ch("t"):
            x2 = 9;
            break matched;
          case ch("r"):
            x2 = 13;
            break matched;
          case ch("b"):
            x2 = 8;
            break matched;
          case ch("v"):
            x2 = 11;
            break matched;
          case ch("f"):
            x2 = 12;
            break matched;
          case ch("0"):
            if (!(rest.length > 0 && isAsciiDigit(rest[0]))) {
              // An octal escape, `\x`, `\u`, a line continuation.
              x2 = 0;
              break matched;
            }
            break;
        }
        if (
          (escaped >= ch("0") && escaped <= ch("9")) ||
          escaped === ch("x") ||
          escaped === ch("u") ||
          escaped === 10 ||
          escaped === 13 ||
          escaped >= 128
        )
          return null;
        x2 = escaped;
      }
      value.push(x2);
    } else {
      value.push(byte);
    }
  }
  return value;
}

/**
 * True if every read of the variable sees a `RegExp` that matches only `value`: only its declarations write it, and
 * every initializer is such a `RegExp`. A type declaration with the same name is ignored.
 */
function isAlwaysRegExpOf(symbol: SemanticSymbol, value: Bytes): boolean {
  if (!!symbol.hasModifyingReferences()) return false;
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const found = all.every(item => {
    const declaration = newDeclaration(file, item);
    if (declaration.kind === DeclarationTag.Var) {
      const pat = declaration.value;
      const parent = pat.parent();
      if (parent.kind === NodeKind.VarDecl) {
        const declaration = parent.value;
        const init = declaration.init();
        return init === null || isSomeAnd(parseRegExp(init, letters("igy")), regExp => isSame(regExp.bytes(), value));
      }
      return false;
    }
    if (declaration.kind === DeclarationTag.Interface || declaration.kind === DeclarationTag.TypeAlias) return true;
    return false;
  });
  return found;
}

/**
 * tsgolint's fix for `/a/.test(b)`: `b`'s source text after the `(`, then `.includes('a')` with the pattern's source
 * text. `regex` is where tsgolint reads the pattern: `object`, or the initializer of the variable `object` refers to.
 * Returns `null` where tsgolint's fix changes behavior or doesn't parse: `regex` isn't a `RegExp` without `i`, `g` or
 * `y` that matches exactly one string, the variable is reassigned, or `b` is a spread.
 */
function tsgolintFixTestCall(fixer: File, callNode: Expr, object: Expr, regex: Expr, argument: Expr, pattern: Bytes): Pinned<Fix> | null {
  let needsParens = !argument.isParenthesized();
  if (needsParens) {
    const kind = argument.kind();
    switch (kind.kind) {
      case ExprKindTag.Spread:
        // `\0` before a digit is an octal escape.
        return null;
      case ExprKindTag.Ident:
      case ExprKindTag.String:
      case ExprKindTag.Number:
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
      case ExprKindTag.Call:
        needsParens = false;
        break;
      case ExprKindTag.Template: {
        const template = kind.value;
        needsParens = !template.getExprs().isEmpty(Expr);
        break;
      }
      default:
        needsParens = true;
    }
  }
  const value = parseRegExp(regex, letters("igy"));
  if (!(value !== null && isValidUtf8(value.bytes()))) return null;
  if (object.tag() === ExprTag.Ident) {
    const objectSymbol = object.symbol();
    if (!(objectSymbol !== null && isAlwaysRegExpOf(objectSymbol, value.bytes()))) return null;
  }
  const patternSource = pinned(tsgolintEscapeString(pattern));
  const literalValue = stringLiteralValue(patternSource.bytes());
  let escaped: Pinned<Buf>;
  if (literalValue !== null && isSame(literalValue.bytes(), value.bytes())) {
    escaped = patternSource;
  } else {
    if (containsChar(value.bytes(), 0)) return null;
    escaped = escapeString(value.bytes());
  }
  let open: Bytes;
  let close: Bytes;
  if (needsParens) {
    open = letters("(");
    close = letters(")");
  } else {
    open = NOTHING;
    close = NOTHING;
  }
  const argumentText = slice(fixer, argument.outerSpan());
  return fixerReplace<Expr, Pinned<Buf>>(
    fixer,
    callNode,
    concat(open, argumentText, close, letters(".includes('"), escaped.bytes(), letters("')")),
  );
}
