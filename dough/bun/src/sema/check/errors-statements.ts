"use on demand";
"use among threads";
import { type Bytes, cut, endsWithText, isAsciiDigit } from "../../../rust/bytes.ts";
import { ThrownUsize, at2 } from "../../../rust/lists.ts";
import { type Aim, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver } from "../../../rust/records.ts";
import { Vec, pinned, searchBy } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { cachedTypeOfExpr, checkExpressionUncached, checkerUnion, getWidenedType, typeOfExpr } from "../../ahead.ts";
import { indexOf, indexOfAny } from "../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../common/answers.ts";
import { cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { EntryKind } from "../../model/std/collections/hash/map.ts";
import { AsyncDisposable, Disposable, async_ } from "../atom.ts";
import { type Decl, type Parent, ParentKind, SYM_FLAGS_BLOCK_SCOPED_VARIABLE, scopeIdIsNone } from "../bind/index.ts";
import { isCompiledAsCommonjs, moduleOptions } from "./aot/compiled-file.ts";
import { isForAsyncOf, strictModeStatementErrorClass } from "./aot/early-errors/error-classes.ts";
import { isAwaitRefusedAt } from "./aot/early-errors/expressions.ts";
import { earlyErrorAt, earlyGrammarErrorAt, earlyGrammarErrorOnNode } from "./aot/early-errors/sink.ts";
import { checkExpression, leaveUnvisited } from "./check-source-file.ts";
import { enclosingFn } from "./context.ts";
import { typeFromNode } from "./decl.ts";
import { startOf } from "./errors.ts";
import { hasNodeCheckFlag } from "./errors-collisions.ts";
import { checkGrammarModifiers } from "./errors-grammar-modifiers.ts";
import { errorStartOf } from "./errors-misc.ts";
import { hasParseDiagnostics, startOfType } from "./errors-type-nodes.ts";
import { checkTypeAssignableTo } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import { grammarErrorOnNode } from "./grammarchecks.ts";
import { CHECK_MODE_TYPE_ONLY, atoms, checkerBound, checkerHir, exprsByKind, getGlobalType, globalRef, hasAnyFlag } from "./index.ts";
import { spanOfToken } from "./related.ts";
import { ArgKind, MAX_SERIALIZATION_LEVEL, Reported, discardTaskUnlessFirst, errorAt, grammarErrorAt } from "./sink.ts";
import {
  endInsideParentheses,
  endOfExpr,
  endOfNode,
  endOfPat,
  endOfTypeNode,
  endOfVarDeclList,
  errorEndOf,
  errorRangeOfFn,
  isIdentifierPart,
  isWordAt,
  skipTrivia,
  spansWordAt,
  startAfterModifiers,
} from "./spans.ts";
import {
  type Diagnostic,
  DiagnosticKind,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  ExprTag,
  type ExprsByKind,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FileKind,
  type FnId,
  FnKind,
  type ImportEquals,
  type PatId,
  PatKindTag,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  type VarDeclId,
  VarKind,
  exprIdIsNone,
  exprIdIsSome,
  fileInStmtModifiers,
  fnIdSome,
  isParenthesized,
  stmtIdCmp,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  typeNodeIdIsSome,
  varDeclIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  Kind,
  type Node,
  NodeDataKind,
  Part,
  ThrownSemaNodeNode,
  declToNode,
  exprIdToNode,
  fnIdToNode,
  kindIsFunctionLike,
  nodeIsNone,
  nodeIsSome,
  nodePart_205,
  patIdToNode,
  stmtIdToNode,
} from "../node.ts";
import type { FileId } from "../program.ts";
import { ModuleKind, ScriptTarget, moduleKindIsNode, scriptTargetCmp } from "../resolve.ts";
import { TYPE_ID_NULL, TYPE_ID_UNDEFINED, TYPE_ID_UNKNOWN } from "../types.ts";
import { sharedSortUnstable, sharedSortUnstable3 } from "../util.ts";

/**
 * The start of the next token at or after `at`, skipping white space and comments, and whether a line break was
 * skipped.
 */
function nextToken(text: Bytes, at: usize): [usize, boolean] {
  let isOnNewLine: boolean = false;
  for (;;) {
    const x = cut(text, Math.min(at, text.length));
    if (x.length >= 1 && (x[0] === 10 || x[0] === 13)) {
      isOnNewLine = true;
      at++;
    } else if (x.length >= 1 && (x[0] === ch(" ") || x[0] === 9 || x[0] === 11 || x[0] === 12)) {
      at++;
    } else if (x.length >= 2 && x[0] === 194 && x[1] === 160) {
      // A no-break space, a byte order mark.
      at += 2;
    } else if (x.length >= 3 && x[0] === 239 && x[1] === 187 && x[2] === 191) {
      at += 3;
    } else if (x.length >= 3 && x[0] === 226 && x[1] === 128 && (x[2] === 168 || x[2] === 169)) {
      // The line and paragraph separators.
      isOnNewLine = true;
      at += 3;
    } else if (x.length >= 2 && x[0] === ch("/") && x[1] === ch("/")) {
      while (at < text.length) {
        const c = text[at];
        if (!!(c === 10 || c === 13)) break;
        at++;
      }
    } else if (x.length >= 2 && x[0] === ch("/") && x[1] === ch("*")) {
      const rest = cut(x, 2);
      const index = indexOf(rest, letters("*/"));
      const len = index !== null ? index + 2 : rest.length;
      const more = indexOfAny(cut(rest, 0, len), letters("\n\r")) !== null;
      isOnNewLine ||= more;
      at += 2 + len;
    } else {
      return [at, isOnNewLine];
    }
  }
}

/** Position of the `await` of the `for await` at `at`. */
function awaitAfterFor(text: Bytes, at: u32): u32 | null {
  "use inline";
  if (!isWordAt(text, at, letters("for"))) return null;
  const next = skipTrivia(text, at + 3);
  return isWordAt(text, next, letters("await")) ? next >>> 0 : null;
}

/** How the parser treats an `await` that isn't known to be a keyword, based on the token that follows it. */
const enum AfterAwait {
  /** `isAwaitExpression`: a name, a keyword or a literal on the same line. It's an `await` expression. */
  Operand,
  /** It's an identifier, and the following token continues the expression: `await (x)`, `await [x]`, `await - x`. */
  Continues,
  /** It's an identifier, and the following token can't continue the expression, so the statement ends. */
  Ends,
}

function afterAwait(text: Bytes, at: u32): AfterAwait {
  const [next, isOnNewLine]: [usize, boolean] = nextToken(text, at + 5);
  const first = next < text.length ? text[next] : ch(";");
  const at2 = next + 1;
  const second = at2 < text.length ? text[at2] : ch(";");
  if (isIdentifierPart(first) || first === 34 || first === 39 || (first === ch(".") && isAsciiDigit(second))) {
    if (isOnNewLine) return AfterAwait.Ends;
    return AfterAwait.Operand;
  }
  switch (first) {
    case ch("!"):
      if (second === ch("=")) return AfterAwait.Continues;
      return AfterAwait.Ends;
    case ch("~"):
    case ch("{"):
    case ch("@"):
    case ch("#"):
      return AfterAwait.Ends;
    case ch("+"):
      if (second === ch("+")) return AfterAwait.Ends;
      break;
    case ch("-"):
      if (second === ch("-")) return AfterAwait.Ends;
      break;
  }
  return AfterAwait.Continues;
}

/** The parts of `range` that aren't in any of `holes`. */
function partsOutside(range: [u32, u32], holes: Pinned<Vec<[u32, u32]>>): Vec<[u32, u32]> {
  sharedSortUnstable3<u32, u32>(holes.all());
  const parts = pinned(new Vec<[u32, u32]>());
  let from: u32 = range[0];
  const all = holes.all();
  for (const [start, end] of all) {
    if (from < start) parts.push([from, start]);
    from = Math.max(from, end);
  }
  if (from < range[1]) parts.push([from, range[1]]);
  return parts.moved();
}

export function isBinderDiagnostic(code: u32): boolean {
  switch (code) {
    case 1100:
    case 1101:
    case 1102:
    case 1210:
    case 1212:
    case 1213:
    case 1214:
    case 1215:
    case 1250:
    case 1251:
    case 1252:
    case 1262:
    case 1314:
    case 1315:
    case 1316:
    case 1344:
    case 1359:
    case 2300:
    case 2451:
    case 2528:
    case 2567:
    case 2668:
    case 5061:
    case 18012:
      return true;
    default:
      return false;
  }
}

/** The context of a node, as `checkGrammarAwaitOrAwaitUsing` classifies it. */
const enum AwaitContext {
  /** `NodeFlagsAwaitContext` */
  Allowed,
  /** Its function-like container is a class static block. */
  StaticBlock,
  /** `IsInTopLevelContext`, and not in an await context. */
  TopLevel,
  /** In a function that isn't `async`, a property's initializer, an enum or a namespace. */
  Other,
}

const HAS_REPORTED_STATEMENT_IN_AMBIENT_CONTEXT: u8 = 4;

/** `checkGrammarStatementInAmbientContext` */
export function checkGrammarStatementInAmbientContext(self: Checker, file: FileId, s: StmtId): boolean {
  "use inline";
  return self.hasAmbientContext && checkGrammarStatementInAmbientFile(self, file, checkerHir(self, file).node<StmtId>(s, stmtIdToNode));
}

/** Same as `checkGrammarStatementInAmbientContext`, for the block that's the body of `func`. */
export function checkGrammarFunctionBodyInAmbientContext(self: Checker, file: FileId, func: FnId): void {
  if (self.hasAmbientContext) {
    const hir = checkerHir(self, file);
    checkGrammarStatementInAmbientFile(self, file, hir.withBody(hir.node<FnId>(func, fnIdToNode)));
  }
}

/**
 * Same as `checkGrammarStatementInAmbientContext`, in a file in which something is ambient: 1183 for a
 * function's body, which covers its statements, and 1036 once in every other block.
 */
function checkGrammarStatementInAmbientFile(self: Checker, file: FileId, node: Node): boolean {
  const hir = checkerHir(self, file);
  if (!hir.isAmbient(node)) return false;
  const hasReported = HAS_REPORTED_STATEMENT_IN_AMBIENT_CONTEXT;
  const parent = hir.parent(node);
  const parentKind = hir.withKind(parent);
  let links: u32;
  let code: u32;
  if (kindIsFunctionLike(parentKind) && !hasNodeCheckFlag(self, node, hasReported)) {
    links = node;
    code = 1183;
  } else if (
    (parentKind === Kind.Block || parentKind === Kind.ModuleBlock || parentKind === Kind.SourceFile) &&
    !hasNodeCheckFlag(self, parent, hasReported)
  ) {
    links = parent;
    code = 1036;
  } else {
    return false;
  }
  // `grammarErrorOnFirstToken`
  if (!grammarErrorAt(self, spanOfToken(self, file, hir.start(node)), code, [])) return false;
  const entry = self.nodeCheckFlags.entry(links);
  let x: Aim<u8>;
  if (entry.kind === EntryKind.Occupied) {
    const it = entry.value;
    const at = it.at;
    x = new ToPlace<u8>(
      () => it.rows.values.room[at],
      x2 => {
        it.rows.values.room[at] = x2;
      },
    );
  } else {
    const it = entry.value;
    const at = it.rows.add(it.hash, it.key, 0);
    x = new ToPlace<u8>(
      () => it.rows.values.room[at],
      x2 => {
        it.rows.values.room[at] = x2;
      },
    );
  }
  aim<u8>(x, aimed<u8>(x) | hasReported);
  return true;
}

/**
 * Marks `start` to `end` as a range `checkSourceFile` never visits. Diagnostics that a pass reports there are
 * removed.
 */
export function neverCheck(self: Checker, file: FileId, start: u32, end: u32): void {
  "use inline";
  // Not where a query checks an expression of another file.
  if (self.task.file === file) {
    self.neverChecked.push([start, end]);
  }
}

/**
 * The ranges of `neverCheck` in the file that was checked last, where `Files.bringsDeclarations`. In a build they hold
 * the code that it leaves out.
 */
export function neverCheckedRanges(self: Checker): Lasting<[u32, u32][]> {
  return self.neverCheckedInLastFile.all();
}

/**
 * `checkStrictModeWithStatement`, `checkStrictModeLabeledStatement`: 1101 1344. The binder visits every node,
 * whether or not the checker does.
 */
export function checkStrictModeStatements(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const all = hir.stmts;
  for (let i = 0; i < all.length; i++) {
    const s = all[i];
    const kind = s.kind;
    let code: u32;
    if (kind.kind === StmtKindTag.With) {
      code = 1101;
    } else {
      done2: {
        if (kind.kind === StmtKindTag.Labeled) {
          const body = kind.body;
          switch (hir.stmts[body].kind.kind) {
            case StmtKindTag.Var:
            case StmtKindTag.Fn:
            case StmtKindTag.Class:
            case StmtKindTag.Interface:
            case StmtKindTag.TypeAlias:
            case StmtKindTag.Enum:
            case StmtKindTag.Module:
            case StmtKindTag.Import:
            case StmtKindTag.ImportEquals:
            case StmtKindTag.ExportNamed:
            case StmtKindTag.ExportStar:
            case StmtKindTag.ExportDefault:
            case StmtKindTag.ExportAssign:
            case StmtKindTag.ExportAsNamespace:
              // A declaration can't be a jump target.
              code = 1344;
              break done2;
          }
        }
        continue;
      }
    }
    if (bound.parentOfStmt(i >>> 0).kind !== ParentKind.None) {
      const class_ = strictModeStatementErrorClass(self, file, i >>> 0);
      errorAt(self, [file, s.start, 0], code, []).class_ = class_;
    }
  }
}

/** `checkWithStatement`: 1300 2410. The body isn't checked. */
export function checkWithStatement(self: Checker, file: FileId, s: StmtId, object: ExprId, body: StmtId): void {
  const hir = checkerHir(self, file);
  const pos = hir.stmts[s].start;
  if (!checkGrammarStatementInAmbientContext(self, file, s) && !hasParseDiagnostics(hir)) {
    const awaitContext = awaitContextOf(self, file, hir.node<StmtId>(s, stmtIdToNode));
    if (awaitContext === AwaitContext.Allowed || awaitContext === AwaitContext.StaticBlock) errorAt(self, [file, pos, 0], 1300, []);
  }
  checkExpression(self, file, object);
  // Up to `node.Statement.Pos()`.
  const end = hir.stmts[body].loc.pos;
  grammarErrorAt(self, [file, pos, end], 2410, []);
  leaveExpressionsUnvisited(self, file, hir.node<StmtId>(body, stmtIdToNode));
}

/** Runs `leaveUnvisited` for the outermost expressions below `node`. */
function leaveExpressionsUnvisited(self: Checker, file: FileId, node: Node): void {
  const hir = checkerHir(self, file);
  hir.forEachChild(node, child => {
    const data = hir.data(child);
    if (data.kind === NodeDataKind.Expr) leaveUnvisited(self, file, data.value);
    else leaveExpressionsUnvisited(self, file, child);
    return false;
  });
}

/** Runs after `checkSourceFile`. In the body of a `with` statement, only what a query visited has been checked. */
export function neverCheckWithBodies(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const list = hir.withBodies;
  if ((list !== null ? list.all() : []).length === 0) return;
  const end = hir.stmts.length;
  for (let s = 0; s < end; s++) {
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.With) {
      const body = kind.body;
      if (hir.stmts[body].kind.kind !== StmtKindTag.Empty) {
        // An empty body has no contents, and its `pos` can be 0, which isn't its real position.
        const range = hir.stmts[body].start;
        const range2 = hir.stmts[body].loc.end;
        neverCheckUnlessVisitedByQuery(self, file, hir.node<StmtId>(body, stmtIdToNode), [range, range2]);
      }
    }
  }
}

/**
 * Runs after `checkSourceFile`. `checkExternalImportOrExportDeclaration` reports 1141 for a module specifier that
 * isn't a string literal, and returns.
 */
export function neverCheckSpecifierExpressions(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const list = hir.importEquals;
  const all: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
  const specifierExpressions = hir.specifierExpressions;
  const all2: Lasting<u32[]> = specifierExpressions !== null ? specifierExpressions.all() : [];
  {
    for (const specifier of all2) {
      neverCheck(self, file, startOf(self, file, specifier), endOfExpr(self, file, specifier));
    }
    for (const item of all) {
      if (!exprIdIsSome(item.expression)) continue;
      const specifier = item.expression;
      neverCheck(self, file, startOf(self, file, specifier), endOfExpr(self, file, specifier));
    }
  }
}

/**
 * `neverCheck` for `range`, the range of `node`, which `checkSourceFile` doesn't visit, minus the nodes below
 * `node` that a query has computed a type from (`checkDeclarationInitializer`, `getTypeFromTypeNode`,
 * `getTypeOfSymbol`, the flow analysis).
 */
export function neverCheckUnlessVisitedByQuery(self: Checker, file: FileId, node: Node, range: [u32, u32]): void {
  const visited = pinned(new Vec<[u32, u32]>());
  rangesVisitedByQueries(self, file, node, visited);
  const all = partsOutside(range, visited).all();
  for (const [from, to] of all) neverCheck(self, file, from, to);
}

/** The ranges of the outermost expressions, type nodes and declared names below `node` whose type is stored. */
function rangesVisitedByQueries(self: Checker, file: FileId, node: Node, visited: Pinned<Vec<[u32, u32]>>): void {
  const hir = checkerHir(self, file);
  hir.forEachChild(node, child => {
    const data = hir.data(child);
    let range: [u32, u32] | null;
    switch (data.kind) {
      case NodeDataKind.Expr: {
        const e = data.value;
        if (cachedTypeOfExpr(self, file, e) !== null) {
          range = [startOf(self, file, e), endOfExpr(self, file, e)];
          break;
        }
        range = null;
        break;
      }
      case NodeDataKind.Type: {
        const t = data.value;
        if (self.p.typeNodeTypes.get(self.task, [file, t]) !== null) {
          range = [hir.types[t].pos, endOfTypeNode(self, file, t)];
          break;
        }
        range = null;
        break;
      }
      case NodeDataKind.Pat: {
        const name = data.value;
        if (hir.pats[name].kind.kind === PatKindTag.Ident && self.p.patTypes.get(self.task, [file, name]) !== null) {
          range = [hir.pats[name].pos, endOfPat(self, file, name)];
          break;
        }
        range = null;
        break;
      }
      default:
        range = null;
    }
    if (range !== null) visited.push(range);
    else rangesVisitedByQueries(self, file, child, visited);
    return false;
  });
}

function isInNamespace(self: Checker, file: FileId, s: StmtId): boolean {
  const hir = checkerHir(self, file);
  const isNamespace = (node: Node): boolean => hir.withKind(node) === Kind.ModuleDeclaration;
  return nodeIsSome(hir.findAncestor(hir.node<StmtId>(s, stmtIdToNode), isNamespace));
}

/**
 * The start of `checkReturnStatement`: 1108 18041. Returns the containing function if the returned expression
 * should be checked.
 */
export function checkGrammarReturnStatement(self: Checker, file: FileId, s: StmtId): FnId | null {
  const hir = checkerHir(self, file);
  if (!checkGrammarStatementInAmbientContext(self, file, s)) {
    const at = hir.stmts[s].start;
    const func = enclosingFn(self, file, { kind: ParentKind.Stmt, value: s });
    if (func !== null && hir.fns[func].kind !== FnKind.StaticBlock) return func;
    if (func !== null) {
      earlyGrammarErrorAt(self, [file, at, 0], 18041, []);
    } else if (func === null && isCompiledAsCommonjs(self, file) && !isInNamespace(self, file, s)) {
      // `bun run` wraps a CommonJS module in a function, which the body of a namespace is not part of.
      grammarErrorAt(self, [file, at, 0], 1108, []);
    } else {
      earlyGrammarErrorAt(self, [file, at, 0], 1108, []);
    }
  }
  const kind = hir.stmts[s].kind;
  if (kind.kind === StmtKindTag.Return) {
    const e = kind.value;
    if (exprIdIsSome(e)) {
      // `checkAndAggregateReturnExpressionTypes` skips the `await`, so a query can visit the
      // operand alone.
      const kind = hir.exprs[e].kind;
      let operand: ExprId;
      done2: {
        if (kind.kind === ExprKindTag.Await) {
          const operand2 = kind.value;
          const fnId = enclosingFn(self, file, { kind: ParentKind.Stmt, value: s });
          if (fnId !== null && (hir.fns[fnId].flags & FLAGS_ASYNC) !== 0) {
            const start = startOf(self, file, e);
            neverCheck(self, file, start, startOf(self, file, operand2));
            operand = operand2;
            break done2;
          }
        }
        operand = e;
      }
      leaveUnvisited(self, file, operand);
    }
  }
  return null;
}

/**
 * From `checkIfStatement`: 1313. Other statements that the HIR drops also appear as empty, so the source text is
 * checked.
 */
export function checkEmptyThenStatement(self: Checker, file: FileId, s: StmtId, then: StmtId): void {
  const hir = checkerHir(self, file);
  const text = cowDeref_U8s(hir.text);
  const recordedStart = hir.stmts[then].start;
  let start: usize;
  if (recordedStart > hir.stmts[s].start && recordedStart < text.length && text[recordedStart] === ch(";")) {
    start = recordedStart;
  } else {
    done2: {
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.If) {
        const close = skipTrivia(text, endOfExpr(self, file, kind.test));
        if (close < text.length && text[close] === ch(")")) {
          // An empty statement may have no recorded position.
          start = skipTrivia(text, close + 1);
          break done2;
        }
      }
      return;
    }
  }
  if (start < text.length && text[start] === ch(";")) errorAt(self, [file, start >>> 0, 0], 1313, []);
}

/** From `checkForOfStatement`, for a `for await`: 18038. */
export function checkForAwaitInClassStaticBlock(self: Checker, file: FileId, s: StmtId): void {
  const hir = checkerHir(self, file);
  const container = hir.getContainingFunctionOrClassStaticBlock(hir.node<StmtId>(s, stmtIdToNode));
  if (hir.withKind(container) === Kind.ClassStaticBlockDeclaration) {
    const start = awaitAfterFor(cowDeref_U8s(hir.text), hir.stmts[s].start);
    if (start !== null) earlyGrammarErrorAt(self, [file, start, 0], 18038, []);
  }
}

/**
 * `checkGrammarForInOrForOfStatement`: 1103 1431 1432, 1106, and for the variable the loop declares 1091 1188,
 * 1189 1190, 2404 2483.
 */
export function checkGrammarForInOrForOfStatement(self: Checker, file: FileId, s: StmtId, initializer: StmtId): boolean {
  const hir = checkerHir(self, file);
  if (checkGrammarStatementInAmbientContext(self, file, s)) return true;
  const isForIn = hir.stmts[s].kind.kind === StmtKindTag.ForIn;
  const kind = hir.stmts[s].kind;
  if (kind.kind === StmtKindTag.ForOf && kind.isAwait && !hasParseDiagnostics(hir)) {
    const start = awaitAfterFor(cowDeref_U8s(hir.text), hir.stmts[s].start);
    if (start !== null) {
      switch (awaitContextOf(self, file, hir.node<StmtId>(s, stmtIdToNode))) {
        case AwaitContext.Allowed:
        case AwaitContext.StaticBlock:
          break;
        case AwaitContext.TopLevel:
          checkTopLevelAwait(self, file, start, 1431, 1432);
          break;
        default: {
          const related = pinned(functionToMarkAsync(self, file, hir.node<StmtId>(s, stmtIdToNode), true));
          const diagnostic = earlyErrorAt(self, [file, start, 0], 1103, []);
          diagnostic.relatedInformation.add(related.all());
          return true;
        }
      }
    }
  }
  const kind2 = hir.stmts[initializer].kind;
  if (kind2.kind !== StmtKindTag.Var) {
    if (kind2.kind === StmtKindTag.Expr) {
      const target = kind2.value;
      // Outside an await context the expression before `of` can't be the identifier `async`.
      if (!isForIn) {
        const kind = hir.exprs[target].kind;
        if (kind.kind === ExprKindTag.Ident && kind.value === async_ && !isParenthesized(hir, target)) {
          const awaitContext = awaitContextOf(self, file, hir.node<StmtId>(s, stmtIdToNode));
          if (awaitContext === AwaitContext.TopLevel || awaitContext === AwaitContext.Other) {
            if (isForAsyncOf(self, file, s)) earlyGrammarErrorOnNode<ExprId>(self, file, target, 1106, [], exprIdToNode);
            else grammarErrorOnNode<ExprId>(self, file, target, 1106, [], exprIdToNode);
          }
        }
      }
      return false;
    }
    return false;
  }
  const decls = kind2.value;
  if (checkGrammarVariableDeclarationList(self, file, initializer, decls) || decls.isEmpty()) return false;
  const first = hir.varDecls[decls.at(0)];
  if (decls.len > 1) {
    const second = hir.pats[hir.varDecls[decls.at(1)].pat].pos;
    const code = isForIn ? 1091 : 1188;
    return earlyGrammarErrorAt(self, [file, second, 0], code, []);
  }
  if (exprIdIsSome(first.init)) {
    // Annex B.3.5: `for (var a = 0 in o)` is JavaScript in sloppy mode.
    const isAnnexB = isForIn && first.kind === VarKind.Var && hir.pats[first.pat].kind.kind === PatKindTag.Ident;
    if (isAnnexB) return grammarErrorOnNode<PatId>(self, file, first.pat, 1189, [], patIdToNode);
    const code = isForIn ? 1189 : 1190;
    return earlyGrammarErrorOnNode<PatId>(self, file, first.pat, code, [], patIdToNode);
  }
  return typeNodeIdIsSome(first.ty) && grammarErrorOnNode<PatId>(self, file, first.pat, isForIn ? 2404 : 2483, [], patIdToNode);
}

/**
 * `checkGrammarVariableDeclarationList` for the list stored as the statement `s`: 1009, 1123, 1493 1494, 1545
 * 1546, 1547 1548.
 */
export function checkGrammarVariableDeclarationList(self: Checker, file: FileId, s: StmtId, decls: Span<VarDeclId>): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const fromStart = decls.start;
  const end = (decls.start + decls.len) >>> 0;
  if (fromStart >= end) {
    // `declarations.Pos()`: the end of the keyword.
    let keyword: usize = startAfterModifiers(self, file, s);
    if (isWordAt(cowDeref_U8s(hir.text), keyword, letters("await"))) keyword = skipTrivia(cowDeref_U8s(hir.text), keyword + 5);
    const end2 = (keyword + spansWordAt(cowDeref_U8s(hir.text), keyword).length) >>> 0;
    return earlyGrammarErrorAt(self, [file, end2, end2], 1123, []);
  }
  const first = varDeclIdFrom(fromStart);
  // `checkGrammarForDisallowedTrailingComma`: in a file without syntax errors no other comma can follow the last
  // declaration.
  const end2 = endOfVarDeclList(self, file, decls);
  const all = cowDeref_U8s(hir.text);
  const comma = end2 < all.length && all[end2] === ch(";") ? end2 : skipTrivia(cowDeref_U8s(hir.text), end2) >>> 0;
  const all2 = cowDeref_U8s(hir.text);
  if (comma < all2.length && all2[comma] === ch(",")) return earlyGrammarErrorAt(self, [file, comma, (comma + 1) >>> 0], 1009, []);
  const kind = hir.varDecls[first].kind;
  let isAwait: boolean;
  if (kind === VarKind.Using) isAwait = false;
  else if (kind === VarKind.AwaitUsing) isAwait = true;
  else return false;
  const start = startAfterModifiers(self, file, s);
  const parentOfStmt = bound.parentOfStmt(s);
  const parentStatementKind =
    parentOfStmt.kind === ParentKind.Stmt && stmtIdIsSome(parentOfStmt.value) ? hir.stmts[parentOfStmt.value].kind : null;
  let codes: [[u32, u32], boolean] | null;
  if (parentStatementKind !== null && parentStatementKind.kind === StmtKindTag.ForIn && parentStatementKind.left === s) {
    codes = [[1493, 1494], true];
  } else if ((hir.varDecls[first].flags & FLAGS_AMBIENT) !== 0) {
    codes = [[1545, 1546], false];
  } else if (parentStatementKind !== null && parentStatementKind.kind === StmtKindTag.Switch) {
    // A clause's statements have the `switch` as their parent.
    codes = [[1547, 1548], true];
  } else {
    codes = null;
  }
  if (codes !== null) {
    const [codes2, isEarly] = codes;
    const code = at2(codes2, bitOf(isAwait));
    if (isEarly) return earlyGrammarErrorAt(self, [file, start, end2], code, []);
    return grammarErrorAt(self, [file, start, end2], code, []);
  }
  return isAwait && checkGrammarAwaitOrAwaitUsing(self, file, hir.node<StmtId>(s, stmtIdToNode), start, given => end2, false);
}

/** `checkVariableStatement`, before the declarations. */
export function checkGrammarVariableStatement(self: Checker, file: FileId, s: StmtId, decls: Span<VarDeclId>): void {
  if (
    (fileInStmtModifiers(checkerHir(self, file), s).isEmpty() || !checkGrammarModifiers<StmtId>(self, file, s, stmtIdToNode)) &&
    !checkGrammarVariableDeclarationList(self, file, s, decls)
  ) {
    checkGrammarForDisallowedBlockScopedVariableStatement(self, file, s, decls);
  }
}

/** `checkGrammarForDisallowedBlockScopedVariableStatement`: 1156. */
function checkGrammarForDisallowedBlockScopedVariableStatement(self: Checker, file: FileId, s: StmtId, decls: Span<VarDeclId>): void {
  const hir = checkerHir(self, file);
  const fromStart = decls.start;
  const end = (decls.start + decls.len) >>> 0;
  let found: u32 | null = null;
  for (let i = fromStart; i < end; i++) {
    found = varDeclIdFrom(i);
    break;
  }
  let keyword: string;
  if (found !== null && hir.varDecls[found].kind === VarKind.Let) keyword = "let";
  else if (found !== null && hir.varDecls[found].kind === VarKind.Const) keyword = "const";
  else if (found !== null && hir.varDecls[found].kind === VarKind.Using) keyword = "using";
  else if (found !== null && hir.varDecls[found].kind === VarKind.AwaitUsing) keyword = "await using";
  else return;
  if (!containerAllowsBlockScopedVariable(self, file, s)) {
    earlyErrorAt(self, [file, hir.stmts[s].start, hir.stmts[s].loc.end], 1156, [{ kind: ArgKind.Text, value: keyword }]);
  }
}

/** `containerAllowsBlockScopedVariable(node.Parent)` for the statement `s`. */
function containerAllowsBlockScopedVariable(self: Checker, file: FileId, s: StmtId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let parent = bound.parentOfStmt(s);
  for (;;) {
    if (parent.kind !== ParentKind.Stmt) break;
    const p = parent.value;
    if (!stmtIdIsSome(p)) break;
    switch (hir.stmts[p].kind.kind) {
      case StmtKindTag.Labeled:
        parent = bound.parentOfStmt(p);
        break;
      case StmtKindTag.If:
      case StmtKindTag.While:
      case StmtKindTag.DoWhile:
      case StmtKindTag.For:
      case StmtKindTag.ForIn:
      case StmtKindTag.ForOf:
      case StmtKindTag.With:
        return false;
      default:
        return true;
    }
  }
  return true;
}

/** `checkTypeAliasDeclaration`, `checkInterfaceDeclaration`: 1156. */
export function checkGrammarTypeDeclaration(self: Checker, file: FileId, s: StmtId, name: u32, keyword: string): void {
  "use inline";
  if (!containerAllowsBlockScopedVariable(self, file, s)) {
    grammarErrorAt(self, [file, name, 0], 1156, [{ kind: ArgKind.Text, value: keyword }]);
  }
}

/**
 * `checkCatchClause`, after the variable: 1196 (the caught value can be anything), 1197, and 2492 (the block can't
 * redeclare the name).
 */
export function checkCatchClause(self: Checker, file: FileId, param: VarDeclId, handler: StmtId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const caught = hir.varDecls[param];
  if (typeNodeIdIsSome(caught.ty)) {
    const ty = typeFromNode(self, file, caught.ty);
    if (!hasAnyFlag(self, ty) && ty !== TYPE_ID_UNKNOWN) grammarErrorAt(self, [file, startOfType(hir, caught.ty), 0], 1196, []);
    return;
  }
  if (exprIdIsSome(caught.init)) {
    earlyGrammarErrorAt(self, [file, startOf(self, file, caught.init), 0], 1197, []);
    return;
  }
  // `node.Locals()` is the scope around the block, and `Block.Locals()` is the one around its statements.
  const kind = hir.stmts[handler].kind;
  if (kind.kind !== StmtKindTag.Block) return;
  const range = kind.value.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return;
  const first = stmtIdFrom(ids[rangeFrom]);
  const clause = bound.scopeOfStmt(handler);
  const block = bound.scopeOfStmt(first);
  if (scopeIdIsNone(clause) || scopeIdIsNone(block)) return;
  const blockLocals = bound.scopes[block].locals;
  const table = bound.table(bound.scopes[clause].locals);
  for (const [caughtName] of table) {
    const blockLocal = bound.lookup(blockLocals, caughtName);
    if (blockLocal !== null) {
      const symbol = bound.symbol(blockLocal);
      if ((symbol.flags & SYM_FLAGS_BLOCK_SCOPED_VARIABLE) !== 0) {
        const at = symbol.valueDeclaration;
        if (at < symbol.decls.length) {
          const declaration = symbol.decls[at];
          earlyGrammarErrorOnNode<Decl>(self, file, declaration, 2492, [{ kind: ArgKind.Atom, value: caughtName }], declToNode);
        }
      }
    }
  }
}

/** `checkAwaitExpression`, before the operand. */
export function checkGrammarAwaitExpression(self: Checker, file: FileId, e: ExprId): void {
  if (isInBodyOfAsyncFunction(self, file, e)) return;
  const hir = checkerHir(self, file);
  const start = hir.exprs[e].pos;
  if (isWordAt(cowDeref_U8s(hir.text), start, letters("await"))) {
    const end = (c: Checker): u32 => endInsideParentheses(c, file, e);
    checkGrammarAwaitOrAwaitUsing(self, file, hir.node<ExprId>(e, exprIdToNode), start, end, true);
  }
}

/**
 * True if only expressions and statements are between `e` and the body of an `async` function: `await` is always
 * allowed there.
 */
function isInBodyOfAsyncFunction(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let parent = bound.parentOfExpr(e);
  for (;;) {
    let parent2: Parent;
    switch (parent.kind) {
      case ParentKind.Expr: {
        const above = parent.value;
        parent2 = bound.parentOfExpr(above);
        break;
      }
      case ParentKind.Stmt: {
        const above = parent.value;
        if (stmtIdIsSome(above)) {
          parent2 = bound.parentOfStmt(above);
          break;
        }
        return false;
      }
      case ParentKind.VarInit: {
        const declaration = parent.value;
        parent2 = { kind: ParentKind.Stmt, value: bound.varStmt[declaration] };
        break;
      }
      case ParentKind.Prop: {
        const property = parent.value;
        parent2 = { kind: ParentKind.Expr, value: bound.propOwner[property] };
        break;
      }
      case ParentKind.Case: {
        const case_ = parent.value;
        parent2 = { kind: ParentKind.Stmt, value: bound.caseStmt[case_] };
        break;
      }
      case ParentKind.FnBody: {
        const function_ = parent.value;
        return (hir.fns[function_].flags & FLAGS_ASYNC) !== 0;
      }
      default:
        return false;
    }
    parent = parent2;
  }
}

/**
 * `checkGrammarAwaitOrAwaitUsing` for the `await` expression or the declaration list of an `await using` that
 * starts at `start`: 1308 1375 1378 2524 18037, 2852 2853 2854 18054, and 1309. `end` returns its end, and is only
 * called when the error spans the whole node.
 */
function checkGrammarAwaitOrAwaitUsing(
  self: Checker,
  file: FileId,
  node: Node,
  start: u32,
  end: (a: Checker) => u32,
  isAwaitExpression: boolean,
): boolean {
  const hir = checkerHir(self, file);
  const nodeContext = awaitContextOf(self, file, node);
  // Where `await` isn't a keyword, `await (x)` is a call of an identifier with that name.
  if (
    isAwaitExpression &&
    !(nodeContext === AwaitContext.Allowed || nodeContext === AwaitContext.StaticBlock) &&
    afterAwait(cowDeref_U8s(hir.text), start) !== AfterAwait.Operand
  )
    return false;
  const codes: [u32, u32, u32, u32] = isAwaitExpression ? [18037, 1375, 1378, 1308] : [18054, 2853, 2854, 2852];
  let holds: boolean;
  matched: {
    switch (nodeContext) {
      case AwaitContext.Allowed:
        holds = false;
        break matched;
      case AwaitContext.StaticBlock:
        // "We report this regardless as to whether there are parse diagnostics."
        earlyErrorAt(self, [file, start, end(self)], codes[0], []);
        holds = true;
        break matched;
    }
    if (hasParseDiagnostics(hir)) {
      holds = false;
      break matched;
    }
    switch (nodeContext) {
      case AwaitContext.TopLevel:
        holds = checkTopLevelAwait(self, file, start, codes[1], codes[2]);
        break;
      default: {
        const related = pinned(functionToMarkAsync(self, file, node, false));
        const diagnostic = earlyErrorAt(self, [file, start, 0], codes[3], []);
        diagnostic.relatedInformation.add(related.all());
        holds = true;
        break;
      }
    }
  }
  let hasError: boolean = holds;
  if (isAwaitExpression && hir.isInParameterInitializerBeforeContainingFunction(node)) {
    earlyErrorAt(self, [file, start, end(self)], 2524, []);
    hasError = true;
  }
  if (isAwaitExpression && !hasError && isAwaitRefusedAt(self, file, node)) {
    earlyErrorAt(self, [file, start, 0], 1308, []);
    hasError = true;
  }
  return hasError;
}

/**
 * The `switch` on `moduleKind` in `checkGrammarAwaitOrAwaitUsing` and `checkGrammarForInOrForOfStatement`, and the
 * code before it: the diagnostics for an `await` at `start`, at the top level of a file.
 */
function checkTopLevelAwait(self: Checker, file: FileId, start: u32, isNoModule: u32, optionsDoNotHaveIt: u32): boolean {
  const kind = moduleOptions(self, file).module;
  const isModule = isEffectiveExternalModule(self, file);
  if (!isModule) errorAt(self, [file, start, 0], isNoModule, []);
  // `GetImpliedNodeFormatForFile`: the extension decides, regardless of the module resolution mode.
  const module = self.files.module(file);
  const isEsm = module.specifiesEsm || endsWithText(module.path.pretty, ".mts");
  const supportsTopLevelAwait =
    moduleKindIsNode(kind) ||
    kind === ModuleKind.Es2022 ||
    kind === ModuleKind.EsNext ||
    kind === ModuleKind.Preserve ||
    kind === ModuleKind.System;
  if (moduleKindIsNode(kind) && !isEsm) errorAt(self, [file, start, 0], 1309, []);
  else if (!supportsTopLevelAwait || isTargetBeforeEs2017(self)) errorAt(self, [file, start, 0], optionsDoNotHaveIt, []);
  else return !isModule;
  return true;
}

/** `IsEffectiveExternalModule` */
export function isEffectiveExternalModule(self: Checker, file: FileId): boolean {
  const module = self.files.module(file);
  const kind = moduleOptions(self, file).module;
  // `isCommonJSContainingModuleKind`
  return module.facts.hasModuleSyntax || ((kind === ModuleKind.CommonJs || moduleKindIsNode(kind)) && module.facts.hasCommonjsIndicator);
}

/** `getContainingFunctionOrClassStaticBlock`, `NodeFlagsAwaitContext` and `IsInTopLevelContext` of `node`. */
function awaitContextOf(self: Checker, file: FileId, node: Node): AwaitContext {
  const hir = checkerHir(self, file);
  const container = hir.getContainingFunctionOrClassStaticBlock(node);
  if (hir.withKind(container) === Kind.ClassStaticBlockDeclaration) return AwaitContext.StaticBlock;
  const isInIt = hir.awaitContext(node);
  let isInAwaitContext: boolean;
  if (!(isInIt instanceof ThrownSemaNodeNode)) {
    isInAwaitContext = isInIt;
  } else {
    const statement = isInIt.error;
    if (self.reparsedForAwait === null) {
      // `parseSourceFileWorker`: a declaration file isn't reparsed.
      const isParsedAgain = hir.hasModuleSyntax && hir.kind !== FileKind.Declaration;
      let statements: Pinned<Vec<StmtId>>;
      if (isParsedAgain) {
        const index = exprsByKind(self, file);
        statements = statementsReparsedForAwait(self, file, index);
      } else {
        statements = new Vec<u32>();
      }
      self.reparsedForAwait = statements;
    }
    const reparsedForAwait: Pinned<Vec<StmtId>> | null = self.reparsedForAwait;
    const parsedAgain: Lasting<StmtId[]> = reparsedForAwait !== null ? reparsedForAwait.all() : [];
    const data = hir.data(statement);
    done2: {
      if (data.kind === NodeDataKind.Stmt) {
        const s = data.value;
        if (!(searchBy(parsedAgain, x => stmtIdCmp(x, s)) instanceof ThrownUsize)) {
          isInAwaitContext = true;
          break done2;
        }
      }
      isInAwaitContext = false;
    }
  }
  if (isInAwaitContext) return AwaitContext.Allowed;
  if (hir.isInTopLevelContext(node)) return AwaitContext.TopLevel;
  return AwaitContext.Other;
}

/**
 * From `checkVariableLikeDeclaration`: 2850 2851, or a more specific error. A value to be disposed must have the
 * required members.
 */
export function checkInitializerOfUsingDeclaration(self: Checker, file: FileId, d: VarDeclId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const decl = hir.varDecls[d];
  const stmt = bound.varStmt[d];
  if (exprIdIsNone(decl.init) || stmtIdIsNone(stmt) || hir.pats[decl.pat].kind.kind !== PatKindTag.Ident) return;
  // `getGlobalDisposableType`, `getGlobalAsyncDisposableType`: a missing global type is reported without a file,
  // and the check is skipped.
  const isAwait = decl.kind === VarKind.AwaitUsing;
  const target = pinned(new Vec<u32>(64));
  const all: Lasting<u32[]> = [AsyncDisposable, Disposable];
  for (const name of all) {
    if (name === AsyncDisposable && !isAwait) continue;
    if (getGlobalType(self, name, 0) !== null) target.push(globalRef(self, name, []));
  }
  if (target.length !== 1 + bitOf(isAwait)) return;
  target.pushAll(TYPE_ID_NULL, TYPE_ID_UNDEFINED);
  const target2 = checkerUnion(self, target.all());
  // `widenTypeForVariableLikeDeclaration`: an object literal may have excess properties.
  const source = typeOfExpr(self, file, decl.init);
  const source2 = getWidenedType(self, source);
  const at = errorStartOf(self, file, decl.init);
  // An anonymous function uses the variable's name.
  const at2: [FileId, u32, u32] =
    at === hir.pats[decl.pat].pos ? spanOfToken(self, file, at) : [file, at, errorEndOf(self, file, decl.init)];
  checkTypeAssignableTo(self, source2, target2, at2, 2850 + bitOf(isAwait));
}

/**
 * Reports the errors in `e` that were discarded when `e` was first checked, two messages deep.
 *
 * tsc calls `getTypeOfExpression(e)` whenever it prints a type that it inferred from `e`, and that checks `e`
 * again without a cache. So these errors are reported if the type is printed again less than two messages deep.
 */
export function reportDiscardedErrorsOf(self: Checker, file: FileId, e: ExprId): void {
  if (
    (self.expressionsCachedWithErrorsDiscarded.length === 0 &&
      self.signaturesResolvedWithErrorsDiscarded.length === 0 &&
      self.startsOfDiscardedErrors.length === 0) ||
    self.serializationLevel >= MAX_SERIALIZATION_LEVEL ||
    self.task.file !== file
  )
    return;
  const start = startOf(self, file, e);
  const end = endOfExpr(self, file, e);
  const all = self.expressionsCachedWithErrorsDiscarded.all();
  const all2 = self.signaturesResolvedWithErrorsDiscarded.all();
  let found: boolean = false;
  outer: {
    for (const item of all) {
      endOfExpr(self, file, item);
      if (startOf(self, file, item) < end) {
        startOf(self, file, item);
        if (start < endOfExpr(self, file, item)) {
          found = true;
          break outer;
        }
      }
    }
    for (const item of all2) {
      endOfExpr(self, file, item);
      if (startOf(self, file, item) < end) {
        startOf(self, file, item);
        if (start < endOfExpr(self, file, item)) {
          found = true;
          break outer;
        }
      }
    }
  }
  if (!found && !self.startsOfDiscardedErrors.all().some(x => x >= start && x < end)) return;
  const hir = checkerHir(self, file);
  // `getQuickTypeOfExpression`. Nothing rechecks the arguments of a resolved call, or the operand of a cast.
  const kind = hir.exprs[e].kind;
  let checkedAgain: ExprId;
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
    const call = kind.value;
    checkedAgain = hir.calls[call].callee;
  } else {
    if (kind.kind === ExprKindTag.As) return;
    checkedAgain = e;
  }
  const reported = self.reported.length;
  // The evaluation reports some errors and the walk reports the rest. A recheck drops what it reports unless
  // `contextFreeLevel` says otherwise.
  const level = self.inferenceContexts.length;
  const outer2 = self.contextFreeLevel;
  self.contextFreeLevel = level;
  checkExpressionUncached(self, file, checkedAgain, CHECK_MODE_TYPE_ONLY);
  self.contextFreeLevel = outer2;
  checkExpression(self, file, checkedAgain);
  // `removeDiagnosticsInUncheckedRanges` removes what the walk reports there, but not these.
  const reporteds = self.reported.all();
  for (let i = reported; i < reporteds.length; i++) {
    const diagnostic = reporteds[i];
    diagnostic.byAnotherNode = true;
  }
}

/**
 * The ranges of `expressionsCachedWithErrorsDiscarded`, where everything `checkExpression` reported was
 * discarded, minus the nodes that `checkDeferredNodes` has checked since.
 */
function rangesCheckedDiscarding(self: Checker, file: FileId): Vec<[u32, u32]> {
  const ranges = pinned(new Vec<[u32, u32]>());
  for (const e of self.expressionsCachedWithErrorsDiscarded.all()) {
    if (!self.isDeferredNode.has(e)) {
      const deferred = pinned(new Vec<[u32, u32]>());
      rangesOfDeferredNodes(self, file, checkerHir(self, file).node<ExprId>(e, exprIdToNode), deferred);
      const range = startOf(self, file, e);
      const range2 = endOfExpr(self, file, e);
      ranges.add(partsOutside([range, range2], deferred).all());
    }
  }
  return ranges.moved();
}

/** The ranges of the outermost nodes below `node` that `checkNodeDeferred` was called with. */
function rangesOfDeferredNodes(self: Checker, file: FileId, node: Node, found: Pinned<Vec<[u32, u32]>>): void {
  const hir = checkerHir(self, file);
  hir.forEachChild(node, child => {
    const data = hir.data(child);
    const expression =
      data.kind === NodeDataKind.Expr ? data.value : data.kind === NodeDataKind.Prop ? hir.props[data.value].value : EXPR_ID_NONE;
    if (self.isDeferredNode.has(expression)) {
      found.push([hir.start(child), endOfNode(self, file, child)]);
    } else {
      rangesOfDeferredNodes(self, file, child, found);
    }
    return false;
  });
}

/**
 * Removes the diagnostics reported inside ranges that `checkSourceFile` never visits. Parser and binder
 * diagnostics are kept. Runs after all passes.
 */
export function removeDiagnosticsInUncheckedRanges(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const discarded = pinned(rangesCheckedDiscarding(self, file));
  const neverChecked = pinned(new Vec<[u32, u32]>());
  neverChecked.add(self.neverChecked.all());
  neverChecked.add(discarded.all());
  let dropsDiscarded: boolean = false;
  if (neverChecked.length !== 0) {
    self.reported.retain(d => {
      // Reported on the node that isn't checked, and only by the check of its parent.
      // Likewise, on an element of a heritage clause. A class below it can have them.
      const holds = d.file !== file || !neverChecked.all().some(x => d.start >= x[0] && d.start < x[1]);
      const holds2 =
        holds ||
        d.byEmit ||
        d.byAnotherNode ||
        d.code === 1039 ||
        d.code === 1136 ||
        d.code === 1141 ||
        d.code === 1254 ||
        ((d.code === 1174 || d.code === 2499 || d.code === 2500) && neverChecked.all().some(x => x[0] === d.start));
      let isKept: boolean = holds2 || isBinderDiagnostic(d.code);
      if (!isKept) {
        isKept = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics).some(x => {
          const kind = x.kind;
          return !(kind === DiagnosticKind.Grammar || kind === DiagnosticKind.Checker) && x.start === d.start && x.code === d.code;
        });
      }
      const holds3 = !isKept && discarded.all().some(x => d.start >= x[0] && d.start < x[1]);
      dropsDiscarded ||= holds3;
      return isKept;
    });
  }
  if (dropsDiscarded) discardTaskUnlessFirst(self);
}

/** `languageVersion < ES2017`. `GetEmitScriptTarget`: an unset target means the latest. */
function isTargetBeforeEs2017(self: Checker): boolean {
  "use inline";
  const target = self.p.files.options.target;
  return target !== ScriptTarget.None && scriptTargetCmp(target, ScriptTarget.ES2017) < 0;
}

/**
 * `reparseTopLevelAwait`: a module's statements in which `await` was parsed as an identifier are reparsed with
 * `await` as a keyword, and are in an await context from then on. If that makes a statement longer than it was,
 * the parser continues in that mode until it has passed the next such statements, or to the end of the file if
 * there are none.
 */
function statementsReparsedForAwait(self: Checker, file: FileId, index: Pinned<ExprsByKind>): Vec<StmtId> {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // The statements in which `await` was parsed as an identifier, and whether the statement ended directly after
  // it.
  const flagged = pinned(new Vec<[u32, boolean]>());
  const name = atoms(self).lookup(letters("await"));
  if (name !== null) {
    for (const e of index.of(ExprTag.Ident)) {
      // `parsePropertyName` restores it, and to the parser `{ await }` is only a property name.
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Ident && kind.value === name) {
        const parentOfExpr = bound.parentOfExpr(e);
        if (!(parentOfExpr.kind === ParentKind.Prop && hir.props[parentOfExpr.value].kind === PropKind.Shorthand)) {
          const s = statementWithAwaitIdentifier(self, file, e);
          if (s !== null) flagged.push([s, false]);
        }
      }
    }
    // `newIdentifier`: also after a dot.
    for (const e of index.of(ExprTag.Dot)) {
      const kind = fileInCheckedKind(hir, e);
      if (kind.kind === ExprKindTag.Dot && kind.name === name) {
        const s = statementWithAwaitIdentifier(self, file, e);
        if (s !== null) flagged.push([s, false]);
      }
    }
  }
  for (const e of index.of(ExprTag.Await)) {
    const afterAwait2 = afterAwait(cowDeref_U8s(hir.text), hir.exprs[e].pos);
    let ends: boolean;
    switch (afterAwait2) {
      case AfterAwait.Operand:
        continue;
      case AfterAwait.Continues:
        ends = false;
        break;
      default:
        ends = true;
        break;
    }
    const s = statementWithAwaitIdentifier(self, file, e);
    if (s !== null) flagged.push([s, ends]);
  }
  const reparsed = pinned(new Vec<u32>());
  if (flagged.length === 0) return reparsed.moved();
  let continues: boolean = false;
  const range = hir.body.range();
  const ids = hir.ids;
  const [from, to] = range;
  let statements = subarray(ids, from, to);
  for (;;) {
    const left = statements;
    if (left.length > 0) statements = subarray(left, 1);
    if (left.length === 0) break;
    const s = left[0];
    const isFlaggedHere = flagged.all().some(x => x[0] === s);
    if (isFlaggedHere || continues) reparsed.push(s);
    if (isFlaggedHere) {
      if (flagged.all().some(x => x[0] === s && x[1])) {
        continues = true;
      } else {
        let holds: boolean;
        if (statements.length > 0) {
          const s = statements[0];
          holds = flagged.all().some(x => x[0] === s);
        } else {
          holds = false;
        }
        if (!holds) continues = false;
      }
    }
  }
  sharedSortUnstable<StmtId>(reparsed.all(), u32Cmp);
  return reparsed.moved();
}

/**
 * The statement of the file whose `statementHasAwaitIdentifier` is set by the identifier `await` at `e`. `null` if
 * the flag is restored on the way out, or if `await` is already a keyword there.
 */
function statementWithAwaitIdentifier(self: Checker, file: FileId, e: ExprId): StmtId | null {
  const hir = checkerHir(self, file);
  let below: Node = hir.node<ExprId>(e, exprIdToNode);
  for (;;) {
    const above = hir.parent(below);
    const kind = hir.withKind(above);
    switch (kind) {
      case Kind.SourceFile: {
        const data = hir.data(below);
        if (data.kind === NodeDataKind.Stmt) return data.value;
        return null;
      }
      case Kind.Unknown:
      case Kind.ModuleDeclaration:
      case Kind.EnumDeclaration:
      case Kind.ComputedPropertyName:
      case Kind.ExportAssignment:
        return null;
      case Kind.Block:
        // `parseFunctionBlock`
        if (nodePart_205(above) === Part.Body) return null;
        break;
      case Kind.ClassDeclaration:
        if ((hir.flags(above) & FLAGS_AMBIENT) !== 0) return null;
        break;
      default:
        if (
          kindIsFunctionLike(kind) &&
          (hir.flags(above) & FLAGS_ASYNC) !== 0 &&
          (hir.data(below).kind === NodeDataKind.Param || below === hir.withBody(above))
        )
          return null;
    }
    below = above;
  }
}

/**
 * 1356 at the function that contains `node`: `getContainingFunctionOrClassStaticBlock`, `GetContainingFunction`.
 * Empty for a constructor. `isLoop`: a `for await` doesn't test whether the function is `async`.
 */
function functionToMarkAsync(self: Checker, file: FileId, node: Node, isLoop: boolean): Records<Reported> {
  const hir = checkerHir(self, file);
  const container = hir.getContainingFunction(node);
  if (nodeIsNone(container) || hir.withKind(container) === Kind.Constructor || (!isLoop && (hir.flags(container) & FLAGS_ASYNC) !== 0))
    return new Records<Reported>();
  const [start, end]: [u32, u32] = errorRangeOfFn(self, file, hir.functionOf(container));
  return recordsOver<Reported>(recordsOf([Reported.bare([file, start, end], 1356)]));
}

/** `GetContainingFunction` */
export function getContainingFunction(self: Checker, file: FileId, e: ExprId): FnId | null {
  const hir = checkerHir(self, file);
  return fnIdSome(hir.functionOf(hir.getContainingFunction(hir.node<ExprId>(e, exprIdToNode))));
}
