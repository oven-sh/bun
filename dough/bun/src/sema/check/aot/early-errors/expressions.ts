"use on demand";
"use among threads";
import { indexOfChar } from "../../../../../rust/buf.ts";
import { cut } from "../../../../../rust/bytes.ts";
import { pinned } from "../../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { KNOWN_arguments } from "../../../atom.ts";
import { type BoundInInArena, ParentKind } from "../../../bind/index.ts";
import { checkerIsInCompileBuild } from "../compiled-file.ts";
import { isInClassInitializer, isNewTargetOutsideFunction, superEarlyErrorCode } from "./error-classes.ts";
import { checkTargetEarlyErrors } from "./patterns.ts";
import { earlyErrorAt, earlyErrorOnNode, earlyGrammarErrorAt, earlyGrammarErrorOnNode } from "./sink.ts";
import { isStrictModeCode, namesMemberOfContainer } from "./syntax-class.ts";
import { decoratorPosition, invalidSyntaxInDecorator } from "../../decorators.ts";
import { operatorText, spanOfExpr, startOf } from "../../errors.ts";
import { checkPrivateNames, classesEnclosingPrivateName, declarationNameAt, enclosingClasses } from "../../errors-access.ts";
import { checkGrammarYieldExpression } from "../../errors-grammar.ts";
import { checkGrammarAwaitExpression } from "../../errors-statements.ts";
import type { Checker } from "../../flow.ts";
import { checkGrammarObjectLiteralExpression } from "../../grammarchecks.ts";
import { atoms as check_Atoms, checkerBound, checkerHir, exprsByKind } from "../../index.ts";
import { spanOfToken } from "../../related.ts";
import { type Arg, ArgKind, Reported } from "../../sink.ts";
import { endOfExpr } from "../../spans.ts";
import {
  BinOp,
  Chain,
  DEFAULT_IN_OBJECT,
  DELETES_A_NAME,
  type DecoratorOwner,
  type ExprId,
  ExprKindTag,
  ExprTag,
  type JsxId,
  ODD_PRIVATE_NAME,
  ODD_TARGET,
  type PropKey,
  PropKeyKind,
  PropKind,
  SUSPENDS_IN_PARAMETERS,
  UnOp,
  exprIdFrom,
  exprIdIsSome,
  fileInIdAt,
  fileInNamePos,
  isParenthesized,
  propIdFrom,
} from "../../../hir.ts";
import { EXPR_FLAGS_PRIVATE_NAME, fileInExprFlags, fileInSkipTypeAssertions } from "../../../hir/expr-flags.ts";
import { isProtoSetter } from "../../../hir/runtime-syntax.ts";
import {
  type FileInInArena,
  Kind,
  type Node,
  NodeDataKind,
  Part,
  exprIdToNode,
  kindIsAccessExpression,
  kindIsFunctionLike,
  nodeToNode,
  nodeWith,
} from "../../../node.ts";
import type { FileId } from "../../../program.ts";

export function isReached(bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  return bound.parentOfExpr(e).kind !== ParentKind.None;
}

function isPrivateAccess(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  "use inline";
  return hir.exprs[e].kind.kind === ExprKindTag.Dot && (fileInExprFlags(hir, e) & EXPR_FLAGS_PRIVATE_NAME) !== 0;
}

function logicalOperator(hir: Pinned<FileInInArena>, e: ExprId): BinOp | null {
  "use inline";
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.And)) return kind.op;
  return null;
}

function isOperandOfNew(hir: Pinned<FileInInArena>, importCall: ExprId): boolean {
  let child: Node = hir.node<ExprId>(importCall, exprIdToNode);
  let parent: Node = hir.parent(child);
  while (kindIsAccessExpression(hir.withKind(parent)) && hir.expression(parent) === child) {
    const nextParent = hir.parent(parent);
    child = parent;
    parent = nextParent;
  }
  return hir.withKind(parent) === Kind.NewExpression && hir.expression(parent) === child;
}

function commaExpressionName(hir: Pinned<FileInInArena>, name: PropKey): ExprId | null {
  if (name.kind !== PropKeyKind.Computed) return null;
  const expression = name.value;
  const kind = hir.exprs[expression].kind;
  const isCommaExpression = kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma;
  return isCommaExpression && !isParenthesized(hir, expression) ? expression : null;
}

function mayHaveObjectLiteralEarlyErrors(hir: Pinned<FileInInArena>): boolean {
  const oddSyntax = DEFAULT_IN_OBJECT | ODD_PRIVATE_NAME | ODD_TARGET;
  if ((hir.rareSyntax & oddSyntax) !== 0 || (hir.modifiersOfProps !== null ? hir.modifiersOfProps.all() : []).length !== 0) return true;
  let protoSetters: u32 = 0;
  for (const prop of hir.props) {
    if (prop.postfixToken !== 0 || commaExpressionName(hir, prop.key) !== null) return true;
    protoSetters = (protoSetters + bitOf(isProtoSetter(prop))) >>> 0;
  }
  return protoSetters > 1;
}

function isInParameterDecorator(hir: Pinned<FileInInArena>, node: Node): boolean {
  const above = hir.parent(node);
  let below: Node = node;
  let next: Node = above;
  for (;;) {
    const kind = hir.withKind(next);
    switch (kind) {
      case Kind.Parameter:
        if (hir.data(below).kind === NodeDataKind.Modifier) return true;
        return false;
      case Kind.SourceFile:
      case Kind.Unknown:
      case Kind.ClassStaticBlockDeclaration:
        return false;
    }
    if (kindIsFunctionLike(kind)) return false;
    const nextParent = hir.parent(next);
    below = next;
    next = nextParent;
  }
}

export function isAwaitRefusedAt(self: Checker, file: FileId, node: Node): boolean {
  const hir = checkerHir(self, file);
  return checkerIsInCompileBuild(self, file) && (hir.rareSyntax & SUSPENDS_IN_PARAMETERS) !== 0 && isInParameterDecorator(hir, node);
}

export function checkExpressionEarlyErrors(self: Checker, file: FileId): void {
  checkTargetEarlyErrors(self, file);
  checkArgumentsEarlyErrors(self, file);
  checkPrivateNameEarlyErrors(self, file);
  checkDeleteEarlyErrors(self, file);
  checkObjectLiteralEarlyErrors(self, file);
  checkDecoratorEarlyErrors(self, file);
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const index = exprsByKind(self, file);
  for (const e of index.of(ExprTag.Super)) {
    if (!isReached(bound, e)) continue;
    checkSuperEarlyErrors(self, file, e);
  }
  for (const e of index.of(ExprTag.NewTarget)) {
    if (!isReached(bound, e)) continue;
    checkNewTargetEarlyErrors(self, file, e);
  }
  for (const e of index.of(ExprTag.Binary)) {
    if (!isReached(bound, e)) continue;
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Nullish) checkMixedNullishOperators(self, file, e, kind.left, kind.right);
  }
  for (const e of index.of(ExprTag.Await)) {
    if (!isReached(bound, e)) continue;
    checkGrammarAwaitExpression(self, file, e);
  }
  for (const e of index.of(ExprTag.Yield)) {
    if (!isReached(bound, e)) continue;
    checkGrammarYieldExpression(self, file, e);
  }
  for (const e of index.of(ExprTag.ImportCall)) {
    if (!isReached(bound, e)) continue;
    checkImportCallEarlyErrors(self, file, e);
  }
  for (const e of index.of(ExprTag.Regex)) {
    if (!isReached(bound, e)) continue;
    checkRegexpFlagEarlyErrors(self, file, e);
  }
  for (const e of index.of(ExprTag.TaggedTemplate)) {
    if (!isReached(bound, e)) continue;
    checkTagBehindAssertion(self, file, e);
  }
  for (const e of index.of(ExprTag.Jsx)) {
    if (!isReached(bound, e)) continue;
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Jsx) checkJsxAttributeEarlyErrors(self, file, kind.value);
  }
}

function checkSuperEarlyErrors(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const node = hir.node<ExprId>(e, exprIdToNode);
  const parent = hir.parent(hir.node<ExprId>(e, exprIdToNode));
  const isConstructed = hir.withKind(parent) === Kind.NewExpression && hir.expression(parent) === node;
  const code = isConstructed ? 1034 : superEarlyErrorCode(hir, node);
  if (code !== null) earlyErrorAt(self, spanOfExpr(self, file, e), code, []);
}

function checkTagBehindAssertion(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.TaggedTemplate) return;
  const call = kind.value;
  const tag = hir.calls[call].callee;
  const kind2 = hir.exprs[tag].kind;
  if (kind2.kind !== ExprKindTag.NonNull) return;
  const operand = kind2.value;
  const kind3 = hir.exprs[operand].kind;
  const chain =
    kind3.kind === ExprKindTag.Dot || kind3.kind === ExprKindTag.Index
      ? kind3.chain
      : kind3.kind === ExprKindTag.Call
        ? hir.calls[kind3.value].chain
        : Chain.No;
  if (chain !== Chain.No && !isParenthesized(hir, operand) && !isParenthesized(hir, tag)) {
    earlyErrorAt(self, spanOfExpr(self, file, e), 1358, []);
  }
}

function checkRegexpFlagEarlyErrors(self: Checker, file: FileId, e: ExprId): void {
  const kind = checkerHir(self, file).exprs[e].kind;
  if (kind.kind !== ExprKindTag.Regex) return;
  const flags = kind.flags;
  const atoms = check_Atoms(self);
  const atomsFlags = atoms.bytes(flags);
  const end = spanOfExpr(self, file, e)[2];
  for (let index = 0; index < atomsFlags.length; index++) {
    const flag = atomsFlags[index];
    const earlier = cut(atomsFlags, 0, index);
    let code: u32;
    if (!(flag === 100 || flag === 103 || flag === 105 || flag === 109 || flag === 115 || flag === 117 || flag === 118 || flag === 121)) {
      code = 1499;
    } else if (indexOfChar(earlier, flag) !== null) {
      code = 1500;
    } else if ((flag === 117 || flag === 118) && earlier.some(x => x === 117 || x === 118)) {
      code = 1502;
    } else {
      continue;
    }
    const start = (end - ((atomsFlags.length - index) >>> 0)) >>> 0;
    earlyErrorAt(self, [file, start, (start + 1) >>> 0], code, []);
  }
}

function checkNewTargetEarlyErrors(self: Checker, file: FileId, e: ExprId): void {
  "use inline";
  if (isNewTargetOutsideFunction(self, file, e)) {
    earlyErrorOnNode<ExprId>(self, file, e, 17013, [{ kind: ArgKind.Bytes, value: letters("new.target") }], exprIdToNode);
  }
}

function checkArgumentsEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (const node of hir.keywordIdentifiers()) {
    if (hir.withText(node) !== KNOWN_arguments) continue;
    const data = hir.data(node);
    if (data.kind !== NodeDataKind.Expr) continue;
    const e = data.value;
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Ident && isReached(bound, e) && isInClassInitializer(hir, node))
      earlyErrorAt(self, spanOfToken(self, file, hir.exprs[e].pos), 2815, []);
  }
}

function checkPrivateNameEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if ((hir.rareSyntax & ODD_PRIVATE_NAME) === 0) return;
  const index = exprsByKind(self, file);
  for (const e of index.of(ExprTag.Dot)) {
    if (!isReached(bound, e)) continue;
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Dot) continue;
    const obj = kind.obj;
    if ((fileInExprFlags(hir, e) & EXPR_FLAGS_PRIVATE_NAME) !== EXPR_FLAGS_PRIVATE_NAME) continue;
    const isOnSuper = hir.exprs[obj].kind.kind === ExprKindTag.Super;
    if (!isOnSuper && isPrivateNameDeclared(self, file, e)) continue;
    const namePos = fileInNamePos(hir, e);
    const at = spanOfToken(self, file, namePos);
    if (isOnSuper) {
      earlyGrammarErrorAt(self, at, 1034, []);
    } else if (pinned(classesEnclosingPrivateName(self, file, e)).length === 0) {
      earlyGrammarErrorAt(self, at, 18016, []);
    } else {
      const written = pinned(declarationNameAt(self, file, namePos));
      earlyGrammarErrorAt(self, at, 1111, [{ kind: ArgKind.Bytes, value: written.bytes() }]);
    }
  }
  checkPrivateNames(self, file);
  for (const e of index.of(ExprTag.PrivateIdentifier)) {
    if (!isReached(bound, e)) continue;
    if (!isPrivateNameDeclared(self, file, e) && pinned(enclosingClasses(self, file, e)).length !== 0) {
      const written = pinned(declarationNameAt(self, file, hir.exprs[e].pos));
      earlyGrammarErrorAt(self, [file, hir.exprs[e].pos, 0], 1111, [{ kind: ArgKind.Bytes, value: written.bytes() }]);
    }
  }
}

function isPrivateNameDeclared(self: Checker, file: FileId, e: ExprId): boolean {
  return checkerBound(self, file).runtime.privateClass(e) !== null;
}

function checkDeleteEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if ((hir.rareSyntax & DELETES_A_NAME) === 0) return;
  const index = exprsByKind(self, file);
  for (const e of index.of(ExprTag.Unary)) {
    if (!isReached(bound, e)) continue;
    const kind = hir.exprs[e].kind;
    if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete)) continue;
    const operand = kind.operand;
    const target = fileInSkipTypeAssertions(hir, operand);
    if (isPrivateAccess(hir, target)) {
      earlyErrorAt(self, spanOfExpr(self, file, target), 18011, []);
    } else {
      const kind = hir.exprs[target].kind;
      if (
        kind.kind === ExprKindTag.Ident &&
        (target !== operand || isParenthesized(hir, operand)) &&
        isStrictModeCode(self, file, hir.node<ExprId>(e, exprIdToNode)) &&
        !namesMemberOfContainer(self, file, target)
      )
        earlyErrorAt(self, [file, hir.exprs[target].pos, 0], 1102, []);
    }
  }
}

function checkObjectLiteralEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!mayHaveObjectLiteralEarlyErrors(hir)) return;
  const index = exprsByKind(self, file);
  for (const e of index.of(ExprTag.Object)) {
    if (!isReached(bound, e)) continue;
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Object) {
      const props = kind.value;
      checkGrammarObjectLiteralExpression(self, file, e, props, false);
    }
  }
}

function checkMixedNullishOperators(self: Checker, file: FileId, e: ExprId, left: ExprId, right: ExprId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const operator = logicalOperator(hir, left);
  if (operator !== null && !isParenthesized(hir, left)) reportMixedOperators(self, file, left, operator, BinOp.Nullish);
  const binOp = logicalOperator(hir, right);
  if (binOp !== null && !isParenthesized(hir, right)) reportMixedOperators(self, file, right, BinOp.Nullish, binOp);
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const outer = parentOfExpr.value;
    if (!isParenthesized(hir, e)) {
      const operator = logicalOperator(hir, outer);
      if (operator !== null) reportMixedOperators(self, file, e, BinOp.Nullish, operator);
    }
  }
}

function reportMixedOperators(self: Checker, file: FileId, operand: ExprId, first: BinOp, second: BinOp): void {
  const at = startOf(self, file, operand);
  const at2 = endOfExpr(self, file, operand);
  const firstOperatorText = pinned(operatorText(first, false));
  const second2 = pinned(operatorText(second, false));
  earlyGrammarErrorAt(self, [file, at, at2], 5076, [
    { kind: ArgKind.Bytes, value: firstOperatorText.bytes() },
    { kind: ArgKind.Bytes, value: second2.bytes() },
  ]);
}

function checkImportCallEarlyErrors(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.ImportCall) return;
  const args = kind.args;
  if (isOperandOfNew(hir, e)) earlyGrammarErrorAt(self, [file, hir.exprs[e].pos, 0], 1109, []);
  const specifier = fileInIdAt(hir, args, 0);
  const list = hir.deferredImportCalls;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  if (all.some(x => x[0] === specifier)) {
    const name = nodeWith(hir.node<ExprId>(e, exprIdToNode), Part.Name);
    const words: Arg = { kind: ArgKind.Bytes, value: letters("defer") };
    const words2: Arg = { kind: ArgKind.Bytes, value: letters("import") };
    const words3: Arg = { kind: ArgKind.Bytes, value: letters("meta") };
    earlyGrammarErrorOnNode<Node>(self, file, name, 17012, [words, words2, words3], nodeToNode);
  }
  if (args.len > 2 || hir.exprs[specifier].kind.kind === ExprKindTag.Missing) {
    earlyGrammarErrorOnNode<ExprId>(self, file, e, 1450, [], exprIdToNode);
    return;
  }
  const range = args.range();
  const ids = hir.ids;
  const [from, to] = range;
  let spread: u32 | null = null;
  for (let i = from; i < to; i++) {
    const argument = exprIdFrom(ids[i]);
    if (hir.exprs[argument].kind.kind === ExprKindTag.Spread) {
      spread = argument;
      break;
    }
  }
  if (spread !== null) earlyGrammarErrorAt(self, [file, hir.exprs[spread].pos, endOfExpr(self, file, spread)], 1325, []);
}

function checkJsxAttributeEarlyErrors(checker: Checker, file: FileId, j: JsxId): void {
  const hir = checkerHir(checker, file);
  const list = hir.jsx;
  const self = (list !== null ? list.all() : [])[j].attrs;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const attribute = hir.props[propIdFrom(i)];
    if (
      attribute.kind !== PropKind.Spread &&
      exprIdIsSome(attribute.value) &&
      hir.exprs[attribute.value].kind.kind === ExprKindTag.Missing
    ) {
      earlyGrammarErrorAt(checker, [file, hir.exprs[attribute.value].pos, attribute.end], 17000, []);
    }
  }
}

function checkDecoratorEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (hir.legacyDecorators || hir.hasParseDiagnostics) return;
  const list = hir.decorators;
  const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
  for (const [, decorator] of all) {
    if (isReached(bound, decorator) && !isParenthesized(hir, decorator)) {
      const invalid = invalidSyntaxInDecorator(self, file, decorator);
      if (invalid !== null) {
        const written = decoratorPosition(self, file, decorator);
        earlyErrorAt(self, [file, written.start, written.end], 1497, []).addRelatedInfo(
          Reported.bare([file, invalid.from, invalid.to], 1498),
        );
      }
    }
  }
}
