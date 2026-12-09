"use on demand";
import { Ref } from "../../../rust/core.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import type { Ast } from "../../ast/ast-result.ts";
import { type BArray, BKind, type BObject, getValueOfB_2, getValueOfB_3 } from "../../ast/b.ts";
import type { Binding } from "../../ast/binding.ts";
import type {
  Arrow,
  Await,
  Binary,
  Call,
  Dot,
  EArray,
  EFunction,
  EObject,
  If as AstEIf,
  Import as AstEImport,
  Index,
  JSXElement,
  New,
  Spread,
  Template,
  Unary,
  Yield,
} from "../../ast/e.ts";
import {
  DataKind as AstExprDataKind,
  type Expr,
  getValueOfData as exprGetValueOfData,
  getValueOfData_10 as exprGetValueOfData_10,
  getValueOfData_11 as exprGetValueOfData_11,
  getValueOfData_12 as exprGetValueOfData_12,
  getValueOfData_13 as exprGetValueOfData_13,
  getValueOfData_14 as exprGetValueOfData_14,
  getValueOfData_15 as exprGetValueOfData_15,
  getValueOfData_16 as exprGetValueOfData_16,
  getValueOfData_17 as exprGetValueOfData_17,
  getValueOfData_18 as exprGetValueOfData_18,
  getValueOfData_19 as exprGetValueOfData_19,
  getValueOfData_2 as exprGetValueOfData_2,
  getValueOfData_20 as exprGetValueOfData_20,
  getValueOfData_3 as exprGetValueOfData_3,
  getValueOfData_4 as exprGetValueOfData_4,
  getValueOfData_5 as exprGetValueOfData_5,
  getValueOfData_6 as exprGetValueOfData_6,
  getValueOfData_9 as exprGetValueOfData_9,
} from "../../ast/expr.ts";
import type { Class as AstGClass, ClassStaticBlock, Decl, Fn } from "../../ast/g.ts";
import { LOC_EMPTY } from "../../ast/index.ts";
import { type StmtOrExpr, StmtOrExprKind, getValueOfStmtOrExpr, getValueOfStmtOrExpr_2, storeRefAsPtr } from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import {
  Block,
  type Class as AstSClass,
  type DoWhile,
  type ExportClause,
  type ExportDefault,
  type ExportFrom,
  type For,
  type ForIn,
  type ForOf,
  type If as AstSIf,
  type Import as AstSImport,
  type Label,
  Local,
  type Return,
  type SExpr,
  type SFunction,
  type Switch,
  type Throw,
  type Try,
  type While,
  type With,
} from "../../ast/s.ts";
import {
  DataKind as AstStmtDataKind,
  Stmt,
  getValueOfData as stmtGetValueOfData,
  getValueOfData_10 as stmtGetValueOfData_10,
  getValueOfData_11 as stmtGetValueOfData_11,
  getValueOfData_12 as stmtGetValueOfData_12,
  getValueOfData_13 as stmtGetValueOfData_13,
  getValueOfData_14 as stmtGetValueOfData_14,
  getValueOfData_15 as stmtGetValueOfData_15,
  getValueOfData_16 as stmtGetValueOfData_16,
  getValueOfData_17 as stmtGetValueOfData_17,
  getValueOfData_18 as stmtGetValueOfData_18,
  getValueOfData_19 as stmtGetValueOfData_19,
  getValueOfData_2 as stmtGetValueOfData_2,
  getValueOfData_20 as stmtGetValueOfData_20,
  getValueOfData_21,
  getValueOfData_3 as stmtGetValueOfData_3,
  getValueOfData_4 as stmtGetValueOfData_4,
  getValueOfData_5 as stmtGetValueOfData_5,
  getValueOfData_6 as stmtGetValueOfData_6,
  getValueOfData_7,
  getValueOfData_8,
  getValueOfData_9 as stmtGetValueOfData_9,
} from "../../ast/stmt.ts";
import { astAllocVec } from "../../bun-alloc/index.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";

export function relayout(ast: Pinned<Ast>, split: boolean): void {
  const cx = new Cx(split);
  for (const part of ast.parts.all()) {
    const ref = new Ref<Lasting<Stmt[]>>(part.stmts);
    stmtList(cx, ref);
    part.stmts = ref.value;
  }
}

class Cx implements Value {
  constructor(readonly split: boolean) {}
}

/** Short literals and clauses on one line, longer ones one entry per line — decided by count, never by source. */
const ONE_LINE_MAX: usize = 3;

function stmtList(arena: Cx, list: Ref<Lasting<Stmt[]>>): void {
  const stmts = list.value;
  let needs = arena.split;
  if (needs) {
    const found = stmts.some(item => {
      const data = item.data;
      if (data.kind === AstStmtDataKind.SLocal) return storeRefAsPtr<Pinned<Local>>(data.value)!.decls.length > 1;
      if (data.kind === AstStmtDataKind.SExpr) {
        const data2 = storeRefAsPtr<Pinned<SExpr>>(data.value)!.value.data;
        if (data2.kind === AstExprDataKind.EBinary && storeRefAsPtr<Pinned<Binary>>(data2.value)!.op === Code.BinComma) return true;
        return false;
      }
      return false;
    });
    needs = found;
  }
  for (let i = 0; i < stmts.length; i++) {
    const ref = new Ref<Stmt>(stmts[i]);
    stmt(arena, ref);
    stmts[i] = ref.value;
  }
  if (!needs) return;
  const out = pinned(roomy<Stmt>(stmts.length * 2));
  for (const s of stmts) {
    const data = s.data;
    if (data.kind === AstStmtDataKind.SLocal && storeRefAsPtr<Pinned<Local>>(data.value)!.decls.length > 1) {
      const l = data.value;
      for (const d of storeRefAsPtr<Pinned<Local>>(l)!.decls.all()) {
        const decls = pinned(astAllocVec<Pinned<Decl>>());
        decls.push(d.copy());
        out.push(
          Stmt.allocate(
            pinned(
              new Local(
                storeRefAsPtr<Pinned<Local>>(l)!.kind,
                decls.moved(),
                storeRefAsPtr<Pinned<Local>>(l)!.isExport,
                storeRefAsPtr<Pinned<Local>>(l)!.origin,
              ),
            ),
            s.loc,
          ),
        );
      }
    } else if (data.kind === AstStmtDataKind.SExpr) {
      const x = data.value;
      const leaves = pinned(new Vec<Expr>());
      commaLeaves(storeRefAsPtr<Pinned<SExpr>>(x)!.value, leaves);
      if (leaves.length > 1) {
        for (const e of leaves.all()) out.push(Stmt.allocateExpr(e));
      } else {
        out.push(s);
      }
    } else {
      out.push(s);
    }
  }
  list.value = allocSliceCopy(out.all());
}

/** `a, b, c, …` parses as a left-leaning spine; walk it with a stack, not the call stack. */
function commaLeaves(e: Expr, out: Pinned<Vec<Expr>>): void {
  const rights = pinned(new Vec<Expr>());
  let cur = e;
  for (;;) {
    const data = cur.data;
    if (data.kind === AstExprDataKind.EBinary && storeRefAsPtr<Pinned<Binary>>(data.value)!.op === Code.BinComma) {
      const b = data.value;
      rights.push(storeRefAsPtr<Pinned<Binary>>(b)!.right);
      cur = storeRefAsPtr<Pinned<Binary>>(b)!.left;
    } else {
      break;
    }
  }
  out.push(cur);
  const all = rights.all();
  for (let i = all.length - 1; i >= 0; i--) out.push(all[i]);
}

/** A body position holds one statement; when splitting turns it into several, wrap them in a block. */
function body(arena: Cx, s: Ref<Stmt>): void {
  if (s.value.data.kind === AstStmtDataKind.SBlock) {
    const block = storeRefAsPtr<Pinned<Block>>(getValueOfData_7(s.value.data))!;
    const ref = new Ref<Lasting<Stmt[]>>(block.stmts);
    stmtList(arena, ref);
    block.stmts = ref.value;
    return;
  }
  const one: Lasting<Stmt[]> = [s.value];
  let stmts = one;
  const ref = new Ref<Lasting<Stmt[]>>(stmts);
  stmtList(arena, ref);
  stmts = ref.value;
  if (stmts.length > 1) s.value = Stmt.allocate(pinned(new Block(stmts, LOC_EMPTY)), s.value.loc);
}

function func(arena: Cx, f: Pinned<Fn>): void {
  for (const arg of f.args) {
    const ref = new Ref<Binding>(arg.binding);
    binding(arena, ref);
    arg.binding = ref.value;
    const ref2 = new Ref<Expr | null>(arg.default_);
    optExpr(arena, ref2);
    arg.default_ = ref2.value;
  }
  const ref = new Ref<Lasting<Stmt[]>>(f.body.stmts);
  stmtList(arena, ref);
  f.body = f.body.withStmts(ref.value);
}

function pmDiffRelayoutClass(arena: Cx, c: Pinned<AstGClass>): void {
  const ref = new Ref<Expr | null>(c.extends_);
  optExpr(arena, ref);
  c.extends_ = ref.value;
  for (const p of c.properties) {
    const ref = new Ref<Expr | null>(p.key);
    optExpr(arena, ref);
    p.key = ref.value;
    const ref2 = new Ref<Expr | null>(p.value);
    optExpr(arena, ref2);
    p.value = ref2.value;
    const ref3 = new Ref<Expr | null>(p.initializer);
    optExpr(arena, ref3);
    p.initializer = ref3.value;
    const block = p.classStaticBlock;
    if (block !== null) {
      let list = storeRefAsPtr<Pinned<ClassStaticBlock>>(p.classStaticBlock!)!.stmts.all();
      const ref = new Ref<Lasting<Stmt[]>>(list);
      stmtList(arena, ref);
      list = ref.value;
      if (list.length !== storeRefAsPtr<Pinned<ClassStaticBlock>>(p.classStaticBlock!)!.stmts.length) {
        storeRefAsPtr<Pinned<ClassStaticBlock>>(p.classStaticBlock!)!.stmts.length = 0;
        storeRefAsPtr<Pinned<ClassStaticBlock>>(p.classStaticBlock!)!.stmts.add(list);
      }
    }
  }
}

function binding(arena: Cx, b: Ref<Binding>): void {
  switch (b.value.data.kind) {
    case BKind.BArray: {
      const next = storeRefAsPtr<Pinned<BArray>>(getValueOfB_2(b.value.data))!.items.length <= 8;
      storeRefAsPtr<Pinned<BArray>>(getValueOfB_2(b.value.data))!.isSingleLine = next;
      for (const item of storeRefAsPtr<Pinned<BArray>>(getValueOfB_2(b.value.data))!.items) {
        const ref = new Ref<Binding>(item.binding);
        binding(arena, ref);
        item.binding = ref.value;
        const ref2 = new Ref<Expr | null>(item.defaultValue);
        optExpr(arena, ref2);
        item.defaultValue = ref2.value;
      }
      return;
    }
    case BKind.BObject: {
      const next = storeRefAsPtr<Pinned<BObject>>(getValueOfB_3(b.value.data))!.properties.length <= ONE_LINE_MAX;
      storeRefAsPtr<Pinned<BObject>>(getValueOfB_3(b.value.data))!.isSingleLine = next;
      for (const p of storeRefAsPtr<Pinned<BObject>>(getValueOfB_3(b.value.data))!.properties) {
        const ref = new Ref<Expr>(p.key);
        expr(arena, ref);
        p.key = ref.value;
        const ref2 = new Ref<Binding>(p.value);
        binding(arena, ref2);
        p.value = ref2.value;
        const ref3 = new Ref<Expr | null>(p.defaultValue);
        optExpr(arena, ref3);
        p.defaultValue = ref3.value;
      }
      return;
    }
    case BKind.BIdentifier:
    case BKind.BMissing:
      return;
  }
}

function optExpr(arena: Cx, e: Ref<Expr | null>): void {
  "use inline";
  if (e.value !== null) {
    const ref = new Ref<Expr>(e.value);
    expr(arena, ref);
    e.value = ref.value;
  }
}

function stmt(arena: Cx, s: Ref<Stmt>): void {
  switch (s.value.data.kind) {
    case AstStmtDataKind.SBlock: {
      const block = storeRefAsPtr<Pinned<Block>>(getValueOfData_7(s.value.data))!;
      const ref = new Ref<Lasting<Stmt[]>>(block.stmts);
      stmtList(arena, ref);
      block.stmts = ref.value;
      return;
    }
    case AstStmtDataKind.SClass:
      pmDiffRelayoutClass(arena, storeRefAsPtr<Pinned<AstSClass>>(stmtGetValueOfData_6(s.value.data))!.class_);
      return;
    case AstStmtDataKind.SDoWhile: {
      const dowhile = storeRefAsPtr<Pinned<DoWhile>>(getValueOfData_8(s.value.data))!;
      const ref = new Ref<Stmt>(dowhile.body);
      body(arena, ref);
      dowhile.body = ref.value;
      const dowhile2 = storeRefAsPtr<Pinned<DoWhile>>(getValueOfData_8(s.value.data))!;
      const ref2 = new Ref<Expr>(dowhile2.test);
      expr(arena, ref2);
      dowhile2.test = ref2.value;
      return;
    }
    case AstStmtDataKind.SExportDefault: {
      const exportdefault = storeRefAsPtr<Pinned<ExportDefault>>(stmtGetValueOfData_9(s.value.data))!;
      if (exportdefault.value.kind === StmtOrExprKind.Stmt) {
        const ref = new Ref<Stmt>(getValueOfStmtOrExpr_2(exportdefault.value));
        stmt(arena, ref);
        exportdefault.value = { kind: StmtOrExprKind.Stmt, value: ref.value } as StmtOrExpr;
        return;
      }
      const ref = new Ref<Expr>(getValueOfStmtOrExpr(exportdefault.value));
      expr(arena, ref);
      exportdefault.value = { kind: StmtOrExprKind.Expr, value: ref.value } as StmtOrExpr;
      return;
    }
    case AstStmtDataKind.SExpr: {
      const sexpr = storeRefAsPtr<Pinned<SExpr>>(stmtGetValueOfData_3(s.value.data))!;
      const ref = new Ref<Expr>(sexpr.value);
      expr(arena, ref);
      sexpr.value = ref.value;
      return;
    }
    case AstStmtDataKind.SForIn: {
      const forin = storeRefAsPtr<Pinned<ForIn>>(stmtGetValueOfData_10(s.value.data))!;
      const ref = new Ref<Stmt>(forin.init);
      stmt(arena, ref);
      forin.init = ref.value;
      const forin2 = storeRefAsPtr<Pinned<ForIn>>(stmtGetValueOfData_10(s.value.data))!;
      const ref2 = new Ref<Expr>(forin2.value);
      expr(arena, ref2);
      forin2.value = ref2.value;
      const forin3 = storeRefAsPtr<Pinned<ForIn>>(stmtGetValueOfData_10(s.value.data))!;
      const ref3 = new Ref<Stmt>(forin3.body);
      body(arena, ref3);
      forin3.body = ref3.value;
      return;
    }
    case AstStmtDataKind.SForOf: {
      const forof = storeRefAsPtr<Pinned<ForOf>>(stmtGetValueOfData_11(s.value.data))!;
      const ref = new Ref<Stmt>(forof.init);
      stmt(arena, ref);
      forof.init = ref.value;
      const forof2 = storeRefAsPtr<Pinned<ForOf>>(stmtGetValueOfData_11(s.value.data))!;
      const ref2 = new Ref<Expr>(forof2.value);
      expr(arena, ref2);
      forof2.value = ref2.value;
      const forof3 = storeRefAsPtr<Pinned<ForOf>>(stmtGetValueOfData_11(s.value.data))!;
      const ref3 = new Ref<Stmt>(forof3.body);
      body(arena, ref3);
      forof3.body = ref3.value;
      return;
    }
    case AstStmtDataKind.SFor: {
      const for_ = storeRefAsPtr<Pinned<For>>(stmtGetValueOfData_12(s.value.data))!;
      if (for_.init !== null) {
        const ref = new Ref<Stmt>(for_.init);
        stmt(arena, ref);
        for_.init = ref.value;
      }
      const for2 = storeRefAsPtr<Pinned<For>>(stmtGetValueOfData_12(s.value.data))!;
      const ref = new Ref<Expr | null>(for2.test);
      optExpr(arena, ref);
      for2.test = ref.value;
      const for3 = storeRefAsPtr<Pinned<For>>(stmtGetValueOfData_12(s.value.data))!;
      const ref2 = new Ref<Expr | null>(for3.update);
      optExpr(arena, ref2);
      for3.update = ref2.value;
      const for4 = storeRefAsPtr<Pinned<For>>(stmtGetValueOfData_12(s.value.data))!;
      const ref3 = new Ref<Stmt>(for4.body);
      body(arena, ref3);
      for4.body = ref3.value;
      return;
    }
    case AstStmtDataKind.SFunction:
      func(arena, storeRefAsPtr<Pinned<SFunction>>(stmtGetValueOfData_4(s.value.data))!.func);
      return;
    case AstStmtDataKind.SIf: {
      const if_ = storeRefAsPtr<Pinned<AstSIf>>(stmtGetValueOfData_13(s.value.data))!;
      const ref = new Ref<Expr>(if_.test);
      expr(arena, ref);
      if_.test = ref.value;
      const if2 = storeRefAsPtr<Pinned<AstSIf>>(stmtGetValueOfData_13(s.value.data))!;
      const ref2 = new Ref<Stmt>(if2.yes);
      body(arena, ref2);
      if2.yes = ref2.value;
      const if3 = storeRefAsPtr<Pinned<AstSIf>>(stmtGetValueOfData_13(s.value.data))!;
      if (if3.no !== null) {
        const ref = new Ref<Stmt>(if3.no);
        body(arena, ref);
        if3.no = ref.value;
        return;
      }
      return;
    }
    case AstStmtDataKind.SLabel: {
      const label = storeRefAsPtr<Pinned<Label>>(stmtGetValueOfData_14(s.value.data))!;
      const ref = new Ref<Stmt>(label.stmt);
      body(arena, ref);
      label.stmt = ref.value;
      return;
    }
    case AstStmtDataKind.SLocal:
      for (const d of storeRefAsPtr<Pinned<Local>>(stmtGetValueOfData_5(s.value.data))!.decls.all()) {
        const ref = new Ref<Binding>(d.binding);
        binding(arena, ref);
        d.binding = ref.value;
        const ref2 = new Ref<Expr | null>(d.value);
        optExpr(arena, ref2);
        d.value = ref2.value;
      }
      return;
    case AstStmtDataKind.SReturn: {
      const return_ = storeRefAsPtr<Pinned<Return>>(stmtGetValueOfData_15(s.value.data))!;
      const ref = new Ref<Expr | null>(return_.value);
      optExpr(arena, ref);
      return_.value = ref.value;
      return;
    }
    case AstStmtDataKind.SSwitch: {
      const switch_ = storeRefAsPtr<Pinned<Switch>>(stmtGetValueOfData_16(s.value.data))!;
      const ref = new Ref<Expr>(switch_.test);
      expr(arena, ref);
      switch_.test = ref.value;
      for (const c of storeRefAsPtr<Pinned<Switch>>(stmtGetValueOfData_16(s.value.data))!.cases) {
        const ref = new Ref<Expr | null>(c.value);
        optExpr(arena, ref);
        c.value = ref.value;
        const ref2 = new Ref<Lasting<Stmt[]>>(c.body);
        stmtList(arena, ref2);
        c.body = ref2.value;
      }
      return;
    }
    case AstStmtDataKind.SThrow: {
      const throw_ = storeRefAsPtr<Pinned<Throw>>(stmtGetValueOfData_17(s.value.data))!;
      const ref = new Ref<Expr>(throw_.value);
      expr(arena, ref);
      throw_.value = ref.value;
      return;
    }
    case AstStmtDataKind.STry: {
      const try_ = storeRefAsPtr<Pinned<Try>>(stmtGetValueOfData_18(s.value.data))!;
      const ref = new Ref<Lasting<Stmt[]>>(try_.body);
      stmtList(arena, ref);
      try_.body = ref.value;
      const try2 = storeRefAsPtr<Pinned<Try>>(stmtGetValueOfData_18(s.value.data))!;
      const c = try2.catch_;
      if (c !== null) {
        if (c.binding !== null) {
          const ref = new Ref<Binding>(c.binding);
          binding(arena, ref);
          c.binding = ref.value;
        }
        const ref = new Ref<Lasting<Stmt[]>>(c.body);
        stmtList(arena, ref);
        c.body = ref.value;
      }
      const try3 = storeRefAsPtr<Pinned<Try>>(stmtGetValueOfData_18(s.value.data))!;
      const f = try3.finally_;
      if (f !== null) {
        const ref = new Ref<Lasting<Stmt[]>>(f.stmts);
        stmtList(arena, ref);
        f.stmts = ref.value;
        return;
      }
      return;
    }
    case AstStmtDataKind.SWhile: {
      const while_ = storeRefAsPtr<Pinned<While>>(stmtGetValueOfData_19(s.value.data))!;
      const ref = new Ref<Expr>(while_.test);
      expr(arena, ref);
      while_.test = ref.value;
      const while2 = storeRefAsPtr<Pinned<While>>(stmtGetValueOfData_19(s.value.data))!;
      const ref2 = new Ref<Stmt>(while2.body);
      body(arena, ref2);
      while2.body = ref2.value;
      return;
    }
    case AstStmtDataKind.SWith: {
      const with_ = storeRefAsPtr<Pinned<With>>(stmtGetValueOfData_20(s.value.data))!;
      const ref = new Ref<Expr>(with_.value);
      expr(arena, ref);
      with_.value = ref.value;
      const with2 = storeRefAsPtr<Pinned<With>>(stmtGetValueOfData_20(s.value.data))!;
      const ref2 = new Ref<Stmt>(with2.body);
      body(arena, ref2);
      with2.body = ref2.value;
      return;
    }
    case AstStmtDataKind.SImport:
      storeRefAsPtr<Pinned<AstSImport>>(stmtGetValueOfData_2(s.value.data))!.isSingleLine =
        storeRefAsPtr<Pinned<AstSImport>>(stmtGetValueOfData_2(s.value.data))!.items.length <= ONE_LINE_MAX;
      return;
    case AstStmtDataKind.SExportClause:
      storeRefAsPtr<Pinned<ExportClause>>(stmtGetValueOfData(s.value.data))!.isSingleLine =
        storeRefAsPtr<Pinned<ExportClause>>(stmtGetValueOfData(s.value.data))!.items.length <= ONE_LINE_MAX;
      return;
    case AstStmtDataKind.SExportFrom:
      storeRefAsPtr<Pinned<ExportFrom>>(getValueOfData_21(s.value.data))!.isSingleLine =
        storeRefAsPtr<Pinned<ExportFrom>>(getValueOfData_21(s.value.data))!.items.length <= ONE_LINE_MAX;
      return;
    default:
      return;
  }
}

function expr(arena: Cx, e: Ref<Expr>): void {
  switch (e.value.data.kind) {
    case AstExprDataKind.EArray: {
      const next = storeRefAsPtr<EArray>(exprGetValueOfData_2(e.value.data))!.items.length <= 8;
      storeRefAsPtr<EArray>(exprGetValueOfData_2(e.value.data))!.isSingleLine = next;
      const all = storeRefAsPtr<EArray>(exprGetValueOfData_2(e.value.data))!.items.all();
      for (let i = 0; i < all.length; i++) {
        const ref = new Ref<Expr>(all[i]);
        expr(arena, ref);
        all[i] = ref.value;
      }
      return;
    }
    case AstExprDataKind.EUnary: {
      const unary = storeRefAsPtr<Pinned<Unary>>(exprGetValueOfData_11(e.value.data))!;
      const ref = new Ref<Expr>(unary.value);
      expr(arena, ref);
      unary.value = ref.value;
      return;
    }
    case AstExprDataKind.EBinary: {
      const work = pinned(
        vecOf([
          storeRefAsPtr<Pinned<Binary>>(exprGetValueOfData_5(e.value.data))!.left,
          storeRefAsPtr<Pinned<Binary>>(exprGetValueOfData_5(e.value.data))!.right,
        ]),
      );
      // Binary chains (`a+b+c`, `a,b,c`, `a=b=c`) are deep spines in minified code: walk both sides with a
      // work-list, only leaving it for non-binary operands.
      while (work.length > 0) {
        const e = work.pop();
        let e2 = e;
        const data = e2.data;
        if (data.kind === AstExprDataKind.EBinary) {
          const inner = data.value;
          work.push(storeRefAsPtr<Pinned<Binary>>(inner)!.left);
          work.push(storeRefAsPtr<Pinned<Binary>>(inner)!.right);
        } else {
          const ref = new Ref<Expr>(e2);
          expr(arena, ref);
          e2 = ref.value;
        }
      }
      return;
    }
    case AstExprDataKind.EClass:
      pmDiffRelayoutClass(arena, storeRefAsPtr<Pinned<AstGClass>>(exprGetValueOfData_12(e.value.data))!);
      return;
    case AstExprDataKind.ENew: {
      const new_ = storeRefAsPtr<Pinned<New>>(exprGetValueOfData_4(e.value.data))!;
      const ref = new Ref<Expr>(new_.target);
      expr(arena, ref);
      new_.target = ref.value;
      const all = storeRefAsPtr<Pinned<New>>(exprGetValueOfData_4(e.value.data))!.args.all();
      for (let i = 0; i < all.length; i++) {
        const ref = new Ref<Expr>(all[i]);
        expr(arena, ref);
        all[i] = ref.value;
      }
      return;
    }
    case AstExprDataKind.EFunction:
      func(arena, storeRefAsPtr<Pinned<EFunction>>(exprGetValueOfData_13(e.value.data))!.func);
      return;
    case AstExprDataKind.ECall: {
      const call = storeRefAsPtr<Pinned<Call>>(exprGetValueOfData_3(e.value.data))!;
      const ref = new Ref<Expr>(call.target);
      expr(arena, ref);
      call.target = ref.value;
      const all = storeRefAsPtr<Pinned<Call>>(exprGetValueOfData_3(e.value.data))!.args.all();
      for (let i = 0; i < all.length; i++) {
        const ref = new Ref<Expr>(all[i]);
        expr(arena, ref);
        all[i] = ref.value;
      }
      return;
    }
    case AstExprDataKind.EDot: {
      const dot = storeRefAsPtr<Pinned<Dot>>(exprGetValueOfData_10(e.value.data))!;
      const ref = new Ref<Expr>(dot.target);
      expr(arena, ref);
      dot.target = ref.value;
      return;
    }
    case AstExprDataKind.EIndex: {
      const index = storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(e.value.data))!;
      const ref = new Ref<Expr>(index.target);
      expr(arena, ref);
      index.target = ref.value;
      const index2 = storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(e.value.data))!;
      const ref2 = new Ref<Expr>(index2.index);
      expr(arena, ref2);
      index2.index = ref2.value;
      return;
    }
    case AstExprDataKind.EArrow: {
      for (const arg of storeRefAsPtr<Pinned<Arrow>>(exprGetValueOfData_14(e.value.data))!.args) {
        const ref = new Ref<Binding>(arg.binding);
        binding(arena, ref);
        arg.binding = ref.value;
        const ref2 = new Ref<Expr | null>(arg.default_);
        optExpr(arena, ref2);
        arg.default_ = ref2.value;
      }
      const arrow = storeRefAsPtr<Pinned<Arrow>>(exprGetValueOfData_14(e.value.data))!;
      const ref = new Ref<Lasting<Stmt[]>>(arrow.body.stmts);
      stmtList(arena, ref);
      arrow.body = arrow.body.withStmts(ref.value);
      return;
    }
    case AstExprDataKind.EObject: {
      const next = storeRefAsPtr<EObject>(exprGetValueOfData(e.value.data))!.properties.length <= ONE_LINE_MAX;
      storeRefAsPtr<EObject>(exprGetValueOfData(e.value.data))!.isSingleLine = next;
      for (const p of storeRefAsPtr<EObject>(exprGetValueOfData(e.value.data))!.properties.all()) {
        const ref = new Ref<Expr | null>(p.key);
        optExpr(arena, ref);
        p.key = ref.value;
        const ref2 = new Ref<Expr | null>(p.value);
        optExpr(arena, ref2);
        p.value = ref2.value;
        const ref3 = new Ref<Expr | null>(p.initializer);
        optExpr(arena, ref3);
        p.initializer = ref3.value;
      }
      return;
    }
    case AstExprDataKind.EJsxElement: {
      const jsxelement = storeRefAsPtr<Pinned<JSXElement>>(exprGetValueOfData_15(e.value.data))!;
      const ref = new Ref<Expr | null>(jsxelement.tag);
      optExpr(arena, ref);
      jsxelement.tag = ref.value;
      for (const p of storeRefAsPtr<Pinned<JSXElement>>(exprGetValueOfData_15(e.value.data))!.properties.all()) {
        const ref = new Ref<Expr | null>(p.key);
        optExpr(arena, ref);
        p.key = ref.value;
        const ref2 = new Ref<Expr | null>(p.value);
        optExpr(arena, ref2);
        p.value = ref2.value;
        const ref3 = new Ref<Expr | null>(p.initializer);
        optExpr(arena, ref3);
        p.initializer = ref3.value;
      }
      const ptr = storeRefAsPtr<Pinned<JSXElement>>(exprGetValueOfData_15(e.value.data))!.children.all();
      for (let i = 0; i < ptr.length; i++) {
        const ref = new Ref<Expr>(ptr[i]);
        expr(arena, ref);
        ptr[i] = ref.value;
      }
      return;
    }
    case AstExprDataKind.ESpread: {
      const spread = storeRefAsPtr<Pinned<Spread>>(exprGetValueOfData_16(e.value.data))!;
      const ref = new Ref<Expr>(spread.value);
      expr(arena, ref);
      spread.value = ref.value;
      return;
    }
    case AstExprDataKind.ETemplate: {
      const template = storeRefAsPtr<Pinned<Template>>(exprGetValueOfData_17(e.value.data))!;
      const tag = template.tag;
      if (tag !== null) {
        const ref = new Ref<Expr>(tag.expr);
        expr(arena, ref);
        tag.expr = ref.value;
      }
      for (const part of storeRefAsPtr<Pinned<Template>>(exprGetValueOfData_17(e.value.data))!.parts) {
        const ref = new Ref<Expr>(part.value);
        expr(arena, ref);
        part.value = ref.value;
      }
      return;
    }
    case AstExprDataKind.EImport: {
      const import_ = storeRefAsPtr<Pinned<AstEImport>>(exprGetValueOfData_18(e.value.data))!;
      const ref = new Ref<Expr>(import_.expr);
      expr(arena, ref);
      import_.expr = ref.value;
      const import2 = storeRefAsPtr<Pinned<AstEImport>>(exprGetValueOfData_18(e.value.data))!;
      const ref2 = new Ref<Expr>(import2.options);
      expr(arena, ref2);
      import2.options = ref2.value;
      return;
    }
    case AstExprDataKind.EAwait: {
      const await_ = storeRefAsPtr<Pinned<Await>>(exprGetValueOfData_9(e.value.data))!;
      const ref = new Ref<Expr>(await_.value);
      expr(arena, ref);
      await_.value = ref.value;
      return;
    }
    case AstExprDataKind.EYield: {
      const yield_ = storeRefAsPtr<Pinned<Yield>>(exprGetValueOfData_19(e.value.data))!;
      const ref = new Ref<Expr | null>(yield_.value);
      optExpr(arena, ref);
      yield_.value = ref.value;
      return;
    }
    case AstExprDataKind.EIf: {
      const if_ = storeRefAsPtr<Pinned<AstEIf>>(exprGetValueOfData_20(e.value.data))!;
      const ref = new Ref<Expr>(if_.test);
      expr(arena, ref);
      if_.test = ref.value;
      const if2 = storeRefAsPtr<Pinned<AstEIf>>(exprGetValueOfData_20(e.value.data))!;
      const ref2 = new Ref<Expr>(if2.yes);
      expr(arena, ref2);
      if2.yes = ref2.value;
      const if3 = storeRefAsPtr<Pinned<AstEIf>>(exprGetValueOfData_20(e.value.data))!;
      const ref3 = new Ref<Expr>(if3.no);
      expr(arena, ref3);
      if3.no = ref3.value;
      return;
    }
    default:
      return;
  }
}
