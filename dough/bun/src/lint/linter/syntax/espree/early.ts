"use on demand";
"use among threads";
import { Buf, chars, concat, utf8Of } from "../../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isSame, isText, startsWithText } from "../../../../../rust/bytes.ts";
import { failureOf, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../../../rust/core.ts";
import { formatted, isAsciiCode } from "../../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../../rust/highway.ts";
import { absDiff, parseU32 } from "../../../../../rust/integers.ts";
import { anyFrom } from "../../../../../rust/lists.ts";
import { Records } from "../../../../../rust/records.ts";
import { Vec, filled, pinned, sortPart, vecOf } from "../../../../../rust/vec.ts";
import { isUtf8 } from "../../../../../simd/utf8.ts";
import { ch, latin1, letters, subarray } from "dough";
import { contains, containsChar, editDistance, indexOfAny, indexOfCharUsize } from "../../../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceUnstable_U8sAndU32 } from "../../../../collections/index-sort.ts";
import { charNe } from "../../../../common/answers.ts";
import { OfBytes4, OfU32, OfU32AndNameName } from "../../../../common/manuals.ts";
import {
  Class,
  ExportSpec,
  Func,
  ImportSpec,
  KeyKindTag,
  Member as AstDeclMember,
  Param as AstDeclParam,
  Prop as AstDeclProp,
} from "../../../ast/decl.ts";
import { Expr as AstExprExpr, ExprKindTag as ExprExprKindTag } from "../../../ast/expr.ts";
import {
  type Iter,
  body,
  endOfTokenBefore,
  hasRareSyntax,
  isDeclarationFile,
  isInJsdoc,
  name as astName,
  slice,
} from "../../../ast/index.ts";
import type { Ident, Name } from "../../../ast/name.ts";
import { nodeAncestors, nodeAsFunc, nodeEnclosingFunction, nodeEq, nodeParent, nodeSpan } from "../../../ast/node.ts";
import { PatElem as AstPatPatElem, PatKindTag as PatPatKindTag, PatProp as AstPatPatProp } from "../../../ast/pat.ts";
import { patInTree } from "../../../ast/reach.ts";
import { Case, Stmt as StmtStmt, StmtKindTag as StmtStmtKindTag, StmtTag, VarDecl as AstStmtVarDecl } from "../../../ast/stmt.ts";
import { type Node, NodeKind } from "../../../ast/walk.ts";
import { ValidatorIgnoreAsHandler } from "../../../behind.ts";
import { SourceType } from "../../../language.ts";
import {
  CANDIDATES_KINDS,
  type Candidates,
  type Tops,
  checksAfterToken,
  checksAsParser,
  checksBeforeToken,
  checksFail,
  checksFailFor,
  checksFail_VecU8,
  checksIsStrict,
  checksLacks,
  checksOctalsInStrictCode,
  checksRedeclared,
  checksReport,
  checksSourceType,
  checksStrictMode,
  checksTokenAt,
  checksTokenSpan,
  checksUnexpected,
  checksUnexpectedCharacter,
  checksWhenReadTo,
} from "../espree.ts";
import { Stage, SyntaxError as LinterSyntaxSyntaxError } from "../index.ts";
import { privateNameAsOperand } from "../oxc.ts";
import { THRESHOLD } from "../oxc/names.ts";
import { USE_STRICT_BIT } from "../tables.ts";
import {
  Mode,
  Options,
  type Oxc,
  type SyntaxError as RegexValidatorSyntaxError,
  ThrownValidatorSyntaxError,
  validatePattern,
} from "../../../regex/validator.ts";
import { type File, groupedExpr } from "../../../runner.ts";
import { topLevelScope } from "../../../semantic/index.ts";
import { findName, mentionsBit } from "../../../source.ts";
import { Span } from "../../../span.ts";
import { PROTO_BIT } from "../../../tables.ts";
import { skipTrivia } from "../../../tokens/index.ts";
import { IdMap } from "../../../types/id-set.ts";
import { AncestorMemo } from "../../../utils/ancestor-memo.ts";
import { cowDeref2 } from "../../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../../model/core/util.ts";
import "../../../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../../model/std/collections/hash/set.ts";
import { atomIsNone } from "../../../../sema/atom.ts";
import { ParentKind } from "../../../../sema/bind/index.ts";
import {
  BinOp,
  Chain,
  DECLARATION_AS_BODY,
  DEFAULT_IN_OBJECT,
  DELETES_A_NAME,
  DIRECTIVE_IN_FUNCTION,
  DiagnosticKind,
  ExprKindTag as HirExprKindTag,
  ExprTag,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_EXPORT,
  FLAGS_REST,
  FnKind,
  MemberKind,
  type Modifier,
  ModifierKindTag,
  NEW_TARGET,
  NOTABLE_CLASS_MEMBER,
  ODD_ACCESSOR,
  ODD_DECLARATION,
  ODD_JUMP,
  ODD_LOOP_HEAD,
  ODD_PRIVATE_NAME,
  PatKindTag as HirPatKindTag,
  type PropKey,
  PropKeyKind,
  PropKind,
  SUSPENDS_IN_PARAMETERS,
  SUSPENDS_IN_STATIC_BLOCK,
  StmtKindTag as HirStmtKindTag,
  UnOp,
  VarKind,
  equalsModifierKind,
  equalsPropKey,
  exprIdIsSome,
} from "../../../../sema/hir.ts";

const STATIC_AND_INSTANCE: Bytes = letters("`. Static and instance elements cannot share the same private name.");

const STATEMENT_POSITIONS_TABLE: Lasting<StmtTag[]> = [StmtTag.Var, StmtTag.Fn, StmtTag.Class];

/** True if the string literal `source` contains a lone surrogate. In source text that can only be an escape. */
function hasLoneSurrogate(source: Bytes): boolean {
  let at: usize = 0;
  let isAfterHigh: boolean = false;
  for (;;) {
    if (at >= source.length) break;
    const byte = source[at];
    let unit: u32 | null = null;
    let len: usize = 1;
    if (byte === ch("\\")) {
      len = 2;
      const from = at + 1;
      if (from <= source.length && source.length - from >= 1 && source[from] === ch("u")) {
        const rest = cut(source, from + 1);
        let digits: Bytes | null;
        if (rest.length >= 1 && rest[0] === ch("{")) {
          const rest2 = cut(rest, 1);
          const index = indexOfCharUsize(rest2, ch("}"));
          digits = index !== null ? cut(rest2, 0, index) : null;
        } else {
          digits = 4 <= rest.length ? cut(rest, 0, 4) : null;
        }
        if (digits === null) return false;
        unit = isUtf8(digits) ? parseU32(latin1(digits), 16) : null;
        len = 2 + digits.length + (startsWithText(rest, "{") ? 2 : 0);
      }
    }
    const isLow = unit !== null && unit >= 56320 && unit <= 57343;
    if (isAfterHigh !== isLow) return true;
    isAfterHigh = unit !== null && unit >= 55296 && unit <= 56319;
    at += len;
  }
  return isAfterHigh;
}

export class Checks implements Value {
  constructor(
    readonly file: File,
    /** If set, used instead of the file's index of expressions by kind. */
    readonly candidates: Candidates | null,
    readonly tops: Inline<Pinned<Tops>>,
    /** The first error so far, and how far acorn has read when it throws it. */
    public first: [u32, Pinned<LinterSyntaxSyntaxError>] | null,
    /** All the errors. Only used for oxc, which continues after an error. */
    readonly all: Inline<Pinned<Records<LinterSyntaxSyntaxError>>>,
    /** acorn notices the error currently being checked only once it has read this far. */
    public noticed: u32,
    /** True if the tree is complete because the parser reported nothing. */
    readonly isWhole: boolean,
    /** Report only what Prettier rejects. See [`babel_rejection`]. */
    readonly isBabel: boolean,
    /** Report only what oxc rejects. See [`Checks::oxc_early_errors`]. */
    readonly isOxc: boolean,
    /**
     * For oxc: report only what its parser reports, and don't use the scopes. Set if TypeScript's parser has an error,
     * so the tree has holes, or if the file is being formatted.
     */
    public onlyParser: boolean,
    /** Set for oxfmt, which tells oxc's parser not to parse regular expressions. */
    public isOxfmt: boolean,
  ) {}

  earlyErrors(this: Pinned<Checks>): void {
    this.decorators();
    this.assignmentTargets();
    this.restElements();
    this.declarations();
    this.statementPositions();
    this.nestedModuleSyntax();
    this.deletedPrivateFields();
    this.metaProperties();
    this.regularExpressions();
    this.functions();
    this.checkYieldAwaitInDefaultParams(false);
    this.supers();
    this.privateNames();
    this.jumps();
    this.labels();
    this.classes();
    this.operators();
    this.dynamicImports();
    this.switchesAndThrows();
    this.awaits();
    this.arrows();
    this.objectLiterals();
    this.stringModuleNames();
    this.asyncBeforeOf();
    if (this.isBabel) {
      this.sequencesInJsx();
      this.decoratorsBeforeDefault();
    }
    if (this.isWhole) {
      this.exports();
    }
  }

  /**
   * The subset of [`Checks::early_errors`] that oxc is known to have, and to report for the same code. oxc supports
   * decorators, `accessor` and `import defer`, and it accepts a lot that acorn rejects.
   */
  oxcEarlyErrors(this: Pinned<Checks>): void {
    // With `only_parser`, skip the checks that only the semantic pass reports.
    const all = !this.onlyParser;
    const file = this.file;
    const kinds = file.bound.exprKinds;
    const counts = file.bound.exprKindCounts;
    const areCounted = kinds.length === file.hir.exprs.length;
    this.oxcParserEarlyErrors();
    if (!this.isOxfmt && !(areCounted && holdsFor(2 * ExprTag.Regex, at => at < counts.length && counts[at] === 0)))
      this.regularExpressions();
    if (all) {
      this.checkYieldAwaitInDefaultParams(true);
      this.awaitInStaticBlocks();
      this.jumps();
      this.labels();
    }
    // Almost no file has the syntax the remaining checks look for, and nothing in a declaration file runs. The
    // other `rare` bits belong to other checks.
    const bits = (255 & ~SUSPENDS_IN_PARAMETERS) | NEW_TARGET;
    const holds =
      !hasRareSyntax(file, bits) && (!all || (areCounted && holdsFor(2 * ExprTag.Super, at => at < counts.length && counts[at] === 0)));
    const hasNothingRare = holds && file.hir.diagnostics.length === 0 && !mentionsBit(file, PROTO_BIT);
    if (hasNothingRare || isDeclarationFile(file)) return;
    if (all) {
      checksStrictMode(this);
      checksOctalsInStrictCode(this);
      this.deletedPrivateFields();
      this.supers();
    }
    this.statementPositions();
    this.newTargets();
    this.functions();
    this.privateNames();
    this.classes();
    this.objectLiterals();
  }

  /** The ones that oxc's parser reports, as opposed to its semantic pass. */
  oxcParserEarlyErrors(this: Pinned<Checks>): void {
    "use inline";
    // TypeScript allows a declaration without an initializer (`declare const a`).
    if (this.file.isJs) {
      this.declarations();
    }
  }

  /** `parseModuleExportName`: an import or export name written as a string. */
  stringModuleNames(this: Pinned<Checks>): void {
    const file = this.file;
    if (!contains(file.hir.text, letters("\\u"))) return;
    const names = pinned(new Vec<Ident>(128));
    for (const it of body(file).each(StmtStmt)) {
      const kind = it.kind();
      switch (kind.kind) {
        case StmtStmtKindTag.Import: {
          const import_ = kind.value;
          for (const importSpec of import_.named().each(ImportSpec)) {
            names.push(importSpec.imported());
          }
          break;
        }
        case StmtStmtKindTag.ExportNamed: {
          const export_ = kind.value;
          for (const it of export_.items().each(ExportSpec)) {
            const all: Lasting<Ident[]> = [it.local(), it.exported()];
            for (const item of all) {
              names.push(item);
            }
          }
          break;
        }
        case StmtStmtKindTag.ExportStar: {
          const alias = kind.alias;
          if (alias !== null) names.push(alias);
          break;
        }
      }
    }
    for (const name of names.all()) {
      if (name.isString() && hasLoneSurrogate(slice(file, name.span())))
        checksFail(this, name.start, "An export name cannot include a lone surrogate.");
    }
  }

  /** `for (async of a)` is an error because it could be the start of `for (async of => {};;)`. */
  asyncBeforeOf(this: Pinned<Checks>): void {
    for (const item of this.file.stmtsOf(StmtTag.ForOf)) {
      const it = StmtStmt.fromRaw(this.file, item);
      const kind = it.kind();
      if (!(kind.kind === StmtStmtKindTag.ForOf && !kind.isAwait)) continue;
      const { left, expr } = kind;
      const leftKind = left.kind();
      if (leftKind.kind === StmtStmtKindTag.Expr) {
        const target = leftKind.value;
        if (target.kind().kind === ExprExprKindTag.Ident && !target.isParenthesized()) {
          if (isText(checksTokenAt(this, target.span().start), "async")) {
            const message = "The left-hand side of a for-of loop may not be 'async'.";
            if (this.isBabel) {
              checksFail(this, target.span().start, message);
            } else {
              // acorn expects the `=>`.
              checksUnexpected(this, expr.outerSpan().start);
            }
          }
        }
      }
    }
  }

  /** `<a>{b, c}</a>`, `<a b={c, d} />`, `<a {...b, c} />`. acorn-jsx accepts these. */
  sequencesInJsx(this: Pinned<Checks>): void {
    const file = this.file;
    const message = "Sequence expressions cannot be directly nested inside JSX";
    const all = file.hir.jsxExpressions;
    for (const [id] of all) {
      const it = AstExprExpr.fromRaw(file, id);
      const kind = it.kind();
      if (kind.kind === ExprExprKindTag.Binary && kind.op === BinOp.Comma && !it.isParenthesized())
        checksFail(this, it.span().start, message);
    }
    if (file.hir.jsx.length === 0) return;
    const props = file.hir.props;
    for (let i = 0; i < props.length; i++) {
      const raw = props[i];
      const prop = AstDeclProp.fromRaw(file, i >>> 0);
      if (raw.kind === PropKind.Spread && prop.isJsxAttribute()) {
        const it = prop.value();
        if (it !== null) {
          const kind = it.kind();
          const expr = kind.kind === ExprExprKindTag.Binary && kind.op === BinOp.Comma && !it.isParenthesized() ? it : null;
          if (expr !== null) {
            checksFail(this, expr.span().start, message);
          }
        }
      }
    }
  }

  /** `export @a default class {}` */
  decoratorsBeforeDefault(this: Pinned<Checks>): void {
    for (const it of body(this.file).each(StmtStmt)) {
      const kind = it.kind();
      let export_: u32 | null;
      if (kind.kind === StmtStmtKindTag.ExportDefault) {
        export_ = it.span().start;
      } else if (it.isDefaultExport()) {
        const exportSpan = it.exportSpan();
        export_ = exportSpan !== null ? exportSpan.start : null;
      } else {
        export_ = null;
      }
      const export2 = export_ !== null ? (isText(checksTokenAt(this, export_), "export") ? export_ : null) : null;
      if (export2 !== null) {
        if (startsWithText(checksTokenAt(this, checksAfterToken(this, export2)), "@")) {
          const message = "Leading decorators must be attached to a class declaration";
          checksFail(this, export2, message);
        }
      }
    }
  }

  nextIs(this: Pinned<Checks>, after: u32, byte: u8): u32 | null {
    const at = skipTrivia(this.file.hir.text, after);
    return at < this.file.hir.text.length && this.file.hir.text[at] === byte ? at : null;
  }

  /** acorn doesn't support decorators. */
  decorators(this: Pinned<Checks>): void {
    const all = this.file.hir.modifiers;
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of all) {
      if (item.kind.kind !== ModifierKindTag.Decorator) continue;
      const key = item.pos;
      if (top === null || orderOf(key, top) < 0) {
        best = item.pos;
        top = key;
      }
    }
    if (best !== null) {
      checksUnexpectedCharacter(this, best);
    }
  }

  assignmentTargets(this: Pinned<Checks>): void {
    // Fast path: almost every target is an identifier or a member access, which is always valid.
    const { file, file: file2 } = this;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Assign) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file2.exprsOf(ExprTag.Assign) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Assign) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file2, id);
      } else {
        it = AstExprExpr.fromRaw(file2, found[i - all.length][1]);
      }
      const assign = it.asAssign();
      if (assign === null) continue;
      const [op, target] = assign;
      // A default inside a pattern is checked together with the pattern.
      const tag = target.tag();
      if (
        tag === ExprTag.Ident ||
        ((tag === ExprTag.Dot || tag === ExprTag.Index) && target.chain() === Chain.No) ||
        it.isAssignmentTarget()
      )
        continue;
      checksWhenReadTo(this, target.outerSpan().end, checks => {
        if (checks.isBabel && target.isInOptionalChain()) return;
        if (op === null) {
          checks.toAssignable(target, 0);
          // `a?.b = c` is a proposal that Prettier has Babel accept.
          return;
        }
        checks.checkSimpleTarget(target);
      });
    }
    const file3 = this.file;
    const candidates3 = this.candidates;
    const candidates4 = candidates3 !== null && CANDIDATES_KINDS.includes(ExprTag.Unary) ? candidates3 : null;
    const all2: Lasting<u32[]> = candidates4 === null ? file3.exprsOf(ExprTag.Unary) : [];
    const found2: Lasting<[u8, u32][]> = candidates4 !== null ? candidates4.withKind(ExprTag.Unary) : [];
    const end2 = all2.length + found2.length;
    for (let i = 0; i < end2; i++) {
      let it: AstExprExpr;
      if (i < all2.length) {
        const id = all2[i];
        it = groupedExpr(file3, id);
      } else {
        it = AstExprExpr.fromRaw(file3, found2[i - all2.length][1]);
      }
      const unary = it.asUnary();
      if (
        unary !== null &&
        (unary[0] === UnOp.PreInc || unary[0] === UnOp.PreDec || unary[0] === UnOp.PostInc || unary[0] === UnOp.PostDec)
      ) {
        const operand = unary[1];
        const tag = operand.tag();
        if (!(tag === ExprTag.Ident || ((tag === ExprTag.Dot || tag === ExprTag.Index) && operand.chain() === Chain.No))) {
          checksWhenReadTo(this, operand.outerSpan().end, checks => {
            checks.checkSimpleTarget(operand);
          });
        }
      }
    }
    const stmtTags: Lasting<StmtTag[]> = [StmtTag.ForIn, StmtTag.ForOf];
    for (const tag of stmtTags) {
      for (const item of file.stmtsOf(tag)) {
        const it = StmtStmt.fromRaw(file, item);
        const kind = it.kind();
        if (!(kind.kind === StmtStmtKindTag.ForIn || kind.kind === StmtStmtKindTag.ForOf)) continue;
        const kind2 = kind.left.kind();
        if (kind2.kind === StmtStmtKindTag.Expr) {
          const target = kind2.value;
          checksWhenReadTo(this, target.outerSpan().end, checks => {
            checks.toAssignable(target, 0);
          });
        }
      }
    }
  }

  /** `checkLValSimple` */
  checkSimpleTarget(this: Pinned<Checks>, target: AstExprExpr): void {
    const start = target.span().start;
    const kind = target.kind();
    if (kind.kind === ExprExprKindTag.Ident) return;
    if ((kind.kind === ExprExprKindTag.Dot || kind.kind === ExprExprKindTag.Index) && !target.isInOptionalChain()) return;
    if (target.isInOptionalChain()) {
      checksFail(this, start, "Optional chaining cannot appear in left-hand side");
      return;
    }
    checksFail(this, start, "Assigning to rvalue");
  }

  /** `toAssignable` */
  toAssignable(this: Pinned<Checks>, target: AstExprExpr, depth: u32): void {
    if (!isSafeToRecurse(init())) return;
    const kind = target.kind();
    const isSimple = kind.kind === ExprExprKindTag.Ident || kind.kind === ExprExprKindTag.Dot || kind.kind === ExprExprKindTag.Index;
    const targetKind = target.kind();
    switch (targetKind.kind) {
      case ExprExprKindTag.Object:
      case ExprExprKindTag.Array:
        if (target.isParenthesized()) {
          // `parenthesizedAssign`: a pattern can't be parenthesized, and inside a pattern only an identifier or a
          // member access can be.
          checksFail(this, target.outerSpan().start, "Assigning to rvalue");
          return;
        }
        break;
    }
    if (depth > 0 && !isSimple && target.isParenthesized()) {
      checksFail(this, target.outerSpan().start, "Assigning to rvalue");
      return;
    }
    switch (targetKind.kind) {
      case ExprExprKindTag.Assign: {
        if (depth === 0) {
          // A default is only allowed inside a pattern.
          checksFail(this, target.span().start, "Assigning to rvalue");
          return;
        }
        const op = targetKind.op !== 255 ? (targetKind.op as BinOp) : null;
        const left = targetKind.target;
        if (op !== null) checksFail(this, left.span().end, "Only '=' operator can be used for specifying default value.");
        this.toAssignable(left, (depth + 1) >>> 0);
        return;
      }
      case ExprExprKindTag.Object: {
        const props = targetKind.value;
        for (const prop of props.each(AstDeclProp)) {
          const value = prop.value();
          if (value === null) continue;
          switch (prop.kind()) {
            case PropKind.Getter:
            case PropKind.Setter: {
              const propKey = prop.key();
              const key = propKey !== null ? propKey.span(this.file).start : prop.span().start;
              checksFail(this, key, "Object pattern can't contain getter or setter");
              break;
            }
            case PropKind.Method: {
              const func = prop.func();
              const function_ = func !== null ? func.spanFromParams().start : value.span().start;
              checksFail(this, function_, "Assigning to rvalue");
              break;
            }
            case PropKind.Spread: {
              this.toAssignable(value, (depth + 1) >>> 0);
              const kind = value.kind();
              if (kind.kind === ExprExprKindTag.Object || kind.kind === ExprExprKindTag.Array)
                checksFail(this, value.span().start, "Unexpected token");
              // Babel recovers from this comma in a pattern that it first parsed as an expression.
              if (!this.isBabel) this.commaAfterRest(value.outerSpan().end);
              break;
            }
            default:
              this.toAssignable(value, (depth + 1) >>> 0);
              break;
          }
        }
        return;
      }
      case ExprExprKindTag.Array: {
        const elements = targetKind.value;
        for (const element of elements.each(AstExprExpr)) {
          if (element.isMissing()) continue;
          this.toAssignable(element, (depth + 1) >>> 0);
        }
        return;
      }
      case ExprExprKindTag.Spread: {
        const argument = targetKind.value;
        this.toAssignable(argument, (depth + 1) >>> 0);
        if (argument.kind().kind === ExprExprKindTag.Assign)
          checksFail(this, argument.span().start, "Rest elements cannot have a default value");
        if (!this.isBabel) {
          this.commaAfterRest(target.outerSpan().end);
          return;
        }
        return;
      }
    }
    this.checkSimpleTarget(target);
  }

  commaAfterRest(this: Pinned<Checks>, end: u32): void {
    const comma = this.nextIs(end, ch(","));
    if (comma !== null) {
      // Babel recovers from a trailing comma.
      const at = checksAfterToken(this, comma);
      const next = at < this.file.hir.text.length ? this.file.hir.text[at] : null;
      if (!this.isBabel || !(next !== null && (next === 93 || next === 125 || next === 41))) {
        checksFail(this, comma, "Comma is not permitted after the rest element");
      }
    }
  }

  /** `...a` in a binding pattern and as a parameter. */
  restElements(this: Pinned<Checks>): void {
    const file = this.file;
    const functions = pinned(AncestorMemo.default<Func>());
    const parameters = pinned(AncestorMemo.default<boolean>());
    const all = file.hir.patElems;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      if (!raw.isRest) continue;
      const it = AstPatPatElem.fromRaw(file, i >>> 0);
      const pat = it.pat();
      if (!(pat !== null && patInTree(file, pat.id) !== null)) continue;
      // acorn first parses an arrow function's parameters as an expression.
      const func = functions.find({ kind: NodeKind.Pat, value: pat }, (given: Node, parent: Node): Func | null => nodeAsFunc(parent));
      const arrow = func !== null && func.kind() === FnKind.Arrow ? func : null;
      const isParameter =
        parameters.find({ kind: NodeKind.Pat, value: pat }, (given: Node, parent: Node): boolean | null => {
          if (parent.kind === NodeKind.Param) return true;
          if (parent.kind === NodeKind.Func) return false;
          return null;
        }) === true;
      const arrow2 = arrow !== null ? (isParameter && it.default() !== null ? arrow : null) : null;
      if (arrow2 !== null) {
        const arrowSpan = arrow2.arrowSpan();
        const noticed = arrowSpan !== null ? arrowSpan.start : raw.end;
        checksWhenReadTo(this, noticed, checks => {
          checksFail(checks, pat.span().start, "Rest elements cannot have a default value");
        });
      } else if (!(arrow2 === null && this.isBabel && isParameter && arrow !== null)) {
        // Babel recovers from `...` errors in an arrow function's parameters.
        const default_ = it.default();
        const end = raw.end;
        if (default_ !== null) {
          const equals = checksBeforeToken(this, default_.outerSpan().start);
          if (this.isBabel) {
            checksFail(this, equals, "Rest elements cannot have a default value");
          } else {
            checksUnexpected(this, equals);
          }
        }
        this.commaAfterRest(end);
      }
    }
    const patProps = file.hir.patProps;
    for (let i = 0; i < patProps.length; i++) {
      const raw = patProps[i];
      if (!raw.isRest) continue;
      const it = AstPatPatProp.fromRaw(file, i >>> 0);
      if (patInTree(file, it.value().id) === null) continue;
      // Only an identifier can follow `...` in an object pattern.
      if (it.value().kind().kind !== PatPatKindTag.Ident) checksUnexpected(this, it.value().span().start);
      const default_ = it.default();
      const end = raw.end;
      if (default_ !== null) {
        const equals = checksBeforeToken(this, default_.outerSpan().start);
        if (this.isBabel) {
          checksFail(this, equals, "Rest elements cannot have a default value");
        } else {
          checksUnexpected(this, equals);
        }
      }
      this.commaAfterRest(end);
    }
    const params = file.hir.params;
    for (let i = 0; i < params.length; i++) {
      if ((params[i].flags & FLAGS_REST) === 0) continue;
      const it = AstDeclParam.fromRaw(file, i >>> 0);
      if (it.isInTree()) {
        const default_ = it.default();
        const end = it.span().end;
        if (default_ !== null) {
          const equals = checksBeforeToken(this, default_.outerSpan().start);
          if (this.isBabel) {
            checksFail(this, equals, "Rest elements cannot have a default value");
          } else {
            checksUnexpected(this, equals);
          }
        }
        this.commaAfterRest(end);
      }
    }
  }

  /** `parseVar`, `parseForStatement` */
  declarations(this: Pinned<Checks>): void {
    if (checksLacks(this, ODD_DECLARATION | ODD_LOOP_HEAD)) return;
    const file = this.file;
    const { hir, bound } = this.file;
    const all = hir.varDecls;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      // For oxc see `declarations_without_initializer`.
      if (this.isOxc || exprIdIsSome(raw.init)) continue;
      if (raw.kind === VarKind.Let) {
        const at = raw.pat;
        const patKind = at < hir.pats.length ? hir.pats[at].kind : null;
        if (!(patKind !== null && (patKind.kind === HirPatKindTag.Object || patKind.kind === HirPatKindTag.Array))) continue;
      }
      if (raw.kind === VarKind.Var) {
        const at = raw.pat;
        const patKind = at < hir.pats.length ? hir.pats[at].kind : null;
        if (!(patKind !== null && (patKind.kind === HirPatKindTag.Object || patKind.kind === HirPatKindTag.Array))) continue;
      }
      const list = i < bound.varStmt.length ? StmtStmt.some(file, bound.varStmt[i]) : null;
      if (list === null) continue;
      // Skip a `catch` parameter and the declaration in a `for`-`in` or `for`-`of` head.
      const parent = list.parent();
      let isInLoopHead: boolean;
      if (parent.kind === NodeKind.Stmt) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === StmtStmtKindTag.ForIn || kind.kind === StmtStmtKindTag.ForOf) {
          isInLoopHead = kind.left.eq(list);
        } else {
          isInLoopHead = false;
        }
      } else {
        isInLoopHead = false;
      }
      if (list.kind().kind !== StmtStmtKindTag.Var || isInLoopHead || isInJsdoc(file, raw.loc.end)) continue;
      switch (raw.kind) {
        case VarKind.Const:
          checksUnexpected(this, raw.loc.end);
          break;
        case VarKind.Using:
          checksFail(this, raw.loc.end, "Missing initializer in using declaration");
          break;
        case VarKind.AwaitUsing:
          checksFail(this, raw.loc.end, "Missing initializer in await using declaration");
          break;
        default:
          checksFail(this, raw.loc.end, "Complex binding patterns require an initialization value");
      }
    }
    for (const item of file.stmtsOf(StmtTag.Var)) {
      const it = StmtStmt.fromRaw(file, item);
      const list = it.asVar();
      if (list === null) continue;
      // For oxc see `declaration_list`, here and below.
      if (list.isEmpty(AstStmtVarDecl) && !this.isOxc) checksUnexpected(this, checksAfterToken(this, it.span().start));
      const varDecl = list.first(AstStmtVarDecl);
      const varKind = varDecl !== null ? varDecl.varKind() : null;
      if (varKind !== null && (varKind === VarKind.Using || varKind === VarKind.AwaitUsing)) this.usingDeclaration(it);
    }
    const stmtTags: Lasting<StmtTag[]> = [StmtTag.ForIn, StmtTag.ForOf];
    for (const tag of stmtTags) {
      for (const item of file.stmtsOf(tag)) {
        const it = StmtStmt.fromRaw(file, item);
        const kind = it.kind();
        if (!(kind.kind === StmtStmtKindTag.ForIn || kind.kind === StmtStmtKindTag.ForOf)) continue;
        const left = kind.left;
        const leftKind = left.kind();
        if (leftKind.kind !== StmtStmtKindTag.Var) continue;
        const list = leftKind.value;
        const first = list.first(AstStmtVarDecl);
        const len = list.getLen(AstStmtVarDecl);
        if (!(first !== null && len === 1)) {
          // acorn parses it as the head of a plain `for` and expects a `;`.
          if (!this.isOxc) checksUnexpected(this, left.span().end);
          continue;
        }
        // Allowed again since ES2017.
        const holds =
          tag === StmtTag.ForIn &&
          file.language.ecmaVersion >= 2017 &&
          first.varKind() === VarKind.Var &&
          first.pat().kind().kind === PatPatKindTag.Ident;
        const isAllowed = holds && !checksIsStrict(this, { kind: NodeKind.Stmt, value: it });
        if (first.init() !== null && !isAllowed) {
          const name = tag === StmtTag.ForIn ? "for-in" : "for-of";
          const message: string = [name, " loop variable declaration may not have an initializer"].join("");
          const stage = tag === StmtTag.ForIn && first.varKind() !== VarKind.Var ? Stage.Parser : Stage.Semantic;
          if (this.isOxc) {
            checksReport(this, LinterSyntaxSyntaxError.oxcError(left.span(), message).stage(stage));
          } else {
            checksWhenReadTo(this, left.span().end, checks => {
              checksFail(checks, left.span().start, message);
            });
          }
        }
      }
    }
  }

  /** `allowUsing`, and the rule that `using` can only declare identifiers. */
  usingDeclaration(this: Pinned<Checks>, it: StmtStmt): void {
    const file = this.file;
    const start = it.span().start;
    const isAtTopOfScript = it.parent().kind === NodeKind.File && file.language.sourceType === SourceType.Script;
    if (isAtTopOfScript || it.parent().kind === NodeKind.Case) {
      const message = "Using declaration cannot appear in the top level when source type is `script` or in the bare case statement";
      checksFail(this, start, message);
    }
    const parent = it.parent();
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtStmtKindTag.ForIn && kind.left.eq(it))
        checksFail(this, skipTrivia(file.hir.text, it.span().end), "Using declaration is not allowed in for-in loops");
    }
    const kind = it.kind();
    if (kind.kind !== StmtStmtKindTag.Var) return;
    for (const varDecl of kind.value.each(AstStmtVarDecl)) {
      const it = varDecl.pat();
      if (it.kind().kind === PatPatKindTag.Ident) continue;
      if (this.isBabel) {
        checksFail(this, it.span().start, "Using declaration cannot have destructuring patterns");
      } else {
        checksUnexpected(this, it.span().start);
      }
    }
  }

  /** `parseStatement` with a `context`: declarations that can't be the body of an `if`, a loop, a `with` or a label. */
  statementPositions(this: Pinned<Checks>): void {
    const file = this.file;
    if (checksLacks(this, DECLARATION_AS_BODY)) return;
    for (const tag of STATEMENT_POSITIONS_TABLE) {
      for (const item of file.stmtsOf(tag)) {
        const it = StmtStmt.fromRaw(file, item);
        const parent2 = it.parent();
        if (parent2.kind !== NodeKind.Stmt) continue;
        const parent = parent2.value;
        const kind = parent.kind();
        let isBody: boolean;
        switch (kind.kind) {
          case StmtStmtKindTag.If: {
            const yes = kind.yes;
            const no = kind.no;
            isBody = yes.eq(it) || (no !== null && no.eq(it));
            break;
          }
          case StmtStmtKindTag.For:
            isBody = kind.body.eq(it);
            break;
          case StmtStmtKindTag.ForIn:
            isBody = kind.body.eq(it);
            break;
          case StmtStmtKindTag.ForOf:
            isBody = kind.body.eq(it);
            break;
          case StmtStmtKindTag.While:
            isBody = kind.body.eq(it);
            break;
          case StmtStmtKindTag.DoWhile:
            isBody = kind.body.eq(it);
            break;
          case StmtStmtKindTag.With:
            isBody = kind.body.eq(it);
            break;
          case StmtStmtKindTag.Labeled:
            isBody = kind.body.eq(it);
            break;
          default:
            isBody = false;
        }
        if (isBody) this.declarationAsBody(it, parent);
      }
    }
  }

  declarationAsBody(this: Pinned<Checks>, it: StmtStmt, parent: StmtStmt): void {
    const start = it.span().start;
    const kind = it.kind();
    let isLexical: boolean;
    if (kind.kind === StmtStmtKindTag.Var) {
      const varDecl = kind.value.first(AstStmtVarDecl);
      const varKind = varDecl !== null ? varDecl.varKind() : null;
      if (varKind !== null && (varKind === VarKind.Let || varKind === VarKind.Const)) {
        isLexical = true;
      } else {
        isLexical = false;
      }
    } else if (kind.kind === StmtStmtKindTag.Class) {
      isLexical = true;
    } else {
      isLexical = false;
    }
    if (this.isBabel && isLexical) {
      const message = "Lexical declaration cannot appear in a single-statement context";
      checksFail(this, start, message);
      return;
    }
    if (this.isBabel) {
      // Babel's other errors for misplaced functions apply only in strict mode or only in sloppy mode.
      const kind = it.kind();
      if (kind.kind === StmtStmtKindTag.Fn && kind.value.isAsync()) {
        const message = "Async functions can only be declared at the top level or inside a block";
        checksFail(this, start, message);
      }
      return;
    }
    const kind2 = it.kind();
    switch (kind2.kind) {
      case StmtStmtKindTag.Var: {
        const varDecl = kind2.value.first(AstStmtVarDecl);
        const varKind = varDecl !== null ? varDecl.varKind() : null;
        if ((varKind !== null && varKind === VarKind.Var) || varKind === null) return;
        if (varKind !== null && varKind === VarKind.Let) {
          // `let` is an identifier there, unless a `[` follows.
          const next = checksAfterToken(this, start);
          const between = slice(this.file, Span.new(start, next));
          const token = checksTokenAt(this, next);
          if (token.length === 1 && token[0] === ch("[")) {
            this.lexicalAsBody(it);
            // A semicolon is inserted after `let`. TypeScript's parser parses a declaration instead.
            return;
          }
          if (containsJsLineBreak(between)) return;
          if (this.isOxc) {
            const after = (start + ("let".length >>> 0)) >>> 0;
            checksReport(this, LinterSyntaxSyntaxError.semicolonAfter(after));
            return;
          }
          checksUnexpected(this, next);
          return;
        }
        if (varKind !== null && varKind === VarKind.Const) {
          this.lexicalAsBody(it);
          return;
        }
        if (varKind !== null && this.isOxc) {
          this.lexicalAsBody(it);
          return;
        }
        checksFail(this, start, "Using declaration is not allowed in single-statement positions");
        return;
      }
      case StmtStmtKindTag.Class: {
        const class_ = kind2.value;
        if (this.isOxc) {
          const head = Span.new(start, class_.bodySpan().start);
          checksReport(
            this,
            LinterSyntaxSyntaxError.oxcError(head, "Invalid class declaration")
              .help_2("Classes can only be declared at top level or inside a block")
              .stage(Stage.Parser),
          );
          return;
        }
        checksUnexpected(this, start);
        return;
      }
      case StmtStmtKindTag.Fn: {
        const func = kind2.value;
        if (this.isOxc && (func.isAsync() || func.isGenerator())) {
          const closeParen = func.closeParen();
          const end = closeParen !== null ? (closeParen + 1) >>> 0 : start;
          const message = func.isAsync()
            ? "Async functions can only be declared at the top level or inside a block"
            : "Generators can only be declared at the top level or inside a block";
          const head = Span.new(start, end);
          checksReport(this, LinterSyntaxSyntaxError.oxcError(head, message).stage(Stage.Parser));
          return;
        }
        const func2 = kind2.value;
        // Sloppy mode allows a function after `if (a)`, and after a label that isn't itself such a body.
        let isAllowed2: boolean = !func2.isAsync() && !checksIsStrict(this, { kind: NodeKind.Stmt, value: parent });
        if (isAllowed2) {
          const kind = parent.kind();
          if (kind.kind === StmtStmtKindTag.If) {
            isAllowed2 = true;
          } else if (kind.kind === StmtStmtKindTag.Labeled) {
            let outer = parent;
            for (;;) {
              const parent = outer.parent();
              if (parent.kind === NodeKind.Stmt && parent.value.kind().kind === StmtStmtKindTag.Labeled) {
                outer = parent.value;
              } else {
                if (parent.kind === NodeKind.Stmt) {
                  const kind = parent.value.kind();
                  if (kind.kind === StmtStmtKindTag.Block || kind.kind === StmtStmtKindTag.Switch) {
                    isAllowed2 = true;
                  } else {
                    isAllowed2 = false;
                  }
                  break;
                }
                isAllowed2 = true;
                break;
              }
            }
          } else {
            isAllowed2 = false;
          }
        }
        if (!isAllowed2 && this.isOxc) {
          const strict = checksIsStrict(this, { kind: NodeKind.Stmt, value: parent });
          const help = strict
            ? "In strict mode code, functions can only be declared at top level or inside a block"
            : "In non-strict mode code, functions can only be declared at top level, inside a block, or as the body of an if statement";
          checksReport(this, LinterSyntaxSyntaxError.oxcError(it.span(), "Invalid function declaration").help_2(help));
          return;
        }
        if (!isAllowed2) {
          checksUnexpected(this, start);
          return;
        }
        if (func2.isGenerator()) {
          checksUnexpected(this, checksAfterToken(this, start));
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  /** `let [a] = b`, `const a = 1` or `using a = b` as a body. */
  lexicalAsBody(this: Pinned<Checks>, it: StmtStmt): void {
    if (!this.isOxc) {
      checksUnexpected(this, it.span().start);
      return;
    }
    const message =
      (it.flags() & FLAGS_AMBIENT) !== 0
        ? "Declaration cannot appear in a single-statement context"
        : "Lexical declaration cannot appear in a single-statement context";
    checksReport(
      this,
      LinterSyntaxSyntaxError.oxcError(it.span(), message).help_2("Wrap this declaration in a block statement").stage(Stage.Parser),
    );
  }

  nestedModuleSyntax(this: Pinned<Checks>): void {
    const { hir, bound } = this.file;
    const all = hir.stmts;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      const kind = raw.kind;
      let isModuleSyntax2: boolean =
        kind.kind === HirStmtKindTag.Import ||
        kind.kind === HirStmtKindTag.ExportNamed ||
        kind.kind === HirStmtKindTag.ExportStar ||
        kind.kind === HirStmtKindTag.ExportDefault;
      if (!isModuleSyntax2) {
        const [from, to]: [usize, usize] = hir.stmtModifiers(i >>> 0).range();
        const modifiers: Lasting<Modifier[]> = from <= to && to <= hir.modifiers.length ? subarray(hir.modifiers, from, to) : [];
        isModuleSyntax2 = modifiers.some(x => equalsModifierKind(x.kind, { kind: ModifierKindTag.Keyword, value: FLAGS_EXPORT }));
      }
      const parentOfStmt = bound.parentOfStmt(i >>> 0);
      const isNested = !(parentOfStmt.kind === ParentKind.None || parentOfStmt.kind === ParentKind.File);
      if (isModuleSyntax2 && isNested && !isInJsdoc(this.file, raw.start))
        checksFail(this, raw.start, "'import' and 'export' may only appear at the top level");
    }
  }

  /** `isPrivateFieldAccess` */
  deletedPrivateFields(this: Pinned<Checks>): void {
    if (checksLacks(this, DELETES_A_NAME)) return;
    const file = this.file;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Unary) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file.exprsOf(ExprTag.Unary) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Unary) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let expr: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        expr = groupedExpr(file, id);
      } else {
        expr = AstExprExpr.fromRaw(file, found[i - all.length][1]);
      }
      const it = expr;
      const kind = it.kind();
      if (!(kind.kind === ExprExprKindTag.Unary && kind.op === UnOp.Delete)) continue;
      const operand = kind.operand;
      // Babel doesn't look inside parentheses, because Prettier has it keep them as nodes.
      const operandKind = operand.kind();
      if (
        operandKind.kind === ExprExprKindTag.Dot &&
        startsWithText(operandKind.name.bytes(), "#") &&
        !(this.isBabel && operand.isParenthesized())
      ) {
        const isOxc = this.isOxc;
        const kind = operand.kind();
        if (isOxc && kind.kind === ExprExprKindTag.Dot) {
          const name = kind.name;
          const raw = operand.tryRaw();
          const exprKind = raw !== null ? raw.kind : null;
          const isChained = exprKind !== null && exprKind.kind === HirExprKindTag.Dot && exprKind.chain !== Chain.No;
          const label = isChained ? name.span() : operand.span();
          const message = "The operand of a 'delete' operator cannot be a private identifier.";
          checksReport(this, LinterSyntaxSyntaxError.oxcError(label, message));
          continue;
        }
        checksWhenReadTo(this, it.span().end, checks => {
          checksFail(checks, it.span().start, "Private fields can not be deleted");
        });
      }
    }
  }

  /** `import.meta` and `new.target` are the only meta properties acorn supports. */
  metaProperties(this: Pinned<Checks>): void {
    const file = this.file;
    const importMessage = "The only valid meta property for import is 'import.meta'";
    const newMessage = "The only valid meta property for new is 'new.target'";
    const file2 = this.file;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.ImportCall) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file2.exprsOf(ExprTag.ImportCall) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.ImportCall) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file2, id);
      } else {
        it = AstExprExpr.fromRaw(file2, found[i - all.length][1]);
      }
      const name = checksAfterToken(this, checksAfterToken(this, it.span().start));
      // Prettier enables these proposals in Babel, which accepts them only as the proposals spell them.
      let isRejected: boolean;
      if (this.isBabel) {
        isRejected = it.importCallPhase() !== null;
        if (isRejected) {
          const token = checksTokenAt(this, name);
          isRejected = !(isText(token, "defer") || isText(token, "source"));
        }
      } else {
        isRejected = it.isDeferredImportCall();
      }
      if (isRejected) checksFail(this, name, importMessage);
    }
    // In `import defer * as a from "a"`, acorn reads `defer` as the default import's name.
    for (const raw of file.hir.imports) {
      if (!raw.isDeferred) continue;
      if (!this.isBabel) {
        checksUnexpected(this, checksAfterToken(this, raw.clauseStart));
        continue;
      }
      // `import defer * as a from "a"`, `import source a from "a"`
      const hasDefault = !atomIsNone(raw.default_);
      const hasNamespace = !atomIsNone(raw.namespace);
      const isValid = isText(checksTokenAt(this, raw.clauseStart), "source") ? hasDefault && !hasNamespace : hasNamespace && !hasDefault;
      if (!isValid || raw.hasNamedImports) checksFail(this, raw.clauseStart, "Only `import defer * as x` is valid");
    }
    for (const diagnostic of file.hir.diagnostics) {
      if (diagnostic.kind !== DiagnosticKind.Grammar) continue;
      // acorn reports these at the name.
      let name: u32;
      if (diagnostic.code === 17012 || diagnostic.code === 18061) {
        name = diagnostic.start;
      } else if (diagnostic.code === 1005 && diagnostic.args.length > 0 && isText(diagnostic.args[0], "(")) {
        name = checksBeforeToken(this, diagnostic.start);
      } else {
        continue;
      }
      const keyword = checksBeforeToken(this, checksBeforeToken(this, name));
      // The parser compares the raw text, so an escaped `meta` fails. The diagnostic's argument is the decoded
      // name.
      const isMeta = diagnostic.code === 17012 && diagnostic.args.length > 0 && isText(diagnostic.args[0], "meta");
      const token = checksTokenAt(this, keyword);
      if (isText(token, "import") && isMeta && !this.isBabel) {
        checksFail(this, keyword, "'import.meta' must not contain escaped characters");
      } else if (isText(token, "import")) {
        checksFail(this, name, importMessage);
      } else if (isText(token, "new")) {
        checksFail(this, name, newMessage);
      }
    }
    this.newTargets();
  }

  newTargets(this: Pinned<Checks>): void {
    const file = this.file;
    if (checksLacks(this, NEW_TARGET)) return;
    const newMessage = "The only valid meta property for new is 'new.target'";
    const file2 = this.file;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.NewTarget) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file2.exprsOf(ExprTag.NewTarget) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.NewTarget) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file2, id);
      } else {
        it = AstExprExpr.fromRaw(file2, found[i - all.length][1]);
      }
      // acorn has three checks for a `new.target` and throws at the first that fails, whatever their offsets.
      const name = checksAfterToken(this, checksAfterToken(this, it.span().start));
      const raw = it.tryRaw();
      const exprKind = raw !== null ? raw.kind : null;
      const isTarget =
        exprKind !== null && exprKind.kind === HirExprKindTag.NewTarget && isText(astName(file, exprKind.value).bytes(), "target");
      if (!isTarget && this.isOxc) {
        const message = "The only valid meta property for new is new.target";
        checksReport(this, LinterSyntaxSyntaxError.oxcError(it.span(), message).stage(Stage.Fatal));
        continue;
      }
      if (!isTarget || (this.isBabel && !isText(checksTokenAt(this, name), "target"))) {
        checksFail(this, name, newMessage);
        continue;
      }
      if (!isText(checksTokenAt(this, name), "target") && this.isOxc) {
        const message = "Keywords cannot contain escape characters";
        const name2 = checksTokenSpan(this, name);
        checksReport(this, LinterSyntaxSyntaxError.oxcError(name2, message).stage(Stage.Parser));
        continue;
      }
      if (!isText(checksTokenAt(this, name), "target")) {
        checksFail(this, it.span().start, "'new.target' must not contain escaped characters");
        continue;
      }
      // `allowNewDotTarget`: in a non-arrow function, a field initializer or a static block.
      const isAllowed = Checks.thisScope(this.tops, { kind: NodeKind.Expr, value: it }) !== null;
      // The top level of a CommonJS file is a function.
      if (!isAllowed && checksSourceType(this) !== SourceType.CommonJs && this.isOxc) {
        const help = "new.target is only allowed in constructors, functions, and class field initializers";
        checksReport(
          this,
          LinterSyntaxSyntaxError.oxcError(it.span(), "Unexpected new.target expression").help_2(help).stage(Stage.Parser),
        );
      } else if (!isAllowed && checksSourceType(this) !== SourceType.CommonJs) {
        checksFail(this, it.span().start, "'new.target' can only be used in functions and class static block");
      }
    }
  }

  /** `validateRegExpFlags`, `validateRegExpPattern` */
  regularExpressions(this: Pinned<Checks>): void {
    const file = this.file;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Regex) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file.exprsOf(ExprTag.Regex) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Regex) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file, id);
      } else {
        it = AstExprExpr.fromRaw(file, found[i - all.length][1]);
      }
      const kind = it.kind();
      if (kind.kind !== ExprExprKindTag.Regex) continue;
      const literal = kind.value;
      const pattern = literal.pattern();
      const flags = literal.flags();
      const at = (it.span().start + 1) >>> 0;
      if (this.isOxc) {
        this.oxcRegularExpressionErrors(it.span(), pattern, flags);
        continue;
      }
      if (!flags.every(x => containsChar(letters("dgimsuvy"), x))) {
        checksFail(this, at, "Invalid regular expression flag");
      } else if (
        anyFrom(0, flags.length, i2 => {
          const flag = flags[i2];
          const from = i2 + 1;
          return anyFrom(from, flags.length, i3 => flags[i3] === flag);
        })
      ) {
        checksFail(this, at, "Duplicate regular expression flag");
      } else if (containsChar(flags, ch("u")) && containsChar(flags, ch("v"))) {
        checksFail(this, at, "Invalid regular expression flag");
      } else {
        const result = failureOf(
          () => validatePattern(pattern, Mode.fromFlags(flags), Options.default(), new ValidatorIgnoreAsHandler()),
          ThrownValidatorSyntaxError,
        );
        if (result instanceof ThrownValidatorSyntaxError) {
          // regexpp words these differently from acorn.
          const reason2 = result.error.getReason();
          const reason = reason2.startsWith("Duplicated flag")
            ? "Duplicate regular expression modifiers"
            : reason2 === "Invalid empty flags"
              ? "Invalid regular expression modifiers"
              : reason2;
          const message = pinned(concat(letters("Invalid regular expression: /"), pattern, letters("/: "), bytesNear(reason)));
          checksFail_VecU8(this, at, message);
        }
      }
    }
  }

  /**
   * oxc's errors for the regular expression at `literal`. Its lexer reads the flags, and lexer errors are printed
   * before all parser errors.
   */
  oxcRegularExpressionErrors(this: Pinned<Checks>, literal: Span, pattern: Bytes, flags: Bytes): void {
    // An unterminated regular expression has no flags. See `oxc::translate_typescript_error`.
    if (this.file.hir.diagnostics.some(x => x.code === 1161 && x.start === literal.start)) return;
    const firstFlag = (literal.end - (flags.length >>> 0)) >>> 0;
    const before = this.all.length;
    for (let i = 0; i < flags.length; i++) {
      const flag = flags[i];
      const at = (firstFlag + (i >>> 0)) >>> 0;
      if (!isAsciiCode(flag)) {
        checksReport(this, LinterSyntaxSyntaxError.semicolonAfter(at));
        return;
      }
      let message: string;
      let help: string;
      if (!containsChar(letters("gimsuydv"), flag)) {
        const message2 = `Unexpected flag ${utf8Of(flag)} in regular expression literal`;
        message = message2;
        help = "The allowed flags are `gimsuydv`";
      } else if (containsChar(cut(flags, 0, i), flag)) {
        const message2 = `Flag ${utf8Of(flag)} is mentioned twice in regular expression literal`;
        message = message2;
        help = "Remove the duplicated flag here";
      } else {
        continue;
      }
      checksReport(
        this,
        LinterSyntaxSyntaxError.oxcError(Span.new(at, (at + 1) >>> 0), message)
          .help_2(help)
          .stage(Stage.Parser)
          .noticedAt(0),
      );
    }
    if (this.all.length > before) {
      checksReport(this, LinterSyntaxSyntaxError.oxcError(literal, "Unexpected token").stage(Stage.Fatal));
      return;
    }
    const index = indexOfCharUsize(flags, ch("u"));
    const flagsIndexOfCharUsize = indexOfCharUsize(flags, ch("v"));
    const both: [usize, usize] | null = index !== null && flagsIndexOfCharUsize !== null ? [index, flagsIndexOfCharUsize] : null;
    if (both !== null) {
      const [u, v] = both;
      const second = (firstFlag + (Math.max(u, v) >>> 0)) >>> 0;
      checksReport(
        this,
        LinterSyntaxSyntaxError.oxcError(
          Span.new(second, (second + 1) >>> 0),
          "Invalid regular expression: Invalid unicode flags combination `u` and `v`",
        )
          .help_2("The `v` flag is a superset of `u`. Use only either of them")
          .stage(Stage.Parser)
          .noticedAt(literal.end),
      );
      const message = "The 'u' and 'v' regular expression flags cannot be enabled at the same time";
      checksReport(
        this,
        LinterSyntaxSyntaxError.oxcError(literal, message)
          .code(1502)
          .help_2("v flag enables additional syntax over u flag")
          .stage(Stage.Parser)
          .noticedAt(literal.end),
      );
      return;
    }
    const validated = failureOf(
      () => validatePattern(pattern, Mode.fromFlags(flags), Options.default(), new ValidatorIgnoreAsHandler()),
      ThrownValidatorSyntaxError,
    );
    // oxc accepts some patterns that our validator rejects.
    let syntaxError: Pinned<RegexValidatorSyntaxError> | null;
    try {
      if (validated instanceof ThrownValidatorSyntaxError) throw validated;
      syntaxError = null;
    } catch (e) {
      if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
      syntaxError = e.error;
    }
    const regexError: Oxc | null = syntaxError !== null ? syntaxError.oxc : null;
    if (regexError === null) return;
    const start = (literal.start + 1) >>> 0;
    const message = `Invalid regular expression: ${formatted(f => f.pad(cowDeref2<string>(regexError.message)))}`;
    const marked = Span.new((start + regexError.start) >>> 0, (start + regexError.end) >>> 0);
    let error: Pinned<LinterSyntaxSyntaxError> = LinterSyntaxSyntaxError.oxcError(marked, message)
      .help(regexError.help)
      .stage(Stage.Parser);
    const also = regexError.also;
    if (also !== null) error = error.andString(Span.new((start + also[0]) >>> 0, (start + also[1]) >>> 0), "");
    checksReport(this, error);
  }

  /** `??` mixed with `&&` or `||`, and a template after an optional chain. */
  operators(this: Pinned<Checks>): void {
    const { file, file: file2 } = this;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Binary) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file2.exprsOf(ExprTag.Binary) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Binary) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file2, id);
      } else {
        it = AstExprExpr.fromRaw(file2, found[i - all.length][1]);
      }
      const kind = it.kind();
      if (kind.kind !== ExprExprKindTag.Binary) continue;
      const { op, left, right } = kind;
      if (!(op === BinOp.Nullish || op === BinOp.And || op === BinOp.Or)) continue;
      // acorn notices it at the second operator.
      const leftKind = left.kind();
      const x =
        leftKind.kind === ExprExprKindTag.Binary &&
        !left.isParenthesized() &&
        ((op as BinOp) === BinOp.Nullish) !== (leftKind.op === BinOp.Nullish) &&
        holdsFor(leftKind.op, binOp => binOp === BinOp.Nullish || binOp === BinOp.And || binOp === BinOp.Or);
      if (x) {
        const operator = it.operatorSpan();
        if (operator !== null) {
          checksFail(this, operator.start, "Logical expressions and coalesce expressions cannot be mixed. Wrap either by parentheses");
        }
      } else {
        const kind = right.kind();
        const x =
          kind.kind === ExprExprKindTag.Binary &&
          !right.isParenthesized() &&
          ((op as BinOp) === BinOp.Nullish) !== (kind.op === BinOp.Nullish) &&
          holdsFor(kind.op, binOp => binOp === BinOp.Nullish || binOp === BinOp.And || binOp === BinOp.Or);
        if (x) {
          const operator = right.operatorSpan();
          if (operator !== null)
            checksFail(this, operator.start, "Logical expressions and coalesce expressions cannot be mixed. Wrap either by parentheses");
        }
      }
    }
    const file3 = this.file;
    const candidates3 = this.candidates;
    const candidates4 = candidates3 !== null && CANDIDATES_KINDS.includes(ExprTag.TaggedTemplate) ? candidates3 : null;
    const all2: Lasting<u32[]> = candidates4 === null ? file3.exprsOf(ExprTag.TaggedTemplate) : [];
    const found2: Lasting<[u8, u32][]> = candidates4 !== null ? candidates4.withKind(ExprTag.TaggedTemplate) : [];
    const end2 = all2.length + found2.length;
    for (let i = 0; i < end2; i++) {
      let it: AstExprExpr;
      if (i < all2.length) {
        const id = all2[i];
        it = groupedExpr(file3, id);
      } else {
        it = AstExprExpr.fromRaw(file3, found2[i - all2.length][1]);
      }
      const kind = it.kind();
      if (kind.kind !== ExprExprKindTag.TaggedTemplate) continue;
      const call = kind.value;
      const tag = call.callee();
      const hasQuestionDot = isText(checksTokenAt(this, skipTrivia(file.hir.text, tag.outerSpan().end)), "?.");
      if (hasQuestionDot) {
        const template = checksAfterToken(this, skipTrivia(file.hir.text, tag.outerSpan().end));
        checksFail(this, template, "Optional chaining cannot appear in the tag of tagged template expressions");
      } else if (tag.isInOptionalChain() && !tag.isParenthesized()) {
        const template = skipTrivia(file.hir.text, tag.outerSpan().end);
        checksFail(this, template, "Optional chaining cannot appear in the tag of tagged template expressions");
      }
    }
  }

  /** `parseDynamicImport` */
  dynamicImports(this: Pinned<Checks>): void {
    const file = this.file;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.ImportCall) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file.exprsOf(ExprTag.ImportCall) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.ImportCall) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file, id);
      } else {
        it = AstExprExpr.fromRaw(file, found[i - all.length][1]);
      }
      const kind = it.kind();
      if (kind.kind !== ExprExprKindTag.ImportCall) continue;
      const args = kind.args;
      // `import()` can't follow `new`. acorn-jsx doesn't check this.
      if ((this.isBabel || !this.file.language.jsx) && !it.isParenthesized()) {
        let callee = it;
        // Babel only checks the expression directly after `new`.
        while (!this.isBabel) {
          const parent = callee.parent();
          if (parent.kind !== NodeKind.Expr) break;
          const outer = parent.value;
          const kind = outer.kind();
          const holds =
            kind.kind === ExprExprKindTag.Dot && kind.obj.eq2(callee)
              ? true
              : kind.kind === ExprExprKindTag.Index && kind.obj.eq2(callee)
                ? true
                : false;
          if (!holds) break;
          if (outer.isParenthesized()) break;
          callee = outer;
        }
        const parent = callee.parent();
        if (parent.kind === NodeKind.Expr) {
          const outer = parent.value;
          const kind = outer.kind();
          if (kind.kind === ExprExprKindTag.New && kind.value.callee().eq2(callee)) {
            if (this.isBabel) {
              checksFail(this, it.span().start, "Cannot use new with import");
            } else {
              // Reported at the `)`.
              checksUnexpected(this, checksAfterToken(this, it.span().start));
            }
          }
        }
      }
      if (it.isDeferredImportCall() && !this.isBabel) continue;
      const provided = pinned(new Vec<AstExprExpr>(64));
      for (const arg of args.each(AstExprExpr)) {
        if (arg.isMissing()) continue;
        provided.push(arg);
      }
      if (provided.length === 0) checksUnexpected(this, checksAfterToken(this, checksAfterToken(this, it.span().start)));
      if (this.isBabel && !(provided.length === 1 || provided.length === 2))
        checksFail(this, it.span().start, "`import()` requires exactly one or two arguments");
      const exprs = provided.all();
      const count = Math.min(exprs.length, 2);
      let expr: AstExprExpr | null = null;
      for (let i2 = 0; i2 < count; i2++) {
        const it = exprs[i2];
        if (it.kind().kind === ExprExprKindTag.Spread) {
          expr = it;
          break;
        }
      }
      if (expr !== null) {
        if (this.isBabel) {
          checksFail(this, expr.span().start, "`...` is not allowed in `import()`");
        } else {
          checksUnexpected(this, expr.span().start);
        }
      }
      if (2 < provided.length) {
        const third = provided.room[2];
        checksUnexpected(this, third.outerSpan().start);
      }
    }
  }

  switchesAndThrows(this: Pinned<Checks>): void {
    const file = this.file;
    for (const item of file.stmtsOf(StmtTag.Switch)) {
      const it = StmtStmt.fromRaw(file, item);
      const kind = it.kind();
      if (kind.kind !== StmtStmtKindTag.Switch) continue;
      const cases = kind.cases;
      const iterator = cases.iter();
      let second: Case | null = null;
      let count = 0;
      for (const case2 of cases.each(Case)) {
        if (!case2.isDefault()) continue;
        if (!(count++ >= 1)) continue;
        second = case2;
        break;
      }
      if (second !== null) checksFail(this, second.span().start, "Multiple default clauses");
    }
    for (const item of file.stmtsOf(StmtTag.Throw)) {
      const it = StmtStmt.fromRaw(file, item);
      const kind = it.kind();
      if (kind.kind === StmtStmtKindTag.Throw && kind.value.isMissing())
        checksFail(this, (it.span().start + ("throw".length >>> 0)) >>> 0, "Illegal newline after throw");
    }
  }

  functions(this: Pinned<Checks>): void {
    const file = this.file;
    const mayHaveDirective = !checksLacks(this, DIRECTIVE_IN_FUNCTION) && mentionsBit(file, USE_STRICT_BIT);
    if (!mayHaveDirective && checksLacks(this, ODD_ACCESSOR)) return;
    const end = file.hir.fns.length;
    for (let i = 0; i < end; i++) {
      const it = Func.fromRaw(file, i >>> 0);
      if (!it.isInTree()) continue;
      if (!mayHaveDirective) {
        const kind = it.kind();
        if (!(kind === FnKind.Getter || kind === FnKind.Setter)) continue;
      }
      const params = it.params();
      const kind = it.kind();
      let wrong: [u32, string] | null;
      switch (kind) {
        case FnKind.Getter:
          if (!params.isEmpty(AstDeclParam)) {
            wrong = [it.spanFromParams().start, "getter should have no params"];
            break;
          }
          wrong = null;
          break;
        case FnKind.Setter: {
          if (params.getLen(AstDeclParam) !== 1) {
            wrong = [it.spanFromParams().start, "setter should have exactly one param"];
            break;
          }
          const param = params.first(AstDeclParam);
          wrong = param !== null && param.isRest() ? [param.span().start, "Setter cannot use rest params"] : null;
          break;
        }
        default:
          wrong = null;
      }
      done: {
        if (this.isOxc && wrong !== null) {
          const list = it.paramsSpan();
          if (list !== null) {
            const kind = it.kind();
            const count = params.getLen(AstDeclParam);
            let syntaxError: Pinned<LinterSyntaxSyntaxError>;
            if (kind === FnKind.Getter) {
              const message = "A 'get' accessor must not have any formal parameters.";
              syntaxError = LinterSyntaxSyntaxError.oxcError(list, message).help_2("Remove these parameters here");
            } else if (count === 1) {
              const param = params.first(AstDeclParam);
              const rest = param !== null ? param.span() : list;
              syntaxError = LinterSyntaxSyntaxError.oxcError(rest, "A 'set' accessor cannot have rest parameter.");
            } else {
              const message = "A 'set' accessor must have exactly one parameter.";
              syntaxError = LinterSyntaxSyntaxError.oxcError(list, message)
                .code(1049)
                .help_2(count === 0 ? "Add a parameter here" : "Remove parameters except the first one here");
            }
            checksReport(this, syntaxError.stage(Stage.Parser));
            break done;
          }
        }
        if (wrong !== null) {
          const [at, message] = wrong;
          checksWhenReadTo(this, it.span().end, checks => {
            checksFail(checks, at, message);
          });
        }
      }
      // An error since ES2016.
      if (
        params.every(AstDeclParam, it => it.default() === null && !it.isRest() && it.pat().kind().kind === PatPatKindTag.Ident) ||
        file.language.ecmaVersion < 2016
      )
        continue;
      const body = it.bodyStatements();
      let directive: StmtStmt | null;
      if (body !== null) {
        let stmt: StmtStmt | null = null;
        for (const stmt2 of body.each(StmtStmt)) {
          if (stmt2.directive() === null) break;
          const directive = stmt2.directive();
          if (directive !== null && isText(directive, "use strict")) {
            stmt = stmt2;
            break;
          }
        }
        directive = stmt;
      } else {
        directive = null;
      }
      const hasDirective = directive !== null;
      const message = "Illegal 'use strict' directive in function with non-simple parameter list";
      if (this.isOxc && directive !== null) {
        const help = "Wrap this function with an IIFE with a 'use strict' directive that returns this function";
        checksReport(this, LinterSyntaxSyntaxError.oxcError(directive.span(), message).help_2(help));
      } else if (hasDirective) {
        const bodySpan = it.bodySpan();
        const body = bodySpan !== null ? bodySpan.start : 0;
        checksWhenReadTo(this, body, checks => {
          checksFail(checks, it.estreeSpan().start, message);
        });
      }
    }
  }

  /**
   * `checkYieldAwaitInDefaultParams`. With `for_oxc`, reports in oxc's wording. oxc labels the whole expression, and
   * also reports a computed key in a parameter's type.
   */
  checkYieldAwaitInDefaultParams(this: Pinned<Checks>, forOxc: boolean): void {
    if (checksLacks(this, SUSPENDS_IN_PARAMETERS)) return;
    const words: [[ExprTag, string, string], [ExprTag, string, string]] = [
      [ExprTag.Yield, "Yield", "yield"],
      [ExprTag.Await, "Await", "await"],
    ];
    const all: Lasting<[ExprTag, string, string][]> = [words[0], words[1]];
    for (const [tag, acornWord, word] of all) {
      const file = this.file;
      const candidates2 = this.candidates;
      const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(tag) ? candidates2 : null;
      const all2: Lasting<u32[]> = candidates === null ? file.exprsOf(tag) : [];
      const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(tag) : [];
      const end = all2.length + found.length;
      for (let i = 0; i < end; i++) {
        let it: AstExprExpr;
        if (i < all2.length) {
          const id = all2[i];
          it = groupedExpr(file, id);
        } else {
          it = AstExprExpr.fromRaw(file, found[i - all2.length][1]);
        }
        // For oxc, neither `this` nor an index signature's key is a formal parameter, and a signature inside a
        // parameter's type is still part of that parameter.
        let at: Node | null = { kind: NodeKind.Expr, value: it };
        const next = (): Node | null => {
          const other = at;
          if (other === null) return null;
          let next2: Node | null;
          if (other.kind === NodeKind.File) {
            next2 = null;
          } else if (other.kind === NodeKind.Expr) {
            const it = other.value;
            const top2 = this.tops.top(it);
            const [top, above] = top2;
            const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: top2[0] };
            next2 = node;
          } else {
            next2 = nodeParent(other);
          }
          at = next2;
          return next2;
        };
        let node: Node | null = null;
        for (let it = next(); it !== null; it = next()) {
          const node2 = it;
          let holds: boolean;
          if (node2.kind === NodeKind.Param) {
            const param = node2.value;
            const function_ = param.func();
            holds = !(
              forOxc &&
              function_ !== null &&
              (function_.kind() === FnKind.IndexSignature || function_.thisParam()?.eq(param) === true)
            );
          } else if (node2.kind === NodeKind.Func) {
            const function_ = node2.value;
            // Inside a type, only signatures have no body.
            holds = !forOxc || function_.hasBody();
          } else {
            holds = false;
          }
          if (holds) {
            node = it;
            break;
          }
        }
        if (!(node !== null && node.kind === NodeKind.Param)) continue;
        const span = it.span();
        if (forOxc) {
          const message = `${word} expression not allowed in formal parameter`;
          checksReport(this, LinterSyntaxSyntaxError.oxcError(span, message).labelText_3(message));
        } else {
          const message = `${acornWord} expression cannot be a default value`;
          checksFail(this, span.start, message);
        }
      }
    }
  }

  /** For oxc: `await` and `await using` in a static block. Code in a function nested in the block doesn't count. */
  awaitInStaticBlocks(this: Pinned<Checks>): void {
    if (checksLacks(this, SUSPENDS_IN_STATIC_BLOCK)) return;
    const file = this.file;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Await) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file.exprsOf(ExprTag.Await) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Await) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file, id);
      } else {
        it = AstExprExpr.fromRaw(file, found[i - all.length][1]);
      }
      const node: Node = { kind: NodeKind.Expr, value: it };
      let function_: Func | null = nodeEnclosingFunction(node);
      for (;;) {
        const it = function_;
        if (it === null) break;
        const kind = it.kind();
        let holds: boolean;
        switch (kind) {
          case FnKind.CallSignature:
          case FnKind.ConstructSignature:
          case FnKind.FunctionType:
          case FnKind.ConstructorType:
          case FnKind.IndexSignature:
            // A signature in a type isn't such a function.
            holds = true;
            break;
          case FnKind.Method:
          case FnKind.Getter:
          case FnKind.Setter: {
            // Only in an interface or a type literal. A class can also have these without a body.
            const enclosing = pinned(nodeAncestors({ kind: NodeKind.Func, value: it }));
            let hasBody: boolean = !it.hasBody();
            if (hasBody) {
              let node: Node | null = null;
              for (let it = enclosing.next(); it !== null; it = enclosing.next()) {
                if (it.kind !== NodeKind.Member) {
                  node = it;
                  break;
                }
              }
              hasBody = !(node !== null && node.kind === NodeKind.Class);
            }
            holds = hasBody;
            break;
          }
          default:
            holds = false;
        }
        const signature: Func | null = holds ? it : null;
        if (signature === null) break;
        function_ = nodeEnclosingFunction({ kind: NodeKind.Func, value: signature });
      }
      if (function_ !== null && function_.kind() === FnKind.StaticBlock) {
        const start = it.span().start;
        const keyword = Span.new(start, (start + 5) >>> 0);
        const message = "Cannot use await in class static initialization block";
        // oxc reports it after it has parsed the operand.
        checksReport(this, LinterSyntaxSyntaxError.oxcError(keyword, message).noticedAt(it.span().end));
      }
    }
    for (const item of this.file.stmtsOf(StmtTag.Var)) {
      const it = StmtStmt.fromRaw(this.file, item);
      const var2 = it.asVar();
      const first: AstStmtVarDecl | null = var2 !== null ? var2.first(AstStmtVarDecl) : null;
      if (first !== null && first.varKind() === VarKind.AwaitUsing) {
        const node: Node = { kind: NodeKind.Stmt, value: it };
        let function_ = nodeEnclosingFunction(node);
        for (;;) {
          const it = function_;
          if (it === null) break;
          const kind = it.kind();
          let holds: boolean;
          switch (kind) {
            case FnKind.CallSignature:
            case FnKind.ConstructSignature:
            case FnKind.FunctionType:
            case FnKind.ConstructorType:
            case FnKind.IndexSignature:
              holds = true;
              break;
            case FnKind.Method:
            case FnKind.Getter:
            case FnKind.Setter: {
              const enclosing = pinned(nodeAncestors({ kind: NodeKind.Func, value: it }));
              let hasBody = !it.hasBody();
              if (hasBody) {
                let node: Node | null = null;
                for (let it: Node | null = enclosing.next(); it !== null; it = enclosing.next()) {
                  if (it.kind !== NodeKind.Member) {
                    node = it;
                    break;
                  }
                }
                hasBody = !(node !== null && node.kind === NodeKind.Class);
              }
              holds = hasBody;
              break;
            }
            default:
              holds = false;
          }
          const signature: Func | null = holds ? it : null;
          if (signature === null) break;
          function_ = nodeEnclosingFunction({ kind: NodeKind.Func, value: signature });
        }
        if (function_ !== null && function_.kind() === FnKind.StaticBlock)
          checksFailFor(this, it.span(), Buf.ofText("Cannot use 'await using' in class static initialization block"));
      }
    }
  }

  /** `currentThisScope`: the function or field that `this` and `super` belong to. */
  static thisScope(tops: Pinned<Tops>, node: Node): Node | null {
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
        const topsTop = tops.top(it);
        const [top, above] = topsTop;
        const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: topsTop[0] };
        next2 = node;
      } else {
        next2 = nodeParent(other);
      }
      at = next2;
      return next2;
    };
    for (let it = next(); it !== null; it = next()) {
      const node = it;
      if (node.kind === NodeKind.Func) {
        const func = node.value;
        if (func.kind() !== FnKind.Arrow) return it;
      }
      if (node.kind === NodeKind.Member) {
        const member = node.value;
        if (member.kind() === MemberKind.Property) {
          // Only a field's initializer, not its key.
          const init = member.init();
          if (init !== null && nodeEq({ kind: NodeKind.Expr, value: init }, inside)) return it;
        }
      }
      inside = it;
    }
    return null;
  }

  supers(this: Pinned<Checks>): void {
    const file = this.file;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Super) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file.exprsOf(ExprTag.Super) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Super) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file, id);
      } else {
        it = AstExprExpr.fromRaw(file, found[i - all.length][1]);
      }
      const start = it.span().start;
      const scope = Checks.thisScope(this.tops, { kind: NodeKind.Expr, value: it });
      let allowsSuper: boolean;
      if (scope !== null && scope.kind === NodeKind.Func) {
        const func = scope.value;
        switch (func.kind()) {
          case FnKind.Method:
          case FnKind.Getter:
          case FnKind.Setter:
          case FnKind.Constructor:
          case FnKind.StaticBlock:
            allowsSuper = true;
            break;
          default:
            allowsSuper = false;
        }
      } else if (scope !== null) {
        allowsSuper = true;
      } else {
        allowsSuper = false;
      }
      const parent2 = it.parent();
      let call: AstExprExpr | null = null;
      if (parent2.kind === NodeKind.Expr) {
        const parent = parent2.value;
        const kind = parent.kind();
        if (kind.kind === ExprExprKindTag.Call && kind.value.callee().eq2(it)) {
          call = parent;
        }
      }
      const outsideConstructor = "Super calls are not permitted outside constructors or in nested functions inside constructors.";
      if (!allowsSuper && this.isOxc) {
        let error: Pinned<LinterSyntaxSyntaxError>;
        if (call !== null) {
          error = LinterSyntaxSyntaxError.oxcError(call.span(), outsideConstructor).code(2337);
        } else {
          error = LinterSyntaxSyntaxError.oxcError(
            it.span(),
            "'super' can only be referenced in members of derived classes or object literal expressions.",
          );
        }
        checksReport(this, error);
        continue;
      }
      if (!allowsSuper) {
        if (this.isBabel && scope !== null) {
          // Prettier has Babel allow `super` at the top level, so only report it inside a function or field.
          checksFail(this, start, "super() call outside constructor of a subclass");
        } else {
          checksFail(this, start, "'super' keyword outside a method");
        }
        continue;
      }
      const parent3 = it.parent();
      let isCalled: boolean = false;
      if (parent3.kind === NodeKind.Expr) {
        const parent = parent3.value;
        const kind = parent.kind();
        if (kind.kind === ExprExprKindTag.Call && kind.value.callee().eq2(it)) {
          isCalled = true;
        }
      }
      let isInConstructorOfSubclass: boolean;
      if (scope !== null && scope.kind === NodeKind.Func && scope.value.kind() === FnKind.Constructor) {
        const func = scope.value;
        const owner = func.owner();
        if (owner.kind === NodeKind.Member) {
          const member = owner.value;
          isInConstructorOfSubclass = member.isConstructor();
          if (isInConstructorOfSubclass) {
            const memberParent = member.parent();
            isInConstructorOfSubclass = memberParent.kind === NodeKind.Class && memberParent.value.extends() !== null;
          }
        } else {
          isInConstructorOfSubclass = false;
        }
      } else {
        isInConstructorOfSubclass = false;
      }
      let classOfConstructor: Class | null;
      if (scope !== null && scope.kind === NodeKind.Func && scope.value.kind() === FnKind.Constructor) {
        const func = scope.value;
        const node = nodeParent(func.owner());
        if (node.kind === NodeKind.Class) {
          classOfConstructor = node.value;
        } else {
          classOfConstructor = null;
        }
      } else {
        classOfConstructor = null;
      }
      if (this.isOxc && call !== null && !isInConstructorOfSubclass) {
        let error: Pinned<LinterSyntaxSyntaxError>;
        if (classOfConstructor !== null) {
          const message = "'super' can only be referenced in a derived class.";
          error = LinterSyntaxSyntaxError.oxcError(it.span(), message)
            .andString(classOfConstructor.estreeSpan(), "class does not have `extends`")
            .help_2("either remove this super, or extend the class")
            .noticedAt(start);
        } else {
          error = LinterSyntaxSyntaxError.oxcError(call.span(), outsideConstructor).code(2337);
        }
        checksReport(this, error);
      } else if (isCalled && !isInConstructorOfSubclass) {
        checksFail(this, start, "super() call outside constructor of a subclass");
      }
    }
  }

  /** Every `#a` must be declared by an enclosing class. */
  privateNames(this: Pinned<Checks>): void {
    const { file, isOxc } = this;
    if (checksLacks(this, ODD_PRIVATE_NAME) || !containsChar(file.hir.text, ch("#"))) return;
    // Collect each class's private names once, since there can be as many names as uses.
    const namesOf = pinned(
      IdMap.default<Class, Pinned<HashSet<Bytes, typeof OfBytes4>>>(() =>
        HashMap.default2<u32, Pinned<HashSet<Bytes, typeof OfBytes4>>, typeof OfU32>(OfU32),
      ),
    );
    const file2 = this.file;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Dot) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file2.exprsOf(ExprTag.Dot) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Dot) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file2, id);
      } else {
        it = AstExprExpr.fromRaw(file2, found[i - all.length][1]);
      }
      const kind = it.kind();
      if (kind.kind !== ExprExprKindTag.Dot) continue;
      const name = kind.name;
      if (!startsWithText(name.bytes(), "#")) continue;
      const kind2 = it.kind();
      if (kind2.kind === ExprExprKindTag.Dot && kind2.obj.kind().kind === ExprExprKindTag.Super) {
        if (this.isBabel as boolean) {
          checksFail(this, name.start, "Private fields can't be accessed on super");
        } else if (this.isOxc as boolean) {
          const message = "Private fields cannot be accessed on super";
          checksReport(this, LinterSyntaxSyntaxError.oxcError(it.span(), message).stage(Stage.Parser));
        } else {
          checksUnexpected(this, name.start);
        }
      } else {
        const tops = this.tops;
        const node: Node = { kind: NodeKind.Expr, value: it };
        const name2 = name.bytes();
        let inside = node as Node;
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
          at = next2;
          return next2;
        };
        let holds: boolean = false;
        for (let it = next(); it !== null; it = next()) {
          const from2 = inside;
          inside = it as Node;
          const node = it as Node;
          let holds2: boolean = false;
          if (node.kind === NodeKind.Class) {
            const class_ = node.value;
            let holds: boolean;
            if (isOxc) {
              if (from2.kind === NodeKind.Member) {
                holds = true;
              } else {
                holds = false;
              }
            } else {
              // A class's `extends` expression is outside the class. For oxc, so are its decorators.
              const extends2 = class_.extends();
              holds = !(extends2 !== null && nodeEq({ kind: NodeKind.Expr, value: extends2 }, from2));
            }
            if (holds) {
              const self = namesOf.getOrInsertWith(class_, () => {
                const iterator: Pinned<Iter<AstDeclMember>> = class_.members().iter();
                const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
                for (
                  let member: AstDeclMember | null = iterator.next(AstDeclMember);
                  member !== null;
                  member = iterator.next(AstDeclMember)
                ) {
                  const key = member.key();
                  const keyKind = key !== null ? key.kind : null;
                  const bytes = keyKind !== null && keyKind.kind === KeyKindTag.Private ? keyKind.value.bytes() : null;
                  if (bytes === null) continue;
                  set.insert(bytes);
                }
                return set;
              });
              holds2 = self.has(name2);
            }
          }
          if (holds2) {
            holds = true;
            break;
          }
        }
        if (!holds) {
          // acorn notices it at the end of the outermost class.
          let inside: Node = { kind: NodeKind.Expr, value: it };
          // For oxc, a class's `extends` expression and decorators are outside the class.
          let at: Node | null = { kind: NodeKind.Expr, value: it };
          const next = (): Node | null => {
            const astNodeNode = at;
            if (astNodeNode === null) return null;
            let next2: Node | null;
            if (astNodeNode.kind === NodeKind.File) {
              next2 = null;
            } else if (astNodeNode.kind === NodeKind.Expr) {
              const it = astNodeNode.value;
              const top2 = this.tops.top(it);
              const [top, above] = top2;
              const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: top2[0] };
              next2 = node;
            } else {
              next2 = nodeParent(astNodeNode);
            }
            at = next2;
            return next2;
          };
          let astNodeNode: Node | null = null;
          for (let outer = next(); outer !== null; outer = next()) {
            const from2 = inside;
            inside = outer;
            if (!(outer.kind === NodeKind.Class && (!isOxc || from2.kind === NodeKind.Member))) continue;
            astNodeNode = outer;
          }
          if (this.isOxc && astNodeNode === null) {
            const message = name.bytes();
            const nameSpan = name.span();
            const buf = pinned(new Buf());
            const bytess: Lasting<Bytes[]> = [letters("Private identifier '"), message, letters("' is not allowed outside class bodies")];
            for (const item of [letters("Private identifier '"), message, letters("' is not allowed outside class bodies")] as const) {
              buf.add(item);
            }
            checksReport(this, LinterSyntaxSyntaxError.oxcErrorBuf(nameSpan, buf));
            continue;
          }
          if (this.isOxc as boolean) {
            const nameSpan = name.span();
            const name2 = name.bytes();
            const error = pinned(
              LinterSyntaxSyntaxError.oxcErrorBuf(
                nameSpan,
                concat(letters("Private field '"), name2, letters("' must be declared in an enclosing class")),
              ),
            );
            const help = this.similarPrivateNameHelp({ kind: NodeKind.Expr, value: it }, name.bytes());
            checksReport(this, error.help_3(help));
            continue;
          }
          const noticed = astNodeNode !== null ? nodeSpan(astNodeNode).end : 0;
          checksWhenReadTo(this, noticed, checks => {
            const at = name.start;
            const name2 = name.bytes();
            checksFail_VecU8(checks, at, concat(letters("Private field '"), name2, letters("' must be declared in an enclosing class")));
          });
        }
      }
    }
    const file3 = this.file;
    const candidates3 = this.candidates;
    const candidates4 = candidates3 !== null && CANDIDATES_KINDS.includes(ExprTag.PrivateIdentifier) ? candidates3 : null;
    const all2: Lasting<u32[]> = candidates4 === null ? file3.exprsOf(ExprTag.PrivateIdentifier) : [];
    const found2: Lasting<[u8, u32][]> = candidates4 !== null ? candidates4.withKind(ExprTag.PrivateIdentifier) : [];
    const end2 = all2.length + found2.length;
    for (let i = 0; i < end2; i++) {
      let it: AstExprExpr;
      if (i < all2.length) {
        const id = all2[i];
        it = groupedExpr(file3, id);
      } else {
        it = AstExprExpr.fromRaw(file3, found2[i - all2.length][1]);
      }
      const kind = it.kind();
      if (kind.kind !== ExprExprKindTag.PrivateIdentifier) continue;
      const name = kind.value;
      if (isOxc) {
        const error = privateNameAsOperand(file, it.span());
        if (error !== null) {
          checksReport(this, error);
          continue;
        }
      }
      const parent2 = it.parent();
      let isLeftOfIn: boolean = false;
      if (parent2.kind === NodeKind.Expr) {
        const parent = parent2.value;
        const kind = parent.kind();
        if (kind.kind === ExprExprKindTag.Binary && kind.op === BinOp.In && kind.left.eq2(it)) {
          isLeftOfIn = true;
        }
      }
      // A bare `#a` is only valid as the left operand of `in`.
      if (!isLeftOfIn) {
        checksUnexpected(this, it.span().start);
      } else {
        const tops = this.tops;
        const node: Node = { kind: NodeKind.Expr, value: it };
        const name2 = name.bytes();
        let inside = node as Node;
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
        let holds: boolean = false;
        for (let it = next(); it !== null; it = next()) {
          const from2 = inside;
          inside = it as Node;
          const node = it as Node;
          let holds2: boolean = false;
          if (node.kind === NodeKind.Class) {
            const class_ = node.value;
            let holds: boolean;
            if (isOxc) {
              if (from2.kind === NodeKind.Member) {
                holds = true;
              } else {
                holds = false;
              }
            } else {
              const extends2 = class_.extends();
              holds = !(extends2 !== null && nodeEq({ kind: NodeKind.Expr, value: extends2 }, from2));
            }
            if (holds) {
              const self = namesOf.getOrInsertWith(class_, () => {
                const iterator: Pinned<Iter<AstDeclMember>> = class_.members().iter();
                const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
                for (
                  let member: AstDeclMember | null = iterator.next(AstDeclMember);
                  member !== null;
                  member = iterator.next(AstDeclMember)
                ) {
                  const key = member.key();
                  const keyKind = key !== null ? key.kind : null;
                  const bytes = keyKind !== null && keyKind.kind === KeyKindTag.Private ? keyKind.value.bytes() : null;
                  if (bytes === null) continue;
                  set.insert(bytes);
                }
                return set;
              });
              holds2 = self.has(name2);
            }
          }
          if (holds2) {
            holds = true;
            break;
          }
        }
        if (!holds) {
          let inside: Node = { kind: NodeKind.Expr, value: it };
          let at: Node | null = { kind: NodeKind.Expr, value: it };
          const next = (): Node | null => {
            const astNodeNode = at;
            if (astNodeNode === null) return null;
            let next2: Node | null;
            if (astNodeNode.kind === NodeKind.File) {
              next2 = null;
            } else if (astNodeNode.kind === NodeKind.Expr) {
              const it = astNodeNode.value;
              const top2 = this.tops.top(it);
              const [top, above] = top2;
              const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: top2[0] };
              next2 = node;
            } else {
              next2 = nodeParent(astNodeNode);
            }
            at = next2;
            return next2;
          };
          let holds2: boolean = false;
          for (let outer = next(); outer !== null; outer = next()) {
            const from2 = inside;
            inside = outer;
            if (outer.kind === NodeKind.Class && from2.kind === NodeKind.Member) {
              holds2 = true;
              break;
            }
          }
          if (isOxc && !holds2) {
            const message = name.bytes();
            const span2 = it.span();
            const buf = pinned(new Buf());
            for (const item of [letters("Private identifier '"), message, letters("' is not allowed outside class bodies")] as const) {
              buf.add(item);
            }
            checksReport(this, LinterSyntaxSyntaxError.oxcErrorBuf(span2, buf));
            continue;
          }
          if (isOxc) {
            const span2 = it.span();
            const name2 = name.bytes();
            const error = pinned(
              LinterSyntaxSyntaxError.oxcErrorBuf(
                span2,
                concat(letters("Private field '"), name2, letters("' must be declared in an enclosing class")),
              ),
            );
            const help = this.similarPrivateNameHelp({ kind: NodeKind.Expr, value: it }, name.bytes());
            checksReport(this, error.help_3(help));
            continue;
          }
          const start = it.span().start;
          const name2 = name.bytes();
          checksFail_VecU8(this, start, concat(letters("Private field '"), name2, letters("' must be declared in an enclosing class")));
        }
      }
    }
  }

  /**
   * For oxc: "Did you mean '#a'?", if a class enclosing `node` declares a private name similar to `name`. On a tie,
   * the inner class wins, then the earlier member.
   */
  similarPrivateNameHelp(this: Pinned<Checks>, node: Node, name: Bytes): string {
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
        const top2 = this.tops.top(it);
        const [top, above] = top2;
        const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: top2[0] };
        next2 = node;
      } else {
        next2 = nodeParent(other);
      }
      at = next2;
      return next2;
    };
    const needleCharacters = pinned(vecOf(chars(latin1(name))));
    let best: [Bytes, usize] | null = null;
    for (let outer = next(); outer !== null; outer = next()) {
      const from2 = inside;
      inside = outer;
      const node = outer;
      const class_ = node.kind === NodeKind.Class && from2.kind === NodeKind.Member ? node.value : null;
      if (class_ === null) continue;
      for (const member of class_.members().each(AstDeclMember)) {
        const key = member.key();
        const keyKind = key !== null ? key.kind : null;
        const candidate = keyKind !== null && keyKind.kind === KeyKindTag.Private ? keyKind.value.bytes() : null;
        if (candidate === null) continue;
        if (absDiff(candidate.length, name.length) > THRESHOLD) continue;
        const list = pinned(vecOf(vecOf(chars(latin1(candidate))).all()));
        const distance = editDistance(list.all(), needleCharacters.all(), charNe);
        if (distance <= THRESHOLD) {
          if (best === null || distance < best[1]) best = [candidate, distance];
        }
      }
    }
    if (best !== null) {
      return `Did you mean '${asUtf8(best[0])}'?`;
    }
    return "";
  }

  /** `parseClass`, `parseClassElement` */
  classes(this: Pinned<Checks>): void {
    const file = this.file;
    if (checksLacks(this, NOTABLE_CLASS_MEMBER)) return;
    // The class's private names so far. The value is set for a lone getter or setter, which the matching accessor
    // can still complete.
    const private_ = pinned(HashMap.default2<Bytes, [boolean, MemberKind] | null, typeof OfBytes4>(OfBytes4));
    // For oxc: each name's first declaration, and whether it's static.
    const firstPrivate = pinned(HashMap.default2<Bytes, [Span, boolean], typeof OfBytes4>(OfBytes4));
    // oxc lets an ambient member be named `prototype` or be declared twice: `declare class A { static prototype: A
    // }`.
    const isOxc = this.isOxc;
    const end = file.hir.classes.length;
    for (let i = 0; i < end; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      const isClassDeclared = isOxc && (class_.flags() & FLAGS_AMBIENT) !== 0;
      let hasConstructor: boolean = false;
      let constructors: i32 = 0;
      let firstConstructor = Span.default();
      private_.clear();
      firstPrivate.clear();
      for (const member of class_.members().each(AstDeclMember)) {
        const isDeclared = isClassDeclared || holdsFor(member.flags(), flags => isOxc && (flags & FLAGS_AMBIENT) !== 0);
        checksAsParser(this, checks => {
          checks.classElement(member, isDeclared);
        });
        if (isDeclared) continue;
        if (member.isConstructor() && member.func()?.hasBody() === true) {
          const raw = member.tryRaw();
          const name = raw !== null ? raw.namePos : 0;
          constructors = (constructors + 1) | 0;
          if (isOxc && constructors === 1) {
            firstConstructor = checksTokenSpan(this, name);
          } else if (isOxc && constructors === 2) {
            const message = "Multiple constructor implementations are not allowed.";
            const again3 = checksTokenSpan(this, name);
            checksReport(
              this,
              LinterSyntaxSyntaxError.oxcError(firstConstructor, message)
                .labelText_2("constructor has already been declared here")
                .andString(again3, "it cannot be redeclared here"),
            );
          }
          if (hasConstructor && !isOxc) checksFail(this, member.span().start, "Duplicate constructor in the same class");
          hasConstructor = true;
        }
        const it = member.key();
        if (!(it !== null && it.kind.kind === KeyKindTag.Private)) continue;
        const name = it.kind.value;
        // An overload in TypeScript: `#m(): void; #m() {}`.
        const func = member.func();
        if (func !== null && !func.hasBody()) continue;
        const kind = member.kind();
        const half: [boolean, MemberKind] | null =
          kind === MemberKind.Getter || kind === MemberKind.Setter ? [member.isStatic(), member.kind()] : null;
        const entry = private_.entry(name.bytes());
        if (entry.kind === EntryKind.Vacant) {
          const vacant = entry.value;
          const at = vacant.rows.add(vacant.hash, vacant.key, half);
          firstPrivate.insert(name.bytes(), [it.span(file), member.isStatic()]);
        } else {
          const seen = entry.value;
          const a = seen.rows.values.room[seen.at];
          const completes = a !== null && half !== null && a[0] === half[0] && a[1] !== half[1];
          const at = seen.at;
          seen.rows.values.room[at] = null;
          const k = name.bytes();
          const first = firstPrivate.get(k);
          if (isOxc && !completes && first !== null) {
            const [first2, wasStatic] = first;
            const again3 = it.span(file);
            let error: Pinned<LinterSyntaxSyntaxError> = checksRedeclared(this, "Identifier", name.bytes(), first2, again3);
            if (wasStatic !== member.isStatic() && !file.isJs) {
              error.message.become(concat(letters("Duplicate identifier `"), name.bytes(), STATIC_AND_INSTANCE));
              error = error.code(2804);
            }
            checksReport(this, error.noticedAt(0xffffffff));
          } else if (!completes) {
            const message = pinned(concat(letters("Identifier '"), name.bytes(), letters("' has already been declared")));
            checksFail_VecU8(this, it.span(file).start, message);
          }
        }
      }
    }
  }

  /** `isDeclared` is true if the member is ambient. Only set for oxc. */
  classElement(this: Pinned<Checks>, member: AstDeclMember, isDeclared: boolean): void {
    const key = member.key();
    if (key === null) {
      // A constructor.
      const keyword = member.constructorKeyword();
      const func = member.func();
      if (!(keyword !== null && func !== null)) return;
      if (isDeclared) return;
      if (member.isConstructor() && this.isOxc) {
        if (func.isAsync()) checksFail(this, keyword.start, "Constructor can't be an async method");
        if (func.isGenerator()) checksFail(this, keyword.start, "Constructor can't be a generator");
      } else if (member.isConstructor() && func.isGenerator()) {
        checksFail(this, keyword.start, "Constructor can't be a generator");
      } else if (member.isConstructor() && func.isAsync()) {
        checksFail(this, keyword.start, "Constructor can't be an async method");
      }
      return;
    }
    const start = key.span(this.file).start;
    // `checkKeyName`
    const isField = member.kind() === MemberKind.Property;
    // oxc checks an `accessor`'s name only if it's private.
    const skipsNameCheck = this.isOxc && (member.flags() & FLAGS_ACCESSOR) !== 0;
    const kind = key.kind;
    if (kind.kind === KeyKindTag.Private && kind.value.is("#constructor")) {
      // Its name isn't checked.
      checksFail(this, start, "Classes can't have an element named '#constructor'");
      return;
    }
    if (skipsNameCheck) return;
    if (isDeclared) {
      if (!isField) return;
      const name = "constructor";
      const kind = key.kind;
      const holds =
        kind.kind === KeyKindTag.Ident && kind.value.is(name)
          ? true
          : kind.kind === KeyKindTag.String && kind.value.is(name)
            ? true
            : false;
      if (!holds) return;
    }
    if (isField) {
      const name = "constructor";
      const kind = key.kind;
      const holds =
        kind.kind === KeyKindTag.Ident && kind.value.is(name)
          ? true
          : kind.kind === KeyKindTag.String && kind.value.is(name)
            ? true
            : false;
      if (holds) {
        checksFail(this, start, "Classes can't have a field named 'constructor'");
        return;
      }
    }
    if (this.isOxc && member.isStatic()) {
      const name = "prototype";
      const kind = key.kind;
      const holds =
        kind.kind === KeyKindTag.Ident && kind.value.is(name)
          ? true
          : kind.kind === KeyKindTag.String && kind.value.is(name)
            ? true
            : false;
      if (holds) {
        checksFail(this, start, "Classes may not have a static property named 'prototype'");
        return;
      }
    }
    if (isField && member.isStatic()) {
      const name = "prototype";
      const kind = key.kind;
      const holds =
        kind.kind === KeyKindTag.Ident && kind.value.is(name)
          ? true
          : kind.kind === KeyKindTag.String && kind.value.is(name)
            ? true
            : false;
      if (holds) {
        checksFail(this, start, "Classes can't have a static field named 'prototype'");
        return;
      }
    }
    if (!isField && member.isStatic()) {
      const name = "prototype";
      const kind = key.kind;
      const holds =
        kind.kind === KeyKindTag.Ident && kind.value.is(name)
          ? true
          : kind.kind === KeyKindTag.String && kind.value.is(name)
            ? true
            : false;
      if (holds) {
        checksFail(this, start, "Classes may not have a static property named prototype");
        return;
      }
    }
    if (member.isStatic()) return;
    const name = "constructor";
    const keyKind = key.kind;
    const holds =
      keyKind.kind === KeyKindTag.Ident && keyKind.value.is(name)
        ? true
        : keyKind.kind === KeyKindTag.String && keyKind.value.is(name)
          ? true
          : false;
    if (!holds) return;
    const memberKind = member.kind();
    if (memberKind === MemberKind.Getter || memberKind === MemberKind.Setter) {
      // Not a constructor.
      checksFail(this, start, "Constructor can't have get/set modifier");
      return;
    }
    if (this.isOxc) {
      // oxc reports both errors for `async *constructor() {}`.
      if (member.func()?.isAsync() === true) checksFail(this, start, "Constructor can't be an async method");
      if (member.func()?.isGenerator() === true) {
        checksFail(this, start, "Constructor can't be a generator");
        return;
      }
      return;
    }
    if (member.func()?.isGenerator() === true) {
      checksFail(this, start, "Constructor can't be a generator");
      return;
    }
    if (member.func()?.isAsync() === true) checksFail(this, start, "Constructor can't be an async method");
  }

  /** `canAwait`. Where it's false, `await` is an identifier. */
  awaits(this: Pinned<Checks>): void {
    const { file, file: file2 } = this;
    const candidates2 = this.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Await) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file2.exprsOf(ExprTag.Await) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Await) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: AstExprExpr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file2, id);
      } else {
        it = AstExprExpr.fromRaw(file2, found[i - all.length][1]);
      }
      const kind = it.kind();
      if (kind.kind !== ExprExprKindTag.Await) continue;
      const operand = kind.value;
      let inside: Node = { kind: NodeKind.Expr, value: it };
      let at: Node | null = { kind: NodeKind.Expr, value: it };
      const next = (): Node | null => {
        const other = at;
        if (other === null) return null;
        let next2: Node | null;
        if (other.kind === NodeKind.File) {
          next2 = null;
        } else if (other.kind === NodeKind.Expr) {
          const it = other.value;
          const top2 = this.tops.top(it);
          const [top, above] = top2;
          const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: top2[0] };
          next2 = node;
        } else {
          next2 = nodeParent(other);
        }
        at = next2;
        return next2;
      };
      let node: Node | null = null;
      for (let outer = next(); outer !== null; outer = next()) {
        const from2 = inside;
        inside = outer;
        const node2 = outer;
        let holds: boolean;
        if (node2.kind === NodeKind.Func) {
          holds = true;
        } else if (node2.kind === NodeKind.Member) {
          const member = node2.value;
          const init = member.init();
          holds = init !== null && nodeEq({ kind: NodeKind.Expr, value: init }, from2);
        } else {
          holds = false;
        }
        if (holds) {
          node = outer;
          break;
        }
      }
      const isModule = file.language.sourceType === SourceType.Module;
      const start = it.span().start;
      if (node !== null && node.kind === NodeKind.Func) {
        const func = node.value;
        if (func.isAsync()) continue;
      }
      if (node !== null && node.kind === NodeKind.Func && node.value.kind() === FnKind.StaticBlock) {
        // After an identifier, these characters continue the expression.
        checksFail(this, start, "Cannot use await in class static initialization block");
      } else if (!(node === null && isModule)) {
        if (isModule) {
          checksFail(this, start, "Cannot use keyword 'await' outside an async function");
        } else {
          const token = checksTokenAt(this, operand.outerSpan().start);
          if (!(
            token.length > 0 &&
            (token[0] === 40 || token[0] === 91 || token[0] === 47 || token[0] === 43 || token[0] === 45 || token[0] === 96)
          ))
            checksUnexpected(this, operand.outerSpan().start);
        }
      }
    }
  }

  /** No line break before `=>`. */
  arrows(this: Pinned<Checks>): void {
    const file = this.file;
    const end = file.hir.fns.length;
    for (let i = 0; i < end; i++) {
      const it = Func.fromRaw(file, i >>> 0);
      if (!it.isInTree()) continue;
      if (it.kind() !== FnKind.Arrow) continue;
      const arrow = it.arrowSpan();
      if (arrow === null) continue;
      const before = endOfTokenBefore(file, arrow.start);
      if (indexOfAny(slice(file, Span.before(before, arrow)), letters("\n\r")) === null) continue;
      if (this.isBabel) {
        checksFail(this, arrow.start, "No line break is allowed before '=>'");
        continue;
      }
      // Empty parentheses can only be an arrow function's parameters, so acorn fails at the `)`.
      if (it.params().isEmpty(AstDeclParam) && it.openParen() !== null) checksUnexpected(this, Math.max(before - 1, 0));
      else checksUnexpected(this, arrow.start);
    }
  }

  objectLiterals(this: Pinned<Checks>): void {
    const file = this.file;
    const proto = findName(file, "__proto__");
    const proto2: PropKey | null = proto !== null ? { kind: PropKeyKind.Name, value: proto.atom } : null;
    const mayHaveProto = proto2 !== null;
    // The rest is about private names as keys, which oxc's parser rejects, and `accessor`, which it supports.
    if (!mayHaveProto && checksLacks(this, DEFAULT_IN_OBJECT | ODD_PRIVATE_NAME)) return;
    // Outside a class, the parser doesn't record that a key is a private name.
    const isOxc = this.isOxc;
    const all = file.hir.props;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      const isDefault =
        raw.kind === PropKind.Shorthand &&
        isSomeAnd(
          raw.value < file.hir.exprs.length ? file.hir.exprs[raw.value].kind : null,
          exprKind => exprKind.kind === HirExprKindTag.Assign,
        );
      const isPrivate =
        raw.key.kind === PropKeyKind.Private || (isOxc && raw.pos < file.hir.text.length && file.hir.text[raw.pos] === ch("#"));
      const mayBeProto = raw.kind === PropKind.Init && proto2 !== null && equalsPropKey(proto2, raw.key);
      if (!isDefault && !isPrivate && !mayBeProto) continue;
      const prop = AstDeclProp.fromRaw(file, i >>> 0);
      const parent = prop.parent();
      if (parent.kind !== NodeKind.Expr) continue;
      const object = parent.value;
      if (!prop.isInTree() || prop.isJsxAttribute()) continue;
      if (isPrivate && this.isOxc) {
        const at = raw.pos;
        const name = checksTokenAt(this, raw.pos);
        const key = Span.new(at, (at + (name.length >>> 0)) >>> 0);
        const buf = pinned(new Buf());
        const bytess: Lasting<Bytes[]> = [letters("Private identifier '"), name, letters("' is not allowed in property names")];
        for (const item of [letters("Private identifier '"), name, letters("' is not allowed in property names")] as const) buf.add(item);
        const error = pinned(LinterSyntaxSyntaxError.oxcErrorBuf(key, buf).stage(Stage.Parser));
        checksReport(this, error);
        continue;
      }
      if (isPrivate) checksUnexpected(this, raw.pos);
      // `{ a = 1 }` is only valid as a pattern.
      if (isDefault) {
        const expr = prop.value();
        const exprKind = expr !== null ? expr.kind() : null;
        if (exprKind !== null && exprKind.kind === ExprExprKindTag.Assign) {
          const target = exprKind.target;
          if (!object.isAssignmentTarget()) {
            const isOxc = this.isOxc;
            const value = prop.value();
            if (isOxc && value !== null) {
              const help =
                "Did you mean to use a ':'? An '=' can only follow a property name when the containing object literal is part of a destructuring pattern.";
              checksReport(
                this,
                LinterSyntaxSyntaxError.oxcError(value.span(), "Invalid assignment in object literal")
                  .help_2(help)
                  .stage(Stage.Parser)
                  .noticedAt(0xffffffff),
              );
              continue;
            }
            const equals = skipTrivia(file.hir.text, target.span().end);
            const message = "Shorthand property assignments are valid only in destructuring patterns";
            checksWhenReadTo(this, object.outerSpan().end, checks => {
              checksFail(checks, equals, message);
            });
          }
        }
      }
      if (mayHaveProto) {
        if (prop.kind() === PropKind.Init) {
          const key = prop.key();
          const keyKind = key !== null ? key.kind : null;
          if (
            keyKind !== null &&
            (keyKind.kind === KeyKindTag.Ident || keyKind.kind === KeyKindTag.String) &&
            keyKind.value.is("__proto__") &&
            !object.isAssignmentTarget()
          ) {
            const kind = object.kind();
            if (kind.kind !== ExprExprKindTag.Object) continue;
            const props = kind.value;
            const vec = pinned(new Vec<AstDeclProp>());
            for (const prop2 of props.each(AstDeclProp)) {
              if (prop2.eq(prop)) break;
              vec.push(prop2);
            }
            let left = vec.all();
            // oxc compares each `__proto__` with the previous one, acorn with the first.
            let first: AstDeclProp | null;
            if (this.isOxc) {
              let sum: AstDeclProp | null = null;
              for (;;) {
                const left2 = left;
                if (left2.length === 0) break;
                left = subarray(left2, 1);
                const it = left2[0];
                if (it.kind() !== PropKind.Init) continue;
                const key = it.key();
                const keyKind = key !== null ? key.kind : null;
                if (!(
                  keyKind !== null &&
                  (keyKind.kind === KeyKindTag.Ident || keyKind.kind === KeyKindTag.String) &&
                  keyKind.value.is("__proto__")
                ))
                  continue;
                sum = it;
              }
              first = sum;
            } else {
              let found: AstDeclProp | null = null;
              for (;;) {
                const left2 = left;
                if (left2.length === 0) break;
                left = subarray(left2, 1);
                const it = left2[0];
                if (it.kind() !== PropKind.Init) continue;
                const key = it.key();
                const keyKind = key !== null ? key.kind : null;
                if (!(
                  keyKind !== null &&
                  (keyKind.kind === KeyKindTag.Ident || keyKind.kind === KeyKindTag.String) &&
                  keyKind.value.is("__proto__")
                ))
                  continue;
                found = it;
                break;
              }
              first = found;
            }
            let keys: [Span, Span] | null;
            if (first !== null) {
              const f = (it: AstDeclProp): [Span, Span] | null => {
                const key = it.key();
                if (key === null) return null;
                const span = key.span(file);
                const propKey = prop.key();
                if (propKey === null) return null;
                return [span, propKey.span(file)];
              };
              keys = f(first);
            } else {
              keys = null;
            }
            if (this.isOxc && keys !== null) {
              const [first, again2] = keys;
              const error = pinned(checksRedeclared(this, "Identifier", letters("__proto__"), first, again2));
              checksReport(this, error);
            } else if (first !== null) {
              checksWhenReadTo(this, object.outerSpan().end, checks => {
                checksFail(checks, raw.pos, "Redefinition of __proto__ property");
              });
            }
          }
        }
      }
    }
    const patProps = file.hir.patProps;
    for (let i = 0; i < patProps.length; i++) {
      const raw = patProps[i];
      const holds =
        raw.key.kind === PropKeyKind.Private || (isOxc && raw.keyPos < file.hir.text.length && file.hir.text[raw.keyPos] === ch("#"));
      if (holds && patInTree(file, AstPatPatProp.fromRaw(file, i >>> 0).value().id) !== null) {
        if (this.isOxc) {
          const at = raw.keyPos;
          const name = checksTokenAt(this, raw.keyPos);
          const key = Span.new(at, (at + (name.length >>> 0)) >>> 0);
          const buf = pinned(new Buf());
          for (const item of [letters("Private identifier '"), name, letters("' is not allowed in property names")] as const) buf.add(item);
          const error = pinned(LinterSyntaxSyntaxError.oxcErrorBuf(key, buf).stage(Stage.Parser));
          checksReport(this, error);
        } else {
          checksUnexpected(this, raw.keyPos);
        }
      }
    }
    // acorn doesn't support `accessor` and reads it as a field name.
    const hasAccessors = this.isOxc;
    for (const raw of file.hir.members) {
      if (!((raw.flags & FLAGS_ACCESSOR) !== 0 && !hasAccessors)) continue;
      checksUnexpected(this, raw.namePos);
    }
  }

  /** `checkExport`, `checkLocalExport` */
  exports(this: Pinned<Checks>): void {
    const file = this.file;
    // Prettier treats every file as a module, even one that `bun fmt` could only parse as a script.
    if (!this.isBabel && file.language.sourceType !== SourceType.Module) return;
    const exported = pinned(new Vec<[Bytes, u32]>());
    for (const it of body(file).each(StmtStmt)) {
      const kind = it.kind();
      switch (kind.kind) {
        case StmtStmtKindTag.ExportDefault:
          exported.push([letters("default"), checksAfterToken(this, it.span().start)]);
          continue;
        case StmtStmtKindTag.ExportStar:
          if (kind.alias !== null) {
            const alias = kind.alias;
            exported.push([alias.bytes(), alias.start]);
            continue;
          }
          break;
        case StmtStmtKindTag.ExportNamed: {
          const export_ = kind.value;
          for (const item of export_.items().each(ExportSpec)) {
            exported.push([item.exported().bytes(), item.exported().start]);
            const local = item.local();
            if (export_.hasFrom()) continue;
            if (local.isString()) {
              const message = "A string literal cannot be used as an exported binding without `from`.";
              checksWhenReadTo(this, it.span().end, checks => {
                checksFail(checks, local.start, message);
              });
            } else if (!this.isBabel && topLevelScope(file).getName(local.name) === null) {
              const message = pinned(concat(letters("Export '"), local.bytes(), letters("' is not defined")));
              checksWhenReadTo(this, file.hir.text.length >>> 0, checks => {
                checksFail_VecU8(checks, local.start, message);
              });
            }
          }
          continue;
        }
      }
      if (!it.isExported()) continue;
      if (it.isDefaultExport()) {
        const exportSpan = it.exportSpan();
        exported.push([letters("default"), checksAfterToken(this, exportSpan !== null ? exportSpan.start : 0)]);
        continue;
      }
      switch (kind.kind) {
        case StmtStmtKindTag.Var:
          for (const declaration of kind.value.each(AstStmtVarDecl)) {
            declaration.pat().forEachBinding(it => {
              const kind = it.kind();
              if (kind.kind === PatPatKindTag.Ident) {
                const name = kind.value;
                exported.push([name.bytes(), it.span().start]);
                return;
              }
            });
          }
          continue;
        case StmtStmtKindTag.Fn: {
          const func = kind.value;
          const it = func.getName();
          const bytes: [Bytes, u32] | null = it !== null ? [it.bytes(), it.start] : null;
          if (bytes !== null) exported.push(bytes);
          continue;
        }
        case StmtStmtKindTag.Class: {
          const class_ = kind.value;
          const it = class_.getName();
          const bytes: [Bytes, u32] | null = it !== null ? [it.bytes(), it.start] : null;
          if (bytes !== null) exported.push(bytes);
          continue;
        }
      }
    }
    sortSliceUnstable_U8sAndU32(exported.all());
    const all = exported.all();
    const bytess = exported.all();
    const count = Math.min(all.length, bytess.length - 1);
    for (let i = 0; i < count; i++) {
      const first = all[i];
      const second = bytess[1 + i];
      if (isSame(first[0], second[0])) checksFail_VecU8(this, second[1], concat(letters("Duplicate export '"), second[0], letters("'")));
    }
  }

  /** `parseBreakContinueStatement` */
  jumps(this: Pinned<Checks>): void {
    const file = this.file;
    if (checksLacks(this, ODD_JUMP)) return;
    const all: Lasting<[StmtTag, boolean][]> = [
      [StmtTag.Break, true],
      [StmtTag.Continue, false],
    ];
    for (const [tag, isBreak] of all) {
      for (const item of file.stmtsOf(tag)) {
        const it = StmtStmt.fromRaw(file, item);
        const label2 = it.label();
        const label = label2 !== null ? label2.name : null;
        let hasTarget: boolean = false;
        const iterator = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: it }));
        for (let outer = iterator.next(); outer !== null; outer = iterator.next()) {
          if (outer.kind === NodeKind.Func) break;
          if (outer.kind !== NodeKind.Stmt) continue;
          const statement = outer.value;
          const kind = statement.kind();
          if (kind.kind === StmtStmtKindTag.Labeled && label !== null && kind.label.eq2(label)) {
            // `continue` needs a loop, possibly under more labels.
            let body = kind.body;
            for (;;) {
              const kind = body.kind();
              if (kind.kind !== StmtStmtKindTag.Labeled) break;
              body = kind.body;
            }
            hasTarget = isBreak || body.isLoop();
          } else if (kind.kind === StmtStmtKindTag.Switch && label === null) {
            hasTarget = isBreak;
          } else if (label === null) {
            hasTarget = statement.isLoop();
          } else {
            hasTarget = false;
          }
          if (hasTarget) break;
        }
        if (!hasTarget && this.isOxc) this.oxcJumpError(it, isBreak);
        else if (!hasTarget) checksFail(this, it.span().start, isBreak ? "Unsyntactic break" : "Unsyntactic continue");
      }
    }
  }

  /** oxc's error for a `break` or `continue` without a target. */
  oxcJumpError(this: Pinned<Checks>, it: StmtStmt, isBreak: boolean): void {
    const label = it.label();
    if (label === null) {
      let message: string;
      let help: string;
      if (isBreak) {
        message = "Illegal break statement";
        help = "A `break` statement can only be used within an enclosing iteration or switch statement.";
      } else {
        message = "Illegal continue statement: no surrounding iteration statement";
        help = "A `continue` statement can only be used within an enclosing `for`, `while` or `do while` ";
      }
      checksReport(this, LinterSyntaxSyntaxError.oxcError(it.span(), message).help_2(help));
      return;
    }
    let crossesFunction: boolean = false;
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: it }));
    let target: Ident | null = null;
    for (let outer = iterator.next(); outer !== null; outer = iterator.next()) {
      let ident: Ident | null;
      if (outer.kind === NodeKind.Func) {
        crossesFunction = true;
        ident = null;
      } else if (outer.kind === NodeKind.Stmt) {
        const outer2 = outer.value;
        const label2 = outer2.label();
        ident = label2 !== null && outer2.tag() === StmtTag.Labeled && label2.name.eq2(label.name) ? label2 : null;
      } else {
        ident = null;
      }
      if (ident !== null) {
        target = ident;
        break;
      }
    }
    let error: Pinned<LinterSyntaxSyntaxError>;
    if (target === null) {
      error = LinterSyntaxSyntaxError.oxcError(label.span(), "Use of undefined label");
    } else if (target !== null && crossesFunction) {
      error = LinterSyntaxSyntaxError.oxcError(label.span(), "Jump target cannot cross function boundary.");
    } else {
      if (target === null) unreachable();
      error = LinterSyntaxSyntaxError.oxcError(
        target.span(),
        "A `continue` statement can only jump to a label of an enclosing `for`, `while` or `do while` statement.",
      )
        .labelText_2("This is an non-iteration statement")
        .andString(label.span(), "for this label");
    }
    checksReport(this, error);
  }

  labels(this: Pinned<Checks>): void {
    if (checksLacks(this, ODD_JUMP)) return;
    const all = this.file.stmtsOf(StmtTag.Labeled);
    const labeled = pinned(new Vec<[StmtStmt, Name]>());
    for (const item of all) {
      const it = StmtStmt.fromRaw(this.file, item);
      const kind = it.kind();
      const stmt: [StmtStmt, Name] | null = kind.kind === StmtStmtKindTag.Labeled ? [it, kind.label] : null;
      if (stmt === null) continue;
      labeled.push(stmt);
    }
    // Walking up from each label of `a: b: c: ..` to look for a duplicate name is quadratic. Instead, visit the
    // labels from the outermost in and track the open ones by name. Nested labels in the same function share an
    // outermost label, which is part of the key.
    const end = labeled.length;
    const outermostFirst = pinned(new Vec<usize>());
    outermostFirst.reserve(end);
    for (let item = 0; item < end; item++) outermostFirst.push(item);
    sortPart(outermostFirst.room, 0, outermostFirst.length, (x, y) => {
      return orderOf(labeled.room[x][0].span().start, labeled.room[y][0].span().start);
    });
    const enclosingLabel = pinned(AncestorMemo.default<StmtStmt | null, StmtStmt | null | undefined>());
    const outermostOf = pinned(HashMap.default2<u32, u32, typeof OfU32>(OfU32));
    const open = pinned(HashMap.default2<[u32, Name], Pinned<Vec<usize>>, typeof OfU32AndNameName>(OfU32AndNameName));
    const firstOf2 = pinned(vecOf(filled<StmtStmt | null>(labeled.length, null)));
    for (const index of outermostFirst.all()) {
      const [it, label] = labeled.room[index];
      const enclosing = enclosingLabel.find_2({ kind: NodeKind.Stmt, value: it }, (given, parent) => {
        if (parent.kind === NodeKind.Func) return null;
        if (parent.kind === NodeKind.Stmt) {
          const outer = parent.value;
          if (outer.tag() === StmtTag.Labeled) return outer;
        }
        return undefined;
      });
      const stmt = enclosing !== undefined ? enclosing : null;
      const x: u32 | null = stmt !== null ? outermostOf.get(stmt.id) : null;
      const outermost = x ?? it.id;
      outermostOf.insert(it.id, outermost);
      const sameName = open.getOrInsertWith([outermost, label], () => new Vec<usize>(64));
      const start = it.span().start;
      while (sameName.length > 0 && labeled.room[sameName.room[sameName.length - 1]][0].span().end <= start) {
        if (sameName.length > 0) sameName.pop();
      }
      firstOf2.room[index] = sameName.length > 0 ? labeled.room[sameName.room[sameName.length - 1]][0] : null;
      sameName.push(index);
    }
    const stmts = labeled.all();
    const stmts2 = firstOf2.all();
    const count = Math.min(stmts.length, stmts2.length);
    for (let i = 0; i < count; i++) {
      const [it, label] = stmts[i];
      const first = stmts2[i];
      if (first === null) continue;
      if (this.isOxc) {
        const firstTokenSpan = checksTokenSpan(this, first.span().start);
        const again2 = checksTokenSpan(this, it.span().start);
        const error = pinned(checksRedeclared(this, "Label", label.bytes(), firstTokenSpan, again2));
        checksReport(this, error);
      } else {
        checksFail_VecU8(this, it.span().start, concat(letters("Label '"), label.bytes(), letters("' is already declared")));
      }
    }
  }
}
