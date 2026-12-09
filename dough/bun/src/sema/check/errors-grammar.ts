"use on demand";
"use among threads";
import { Buf, orderOfBytes, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, cut, lower } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { replaceOwned } from "../../bun-core/index.ts";
import { cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { KNOWN_arguments, KNOWN_await, KNOWN_eval, empty } from "../atom.ts";
import { ParentKind } from "../bind/index.ts";
import { isCompiledAsCommonjs, moduleOptions } from "./aot/compiled-file.ts";
import { DiagnosticClass } from "./aot/diagnostic-class.ts";
import { earlyErrorOnNode, earlyGrammarErrorAt, earlyGrammarErrorOnNode } from "./aot/early-errors/sink.ts";
import {
  earlyErrorClass,
  namesMemberOfContainer,
  operatorAsNameErrorClass,
  strictModeErrorClass,
} from "./aot/early-errors/syntax-class.ts";
import { spanOfParenthesizedExpr, startOf } from "./errors.ts";
import { verbatimModuleSyntaxErrorMessage } from "./errors-aliases.ts";
import { checkGrammarAugmentsTags } from "./errors-grammar-modifiers.ts";
import { hasParseDiagnostics } from "./errors-type-nodes.ts";
import { Line, NO_LENGTH, addLines, atomText } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { grammarErrorOnNode } from "./grammarchecks.ts";
import { atoms, checkerBound, checkerHir, exprsByKind } from "./index.ts";
import { distanceOfCandidate, runesOf } from "./regexp-scanner.ts";
import { type Arg, ArgKind, Reported, addDiagnostic, error, errorAt, grammarErrorAt, sinkHeld } from "./sink.ts";
import { endOfExpr, endOfNameAt, startOfTokenBefore } from "./spans.ts";
import {
  BinOp,
  type Diagnostic,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_ASYNC,
  type IdList,
  type ReferenceKind,
  ResolutionMode,
  type StmtId,
  type TypeNodeId,
  UnOp,
  exprIdFrom,
  exprIdIsSome,
  fileInBranches,
  fileInHasDiagnostic,
  fileInIdAt,
  fileInIsInJsdoc,
  isParenthesized,
} from "../hir.ts";
import {
  Kind,
  type Node,
  NodeDataKind,
  ThrownSemaNodeNode,
  exprIdToNode,
  fileInYieldContext,
  kindIsAccessExpression,
  nodeIsSome,
  nodeToNode,
  stmtIdToNode,
} from "../node.ts";
import { type FileId } from "../program.ts";
import { KEY_BLOB_LIBS, KEY_LENS_LIBS, ModuleKind, moduleKindCmp, moduleKindIsNode } from "../resolve.ts";

const TS_TSX_D: Bytes = letters("'.ts', '.tsx', '.d.ts', '.js', '.jsx', '.cts', '.d.cts', '.cjs', '.mts', '.d.mts', '.mjs'");

/** `GetIncludeProcessorDiagnostics` */
export function includeProcessorDiagnostics(self: Checker, file: FileId): void {
  const list = self.files.module(file).missingReferences;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  for (const [start, code] of all) reportMissingReference(self, file, start, code);
  for (const includeError of self.files.includeErrors) {
    if (includeError[0] !== file) continue;
    const [, start, end, problem] = includeError;
    const diagnostic = pinned(
      Reported.new([file, start, end], problem.code, sinkHeld(vecOf(problem.args.all().map(x => pinned(x.clone()))))),
    );
    const bufs = problem.chain.all();
    const lines = pinned(new Vec<Line>());
    lines.reserve(bufs.length);
    for (const [level, code, args] of bufs) lines.push(new Line(code, sinkHeld(vecOf(args.all().map(x => pinned(x.clone())))), level));
    addLines(diagnostic.messageChain, lines);
    const all = problem.related.all();
    for (const [file, start, end, code] of all) diagnostic.addRelatedInfo(Reported.bare([file, start, end], code));
    addDiagnostic(self, diagnostic);
  }
}

export function checkGrammar(self: Checker, file: FileId): void {
  checkStrictMode(self, file, !hasParseDiagnostics(checkerHir(self, file)));
  checkGrammarAugmentsTags(self, file);
}

/**
 * `getSourceFileFromReference`, `processingDiagnostic.toDiagnostic`: the error for the `/// <reference>` whose
 * value is at `start`. 2727 replaces 2726 if a library has a similar name.
 */
function reportMissingReference(self: Checker, file: FileId, start: u32, code: u32): void {
  const references = checkerHir(self, file).references;
  const all: Lasting<[ReferenceKind, u32, u32, ResolutionMode][]> = references !== null ? references.all() : [];
  const result: [ReferenceKind, u32, u32, ResolutionMode] | null = all.find(item => item[2] === start) ?? null;
  if (result === null) {
    errorAt(self, [file, start, 0], code, []);
    return;
  }
  const value = result[1];
  const name = pinned(atomText(self, value));
  const end = (start + (atoms(self).bytes(value).length >>> 0)) >>> 0;
  // `supportedExtensions`
  const extensions = self.p.files.options.allowJs ? TS_TSX_D : letters("'.ts', '.tsx', '.d.ts', '.cts', '.d.cts', '.mts', '.d.mts'");
  let args: Pinned<Vec<Pinned<Buf>>>;
  switch (code) {
    case 1006:
      args = new Vec<Pinned<Buf>>();
      break;
    case 2688:
      args = vecOf([name]);
      break;
    case 2726: {
      const lib = pinned(mappedBytes(name.bytes(), lower));
      const unqualified = stripPrefix(lib.bytes(), "lib.") ?? lib.bytes();
      const unqualified2 = stripSuffix(unqualified, ".d.ts") ?? unqualified;
      let off: usize = 0;
      const nameRunes = pinned(runesOf(unqualified2));
      let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
      let best: Bytes | null = null;
      for (const item of KEY_LENS_LIBS) {
        const key = cut(KEY_BLOB_LIBS, off, off + item);
        off += item;
        const distance = distanceOfCandidate([unqualified2, nameRunes.all()], key, bestDistance);
        if (distance === null) continue;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = key;
        } else {
          if (best === null || orderOfBytes(key, best) < 0) best = key;
        }
      }
      const suggestion: Pinned<Buf> | null = best !== null ? Buf.of(best) : null;
      if (suggestion !== null) {
        code = 2727;
        args = vecOf([lib, suggestion]);
      } else {
        args = vecOf([lib]);
      }
      break;
    }
    case 6054:
    case 6231:
      args = vecOf([replaceOwned(name.bytes(), letters("\\"), letters("/")), Buf.of(extensions)]);
      break;
    default:
      args = vecOf([replaceOwned(name.bytes(), letters("\\"), letters("/"))]);
  }
  addDiagnostic(self, Reported.new([file, start, end], code, sinkHeld(args)));
}

/** From `checkExportAssignment`, for an `export =` in a valid position: 1203 1218. */
export function checkGrammarExportEquals(self: Checker, file: FileId, s: StmtId): void {
  const hir = checkerHir(self, file);
  const kind = moduleOptions(self, file).module;
  const isAmbient = hir.isAmbient(hir.node<StmtId>(s, stmtIdToNode));
  const format = self.files.module(file).impliedFormat;
  if (
    moduleKindCmp(kind, ModuleKind.Es2015) >= 0 &&
    kind !== ModuleKind.Preserve &&
    ((isAmbient && format === ResolutionMode.Import) || (!isAmbient && format !== ResolutionMode.Require))
  ) {
    grammarErrorOnNode<StmtId>(self, file, s, 1203, [], stmtIdToNode);
    return;
  }
  if (kind === ModuleKind.System && !isAmbient) grammarErrorOnNode<StmtId>(self, file, s, 1218, [], stmtIdToNode);
}

/** `checkGrammarImportCallExpression` */
export function checkGrammarImportCallExpression(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = moduleOptions(self, file).module;
  const kind2 = hir.exprs[e].kind;
  if (kind2.kind !== ExprKindTag.ImportCall) return false;
  const args = kind2.args;
  if (moduleOptions(self, file).verbatimModuleSyntax && kind === ModuleKind.CommonJs) {
    const message = verbatimModuleSyntaxErrorMessage(self, file);
    return grammarErrorOnNode<ExprId>(self, file, e, message, [], exprIdToNode);
  }
  const range = args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const from2 = rangeFrom + 1;
  const specifier = fileInIdAt(hir, args, 0);
  const options: ExprId | null = from2 < to ? exprIdFrom(ids[from2]) : null;
  const list = hir.deferredImportCalls;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  if (all.some(x => x[0] === specifier)) {
    if (!(kind === ModuleKind.EsNext || kind === ModuleKind.Preserve)) {
      return grammarErrorOnNode<ExprId>(self, file, e, 18060, [], exprIdToNode);
    }
  } else if (kind === ModuleKind.Es2015) {
    return grammarErrorOnNode<ExprId>(self, file, e, 1323, [], exprIdToNode);
  }
  const importCallTypeArgs = hir.importCallTypeArgs;
  const idLists: Lasting<[u32, IdList<TypeNodeId>][]> = importCallTypeArgs !== null ? importCallTypeArgs.all() : [];
  if (idLists.some(x => x[0] === specifier)) return grammarErrorOnNode<ExprId>(self, file, e, 1326, [], exprIdToNode);
  if (!moduleKindIsNode(kind)) {
    if (!(kind === ModuleKind.EsNext || kind === ModuleKind.Preserve)) {
      // `checkGrammarForDisallowedTrailingComma`: the call ends with its `)`.
      const close = Math.max(hir.exprs[e].end - 1, 0);
      const comma = startOfTokenBefore(cowDeref_U8s(hir.text), close, letters(","));
      if (comma !== null) grammarErrorAt(self, [file, comma, (comma + 1) >>> 0], 1009, []);
      if (options !== null) return grammarErrorAt(self, spanOfParenthesizedExpr(self, file, options), 1324, []);
    }
  }
  if (args.len > 2 || hir.exprs[specifier].kind.kind === ExprKindTag.Missing)
    return earlyGrammarErrorOnNode<ExprId>(self, file, e, 1450, [], exprIdToNode);
  let spread: u32 | null = null;
  for (const item of [specifier, options] as const) {
    if (item === null) continue;
    if (hir.exprs[item].kind.kind === ExprKindTag.Spread) {
      spread = item;
      break;
    }
  }
  if (spread !== null) return earlyGrammarErrorAt(self, [file, hir.exprs[spread].pos, endOfExpr(self, file, spread)], 1325, []);
  return false;
}

/** `checkGrammarYieldExpression` */
export function checkGrammarYieldExpression(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  // `grammarErrorOnFirstToken`
  if (!fileInYieldContext(hir, hir.node<ExprId>(e, exprIdToNode))) earlyGrammarErrorAt(self, [file, hir.exprs[e].pos, 0], 1163, []);
  if (hir.isInParameterInitializerBeforeContainingFunction(hir.node<ExprId>(e, exprIdToNode))) {
    earlyErrorOnNode<ExprId>(self, file, e, 2523, [], exprIdToNode);
  }
}

/** From `checkBinaryLikeExpression`, for `id`, which is `left, right`: 2695 */
export function checkCommaOperator(self: Checker, file: FileId, id: ExprId, left: ExprId, right: ExprId): void {
  if (
    moduleOptions(self, file).allowUnreachableCode === true ||
    !isSideEffectFree(self, file, left) ||
    isIndirectCall(self, file, id, left, right)
  )
    return;
  const start = startOf(self, file, left);
  if (!isInAdjacentJsxElements(self, file, id, start)) {
    // An omitted operand is a zero-length identifier (`createMissingNode`).
    const kind = checkerHir(self, file).exprs[left].kind;
    const at: [FileId, u32, u32] =
      kind.kind === ExprKindTag.Missing || (kind.kind === ExprKindTag.Ident && kind.value === empty)
        ? [file, start, NO_LENGTH]
        : spanOfParenthesizedExpr(self, file, left);
    errorAt(self, at, 2695, []);
  }
}

/** `isIndirectCall`: `(0, x.f)(..)` and `(0, eval)(..)` call without passing a `this`. */
function isIndirectCall(self: Checker, file: FileId, node: ExprId, left: ExprId, right: ExprId): boolean {
  const hir = checkerHir(self, file);
  const parent = hir.parent(hir.node<ExprId>(node, exprIdToNode));
  const call = hir.parent(parent);
  const right2 = hir.child(right);
  const holds =
    hir.withKind(parent) === Kind.ParenthesizedExpression &&
    !isParenthesized(hir, left) &&
    holdsFor(hir.exprs[left].kind, kind => kind.kind === ExprKindTag.Number && hir.numbers[kind.value] === 0);
  return (
    holds &&
    ((hir.withKind(call) === Kind.CallExpression && hir.expression(call) === parent) ||
      hir.withKind(call) === Kind.TaggedTemplateExpression) &&
    (kindIsAccessExpression(hir.withKind(right2)) || (hir.withKind(right2) === Kind.Identifier && hir.withText(right2) === KNOWN_eval))
  );
}

/**
 * `isInDiag2657` of `checkBinaryLikeExpression`: true if `start`, where the left operand of `comma` starts, is in
 * the span of a 2657. The span covers the adjacent elements, which the parser joins into a comma expression that
 * starts where the error does.
 */
function isInAdjacentJsxElements(self: Checker, file: FileId, comma: ExprId, start: u32): boolean {
  const hir = checkerHir(self, file);
  if (!cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics).some(x => x.code === 2657)) return false;
  if (fileInHasDiagnostic(hir, start, 2657)) return true;
  const joined = hir.findAncestor(hir.node<ExprId>(comma, exprIdToNode), n => {
    const data = hir.data(n);
    if (data.kind === NodeDataKind.Expr) {
      const x = data.value;
      const kind = hir.exprs[x].kind;
      const x2 =
        kind.kind === ExprKindTag.Binary &&
        kind.op === BinOp.Comma &&
        hir.exprs[kind.left].kind.kind === ExprKindTag.Jsx &&
        fileInHasDiagnostic(hir, hir.exprs[kind.left].pos, 2657);
      if (x2) return true;
    }
    return false;
  });
  return nodeIsSome(joined);
}

/** `isSideEffectFree` */
function isSideEffectFree(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.Ident:
      // A missing expression is a missing identifier.
      return true;
    case ExprKindTag.Missing:
    case ExprKindTag.String:
    case ExprKindTag.Regex:
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.Template:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
    case ExprKindTag.Array:
    case ExprKindTag.Object:
    case ExprKindTag.NonNull:
      return true;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Typeof || kind.op === UnOp.Not || kind.op === UnOp.Plus || kind.op === UnOp.Minus || kind.op === UnOp.BitNot)
        return true;
      break;
    case ExprKindTag.Jsx: {
      const j = kind.value;
      // An element, not a fragment.
      const list = hir.jsx;
      return exprIdIsSome((list !== null ? list.all() : [])[j].tag);
    }
    case ExprKindTag.Cond: {
      const branches2 = fileInBranches(hir, kind.branches);
      const { yes, no } = branches2;
      return isSideEffectFree(self, file, yes) && isSideEffectFree(self, file, no);
    }
    case ExprKindTag.Binary: {
      // Iterates over the left spine, so that a long chain doesn't recurse. Each `,` of a chain asks about
      // everything to its left, so for a long chain the result is cached for each part of it.
      const spine = pinned(new Vec<u32>());
      let leftmost: ExprId = e;
      let known: boolean | null = null;
      for (;;) {
        const kind = hir.exprs[leftmost].kind;
        if (kind.kind !== ExprKindTag.Binary) break;
        const left = kind.left;
        if (spine.length >= LONG) {
          const k = leftmost;
          known = self.sideEffectFree.get([file, k]);
          if (known !== null) break;
        }
        spine.push(leftmost);
        leftmost = left;
      }
      let isFree: boolean = known ?? isSideEffectFree(self, file, leftmost);
      const all = spine.all();
      for (let i = all.length - 1; i >= 0; i--) {
        const part = all[i];
        const kind = hir.exprs[part].kind;
        if (kind.kind === ExprKindTag.Binary) {
          const right = kind.right;
          isFree = isFree && isSideEffectFree(self, file, right);
        }
        if (spine.length > LONG) self.sideEffectFree.insert([file, part], isFree);
      }
      return isFree;
    }
  }
  return false;
}

const LONG: usize = 32;

/**
 * The errors binder.go reports for an `Identifier` based on its text, and for the operand of `delete`. All code is
 * strict mode code. `checkContextualIdentifier` only reports for a file that `parses`.
 */
export function checkStrictMode(self: Checker, file: FileId, parses: boolean): void {
  const hir = checkerHir(self, file);
  for (const node of hir.keywordIdentifiers()) {
    const withText = hir.withText(node);
    if (withText === KNOWN_eval || withText === KNOWN_arguments) checkStrictModeEvalOrArguments(self, file, node);
    else if (parses) checkContextualIdentifier(self, file, node);
  }
  checkStrictModeDeleteExpression(self, file);
}

/**
 * `getStrictModeIdentifierMessage`, `getStrictModeEvalOrArgumentsMessage`: the message depends on why the code is
 * strict: `[in a class, in a module, otherwise]`.
 */
export function strictModeMessage(self: Checker, file: FileId, node: Node, codes: [u32, u32, u32]): u32 {
  const hir = checkerHir(self, file);
  if (nodeIsSome(hir.getContainingClass(node))) return codes[0];
  if (hir.hasModuleSyntax) return codes[1];
  return codes[2];
}

/** `checkContextualIdentifier` */
function checkContextualIdentifier(self: Checker, file: FileId, node: Node): void {
  const hir = checkerHir(self, file);
  if (hir.isAmbient(node) || fileInIsInJsdoc(hir, hir.start(node)) || hir.isIdentifierName(node)) return;
  let code: u32;
  let class_: DiagnosticClass;
  if (hir.withText(node) !== KNOWN_await) {
    const code2 = strictModeMessage(self, file, node, [1213, 1214, 1212]);
    code = code2;
    class_ = strictModeErrorClass(self, file, node);
  } else if (hir.hasModuleSyntax && hir.isInTopLevelContext(node)) {
    // A compile build sets `hasModuleSyntax` in a CommonJS file too.
    if (isCompiledAsCommonjs(self, file)) {
      code = 1262;
      class_ = DiagnosticClass.TypeScriptGrammar;
    } else {
      code = 1262;
      class_ = earlyErrorClass(self, file, node);
    }
  } else {
    const awaitContext = hir.awaitContext(node);
    const y = true as boolean | ThrownSemaNodeNode;
    if (
      awaitContext instanceof ThrownSemaNodeNode
        ? y instanceof ThrownSemaNodeNode && awaitContext.error === y.error
        : !(y instanceof ThrownSemaNodeNode) && awaitContext === y
    ) {
      code = 1359;
      class_ = operatorAsNameErrorClass(self, file, node, FLAGS_ASYNC);
    } else {
      return;
    }
  }
  // `DeclarationNameToString`: the source text, including escapes.
  const start = hir.start(node);
  const rawName = cut(cowDeref_U8s(hir.text), start, endOfNameAt(self, file, start));
  error<Node>(self, file, node, code, [{ kind: ArgKind.Bytes, value: rawName }], nodeToNode).class_ = class_;
}

/** `checkStrictModeEvalOrArguments` for `name`, which is `eval` or `arguments`, wherever binder.go calls it. */
function checkStrictModeEvalOrArguments(self: Checker, file: FileId, name: Node): void {
  const hir = checkerHir(self, file);
  const context = hir.parent(name);
  const data = hir.data(context);
  const expression = data.kind === NodeDataKind.Expr ? hir.exprs[data.value].kind : null;
  const withKind = hir.withKind(context);
  let isVisited: boolean;
  switch (withKind) {
    case Kind.VariableDeclaration:
    case Kind.BindingElement:
      // `bindVariableDeclarationOrBindingElement`
      isVisited = hir.withName(context) === name;
      break;
    case Kind.Parameter:
    case Kind.FunctionDeclaration:
    case Kind.FunctionExpression:
      // `bindParameter`, `checkStrictModeFunctionName`
      isVisited = hir.withName(context) === name && !hir.isAmbient(context);
      break;
    case Kind.BinaryExpression:
      // `checkStrictModeBinaryExpression`
      if (expression !== null && expression.kind === ExprKindTag.Assign && hir.node<ExprId>(expression.target, exprIdToNode) === name) {
        // `checkStrictModePostfixUnaryExpression`
        isVisited = true;
      } else {
        // `checkStrictModePrefixUnaryExpression`
        isVisited = false;
      }
      break;
    case Kind.PostfixUnaryExpression:
      isVisited = true;
      break;
    case Kind.PrefixUnaryExpression:
      if (
        expression !== null &&
        expression.kind === ExprKindTag.Unary &&
        (expression.op === UnOp.PreInc || expression.op === UnOp.PreDec)
      ) {
        isVisited = true;
      } else {
        isVisited = false;
      }
      break;
    default:
      isVisited = false;
  }
  if (isVisited) {
    const code = strictModeMessage(self, file, context, [1210, 1215, 1100]);
    const class_ = strictModeErrorClass(self, file, name);
    const text: Arg = { kind: ArgKind.Atom, value: hir.withText(name) };
    error<Node>(self, file, name, code, [text], nodeToNode).class_ = class_;
  }
}

/** `checkStrictModeDeleteExpression` */
function checkStrictModeDeleteExpression(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (const id of exprsByKind(self, file).of(ExprTag.Unary)) {
    const kind = hir.exprs[id].kind;
    if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete)) continue;
    const operand = kind.operand;
    // The binder visits every node of the tree, whether or not the checker does.
    if (bound.parentOfExpr(id).kind === ParentKind.None) continue;
    const kind2 = hir.exprs[operand].kind;
    let at: [FileId, u32, u32];
    if (kind2.kind === ExprKindTag.Ident && !isParenthesized(hir, operand)) {
      // A parenthesized expression isn't an identifier, whatever it contains.
      at = [file, hir.exprs[operand].pos, 0];
    } else if (kind2.kind === ExprKindTag.Missing) {
      // A missing operand is a missing identifier, which starts at the end of the keyword
      // (`createMissingNode`).
      const start = (hir.exprs[id].pos + 6) >>> 0;
      at = [file, start, start];
    } else {
      continue;
    }
    const class_ = namesMemberOfContainer(self, file, operand)
      ? DiagnosticClass.TypeScriptGrammar
      : strictModeErrorClass(self, file, hir.node<ExprId>(id, exprIdToNode));
    errorAt(self, at, 1102, []).class_ = class_;
  }
}
