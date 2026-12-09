"use on demand";
import { oneByte } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, u64, wrapU64 } from "dough";
import type { Ast } from "../../ast/ast-result.ts";
import { type BArray, BKind, type BObject } from "../../ast/b.ts";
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
  EString,
  If as AstEIf,
  Import,
  Index,
  JSXElement,
  New,
  Spread,
  Template,
  Unary,
  Yield,
} from "../../ast/e.ts";
import { DataKind as AstExprDataKind, type Expr } from "../../ast/expr.ts";
import type { Class as AstGClass, ClassStaticBlock, Fn } from "../../ast/g.ts";
import { refInnerIndex } from "../../ast/index.ts";
import { StmtOrExprKind, storeRefAsPtr } from "../../ast/nodes.ts";
import type {
  Block,
  Class as AstSClass,
  DoWhile,
  ExportDefault,
  For,
  ForIn,
  ForOf,
  If as AstSIf,
  Label,
  Local,
  Return,
  SExpr,
  SFunction,
  Switch,
  Throw,
  Try,
  While,
  With,
} from "../../ast/s.ts";
import { DataKind as AstStmtDataKind, type Stmt } from "../../ast/stmt.ts";

/** One order-independent hash per symbol (indexed by `Ref.innerIndex`); 0 when the symbol is never used. */
export function profiles(ast: Pinned<Ast>, symbolCount: usize): Vec<u64> {
  const w = pinned(new Walker(vecOf(filled(symbolCount, 0n))));
  for (const part of ast.parts.all()) {
    for (const stmt of part.stmts) w.stmt(stmt);
  }
  return w.acc.moved();
}

class Walker implements Value {
  constructor(readonly acc: Inline<Pinned<Vec<u64>>>) {}

  note(this: Pinned<Walker>, target: Expr, tag: u8, bytes: Bytes, n: u64): void {
    const data = target.data;
    if (data.kind === AstExprDataKind.EIdentifier) {
      const at = refInnerIndex(data.value);
      if (at < this.acc.length) {
        // Sum of per-use hashes: a multiset, so use order and count both matter but position does not.
        this.acc.room[at] = wrapU64(this.acc.room[at] + mix(tag, bytes, n));
      }
    }
  }

  stmts(this: Pinned<Walker>, stmts: Lasting<Stmt[]>): void {
    "use inline";
    for (const s of stmts) this.stmt(s);
  }

  optExpr(this: Pinned<Walker>, e: Expr | null): void {
    "use inline";
    if (e !== null) this.expr(e);
  }

  func(this: Pinned<Walker>, f: Pinned<Fn>): void {
    for (const arg of f.args) {
      this.binding(arg.binding);
      this.optExpr(arg.default_);
    }
    this.stmts(f.body.stmts);
  }

  class(this: Pinned<Walker>, c: Pinned<AstGClass>): void {
    this.optExpr(c.extends_);
    for (const p of c.properties) {
      this.optExpr(p.key);
      this.optExpr(p.value);
      this.optExpr(p.initializer);
      const block = p.classStaticBlock;
      if (block !== null) this.stmts(storeRefAsPtr<Pinned<ClassStaticBlock>>(block)!.stmts.all());
    }
  }

  binding(this: Pinned<Walker>, b: Binding): void {
    const data = b.data;
    switch (data.kind) {
      case BKind.BArray:
        for (const item of storeRefAsPtr<Pinned<BArray>>(data.value)!.items) {
          this.binding(item.binding);
          this.optExpr(item.defaultValue);
        }
        return;
      case BKind.BObject:
        for (const p of storeRefAsPtr<Pinned<BObject>>(data.value)!.properties) {
          this.expr(p.key);
          this.binding(p.value);
          this.optExpr(p.defaultValue);
        }
        return;
      case BKind.BIdentifier:
      case BKind.BMissing:
        return;
    }
  }

  stmt(this: Pinned<Walker>, s: Stmt): void {
    const data = s.data;
    switch (data.kind) {
      case AstStmtDataKind.SBlock:
        this.stmts(storeRefAsPtr<Pinned<Block>>(data.value)!.stmts);
        return;
      case AstStmtDataKind.SClass:
        this.class(storeRefAsPtr<Pinned<AstSClass>>(data.value)!.class_);
        return;
      case AstStmtDataKind.SDoWhile: {
        const x = data.value;
        this.stmt(storeRefAsPtr<Pinned<DoWhile>>(x)!.body);
        this.expr(storeRefAsPtr<Pinned<DoWhile>>(x)!.test);
        return;
      }
      case AstStmtDataKind.SExportDefault: {
        const x = storeRefAsPtr<Pinned<ExportDefault>>(data.value)!.value;
        if (x.kind === StmtOrExprKind.Stmt) {
          this.stmt(x.value);
          return;
        }
        this.expr(x.value);
        return;
      }
      case AstStmtDataKind.SExpr:
        this.expr(storeRefAsPtr<Pinned<SExpr>>(data.value)!.value);
        return;
      case AstStmtDataKind.SForIn: {
        const x = data.value;
        this.stmt(storeRefAsPtr<Pinned<ForIn>>(x)!.init);
        this.expr(storeRefAsPtr<Pinned<ForIn>>(x)!.value);
        this.stmt(storeRefAsPtr<Pinned<ForIn>>(x)!.body);
        return;
      }
      case AstStmtDataKind.SForOf: {
        const x = data.value;
        this.stmt(storeRefAsPtr<Pinned<ForOf>>(x)!.init);
        this.expr(storeRefAsPtr<Pinned<ForOf>>(x)!.value);
        this.stmt(storeRefAsPtr<Pinned<ForOf>>(x)!.body);
        return;
      }
      case AstStmtDataKind.SFor: {
        const x = data.value;
        const i = storeRefAsPtr<Pinned<For>>(x)!.init;
        if (i !== null) this.stmt(i);
        this.optExpr(storeRefAsPtr<Pinned<For>>(x)!.test);
        this.optExpr(storeRefAsPtr<Pinned<For>>(x)!.update);
        this.stmt(storeRefAsPtr<Pinned<For>>(x)!.body);
        return;
      }
      case AstStmtDataKind.SFunction:
        this.func(storeRefAsPtr<Pinned<SFunction>>(data.value)!.func);
        return;
      case AstStmtDataKind.SIf: {
        const x = data.value;
        this.expr(storeRefAsPtr<Pinned<AstSIf>>(x)!.test);
        this.stmt(storeRefAsPtr<Pinned<AstSIf>>(x)!.yes);
        const n = storeRefAsPtr<Pinned<AstSIf>>(x)!.no;
        if (n !== null) {
          this.stmt(n);
          return;
        }
        return;
      }
      case AstStmtDataKind.SLabel:
        this.stmt(storeRefAsPtr<Pinned<Label>>(data.value)!.stmt);
        return;
      case AstStmtDataKind.SLocal:
        for (const d of storeRefAsPtr<Pinned<Local>>(data.value)!.decls.all()) {
          this.binding(d.binding);
          this.optExpr(d.value);
        }
        return;
      case AstStmtDataKind.SReturn:
        this.optExpr(storeRefAsPtr<Pinned<Return>>(data.value)!.value);
        return;
      case AstStmtDataKind.SSwitch: {
        const x = data.value;
        this.expr(storeRefAsPtr<Pinned<Switch>>(x)!.test);
        for (const c of storeRefAsPtr<Pinned<Switch>>(x)!.cases) {
          this.optExpr(c.value);
          this.stmts(c.body);
        }
        return;
      }
      case AstStmtDataKind.SThrow:
        this.expr(storeRefAsPtr<Pinned<Throw>>(data.value)!.value);
        return;
      case AstStmtDataKind.STry: {
        const x = data.value;
        this.stmts(storeRefAsPtr<Pinned<Try>>(x)!.body);
        const c = storeRefAsPtr<Pinned<Try>>(x)!.catch_;
        if (c !== null) {
          const b = c.binding;
          if (b !== null) this.binding(b);
          this.stmts(c.body);
        }
        const f = storeRefAsPtr<Pinned<Try>>(x)!.finally_;
        if (f !== null) {
          this.stmts(f.stmts);
          return;
        }
        return;
      }
      case AstStmtDataKind.SWhile: {
        const x = data.value;
        this.expr(storeRefAsPtr<Pinned<While>>(x)!.test);
        this.stmt(storeRefAsPtr<Pinned<While>>(x)!.body);
        return;
      }
      case AstStmtDataKind.SWith: {
        const x = data.value;
        this.expr(storeRefAsPtr<Pinned<With>>(x)!.value);
        this.stmt(storeRefAsPtr<Pinned<With>>(x)!.body);
        return;
      }
      default:
        return;
    }
  }

  expr(this: Pinned<Walker>, e: Expr): void {
    const data = e.data;
    switch (data.kind) {
      case AstExprDataKind.EArray:
        for (const item of storeRefAsPtr<EArray>(data.value)!.items.all()) this.expr(item);
        return;
      case AstExprDataKind.EUnary: {
        const x = data.value;
        this.note(storeRefAsPtr<Pinned<Unary>>(x)!.value, ch("u"), oneByte(storeRefAsPtr<Pinned<Unary>>(x)!.op), 0n);
        this.expr(storeRefAsPtr<Pinned<Unary>>(x)!.value);
        return;
      }
      case AstExprDataKind.EBinary: {
        const work = pinned(vecOf([storeRefAsPtr<Pinned<Binary>>(data.value)!]));
        // Binary chains are deep spines in minified code: walk both sides with a work-list.
        while (work.length > 0) {
          const b = work.pop();
          this.note(b.left, ch("l"), oneByte(b.op), 0n);
          this.note(b.right, ch("r"), oneByte(b.op), 0n);
          const all: Lasting<Expr[]> = [b.left, b.right];
          for (const side of all) {
            const data = side.data;
            if (data.kind === AstExprDataKind.EBinary) {
              const inner = data.value;
              work.push(storeRefAsPtr<Pinned<Binary>>(inner)!);
            } else {
              this.expr(side);
            }
          }
        }
        return;
      }
      case AstExprDataKind.EClass:
        this.class(storeRefAsPtr<Pinned<AstGClass>>(data.value)!);
        return;
      case AstExprDataKind.ENew: {
        const x = data.value;
        this.note(storeRefAsPtr<Pinned<New>>(x)!.target, ch("n"), NOTHING, u64(storeRefAsPtr<Pinned<New>>(x)!.args.length));
        this.expr(storeRefAsPtr<Pinned<New>>(x)!.target);
        for (const a of storeRefAsPtr<Pinned<New>>(x)!.args.all()) this.expr(a);
        return;
      }
      case AstExprDataKind.EFunction:
        this.func(storeRefAsPtr<Pinned<EFunction>>(data.value)!.func);
        return;
      case AstExprDataKind.ECall: {
        const x = data.value;
        const data2 = storeRefAsPtr<Pinned<Call>>(x)!.target.data;
        if (data2.kind === AstExprDataKind.EDot) {
          const d = data2.value;
          // `sym.method(a, b)`: the method name and arity describe `sym`.
          this.note(
            storeRefAsPtr<Pinned<Dot>>(d)!.target,
            ch("m"),
            storeRefAsPtr<Pinned<Dot>>(d)!.name,
            u64(storeRefAsPtr<Pinned<Call>>(x)!.args.length),
          );
        } else {
          this.note(storeRefAsPtr<Pinned<Call>>(x)!.target, ch("c"), NOTHING, u64(storeRefAsPtr<Pinned<Call>>(x)!.args.length));
        }
        this.expr(storeRefAsPtr<Pinned<Call>>(x)!.target);
        const all = storeRefAsPtr<Pinned<Call>>(x)!.args.all();
        for (let i = 0; i < all.length; i++) {
          const a = all[i];
          // Being passed as argument i of an N-ary call is also part of a symbol's shape.
          this.note(a, ch("a"), oneByte(Math.min(i, 255)), u64(storeRefAsPtr<Pinned<Call>>(x)!.args.length));
          this.expr(a);
        }
        return;
      }
      case AstExprDataKind.EDot: {
        const x = data.value;
        this.note(storeRefAsPtr<Pinned<Dot>>(x)!.target, ch("."), storeRefAsPtr<Pinned<Dot>>(x)!.name, 0n);
        this.expr(storeRefAsPtr<Pinned<Dot>>(x)!.target);
        return;
      }
      case AstExprDataKind.EIndex: {
        const x = data.value;
        this.note(storeRefAsPtr<Pinned<Index>>(x)!.target, ch("["), NOTHING, 0n);
        this.expr(storeRefAsPtr<Pinned<Index>>(x)!.target);
        this.expr(storeRefAsPtr<Pinned<Index>>(x)!.index);
        return;
      }
      case AstExprDataKind.EArrow: {
        const x = data.value;
        for (const arg of storeRefAsPtr<Pinned<Arrow>>(x)!.args) {
          this.binding(arg.binding);
          this.optExpr(arg.default_);
        }
        this.stmts(storeRefAsPtr<Pinned<Arrow>>(x)!.body.stmts);
        return;
      }
      case AstExprDataKind.EJsxElement: {
        const x = data.value;
        this.optExpr(storeRefAsPtr<Pinned<JSXElement>>(x)!.tag);
        for (const p of storeRefAsPtr<Pinned<JSXElement>>(x)!.properties.all()) {
          this.optExpr(p.key);
          this.optExpr(p.value);
          this.optExpr(p.initializer);
        }
        for (const c of storeRefAsPtr<Pinned<JSXElement>>(x)!.children.all()) this.expr(c);
        return;
      }
      case AstExprDataKind.EObject:
        for (const p of storeRefAsPtr<EObject>(data.value)!.properties.all()) {
          this.optExpr(p.key);
          const { key: k, value: v } = p;
          if (k !== null && v !== null) {
            // `{ name: sym }`: the key it is filed under says what `sym` is for.
            const data = k.data;
            if (data.kind === AstExprDataKind.EString) {
              const k = data.value;
              if (storeRefAsPtr<Pinned<EString>>(k)!.isUtf8()) this.note(v, ch(":"), storeRefAsPtr<Pinned<EString>>(k)!.slice8(), 0n);
            }
          }
          this.optExpr(p.value);
          this.optExpr(p.initializer);
        }
        return;
      case AstExprDataKind.ESpread:
        this.expr(storeRefAsPtr<Pinned<Spread>>(data.value)!.value);
        return;
      case AstExprDataKind.ETemplate: {
        const x = data.value;
        const tag = storeRefAsPtr<Pinned<Template>>(x)!.tag;
        this.optExpr(tag !== null ? tag.expr : null);
        for (const part of storeRefAsPtr<Pinned<Template>>(x)!.parts) this.expr(part.value);
        return;
      }
      case AstExprDataKind.EAwait: {
        const x = data.value;
        this.note(storeRefAsPtr<Pinned<Await>>(x)!.value, ch("w"), NOTHING, 0n);
        this.expr(storeRefAsPtr<Pinned<Await>>(x)!.value);
        return;
      }
      case AstExprDataKind.EYield:
        this.optExpr(storeRefAsPtr<Pinned<Yield>>(data.value)!.value);
        return;
      case AstExprDataKind.EIf: {
        const x = data.value;
        this.expr(storeRefAsPtr<Pinned<AstEIf>>(x)!.test);
        this.expr(storeRefAsPtr<Pinned<AstEIf>>(x)!.yes);
        this.expr(storeRefAsPtr<Pinned<AstEIf>>(x)!.no);
        return;
      }
      case AstExprDataKind.EImport: {
        const x = data.value;
        this.expr(storeRefAsPtr<Pinned<Import>>(x)!.expr);
        this.expr(storeRefAsPtr<Pinned<Import>>(x)!.options);
        return;
      }
      default:
        return;
    }
  }
}

function mix(tag: u8, bytes: Bytes, n: u64): u64 {
  "use inline";
  // FNV-1a over (tag, bytes, n); commutative accumulation happens in `note`.
  let h: u64 = 0xcbf29ce484222325n ^ u64(tag);
  for (const b of bytes) {
    h ^= u64(b);
    h = wrapU64(h * 0x100000001b3n);
  }
  return wrapU64((h ^ n) * 0x100000001b3n) | 1n;
}
