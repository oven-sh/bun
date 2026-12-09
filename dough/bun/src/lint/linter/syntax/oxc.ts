"use on demand";
"use among threads";
import { Buf, charIn, concat, orderOfBytes, stripSuffix, utf8Of } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiHexDigit,
  isSame,
  isText,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { fromU32, saturatingAddU32, saturatingMulU32, toDigit } from "../../../../rust/integers.ts";
import { ThrownUsize, anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { lenUtf8Char } from "../../../../rust/rare.ts";
import { Records, recordsOf, recordsOver, swapRecords } from "../../../../rust/records.ts";
import { Vec, pinned, searchBy } from "../../../../rust/vec.ts";
import { ch, latin1, letters, subarray } from "dough";
import { indexOf, indexOfAny, lastIndexOfAny } from "../../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey2, sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32AndU32CmpOrd2, u32Cmp } from "../../../common/answers.ts";
import { Class, FnBodyKind, Func as AstDeclFunc, KeyKindTag, Param as AstDeclParam, Prop } from "../../ast/decl.ts";
import { Expr as AstExprExpr } from "../../ast/expr.ts";
import { body, endOfTokenBefore, hasRareSyntax, isDeclarationFile, isInJsdoc, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeEnclosingFunction, nodeParent } from "../../ast/node.ts";
import { Pat as AstPatPat } from "../../ast/pat.ts";
import { exprInTree } from "../../ast/reach.ts";
import { Stmt as StmtStmt, StmtTag, VarDecl as AstStmtVarDecl } from "../../ast/stmt.ts";
import { ImportAttributes } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import {
  exportAssignmentWithOtherExports,
  forAwaitOutsideAsync,
  moduleSyntaxInCommonjs,
  oxcErrors,
  usingInScript,
  withInStrictCode,
} from "./espree.ts";
import { OxcDetails, Stage, SyntaxError, syntaxErrorOrder, toOxcErrors } from "./index.ts";
import { decodeRecordedError, errors as syntaxOxcTypescriptErrors, recordedErrors } from "./oxc-typescript.ts";
import { errors as oxcKeywordsErrors } from "./oxc/keywords.ts";
import {
  classMembers,
  countOfRedeclarations as oxcNamesCountOfRedeclarations,
  duplicateExports,
  exports,
  redeclarations,
} from "./oxc/names.ts";
import { errors as oxcTargetsErrors } from "./oxc/targets.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import {
  type TokensToken,
  nextToken,
  skipTrivia,
  tokenAfter as tokensTokenAfter,
  tokenBefore,
  tokenLen,
  tokensAfter,
  tokensBefore,
} from "../../tokens/index.ts";
import { canBeScriptOrModule, hasModuleSyntax, isStrictMode } from "../../utils/oxlint.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { type Utf8Chunk, Utf8Chunks } from "../../../model/core/str/lossy.ts";
import { KNOWN_await, type SemaAtom, atomIsNone, atomIsSome } from "../../../sema/atom.ts";
import { ClassOwnerKind, ParentKind, scopeIdIsSome } from "../../../sema/bind/index.ts";
import {
  type Diagnostic,
  DiagnosticKind,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  ExprTag,
  FLAGS_AMBIENT,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_REST,
  type Flags,
  FnKind,
  type Func as HirFunc,
  type Import,
  type Jsx,
  type Modifier,
  ModifierKindTag,
  NESTED_DECLARE,
  ODD_DECLARATION,
  ODD_EXPORT,
  type Param as SemaHirParam,
  type PatKind,
  PatKindTag,
  PropKind,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  type VarDecl as HirVarDecl,
  VarKind,
  equalsModifierKind,
  exprIdIsNone,
  getValueOfPatKind,
  paramIdFrom,
} from "../../../sema/hir.ts";
import { format, message as semaMessagesMessage } from "../../../sema/messages.ts";

const AWAIT_IS_ONLY: Bytes = letters("`await` is only allowed within async functions and at the top levels of modules");

function isKeyword(modifier: Modifier, flag: Flags): boolean {
  return equalsModifierKind(modifier.kind, { kind: ModifierKindTag.Keyword, value: flag });
}

/**
 * Each `await` outside an async function and each `yield` outside a generator. oxc's parser reports these, so our
 * parser records them in `recorded`.
 */
function misplacedAwaitAndYield(file: File, recorded: Lasting<Diagnostic[]>): Records<SyntaxError> {
  const hir = file.hir;
  if (recorded.length === 0) return new Records<SyntaxError>();
  // A file that can still turn out to be a module may have an `await` outside every function and namespace.
  const canBeModule = canBeScriptOrModule(file);
  const all = pinned(new Records<SyntaxError>());
  for (const item of recorded) {
    let holds = item.kind === DiagnosticKind.Grammar;
    if (holds) {
      if (item.code === 1163) {
        holds = true;
      } else if (item.code === 1308) {
        let holds2 = !canBeModule;
        if (!holds2) {
          const at = item.start;
          const end = hir.fns.length;
          const modules = hir.modules;
          let found: boolean = false;
          outer2: {
            for (let i = 0; i < end; i++) {
              const it = AstDeclFunc.fromRaw(file, i);
              const body = it.body();
              const span =
                it.kind() === FnKind.StaticBlock || !it.isInTree()
                  ? null
                  : body.kind === FnBodyKind.Expr
                    ? body.value.span()
                    : it.bodySpan();
              if (span === null) continue;
              if (span.start <= at && at < span.end) {
                found = true;
                break outer2;
              }
            }
            for (const module of modules) {
              const moduleAt = module.stmt;
              if (moduleAt >= hir.stmts.length) continue;
              const it = hir.stmts[moduleAt];
              const it2 = Span.new(it.start, it.loc.end);
              if (it2.start <= at && at < it2.end) {
                found = true;
                break outer2;
              }
            }
          }
          holds2 = found;
        }
        holds = holds2;
        if (holds) {
          // Only the first `await` of `await await a` is reported.
          const token = tokenBefore(file, Span.empty(item.start));
          const before = token !== null ? token.span().start : null;
          holds = !(before !== null && recorded.some(x => x.kind === DiagnosticKind.Grammar && x.code === 1308 && x.start === before));
        }
      } else {
        holds = false;
      }
    }
    if (!holds) continue;
    let message: Bytes;
    let help: string;
    if (item.code === 1163) {
      message = letters("A 'yield' expression is only allowed in a generator body.");
      help = "Either remove this `yield` or change the enclosing function to a generator function (`function*`)";
    } else {
      message = AWAIT_IS_ONLY;
      help = "Either remove this `await` or add the `async` keyword to the enclosing function";
    }
    const error = pinned(new SyntaxError(/* at */ item.start, /* end */ 0, Buf.of(message), OxcDetails.default()));
    all.push(error.stage(Stage.Parser).help({ kind: CowKind.Borrowed, value: help }));
  }
  return all.moved();
}

/** The `for`, `for-in` or `for-of` whose head is the declaration list `statement`. */
export function loopWithHead(file: File, statement: usize): StmtKind | null {
  const parentOfStmt = file.bound.parentOfStmt(statement >>> 0);
  if (parentOfStmt.kind !== ParentKind.Stmt) return null;
  const parent = parentOfStmt.value;
  if (parent >= file.hir.stmts.length) return null;
  const kind = file.hir.stmts[parent].kind;
  let head: StmtId;
  if (kind.kind === StmtKindTag.For) head = kind.init;
  else if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) head = kind.left;
  else return null;
  return head === statement ? kind : null;
}

/** `names::countOfRedeclarations` */
export function countOfRedeclarations(file: File): usize {
  return oxcNamesCountOfRedeclarations(file);
}

/** `const` with nothing after it. `let a,;`. `for (const a, b of c)`. */
function declarationList(file: File): Records<SyntaxError> {
  if (!hasRareSyntax(file, ODD_DECLARATION)) return new Records<SyntaxError>();
  const text = file.hir.text;
  const all = file.stmtsOf(StmtTag.Var);
  const loops: [[StmtTag, string], [StmtTag, string]] = [
    [StmtTag.ForIn, "in"],
    [StmtTag.ForOf, "of"],
  ];
  const stmtTags: Lasting<[StmtTag, string][]> = [loops[0], loops[1]];
  const records = pinned(new Records<SyntaxError>());
  for (const item of all) {
    const f = (it: StmtStmt): Pinned<SyntaxError> | null => {
      const raw = it.tryRaw();
      if (raw === null) return null;
      const kind = raw.kind;
      if (kind.kind !== StmtKindTag.Var) return null;
      const [from, to]: [usize, usize] = kind.value.range();
      if (!(from <= to && to <= file.hir.varDecls.length)) return null;
      if (to - from <= 0) {
        const isHead = loopWithHead(file, it.id) !== null;
        // Skip `export` and `declare`.
        let keyword = nextToken(text, raw.start);
        for (;;) {
          const bytes = slice(file, keyword);
          if (!(isText(bytes, "export") || isText(bytes, "declare"))) break;
          keyword = nextToken(text, keyword.end);
        }
        if (!isHead) {
          const at = nextToken(text, keyword.end);
          // The error at a token where oxc expects a variable name.
          const key = slice(file, at);
          const searchBy2 = !(searchBy(RESERVED, x => orderOfBytes(x, key)) instanceof ThrownUsize);
          const error = searchBy2 ? pinned(reservedWord(at, slice(file, at))) : pinned(SyntaxError.oxcError(at, "Unexpected token"));
          return error.stage(Stage.Fatal);
        }
        return null;
      }
      const last = file.hir.varDecls[to - 1];
      const comma = skipTrivia(text, last.loc.end);
      if (comma < text.length && text[comma] === ch(",")) {
        const at = nextToken(text, (comma + 1) >>> 0);
        const key = slice(file, at);
        const searchBy2 = !(searchBy(RESERVED, x => orderOfBytes(x, key)) instanceof ThrownUsize);
        const error = searchBy2 ? pinned(reservedWord(at, slice(file, at))) : pinned(SyntaxError.oxcError(at, "Unexpected token"));
        return error.stage(Stage.Fatal);
      }
      return null;
    };
    const syntaxError = f(StmtStmt.fromRaw(file, item));
    if (syntaxError === null) continue;
    records.push(syntaxError);
  }
  for (const [tag, word] of stmtTags) {
    for (const item of file.stmtsOf(tag)) {
      const f = (it: StmtStmt): Pinned<SyntaxError> | null => {
        const raw = it.tryRaw();
        if (raw === null) return null;
        const kind = raw.kind;
        if (!(kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf)) return null;
        const left = kind.left;
        if (left >= file.hir.stmts.length) return null;
        const fileLeft = file.hir.stmts[left];
        const fileLeftKind = fileLeft.kind;
        if (fileLeftKind.kind === StmtKindTag.Var && fileLeftKind.value.len !== 1) {
          const message = `Only a single declaration is allowed in a \`for...${word}\` statement`;
          return SyntaxError.oxcError(Span.new(fileLeft.start, fileLeft.loc.end), message).stage(Stage.Parser);
        }
        return null;
      };
      const syntaxError = f(StmtStmt.fromRaw(file, item));
      if (syntaxError === null) continue;
      records.push(syntaxError);
    }
  }
  return records.moved();
}

/** `class {}` as a statement, unless it's `export default class {}`. */
function classWithoutName(file: File): Records<SyntaxError> {
  const { hir, bound } = file;
  const all = pinned(new Records<SyntaxError>());
  for (let item = 0; item < hir.classes.length; item++) {
    const it = hir.classes[item];
    const [from, to]: [usize, usize] = it.modifiers.range();
    const modifiers: Lasting<Modifier[]> = from <= to && to <= hir.modifiers.length ? subarray(hir.modifiers, from, to) : [];
    const holds =
      atomIsNone(it.name) &&
      item < bound.classScope.length &&
      scopeIdIsSome(bound.classScope[item]) &&
      isSomeAnd(item < bound.classOwner.length ? bound.classOwner[item] : null, classOwner => classOwner.kind === ClassOwnerKind.Stmt);
    if (!(holds && !(modifiers.some(x => isKeyword(x, FLAGS_EXPORT)) && modifiers.some(x => isKeyword(x, FLAGS_DEFAULT))))) continue;
    // oxc labels five characters starting at the first modifier or decorator other than `export`.
    const start = Class.fromRaw(file, item >>> 0).span().start;
    const start2: u32 =
      start <= file.hir.text.length && startsWithText(cut(file.hir.text, start), "export")
        ? skipTrivia(file.hir.text, (start + ("export".length >>> 0)) >>> 0)
        : start;
    const keyword = Span.new(start2, (start2 + ("class".length >>> 0)) >>> 0);
    all.push(SyntaxError.oxcError(keyword, "A class name is required."));
  }
  return all.moved();
}

/**
 * `const a`, `using a`, `let [a]`, unless a loop head assigns the value or the declaration is ambient.
 * `parserReportsPatterns` means the parser already reported `let [a]`, which it does for TypeScript in oxc's
 * dialect.
 */
function declarationsWithoutInitializer(file: File, parserReportsPatterns: boolean): Records<SyntaxError> {
  if (!hasRareSyntax(file, ODD_DECLARATION) || isDeclarationFile(file)) return new Records<SyntaxError>();
  const { hir, bound } = file;
  // Skip a `catch` parameter, whose statement is the `try`.
  const all = hir.varDecls;
  const records = pinned(new Records<SyntaxError>());
  for (let item = 0; item < all.length; item++) {
    const allIt = all[item];
    const holds =
      exprIdIsNone(allIt.init) &&
      holdsFor(
        !(allIt.kind === VarKind.Var || allIt.kind === VarKind.Let) ||
          isSomeAnd(
            allIt.pat < hir.pats.length ? hir.pats[allIt.pat].kind : null,
            kind => kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array,
          ),
        it => it,
      );
    const holds2 =
      holds &&
      (allIt.flags & FLAGS_AMBIENT) === 0 &&
      !(
        parserReportsPatterns &&
        isSomeAnd(
          allIt.pat < hir.pats.length ? hir.pats[allIt.pat].kind : null,
          kind => kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array,
        )
      );
    let holds3: boolean = holds2 && !isInJsdoc(file, allIt.loc.end);
    if (holds3) {
      if (item < bound.varStmt.length) {
        const statement = bound.varStmt[item];
        const kind = statement < hir.stmts.length ? hir.stmts[statement].kind : null;
        holds3 = kind !== null && kind.kind === StmtKindTag.Var;
        if (holds3) {
          const loop = loopWithHead(file, statement);
          holds3 = !(loop !== null && (loop.kind === StmtKindTag.ForIn || loop.kind === StmtKindTag.ForOf));
        }
      } else {
        holds3 = false;
      }
    }
    if (!holds3) continue;
    const f = ([i, it]: [usize, HirVarDecl]): [StmtId, HirVarDecl] | null => {
      if (i >= bound.varStmt.length) return null;
      return [bound.varStmt[i], it];
    };
    const stmtId = f([item, allIt]);
    if (stmtId === null) continue;
    const [statement, it] = stmtId;
    const kind2 = it.kind;
    let message: string;
    if (kind2 === VarKind.Using || kind2 === VarKind.AwaitUsing) {
      message = "Using declarations must have an initializer.";
    } else {
      const at = it.pat;
      const kind = at < hir.pats.length ? hir.pats[at].kind : null;
      if (kind !== null && (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array)) {
        message = "Missing initializer in destructuring declaration";
      } else {
        message = "Missing initializer in const declaration";
      }
    }
    // By then oxc has read the whole pattern, and in a `for` head it's at the `;`.
    const error = pinned(
      SyntaxError.oxcError(AstPatPat.new(file, it.pat).span(), message)
        .help_2("Add an initializer (e.g. ` = undefined`) here")
        .stage(Stage.Parser),
    );
    const at = it.pat;
    const kind = at < hir.pats.length ? hir.pats[at].kind : null;
    const x =
      (kind !== null && (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array)) || loopWithHead(file, statement) !== null;
    records.push(x ? error.noticedAt(skipTrivia(file.hir.text, it.loc.end)) : error);
  }
  return records.moved();
}

/**
 * A name bound by two parameters of a function or signature. That's only allowed in sloppy mode, in a function
 * declaration or expression whose parameters are all plain identifiers. The error is at the first one.
 */
function duplicateParameters(file: File): Records<SyntaxError> {
  const hir = file.hir;
  // Almost no file has a parameter list with a duplicate or a pattern.
  const all = pinned(new Records<SyntaxError>());
  if (!file.mayBindAParameterTwice) return all.moved();
  const names = pinned(new Vec<[u32, u32]>(64));
  const fns: Lasting<HirFunc[]> = hir.fns;
  for (let i = 0; i < fns.length; i++) {
    const raw = fns[i];
    // A single parameter can only bind a name twice in a pattern. That case isn't checked.
    if (raw.params.len < 2) continue;
    const [from, to]: [usize, usize] = raw.params.range();
    const params: Lasting<SemaHirParam[]> = from <= to && to <= hir.params.length ? subarray(hir.params, from, to) : [];
    names.length = 0;
    let areSimple: boolean = true;
    const fromStart = raw.params.start;
    const end = (raw.params.start + raw.params.len) >>> 0;
    const count = Math.min(params.length, end - fromStart);
    for (let i2 = 0; i2 < count; i2++) {
      const id = paramIdFrom(fromStart + i2);
      const param = params[i2];
      areSimple &&= exprIdIsNone(param.default_) && (param.flags & FLAGS_REST) === 0;
      const at = param.pat;
      let patKind: [PatKind, u32] | null;
      if (at < hir.pats.length) {
        const it = hir.pats[at];
        patKind = [it.kind, it.pos];
      } else {
        patKind = null;
      }
      if (patKind !== null && patKind[0].kind === PatKindTag.Ident) {
        const name = getValueOfPatKind(patKind[0]);
        const pos = patKind[1];
        names.push([name, pos]);
      } else {
        areSimple = false;
        AstDeclParam.new(file, id)
          .pat()
          .forEachBinding(it => {
            const raw = it.tryRaw();
            const patKind: PatKind | null = raw !== null ? raw.kind : null;
            if (patKind !== null && patKind.kind === PatKindTag.Ident) {
              const name = patKind.value;
              names.push([name, it.span().start]);
              return;
            }
          });
      }
    }
    // Sorting groups equal names together, in source order. Each one after the first is an error that also labels
    // the first.
    sortSliceUnstableByKey<[SemaAtom, u32], [u32, u32]>(names.all(), it => [it[0], it[1]], u32AndU32CmpOrd2);
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, names.length]);
    const refFrom = ref.value[0];
    const refEnd = ref.value[1];
    if (!anyFrom(refFrom, refEnd, i2 => names.room[i2 - 1][0] === names.room[i2][0])) continue;
    const func = AstDeclFunc.fromRaw(file, i >>> 0);
    const allows =
      areSimple &&
      (raw.kind === FnKind.Decl || raw.kind === FnKind.Expr) &&
      !isStrictMode(nodeScope({ kind: NodeKind.Func, value: func }), file);
    if (allows || !func.isInTree()) continue;
    let first: usize = 0;
    const namesEnd = names.length;
    for (let i2 = 1; i2 < namesEnd; i2++) {
      if (names.room[i2][0] !== names.room[first][0]) {
        first = i2;
        continue;
      }
      const at = names.room[first][1];
      const again3 = names.room[i2][1];
      const rest: Bytes = at <= file.hir.text.length ? cut(file.hir.text, at) : NOTHING;
      const to = tokenLen(rest);
      const name: Bytes = to <= rest.length ? cut(rest, 0, to) : NOTHING;
      const len = name.length >>> 0;
      const first2 = Span.new(at, (at + len) >>> 0);
      const again4 = Span.new(again3, (again3 + len) >>> 0);
      all.push(SyntaxError.redeclared("Identifier", name, first2, again4));
    }
  }
  return all.moved();
}

/**
 * `declare` at the start of a statement in a context that's already ambient: anywhere inside a `declare namespace`, a
 * `declare module`, `declare global`, a `declare function`, or a namespace or function in a declaration file. oxc
 * accepts it after `export`.
 */
function declareInAmbientContext(file: File): Records<SyntaxError> {
  if (!hasRareSyntax(file, NESTED_DECLARE)) return new Records<SyntaxError>();
  const hir = file.hir;
  const end = hir.stmts.length;
  const all = pinned(new Records<SyntaxError>());
  for (let item = 0; item < end; item++) {
    const f = (i: usize): u32 | null => {
      const modifierRange = hir.stmtModifiers(i >>> 0);
      const [from, to]: [usize, usize] = modifierRange.range();
      if (!(from <= to && to <= hir.modifiers.length)) return null;
      if (to - from <= 0) return null;
      const first = hir.modifiers[from];
      const isInTree = file.bound.parentOfStmt(i >>> 0).kind !== ParentKind.None;
      const statement: Node = { kind: NodeKind.Stmt, value: StmtStmt.fromRaw(file, i >>> 0) };
      let holds: boolean = isKeyword(first, FLAGS_AMBIENT) && isInTree;
      if (holds) {
        const iterator = pinned(nodeAncestors(statement));
        let found: boolean = false;
        for (let it = iterator.next(); it !== null; it = iterator.next()) {
          let holds: boolean;
          if (it.kind === NodeKind.Func) {
            const it2 = it.value;
            holds = isDeclarationFile(file) && it2.kind() !== FnKind.StaticBlock;
          } else if (it.kind === NodeKind.Stmt) {
            const it2 = it.value;
            const raw = it2.tryRaw();
            const stmtKind = raw !== null ? raw.kind : null;
            if (stmtKind !== null && stmtKind.kind === StmtKindTag.Module) {
              const id = stmtKind.value;
              holds = id < hir.modules.length && (hir.modules[id].flags & FLAGS_AMBIENT) !== 0;
            } else if (stmtKind !== null && (stmtKind.kind === StmtKindTag.Fn || stmtKind.kind === StmtKindTag.Class)) {
              holds = (it2.flags() & FLAGS_AMBIENT) !== 0;
            } else {
              holds = false;
            }
          } else {
            holds = false;
          }
          if (holds) {
            found = true;
            break;
          }
        }
        holds = found;
      }
      return holds ? first.pos : null;
    };
    const at = f(item);
    if (at === null) continue;
    const keyword = Span.new(at, (at + ("declare".length >>> 0)) >>> 0);
    const message = "A 'declare' modifier cannot be used in an already ambient context.";
    all.push(SyntaxError.oxcError(keyword, message).code(1038).stage(Stage.Parser));
  }
  return all.moved();
}

/** `import.defer` that isn't called. TypeScript's parser records a grammar error for it, positioned after the word. */
function importPhaseWithoutCall(file: File, recorded: Lasting<Diagnostic[]>): Records<SyntaxError> {
  const all = pinned(new Records<SyntaxError>());
  for (const item of recorded) {
    if (!(item.kind === DiagnosticKind.Grammar && item.code === 1005 && item.args.length > 0 && isText(item.args[0], "("))) continue;
    all.push(oxcExpected(file, "(", tokenAfter(file, Span.empty(item.start))).stage(Stage.Fatal));
  }
  return all.moved();
}

/** `import defer a from "b"`, `import defer { a } from "b"`: only a namespace can be deferred. */
function deferredImports(file: File): Records<SyntaxError> {
  const all = file.hir.imports;
  const records = pinned(new Records<SyntaxError>());
  for (const item of all) {
    if (!item.isDeferred) continue;
    const f = (it: Import): Pinned<SyntaxError> | null => {
      // `import source a from "b"` also has `isDeferred` set.
      if (it.clauseStart > file.hir.text.length) return null;
      const clause = cut(file.hir.text, it.clauseStart);
      const starts = startsWithText(clause, "defer");
      let message: string;
      let code: u16;
      if (starts && atomIsSome(it.default_)) {
        message = "Default imports are not allowed in a deferred import.";
        code = 18058;
      } else if (starts && it.hasNamedImports) {
        message = "Named imports are not allowed in a deferred import.";
        code = 18059;
      } else {
        return null;
      }
      const keyword = Span.new(it.clauseStart, (it.clauseStart + ("defer".length >>> 0)) >>> 0);
      return SyntaxError.oxcError(keyword, message).code(code).stage(Stage.Parser);
    };
    const syntaxError = f(item);
    if (syntaxError === null) continue;
    records.push(syntaxError);
  }
  return records.moved();
}

/**
 * True if oxc adds a label at the `{` at `open` when the file ends before its `}`. It does for a block, for the body
 * of a function, class, interface or `switch`, and for a type literal.
 */
function labelsOpenerAtEof(file: File, open: Span): boolean {
  const hir = file.hir;
  const found = hir.exprs.some(item => item.pos === open.start && item.kind.kind === ExprKindTag.Object);
  if (found || hir.pats.some(item => item.pos === open.start && item.kind.kind === PatKindTag.Object)) return false;
  const left = pinned(tokensBefore(file, open));
  let bytes: Bytes | null = null;
  for (let next = left.next(); next !== null; next = left.next()) {
    bytes = next.text();
    break;
  }
  const first = bytes ?? NOTHING;
  let bytes2: Bytes | null = null;
  for (let next = left.next(); next !== null; next = left.next()) {
    bytes2 = next.text();
    break;
  }
  const second = bytes2 ?? NOTHING;
  let second2 = second;
  // `namespace a.b {`
  while (isText(second2, ".")) {
    let bytes: Bytes | null = null;
    for (let next = left.next(); next !== null; next = left.next()) {
      bytes = next.text();
      break;
    }
    let bytes3: Bytes | null = null;
    for (let next = left.next(); next !== null; next = left.next()) {
      bytes3 = next.text();
      break;
    }
    second2 = bytes3 ?? NOTHING;
  }
  let bytes3: Bytes | null = null;
  for (let next = left.next(); next !== null; next = left.next()) {
    bytes3 = next.text();
    break;
  }
  const third = bytes3 ?? NOTHING;
  const holds =
    isText(first, "import") ||
    isText(first, "export") ||
    (isText(first, "type") && holdsFor(second2, word => isText(word, "import") || isText(word, "export")));
  const isListOfNames = holds || (isText(first, ",") && (isText(third, "import") || isText(third, "export") || isText(third, "type")));
  return (
    !isListOfNames &&
    !((first.length >= 1 && (first[0] === ch('"') || first[0] === ch("'"))) || isText(first, "global")) &&
    !(isText(second2, "enum") || isText(second2, "namespace") || isText(second2, "module"))
  );
}

/** Finds the `open` bracket that a `close` bracket at `at` would match. */
function opener(file: File, at: u32, given: [u8, u8]): Span | null {
  const [open, close] = given;
  let depth: i32 = 0;
  const iterator = pinned(tokensBefore(file, Span.new(at, at)));
  let found: Span | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const f = (it: TokensToken): Span | null => {
      const text = it.text();
      if (text.length === 1) {
        const byte = text[0];
        if (byte === close) {
          depth = (depth + 1) | 0;
          return null;
        }
      }
      if (text.length === 1) {
        const byte = text[0];
        if (byte === open && depth === 0) return it.span();
      }
      if (text.length === 1) {
        const byte = text[0];
        if (byte === open) depth = (depth - 1) | 0;
      }
      return null;
    };
    const span = f(next);
    if (span !== null) {
      found = span;
      break;
    }
  }
  return found;
}

/** The `?` of the conditional expression that lacks its `:` at `at`. */
function questionMark(file: File, at: u32): Span | null {
  let brackets: i32 = 0;
  let colons: i32 = 0;
  const iterator = pinned(tokensBefore(file, Span.new(at, at)));
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    const text = it.text();
    if (
      (text.length === 1 && text[0] === ch(")")) ||
      (text.length === 1 && text[0] === ch("]")) ||
      (text.length === 1 && text[0] === ch("}"))
    ) {
      brackets = (brackets + 1) | 0;
    } else {
      if (
        ((text.length === 1 && text[0] === ch("(")) ||
          (text.length === 1 && text[0] === ch("[")) ||
          (text.length === 1 && text[0] === ch("{"))) &&
        brackets === 0
      )
        return null;
      if (
        (text.length === 1 && text[0] === ch("(")) ||
        (text.length === 1 && text[0] === ch("[")) ||
        (text.length === 1 && text[0] === ch("{"))
      ) {
        brackets = (brackets - 1) | 0;
      } else if (brackets <= 0) {
        if (text.length === 1 && text[0] === ch(";")) return null;
        if (text.length === 1 && text[0] === ch(":")) {
          colons = (colons + 1) | 0;
        } else {
          if (text.length === 1 && text[0] === ch("?") && colons === 0) return it.span();
          if (text.length === 1 && text[0] === ch("?")) colons = (colons - 1) | 0;
        }
      }
    }
  }
  return null;
}

/** Finds the `close` bracket that matches the `open` bracket at `at`. */
function closer(file: File, at: Span, given: [u8, u8]): Span | null {
  const [open, close] = given;
  let depth: i32 = 0;
  const iterator = pinned(tokensAfter(file, at));
  let found: Span | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const f = (it: TokensToken): Span | null => {
      const text = it.text();
      if (text.length === 1) {
        const byte = text[0];
        if (byte === open) {
          depth = (depth + 1) | 0;
          return null;
        }
      }
      if (text.length === 1) {
        const byte = text[0];
        if (byte === close && depth === 0) return it.span();
      }
      if (text.length === 1) {
        const byte = text[0];
        if (byte === close) depth = (depth - 1) | 0;
      }
      return null;
    };
    const span = f(next);
    if (span !== null) {
      found = span;
      break;
    }
  }
  return found;
}

/** The words that have their own token kind in oxc's lexer, sorted. */
const KEYWORDS: Lasting<Bytes[]> = [
  letters("abstract"),
  letters("accessor"),
  letters("any"),
  letters("as"),
  letters("assert"),
  letters("asserts"),
  letters("async"),
  letters("await"),
  letters("bigint"),
  letters("boolean"),
  letters("break"),
  letters("case"),
  letters("catch"),
  letters("class"),
  letters("const"),
  letters("constructor"),
  letters("continue"),
  letters("debugger"),
  letters("declare"),
  letters("default"),
  letters("defer"),
  letters("delete"),
  letters("do"),
  letters("else"),
  letters("enum"),
  letters("export"),
  letters("extends"),
  letters("false"),
  letters("finally"),
  letters("for"),
  letters("from"),
  letters("function"),
  letters("get"),
  letters("global"),
  letters("if"),
  letters("implements"),
  letters("import"),
  letters("in"),
  letters("infer"),
  letters("instanceof"),
  letters("interface"),
  letters("intrinsic"),
  letters("is"),
  letters("keyof"),
  letters("let"),
  letters("meta"),
  letters("module"),
  letters("namespace"),
  letters("never"),
  letters("new"),
  letters("null"),
  letters("number"),
  letters("object"),
  letters("of"),
  letters("out"),
  letters("override"),
  letters("package"),
  letters("private"),
  letters("protected"),
  letters("public"),
  letters("readonly"),
  letters("require"),
  letters("return"),
  letters("satisfies"),
  letters("set"),
  letters("source"),
  letters("static"),
  letters("string"),
  letters("super"),
  letters("switch"),
  letters("symbol"),
  letters("target"),
  letters("this"),
  letters("throw"),
  letters("true"),
  letters("try"),
  letters("type"),
  letters("typeof"),
  letters("undefined"),
  letters("unique"),
  letters("unknown"),
  letters("using"),
  letters("var"),
  letters("void"),
  letters("while"),
  letters("with"),
  letters("yield"),
];

/** The `KEYWORDS` that are reserved in every context, sorted. */
const RESERVED: Lasting<Bytes[]> = [
  letters("break"),
  letters("case"),
  letters("catch"),
  letters("class"),
  letters("const"),
  letters("continue"),
  letters("debugger"),
  letters("default"),
  letters("delete"),
  letters("do"),
  letters("else"),
  letters("enum"),
  letters("export"),
  letters("extends"),
  letters("false"),
  letters("finally"),
  letters("for"),
  letters("function"),
  letters("if"),
  letters("import"),
  letters("in"),
  letters("instanceof"),
  letters("new"),
  letters("null"),
  letters("return"),
  letters("super"),
  letters("switch"),
  letters("this"),
  letters("throw"),
  letters("true"),
  letters("try"),
  letters("typeof"),
  letters("var"),
  letters("void"),
  letters("while"),
  letters("with"),
];

/** oxc's name for the token `text`, as in "Expected `;` but found `Identifier`". */
export function nameOfToken(text: Bytes): string {
  if (text.length === 0) return "EOF";
  if (text.length >= 1 && (text[0] === ch('"') || text[0] === ch("'"))) return "string";
  if (text.length >= 2 && text[0] === ch("`") && text[text.length - 1] === ch("`")) return "${}";
  if (text.length >= 1 && text[0] === ch("`")) {
    // oxc's lexer splits `>>`, `>=` and the like.
    return "${";
  }
  if (text.length >= 1 && text[0] === ch("#")) return "#identifier";
  if (text.length >= 2 && text[0] >= ch("0") && text[0] <= ch("9") && text[text.length - 1] === ch("n")) {
    return `${text.length >= 2 && text[0] === ch("0") && (text[1] === ch("x") || text[1] === ch("X")) ? "hex" : text.length >= 2 && text[0] === ch("0") && (text[1] === ch("b") || text[1] === ch("B")) ? "binary" : text.length >= 2 && text[0] === ch("0") && (text[1] === ch("o") || text[1] === ch("O")) ? "octal" : text.length >= 2 && text[0] === ch("0") && text[1] >= ch("0") && text[1] <= ch("9") && indexOfAny(text, letters("89.eEn")) === null ? "octal" : indexOfAny(text, letters(".eE")) !== null ? "float" : "decimal"} bigint`;
  }
  if (
    (text.length >= 1 && text[0] >= ch("0") && text[0] <= ch("9")) ||
    (text.length >= 2 && text[0] === ch(".") && text[1] >= ch("0") && text[1] <= ch("9"))
  )
    return text.length >= 2 && text[0] === ch("0") && (text[1] === ch("x") || text[1] === ch("X"))
      ? "hex"
      : text.length >= 2 && text[0] === ch("0") && (text[1] === ch("b") || text[1] === ch("B"))
        ? "binary"
        : text.length >= 2 && text[0] === ch("0") && (text[1] === ch("o") || text[1] === ch("O"))
          ? "octal"
          : text.length >= 2 &&
              text[0] === ch("0") &&
              text[1] >= ch("0") &&
              text[1] <= ch("9") &&
              indexOfAny(text, letters("89.eEn")) === null
            ? "octal"
            : indexOfAny(text, letters(".eE")) !== null
              ? "float"
              : "decimal";
  if (text.length >= 1 && text[0] === ch(">")) return ">";
  if (
    text.length >= 1 &&
    ((text[0] >= ch("a") && text[0] <= ch("z")) ||
      (text[0] >= ch("A") && text[0] <= ch("Z")) ||
      text[0] === ch("_") ||
      text[0] === ch("$") ||
      text[0] === ch("\\") ||
      text[0] >= 128) &&
    searchBy(KEYWORDS, x => orderOfBytes(x, text)) instanceof ThrownUsize
  )
    return "Identifier";
  return asUtf8(text);
}

function reservedWord(at: Span, word: Bytes): SyntaxError {
  "use inline";
  return SyntaxError.oxcErrorBuf(
    at,
    concat(letters("Identifier expected. '"), word, letters("' is a reserved word that cannot be used here.")),
  );
}

/** "Expected `wanted` but found `..`", at the token `at`. */
function oxcExpected(file: File, wanted: string, at: Span): SyntaxError {
  const found = nameOfToken(slice(file, at));
  return SyntaxError.expected(at, ["`", wanted, "`"].join(""), bytesNear(found));
}

/** The token after `at`, or the end of the text. */
function tokenAfter(file: File, at: Span): Span {
  "use inline";
  const end = file.hir.text.length >>> 0;
  const after = tokensTokenAfter(file, at);
  return after !== null ? after.span() : Span.new(end, end);
}

function isModifier(word: Bytes): boolean {
  if (
    isText(word, "abstract") ||
    isText(word, "accessor") ||
    isText(word, "async") ||
    isText(word, "declare") ||
    isText(word, "override") ||
    isText(word, "private") ||
    isText(word, "protected") ||
    isText(word, "public") ||
    isText(word, "readonly") ||
    isText(word, "static")
  )
    return true;
  return false;
}

/**
 * oxc's parser error for the private name `name` in operand position. A private name can only be the left side of
 * `in`, so it can't be the operand of an operator that binds at least as tightly.
 */
export function privateNameAsOperand(file: File, name: Span): Pinned<SyntaxError> | null {
  const name2 = Span.new(name.start, endOfName(file.hir.text, name.end));
  const previous = tokenBefore(file, name2);
  const operator = previous !== null ? previous.text() : NOTHING;
  const next = tokenAfter(file, name2);
  let error: Pinned<SyntaxError>;
  if (
    (operator.length === 1 && operator[0] === ch("!")) ||
    (operator.length === 1 && operator[0] === ch("~")) ||
    isText(operator, "typeof") ||
    isText(operator, "void") ||
    isText(operator, "delete") ||
    isText(operator, "await") ||
    isText(operator, "++") ||
    isText(operator, "--")
  ) {
    error = SyntaxError.oxcError(name2, "Unexpected token");
  } else {
    done2: {
      if ((operator.length === 1 && operator[0] === ch("+")) || (operator.length === 1 && operator[0] === ch("-"))) {
        // `+` and `-` are binary if they follow the end of an operand.
        const before = previous !== null ? tokenBefore(file, previous.span()) : null;
        let holds: boolean;
        if (before !== null) {
          const text = before.text();
          if (
            isText(text, "return") ||
            isText(text, "typeof") ||
            isText(text, "case") ||
            isText(text, "do") ||
            isText(text, "else") ||
            isText(text, "in") ||
            isText(text, "instanceof") ||
            isText(text, "new") ||
            isText(text, "void") ||
            isText(text, "delete") ||
            isText(text, "throw") ||
            isText(text, "yield") ||
            isText(text, "await")
          ) {
            holds = false;
          } else if (text.length >= 1) {
            const last = text[text.length - 1];
            holds =
              isAsciiAlphanumeric(last) ||
              last === 95 ||
              last === 36 ||
              last === 41 ||
              last === 93 ||
              last === 125 ||
              last === 34 ||
              last === 39 ||
              last === 96 ||
              last >= 128;
          } else {
            holds = false;
          }
        } else {
          holds = false;
        }
        if (!holds) {
          error = SyntaxError.oxcError(name2, "Unexpected token");
          break done2;
        }
      }
      if (
        (operator.length === 1 && operator[0] === ch("+")) ||
        (operator.length === 1 && operator[0] === ch("-")) ||
        (operator.length === 1 && operator[0] === ch("*")) ||
        (operator.length === 1 && operator[0] === ch("/")) ||
        (operator.length === 1 && operator[0] === ch("%")) ||
        isText(operator, "**") ||
        isText(operator, "<<") ||
        isText(operator, ">>") ||
        isText(operator, ">>>") ||
        (operator.length === 1 && operator[0] === ch("<")) ||
        (operator.length === 1 && operator[0] === ch(">")) ||
        isText(operator, "<=") ||
        isText(operator, ">=") ||
        isText(operator, "instanceof") ||
        isText(operator, "in")
      ) {
        error = SyntaxError.oxcError(name2, "Unexpected private identifier");
      } else if (!isText(slice(file, next), "in")) {
        error = oxcExpected(file, "in", next);
      } else {
        return null;
      }
    }
  }
  return error.stage(Stage.Fatal);
}

/** The error for a closing tag whose name, at `closing`, differs from the name in the opening tag, at `opening`. */
function wrongClosingTag(file: File, closing: Span, opening: Span): SyntaxError {
  const name = slice(file, opening);
  const message = `Expected corresponding JSX closing tag for '${asUtf8(name)}'.`;
  return SyntaxError.oxcError(closing, message)
    .labelText_3(`Expected \`</${asUtf8(name)}>\``)
    .andString(opening, "Opened here")
    .noticedAt(closing.start);
}

/**
 * Translates a JSX error from TypeScript's parser into oxc's wording. oxc continues after a closing tag with the wrong
 * name.
 */
function translateJsxError(file: File, it: Pinned<Diagnostic>, label: Span): Pinned<SyntaxError> | null {
  const hir = file.hir;
  const text = file.hir.text;
  switch (it.code) {
    case 17002: {
      if (label.start < 2) return null;
      const f = (at: u32): Span | null => {
        // The opening tag's name for the element whose closing tag is at `at`, or is missing at `at`.
        const element = hir.jsx.find(item => item.closePos === at) ?? null;
        if (element === null) return null;
        const id = element.tag;
        if (id < hir.exprs.length) {
          const it = hir.exprs[id];
          return Span.new(it.pos, it.end);
        }
        return null;
      };
      const opening = f(label.start - 2);
      if (opening === null) return null;
      return wrongClosingTag(file, label, opening).stage(Stage.Parser);
    }
    case 17015: {
      const element = hir.jsx.find(item => (item.closePos + 2) >>> 0 === label.start) ?? null;
      if (element === null) return null;
      if (element.openingEnd < 2) return null;
      const opening = Span.new(element.openingEnd - 2, element.openingEnd);
      return SyntaxError.oxcError(label, "Expected corresponding closing tag for JSX fragment.")
        .labelText_2("Expected `</>`")
        .andString(opening, "Opened here")
        .noticedAt(label.start);
    }
    case 17014: {
      const lastIndex = lastIndexOfAny(text, letters(">}"));
      const last = lastIndex !== null ? lastIndex + 1 : 0;
      return SyntaxError.oxcError(Span.new(last >>> 0, text.length >>> 0), "Unexpected token");
    }
    case 17008: {
      // The element isn't closed. oxc compares the next closing tag with it, or reaches the end of the file.
      const all = hir.jsx;
      let element: Jsx | null = null;
      for (const item of all) {
        const id = item.tag;
        let span: Span | null;
        if (id < hir.exprs.length) {
          const it = hir.exprs[id];
          span = Span.new(it.pos, it.end);
        } else {
          span = null;
        }
        if (span !== null && span.start === it.start) {
          element = item;
          break;
        }
      }
      if (element === null) return null;
      if (element.closePos > text.length) return null;
      const rest = cut(text, element.closePos);
      if (startsWithText(rest, "</")) {
        const closing = nextToken(text, (element.closePos + 2) >>> 0);
        const id = element.tag;
        if (id >= hir.exprs.length) return null;
        const it = hir.exprs[id];
        const opening: Span | null = Span.new(it.pos, it.end);
        if (opening === null) return null;
        return wrongClosingTag(file, closing, opening);
      }
      // The JSX text that runs to the end of the file.
      const lastIndex = lastIndexOfAny(text, letters(">}"));
      const last = lastIndex !== null ? lastIndex + 1 : 0;
      return SyntaxError.oxcError(Span.new(last >>> 0, text.length >>> 0), "Unexpected token");
    }
    case 1003:
      if (isText(slice(file, label), ">")) {
        if (label.start > text.length) return null;
        if (endsWithText(cut(text, 0, label.start), "</")) {
          // `<a></>`
          const closing = Span.new((label.start - 2) >>> 0, label.end);
          const f = (at: u32): Span | null => {
            const element = hir.jsx.find(item => item.closePos === at) ?? null;
            if (element === null) return null;
            const id = element.tag;
            if (id < hir.exprs.length) {
              const it = hir.exprs[id];
              return Span.new(it.pos, it.end);
            }
            return null;
          };
          const opening = f((label.start - 2) >>> 0);
          if (opening === null) return null;
          return wrongClosingTag(file, closing, opening);
        }
      }
      break;
    case 1381:
    case 1382: {
      const message = pinned(new Buf());
      const category = semaMessagesMessage(it.code);
      if (category === null) return null;
      format(message, category[1], it.args);
      return SyntaxError.oxcErrorBuf(Span.empty(it.start), message);
    }
    case 2657: {
      const all = hir.exprs;
      let best: u32 | null = null;
      let top: u32 | null = null;
      for (const item of all) {
        if (!(item.pos === it.start && item.kind.kind === ExprKindTag.Jsx)) continue;
        const key = item.end;
        if (top === null || orderOf(key, top) < 0) {
          best = item.end;
          top = key;
        }
      }
      if (best === null) return null;
      const next = skipTrivia(text, best);
      return SyntaxError.oxcError(Span.new(next, (next + 1) >>> 0), "Adjacent JSX elements must be wrapped in an enclosing tag.").help_2(
        "Did you want a JSX fragment `<>...</>`?",
      );
    }
  }
  return null;
}

/**
 * Translates an error from TypeScript's parser about code that oxc's parser handles differently, with another message
 * or at another token. The surrounding tokens identify the case. If oxc recovers from such an error but TypeScript's
 * parser doesn't, it's the last error we report.
 */
function translateByShape(file: File, it: Pinned<Diagnostic>, label: Span): Pinned<SyntaxError> | null {
  const wanted = it.args.length > 0 ? it.args[0] : NOTHING;
  const lacksSemicolon = it.code === 1434 || it.code === 1442 || (it.code === 1005 && isText(wanted, ";"));
  let isUnexpected: boolean;
  switch (it.code) {
    case 1003:
    case 1109:
    case 1110:
    case 1128:
    case 1134:
    case 1138:
      isUnexpected = true;
      break;
    default:
      isUnexpected = false;
  }
  const before = tokenBefore(file, label);
  const previous = before !== null ? before.span() : null;
  const headOfArrow = (at: u32): [Span, Span] | null => {
    // The parentheses enclosing `at`, if a `=>` follows them.
    const open = opener(file, at, [ch("("), ch(")")]);
    if (open === null) return null;
    const close = closer(file, open, [ch("("), ch(")")]);
    if (close === null) return null;
    return isText(slice(file, tokenAfter(file, close)), "=>") ? [open, close] : null;
  };
  if (lacksSemicolon || it.code === 1131 || it.code === 1144 || it.code === 1440) {
    const at = label.start;
    if (
      at < file.hir.text.length &&
      ((file.hir.text[at] >= 97 && file.hir.text[at] <= 122) ||
        (file.hir.text[at] >= 65 && file.hir.text[at] <= 90) ||
        (file.hir.text[at] >= 48 && file.hir.text[at] <= 57) ||
        file.hir.text[at] === 95 ||
        file.hir.text[at] === 36)
    ) {
      // An identifier character directly after a number. TypeScript's scanner only reports that after some kinds of
      // number. This checks the raw text because the token list may have the two as one token.
      const before = label.start <= file.hir.text.length ? cut(file.hir.text, 0, label.start) : NOTHING;
      const x = before.length;
      let count = 0;
      for (let i = before.length - 1; i >= 0; i--) {
        const it = before[i];
        if (!(isAsciiAlphanumeric(it) || it === 95 || it === 46)) break;
        count++;
      }
      const number = x - count;
      if (number < before.length && isAsciiDigit(before[number])) {
        const first = Span.new(label.start, (label.start + 1) >>> 0);
        return SyntaxError.oxcError(first, "Invalid characters after number");
      }
    }
  }
  // After `yield` oxc parses an operand, unless the expression can end there.
  if (it.code === 1005 && !isText(wanted, ":") && previous !== null && isText(slice(file, previous), "yield")) {
    if (!containsJsLineBreak(slice(file, previous.between(label)))) {
      const bytes = slice(file, label);
      if (!(
        bytes.length === 0 ||
        (bytes.length === 1 && bytes[0] === ch(")")) ||
        (bytes.length === 1 && bytes[0] === ch("]")) ||
        (bytes.length === 1 && bytes[0] === ch("}")) ||
        (bytes.length === 1 && bytes[0] === ch(",")) ||
        (bytes.length === 1 && bytes[0] === ch(";")) ||
        (bytes.length === 1 && bytes[0] === ch(":"))
      ))
        return SyntaxError.oxcError(label, "Unexpected token");
    }
  }
  // `async await => 1` where `await` is a keyword.
  if (it.code === 1434 && isText(slice(file, label), "async") && isText(slice(file, tokenAfter(file, label)), "await")) {
    const arrow = tokenAfter(file, tokenAfter(file, label));
    if (isText(slice(file, arrow), "=>")) return SyntaxError.oxcError(arrow, "Unexpected token");
  }
  // `[k: string]?: T`
  if (lacksSemicolon && previous !== null && isText(slice(file, previous), "]")) {
    const open = opener(file, previous.start, [ch("["), ch("]")]);
    if (open !== null) {
      if (isText(slice(file, tokenAfter(file, tokenAfter(file, open))), ":")) {
        const modifiers = pinned(tokensBefore(file, open));
        const iterator = pinned(modifiers.copy());
        let sum: TokensToken | null = null;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (!isModifier(next.text())) break;
          sum = next;
        }
        const start = sum !== null ? sum.span().start : open.start;
        const message = "An index signature must have a type annotation.";
        return SyntaxError.oxcError(Span.new(start, previous.end), message).code(1021);
      }
    }
  }
  // After a class member that isn't a method, oxc expects a `;`, a line break or the `}`.
  if (lacksSemicolon) {
    const open = opener(file, label.start, [ch("{"), ch("}")]);
    if (open !== null) {
      const end = file.hir.classes.length;
      let found: boolean = false;
      for (let i = 0; i < end; i++) {
        const fromRaw = Class.fromRaw(file, i >>> 0);
        if (!fromRaw.isInTree()) continue;
        if (fromRaw.bodySpan().start === open.start) {
          found = true;
          break;
        }
      }
      if (found) {
        // TypeScript's parser reports either the name (1434) or the offending token.
        let wrong: Span = it.code === 1434 ? tokenAfter(file, label) : label;
        if (isText(slice(file, wrong), "!") && it.code === 1434) wrong = tokenAfter(file, wrong);
        return oxcExpected(file, ";", wrong);
      }
    }
  }
  // `static constructor = 1`
  if (it.code === 1005 && isText(wanted, "(") && previous !== null && isText(slice(file, previous), "constructor")) {
    const iterator = pinned(tokensBefore(file, previous));
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!isModifier(next.text())) break;
      if (isText(next.text(), "static")) {
        found = true;
        break;
      }
    }
    if (found) {
      const message = "Classes can't have a field named 'constructor'";
      return SyntaxError.oxcError(previous, message);
    }
  }
  // `let { ...{ a } } = b`, `let { ...[a] } = b`, `let { ...1 } = b`. TypeScript's parser parses the last two as a
  // key.
  if (it.code === 1003) {
    const before = tokenBefore(file, label);
    const span = before !== null ? before.span() : null;
    if (isText(span !== null ? slice(file, span) : NOTHING, "...")) {
      const bytes = slice(file, label);
      const pair: [u8, u8] | null =
        bytes.length === 1 && bytes[0] === ch("{")
          ? [ch("{"), ch("}")]
          : bytes.length === 1 && bytes[0] === ch("[")
            ? [ch("["), ch("]")]
            : null;
      const close: Span | null = pair !== null ? closer(file, label, pair) : null;
      if (close !== null)
        return SyntaxError.oxcError(Span.new(label.start, close.end), "Invalid rest element target in destructuring pattern").help_2(
          "Expected an identifier, like `...rest`.",
        );
    }
  }
  if (it.code === 1005 && isText(wanted, ":") && previous !== null) {
    if (isText(slice(file, previous), "]")) {
      const open = opener(file, previous.start, [ch("["), ch("]")]);
      if (open !== null) {
        const before = tokenBefore(file, open);
        const span = before !== null ? before.span() : null;
        if (isText(span !== null ? slice(file, span) : NOTHING, "..."))
          return SyntaxError.oxcError(Span.new(open.start, previous.end), "Invalid rest element target in destructuring pattern").help_2(
            "Expected an identifier, like `...rest`.",
          );
      }
    }
    const bytes = slice(file, previous);
    if (bytes.length >= 1 && ((bytes[0] >= ch("0") && bytes[0] <= ch("9")) || bytes[0] === ch('"') || bytes[0] === ch("'"))) {
      const before = tokenBefore(file, previous);
      const span = before !== null ? before.span() : null;
      if (isText(span !== null ? slice(file, span) : NOTHING, "...")) return SyntaxError.oxcError(previous, "Unexpected token");
    }
  }
  // A reserved word where oxc expects a variable name.
  if (isUnexpected) {
    const before = tokenBefore(file, label);
    const span = before !== null ? before.span() : null;
    const bytes = span !== null ? slice(file, span) : NOTHING;
    if (isText(bytes, "let") || isText(bytes, "var") || isText(bytes, "const") || isText(bytes, "using")) {
      const key = slice(file, label);
      if (!(searchBy(RESERVED, x => orderOfBytes(x, key)) instanceof ThrownUsize)) {
        const message = slice(file, label);
        const all = pinned(new Buf());
        for (const item of [
          letters("Identifier expected. '"),
          message,
          letters("' is a reserved word that cannot be used here."),
        ] as const) {
          all.add(item);
        }
        return SyntaxError.oxcErrorBuf(label, all);
      }
    }
  }
  // `yield` as the name of a TypeScript declaration in a generator.
  if (isText(slice(file, label), "yield")) {
    let holds: boolean = it.code === 2457 || it.code === 2427 || it.code === 2819;
    if (!holds) {
      holds = it.code === 1003;
      if (holds) {
        const before = tokenBefore(file, label);
        const span = before !== null ? before.span() : null;
        holds = isText(span !== null ? slice(file, span) : NOTHING, "enum");
      }
    }
    if (holds) {
      const message = "Cannot use `yield` as an identifier in a generator context";
      // In `{ yield = 1 }` it's a key.
      return SyntaxError.oxcError(label, message);
    }
  }
  switch (it.code) {
    case 1132:
      if (startsWithText(slice(file, label), "`")) {
        const message = "Computed property names are not allowed in enums.";
        return SyntaxError.oxcError(label, message).code(1164);
      }
      return SyntaxError.oxcError(label, "Unexpected token");
    case 1011:
      // `a[]`
      return SyntaxError.oxcError(tokenAfter(file, Span.new(label.start, label.start)), "Unexpected token");
  }
  if (!isUnexpected) {
    // `({ a: b.c }) => 1`: these can't be parameters, so oxc parses a parenthesized expression, which `=>` can't
    // follow.
    let continuesExpression: boolean = it.code === 1005;
    if (continuesExpression) {
      const bytes: Bytes = slice(file, label);
      continuesExpression =
        (bytes.length === 1 && bytes[0] === ch(".")) ||
        (bytes.length === 1 && bytes[0] === ch("(")) ||
        (bytes.length === 1 && bytes[0] === ch("["));
    }
    const span: [Span, Span] | null = headOfArrow(label.start);
    const head: [Span, Span] | null = span !== null && continuesExpression && !isText(wanted, ";") ? span : null;
    return head !== null ? SyntaxError.semicolonAfter(head[1].end) : null;
  }
  // `catch (a = 1)`
  if (isText(slice(file, label), "=")) {
    const open: Span | null = opener(file, label.start, [ch("("), ch(")")]);
    if (open !== null) {
      const before: TokensToken | null = tokenBefore(file, open);
      const span: Span | null = before !== null ? before.span() : null;
      if (isText(span !== null ? slice(file, span) : NOTHING, "catch")) return oxcExpected(file, ")", label);
    }
  }
  // `<a>{</a>`: oxc reads the `<` as the start of an element.
  if (startsWithText(slice(file, label), "<")) {
    const at = label.start + 1;
    if (at < file.hir.text.length && file.hir.text[at] === ch("/"))
      return SyntaxError.oxcError(Span.new((label.start + 1) >>> 0, (label.start + 2) >>> 0), "Unexpected token");
  }
  // `<1 />`: oxc is past the `<` and expects a name. The `/` is its own token.
  if (isText(slice(file, label), "<")) {
    const before: TokensToken | null = tokenBefore(file, label);
    const span: Span | null = before !== null ? before.span() : null;
    if (!isText(span !== null ? slice(file, span) : NOTHING, "?.")) {
      const path = file.path;
      if (!(path.length >= 2 && path[path.length - 2] === ch("t") && path[path.length - 1] === ch("s"))) {
        const next = tokenAfter(file, label);
        const bytes: Bytes = slice(file, next);
        return SyntaxError.oxcError(
          bytes.length >= 2 && bytes[0] === ch("/") ? Span.new(next.start, (next.start + 1) >>> 0) : next,
          "Unexpected token",
        );
      }
    }
  }
  // `<a b={} />`
  if (isText(slice(file, label), "}") && previous !== null && isText(slice(file, previous), "{")) {
    const before: TokensToken | null = tokenBefore(file, previous);
    const span: Span | null = before !== null ? before.span() : null;
    if (isText(span !== null ? slice(file, span) : NOTHING, "=")) {
      const message = "JSX attributes must only be assigned a non-empty 'expression'.";
      const braces = Span.new(previous.start, label.end);
      return SyntaxError.oxcError(braces, message).code(17000);
    }
  }
  // `typeof a.#b`, `A.#b`: TypeScript's parser reports these after the name.
  if (label.isEmpty() && previous !== null && startsWithText(slice(file, previous), "#")) {
    return SyntaxError.oxcError(previous, "Unexpected token");
  }
  if (startsWithText(slice(file, label), "#")) {
    const before: TokensToken | null = tokenBefore(file, label);
    const span: Span | null = before !== null ? before.span() : null;
    const bytes: Bytes = span !== null ? slice(file, span) : NOTHING;
    if (!((bytes.length === 1 && bytes[0] === ch(".")) || isText(bytes, "?."))) {
      return privateNameAsOperand(file, label) ?? SyntaxError.oxcError(label, "Unexpected token");
    }
  }
  // `import.defer;`, `import.source;`
  if (previous !== null) {
    const bytes: Bytes = slice(file, previous);
    const span: Span | null = isText(bytes, "defer") || isText(bytes, "source") ? previous : null;
    if (span !== null) {
      const phase = span;
      const before: TokensToken | null = tokenBefore(file, phase);
      const dot: Span | null = before !== null ? before.span() : null;
      if (dot !== null && isText(slice(file, dot), ".")) {
        const before: TokensToken | null = tokenBefore(file, dot);
        const span: Span | null = before !== null ? before.span() : null;
        if (isText(span !== null ? slice(file, span) : NOTHING, "import")) return oxcExpected(file, "(", label);
      }
    }
  }
  // `(await) => 1` where `await` is a keyword.
  const bytes: Bytes = slice(file, label);
  if (
    ((bytes.length === 1 && bytes[0] === ch(")")) || (bytes.length === 1 && bytes[0] === ch(","))) &&
    previous !== null &&
    isText(slice(file, previous), "await")
  ) {
    if (headOfArrow(label.start) !== null) {
      const message = "Cannot use `await` as an identifier in an async context";
      return SyntaxError.oxcError(previous, message);
    }
  }
  // `({ a: 1 }) => 1`, `({ a: 1 } = 1) => 1`
  if (it.code === 1003) {
    const bytes: Bytes = slice(file, label);
    if (bytes.length >= 1 && ((bytes[0] >= ch("0") && bytes[0] <= ch("9")) || bytes[0] === ch('"') || bytes[0] === ch("'"))) {
      const head: [Span, Span] | null = headOfArrow(label.start);
      if (head !== null) {
        const close = head[1];
        const pattern: Span | null = opener(file, label.start, [ch("{"), ch("}")]);
        const pattern2: Span | null = pattern !== null ? closer(file, pattern, [ch("{"), ch("}")]) : null;
        const bytes: Bytes | null = pattern2 !== null ? slice(file, tokenAfter(file, pattern2)) : null;
        return bytes !== null && bytes.length === 1 && bytes[0] === ch("=")
          ? SyntaxError.oxcError(label, "Cannot assign to this expression")
          : SyntaxError.semicolonAfter(close.end);
      }
    }
  }
  // An error at the end of the file.
  const end = file.hir.text.length >>> 0;
  return label.isEmpty() && skipTrivia(file.hir.text, label.start) >= end
    ? SyntaxError.oxcError(Span.empty(end), "Unexpected token")
    : null;
}

/**
 * The context of an unterminated regular expression. As oxc's parser unwinds, it fails again at the end of the file,
 * and each new error replaces the previous one.
 */
const enum RegexContext {
  Nothing,
  /** Brackets of any kind, or the head of a class or interface. The lexer's error survives. */
  Brackets,
  /**
   * Somewhere inside the head of an `if`, a `with` or a loop, or after `a ?` without its `:`. The parser's error
   * survives.
   */
  Head,
}

function unterminatedRegexContext(file: File, at: u32): RegexContext {
  let closed: i32 = 0;
  let regexContext = RegexContext.Nothing;
  if (questionMark(file, at) !== null) return RegexContext.Head;
  // `class A extends /`, `interface A extends B, /`
  const left = pinned(tokensBefore(file, Span.empty(at)));
  let found: Bytes | null = null;
  for (let next = left.next(); next !== null; next = left.next()) {
    const text = next.text();
    if (!((text.length === 1 && text[0] === ch(",")) || (text.length === 1 && text[0] === ch(".")) || nameOfToken(text) === "Identifier")) {
      found = text;
      break;
    }
  }
  if (found !== null && isText(found, "extends")) regexContext = RegexContext.Brackets as RegexContext;
  // True if the last `[` seen may open a computed key.
  let mayBeKey: boolean = false;
  const iterator = pinned(tokensBefore(file, Span.empty(at)));
  const all = pinned(new Vec<TokensToken>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
  let tokens = all.all();
  for (;;) {
    const left = tokens;
    if (left.length > 0) tokens = subarray(left, 1);
    if (left.length === 0) break;
    const it = left[0];
    const before = tokens.length > 0 ? tokens[0] : null;
    const text = it.text();
    if (
      (text.length === 1 && text[0] === ch(")")) ||
      (text.length === 1 && text[0] === ch("]")) ||
      (text.length === 1 && text[0] === ch("}"))
    ) {
      closed = (closed + 1) | 0;
    } else if (
      ((text.length === 1 && text[0] === ch("(")) ||
        (text.length === 1 && text[0] === ch("[")) ||
        (text.length === 1 && text[0] === ch("{"))) &&
      closed > 0
    ) {
      closed = (closed - 1) | 0;
    } else if (text.length === 1 && text[0] === ch("(")) {
      const bytes = before !== null ? before.text() : NOTHING;
      if (isText(bytes, "while")) {
        if (before !== null) {
          const keyword = before.span();
          // True if the `while` ends a `do { .. }`.
          const token = tokenBefore(file, keyword);
          const close = token !== null && isText(token.text(), "}") ? token : null;
          const open = close !== null ? opener(file, close.span().start, [ch("{"), ch("}")]) : null;
          const token2 = open !== null ? tokenBefore(file, open) : null;
          if (token2 !== null && isText(token2.text(), "do")) {
            regexContext = RegexContext.Brackets;
            mayBeKey = false;
            continue;
          }
        }
      }
      if (isText(bytes, "if") || isText(bytes, "while") || isText(bytes, "for") || isText(bytes, "with") || isText(bytes, "await"))
        return RegexContext.Head;
      if (isText(bytes, "import")) {
        mayBeKey = false;
      } else {
        regexContext = RegexContext.Brackets;
        mayBeKey = false;
      }
    } else if (text.length === 1 && text[0] === ch("[")) {
      const bytes = before !== null ? before.text() : null;
      mayBeKey = bytes !== null && ((bytes.length === 1 && bytes[0] === ch("{")) || (bytes.length === 1 && bytes[0] === ch(",")));
      regexContext = RegexContext.Brackets;
    } else {
      if (text.length === 1 && text[0] === ch("{")) {
        if (mayBeKey) {
          const open = it.span();
          if (file.hir.exprs.some(item => item.pos === open.start && item.kind.kind === ExprKindTag.Object)) return RegexContext.Head;
        }
      }
      if (text.length === 1 && text[0] === ch("{")) {
        regexContext = RegexContext.Brackets;
        mayBeKey = false;
      }
    }
  }
  return regexContext;
}

/** The offset just past the first line break after `from`, or the end of `text`. */
function endOfLine(text: Bytes, from: u32): u32 {
  "use inline";
  const rest = from <= text.length ? cut(text, from) : NOTHING;
  const index = indexOfAny(rest, letters("\n\r"));
  return index !== null ? (((from + (index >>> 0)) >>> 0) + 1) >>> 0 : text.length >>> 0;
}

/**
 * Translates an error from TypeScript's scanner into the wording of oxc's lexer.
 *
 * oxlint prints the errors the lexer recovers from before all parser errors. If the parser can't continue with the
 * token the lexer produced, the lexer's error is the fatal one.
 */
function translateScannerError(file: File, it: Pinned<Diagnostic>, label: Span): Pinned<SyntaxError> | null {
  const text = file.hir.text;
  const endOfText = text.length >>> 0;
  const f = (at: u32): u32 | null => {
    // The `\` of the escape that's invalid at `at`.
    const before = at <= text.length ? cut(text, 0, at) : NOTHING;
    const x = before.length;
    let count = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      if (!isAsciiHexDigit(before[i])) break;
      count++;
    }
    const before2 = cut(before, 0, x - count);
    const before3 = stripSuffix(before2, "{") ?? before2;
    const before4 = stripSuffix(before3, "x") ?? stripSuffix(before3, "u");
    if (before4 === null) return null;
    return endsWithText(before4, "\\") ? ((before4.length >>> 0) - 1) >>> 0 : null;
  };
  const escape = f(it.start);
  arm2: {
    arm: {
      switch (it.code) {
        case 1010: {
          const last = tokenBefore(file, Span.empty(endOfText));
          const f2 = (open: usize): usize | null => {
            for (;;) {
              if (open > text.length) return null;
              const index = indexOf(cut(text, open), letters("/*"));
              if (index === null) return null;
              open += index;
              const from = open + 2;
              if (from > text.length) return null;
              const close = indexOf(cut(text, from), letters("*/"));
              if (close !== null) open += 2 + close + 2;
              else return open;
            }
          };
          const open = f2(last !== null ? last.span().end : 0);
          let x: usize | null;
          if (open !== null) {
            x = open;
          } else {
            const f3 = (open: usize): usize | null => {
              for (;;) {
                // The first `/*` after the last token that no `*/` follows. In `/*/` the second `/` doesn't close the
                // comment.
                if (open > text.length) return null;
                const index = indexOf(cut(text, open), letters("/*"));
                if (index === null) return null;
                open += index;
                const from = open + 2;
                if (from > text.length) return null;
                const close = indexOf(cut(text, from), letters("*/"));
                if (close !== null) open += 2 + close + 2;
                else return open;
              }
            };
            x = f3(0);
          }
          if (x === null) return null;
          const comment = Span.new(x >>> 0, endOfText);
          return SyntaxError.oxcError(comment, "Unterminated multiline comment").stage(Stage.Parser).noticedAt(0);
        }
        case 1002: {
          const at = it.start;
          // The token on `at`'s line that extends to `at`.
          const before = at <= text.length ? cut(text, 0, at) : NOTHING;
          const lastIndex = lastIndexOfAny(before, letters("\n\r"));
          const line = lastIndex !== null ? lastIndex + 1 : 0;
          let token: u32 = skipTrivia(text, line >>> 0);
          while (token < at) {
            const rest: Bytes = token <= text.length ? cut(text, token) : NOTHING;
            if (!(skipTrivia(text, (token + (tokenLen(rest) >>> 0)) >>> 0) < at)) break;
            const rest2: Bytes = token <= text.length ? cut(text, token) : NOTHING;
            if (!(skipTrivia(text, (token + (tokenLen(rest2) >>> 0)) >>> 0) > token)) break;
            const rest3: Bytes = token <= text.length ? cut(text, token) : NOTHING;
            token = skipTrivia(text, (token + (tokenLen(rest3) >>> 0)) >>> 0);
          }
          const start2 = Math.min(token, at);
          let start: u32;
          if (start2 === it.start) {
            // A JSX attribute value can span lines.
            const before: Bytes = start2 <= text.length ? cut(text, 0, start2) : NOTHING;
            const lastIndex = lastIndexOfAny(before, letters("\"'"));
            start = lastIndex !== null ? lastIndex >>> 0 : start2;
          } else {
            start = start2;
          }
          const string_ = Span.new(start, endOfLine(text, it.start));
          return SyntaxError.oxcError(string_, "Unterminated string").stage(Stage.Fatal);
        }
        case 1160: {
          const all = file.hir.exprs;
          let best: u32 | null = null;
          let top: u32 | null = null;
          for (const item of all) {
            if (!(item.end >= endOfText && item.pos < text.length && text[item.pos] === ch("`"))) continue;
            const key = item.pos;
            if (top === null || orderOf(key, top) >= 0) {
              best = item.pos;
              top = key;
            }
          }
          if (best === null) return null;
          return SyntaxError.oxcError(Span.new(best, endOfText), "Unterminated string").stage(Stage.Fatal);
        }
        case 1125:
          if (escape !== null) break arm;
          break arm2;
        case 1198:
        case 1199:
          if (escape !== null) break arm;
          break;
        case 1124:
        case 1177:
        case 1178:
          break arm2;
        case 6189: {
          const at = it.start;
          const rest: Bytes = at <= text.length ? cut(text, at) : NOTHING;
          const first: Utf8Chunk | null = new Utf8Chunks(rest).next();
          let len: u32 | null;
          if (first !== null) {
            const text: string = latin1(first.valid);
            let found: u32 | null = null;
            for (let next: usize = 0; next < text.length;) {
              const char = charIn(text, next);
              next = next + char[1];
              found = char[0];
              break;
            }
            len = found;
          } else {
            len = null;
          }
          const message = pinned(
            concat(letters("Invalid Character `"), cut(rest, 0, Math.min(len !== null ? lenUtf8Char(len) : 1, rest.length)), letters("`")),
          );
          return SyntaxError.oxcErrorBuf(Span.new(at, (at + 0) >>> 0), message).stage(Stage.Fatal);
        }
        case 6188: {
          const at = it.start + 1;
          if (
            at < text.length &&
            ((text[at] >= ch("0") && text[at] <= ch("9")) ||
              (text[at] >= ch("a") && text[at] <= ch("f")) ||
              (text[at] >= ch("A") && text[at] <= ch("F")))
          ) {
            return SyntaxError.oxcError(label, "Invalid characters after number").stage(Stage.Fatal);
          }
          const at2 = (it.start + 1) >>> 0;
          const rest: Bytes = at2 <= text.length ? cut(text, at2) : NOTHING;
          const first: Utf8Chunk | null = new Utf8Chunks(rest).next();
          let len: u32 | null;
          if (first !== null) {
            const text: string = latin1(first.valid);
            let found: u32 | null = null;
            for (let next: usize = 0; next < text.length;) {
              const char = charIn(text, next);
              next = next + char[1];
              found = char[0];
              break;
            }
            len = found;
          } else {
            len = null;
          }
          const message = pinned(
            concat(letters("Invalid Character `"), cut(rest, 0, Math.min(len !== null ? lenUtf8Char(len) : 1, rest.length)), letters("`")),
          );
          return SyntaxError.oxcErrorBuf(Span.new(at2, (at2 + 0) >>> 0), message).stage(Stage.Fatal);
        }
        case 1353:
          return SyntaxError.oxcError(Span.new(Math.max(label.end - 1, 0), label.end), "Invalid characters after number").stage(
            Stage.Fatal,
          );
        case 1127: {
          const at = it.start;
          if (at < text.length && text[at] === ch("#")) {
            const at2 = (it.start + 1) >>> 0;
            const at3 = (it.start + 1) >>> 0;
            const rest: Bytes = at3 <= text.length ? cut(text, at3) : NOTHING;
            const first: Utf8Chunk | null = new Utf8Chunks(rest).next();
            let len: u32 | null;
            if (first !== null) {
              const text: string = latin1(first.valid);
              let found: u32 | null = null;
              for (let next: usize = 0; next < text.length;) {
                const char = charIn(text, next);
                next = next + char[1];
                found = char[0];
                break;
              }
              len = found;
            } else {
              len = null;
            }
            const rest2: Bytes = at2 <= text.length ? cut(text, at2) : NOTHING;
            const first2: Utf8Chunk | null = new Utf8Chunks(rest2).next();
            let len2: u32 | null;
            if (first2 !== null) {
              const text: string = latin1(first2.valid);
              let found: u32 | null = null;
              for (let next: usize = 0; next < text.length;) {
                const char = charIn(text, next);
                next = next + char[1];
                found = char[0];
                break;
              }
              len2 = found;
            } else {
              len2 = null;
            }
            const message = pinned(
              concat(
                letters("Invalid Character `"),
                cut(rest2, 0, Math.min(len2 !== null ? lenUtf8Char(len2) : 1, rest2.length)),
                letters("`"),
              ),
            );
            return SyntaxError.oxcErrorBuf(
              Span.new(at2, (at2 + (Math.min(len !== null ? lenUtf8Char(len) : 1, rest.length) >>> 0)) >>> 0),
              message,
            ).stage(Stage.Fatal);
          }
          break;
        }
      }
      return null;
    }
    if (escape === null) return null;
    const escape2 = Span.new(escape, Math.max(label.end, it.start));
    return SyntaxError.oxcError(escape2, "Invalid escape sequence").stage(Stage.Parser).noticedAt(0);
  }
  const at = it.start;
  const rest: Bytes = at <= text.length ? cut(text, at) : NOTHING;
  const first: Utf8Chunk | null = new Utf8Chunks(rest).next();
  let len: u32 | null;
  if (first !== null) {
    const text: string = latin1(first.valid);
    let found: u32 | null = null;
    for (let next: usize = 0; next < text.length;) {
      const char = charIn(text, next);
      next = next + char[1];
      found = char[0];
      break;
    }
    len = found;
  } else {
    len = null;
  }
  const message = pinned(
    concat(letters("Invalid Character `"), cut(rest, 0, Math.min(len !== null ? lenUtf8Char(len) : 1, rest.length)), letters("`")),
  );
  return SyntaxError.oxcErrorBuf(Span.new(at, (at + 0) >>> 0), message).stage(Stage.Fatal);
}

/**
 * Returns how many bytes oxc's lexer consumes after a backslash in an identifier, where `rest` is the text after the
 * backslash, and the decoded character if the escape is well-formed.
 */
function escapeAfterBackslash(rest: Bytes): [usize, u32 | null] {
  if (rest.length >= 2 && rest[0] === ch("u") && rest[1] === ch("{")) {
    const from = 2 as usize;
    const most = USIZE_MAX as usize;
    const all = from <= rest.length ? cut(rest, from) : NOTHING;
    const count = Math.min(all.length, most);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      if (!isAsciiHexDigit(all[i])) break;
      count2++;
    }
    const isClosed = count2 > 0 && holdsFor(2 + count2, at => at < rest.length && rest[at] === ch("}"));
    const from2 = 2 as usize;
    const to = from2 + count2;
    const all2 = from2 <= to && to <= rest.length ? cut(rest, from2, to) : NOTHING;
    let sum: u32 = 0;
    for (const item of all2) {
      const digit = toDigit(item, 16) ?? 0;
      sum = saturatingAddU32(saturatingMulU32(sum, 16), digit);
    }
    const it = fromU32(sum);
    if (it !== null && isClosed) return [3 + count2, it];
    return [2 + count2, null];
  }
  if (rest.length >= 1 && rest[0] === ch("u")) {
    const from = 1 as usize;
    const most = 4 as usize;
    const all = from <= rest.length ? cut(rest, from) : NOTHING;
    const count = Math.min(all.length, most);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      if (!isAsciiHexDigit(all[i])) break;
      count2++;
    }
    const x = 1 + count2;
    const from2 = 1 as usize;
    const to = from2 + count2;
    const all2 = from2 <= to && to <= rest.length ? cut(rest, from2, to) : NOTHING;
    let sum: u32 = 0;
    for (const item of all2) {
      const digit = toDigit(item, 16) ?? 0;
      sum = saturatingAddU32(saturatingMulU32(sum, 16), digit);
    }
    const it = fromU32(sum);
    return [x, it !== null && count2 === 4 ? it : null];
  }
  const first = new Utf8Chunks(rest).next();
  let first2: u32 | null;
  if (first !== null) {
    const text = latin1(first.valid);
    let found: u32 | null = null;
    for (let next: usize = 0; next < text.length;) {
      const char = charIn(text, next);
      next = next + char[1];
      found = char[0];
      break;
    }
    first2 = found;
  } else {
    first2 = null;
  }
  return [Math.min(first2 !== null ? lenUtf8Char(first2) : 1, rest.length), null];
}

function isInAsciiName(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === 95 || byte === 36;
}

/**
 * The offset where oxc's lexer ends the identifier that `at` is inside or at the end of. Any escape counts as part of
 * it, even a malformed one.
 */
function endOfName(text: Bytes, at: u32): u32 {
  for (;;) {
    if (at < text.length) {
      const byte = text[at];
      if (isInAsciiName(byte)) {
        at = (at + 1) >>> 0;
        continue;
      }
    }
    if (at < text.length && text[at] === ch("\\")) {
      const from = at + 1;
      const rest = from <= text.length ? cut(text, from) : NOTHING;
      const more = (1 + (escapeAfterBackslash(rest)[0] >>> 0)) >>> 0;
      at = (at + more) >>> 0;
    } else {
      return at;
    }
  }
}

/**
 * oxc's errors for the backslash at `at`, which is in an identifier or where one can start, and isn't a valid
 * identifier escape. oxc's lexer recovers, so its error is printed first. TypeScript's parser doesn't recover.
 */
function escapeInName(file: File, at: u32): Records<SyntaxError> {
  const text = file.hir.text;
  const from = at + 1;
  const rest = from <= text.length ? cut(text, from) : NOTHING;
  const [read, character] = escapeAfterBackslash(rest);
  const start = (at + 1) >>> 0;
  const end = (((at + 1) >>> 0) + (read >>> 0)) >>> 0;
  const all = at <= text.length ? cut(text, 0, at) : NOTHING;
  let count = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    if (!isInAsciiName(all[i])) break;
    count++;
  }
  const first = (at - (count >>> 0)) >>> 0;
  let hash: u32 | null;
  if (first >= 1) {
    const at = first - 1;
    hash = at < text.length && text[at] === ch("#") ? first - 1 : null;
  } else {
    hash = null;
  }
  // In operand position a private name must be followed by `in`. If it isn't, that's the only error oxc keeps.
  if (hash !== null) {
    if (isInOperandPosition(file, hash)) {
      const error = privateNameAsOperand(file, Span.new(hash, end));
      if (error !== null) return recordsOver<SyntaxError>(recordsOf([error]));
    }
  }
  if (character !== null && hash === null) {
    const message = `Invalid Character \`${utf8Of(character)}\``;
    return recordsOver<SyntaxError>(recordsOf([SyntaxError.oxcError(Span.empty(end), message).stage(Stage.Fatal)]));
  }
  const escape = pinned(SyntaxError.oxcError(Span.new(start, end), "Invalid Unicode escape sequence"));
  const over = pinned(recordsOver<SyntaxError>(recordsOf<SyntaxError>([escape.stage(Stage.Parser).noticedAt(0)])));
  // The following characters continue the identifier, which leaves the `}`.
  const after = endOfName(text, end);
  if (startsWithText(rest, "u{") && after < text.length && text[after] === ch("}")) {
    const brace = Span.new(after, (after + 1) >>> 0);
    // The parser sees an identifier there. An operand before or after it on the same line is a separate statement.
    over.push(SyntaxError.oxcError(brace, "Unexpected token").stage(Stage.Fatal));
  }
  const name = Span.new(hash ?? first, after);
  const previous = tokenBefore(file, Span.empty(name.start));
  if (previous !== null) {
    const text = previous.text();
    if (
      ((text.length === 1 && (text[0] === ch(")") || text[0] === ch("]"))) ||
        (text.length >= 1 &&
          ((text[0] >= ch("0") && text[0] <= ch("9")) || text[0] === ch('"') || text[0] === ch("'") || text[0] === ch("`"))) ||
        nameOfToken(text) === "Identifier") &&
      !containsJsLineBreak(slice(file, previous.span().between(name)))
    )
      over.push(SyntaxError.semicolonAfter(previous.span().end));
  }
  const next = nextToken(text, after);
  const it = slice(file, next);
  if (
    (it.length === 1 && (it[0] === ch(")") || it[0] === ch("]"))) ||
    (it.length >= 1 && ((it[0] >= ch("0") && it[0] <= ch("9")) || it[0] === ch('"') || it[0] === ch("'") || it[0] === ch("`"))) ||
    nameOfToken(it) === "Identifier"
  ) {
    const bytes = slice(file, next);
    if (
      !((bytes.length === 1 && bytes[0] === ch(")")) || (bytes.length === 1 && bytes[0] === ch("]"))) &&
      !containsJsLineBreak(slice(file, name.between(next)))
    )
      over.push(SyntaxError.semicolonAfter(after));
  }
  return over.moved();
}

/** True if the private name starting at `hash` is neither a member access (`a.#b`) nor the name of a class member. */
function isInOperandPosition(file: File, hash: u32): boolean {
  const previous = tokenBefore(file, Span.empty(hash));
  const previous2 = previous !== null ? previous.text() : NOTHING;
  const startsMember =
    (previous2.length === 1 && previous2[0] === ch("{")) ||
    (previous2.length === 1 && previous2[0] === ch(";")) ||
    (previous2.length === 1 && previous2[0] === ch("}")) ||
    (previous2.length === 1 && previous2[0] === ch("*")) ||
    (previous2.length > 0 && isInAsciiName(previous2[0]));
  if ((previous2.length === 1 && previous2[0] === ch(".")) || isText(previous2, "?.")) return false;
  let holds = startsMember;
  if (holds) {
    const open = opener(file, hash, [ch("{"), ch("}")]);
    if (open !== null) {
      const end = file.hir.classes.length;
      let found: boolean = false;
      for (let i = 0; i < end; i++) {
        const fromRaw = Class.fromRaw(file, i >>> 0);
        if (!fromRaw.isInTree()) continue;
        if (fromRaw.bodySpan().start === open.start) {
          found = true;
          break;
        }
      }
      holds = found;
    } else {
      holds = false;
    }
  }
  return !holds;
}

/**
 * `<a><b></a></b>`: TypeScript's parser lets `</a>` close the `a` and reports the `b` as unclosed. In oxc's parser
 * each closing tag closes the innermost open element. Returns `None` if we don't know how oxc continues after the
 * first error.
 */
function crossedClosingTags(file: File, it: Pinned<Diagnostic>): Pinned<Records<SyntaxError>> | null {
  const hir = file.hir;
  const text = file.hir.text;
  const all = hir.jsx;
  let found: Jsx | null = null;
  for (const item of all) {
    const f = (id: ExprId): Span | null => {
      if (id >= hir.exprs.length) return null;
      const name = hir.exprs[id];
      return Span.new(name.pos, name.end);
    };
    const span = f(item.tag);
    if (span !== null && span.start === it.start) {
      found = item;
      break;
    }
  }
  const inner = found;
  if (inner === null) return null;
  // The enclosing element, which TypeScript's parser closes with that tag.
  const outer = hir.jsx.find(item => item.closePos === inner.closePos && item.end > inner.end) ?? null;
  if (outer === null) return null;
  const next = skipTrivia(text, outer.end);
  if (inner.closePos > text.length) return null;
  if (!startsWithText(cut(text, inner.closePos), "</")) return null;
  if (next > text.length) return null;
  if (!startsWithText(cut(text, next), "</")) return null;
  const first = nextToken(text, (inner.closePos + 2) >>> 0);
  const second = nextToken(text, (next + 2) >>> 0);
  const f = (id: ExprId): Span | null => {
    if (id >= hir.exprs.length) return null;
    const name = hir.exprs[id];
    return Span.new(name.pos, name.end);
  };
  const opening = f(outer.tag);
  if (opening === null) return null;
  if (isSame(slice(file, second), slice(file, opening))) return null;
  const f2 = (id: ExprId): Span | null => {
    if (id >= hir.exprs.length) return null;
    const name = hir.exprs[id];
    return Span.new(name.pos, name.end);
  };
  const span = f2(inner.tag);
  if (span === null) return null;
  return recordsOver<SyntaxError>(
    recordsOf([wrongClosingTag(file, first, span).stage(Stage.Parser), wrongClosingTag(file, second, opening).stage(Stage.Fatal)]),
  );
}

/**
 * Translates an error from TypeScript's parser into oxc's wording. Returns an empty list if oxc's wording isn't known.
 * For some errors oxc reports two.
 */
export function translateTypescriptError(file: File, it: Pinned<Diagnostic>): Records<SyntaxError> {
  const rest = it.start <= file.hir.text.length ? cut(file.hir.text, it.start) : NOTHING;
  const start = it.start;
  let x: u32;
  if (it.end === 0xffffffff) {
    x = it.start;
  } else if (it.end === 0) {
    x = (it.start + (tokenLen(rest) >>> 0)) >>> 0;
  } else {
    const end = it.end;
    x = end;
  }
  const label = Span.new(start, x);
  // The lexer reads to the end of the line, and the parser can't continue with the token it gets for the rest.
  if (it.code === 1161) {
    const line = Span.new(it.start, endOfLine(file.hir.text, it.start));
    const rest = Span.new(it.start, file.hir.text.length >>> 0);
    const lexerError = pinned(SyntaxError.oxcError(line, "Unterminated regular expression"));
    const parserError = pinned(SyntaxError.oxcError(rest, "Unexpected token").stage(Stage.Fatal));
    switch (unterminatedRegexContext(file, it.start)) {
      case RegexContext.Nothing:
        return recordsOver<SyntaxError>(recordsOf([lexerError.stage(Stage.Parser).noticedAt(0), parserError]));
      case RegexContext.Brackets:
        return recordsOver<SyntaxError>(recordsOf([lexerError.stage(Stage.Fatal)]));
      default:
        return recordsOver<SyntaxError>(recordsOf([parserError]));
    }
  }
  // The diagnostic is at a backslash, or at the `#` before one.
  const text = file.hir.text;
  const all: Lasting<u32[]> = [it.start, (it.start + 1) >>> 0];
  const backslash =
    all.find(
      item =>
        item < text.length && text[item] === ch("\\") && (item === it.start || (it.start < text.length && text[it.start] === ch("#"))),
    ) ?? null;
  if (it.code === 1127 && backslash !== null) return escapeInName(file, backslash);
  if (it.code === 17008) {
    const both = crossedClosingTags(file, it);
    if (both !== null) return both.moved();
  }
  const one = translateScannerError(file, it, label) ?? translateParserError(file, it, label);
  const syntaxErrors: Lasting<Pinned<SyntaxError>[]> = one !== null ? [one] : [];
  const records = pinned(new Records<SyntaxError>());
  records.reserve(syntaxErrors.length);
  for (const syntaxError of syntaxErrors) {
    records.push(syntaxError);
  }
  return records.moved();
}

/**
 * Translates an error from TypeScript's parser into oxc's wording. oxc's parser gives up there unless the error has a
 * different stage. Returns `None` if oxc's wording isn't known.
 */
function translateParserError(file: File, it: Pinned<Diagnostic>, label: Span): Pinned<SyntaxError> | null {
  const all = it.args;
  const args = pinned(new Vec<Bytes>(64));
  args.reserve(all.length);
  for (const item of all) {
    args.push(item);
  }
  const error = translateJsxError(file, it, label);
  if (error !== null) {
    return error.oxcDetails.stage === Stage.Semantic ? error.stage(Stage.Fatal) : error;
  }
  const error2 = translateByShape(file, it, label);
  if (error2 !== null) return error2.stage(Stage.Fatal);
  let error3: Pinned<SyntaxError>;
  matched: {
    switch (it.code) {
      case 1005:
        if (args.length === 2 && args.room[0].length === 1 && args.room[0][0] === ch(";")) {
          const found = args.room[1];
          const at = opener(file, it.start, [ch("("), ch(")")]);
          let head: Span | null;
          if (at !== null) {
            const before = tokenBefore(file, at);
            head = isText(before !== null ? before.text() : NOTHING, "for") ? at : null;
          } else {
            head = null;
          }
          if (head !== null) {
            error3 = SyntaxError.expected(label, "`;`", found);
          } else {
            error3 = SyntaxError.semicolonAfter(endOfTokenBefore(file, it.start));
          }
          break matched;
        }
        if (args.length >= 1 && (isText(args.room[0], "try") || isText(args.room[0], "export"))) {
          error3 = SyntaxError.oxcError(label, "Unexpected token");
          break matched;
        }
        if (args.length >= 2) {
          const expected = args.room[0];
          const found = args.room[1];
          const bytes: Bytes = 2 < args.length ? args.room[2] : expected;
          const pair: [u8, u8] | null =
            bytes.length === 1 && bytes[0] === ch(")")
              ? [ch("("), ch(")")]
              : bytes.length === 1 && bytes[0] === ch("]")
                ? [ch("["), ch("]")]
                : bytes.length === 1 && bytes[0] === ch("}")
                  ? [ch("{"), ch("}")]
                  : bytes.length === 1 && bytes[0] === ch(">")
                    ? [ch("<"), ch(">")]
                    : null;
          const opened: Span | null = pair !== null ? opener(file, label.start, pair) : null;
          // After a list element oxc also accepts a comma.
          let isList2 = args.length === 3;
          if (!isList2) {
            isList2 = !isText(found, "EOF");
            if (isList2) {
              let word: Bytes | null;
              if (opened !== null) {
                const before = tokenBefore(file, opened);
                word = before !== null ? before.text() : NOTHING;
              } else {
                word = null;
              }
              if (expected.length === 1 && expected[0] === ch(")") && word !== null && isText(word, "await")) {
                const keyword = opened !== null ? tokenBefore(file, opened) : null;
                if (keyword !== null) {
                  const at = keyword.span();
                  const before = tokenBefore(file, at);
                  isList2 = !isText(before !== null ? before.text() : NOTHING, "for");
                } else {
                  isList2 = true;
                }
              } else if (expected.length === 1 && expected[0] === ch(")") && word !== null) {
                isList2 = !(
                  isText(word, "if") ||
                  isText(word, "while") ||
                  isText(word, "for") ||
                  isText(word, "switch") ||
                  isText(word, "with") ||
                  isText(word, "catch")
                );
              } else if (expected.length === 1 && expected[0] === ch(">") && word !== null) {
                isList2 = word.length > 0 && isAsciiAlphanumeric(word[0]);
              } else {
                isList2 = false;
              }
            }
          }
          const wanted = isList2 && pair !== null ? `\`,\` or \`${utf8Of(pair[1])}\`` : `\`${asUtf8(expected)}\``;
          const error = pinned(SyntaxError.expected(label, wanted, found));
          // `import(a b)`
          const import_ = opened !== null ? tokenBefore(file, opened) : null;
          if (import_ !== null && isText(import_.text(), "import") && !isText(found, "EOF")) {
            const before = tokenBefore(file, label);
            const end = before !== null ? before.span().end : label.start;
            const message = "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments";
            const call = Span.new(import_.span().start, end);
            return SyntaxError.oxcError(call, message).stage(Stage.Fatal);
          }
          let hasOpener: boolean;
          if (isText(found, "EOF")) {
            hasOpener = isText(expected, "}") && opened !== null && labelsOpenerAtEof(file, opened);
          } else if (isText(expected, ")")) {
            if (opened !== null) {
              const before = tokenBefore(file, opened);
              hasOpener = !isText(before !== null ? before.text() : NOTHING, "catch");
            } else {
              hasOpener = false;
            }
          } else {
            hasOpener = isList2 || it.related.length !== 0;
          }
          // Sort it by its own position, not by the other label's.
          const error2 = pinned(error.noticedAt(label.start));
          if (opened !== null && hasOpener) {
            error3 = error2.andString(opened, "Opened here");
          } else if (!(opened !== null && hasOpener) && isText(expected, ":")) {
            const question = questionMark(file, label.start);
            if (question !== null) {
              error3 = error2.andString(question, "Conditional starts here");
            } else {
              error3 = error2;
            }
          } else {
            error3 = error2;
          }
          break matched;
        }
        break;
      case 1434:
      case 1440:
        if (isText(slice(file, label), "let")) {
          const before = tokenBefore(file, label);
          const bytes = before !== null ? before.text() : NOTHING;
          if (
            !((bytes.length === 1 && bytes[0] === ch(")")) || isText(bytes, "else") || isText(bytes, "do")) &&
            file.hir.stmts.some(x => x.start === label.start)
          ) {
            // At the start of a statement `let` begins a declaration unless an operator follows, so oxc expects a name. As
            // the body of another statement, `let` is an identifier.
            error3 = SyntaxError.oxcError(tokenAfter(file, label), "Unexpected token");
            break matched;
          }
        }
        error3 = SyntaxError.semicolonAfter(label.end);
        break matched;
      case 1131:
        error3 = SyntaxError.semicolonAfter(label.end);
        break matched;
      case 1209:
        error3 = SyntaxError.oxcError(label, "Invalid optional chain from new expression.");
        break matched;
      case 1260: {
        // oxc still treats the word as the keyword.
        const error = pinned(SyntaxError.oxcError(label, "Keywords cannot contain escape characters"));
        return error.stage(Stage.Parser);
      }
      case 1109:
        if (isText(slice(file, label), "<!--")) {
          error3 = SyntaxError.oxcError(label, "HTML comments are not allowed in modules");
          break matched;
        }
        if (label.end > label.start) {
          error3 = SyntaxError.oxcError(label, "Unexpected token");
          break matched;
        }
        break;
      case 1359: {
        const before = tokenBefore(file, label);
        const bytes = before !== null ? before.text() : NOTHING;
        if (isText(bytes, "function") || (bytes.length === 1 && bytes[0] === ch("*"))) {
          error3 = oxcExpected(file, "Identifier", label);
          break matched;
        }
        break;
      }
      case 1181:
      case 1390: {
        const key = slice(file, label);
        if (!(searchBy(RESERVED, x => orderOfBytes(x, key)) instanceof ThrownUsize)) {
          error3 = reservedWord(label, slice(file, label));
          break matched;
        }
        break;
      }
      case 1389:
        if (args.length === 1) {
          const word = args.room[0];
          error3 = reservedWord(label, word);
          break matched;
        }
        break;
      case 1034: {
        const before = tokenBefore(file, label);
        const keyword = before !== null ? before.span() : label;
        const message = "'super' can only be used with function calls or in property accesses";
        return SyntaxError.oxcError(keyword, message).help_2("Replace with `super()` or `super.prop` or `super[prop]`").stage(Stage.Parser);
      }
      case 17006:
        if (args.length === 1) {
          const operator = args.room[0];
          const message = `A unary expression with the '${asUtf8(operator)}' operator cannot be used as the left operand of an exponentiation expression`;
          return SyntaxError.oxcError(label, message)
            .help_2("Wrap the unary expression in parentheses to make the precedence explicit")
            .stage(Stage.Parser);
        }
        break;
      case 1144:
        error3 = SyntaxError.semicolonAfter(endOfTokenBefore(file, it.start));
        break matched;
      case 1351: {
        const first = Span.new(label.start, (label.start + 1) >>> 0);
        error3 = SyntaxError.oxcError(first, "Invalid characters after number");
        break matched;
      }
      case 1130:
        error3 = SyntaxError.oxcError(label, "Expected switch clause")
          .labelText_2("`case` or `default` clause expected here")
          .help_2("If this is intended to be the condition for the switch statement, add `case` before it.");
        break matched;
      case 1472: {
        const after = endOfTokenBefore(file, it.start);
        return SyntaxError.oxcError(Span.new(after, after), "Missing catch or finally clause")
          .help_2("Either unwrap this try block or add catch / finally clause")
          .stage(Stage.Parser);
      }
      case 1003: {
        const before = tokenBefore(file, label);
        const bytes = before !== null ? before.text() : NOTHING;
        if ((isText(bytes, "function") || (bytes.length === 1 && bytes[0] === ch("*"))) && isText(slice(file, label), "(")) {
          // oxc continues with the parameters.
          const help = "Function name is required in function declaration or named export";
          const error = pinned(SyntaxError.oxcError(label, "Expected function name").help_2(help));
          return error.stage(Stage.Parser);
        }
        const token = tokenBefore(file, label);
        const bytes2 = token !== null ? token.text() : NOTHING;
        if (isText(bytes2, "function") || (bytes2.length === 1 && bytes2[0] === ch("*"))) {
          error3 = oxcExpected(file, "(", label);
          break matched;
        }
        const labelTokenBefore = tokenBefore(file, label);
        if (isText(labelTokenBefore !== null ? labelTokenBefore.text() : NOTHING, "?.")) {
          const before = tokenBefore(file, label);
          const chain = before !== null ? before.span() : label;
          error3 = SyntaxError.oxcError(chain, "Identifier expected after '?.'").help_2("Add an identifier after '?.'");
          break matched;
        }
        if (label.end > label.start) {
          error3 = SyntaxError.oxcError(label, "Unexpected token");
          break matched;
        }
        break;
      }
      case 1128:
        if (isText(slice(file, label), "export")) {
          let next = tokenAfter(file, label);
          while (!file.isJs && isModifier(slice(file, next))) {
            // In TypeScript, oxc consumes each modifier that's followed by a word (on the same line, except after
            // `static`) and then expects a declaration.
            const nextTokenAfter = tokenAfter(file, next);
            const between = slice(file, next.between(nextTokenAfter));
            const all = slice(file, nextTokenAfter);
            if (!(all.length > 0 && isInAsciiName(all[0]) && (isText(slice(file, next), "static") || !containsJsLineBreak(between)))) break;
            next = tokenAfter(file, next);
          }
          error3 = SyntaxError.oxcError(next, "Unexpected token");
          break matched;
        }
        if (label.end > label.start) {
          error3 = SyntaxError.oxcError(label, "Unexpected token");
          break matched;
        }
        break;
      case 1110:
      case 1134:
      case 1137:
      case 1138:
      case 1145:
      case 1478:
      case 18029:
        if (label.end > label.start) {
          error3 = SyntaxError.oxcError(label, "Unexpected token");
          break matched;
        }
        break;
    }
    return null;
  }
  return error3.stage(Stage.Fatal);
}

/**
 * Import attributes: `with { .. }` after the specifier of an import or export. The values must be strings, and keys
 * must be unique.
 */
function moduleAttributes(file: File): Records<SyntaxError> {
  const text = file.hir.text;
  const all = pinned(new Records<SyntaxError>());
  const importAttributes = file.hir.importAttributes;
  for (const [keyword] of importAttributes) {
    // In an import type, `with` is a property name and any value is accepted.
    const afterKeyword = skipTrivia(text, nextToken(text, keyword).end);
    const clause = ImportAttributes.within(file, Span.new(keyword, (keyword + 1) >>> 0));
    if (!(clause !== null && afterKeyword < text.length && text[afterKeyword] === ch("{"))) continue;
    const seen = pinned(new Vec<[Name, Span]>(64));
    for (const entry of clause.entries().each(Prop)) {
      const key = nextToken(text, entry.span().start);
      const expr = entry.value();
      const value = expr !== null ? expr.outerSpan() : null;
      done: {
        if (value !== null && !value.isEmpty()) {
          const at = value.start;
          if (!(at < text.length && (text[at] === 34 || text[at] === 39))) {
            const message = "Only string literals are allowed as module attribute values.";
            const error = pinned(SyntaxError.oxcError(nextToken(text, value.start), message));
            all.push(error.help_2("Wrap this with quotes").stage(Stage.Fatal));
            break done;
          }
        }
        const span: [Span, Span] | null = value !== null ? [value, nextToken(text, nextToken(text, value.start).end)] : null;
        const after: Span | null = span !== null ? (span[1].start < span[0].end ? span[1] : null) : null;
        if (after !== null) {
          // oxc reads one string token and nothing more.
          const found = nameOfToken(slice(file, after));
          const error = pinned(
            SyntaxError.expected(after, "`,` or `}`", bytesNear(found))
              .andString(Span.new(afterKeyword, (afterKeyword + 1) >>> 0), "Opened here")
              .noticedAt(after.start),
          );
          all.push(error.stage(Stage.Fatal));
        }
      }
      const entryKey = entry.key();
      const keyKind = entryKey !== null ? entryKey.kind : null;
      if (!(keyKind !== null && (keyKind.kind === KeyKindTag.Ident || keyKind.kind === KeyKindTag.String))) continue;
      const name = keyKind.value;
      // oxc compares it with the previous occurrence, after it has read the value.
      const names = seen.all();
      let before: One<[Name, Span]> | null = null;
      for (let i = 0; i < names.length; i++) {
        if (names[i][0].eq2(name)) {
          before = oneOf(names, i);
          break;
        }
      }
      if (before !== null) {
        const error = pinned(SyntaxError.redeclared("Identifier", name.bytes(), before[0][1], key));
        all.push(error.noticedAt(entry.span().end).stage(Stage.Parser));
        before[0] = [before[0][0], key];
      } else {
        seen.push([name, key]);
      }
    }
  }
  return all.moved();
}

/**
 * The statements that oxc's parser parses twice.
 *
 * oxc parses a file that could be a script or a module as a script until it reaches module-only syntax. Until then
 * `await` is an identifier, unless a word or a literal follows on the same line. If the file turns out to be a module,
 * oxc goes back at the end and reparses each statement where `await` was a reference, this time with `await` as the
 * operator.
 */
export function reparsedStatements(file: File): Vec<Span> {
  if (!canBeScriptOrModule(file) || !hasModuleSyntax(file)) return new Vec<Span>();
  const text = file.hir.text;
  // Offsets where `await` is first parsed as a reference, and offsets of syntax that makes the file a module.
  const references = pinned(new Vec<u32>());
  const marks = pinned(new Vec<u32>());
  const all = file.hir.exprs;
  for (let i = 0; i < all.length; i++) {
    const raw = all[i];
    const kind = raw.kind;
    const isAwait =
      kind.kind === ExprKindTag.Ident
        ? kind.value === KNOWN_await
        : kind.kind === ExprKindTag.Await || kind.kind === ExprKindTag.ImportMeta
          ? true
          : false;
    if (!isAwait || exprInTree(file, i) === null) continue;
    const node: Node = { kind: NodeKind.Expr, value: AstExprExpr.fromRaw(file, i >>> 0) };
    switch ((raw.kind as ExprKind).kind) {
      case ExprKindTag.ImportMeta:
        marks.push(raw.pos);
        break;
      case ExprKindTag.Await: {
        if (nodeEnclosingFunction(node) !== null) break;
        const keyword = raw.pos;
        const next = skipTrivia(text, (keyword + 5) >>> 0);
        const rest = next <= text.length ? cut(text, next) : NOTHING;
        let startsOperand: boolean;
        if (rest.length > 0 && (rest[0] === ch('"') || rest[0] === ch("'") || (rest[0] >= ch("0") && rest[0] <= ch("9")))) {
          startsOperand = true;
        } else if (rest.length > 0 && rest[0] === ch(".")) {
          startsOperand = 1 < rest.length && isAsciiDigit(rest[1]);
        } else if (
          rest.length > 0 &&
          ((rest[0] >= ch("a") && rest[0] <= ch("z")) ||
            (rest[0] >= ch("A") && rest[0] <= ch("Z")) ||
            rest[0] === ch("_") ||
            rest[0] === ch("$") ||
            rest[0] === ch("\\") ||
            rest[0] >= 128)
        ) {
          const tokenLen2 = cut(rest, 0, tokenLen(rest));
          startsOperand = !(isText(tokenLen2, "in") || isText(tokenLen2, "instanceof") || isText(tokenLen2, "of"));
        } else {
          startsOperand = false;
        }
        const between = slice(file, Span.new((keyword + 5) >>> 0, next));
        if (startsOperand && !containsJsLineBreak(between)) {
          marks.push(raw.pos);
          break;
        }
        // `typeof await`
        references.push(raw.pos);
        break;
      }
      default: {
        // The `await` in `{ await }` and `{ await = 1 }` isn't a reference.
        const parent = nodeParent(node);
        if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Assign) {
          const default_ = parent.value;
          const it = nodeParent({ kind: NodeKind.Expr, value: default_ });
          if (!(it.kind === NodeKind.Prop && it.value.kind() === PropKind.Shorthand)) references.push(raw.pos);
        } else if (parent.kind !== NodeKind.Type) {
          if (!(parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Shorthand)) references.push(raw.pos);
        }
      }
    }
  }
  const reparsed = pinned(new Vec<Span>());
  for (const it of body(file).each(StmtStmt)) {
    const tag = it.tag();
    let isModuleStatement: boolean;
    switch (tag) {
      case StmtTag.Import:
      case StmtTag.ExportNamed:
      case StmtTag.ExportStar:
      case StmtTag.ExportDefault:
      case StmtTag.ExportAssign:
      case StmtTag.ExportAsNamespace:
        isModuleStatement = true;
        break;
      default:
        isModuleStatement = false;
    }
    if (isModuleStatement || it.isExported()) break;
    const span = it.span();
    let some = references.all().some(x => span.containsOffset(x));
    if (!some) {
      const found = file.hir.diagnostics.some(item => {
        if (item.kind !== DiagnosticKind.OxcSecondReading) return false;
        return item.start === span.start;
      });
      some = found;
    }
    if (some) reparsed.push(span);
    const var2 = it.asVar();
    const first = var2 !== null ? var2.first(AstStmtVarDecl) : null;
    if (marks.all().some(x => span.containsOffset(x)) || (first !== null && first.varKind() === VarKind.AwaitUsing)) break;
  }
  return reparsed.moved();
}

/** oxc's errors for a statement that it reparses. `errors` are our parser's errors from the reparse. */
function secondReading(file: File, errors: Lasting<Diagnostic[]>): Records<SyntaxError> {
  const [translated, stop] = toOxcErrors(file, errors);
  // A diagnostic the parser recorded in oxc's wording comes before the TypeScript parser error for the same problem.
  const to = stop !== null ? stop[0] : errors.length;
  const before = to <= errors.length ? subarray(errors, 0, to) : null;
  const all: Lasting<Diagnostic[]> = before !== null ? before : [];
  const allRecordedFatal: Pinned<Diagnostic> | null = all.find(item => item.kind === DiagnosticKind.OxcFatal) ?? null;
  const recordedFatal: Pinned<SyntaxError> | null = allRecordedFatal !== null ? decodeRecordedError(file, allRecordedFatal) : null;
  if (recordedFatal !== null) {
    translated.length > 0 ? pinned(translated.pop()) : null;
    translated.push(recordedFatal);
  }
  return translated.moved();
}

function isDiscardable(it: Pinned<SyntaxError>): boolean {
  if (it.oxcDetails.stage !== Stage.Parser) return false;
  const order2 = syntaxErrorOrder(it);
  return !(order2 === 0 || order2 === 0xffffffff);
}

/**
 * When oxc's parser goes back to a statement ([`reparsed_statements`]), it discards the errors it has reported since
 * it first reached that statement. It keeps its lexer's errors and the ones it reports at the end of the file. `all`
 * must be in oxc's order.
 */
function discardErrorsLikeOxc(file: File, all: Pinned<Records<SyntaxError>>): void {
  if (
    all.all().some(x => isDiscardable(x)) ||
    (file.hir.diagnostics.find(item => item.kind === DiagnosticKind.OxcSecondReading) ?? null) !== null
  ) {
    reparseLikeOxc(file, all);
  }
}

function reparseLikeOxc(file: File, all: Pinned<Records<SyntaxError>>): void {
  "use cold";
  const reparsed = pinned(reparsedStatements(file));
  if (reparsed.length === 0) return;
  const first = reparsed.room[0].start;
  // oxc doesn't go back after a fatal error.
  if (all.all().some(x => x.oxcDetails.stage === Stage.Fatal)) return;
  const retained = pinned(new Vec<usize>());
  // If oxc gives up during a reparse, it still reparses the next statement, and discards that fatal error with the
  // others. Its tree then has nothing for the failed statement.
  const lastReparseErrors = pinned(new Records<SyntaxError>());
  const failedReparses = pinned(new Vec<Span>());
  let lastReparseErrors2 = lastReparseErrors;
  for (const span of reparsed.all()) {
    // oxc truncates the error list to the length it had when it first reached the statement.
    const syntaxErrors = all.all();
    let count = 0;
    for (const syntaxError of syntaxErrors) {
      if (!(
        isDiscardable(syntaxError) &&
        !isSame(syntaxError.message.bytes(), AWAIT) &&
        syntaxError.at >= first &&
        syntaxError.at < span.start
      ))
        continue;
      count++;
    }
    retained.truncate(count);
    const second =
      file.hir.diagnostics.find(item => {
        if (item.kind !== DiagnosticKind.OxcSecondReading) return false;
        return item.start === span.start;
      }) ?? null;
    lastReparseErrors2 = second !== null ? secondReading(file, second.related.all()) : new Records<SyntaxError>();
    let readTo: u32;
    if (second !== null && lastReparseErrors2.length > 0) {
      const last = lastReparseErrors2.room[lastReparseErrors2.length - 1];
      failedReparses.push(span);
      readTo = last.at;
    } else {
      readTo = span.end;
    }
    // oxc reports only once that statements aren't allowed in a declaration file.
    const allSyntaxErrors = all.all();
    for (let item = 0; item < allSyntaxErrors.length; item++) {
      const it = allSyntaxErrors[item];
      if (!(
        isDiscardable(it) &&
        it.at >= span.start &&
        it.at < readTo &&
        (it.oxcDetails.code !== 1036 || it.at !== span.start) &&
        (second === null || !isSame(it.message.bytes(), AWAIT))
      ))
        continue;
      retained.push(item);
    }
  }
  let index: usize = 0;
  let kept = 0;
  for (let i = 0; i < all.length; i++) {
    const syntaxSyntaxError = all.room[i];
    let holds: boolean;
    block: {
      index++;
      const x = index - 1;
      if (retained.all().includes(x)) {
        holds = true;
        break block;
      }
      if (failedReparses.all().some(x => x.containsOffset(syntaxSyntaxError.at))) {
        const order2 = syntaxErrorOrder(syntaxSyntaxError);
        holds = (order2 === 0 || order2 === 0xffffffff) && syntaxSyntaxError.oxcDetails.stage === Stage.Parser;
        break block;
      }
      if (!isDiscardable(syntaxSyntaxError) || syntaxSyntaxError.at < first) {
        holds = true;
        break block;
      }
      // The semantic pass also reports these, with a different message.
      let word: string;
      if (isText(syntaxSyntaxError.message.bytes(), "Cannot use `await` as an identifier in an async context")) {
        word = "await";
      } else if (isText(syntaxSyntaxError.message.bytes(), "Cannot use `yield` as an identifier in a generator context")) {
        word = "yield";
      } else {
        holds = false;
        break block;
      }
      const label = Span.new(syntaxSyntaxError.at, syntaxSyntaxError.end);
      syntaxSyntaxError.become(SyntaxError.oxcError(label, ["The keyword '", word, "' is reserved"].join("")));
      holds = true;
    }
    if (holds) swapRecords(all.room, kept++, i);
  }
  all.length = kept;
  if (lastReparseErrors2.length !== 0) {
    all.add(lastReparseErrors2.all());
    lastReparseErrors2.length = 0;
    sortSliceByKey2(all.all(), syntaxErrorOrder, u32Cmp);
  }
}

const AWAIT: Bytes = bytesOf("Cannot use `await` as an identifier in an async context");

/**
 * The errors oxlint rejects a file for, in the order it prints them.
 *
 * - `typescript_errors`: the errors from TypeScript's parser, in oxc's wording.
 * - `is_oxfmt`: return the errors oxfmt rejects the file for instead. oxfmt only runs oxc's parser, and doesn't have
 *   it parse regular expressions. Such a file has no symbols.
 * - `stop`: the index in the file's diagnostics of the one where oxc's parser gives up. Diagnostics are in the order
 *   our parser found them, and oxc's parser never reaches the code behind the later ones.
 *
 * Each check may return its errors in any order.
 */
export function errors(
  file: File,
  typescriptErrors: Pinned<Records<SyntaxError>>,
  stop: usize | null,
  isOxfmt: boolean,
): Records<SyntaxError> {
  // If TypeScript's parser has an error, the tree has holes. oxc's parser has an error too, so the semantic pass's
  // errors aren't printed. We don't compute them, and never use the scopes of such a tree.
  const hasHoles = typescriptErrors.length !== 0;
  const isWhole = !hasHoles && !isOxfmt;
  // A diagnostic the parser recorded in oxc's wording comes before a TypeScript parser error at the same offset.
  const all = hasHoles ? pinned(recordedErrors(file, stop)) : pinned(syntaxOxcTypescriptErrors(file, !isOxfmt));
  all.add(typescriptErrors.all());
  all.add(moduleAttributes(file).all());
  // JavaScript has no `declare`.
  if (!file.isJs) {
    all.add(declareInAmbientContext(file).all());
  }
  if (isWhole) {
    all.add(classWithoutName(file).all());
  }
  const path = file.path;
  if (
    path.length >= 4 &&
    path[path.length - 4] === ch(".") &&
    path[path.length - 3] === ch("c") &&
    path[path.length - 2] === ch("j") &&
    path[path.length - 1] === ch("s")
  ) {
    all.add(moduleSyntaxInCommonjs(file, false).all());
  } else if (
    path.length >= 4 &&
    path[path.length - 4] === ch(".") &&
    path[path.length - 3] === ch("c") &&
    path[path.length - 2] === ch("t") &&
    path[path.length - 1] === ch("s")
  ) {
    all.add(moduleSyntaxInCommonjs(file, true).all());
  }
  const recorded = file.hir.diagnostics;
  let diagnostics: Lasting<Diagnostic[]> | null;
  if (stop !== null) {
    const to = stop + 1;
    diagnostics = to <= recorded.length ? subarray(recorded, 0, to) : null;
  } else {
    diagnostics = null;
  }
  const recorded2 = diagnostics !== null ? diagnostics : recorded;
  all.add(misplacedAwaitAndYield(file, recorded2).all());
  all.add(importPhaseWithoutCall(file, recorded2).all());
  all.add(oxcErrors(file, !isWhole, isOxfmt).all());
  all.add(oxcTargetsErrors(file).all());
  // oxc reports the first four after it has finished the file, in this order.
  if (isWhole) {
    all.add(classMembers(file).all());
    all.add(exports(file).all());
    all.add(redeclarations(file).all());
    all.add(exportAssignmentWithOtherExports(file).all());
    all.add(usingInScript(file).all());
    all.add(withInStrictCode(file).all());
    all.add(duplicateParameters(file).all());
  }
  // The parser doesn't set the `ODD_EXPORT` bit for a file it fails on.
  if (hasHoles || (isOxfmt && hasRareSyntax(file, ODD_EXPORT))) {
    all.add(duplicateExports(file).all());
  }
  all.add(deferredImports(file).all());
  all.add(forAwaitOutsideAsync(file).all());
  all.add(oxcKeywordsErrors(file).all());
  all.add(declarationsWithoutInitializer(file, !file.isJs).all());
  all.add(declarationList(file).all());
  // The sort is stable, so errors with the same key stay in the order of the checks above.
  sortSliceByKey2(all.all(), syntaxErrorOrder, u32Cmp);
  discardErrorsLikeOxc(file, all);
  if (!isWhole || all.all().some(x => x.oxcDetails.stage !== Stage.Semantic)) all.retain(it => it.oxcDetails.stage !== Stage.Semantic);
  all.dedupAt((i, k) => {
    const a = all.room[i];
    const b = all.room[k];
    return a.at === b.at && syntaxErrorOrder(a) === syntaxErrorOrder(b) && isSame(a.message.bytes(), b.message.bytes());
  });
  const syntaxErrors = all.all();
  const fatal = positionFrom(0, syntaxErrors.length, i => syntaxErrors[i].oxcDetails.stage === Stage.Fatal);
  if (fatal !== null) {
    // How far the parser has read. If it's missing a token, it has already lexed the next one, which may have a
    // lexer error.
    const end = all.room[fatal].end;
    let read: u32;
    if (end === 0xffffffff || end === 0) {
      const next = skipTrivia(file.hir.text, syntaxErrorOrder(all.room[fatal]));
      read = endOfName(file.hir.text, next);
    } else {
      read = Math.max(syntaxErrorOrder(all.room[fatal]), end);
    }
    const read2 = read;
    // oxc still reports its end-of-file errors, but only for code it has read.
    let at: usize = 0;
    all.retain((it: Pinned<SyntaxError>): boolean => {
      at++;
      return at === fatal + 1 || (it.at < read2 && (at <= fatal || syntaxErrorOrder(it) === 0xffffffff));
    });
  }
  return all.moved();
}
