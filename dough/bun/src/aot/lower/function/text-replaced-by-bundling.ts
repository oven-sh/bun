"use on demand";
"use among threads";
import { Buf, charIn, concat, utf8Of, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isAsciiDigit, isAsciiLetter, isSame, kept, startsWithText, storeWtf8 } from "../../../../rust/bytes.ts";
import { Formatter, numberAbs, numberIsSignPositive, shownFloat64 } from "../../../../rust/formatting.ts";
import { ThrownUsize, anyFrom } from "../../../../rust/lists.ts";
import { encodeUtf16Char } from "../../../../rust/rare.ts";
import { Pulled, Vec, mappedList, pinned, reversePart, searchBy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, ctz64, latin1, letters, rawEquals, u64, wrapU64 } from "dough";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { type Interner, KNOWN_eval, type SemaAtom } from "../../../sema/atom.ts";
import { type BoundInInArena, FnOwnerKind, ParentKind } from "../../../sema/bind/index.ts";
import { BindingTag } from "../../../sema/bind/runtime.ts";
import { ReplacedText } from "../../../sema/erasure/type-ranges.ts";
import { type Constant, ConstantKind, type Decision, DecisionKind, type Decisions, constantToDataValue } from "../../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FnBodyKind,
  FnKind,
  type IdList,
  OfExprId,
  OfStmtId,
  PatKindTag,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  VarKind,
  caseIdFrom,
  endOfExpr,
  exprIdCmp,
  fileInBranches,
  isParenthesized,
  patElemIdFrom,
  patPropIdFrom,
  startInsideParentheses,
  startOf,
  stmtIdFrom,
  stmtIdSome,
  varDeclIdFrom,
} from "../../../sema/hir.ts";
import { type DataValue, DataValueKind } from "../../../sema/hir-from-data.ts";
import { fileInTypeAssertionOperand } from "../../../sema/hir/expr-flags.ts";
import { fileInIsErasedStatement } from "../../../sema/hir/runtime-syntax.ts";
import type { FileInInArena } from "../../../sema/node.ts";

export function findTextReplacedByBundling(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  atoms: Pinned<Interner>,
  valuesFirstInText: Pinned<Vec<[ExprId, u8]>>,
  countsExecutions: boolean,
): Vec<ReplacedText> {
  const finder = pinned(
    new Finder(
      hir,
      bound,
      decisions.asFoldedByBunRun(),
      atoms,
      new Vec<ReplacedText>(),
      /* keptAlone */ HashMap.default2(OfExprId),
      /* opened */ HashSet.default2(OfExprId),
      /* definedAtHeads */ HashSet.default2(OfExprId),
      valuesFirstInText.moved(),
    ),
  );
  finder.addBranchesOfStatements();
  const folded = countsExecutions ? pinned(new Vec<u32>()) : pinned(finder.findOperatorsPrintedAsOneOperand());
  finder.addParenthesesAtHeads(folded.all());
  for (const expression of folded.all()) finder.addOperatorPrintedAsOneOperand(expression);
  finder.addDefinedNames();
  finder.endPrologues();
  return finder.replaced.moved();
}

class Finder implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly decisions: Pinned<Decisions>,
    readonly atoms: Pinned<Interner>,
    readonly replaced: Inline<Pinned<Vec<ReplacedText>>>,
    readonly keptAlone: Inline<Pinned<HashMap<ExprId, ExprId, typeof OfExprId>>>,
    readonly opened: Inline<Pinned<HashSet<ExprId, typeof OfExprId>>>,
    readonly definedAtHeads: Inline<Pinned<HashSet<ExprId, typeof OfExprId>>>,
    readonly valuesFirstInText: Inline<Pinned<Vec<[ExprId, u8]>>>,
  ) {}

  replace(this: Pinned<Finder>, start: u32, end: u32, text: Bytes): void {
    if (start < end || text.length !== 0) this.replaced.push(new ReplacedText(start, end, text));
  }

  leaveOut(this: Pinned<Finder>, start: u32, end: u32): void {
    this.replace(start, end, NOTHING);
  }

  byteAt(this: Pinned<Finder>, offset: u32): u8 | null {
    "use inline";
    const all = cowDeref_U8s(this.hir.text);
    return offset < all.length ? all[offset] : null;
  }

  addBranchesOfStatements(this: Pinned<Finder>): void {
    const { hir, bound, decisions } = this;
    const declared = this.findNamesDeclaredInBranches();
    const all = decisions.deadStmts;
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      let rest: u64 = word;
      const next = (): usize | null => {
        const position: usize | null = rest !== 0n ? part * 64 + ctz64(rest) : null;
        rest &= wrapU64(rest - 1n);
        return position;
      };
      for (let branch = next(); branch !== null; branch = next()) {
        const branch2 = branch >>> 0;
        const parentOfStmt = bound.parentOfStmt(branch2);
        if (parentOfStmt.kind !== ParentKind.Stmt) continue;
        const statement = parentOfStmt.value;
        const kind = hir.stmts[statement].kind;
        if (kind.kind !== StmtKindTag.If) continue;
        const { yes, no } = kind;
        if (decisions.isDeadStmt(statement)) continue;
        const names = declared.get(branch2);
        if (branch2 === no && names === null && this.canLoseElse(statement, yes)) {
          this.leaveOut(hir.stmts[yes].loc.end, hir.stmts[no].loc.end);
          continue;
        }
        let declaration: Pinned<Buf>;
        if (names !== null) {
          const names2 = mappedList<u32, Bytes>(names.all(), item => this.atoms.bytes(item));
          const buf = pinned(new Buf());
          let isFirst = true;
          for (const item of names2.all()) {
            if (!isFirst) buf.addShort(0x202cn, 2);
            isFirst = false;
            buf.add(item);
          }
          declaration = concat(letters("var "), buf.bytes());
        } else {
          declaration = new Buf();
        }
        const start = hir.stmts[branch2].start;
        const end = hir.stmts[branch2].loc.end;
        if (hir.stmts[branch2].kind.kind === StmtKindTag.Block) {
          if (declaration.length !== 0) {
            const declaration2 = pinned(concat(letters(" "), declaration.bytes(), letters("; ")));
            this.replace((start + 1) >>> 0, (start + 1) >>> 0, declaration2.bytes());
          }
          this.leaveOut((start + 1) >>> 0, (end - 1) >>> 0);
        } else if (this.byteAt((end - 1) >>> 0) === ch(";")) {
          this.replace(start, start, declaration.bytes());
          this.leaveOut(start, (end - 1) >>> 0);
        }
      }
    }
  }

  findNamesDeclaredInBranches(this: Pinned<Finder>): Pinned<HashMap<StmtId, Pinned<Vec<SemaAtom>>, typeof OfStmtId>> {
    const { hir, bound, decisions } = this;
    const declared = pinned(HashMap.default2<StmtId, Pinned<Vec<SemaAtom>>, typeof OfStmtId>(OfStmtId));
    const all = decisions.deadStmts;
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      let rest: u64 = word;
      const next = (): usize | null => {
        const position: usize | null = rest !== 0n ? part * 64 + ctz64(rest) : null;
        rest &= wrapU64(rest - 1n);
        return position;
      };
      for (let statement = next(); statement !== null; statement = next()) {
        const statement2 = statement >>> 0;
        const kind = hir.stmts[statement2].kind;
        if (kind.kind !== StmtKindTag.Var) continue;
        const declarations = kind.value;
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        const patterns = pinned(new Vec<u32>());
        for (let i = from; i < end; i++) {
          const item = varDeclIdFrom(i);
          if (hir.varDecls[item].kind !== VarKind.Var) continue;
          patterns.push(hir.varDecls[item].pat);
        }
        if (patterns.length === 0) continue;
        const branch = this.findBranchAround(statement2);
        if (branch === null) continue;
        const names = declared.getOrInsertWith(branch, () => new Vec<u32>());
        reversePart(patterns.room, 0, patterns.length);
        while (patterns.length > 0) {
          const pattern = patterns.pop();
          const kind = hir.pats[pattern].kind;
          switch (kind.kind) {
            case PatKindTag.Ident: {
              const name = kind.value;
              if (!names.all().includes(name)) {
                names.push(name);
                break;
              }
              break;
            }
            case PatKindTag.Missing:
              break;
            case PatKindTag.Object: {
              const properties = kind.value;
              const fromStart = properties.start;
              const end = (properties.start + properties.len) >>> 0;
              for (let i = end - 1; i >= fromStart; i--) patterns.push(hir.patProps[patPropIdFrom(i)].value);
              break;
            }
            case PatKindTag.Array: {
              const elements = kind.value;
              const fromStart = elements.start;
              const end = (elements.start + elements.len) >>> 0;
              for (let i = end - 1; i >= fromStart; i--) patterns.push(hir.patElems[patElemIdFrom(i)].pat);
              break;
            }
          }
        }
      }
    }
    for (const hoisted of bound.runtime.annexBFunctions()) {
      const owner = bound.fns[hoisted.function_].owner;
      if (owner.kind === FnOwnerKind.Stmt) {
        const statement = owner.value;
        if (decisions.isDeadStmt(statement)) {
          const branch = this.findBranchAround(statement);
          if (branch !== null) {
            const name = bound.symbol(hoisted.varSymbol).name;
            const names = declared.getOrInsertWith(branch, () => new Vec<u32>());
            if (!names.all().includes(name)) names.push(name);
          }
        }
      }
    }
    declared.retain_2((given, names) => names.length !== 0);
    return declared;
  }

  findBranchAround(this: Pinned<Finder>, statement: StmtId): StmtId | null {
    for (;;) {
      const parentOfStmt = this.bound.parentOfStmt(statement);
      if (parentOfStmt.kind !== ParentKind.Stmt) break;
      const parent = parentOfStmt.value;
      if (!this.decisions.isDeadStmt(parent)) return this.hir.stmts[parent].kind.kind === StmtKindTag.If ? statement : null;
      statement = parent;
    }
    return null;
  }

  canLoseElse(this: Pinned<Finder>, statement: StmtId, yes: StmtId): boolean {
    const hir = this.hir;
    for (;;) {
      const parentOfStmt = this.bound.parentOfStmt(statement);
      if (parentOfStmt.kind !== ParentKind.Stmt) break;
      const parent = parentOfStmt.value;
      const kind = hir.stmts[parent].kind;
      if (!(kind.kind === StmtKindTag.If && kind.no === statement)) break;
      statement = parent;
    }
    return this.isEnded(yes) && this.findStatementsAround(statement) !== null;
  }

  isEnded(this: Pinned<Finder>, statement: StmtId): boolean {
    const hir = this.hir;
    for (;;) {
      const kind = hir.stmts[statement].kind;
      let stmtId: StmtId;
      switch (kind.kind) {
        case StmtKindTag.If: {
          const yes = kind.yes;
          stmtId = stmtIdSome(kind.no) ?? yes;
          break;
        }
        case StmtKindTag.For:
          stmtId = kind.body;
          break;
        case StmtKindTag.ForIn:
          stmtId = kind.body;
          break;
        case StmtKindTag.ForOf:
          stmtId = kind.body;
          break;
        case StmtKindTag.While:
          stmtId = kind.body;
          break;
        case StmtKindTag.Labeled:
          stmtId = kind.body;
          break;
        case StmtKindTag.With:
          stmtId = kind.body;
          break;
        case StmtKindTag.Block:
        case StmtKindTag.Fn:
        case StmtKindTag.Class:
        case StmtKindTag.Switch:
        case StmtKindTag.Try:
          return true;
        default:
          return this.byteAt((hir.stmts[statement].loc.end - 1) >>> 0) === ch(";");
      }
      statement = stmtId;
    }
  }

  findStatementsAround(this: Pinned<Finder>, statement: StmtId): IdList<StmtId> | null {
    const hir = this.hir;
    const parentOfStmt = this.bound.parentOfStmt(statement);
    switch (parentOfStmt.kind) {
      case ParentKind.Stmt: {
        const parent = parentOfStmt.value;
        const kind = hir.stmts[parent].kind;
        if (kind.kind === StmtKindTag.Block) return kind.value;
        if (kind.kind === StmtKindTag.Switch) {
          const cases = kind.cases;
          const from = cases.start;
          const end = (cases.start + cases.len) >>> 0;
          let found: IdList<StmtId> | null = null as IdList<StmtId> | null;
          for (let i = from; i < end; i++) {
            const body = hir.cases[caseIdFrom(i)].body;
            const range = body.range();
            const all = hir.ids;
            const [rangeFrom, to] = range;
            if (anyFrom(rangeFrom, to, i2 => stmtIdFrom(all[i2]) === statement)) {
              found = body;
              break;
            }
          }
          return found;
        }
        return null;
      }
      case ParentKind.FnBody: {
        const function_ = parentOfStmt.value;
        const body = hir.fns[function_].body;
        if (body.kind === FnBodyKind.Block) return body.value;
        return null;
      }
      case ParentKind.File:
        return hir.body;
      default:
        return null;
    }
  }

  findOperatorsPrintedAsOneOperand(this: Pinned<Finder>): Vec<ExprId> {
    const { hir, bound, decisions } = this;
    const all = decisions.deadExprs;
    const goesOn = decisions.goesOnToTheRight;
    const folded = pinned(new Vec<u32>());
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      let rest: u64 = word;
      const next = (): usize | null => {
        const position: usize | null = rest !== 0n ? part * 64 + ctz64(rest) : null;
        rest &= wrapU64(rest - 1n);
        return position;
      };
      for (let item = next(); item !== null; item = next()) {
        const operand = item >>> 0;
        const parentOfExpr = bound.parentOfExpr(operand);
        const exprId = parentOfExpr.kind === ParentKind.Expr ? parentOfExpr.value : null;
        if (exprId === null) continue;
        if (decisions.isDeadExpr(exprId)) continue;
        folded.push(exprId);
      }
    }
    for (const item of goesOn) {
      if (decisions.isDeadExpr(item)) continue;
      folded.push(item);
    }
    sortPart(folded.room, 0, folded.length, (x, y) => exprIdCmp(x, y));
    folded.dedup((x, y) => x === y);
    folded.retain(given => {
      const printed = decisions.findOperandAloneInBunRun(hir, given);
      if (printed === null) return false;
      const kind = hir.exprs[given].kind;
      if (!(kind.kind === ExprKindTag.Binary && kind.left === printed)) this.keptAlone.insert(given, printed);
      return true;
    });
    return folded.moved();
  }

  findOperandKept(this: Pinned<Finder>, expression: ExprId): ExprId | null {
    return this.keptAlone.get(expression);
  }

  addOperatorPrintedAsOneOperand(this: Pinned<Finder>, expression: ExprId): void {
    const hir = this.hir;
    const kept2 = this.findOperandKept(expression);
    if (kept2 === null) {
      const kind = hir.exprs[expression].kind;
      if (kind.kind === ExprKindTag.Binary) {
        const { left, right } = kind;
        this.leaveOut(endOfExpr(hir, left), endOfExpr(hir, right));
      }
      return;
    }
    const inFront = this.opened.has(expression) ? letters("(") : this.wouldBeReference(expression, kept2) ? letters("0, ") : NOTHING;
    const start = startInsideParentheses(hir, expression);
    this.replace(start, startOf(hir, kept2), kept(inFront));
    this.leaveOut(endOfExpr(hir, kept2), hir.exprs[expression].end);
    for (const operator of this.findOperatorsThatWouldEndHeadOfLoop(expression, kept2).all()) {
      const start = startOf(hir, operator);
      const end = endOfExpr(hir, operator);
      this.replace(start, start, kept(letters("(")));
      this.replace(end, end, kept(letters(")")));
    }
  }

  addParenthesesAtHeads(this: Pinned<Finder>, folded: Lasting<ExprId[]>): void {
    const all = this.decisions.decided;
    const all2 = this.valuesFirstInText.all();
    const values = pinned(new Vec<u32>());
    values.reserve(all2.length);
    for (const item of all2) values.push(item[0]);
    const passed = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
    const valuesAll = values.all();
    const heads = pinned(new Vec<[u32, boolean]>());
    for (const item of folded) {
      const headThatStartsWith = this.findHeadThatStartsWith(item, passed);
      if (headThatStartsWith === null) continue;
      heads.push(headThatStartsWith);
    }
    for (const item of all) {
      const x = item[1];
      const holds =
        x.kind === DecisionKind.Data || (x.kind === DecisionKind.Constant && x.value.kind === ConstantKind.String)
          ? true
          : x.kind === DecisionKind.Constant && x.value.kind === ConstantKind.Number
            ? x.value.value < 0
            : false;
      if (!holds) continue;
      const expression = item[0];
      const headThatStartsWith = this.findHeadThatStartsWith(expression, passed);
      if (headThatStartsWith === null) continue;
      heads.push(headThatStartsWith);
    }
    for (const item of valuesAll) {
      const headThatStartsWith = this.findHeadThatStartsWith(item, passed);
      if (headThatStartsWith === null) continue;
      heads.push(headThatStartsWith);
    }
    for (const [head2, isStatement] of heads.all()) this.addParenthesesAtHead(head2, isStatement);
    for (const [head2, isStatement] of heads.all()) if (isStatement) this.endStatementInFront(head2);
  }

  endStatementInFront(this: Pinned<Finder>, head: ExprId): void {
    const hir = this.hir;
    const parentOfExpr = this.bound.parentOfExpr(head);
    if (parentOfExpr.kind !== ParentKind.Stmt) return;
    const statement = parentOfExpr.value;
    const statements = this.findStatementsAround(statement);
    if (statements === null) return;
    const firstByte = this.findFirstByte(head);
    if (
      firstByte !== null &&
      (firstByte === ch("(") ||
        firstByte === ch("[") ||
        firstByte === ch("`") ||
        firstByte === ch("+") ||
        firstByte === ch("-") ||
        firstByte === ch("/"))
    ) {
      const range: [usize, usize] = statements.range();
      const all: Lasting<u32[]> = hir.ids;
      const [from, to] = range;
      let sum: u32 | null = null;
      for (let i = from; i < to; i++) {
        const stmt = stmtIdFrom(all[i]);
        if (stmt === statement) break;
        if (fileInIsErasedStatement(hir, stmt)) continue;
        sum = stmt;
      }
      if (sum !== null && !this.isEnded(sum)) {
        const start = startOf(hir, head);
        this.replace(start, start, kept(letters(";")));
      }
    }
  }

  endPrologues(this: Pinned<Finder>): void {
    const hir = this.hir;
    for (const function_ of hir.fns) {
      const body = function_.body;
      if (body.kind !== FnBodyKind.Block) continue;
      const statements = body.value;
      const range = statements.range();
      const ids = hir.ids;
      const [from, to] = range;
      let behindPrologue: u32 | null = null;
      for (let i = from; i < to; i++) {
        const it = stmtIdFrom(ids[i]);
        if (!fileInIsErasedStatement(hir, it) && hir.stmts[it].kind.kind !== StmtKindTag.Directive) {
          behindPrologue = it;
          break;
        }
      }
      const stmtKind = behindPrologue !== null ? hir.stmts[behindPrologue].kind : null;
      if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Expr)) continue;
      const head = stmtKind.value;
      const firstByte = this.findFirstByte(head);
      if (firstByte !== null && (firstByte === 34 || firstByte === 39)) {
        const range = statements.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        let sum: [u32, u32] | null = null;
        for (let i = rangeFrom; i < to; i++) {
          const stmt = stmtIdFrom(ids[i]);
          const stmtKind = stmt < hir.stmts.length ? hir.stmts[stmt].kind : null;
          const stmtId: [StmtId, SemaAtom] | null =
            stmtKind !== null && stmtKind.kind === StmtKindTag.Directive ? [stmt, stmtKind.raw] : null;
          if (stmtId === null) continue;
          sum = stmtId;
        }
        const start = startOf(hir, head);
        // The first `;` only ends a directive that has none.
        if (sum === null || this.isEnded(sum[0])) {
          this.replace(start, start, kept(letters(";")));
        } else {
          this.replace(start, start, kept(letters(";;")));
        }
      }
    }
  }

  findFirstByte(this: Pinned<Finder>, first: ExprId): u8 | null {
    const hir = this.hir;
    for (;;) {
      let parenthesized = isParenthesized(hir, first);
      if (!parenthesized) {
        parenthesized = this.opened.has(first);
      }
      if (parenthesized) return ch("(");
      const values = this.valuesFirstInText;
      const kept = this.findOperandKept(first);
      if (kept !== null) {
        first = kept;
      } else {
        const index = searchBy(values.all(), x => exprIdCmp(x[0], first));
        if (!(index instanceof ThrownUsize)) return values.room[index][1];
        const kind = hir.exprs[first].kind;
        if (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot) {
          const printed = this.print(this.decisions.decision(first));
          if (printed !== null) {
            if (printed.length > 0) {
              const byte = printed.room[0];
              return byte === ch("{") ? ch("(") : byte;
            }
            return null;
          }
        }
        const operand = findFirstOperand(hir, first);
        if (operand !== null) {
          first = operand;
        } else {
          return this.byteAt(startInsideParentheses(hir, first));
        }
      }
    }
  }

  findHeadThatStartsWith(this: Pinned<Finder>, first: ExprId, passed: Pinned<HashSet<ExprId, typeof OfExprId>>): [ExprId, boolean] | null {
    const { hir, bound } = this;
    while (!isParenthesized(hir, first) && passed.insert(first)) {
      const parentOfExpr = bound.parentOfExpr(first);
      switch (parentOfExpr.kind) {
        case ParentKind.Expr: {
          const parent = parentOfExpr.value;
          const firstOfParent = this.findOperandKept(parent) ?? findFirstOperand(hir, parent);
          if (firstOfParent !== first) return null;
          first = parent;
          break;
        }
        case ParentKind.Stmt: {
          const statement = parentOfExpr.value;
          const isWhole = hir.stmts[statement].kind.kind === StmtKindTag.Expr;
          return isWhole && !this.isHeadOfLoop(statement) ? [first, true] : null;
        }
        case ParentKind.FnBody: {
          const function_ = parentOfExpr.value;
          const body = hir.fns[function_].body;
          const isBody = body.kind === FnBodyKind.Expr && body.value === first;
          return isBody ? [first, false] : null;
        }
        default:
          return null;
      }
    }
    return null;
  }

  isHeadOfLoop(this: Pinned<Finder>, statement: StmtId): boolean {
    const parentOfStmt = this.bound.parentOfStmt(statement);
    if (parentOfStmt.kind === ParentKind.Stmt) {
      const parent = parentOfStmt.value;
      const kind = this.hir.stmts[parent].kind;
      if (kind.kind === StmtKindTag.For && kind.init === statement) return true;
    }
    return false;
  }

  addParenthesesAtHead(this: Pinned<Finder>, first: ExprId, isStatement: boolean): void {
    const hir = this.hir;
    let folded: ExprId | null = null;
    let assignment: ExprId | null = null;
    while (!isParenthesized(hir, first)) {
      const kept2 = this.findOperandKept(first);
      if (kept2 !== null) {
        folded = first;
        assignment = null;
        first = kept2;
        continue;
      }
      if (this.decisions.decision(first).kind === DecisionKind.Data) {
        this.definedAtHeads.insert(first);
        return;
      }
      const kind = hir.exprs[first].kind;
      let needsParentheses: boolean;
      switch (kind.kind) {
        case ExprKindTag.Object:
          needsParentheses = true;
          break;
        case ExprKindTag.Fn: {
          const function_ = kind.value;
          needsParentheses = isStatement && hir.fns[function_].kind !== FnKind.Arrow;
          break;
        }
        case ExprKindTag.Class:
          needsParentheses = isStatement;
          break;
        default:
          needsParentheses = false;
      }
      if (needsParentheses && folded !== null) {
        const end = hir.exprs[assignment ?? first].end;
        this.opened.insert(folded);
        this.replace(end, end, kept(letters(")")));
        return;
      }
      assignment = hir.exprs[first].kind.kind === ExprKindTag.Assign ? first : null;
      const operand = findFirstOperand(hir, first);
      if (operand !== null) {
        first = operand;
      } else {
        return;
      }
    }
  }

  wouldBeReference(this: Pinned<Finder>, expression: ExprId, kept: ExprId): boolean {
    const hir = this.hir;
    const parentOfExpr = this.bound.parentOfExpr(expression);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const parent = parentOfExpr.value;
    const user = hir.exprs[parent].kind;
    const isCallee =
      user.kind === ExprKindTag.Call && hir.calls[user.value].callee === expression
        ? true
        : user.kind === ExprKindTag.TaggedTemplate && hir.calls[user.value].callee === expression
          ? true
          : false;
    for (;;) {
      const operand = this.findOperandKept(kept);
      if (operand === null) break;
      kept = operand;
    }
    const kind = hir.exprs[kept].kind;
    if ((kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) && user.kind === ExprKindTag.Unary) {
      return user.op === UnOp.Delete;
    }
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) return isCallee;
    if (kind.kind === ExprKindTag.Ident && user.kind === ExprKindTag.Call) {
      const name = kind.value;
      return isCallee && name === KNOWN_eval;
    }
    if (kind.kind === ExprKindTag.Ident && user.kind === ExprKindTag.Unary) {
      return user.op === UnOp.Typeof && this.bound.binding(kept).kind === BindingTag.Free;
    }
    return false;
  }

  findOperatorsThatWouldEndHeadOfLoop(this: Pinned<Finder>, expression: ExprId, kept: ExprId): Vec<ExprId> {
    const hir = this.hir;
    const found = pinned(new Vec<u32>());
    if (hir.exprs[expression].kind.kind !== ExprKindTag.Cond) return found.moved();
    const operands = pinned(vecOf<u32>([kept]));
    while (operands.length > 0) {
      const operand = operands.pop();
      if (isParenthesized(hir, operand)) continue;
      const kind = hir.exprs[operand].kind;
      switch (kind.kind) {
        case ExprKindTag.Binary:
          if (kind.op === BinOp.In) {
            found.push(operand);
            break;
          }
          operands.pushAll(kind.left, kind.right);
          break;
        case ExprKindTag.Cond: {
          if (this.keptAlone.has(operand)) break;
          operands.pushAll(kind.test, fileInBranches(hir, kind.branches).no);
          break;
        }
        case ExprKindTag.Assign:
          operands.push(kind.value);
          break;
        case ExprKindTag.Unary:
          operands.push(kind.operand);
          break;
        case ExprKindTag.Await: {
          const operand = kind.value;
          operands.push(operand);
          break;
        }
        case ExprKindTag.Spread: {
          const operand = kind.value;
          operands.push(operand);
          break;
        }
        case ExprKindTag.Yield: {
          const operand = kind.value;
          operands.push(operand);
          break;
        }
        case ExprKindTag.Fn: {
          const function_ = kind.value;
          const body = hir.fns[function_].body;
          if (body.kind === FnBodyKind.Expr) {
            const body2 = body.value;
            operands.push(body2);
          }
          break;
        }
      }
    }
    if (found.length !== 0 && !this.standsOpenInHeadOfLoop(expression)) found.length = 0;
    return found.moved();
  }

  standsOpenInHeadOfLoop(this: Pinned<Finder>, expression: ExprId): boolean {
    const { hir, bound } = this;
    while (!isParenthesized(hir, expression)) {
      const parentOfExpr = bound.parentOfExpr(expression);
      let parent: ExprId;
      switch (parentOfExpr.kind) {
        case ParentKind.Expr:
          parent = parentOfExpr.value;
          break;
        case ParentKind.FnBody: {
          const function_ = parentOfExpr.value;
          const owner = bound.fns[function_].owner;
          if (owner.kind === FnOwnerKind.Expr) {
            parent = owner.value;
          } else {
            return false;
          }
          break;
        }
        case ParentKind.VarInit: {
          const declaration = parentOfExpr.value;
          return this.isHeadOfLoop(bound.varStmt[declaration]);
        }
        case ParentKind.Stmt: {
          const statement = parentOfExpr.value;
          return this.isHeadOfLoop(statement);
        }
        default:
          return false;
      }
      const kind = hir.exprs[parent].kind;
      switch (kind.kind) {
        case ExprKindTag.Binary:
        case ExprKindTag.Unary:
        case ExprKindTag.Await:
        case ExprKindTag.Yield:
        case ExprKindTag.Fn:
          break;
        case ExprKindTag.Assign:
          if (kind.value !== expression) return false;
          break;
        case ExprKindTag.Cond:
          if (fileInBranches(hir, kind.branches).yes === expression) return false;
          break;
        default:
          if (fileInTypeAssertionOperand(hir, parent) !== expression) return false;
      }
      expression = parent;
    }
    return false;
  }

  addDefinedNames(this: Pinned<Finder>): void {
    const { hir, bound, decisions } = this;
    const all = decisions.decided;
    for (const [expression, decision] of all) {
      switch (hir.exprs[expression].kind.kind) {
        case ExprKindTag.Ident:
          if (bound.binding(expression).kind === BindingTag.Symbol) {
            if (!(decision.kind !== DecisionKind.Constant || decisions.isConstantInBunRun(hir, expression))) continue;
            break;
          }
          break;
        case ExprKindTag.Dot:
          break;
        case ExprKindTag.Call:
          if (!decisions.isConstantInBunRun(hir, expression)) continue;
          break;
        default:
          continue;
      }
      const parentOfExpr = bound.parentOfExpr(expression);
      const isShorthand = parentOfExpr.kind === ParentKind.Prop && hir.props[parentOfExpr.value].kind === PropKind.Shorthand;
      if (!isShorthand) {
        this.addDefined(expression, decision);
      } else {
        const printed = this.print(decision);
        if (printed !== null) {
          const end = hir.exprs[expression].end;
          const buffer = pinned(concat(letters(": "), printed.bytes()));
          this.replace(end, end, buffer.bytes());
        }
      }
    }
  }

  addDefined(this: Pinned<Finder>, expression: ExprId, decision: Decision): void {
    for (;;) {
      if (decision.kind !== DecisionKind.Constant) break;
      const constant = decision.value;
      const parentOfExpr = this.bound.parentOfExpr(expression);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const parent = parentOfExpr.value;
      const kind = this.hir.exprs[parent].kind;
      if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not)) break;
      const isTruthy = this.isTruthy(constant);
      if (isTruthy === null) break;
      expression = parent;
      decision = { kind: DecisionKind.Constant, value: { kind: ConstantKind.Boolean, value: !isTruthy } } as Decision;
    }
    const start = startInsideParentheses(this.hir, expression);
    const end = this.hir.exprs[expression].end;
    const all = cowDeref_U8s(this.hir.text);
    const written = start <= end && end <= all.length ? all.subarray(start, end) : null;
    const printed = this.print(decision);
    if (printed !== null) {
      let printed2 = printed;
      if (written !== null && !isSame(written, printed2.bytes())) {
        const inFront = this.byteAt((start - 1) >>> 0);
        if (this.needsParentheses(expression, printed2.bytes())) {
          printed2 = concat(letters("("), printed2.bytes(), letters(")"));
        } else if (startsWithText(printed2.bytes(), "-") && inFront === ch("-")) {
          printed2.insert(0, ch(" "));
        } else if (printed2.bytes().every(x => isAsciiDigit(x)) && this.byteAt(end) === ch(".")) {
          printed2.push(ch(" "));
        }
        this.replace(start, end, printed2.bytes());
      }
    }
  }

  needsParentheses(this: Pinned<Finder>, expression: ExprId, printed: Bytes): boolean {
    const hir = this.hir;
    if (isParenthesized(hir, expression)) return false;
    const parentOfExpr = this.bound.parentOfExpr(expression);
    const parent: ExprKind = parentOfExpr.kind === ParentKind.Expr ? hir.exprs[parentOfExpr.value].kind : { kind: ExprKindTag.Missing };
    if (printed.length > 0 && printed[0] === ch("{")) {
      return this.definedAtHeads.has(expression);
    }
    if (printed.length > 0 && printed[0] === ch("-")) {
      if (parent.kind === ExprKindTag.Dot || parent.kind === ExprKindTag.Index) {
        return parent.obj === expression;
      }
      if (parent.kind === ExprKindTag.Binary) {
        const { op, left } = parent;
        return op === BinOp.Pow && left === expression;
      }
      return false;
    }
    return false;
  }

  isTruthy(this: Pinned<Finder>, constant: Constant): boolean | null {
    let holds: boolean;
    switch (constant.kind) {
      case ConstantKind.Undefined:
      case ConstantKind.Null:
        holds = false;
        break;
      case ConstantKind.Boolean:
        holds = constant.value;
        break;
      case ConstantKind.Number: {
        const number = constant.value;
        holds = number !== 0 && rawEquals(number, number);
        break;
      }
      case ConstantKind.String: {
        const text = constant.value;
        holds = this.atoms.bytes(text).length !== 0;
        break;
      }
      case ConstantKind.BigInt:
        return null;
    }
    return holds;
  }

  print(this: Pinned<Finder>, decision: Decision): Pinned<Buf> | null {
    let printed: Pinned<Buf> = new Buf();
    switch (decision.kind) {
      case DecisionKind.Constant: {
        const constant = decision.value;
        if (this.printData(constantToDataValue(constant), printed) === null) return null;
        break;
      }
      case DecisionKind.Data: {
        const data = decision.value;
        if (this.printData(data, printed) === null) return null;
        break;
      }
      case DecisionKind.GlobalPath: {
        const path = decision.value;
        const names = mappedList<SemaAtom, Bytes>(path, item => this.atoms.bytes(item));
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const name of names.all()) {
          if (!isFirst) buf.push(ch("."));
          isFirst = false;
          buf.add(name);
        }
        printed = buf;
        break;
      }
      case DecisionKind.Unknown:
      case DecisionKind.DeferredData:
        return null;
    }
    return printed;
  }

  printData(this: Pinned<Finder>, data: DataValue, printed: Pinned<Buf>): true | null {
    switch (data.kind) {
      case DataValueKind.Undefined:
        printed.addText("undefined");
        break;
      case DataValueKind.Null:
        printed.addShort(0x6c6c756en, 4);
        break;
      case DataValueKind.Boolean:
        printed.addText(String(data.value));
        break;
      case DataValueKind.Number: {
        const number = data.value;
        const numberAbs2 = numberAbs(+number);
        if ((numberAbs2 >= 0.000001 && numberAbs2 < 1000000000000000) || (number === 0 && numberIsSignPositive(+number))) {
          printed.addText(shownFloat64(number, null));
          break;
        }
        return null;
      }
      case DataValueKind.BigInt:
      case DataValueKind.Temporal:
        return null;
      case DataValueKind.String: {
        const text = data.value;
        if (printString(this.atoms.bytes(text), true, printed) === null) return null;
        break;
      }
      case DataValueKind.Array: {
        const elements = data.value;
        printed.push(ch("["));
        for (let index = 0; index < elements.length; index++) {
          const element = elements[index];
          if (index > 0) printed.addShort(0x202cn, 2);
          if (this.printData(element, printed) === null) return null;
        }
        printed.push(ch("]"));
        break;
      }
      case DataValueKind.Object: {
        if (data.value.length === 0) {
          printed.addShort(0x7d7bn, 2);
          break;
        }
        const properties = data.value;
        printed.addShort(0x207bn, 2);
        for (let index = 0; index < properties.length; index++) {
          const [key, value] = properties[index];
          if (index > 0) printed.addShort(0x202cn, 2);
          const key2 = this.atoms.bytes(key);
          if (isPlainIdentifier(key2)) {
            printed.add(key2);
          } else if (printString(key2, false, printed) === null) return null;
          printed.addShort(0x203an, 2);
          if (this.printData(value, printed) === null) return null;
        }
        printed.addShort(0x7d20n, 2);
        break;
      }
    }
    return true;
  }
}

function findFirstOperand(hir: Pinned<FileInInArena>, expression: ExprId): ExprId | null {
  const kind = hir.exprs[expression].kind;
  let call: CallId;
  switch (kind.kind) {
    case ExprKindTag.Dot:
      return kind.obj;
    case ExprKindTag.Index:
      return kind.obj;
    case ExprKindTag.Binary:
      return kind.left;
    case ExprKindTag.Assign:
      return kind.target;
    case ExprKindTag.Cond:
      return kind.test;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
        return kind.operand;
      }
      return null;
    case ExprKindTag.As:
      return kind.expr;
    case ExprKindTag.Satisfies:
      return kind.expr;
    case ExprKindTag.Instantiation:
      return kind.expr;
    case ExprKindTag.AsConst:
      return kind.value;
    case ExprKindTag.NonNull:
      return kind.value;
    case ExprKindTag.Call:
      call = kind.value;
      break;
    case ExprKindTag.TaggedTemplate:
      call = kind.value;
      break;
    default:
      return null;
  }
  return hir.calls[call].callee;
}

function isPlainIdentifier(name: Bytes): boolean {
  const isStart = (byte: u8): boolean => isAsciiLetter(byte) || byte === 95 || byte === 36;
  if (name.length >= 1) {
    const first = name[0];
    const rest = name.subarray(1);
    return isStart(first) && rest.every(x => isStart(x) || isAsciiDigit(x));
  }
  return false;
}

function printString(text: Bytes, allowsBacktick: boolean, printed: Pinned<Buf>): true | null {
  if (!isUtf8(text)) return null;
  const text2 = latin1(text);
  const count = (wanted: u8): usize => {
    let count2 = 0;
    for (let i = 0; i < text2.length; i++) {
      if (text2.charCodeAt(i) !== wanted) continue;
      count2++;
    }
    return count2;
  };
  const single = count(ch("'"));
  const double = count(ch('"'));
  const count2 = Math.min(text2.length, text2.length - 1);
  const count3 = count(ch("`"));
  let count4 = 0;
  for (let i = 0; i < count2; i++) {
    const charCodeAt = text2.charCodeAt(i);
    const item = text2.charCodeAt(1 + i);
    if (!(charCodeAt === ch("$") && item === ch("{"))) continue;
    count4++;
  }
  const backtick = count3 + count4;
  const quote = allowsBacktick && backtick < Math.min(single, double) ? ch("`") : single < double ? ch("'") : ch('"');
  const push = (part: string): void => {
    printed.addText(part);
  };
  const room = zeros(4);
  const length = storeWtf8(room, quote);
  push(latin1(room.subarray(0, length)));
  const characters = new Pulled<u32>(
    [],
    (function* (): Generator<u32> {
      for (let next: usize = 0; next < text2.length;) {
        const found = charIn(text2, next);
        next = next + found[1];
        yield found[0];
      }
    })(),
  );
  for (;;) {
    const character = characters.has() ? characters.take() : null;
    if (character === null) break;
    matched: {
      switch (character) {
        case ch("\\"):
          push("\\\\");
          break matched;
        case ch("$"):
          if (quote === ch("`") && (characters.has() ? characters.peek() : null) === ch("{")) {
            push("\\$");
            break matched;
          }
          break;
      }
      if (character === quote) {
        push(`\\${utf8Of(character)}`);
        break matched;
      }
      if (character >= ch(" ") && character <= ch("~")) {
        const room: Bytes = zeros(4);
        const length = storeWtf8(room, character);
        push(latin1(room.subarray(0, length)));
        break matched;
      }
      if (character < 160) return null;
      if (character <= 255) {
        const how = Formatter.with(1761607712, 2, null);
        push(`\\x${how.number(character.toString(16).toUpperCase(), "0x")}`);
        break matched;
      }
      const all: Lasting<u16[]> = encodeUtf16Char(character, [0, 0]);
      for (let i = 0; i < all.length; i++) {
        const how = Formatter.with(1761607712, 4, null);
        push(`\\u${how.number(all[i].toString(16).toUpperCase(), "0x")}`);
      }
    }
  }
  const room2: Bytes = zeros(4);
  const length2 = storeWtf8(room2, quote);
  push(latin1(room2.subarray(0, length2)));
  return true;
}
