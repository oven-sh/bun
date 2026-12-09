"use on demand";
"use among threads";
import { Buf, charIn, concat } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiHexDigit,
  isText,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { allFrom, anyFrom } from "../../../../rust/lists.ts";
import { lenUtf8Char } from "../../../../rust/rare.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, partitionPoint, pinned, reversePart, roomy } from "../../../../rust/vec.ts";
import { bitOf, ch, latin1, letters, subarray } from "dough";
import { contains, containsChar, indexOf, indexOfCharUsize, lastIndexOf, lastIndexOfAny } from "../../../bun-core/string/immutable.ts";
import { sortSliceByKey2, sortSliceUnstable, sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { Class as AstDeclClass, ExportSpec, Func as AstDeclFunc, Param as AstDeclParam } from "../../ast/decl.ts";
import { Expr as AstExprExpr } from "../../ast/expr.ts";
import { type Iter, body, endOfTokenBefore, hasRareSyntax, hasSyntheticNodes, isDeclarationFile, isInJsdoc } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeEnclosingFunction, nodeEq, nodeParent } from "../../ast/node.ts";
import { Pat as AstPatPat, PatTag } from "../../ast/pat.ts";
import { exprInTree } from "../../ast/reach.ts";
import { Case, Stmt as StmtStmt, StmtKindTag as StmtStmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import { SourceType } from "../../language.ts";
import { Checks } from "./espree/early.ts";
import { checksEditions } from "./espree/editions.ts";
import { OxcDetails, Stage, SyntaxError } from "./index.ts";
import { USE_STRICT_BIT } from "./tables.ts";
import { type File, groupedExpr } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Scope,
  ScopeKind,
  SemanticSymbol,
  declarationIsCatchParameter,
  declarationNameSpan as lintSemanticDeclarationNameSpan,
  newDeclaration,
  nodeScope,
  scopeTree,
  variables,
} from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { skipTrivia, skipTriviaBack, tokenAfter, tokenBefore, tokenLen } from "../../tokens/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { isScript, isStrictMode, sourceType } from "../../utils/oxlint.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { Utf8Chunks } from "../../../model/core/str/lossy.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  KNOWN_arguments,
  KNOWN_await,
  KNOWN_eval,
  KNOWN_yield,
  OfU32,
  type SemaAtom,
  atomIsKeywordIdentifier,
  let_,
} from "../../../sema/atom.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import {
  AWAIT_USING,
  BinOp,
  Chain,
  DELETES_A_NAME,
  DIAGNOSTIC_NO_LENGTH,
  type Diagnostic,
  DiagnosticKind,
  EXPORT_ASSIGNMENT,
  type Expr as SemaHirExpr,
  type ExprKind,
  ExprKindTag,
  ExprTag,
  FLAGS_EXPORT,
  FLAGS_REST,
  FOR_AWAIT,
  FnKind,
  type Modifier,
  ModifierKindTag,
  ODD_DECLARATION,
  ODD_PRIVATE_NAME,
  type Param as SemaHirParam,
  type PatKind,
  PatKindTag,
  SUSPENDS_IN_PARAMETERS,
  SUSPENDS_IN_STATIC_BLOCK,
  StmtKindTag as HirStmtKindTag,
  UnOp,
  VarKind,
  equalsModifierKind,
  exprIdIsNone,
  paramIdFrom,
} from "../../../sema/hir.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const FOR_AWAIT_OUTSIDE_ASYNC_TABLE: Lasting<StmtTag[]> = [StmtTag.ForOf, StmtTag.ForIn, StmtTag.For];

/**
 * Prefixes of the acorn messages for errors that Babel also has, that Babel either doesn't recover from or Prettier
 * rethrows, and that Babel reports everywhere acorn does. Prettier formats a file whose only errors aren't listed
 * here.
 */
const REJECTED_BY_BABEL: Lasting<string[]> = [
  "A string literal cannot be used as an exported binding without `from`.",
  "An export name cannot include a lone surrogate.",
  "Assigning to rvalue",
  "Async functions can only be declared at the top level or inside a block",
  "Await expression cannot be a default value",
  "Cannot use 'arguments' in class field initializer",
  "Cannot use arguments in class static initialization block",
  "Cannot use new with import",
  "Classes can't have",
  "Classes may not have a static property named prototype",
  "Comma is not permitted after the rest element",
  "Constructor can't",
  "Duplicate constructor in the same class",
  "Duplicate export 'default'",
  "Duplicate regular expression flag",
  "Identifier '#",
  "Illegal 'use strict' directive in function with non-simple parameter list",
  "Illegal newline after throw",
  "Invalid regular expression flag",
  "Label '",
  "Leading decorators must be attached to a class declaration",
  "Lexical declaration cannot appear in a single-statement context",
  "Logical expressions and coalesce expressions cannot be mixed",
  "Multiple default clauses",
  "No line break is allowed before '=>'",
  "Object pattern can't contain getter or setter",
  "Only `import defer * as x` is valid",
  "Optional chaining cannot appear in left-hand side",
  "Optional chaining cannot appear in the tag of tagged template expressions",
  "Private fields can not be deleted",
  "Private fields can't be accessed on super",
  "Redefinition of __proto__ property",
  "Rest elements cannot have a default value",
  "Sequence expressions cannot be directly nested inside JSX",
  "Setter cannot use rest params",
  "Shorthand property assignments are valid only in destructuring patterns",
  "The left-hand side of a for-of loop may not be 'async'.",
  "The only valid meta property for",
  "Unsyntactic break",
  "Unsyntactic continue",
  "Using declaration",
  "Yield expression cannot be a default value",
  "`...` is not allowed in `import()`",
  "`import()` requires exactly one or two arguments",
  "getter should have no params",
  "let is disallowed as a lexically bound name",
  "setter should have exactly one param",
  "super() call outside constructor of a subclass",
];

/**
 * The first TypeScript syntax in a JavaScript file. oxlint's parser doesn't accept it there and reports "Unexpected
 * token".
 */
export function typescriptInJavascript(file: File): Pinned<SyntaxError> | null {
  if (file.hir.diagnostics.length === 0) return null;
  const checks = pinned(
    new Checks(
      file,
      /* candidates */ null,
      Tops.default(),
      null,
      /* all */ new Records<SyntaxError>(),
      /* noticed */ 0,
      /* isWhole */ true,
      /* isBabel */ false,
      /* isOxc */ false,
      /* onlyParser */ false,
      /* isOxfmt */ false,
    ),
  );
  checksTypescriptSyntax(checks, true);
  const syntaxError = checks.first;
  return syntaxError !== null
    ? new SyntaxError(syntaxError[1].at, /* end */ DIAGNOSTIC_NO_LENGTH, /* message */ Buf.ofText("Unexpected token"), OxcDetails.default())
    : null;
}

/** True if `statement` is an `import` or an `export`. */
export function isModuleSyntax(statement: StmtStmt): boolean {
  const modifiers = statement.file.hir.modifiers;
  const tag = statement.tag();
  let holds: boolean = tag === StmtTag.Import || tag === StmtTag.ExportNamed || tag === StmtTag.ExportStar || tag === StmtTag.ExportDefault;
  if (!holds) {
    if (statement.tryRaw() !== null) {
      const [from, to]: [usize, usize] = statement.file.hir.stmtModifiers(statement.id).range();
      const all: Lasting<Modifier[]> = from <= to && to <= modifiers.length ? subarray(modifiers, from, to) : [];
      holds = all.some(x => equalsModifierKind(x.kind, { kind: ModifierKindTag.Keyword, value: FLAGS_EXPORT }));
    } else {
      holds = false;
    }
  }
  return holds;
}

/**
 * oxlint's parser errors for module-only syntax in a file whose extension makes it CommonJS. The parser continues
 * after each one. `isTypescript` means `.cts`, where `import` and `export` are allowed and compile to `require` and
 * `exports`.
 */
export function moduleSyntaxInCommonjs(file: File, isTypescript: boolean): Records<SyntaxError> {
  const tops = pinned(Tops.default());
  const all = pinned(new Records<SyntaxError>());
  for (const it of body(file).each(StmtStmt)) {
    if (!isModuleSyntax(it)) continue;
    if (isTypescript) continue;
    const start = it.span().start;
    const rest = start <= file.hir.text.length ? cut(file.hir.text, start) : NOTHING;
    const starts = startsWithText(rest, "import");
    let syntaxError: Pinned<SyntaxError>;
    if (starts) {
      const error = pinned(
        new SyntaxError(
          /* at */ start,
          /* end */ 0,
          /* message */ Buf.ofText("Cannot use import statement outside a module"),
          OxcDetails.default(),
        ),
      );
      syntaxError = error.stage(Stage.Parser);
    } else {
      const error = pinned(
        new SyntaxError(
          /* at */ start,
          /* end */ 0,
          /* message */ Buf.ofText("Cannot use export statement outside a module"),
          OxcDetails.default(),
        ),
      );
      syntaxError = error.stage(Stage.Parser);
    }
    all.push(syntaxError);
  }
  for (const item of file.exprsOf(ExprTag.ImportMeta)) {
    const it = groupedExpr(file, item);
    all.push(
      SyntaxError.oxcError(it.span(), "Unexpected import.meta expression")
        .help_2("import.meta is only allowed in module code")
        .stage(Stage.Parser),
    );
  }
  for (const item of file.exprsOf(ExprTag.Await)) {
    const it = groupedExpr(file, item);
    // `await` is an identifier there, and after an identifier these characters continue the expression.
    const operand2 = it.operand();
    const operand: usize | null = operand2 !== null ? operand2.outerSpan().start : null;
    const x: u8 | null = operand !== null ? (operand < file.hir.text.length ? file.hir.text[operand] : null) : null;
    const continuesExpression = x !== null && (x === 40 || x === 91 || x === 47 || x === 43 || x === 45 || x === 96);
    // Only the first `await` of `await await a` is reported.
    let followsAwait = !it.isParenthesized();
    if (followsAwait) {
      const parent2 = it.parent();
      followsAwait = parent2.kind === NodeKind.Expr && parent2.value.tag() === ExprTag.Await;
    }
    if (!continuesExpression && !followsAwait) {
      const node: Node = { kind: NodeKind.Expr, value: it };
      // oxc parses the parameters of a non-async arrow function in the enclosing context.
      let inner = node as Node;
      let at: Node | null = node as Node | null;
      const next = (): Node | null => {
        const other = at;
        if (other === null) return null;
        let next2: Node | null;
        if (other.kind === NodeKind.File) {
          next2 = null;
        } else if (other.kind === NodeKind.Expr) {
          const it = other.value;
          const topsTop = tops.top(it);
          const [top, above] = topsTop;
          const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: topsTop[0] };
          next2 = node;
        } else {
          next2 = nodeParent(other);
        }
        at = next2 as Node | null;
        return next2;
      };
      let found: boolean = false;
      for (let it = next(); it !== null; it = next()) {
        const old = inner;
        inner = it as Node;
        const wasParameter = old.kind === NodeKind.Param;
        const node = it as Node;
        if (node.kind === NodeKind.Func && !(wasParameter && node.value.isArrow() && !node.value.isAsync())) {
          found = true;
          break;
        }
      }
      if (!found) {
        const at = it.span().start;
        const message = `${"`await` is"} only allowed within async functions and at the top levels of modules`;
        const error = pinned(new SyntaxError(at, /* end */ 0, Buf.ofText(message), OxcDetails.default()));
        all.push(error.stage(Stage.Parser).help_2("Either remove this `await` or add the `async` keyword to the enclosing function"));
      }
    }
  }
  if (hasRareSyntax(file, AWAIT_USING)) {
    for (const item of file.stmtsOf(StmtTag.Var)) {
      const it = StmtStmt.fromRaw(file, item);
      const var2 = it.asVar();
      const first = var2 !== null ? var2.first(VarDecl) : null;
      if (first !== null && first.varKind() === VarKind.AwaitUsing) {
        const node: Node = { kind: NodeKind.Stmt, value: it };
        let inner = node as Node;
        let at: Node | null = node as Node | null;
        const next = (): Node | null => {
          const astNodeNode = at;
          if (astNodeNode === null) return null;
          let next2: Node | null;
          if (astNodeNode.kind === NodeKind.File) {
            next2 = null;
          } else if (astNodeNode.kind === NodeKind.Expr) {
            const it = astNodeNode.value;
            const topsTop = tops.top(it);
            const [top, above] = topsTop;
            const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: topsTop[0] };
            next2 = node;
          } else {
            next2 = nodeParent(astNodeNode);
          }
          at = next2 as Node | null;
          return next2;
        };
        let found: boolean = false;
        for (let it = next(); it !== null; it = next()) {
          const old = inner;
          inner = it as Node;
          const wasParameter = (old as Node).kind === NodeKind.Param;
          const node = it as Node;
          if (node.kind === NodeKind.Func && !(wasParameter && node.value.isArrow() && !node.value.isAsync())) {
            found = true;
            break;
          }
        }
        if (!found) {
          const at = it.span().start;
          const message = `${"`await` is"} only allowed within async functions and at the top levels of modules`;
          const error = pinned(new SyntaxError(at, /* end */ 0, Buf.ofText(message), OxcDetails.default()));
          all.push(error.stage(Stage.Parser).help_2("Either remove this `await` or add the `async` keyword to the enclosing function"));
        }
      }
    }
  }
  for (const item of file.stmtsOf(StmtTag.ForOf)) {
    const it = StmtStmt.fromRaw(file, item);
    const kind = it.kind();
    if (kind.kind === StmtStmtKindTag.ForOf && kind.isAwait) {
      const node: Node = { kind: NodeKind.Stmt, value: it };
      let inner = node as Node;
      let at: Node | null = node;
      const next = (): Node | null => {
        const astNodeNode = at;
        if (astNodeNode === null) return null;
        let next2: Node | null;
        if (astNodeNode.kind === NodeKind.File) {
          next2 = null;
        } else if (astNodeNode.kind === NodeKind.Expr) {
          const it = astNodeNode.value;
          const topsTop = tops.top(it);
          const [top, above] = topsTop;
          const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: topsTop[0] };
          next2 = node;
        } else {
          next2 = nodeParent(astNodeNode);
        }
        at = next2;
        return next2;
      };
      let found: boolean = false;
      for (let it = next(); it !== null; it = next()) {
        const old = inner;
        inner = it;
        const wasParameter = old.kind === NodeKind.Param;
        const node = it;
        if (node.kind === NodeKind.Func && !(wasParameter && node.value.isArrow() && !node.value.isAsync())) {
          found = true;
          break;
        }
      }
      if (!found) {
        const keyword = skipTrivia(file.hir.text, (it.span().start + 3) >>> 0);
        const message = `\`for await\` loops are only allowed within async functions and at the top levels of modules`;
        // The label covers the token at `at`.
        const error = pinned(new SyntaxError(/* at */ keyword, /* end */ 0, Buf.ofText(message), OxcDetails.default()));
        all.push(error.stage(Stage.Parser).help_2("Either remove this `await` or add the `async` keyword to the enclosing function"));
      }
    }
  }
  return all.moved();
}

/**
 * The error Prettier's `babel` parser throws for a JavaScript file that our parser accepted in the Babel dialect.
 *
 * Prettier runs Babel with error recovery and ignores errors that only apply in strict mode, redeclared or undeclared
 * names, misplaced `return`, `import` and `export`, and more. It's meant to format code that isn't quite right. So
 * this only reports errors that Prettier is known to throw. It doesn't use the file's scopes.
 *
 * `findsCandidates` is `false` only in a test that checks it makes no difference.
 */
export function babelRejection(file: File, findsCandidates: boolean): Pinned<SyntaxError> | null {
  const candidates = findsCandidates ? Candidates.scan(file) : null;
  const checks = pinned(
    new Checks(
      file,
      candidates,
      Tops.default(),
      null,
      /* all */ new Records<SyntaxError>(),
      /* noticed */ 0,
      /* isWhole */ true,
      /* isBabel */ true,
      /* isOxc */ false,
      /* onlyParser */ false,
      /* isOxfmt */ false,
    ),
  );
  checksKeywordsAsIdentifiers(checks);
  checks.earlyErrors();
  const syntaxError = checks.first;
  return syntaxError !== null ? syntaxError[1] : null;
}

/**
 * Walks up from a node like `Node.ancestors`, but jumps from an expression straight to the outermost expression
 * containing it. `a + b + c + ..` nests as deep as it is long, and the checks only need the function or class around
 * each of a, b, c.
 */
export class Tops implements Value {
  constructor(
    /** Caches the outermost expression for expressions nested at least `CACHE_DEPTH` deep. */
    readonly known: Inline<Pinned<IdMap<AstExprExpr, AstExprExpr>>>,
  ) {}

  static default(): Tops {
    return new Tops(IdMap.default(() => HashMap.default2<u32, AstExprExpr, typeof ManualsOfU32>(ManualsOfU32)));
  }

  /** Returns the outermost expression containing `expr`, and that expression's parent, which isn't an expression. */
  top(this: Pinned<Tops>, expr: AstExprExpr): [AstExprExpr, Node] {
    // Fast path: almost every chain is short and isn't worth caching.
    if (this.known.isEmpty()) {
      let at = expr;
      for (let i = 0; i < CACHE_DEPTH; i++) {
        const above = at.parent();
        if (above.kind === NodeKind.Expr) at = above.value;
        else return [at, above];
      }
    }
    const passed = pinned(new Vec<AstExprExpr>());
    let at = expr;
    let found: [AstExprExpr, Node];
    for (;;) {
      const top = this.known.get(at);
      if (top !== null) {
        found = [top, top.parent()];
        break;
      }
      const above = at.parent();
      if (above.kind === NodeKind.Expr) {
        const parent = above.value;
        passed.push(at);
        at = parent;
      } else {
        found = [at, above];
        break;
      }
    }
    if (passed.length >= CACHE_DEPTH) {
      for (const item of passed.all()) {
        const value = found[0];
        this.known.insert(item, value);
      }
    }
    return found;
  }
}

/** The nesting depth from which `Tops` caches the outermost expression. */
const CACHE_DEPTH: usize = 16;

/**
 * The expressions that `babelRejection` needs to look at. Nothing else in `bun fmt` needs the file's expressions
 * indexed by kind, and sorting all of them costs ten times as much as the checks.
 *
 * If a check starts looking at more expressions of a kind, add them HERE. `prettier-refusals.mjs` compares the results
 * with and without candidates.
 */
export class Candidates implements Value {
  constructor(
    /**
     * `(2 * kind + 1 if in an optional chain, expression index)`. Sorted, which matches the order of
     * `File.exprs_of_kind`.
     */
    readonly found: Pinned<Vec<[u8, u32]>>,
  ) {}

  static scan(file: File): Candidates {
    const text = file.hir.text;
    const hasPrivateNames = containsChar(text, ch("#"));
    const hasNullish = contains(text, letters("??"));
    const found = pinned(new Vec<[u8, u32]>());
    const all = file.hir.exprs;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      const kind = raw.kind;
      let isCandidate: boolean;
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          // `keywords_as_identifiers`
          isCandidate = atomIsKeywordIdentifier(name);
          break;
        }
        case ExprKindTag.Dot: {
          // `privateNames`: `a.#b`
          const namePos = file.hir.namePos(i >>> 0);
          isCandidate = hasPrivateNames && namePos < text.length && text[namePos] === ch("#");
          break;
        }
        case ExprKindTag.Binary: {
          const op = kind.op;
          // `operators`: `??` beside `&&` or `||`
          isCandidate = hasNullish && (op === BinOp.Nullish || op === BinOp.And || op === BinOp.Or);
          break;
        }
        case ExprKindTag.Unary:
          switch (kind.op) {
            case UnOp.PreInc:
            case UnOp.PreDec:
            case UnOp.PostInc:
            case UnOp.PostDec:
            case UnOp.Delete:
              // `assignmentTargets`, `deletedPrivateFields`
              isCandidate = true;
              break;
            default:
              isCandidate = false;
          }
          break;
        case ExprKindTag.Assign:
        case ExprKindTag.Await:
        case ExprKindTag.ImportCall:
        case ExprKindTag.NewTarget:
        case ExprKindTag.PrivateIdentifier:
        case ExprKindTag.Regex:
        case ExprKindTag.Super:
        case ExprKindTag.TaggedTemplate:
        case ExprKindTag.Yield:
          isCandidate = true;
          break;
        default:
          isCandidate = false;
      }
      if (isCandidate) {
        const tag = exprInTree(file, i);
        if (tag !== null) {
          const kind = raw.kind;
          const isChained = kind.kind === ExprKindTag.Dot && kind.chain !== Chain.No;
          found.push([(((2 * tag) & 255) + bitOf(isChained)) & 255, i >>> 0]);
        }
      }
    }
    sortSliceUnstable<u8, u32>(found.all());
    return new Candidates(found);
  }

  /**
   * Collects every expression whose kind is in `tags`, and nothing else. None of these kinds can be part of an
   * optional chain. It scans the kinds the binder already recorded, which is nearly free. `tags` must be in
   * `ExprTag` order so that the result is sorted.
   */
  static fromBinderKinds(file: File, tags: Lasting<ExprTag[]>): Candidates {
    const kinds = file.bound.exprKinds;
    const counts = file.bound.exprKindCounts;
    // Same conditions as `runner::Exprs.fromBinder`.
    if (
      kinds.length !== file.hir.exprs.length ||
      hasSyntheticNodes(file) ||
      file.hir.importAttributes.length !== 0 ||
      !allFrom(1, tags.length, i => {
        return orderOf(tags[i - 1], tags[i]) <= 0;
      })
    ) {
      return Candidates.scan(file);
    }
    let sum: usize = 0;
    for (const tag of tags) {
      const at = 2 * tag;
      sum += at < counts.length ? counts[at] : 0;
    }
    const found = pinned(roomy<[u8, u32]>(sum));
    for (const tag of tags) {
      const kind = (2 * tag) & 255;
      const at = 2 * tag;
      if ((at < counts.length ? counts[at] : 0) === 0) continue;
      let at2: usize = 0;
      while (at2 <= kinds.length) {
        const rest = cut(kinds, at2);
        const index = indexOfCharUsize(rest, kind);
        if (index === null) break;
        found.push([kind, (at2 + index) >>> 0]);
        at2 += index + 1;
      }
    }
    return new Candidates(found);
  }

  withKind(tag: ExprTag): Lasting<[u8, u32][]> {
    const start = partitionPoint(this.found.room, 0, this.found.length, it => it[0] < ((2 * tag) & 255));
    const len = partitionPoint(this.found.room, start, this.found.length, it => it[0] < ((((2 * tag) & 255) + 2) & 255));
    return subarray(this.found.room, start, start + len);
  }
}

/** The kinds that have candidates. A lookup of any other kind falls back to `File.exprs_of_kind`. */
export const CANDIDATES_KINDS: Lasting<ExprTag[]> = [
  ExprTag.Assign,
  ExprTag.Await,
  ExprTag.Binary,
  ExprTag.Dot,
  ExprTag.Ident,
  ExprTag.ImportCall,
  ExprTag.NewTarget,
  ExprTag.PrivateIdentifier,
  ExprTag.Regex,
  ExprTag.Super,
  ExprTag.TaggedTemplate,
  ExprTag.Unary,
  ExprTag.Yield,
];

/** `parserError` is the error from TypeScript's parser, if any, and its offset. */
export function firstError(file: File, parserError: [Pinned<Diagnostic> | null, u32] | null): Pinned<SyntaxError> | null {
  const checks = pinned(
    new Checks(
      file,
      /* candidates */ null,
      Tops.default(),
      null,
      /* all */ new Records<SyntaxError>(),
      /* noticed */ 0,
      /* isWhole */ parserError === null,
      /* isBabel */ false,
      /* isOxc */ false,
      /* onlyParser */ false,
      /* isOxfmt */ false,
    ),
  );
  if (parserError !== null) {
    const [diagnostic, at] = parserError;
    checksTranslateParserError(checks, diagnostic, at);
    checksAtSignBefore(checks, at);
  }
  checksEditions(checks);
  checksTypescriptSyntax(checks, false);
  checksJsx(checks);
  checksReturns(checks);
  checksModuleSyntax(checks);
  checksStrictMode(checks);
  checksOctalsInStrictCode(checks);
  checksKeywordsAsIdentifiers(checks);
  checksParameters(checks);
  checks.earlyErrors();
  if (checks.isWhole) checksRedeclarations(checks);
  const syntaxError = checks.first;
  return syntaxError !== null ? syntaxError[1] : null;
}

/**
 * oxc's error for `using a = b;` at the top level of a script. CommonJS code runs inside a function, so it's allowed
 * there.
 */
export function usingInScript(file: File): Records<SyntaxError> {
  if (!hasRareSyntax(file, ODD_DECLARATION)) return new Records<SyntaxError>();
  const all = pinned(new Vec<StmtStmt>());
  for (const it of body(file).each(StmtStmt)) {
    const var2 = it.asVar();
    const first = var2 !== null ? var2.first(VarDecl) : null;
    if (!(first !== null && first.varKind() === VarKind.Using)) continue;
    all.push(it);
  }
  const stmts = all.all();
  if (stmts.length === 0 || !isScript(file) || isDeclarationFile(file)) return new Records<SyntaxError>();
  const records = pinned(new Records<SyntaxError>());
  records.reserve(stmts.length);
  for (const item of stmts) {
    const message = "'using' declarations are not allowed at the top level of a script";
    records.push(SyntaxError.oxcError(item.span(), message).help_2("Wrap this code in a block or use a module"));
  }
  return records.moved();
}

/** oxc's error for `export = a` at the top level of a file that also exports something else. */
export function exportAssignmentWithOtherExports(file: File): Records<SyntaxError> {
  if (!hasRareSyntax(file, EXPORT_ASSIGNMENT)) return new Records<SyntaxError>();
  const found = body(file).some(StmtStmt, it => {
    const kind = it.kind();
    const tag = it.tag();
    if (tag === StmtTag.ExportAssign || tag === StmtTag.ExportAsNamespace) return false;
    if (kind.kind === StmtStmtKindTag.ExportNamed) {
      const export_ = kind.value;
      return !export_.items().isEmpty(ExportSpec);
    }
    if (kind.kind === StmtStmtKindTag.ExportStar || kind.kind === StmtStmtKindTag.ExportDefault) return true;
    return it.isExported();
  });
  if (!found) return new Records<SyntaxError>();
  const all = pinned(new Records<SyntaxError>());
  for (const stmt of body(file).each(StmtStmt)) {
    if (stmt.tag() !== StmtTag.ExportAssign) continue;
    const message = "An export assignment cannot be used in a module with other exported elements";
    all.push(
      SyntaxError.oxcError(stmt.span(), message)
        .code(2309)
        .help_2(
          "If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
        )
        .noticedAt(0xffffffff),
    );
  }
  return all.moved();
}

/**
 * oxc's error for `for await` in a non-`async` function, or at the top level of a script. For a file whose extension
 * makes it CommonJS, see `moduleSyntaxInCommonjs`.
 */
export function forAwaitOutsideAsync(file: File): Records<SyntaxError> {
  if (!hasRareSyntax(file, FOR_AWAIT)) return new Records<SyntaxError>();
  // `for await` on a `for-in` or a plain `for` is a syntax error, but the parser recovers from it.
  const all = pinned(new Records<SyntaxError>());
  for (const part of FOR_AWAIT_OUTSIDE_ASYNC_TABLE) {
    for (const item of file.stmtsOf(part)) {
      const f = (it: StmtStmt): Pinned<SyntaxError> | null => {
        const span = it.span();
        const keyword = skipTrivia(file.hir.text, (span.start + 3) >>> 0);
        if (!(keyword <= file.hir.text.length && startsWithText(cut(file.hir.text, keyword), "await"))) return null;
        const function_ = nodeEnclosingFunction({ kind: NodeKind.Stmt, value: it });
        if (function_ !== null && function_.kind() === FnKind.StaticBlock)
          return SyntaxError.oxcErrorBytes(span, letters("Cannot use 'for await' in class static initialization block"));
        if (function_ !== null && function_.isAsync()) return null;
        if (function_ === null && !isScript(file)) return null;
        const at = skipTrivia(file.hir.text, (span.start + 3) >>> 0);
        const message = pinned(Buf.ofText("`for await` loops are only allowed within async functions and at the top levels of modules"));
        const error = pinned(new SyntaxError(at, /* end */ 0, message.moved(), OxcDetails.default()));
        const help = "Either remove this `await` or add the `async` keyword to the enclosing function";
        const error2 = pinned(error.stage(Stage.Parser).help({ kind: CowKind.Borrowed, value: help }));
        // oxc's parser only knows at the end of the file that it isn't a module.
        return function_ === null ? error2.noticedAt(0xffffffff) : error2;
      };
      const syntaxError = f(StmtStmt.fromRaw(file, item));
      if (syntaxError === null) continue;
      all.push(syntaxError);
    }
  }
  sortSliceByKey2(all.all(), (it: Pinned<SyntaxError>): u32 => it.at, u32Cmp);
  return all.moved();
}

/** oxc's error for `with` in code that oxc considers strict, and anywhere in TypeScript. */
export function withInStrictCode(file: File): Records<SyntaxError> {
  if (file.hir.withBodies.length === 0) return new Records<SyntaxError>();
  const all = file.stmtsOf(StmtTag.Block);
  // oxc reports it when it leaves the statement.
  const records = pinned(new Records<SyntaxError>());
  for (const item of all) {
    const it = StmtStmt.fromRaw(file, item);
    if (!(it.kind().kind === StmtStmtKindTag.With && (!file.isJs || isStrictMode(nodeScope({ kind: NodeKind.Stmt, value: it }), file))))
      continue;
    const start = it.span().start;
    const keyword = Span.new(start, (start + ("with".length >>> 0)) >>> 0);
    records.push(SyntaxError.oxcError(keyword, "'with' statements are not allowed").noticedAt(it.span().end));
  }
  return records.moved();
}

/**
 * Runs the checks of `firstError` that oxc also has. See `oxc`. oxc treats a file as a module if it has
 * `import` or `export`.
 */
export function oxcErrors(file: File, onlyParser: boolean, isOxfmt: boolean): Records<SyntaxError> {
  // In TypeScript, `oxcEarlyErrors` only looks at these kinds. In JavaScript it looks at one expression in ten,
  // and the rules are about to need the index by kind anyway.
  const suspends = SUSPENDS_IN_PARAMETERS | SUSPENDS_IN_STATIC_BLOCK;
  const rareSyntax = hasRareSyntax(file, suspends);
  const kinds: Lasting<ExprTag[]> = rareSyntax
    ? [ExprTag.PrivateIdentifier, ExprTag.Super, ExprTag.Regex, ExprTag.Await, ExprTag.Yield, ExprTag.NewTarget]
    : [ExprTag.PrivateIdentifier, ExprTag.Super, ExprTag.Regex, ExprTag.NewTarget];
  // `a.#b` and `delete a` belong to kinds that have many expressions.
  const commonKinds = ODD_PRIVATE_NAME | DELETES_A_NAME;
  const candidates = !file.isJs
    ? hasRareSyntax(file, commonKinds)
      ? Candidates.scan(file)
      : Candidates.fromBinderKinds(file, kinds)
    : null;
  const checks = pinned(oxcChecks(file, candidates));
  checks.onlyParser = onlyParser;
  checks.isOxfmt = isOxfmt;
  checks.oxcEarlyErrors();
  return checks.all.moved();
}

function oxcChecks(file: File, candidates: Candidates | null): Checks {
  "use inline";
  // Don't use the scopes, which treat every file as a module.
  return new Checks(
    file,
    candidates,
    Tops.default(),
    null,
    /* all */ new Records<SyntaxError>(),
    /* noticed */ 0,
    /* isWhole */ false,
    /* isBabel */ false,
    /* isOxc */ true,
    /* onlyParser */ false,
    /* isOxfmt */ false,
  );
}

function isIdentifierByte(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === 95 || byte === 36 || byte >= 128;
}

/** Records an error at `at`. If acorn would notice two errors at the same offset, the one recorded first wins. */
export function checksFail(self: Pinned<Checks>, at: u32, message: string): void {
  "use inline";
  checksFailFor(self, Span.new(at, 0), Buf.ofText(message));
}

/** Records an error at `at`. If acorn would notice two errors at the same offset, the one recorded first wins. */
export function checksFail_VecU8(self: Pinned<Checks>, at: u32, message: Pinned<Buf>): void {
  checksFailFor(self, Span.new(at, 0), message);
}

/** Like `Checks.fail`, for an error that oxc labels up to `label.end`. See `SyntaxError.end`. */
export function checksFailFor(self: Pinned<Checks>, label: Span, message: Pinned<Buf>): void {
  const { start: at, end } = label;
  if (self.isBabel && !REJECTED_BY_BABEL.some(x => startsWithText(message.bytes(), x))) return;
  if (self.isOxc) {
    self.all.push(new SyntaxError(at, end, message.moved(), OxcDetails.default()));
    return;
  }
  const noticed = Math.max(self.noticed, at);
  const syntaxError = self.first;
  if (syntaxError === null || noticed < syntaxError[0]) {
    const error = pinned(new SyntaxError(at, end, message.moved(), OxcDetails.default()));
    self.first = [noticed, error];
  }
}

/** Records an error that's already in oxc's wording. */
export function checksReport(self: Pinned<Checks>, error: Pinned<SyntaxError>): void {
  self.all.push(error);
}

/** For oxc: `name` is declared at `first` and again at `again`. */
export function checksRedeclared(self: Pinned<Checks>, what: string, name: Bytes, first: Span, again: Span): SyntaxError {
  return SyntaxError.redeclared(what, name, first, again);
}

/** Runs `check` and marks its errors as coming from oxc's parser. */
export function checksAsParser(self: Pinned<Checks>, check_: (a: Pinned<Checks>) => void): void {
  const before = self.all.length;
  check_(self);
  const all = self.all.all();
  for (let i = before; i < all.length; i++) all[i].oxcDetails.stage = Stage.Parser;
}

/** The token at `at`. */
export function checksTokenSpan(self: Pinned<Checks>, at: u32): Span {
  "use inline";
  return Span.new(at, (at + (checksTokenAt(self, at).length >>> 0)) >>> 0);
}

/**
 * Runs `check`, whose errors acorn notices only once it has read up to `noticed`. For example, it parses all of
 * `[a, b()]` before it sees the `=` that makes it a pattern.
 */
export function checksWhenReadTo(self: Pinned<Checks>, noticed: u32, check_: (a: Pinned<Checks>) => void): void {
  "use inline";
  const before = self.noticed;
  self.noticed = noticed;
  check_(self);
  self.noticed = before;
}

function checksTextFrom(self: Pinned<Checks>, at: u32): Bytes {
  "use inline";
  return at <= self.file.hir.text.length ? cut(self.file.hir.text, at) : NOTHING;
}

export function checksTokenAt(self: Pinned<Checks>, at: u32): Bytes {
  const rest = checksTextFrom(self, at);
  let len: usize;
  if (rest.length >= 1 && rest[0] === ch(">")) {
    // TypeScript's scanner stops after the first `>`.
    const count = Math.min(rest.length, 3);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      if (rest[i] !== ch(">")) break;
      count2++;
    }
    len = count2 + bitOf(count2 < rest.length && rest[count2] === ch("="));
  } else if (rest.length >= 1 && rest[0] === ch("`")) {
    // The backtick is its own token.
    len = 1;
  } else {
    len = tokenLen(rest);
  }
  return cut(rest, 0, Math.min(len, rest.length));
}

/** The start of the token after the one at `at`. */
export function checksAfterToken(self: Pinned<Checks>, at: u32): u32 {
  "use inline";
  return skipTrivia(self.file.hir.text, (at + (checksTokenAt(self, at).length >>> 0)) >>> 0);
}

/** The start of the token before the one at `at`. Only correct for a word or a one-character punctuator. */
export function checksBeforeToken(self: Pinned<Checks>, at: u32): u32 {
  const text = self.file.hir.text;
  const end = endOfTokenBefore(self.file, at);
  let start: usize = Math.max(end - 1, 0);
  while (start > 0 && isIdentifierByte(text[start]) && isIdentifierByte(text[start - 1])) {
    start--;
  }
  return start >>> 0;
}

/** espree's `unexpected`, or acorn's tokenizer error if it can't read the token at `at`. */
export function checksUnexpected(self: Pinned<Checks>, at: u32): void {
  const at2 = skipTrivia(self.file.hir.text, at);
  const token = checksTokenAt(self, at2);
  if (token.length === 0) {
    checksFail(self, at2, "Unexpected token");
    return;
  }
  if ((token.length >= 1 && token[0] === ch("@")) || (token.length === 1 && token[0] === ch("#"))) {
    checksUnexpectedCharacter(self, at2);
    return;
  }
  if (token.length >= 1 && token[0] === ch("\\") && !checksIsUnicodeEscape(self, at2)) {
    checksUnexpectedCharacter(self, at2);
    return;
  }
  checksFail_VecU8(self, at2, concat(letters("Unexpected token "), token));
}

export function checksReserved(self: Pinned<Checks>, at: u32): void {
  "use inline";
  checksFail_VecU8(self, at, concat(letters("The keyword '"), checksTokenAt(self, at), letters("' is reserved")));
}

/**
 * True if a check for oxc can be skipped because the parser didn't see the `hir::rare` syntax `bit`. The checks
 * for acorn and Babel never skip.
 */
export function checksLacks(self: Pinned<Checks>, bit: u32): boolean {
  return self.isOxc && !hasRareSyntax(self.file, bit);
}

/** The source type the emulated parser uses for the file. */
export function checksSourceType(self: Pinned<Checks>): SourceType {
  "use inline";
  if (self.isOxc) return sourceType(self.file);
  return self.file.language.sourceType;
}

/** True if the whole file is strict. oxc also goes by the extension: `.mjs` and `.mts` are always modules. */
function checksIsAllStrict(self: Pinned<Checks>): boolean {
  "use inline";
  const language = self.file.language;
  // See `is_strict`.
  if (self.isOxc) return sourceType(self.file) === SourceType.Module;
  if (self.isBabel) return false;
  return language.sourceType === SourceType.Module || language.impliedStrict;
}

/** True if the code at `node` is strict. */
export function checksIsStrict(self: Pinned<Checks>, node: Node): boolean {
  // Prettier still formats code with errors that only apply in strict mode.
  return (
    !self.isBabel &&
    (checksIsAllStrict(self) ||
      (self.isOxc ? !self.onlyParser && isStrictMode(nodeScope(node), self.file) : self.isWhole && nodeScope(node).isStrict()))
  );
}

function checksTranslateParserError(self: Pinned<Checks>, diagnostic: Pinned<Diagnostic> | null, at: u32): void {
  const text = self.file.hir.text;
  switch (diagnostic !== null ? diagnostic.code : 0) {
    case 1002: {
      // TypeScript reports it at the end of the line. acorn reports it at the start of the string.
      const lastIndex = lastIndexOfAny(cut(text, 0, Math.min(at, text.length)), letters("\n\r"));
      const line = lastIndex !== null ? lastIndex + 1 : 0;
      let token: u32 = skipTrivia(text, line >>> 0);
      while (token < at && checksAfterToken(self, token) < at && checksAfterToken(self, token) > token) {
        token = checksAfterToken(self, token);
      }
      checksFail(self, Math.min(token, at), "Unterminated string constant");
      return;
    }
    case 1010: {
      const lastIndex = lastIndexOf(text, letters("*/"));
      const closed = lastIndex !== null ? lastIndex + 2 : 0;
      const index = indexOf(cut(text, closed), letters("/*"));
      const start = index !== null ? closed + index : at;
      checksFail(self, start >>> 0, "Unterminated comment");
      return;
    }
    case 1160:
      checksUnterminatedTemplate(self, at);
      return;
    case 1161:
      // After the `/`.
      checksFail(self, (at + 1) >>> 0, "Unterminated regular expression");
      return;
    case 1121:
    case 1489:
      checksFail(self, at, "Invalid number");
      return;
    case 1487:
      checksFail(self, at, "Octal literal in strict mode");
      return;
    case 1488:
      checksFail(self, (at + 1) >>> 0, "Invalid escape sequence");
      return;
    case 1127:
    case 18026:
      checksUnexpectedCharacter(self, at);
      return;
    case 1351:
      checksFail(self, at, "Identifier directly after number");
      return;
    case 1381:
      checksFail(self, at, 'Unexpected token `}`. Did you mean `&rbrace;` or `{"}"}`?');
      return;
    case 1382:
      checksFail(self, at, 'Unexpected token `>`. Did you mean `&gt;` or `{">"}`?');
      return;
    case 6189:
      checksFail(self, at, "Numeric separator must be exactly one underscore");
      return;
    case 6188: {
      const before = at <= text.length ? cut(text, 0, at) : NOTHING;
      let count = 0;
      for (let i = before.length - 1; i >= 0; i--) {
        const it = before[i];
        if (!(isAsciiAlphanumeric(it) || it === ch("_"))) break;
        count++;
      }
      const number = cut(before, before.length - count);
      const message =
        (number.length >= 2 && number[0] === ch("0") && number[1] >= ch("0") && number[1] <= ch("9")) ||
        (number.length === 1 && number[0] === ch("0"))
          ? "Numeric separator is not allowed in legacy octal numeric literals"
          : number.length === 0 ||
              (number.length === 2 &&
                number[0] === ch("0") &&
                (number[1] === ch("b") ||
                  number[1] === ch("B") ||
                  number[1] === ch("o") ||
                  number[1] === ch("O") ||
                  number[1] === ch("x") ||
                  number[1] === ch("X"))) ||
              (number.length >= 1 && (number[number.length - 1] === ch("e") || number[number.length - 1] === ch("E")))
            ? "Numeric separator is not allowed at the first of digits"
            : "Numeric separator is not allowed at the last of digits";
      checksFail(self, at, message);
      return;
    }
    case 1434:
    case 1435:
      // TypeScript reports the word that nothing can follow. acorn reports the token after it.
      checksUnexpected(self, checksAfterToken(self, at));
      return;
    case 1389:
    case 1390:
      if (isText(checksTokenAt(self, at), "enum")) {
        // acorn treats `enum` as a reserved word, not a keyword.
        checksReserved(self, at);
        return;
      }
      checksFail_VecU8(self, at, concat(letters("Unexpected keyword '"), checksTokenAt(self, at), letters("'")));
      return;
    case 1472: {
      const all = self.file.hir.stmts;
      let best: u32 | null = null;
      let top: u32 | null = null;
      for (const item of all) {
        if (!(item.kind.kind === HirStmtKindTag.Try && item.start < at)) continue;
        const key = item.start;
        if (top === null || orderOf(key, top) >= 0) {
          best = item.start;
          top = key;
        }
      }
      checksFail(self, best ?? at, "Missing catch or finally clause");
      return;
    }
    default: {
      const at2 = skipTrivia(text, at);
      const before = checksBeforeToken(self, at2);
      const isModule = self.file.language.sourceType === SourceType.Module;
      const token = checksTokenAt(self, at2);
      const next = checksAfterToken(self, at2);
      const nextTokenAt = checksTokenAt(self, next);
      const isDynamic =
        (nextTokenAt.length === 1 && nextTokenAt[0] === ch("(")) || (nextTokenAt.length === 1 && nextTokenAt[0] === ch("."));
      let startsStatement2 = before >= at2;
      if (!startsStatement2) {
        const token = checksTokenAt(self, before);
        startsStatement2 =
          (token.length === 1 && token[0] === ch(";")) ||
          (token.length === 1 && token[0] === ch("{")) ||
          (token.length === 1 && token[0] === ch("}"));
      }
      const isAssignment =
        endsWithText(token, "=") &&
        !(
          isText(token, "==") ||
          isText(token, "===") ||
          isText(token, "!=") ||
          isText(token, "!==") ||
          isText(token, "<=") ||
          isText(token, ">=")
        );
      // TypeScript's parser rejects the assignment operator after an invalid target. acorn parses the target
      // first and then rejects it.
      const end = skipTriviaBack(text, at2);
      const all = self.file.hir.exprs;
      let best: u32 | null = null;
      let top: u32 | null = null;
      for (const item of all) {
        if (!(item.end === end && item.pos < end && item.kind.kind !== ExprKindTag.Missing)) continue;
        const key = item.pos;
        if (top === null || orderOf(key, top) < 0) {
          best = item.pos;
          top = key;
        }
      }
      const start = best;
      if (before < at2 && before < text.length && text[before] === ch("@")) {
        // TypeScript's parser treats `@` as the start of a decorator.
        checksUnexpectedCharacter(self, before);
        return;
      }
      if (!isModule && startsStatement2 && (isText(token, "export") || (isText(token, "import") && !isDynamic))) {
        checksFail(self, at2, "'import' and 'export' may appear only with 'sourceType: module'");
        return;
      }
      if (
        isText(token, "import") &&
        isText(checksTokenAt(self, next), ".") &&
        !isText(checksTokenAt(self, checksAfterToken(self, next)), "meta")
      ) {
        checksFail(self, checksAfterToken(self, next), "The only valid meta property for import is 'import.meta'");
        return;
      }
      if (start !== null && isAssignment) {
        checksWhenReadTo(self, at2, checks => {
          checksFail(checks, start, "Assigning to rvalue");
        });
        return;
      }
      checksUnexpected(self, at2);
      return;
    }
  }
}

/**
 * TypeScript's parser treats `@` as the start of a decorator and fails later, but acorn can't tokenize it. This
 * tokenizes the text before `limit` without context, which is good enough to locate the error.
 */
function checksAtSignBefore(self: Pinned<Checks>, limit: u32): void {
  const text = self.file.hir.text;
  if (!containsChar(limit <= text.length ? cut(text, 0, limit) : text, ch("@"))) return;
  let at: u32 = skipTrivia(text, 0);
  while (at < limit) {
    const token = checksTokenAt(self, at);
    if (token.length === 0) break;
    if (token.length >= 1 && token[0] === ch("@")) {
      checksUnexpectedCharacter(self, at);
      return;
    }
    at = skipTrivia(text, (at + (token.length >>> 0)) >>> 0);
  }
}

/** A template that's still open at the end of the file. acorn reports it at the start of its last piece of text. */
function checksUnterminatedTemplate(self: Pinned<Checks>, at: u32): void {
  const len = self.file.hir.text.length >>> 0;
  const file = self.file;
  const all = file.hir.exprs;
  let best: SemaHirExpr | null = null;
  let top: u32 | null = null;
  for (const item of all) {
    if (!(item.end >= len && item.pos < file.hir.text.length && file.hir.text[item.pos] === ch("`"))) continue;
    const key = item.pos;
    if (top === null || orderOf(key, top) >= 0) {
      best = item;
      top = key;
    }
  }
  if (best === null) {
    // The parser didn't expect a template there, and neither does acorn.
    let quote: u32 | null = null;
    for (const diagnostic of file.hir.diagnostics) {
      const at = diagnostic.start;
      if (at < file.hir.text.length && file.hir.text[at] === ch("`")) {
        quote = diagnostic.start;
        break;
      }
    }
    if (quote !== null) {
      checksUnexpected(self, quote);
      return;
    }
    checksFail(self, at, "Unterminated template");
    return;
  }
  const kind = best.kind;
  let last: u32 | null;
  if (kind.kind === ExprKindTag.Template) {
    const [from, to]: [usize, usize] = kind.exprs.range();
    const x = from <= to && to <= file.hir.ids.length ? (to - from > 0 ? file.hir.ids[to - 1] : null) : null;
    last = x;
  } else {
    last = null;
  }
  const piece: u32 =
    last !== null ? (skipTrivia(file.hir.text, AstExprExpr.new(file, last).outerSpan().end) + 1) >>> 0 : (best.pos + 1) >>> 0;
  if (piece >= len) {
    checksFail(self, len, "Unterminated template literal");
    return;
  }
  checksFail(self, piece, "Unterminated template");
}

/** `\uXXXX`, `\u{X..}` */
function checksIsUnicodeEscape(self: Pinned<Checks>, at: u32): boolean {
  const text = checksTextFrom(self, at);
  if (text.length >= 3 && text[0] === ch("\\") && text[1] === ch("u") && text[2] === ch("{")) {
    const rest = cut(text, 3);
    let count = 0;
    for (const item of rest) {
      if (!isAsciiHexDigit(item)) break;
      count++;
    }
    return count > 0 && count < rest.length && rest[count] === ch("}");
  }
  if (text.length >= 2 && text[0] === ch("\\") && text[1] === ch("u")) {
    const rest = cut(text, 2);
    return rest.length >= 4 && allFrom(0, 4, i => isAsciiHexDigit(rest[i]));
  }
  return false;
}

/** acorn's tokenizer error for the character at `at`, which can't start a token. */
export function checksUnexpectedCharacter(self: Pinned<Checks>, at: u32): void {
  const rest2 = checksTextFrom(self, at);
  if (rest2.length >= 2 && rest2[0] === ch("\\") && rest2[1] === ch("u") && checksIsUnicodeEscape(self, at)) {
    checksFail(self, at, "Invalid Unicode escape");
    return;
  }
  if (rest2.length >= 2 && rest2[0] === ch("\\") && rest2[1] === ch("u")) {
    checksFail(self, (at + 2) >>> 0, "Bad character escape sequence");
    return;
  }
  if (rest2.length >= 1 && rest2[0] === ch("\\")) {
    checksFail(self, (at + 1) >>> 0, "Expecting Unicode escape sequence \\uXXXX");
    return;
  }
  let at2: u32;
  let rest: Bytes;
  if (rest2.length >= 1 && rest2[0] === ch("#")) {
    const rest3 = cut(rest2, 1);
    // acorn tries to read a private name.
    at2 = (at + 1) >>> 0;
    rest = rest3;
  } else {
    at2 = at;
    rest = rest2;
  }
  const it = new Utf8Chunks(rest).next();
  let x: u32 | null;
  if (it !== null) {
    const text = latin1(it.valid);
    let found: u32 | null = null;
    for (let next: usize = 0; next < text.length;) {
      const char = charIn(text, next);
      next = next + char[1];
      found = char[0];
      break;
    }
    x = found;
  } else {
    x = null;
  }
  const len = x !== null ? lenUtf8Char(x) : 1;
  checksFail_VecU8(self, at2, concat(letters("Unexpected character '"), cut(rest, 0, Math.min(len, rest.length)), letters("'")));
}

/**
 * acorn's error wherever TypeScript's parser reports that something "can only be used in TypeScript files". With
 * `allows_modifiers`, `private a` and the like in a class are accepted, as in oxlint.
 */
function checksTypescriptSyntax(self: Pinned<Checks>, allowsModifiers: boolean): void {
  for (const diagnostic of self.file.hir.diagnostics) {
    if (diagnostic.kind !== DiagnosticKind.Js) continue;
    if (isInJsdoc(self.file, diagnostic.start)) continue;
    const at = diagnostic.start;
    const argument = diagnostic.args.length > 0 ? diagnostic.args[0] : NOTHING;
    arm: {
      switch (diagnostic.code) {
        case 8010:
        case 8004:
        case 8016:
        case 8037:
          // A type annotation, a type parameter list, `as T`, `satisfies T`, `<T>a`. acorn fails at the token
          // before.
          checksUnexpected(self, checksBeforeToken(self, at));
          continue;
        case 8009:
        case 8012:
          if (isText(argument, "?")) {
            // acorn parses a modifier as an identifier and fails at the token after it.
            checksUnexpected(self, at);
            continue;
          }
          if (allowsModifiers) continue;
          if (isText(checksTokenAt(self, checksBeforeToken(self, at)), "export")) {
            checksUnexpected(self, at);
            continue;
          }
          checksUnexpected(self, checksAfterToken(self, at));
          continue;
        case 8011: {
          // acorn parses `a<T>(b)` as two comparisons.
          const end = diagnostic.end > at ? diagnostic.end : (at + (checksTokenAt(self, at).length >>> 0)) >>> 0;
          const after = checksAfterToken(self, skipTrivia(self.file.hir.text, end));
          const token = checksTokenAt(self, after);
          if (token.length === 1 && token[0] === ch("(") && isText(checksTokenAt(self, checksAfterToken(self, after)), ")")) {
            checksUnexpected(self, checksAfterToken(self, after));
          } else {
            if (!(token.length === 1 && token[0] === ch("("))) checksUnexpected(self, after);
          }
          continue;
        }
        case 8013:
          checksUnexpected(self, (Math.max(diagnostic.end, (at + 1) >>> 0) - 1) >>> 0);
          continue;
        case 8006:
          if (isText(argument, "enum") || isText(argument, "interface")) {
            // TypeScript reports these at the name.
            const keyword = checksBeforeToken(self, at);
            if (isText(checksTokenAt(self, checksBeforeToken(self, keyword)), "export")) {
              checksUnexpected(self, keyword);
            } else if (isText(argument, "enum") || checksIsAllStrict(self)) {
              checksReserved(self, keyword);
            } else {
              checksUnexpected(self, at);
            }
            continue;
          }
          if (isText(argument, "module") || isText(argument, "namespace")) {
            checksUnexpected(self, at);
            continue;
          }
          if (isText(checksTokenAt(self, at), "import")) {
            // `import type a`, `export type { a }`. TypeScript reports these at the start of the statement.
            checksUnexpected(self, checksAfterToken(self, checksAfterToken(self, at)));
            continue;
          }
          if (isText(checksTokenAt(self, at), "export")) break arm;
          break;
        case 8003:
          if (isText(checksTokenAt(self, at), "export")) break arm;
          break;
        case 8002:
          if (isText(checksTokenAt(self, at), "import")) {
            checksUnexpected(self, checksAfterToken(self, checksAfterToken(self, at)));
            continue;
          }
          break;
        case 8008: {
          const keyword = checksBeforeToken(self, at);
          checksUnexpected(self, isText(checksTokenAt(self, checksBeforeToken(self, keyword)), "export") ? keyword : at);
          continue;
        }
      }
      checksUnexpected(self, at);
      continue;
    }
    checksUnexpected(self, checksAfterToken(self, at));
  }
}

function checksJsx(self: Pinned<Checks>): void {
  if (self.file.language.jsx || self.file.hir.jsx.length === 0) return;
  const all = self.file.exprsOf(ExprTag.Jsx);
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of all) {
    const start = groupedExpr(self.file, item).span().start;
    if (top === null || orderOf(start, top) < 0) {
      best = start;
      top = start;
    }
  }
  if (best !== null) {
    checksFail(self, best, "Unexpected token <");
  }
}

/** The first `return` in `statements`, including nested statements but not nested functions. */
function checksFirstReturn(statements: Pinned<Iter<StmtStmt>>): u32 | null {
  const iterator: Pinned<Iter<StmtStmt>> = statements.copy();
  const open = pinned(new Vec<StmtStmt>(192));
  for (let next: StmtStmt | null = iterator.next(StmtStmt); next !== null; next = iterator.next(StmtStmt)) {
    open.push(next);
  }
  reversePart(open.room, 0, open.length);
  while (open.length > 0) {
    const it = open.pop();
    const before = open.length;
    const kind = it.kind();
    switch (kind.kind) {
      case StmtStmtKindTag.Return:
        return it.span().start;
      case StmtStmtKindTag.If: {
        const yes = kind.yes;
        const no = kind.no;
        for (const item of [yes, no] as const) {
          if (item === null) continue;
          open.push(item);
        }
        break;
      }
      case StmtStmtKindTag.For:
        open.push(kind.body);
        break;
      case StmtStmtKindTag.ForIn:
        open.push(kind.body);
        break;
      case StmtStmtKindTag.ForOf:
        open.push(kind.body);
        break;
      case StmtStmtKindTag.While:
        open.push(kind.body);
        break;
      case StmtStmtKindTag.DoWhile:
        open.push(kind.body);
        break;
      case StmtStmtKindTag.Labeled:
        open.push(kind.body);
        break;
      case StmtStmtKindTag.With:
        open.push(kind.body);
        break;
      case StmtStmtKindTag.Block: {
        const body = kind.value;
        for (const stmt of body.each(StmtStmt)) {
          open.push(stmt);
        }
        break;
      }
      case StmtStmtKindTag.Switch:
        for (const case2 of kind.cases.each(Case)) {
          for (const stmt of case2.body().each(StmtStmt)) {
            open.push(stmt);
          }
        }
        break;
      case StmtStmtKindTag.Try: {
        const block = kind.block;
        const handler = kind.handler;
        const finalizer = kind.finalizer;
        for (const item of [block, handler, finalizer] as const) {
          if (item === null) continue;
          open.push(item);
        }
        break;
      }
    }
    reversePart(open.room, before, open.length);
  }
  return null;
}

function checksReturns(self: Pinned<Checks>): void {
  const file = self.file;
  if (file.language.hasFunctionScopeAtTopLevel()) return;
  const all = file.hir.fns;
  const firstReturn2 = checksFirstReturn(body(file).iter());
  const all2: Lasting<u32[]> = firstReturn2 !== null ? [firstReturn2] : [];
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of all2) {
    if (top === null || orderOf(item, top) < 0) {
      best = item;
      top = item;
    }
  }
  for (let item = 0; item < all.length; item++) {
    if (all[item].kind !== FnKind.StaticBlock) continue;
    const fromRaw = AstDeclFunc.fromRaw(file, item >>> 0);
    if (!fromRaw.isInTree()) continue;
    const f = (it: AstDeclFunc): u32 | null => {
      const bodyStatements = it.bodyStatements();
      if (bodyStatements === null) return null;
      return checksFirstReturn(bodyStatements.iter());
    };
    const fromRawF = f(fromRaw);
    if (fromRawF === null) continue;
    if (top === null || orderOf(fromRawF, top) < 0) {
      best = fromRawF;
      top = fromRawF;
    }
  }
  if (best !== null) {
    checksFail(self, best, "'return' outside of function");
  }
}

function checksModuleSyntax(self: Pinned<Checks>): void {
  const file = self.file;
  if (file.language.sourceType === SourceType.Module) return;
  const first = body(file).find(StmtStmt, stmt => isModuleSyntax(stmt));
  if (first !== null) checksFail(self, first.span().start, "'import' and 'export' may appear only with 'sourceType: module'");
  const all = file.exprsOf(ExprTag.ImportMeta);
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of all) {
    const start = groupedExpr(file, item).span().start;
    if (top === null || orderOf(start, top) < 0) {
      best = start;
      top = start;
    }
  }
  if (best !== null) {
    checksFail(self, best, "Cannot use 'import.meta' outside a module");
  }
}

export function checksStrictMode(self: Pinned<Checks>): void {
  const file = self.file;
  // For oxc this only checks `delete a`. For `with`, see `with_in_strict_code`.
  if (checksLacks(self, DELETES_A_NAME)) return;
  // Code is strict in a module, after a directive, and in a class.
  if (!checksIsAllStrict(self) && (!(self.isWhole || self.isOxc) || (!file.hasClasses() && !mentionsBit(file, USE_STRICT_BIT)))) return;
  for (const item of file.exprsOf(ExprTag.Unary)) {
    const it = groupedExpr(file, item);
    const raw = it.tryRaw();
    const exprKind = raw !== null ? raw.kind : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Delete)) continue;
    // oxc looks through TypeScript-only wrappers: `delete (a as T)`, `delete a!`.
    let operand = AstExprExpr.new(file, exprKind.operand);
    while (self.isOxc) {
      const tag = operand.tag();
      if (!(tag === ExprTag.As || tag === ExprTag.AsConst || tag === ExprTag.Satisfies || tag === ExprTag.NonNull)) break;
      const inner = operand.operand();
      if (inner === null) break;
      operand = inner;
    }
    const operandRaw = operand.tryRaw();
    if (!(operandRaw !== null && operandRaw.kind.kind === ExprKindTag.Ident)) continue;
    const pos = operandRaw.pos;
    const strict = checksIsStrict(self, { kind: NodeKind.Expr, value: it });
    if (strict && self.isOxc) {
      checksFail(self, pos, "Delete of an unqualified identifier in strict mode.");
    } else if (strict) {
      checksFail(self, it.span().start, "Deleting local variable in strict mode");
    }
  }
  if (file.hir.withBodies.length !== 0 && !self.isOxc) {
    for (const item of file.stmtsOf(StmtTag.Block)) {
      const it = StmtStmt.fromRaw(file, item);
      if (it.kind().kind === StmtStmtKindTag.With && checksIsStrict(self, { kind: NodeKind.Stmt, value: it }))
        checksFail(self, it.span().start, "'with' in strict mode");
    }
  }
}

/**
 * Octal literals and escapes are errors only in strict code. The parser reports them everywhere, either as parse
 * errors (which [`is_tolerated`](super::is_tolerated) ignores in a script) or as grammar errors.
 */
export function checksOctalsInStrictCode(self: Pinned<Checks>): void {
  const file = self.file;
  for (const diagnostic of file.hir.diagnostics) {
    const kind = diagnostic.kind;
    if (!(
      (kind === DiagnosticKind.Parse || kind === DiagnosticKind.Grammar) &&
      (diagnostic.code === 1121 || diagnostic.code === 1487 || diagnostic.code === 1488 || diagnostic.code === 1489)
    ))
      continue;
    let isStrict = checksIsAllStrict(self);
    if (!isStrict) {
      let holds: boolean = self.isWhole || self.isOxc;
      if (holds) {
        const end = scopeTree(file).scopes.length;
        let best: Scope | null = null;
        let top: u32 | null = null;
        for (let i = 0; i < end; i++) {
          const item = Scope.new(file, i);
          if (!item.span().containsOffset(diagnostic.start)) continue;
          const key = item.span().start;
          if (top === null || orderOf(key, top) >= 0) {
            best = item;
            top = key;
          }
        }
        holds = best !== null && (self.isOxc ? isStrictMode(best, file) : best.isStrict());
      }
      isStrict = holds;
    }
    if (isStrict && self.isOxc) {
      checksOxcOctalError(self, diagnostic);
    } else if (isStrict) {
      checksTranslateParserError(self, diagnostic, diagnostic.start);
    }
  }
}

/** oxc's error for an octal literal or escape in strict code. Its label covers the whole literal. */
function checksOxcOctalError(self: Pinned<Checks>, it: Pinned<Diagnostic>): void {
  // Find the token that contains the diagnostic.
  const before = tokenBefore(self.file, Span.empty(it.start));
  const literal = tokenAfter(self.file, before !== null ? before.span() : Span.empty(0));
  const literal2 = literal !== null ? literal.span() : null;
  const literal3 = literal2 !== null && literal2.containsOffset(it.start) ? literal2 : null;
  const literal4 = literal3 ?? Span.new(it.start, Math.max(it.end, (it.start + 1) >>> 0));
  const deprecated = "'0'-prefixed octal literals and octal escape sequences are deprecated";
  let message: string;
  let help: string;
  if (it.code === 1489) {
    message = "Decimals with leading zeros are not allowed in strict mode";
    help = "remove the leading zero";
  } else if (it.code === 1488) {
    message = "Invalid escape sequence";
    help = "\\8 and \\9 are not allowed in strict mode";
  } else {
    message = deprecated;
    help = "for octal literals use the '0o' prefix instead";
  }
  checksReport(self, SyntaxError.oxcError(literal4, message).help_2(help));
}

/** Checks identifiers that are keywords in some contexts. Costs one comparison per identifier in the file. */
function checksKeywordsAsIdentifiers(self: Pinned<Checks>): void {
  const { file, file: file2 } = self;
  const candidates2 = self.candidates;
  const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Ident) ? candidates2 : null;
  const all: Lasting<u32[]> = candidates === null ? file2.exprsOf(ExprTag.Ident) : [];
  const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Ident) : [];
  const end = all.length + found.length;
  for (let i = 0; i < end; i++) {
    let it: AstExprExpr;
    if (i < all.length) {
      const id = all[i];
      it = groupedExpr(file2, id);
    } else {
      it = AstExprExpr.fromRaw(file2, found[i - all.length][1]);
    }
    const raw = it.tryRaw();
    const exprKind: ExprKind | null = raw !== null ? raw.kind : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Ident)) continue;
    const name = exprKind.value;
    if (atomIsKeywordIdentifier(name) && !it.isJsxTagName()) checksKeywordAsReference(self, it, name);
  }
  for (const id of file.patsOf(PatTag.Ident)) {
    const it = AstPatPat.fromRaw(file, id);
    const raw = it.tryRaw();
    const patKind = raw !== null ? raw.kind : null;
    if (!(patKind !== null && patKind.kind === PatKindTag.Ident)) continue;
    const name = patKind.value;
    if (atomIsKeywordIdentifier(name)) {
      checksKeywordAsBinding(self, { kind: NodeKind.Pat, value: it }, it.span().start, name);
    }
  }
  const fileEnd = file.hir.fns.length;
  for (let i = 0; i < fileEnd; i++) {
    const it = AstDeclFunc.fromRaw(file, i >>> 0);
    if (!it.isInTree()) continue;
    const raw = it.tryRaw();
    if (!(raw !== null && atomIsKeywordIdentifier(raw.name))) continue;
    // A method's name isn't a binding.
    const kind = raw.kind;
    if (kind === FnKind.Decl || kind === FnKind.Expr) {
      checksKeywordAsBinding(self, { kind: NodeKind.Func, value: it }, raw.namePos, raw.name);
    }
  }
  const end2 = file.hir.classes.length;
  for (let i = 0; i < end2; i++) {
    const it = AstDeclClass.fromRaw(file, i >>> 0);
    if (!it.isInTree()) continue;
    const raw = it.tryRaw();
    if (raw !== null && atomIsKeywordIdentifier(raw.name)) {
      checksKeywordAsBinding(self, { kind: NodeKind.Class, value: it }, raw.namePos, raw.name);
    }
  }
  for (const item of file.stmtsOf(StmtTag.Labeled)) {
    const it = StmtStmt.fromRaw(file, item);
    const raw = it.tryRaw();
    const stmtKind = raw !== null ? raw.kind : null;
    if (stmtKind !== null && stmtKind.kind === HirStmtKindTag.Labeled) {
      const label = stmtKind.label;
      if (atomIsKeywordIdentifier(label)) {
        checksIsReserved(self, { kind: NodeKind.Stmt, value: it }, it.span().start, label);
      }
    }
  }
  const root: Node = { kind: NodeKind.File, value: file };
  for (const raw of file.hir.imports) {
    const all: Lasting<[u32, u32][]> = [
      [raw.default_, raw.defaultPos],
      [raw.namespace, raw.namespacePos],
    ];
    for (const [name, at] of all) {
      if (atomIsKeywordIdentifier(name)) checksKeywordAsBinding(self, root, at, name);
    }
  }
  for (const raw of file.hir.importSpecs) {
    if (!atomIsKeywordIdentifier(raw.local)) continue;
    checksKeywordAsBinding(self, root, raw.pos, raw.local);
  }
}

/** `checkUnreserved`. `node` is the identifier, or the declaration it names. */
function checksIsReserved(self: Pinned<Checks>, node: Node, at: u32, name: SemaAtom): boolean {
  // A function expression's name is in the function's own scope.
  let function_: AstDeclFunc | null;
  if (node.kind === NodeKind.Func && node.value.kind() === FnKind.Expr) {
    function_ = node.value;
  } else {
    let inside = node;
    let at: Node | null = node;
    const next = (): Node | null => {
      const other = at;
      if (other === null) return null;
      let next2: Node | null;
      if (other.kind === NodeKind.File) {
        next2 = null;
      } else if (other.kind === NodeKind.Expr) {
        const it = other.value;
        const top2 = self.tops.top(it);
        const [top, above] = top2;
        const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: top2[0] };
        next2 = node;
      } else {
        next2 = nodeParent(other);
      }
      at = next2;
      return next2;
    };
    let found: AstDeclFunc | null | undefined = undefined;
    for (let it = next(); it !== null; it = next()) {
      const from2 = inside;
      inside = it;
      const node = it;
      let func: AstDeclFunc | null | undefined;
      if (node.kind === NodeKind.Func) {
        func = node.value;
      } else {
        done3: {
          if (node.kind === NodeKind.Member) {
            const member = node.value;
            const init = member.init();
            if (init !== null && nodeEq({ kind: NodeKind.Expr, value: init }, from2)) {
              // In acorn a field initializer has its own scope, separate from the enclosing function's.
              func = null;
              break done3;
            }
          }
          func = undefined;
        }
      }
      if (func !== undefined) {
        found = func;
        break;
      }
    }
    function_ = found !== undefined ? found : null;
  }
  const isInStaticBlock = function_ !== null && function_.kind() === FnKind.StaticBlock;
  let message: string;
  if (name === KNOWN_yield && function_ !== null && function_.isGenerator()) {
    message = "Cannot use 'yield' as identifier inside a generator";
  } else if (name === KNOWN_await && function_ !== null && function_.isAsync()) {
    message = "Cannot use 'await' as identifier inside an async function";
  } else {
    if (name === KNOWN_arguments && isSomeAnd(Checks.thisScope(self.tops, node), thisScope => thisScope.kind === NodeKind.Member)) {
      message = "Cannot use 'arguments' in class field initializer";
    } else if (name === KNOWN_arguments && isInStaticBlock) {
      message = "Cannot use arguments in class static initialization block";
    } else if (name === KNOWN_await && isInStaticBlock) {
      message = "Cannot use await in class static initialization block";
    } else if (name === KNOWN_await && checksSourceType(self) === SourceType.Module) {
      if (self.isOxc) {
        checksReserved(self, at);
        return true;
      }
      message = "Cannot use keyword 'await' outside an async function";
    } else {
      if (name === KNOWN_await || name === KNOWN_eval || name === KNOWN_arguments || !checksIsStrict(self, node)) return false;
      checksReserved(self, at);
      return true;
    }
  }
  checksFail(self, at, message);
  return true;
}

function checksKeywordAsReference(self: Pinned<Checks>, it: AstExprExpr, name: SemaAtom): void {
  const at = it.span().start;
  if (checksIsReserved(self, { kind: NodeKind.Expr, value: it }, at, name) || (name !== KNOWN_eval && name !== KNOWN_arguments)) return;
  // `checkLValSimple`
  const parent = it.parent();
  let isWritten: boolean;
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const raw = parent2.tryRaw();
    const exprKind = raw !== null ? raw.kind : null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Assign) {
      isWritten = exprKind.target === it.id;
    } else if (exprKind !== null && exprKind.kind === ExprKindTag.Unary) {
      const op = exprKind.op;
      if (op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec) {
        isWritten = true;
      } else {
        isWritten = false;
      }
    } else {
      isWritten = it.isAssignmentTarget();
    }
  } else if (parent.kind === NodeKind.Stmt && self.isOxc) {
    // oxc accepts `for (eval in a)` and `for (eval of a)`.
    isWritten = false;
  } else {
    isWritten = it.isAssignmentTarget();
  }
  if (isWritten && checksIsStrict(self, { kind: NodeKind.Expr, value: it })) {
    checksFail_VecU8(self, at, concat(letters("Assigning to "), checksTokenAt(self, at), letters(" in strict mode")));
  }
}

function checksKeywordAsBinding(self: Pinned<Checks>, node: Node, at: u32, name: SemaAtom): void {
  if (checksIsReserved(self, node, at, name)) return;
  if (name === KNOWN_eval || name === KNOWN_arguments) {
    if (checksIsStrict(self, node)) {
      checksFail_VecU8(self, at, concat(letters("Binding "), checksTokenAt(self, at), letters(" in strict mode")));
      return;
    }
    return;
  }
  if (name === let_) {
    let isLexical: boolean;
    switch (node.kind) {
      case NodeKind.Pat: {
        const pat = node.value;
        if (self.isOxc && declarationIsCatchParameter({ kind: DeclarationTag.Var, value: pat })) {
          // oxc accepts `catch (let)`.
          isLexical = false;
          break;
        }
        const nodePat = node.value;
        const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: nodePat }));
        let found: boolean | null = null;
        for (let it = iterator.next(); it !== null; it = iterator.next()) {
          const x =
            it.kind === NodeKind.VarDecl
              ? it.value.varKind() !== VarKind.Var
              : it.kind === NodeKind.Param || it.kind === NodeKind.Func
                ? false
                : null;
          if (x !== null) {
            found = x;
            break;
          }
        }
        isLexical = found ?? false;
        break;
      }
      case NodeKind.Class:
        // For a class name, Babel only reports `let` as a reserved word.
        isLexical = !self.isBabel;
        break;
      default:
        isLexical = false;
    }
    if (isLexical) {
      checksFail(self, at, "let is disallowed as a lexically bound name");
    }
  }
}

/** `checkParams` */
function checksParameters(self: Pinned<Checks>): void {
  const file = self.file;
  const all = file.hir.fns;
  for (let i = 0; i < all.length; i++) {
    const raw = all[i];
    const [from, to]: [usize, usize] = raw.params.range();
    const params: Lasting<SemaHirParam[]> = from <= to && to <= file.hir.params.length ? subarray(file.hir.params, from, to) : [];
    const found = params.every(item => {
      const holds =
        exprIdIsNone(item.default_) &&
        (item.flags & FLAGS_REST) === 0 &&
        isSomeAnd(item.pat < file.hir.pats.length ? file.hir.pats[item.pat].kind : null, patKind => patKind.kind === PatKindTag.Ident);
      return holds;
    });
    if (params.length < 2 && found) continue;
    const names = pinned(new Vec<[u32, u32]>(64));
    const fromStart = raw.params.start;
    const end = (raw.params.start + raw.params.len) >>> 0;
    for (let i2 = fromStart; i2 < end; i2++) {
      const id = paramIdFrom(i2);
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
    // Find the first duplicate. Almost every list is short.
    let clash: [SemaAtom, u32] | null;
    if (names.length <= 8) {
      const all = names.all();
      let found: [usize, [u32, u32]] | null = null as [usize, [u32, u32]] | null;
      for (let item = 0; item < all.length; item++) {
        const it = all[item];
        if (anyFrom(0, item, i2 => names.room[i2][0] === it[0])) {
          found = [item, it];
          break;
        }
      }
      clash = found !== null ? found[1] : null;
    } else {
      const seen = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
      clash = names.all().find(item => !seen.insert(item[0])) ?? null;
    }
    const func = AstDeclFunc.fromRaw(file, i >>> 0);
    if (clash === null) continue;
    const at = clash[1];
    const allows =
      found && (raw.kind === FnKind.Decl || raw.kind === FnKind.Expr) && !checksIsStrict(self, { kind: NodeKind.Func, value: func });
    if (!allows && func.isInTree()) {
      const bodySpan = func.bodySpan();
      const body = bodySpan !== null ? bodySpan.start : at;
      checksWhenReadTo(self, body, checks => {
        checksFail(checks, at, "Argument name clash");
      });
    }
  }
}

/** `treatFunctionsAsVarInScope` */
function checksTreatsFunctionsAsVar(scope: Scope): boolean {
  const kind = scope.kind();
  if (kind === ScopeKind.Function || kind === ScopeKind.Global) return true;
  return false;
}

function checksRedeclarations(self: Pinned<Checks>): void {
  const file = self.file;
  const hasVar = file.hir.varDecls.some(x => x.kind === VarKind.Var);
  const end = scopeTree(file).scopes.length;
  for (let i = 0; i < end; i++) {
    const scope = Scope.new(file, i);
    // In acorn a `catch` block shares one scope with the `catch` parameter.
    const parent = scope.parent();
    const catch_ = parent !== null && parent.kind() === ScopeKind.Catch && scope.kind() === ScopeKind.Block ? parent : null;
    const kind = scope.kind();
    const isBlock = !(
      kind === ScopeKind.Function ||
      kind === ScopeKind.Global ||
      kind === ScopeKind.Module ||
      kind === ScopeKind.ClassStaticBlock
    );
    const scopeFile = scope.file;
    const [from, end2]: [usize, usize] = variables(scopeFile).rangeOfScope(scope.id);
    for (let i2 = from; i2 < end2; i2++) {
      const symbol = SemanticSymbol.at(scopeFile, i2 >>> 0);
      const file = symbol.file;
      const variable = symbol.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      if (decls.length > 1) {
        checksDeclarationsInOneScope(self, scope, mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all());
      }
      if (catch_ !== null && catch_.getName(symbol.getName()) !== null) {
        const file = symbol.file;
        const variable = symbol.variable();
        const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        let best: u32 | null = null;
        let top: u32 | null = null;
        for (const decl of decls) {
          const span = lintSemanticDeclarationNameSpan(newDeclaration(file, decl));
          if (span === null) continue;
          const start = span.start;
          if (top === null || orderOf(start, top) < 0) {
            best = start;
            top = start;
          }
        }
        if (best !== null) checksAlreadyDeclared(self, best);
      }
      if (hasVar && isBlock) {
        const name = symbol.getName();
        const file = symbol.file;
        const variable = symbol.variable();
        const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        checksVarThrough(self, scope, name, mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all());
      }
    }
  }
}

function checksAlreadyDeclared(self: Pinned<Checks>, at: u32): void {
  "use inline";
  checksFail_VecU8(self, at, concat(letters("Identifier '"), checksTokenAt(self, at), letters("' has already been declared")));
}

/** Checks the declarations of one name in `scope`, in source order. */
function checksDeclarationsInOneScope(self: Pinned<Checks>, scope: Scope, declarations: Lasting<Declaration[]>): void {
  const sorted = pinned(new Vec<[u32, Binding]>(64));
  for (const declaration of declarations) {
    const f = (it: Declaration): [u32, Binding] | null => {
      const span = lintSemanticDeclarationNameSpan(it);
      if (span === null) return null;
      const start = span.start;
      const binding = bindingOf(it, scope);
      if (binding === null) return null;
      return [start, binding];
    };
    const binding = f(declaration);
    if (binding === null) continue;
    sorted.push(binding);
  }
  sortSliceUnstableByKey<[u32, Binding], u32>(sorted.all(), it => it[0], u32Cmp);
  const asVar = checksTreatsFunctionsAsVar(scope);
  let lexical: boolean = false;
  let function_: boolean = false;
  let var_: boolean = false;
  const bindings = sorted.all();
  for (const [at, binding] of bindings) {
    let isRedeclared: boolean;
    switch (binding) {
      case Binding.Lexical:
        isRedeclared = lexical || function_ || var_;
        break;
      case Binding.Function:
        isRedeclared = lexical || (!asVar && var_);
        break;
      default:
        isRedeclared = lexical || (!asVar && function_);
        break;
    }
    if (isRedeclared) {
      checksAlreadyDeclared(self, at);
      return;
    }
    switch (binding) {
      case Binding.Lexical:
        lexical = true;
        break;
      case Binding.Function:
        function_ = true;
        break;
      default:
        var_ = true;
        break;
    }
  }
}

/**
 * A `var` inside the block `scope`, at any depth, declares its name in every scope up to the function, so it
 * clashes with a declaration of that name in `scope`.
 */
function checksVarThrough(self: Pinned<Checks>, scope: Scope, name: Name, here: Lasting<Declaration[]>): void {
  const hoisted = scope.variableScope().getName(name);
  if (hoisted === null) return;
  // `catch (e) { var e }` is allowed.
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const declaration of here) {
    if (declarationIsCatchParameter(declaration)) {
      if (declaration.kind === DeclarationTag.Var && declaration.value.parent().kind === NodeKind.VarDecl) continue;
    }
    const span = lintSemanticDeclarationNameSpan(declaration);
    if (span === null) continue;
    const start = span.start;
    if (top === null || orderOf(start, top) < 0) {
      best = start;
      top = start;
    }
  }
  if (best === null) return;
  const span = scope.span();
  const file = hoisted.file;
  const variable = hoisted.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  let inside: u32 | null = null;
  let top2: u32 | null = null;
  for (const item of all) {
    const declaration = newDeclaration(file, item);
    if (bindingOf(declaration, scope) !== Binding.Var) continue;
    const declarationNameSpan = lintSemanticDeclarationNameSpan(declaration);
    if (declarationNameSpan === null) continue;
    const start = declarationNameSpan.start;
    if (!span.containsOffset(start)) continue;
    if (top2 === null || orderOf(start, top2) < 0) {
      inside = start;
      top2 = start;
    }
  }
  if (inside !== null) {
    checksAlreadyDeclared(self, Math.max(inside, best));
  }
}

/** `BIND_LEXICAL`, `BIND_FUNCTION`, `BIND_VAR` */
const enum Binding {
  Lexical,
  Function,
  Var,
}

/** Returns how `declaration`, which is in `scope`, binds its name. */
function bindingOf(declaration: Declaration, scope: Scope): Binding | null {
  switch (declaration.kind) {
    case DeclarationTag.Var: {
      if (declarationIsCatchParameter(declaration)) {
        return Binding.Lexical;
      }
      const pat = declaration.value;
      const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: pat }));
      let declaration2: VarDecl | null = null;
      for (let it = iterator.next(); it !== null; it = iterator.next()) {
        const varDecl = it.kind === NodeKind.VarDecl ? it.value : null;
        if (varDecl !== null) {
          declaration2 = varDecl;
          break;
        }
      }
      if (declaration2 === null) return null;
      if (declaration2.varKind() === VarKind.Var) {
        return Binding.Var;
      }
      return Binding.Lexical;
    }
    case DeclarationTag.Param:
      return Binding.Var;
    case DeclarationTag.Fn: {
      const func = declaration.value;
      const isPlain2 = !scope.isStrict() && !func.isAsync() && !func.isGenerator();
      const treatsFunctions = checksTreatsFunctionsAsVar(scope);
      if (isPlain2) {
        return Binding.Function;
      }
      if (!isPlain2 && treatsFunctions) {
        return Binding.Var;
      }
      return Binding.Lexical;
    }
    case DeclarationTag.Class:
    case DeclarationTag.ImportDefault:
    case DeclarationTag.ImportNamespace:
    case DeclarationTag.ImportSpec:
      return Binding.Lexical;
    default:
      return null;
  }
}
