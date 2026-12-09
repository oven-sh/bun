"use on demand";
"use among threads";
import { failureOf, unreachable } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { type BArray, BKind, type BObject, type Identifier } from "../../ast/b.ts";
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
  Import,
  Index,
  InlinedEnum,
  JSXElement,
  New,
  Spread,
  Template,
  Unary,
  Yield,
} from "../../ast/e.ts";
import { type Data, DataKind as AstExprDataKind, type Expr } from "../../ast/expr.ts";
import { type Arg, type Class as AstGClass, type Fn, PropertyKind } from "../../ast/g.ts";
import { type AstRef, type Loc, OfU64, Property, RefTag, refIsValid, refTag } from "../../ast/index.ts";
import { AssignTarget, StmtOrExprKind, storeRefAsPtr } from "../../ast/nodes.ts";
import { Code, codeBinaryAssignTarget } from "../../ast/op.ts";
import type {
  Block,
  Class as AstSClass,
  DoWhile,
  Enum,
  ExportDefault,
  ExportEquals,
  For,
  ForIn,
  ForOf,
  If as AstSIf,
  Label,
  Local,
  Namespace,
  Return,
  SExpr,
  SFunction,
  Switch,
  Throw,
  Try,
  While,
  With,
} from "../../ast/s.ts";
import { type Scope, membersGet } from "../../ast/scope.ts";
import { DataKind as AstStmtDataKind, type Stmt } from "../../ast/stmt.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { CompilerError, CompilerErrorDetail, ErrorCategory, type SourceLocation, ThrownCompilerError } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { type FunctionNode, convertLoc, functionNodeArgs, functionNodeArgsLoc, functionNodeBody } from "./hir-builder.ts";
import { nestedTooDeeply } from "./index.ts";
import type { Host } from "../program.ts";

class BindingInfo implements Value {
  constructor(
    public reassigned: boolean,
    public reassignedByInnerFn: boolean,
    public referencedByInnerFn: boolean,
  ) {}

  moved(): BindingInfo {
    return new BindingInfo(this.reassigned, this.reassignedByInnerFn, this.referencedByInnerFn);
  }

  become(this: Pinned<BindingInfo>, other: BindingInfo): void {
    this.reassigned = other.reassigned;
    this.reassignedByInnerFn = other.reassignedByInnerFn;
    this.referencedByInnerFn = other.referencedByInnerFn;
  }

  static default(): BindingInfo {
    return new BindingInfo(false, false, false);
  }
}

class ContextIdentifierVisitor implements Value {
  constructor(
    readonly host: Host,
    readonly env: Pinned<Environment>,
    /**
     * Lexical scope stack for resolving `RefTag.SourceContentsSlice`
     * references to their declaring `Symbol` ref (this pass runs before the
     * parser's visit pass that would normally rewrite them).
     */
    readonly scopeStack: Inline<Pinned<Vec<Pinned<Scope>>>>,
    /**
     * Stack of inner function scopes encountered during traversal.
     * Empty when at the top level of the function being compiled.
     */
    readonly functionStack: Inline<Pinned<Vec<true>>>,
    readonly bindingInfo: Inline<Pinned<HashMap<AstRef, Pinned<BindingInfo>, typeof OfU64, Records<BindingInfo>>>>,
    /**
     * Function-nesting depth at which each `Ref` was declared. Absent ⇒
     * declared outside the function being compiled. Bun resolves every
     * reference to a `Ref` at parse time, so the upstream `ScopeInfo`
     * ancestor walk reduces to comparing this depth against the reference's
     * depth (see `isCapturedByFunction`).
     */
    readonly declDepth: Inline<Pinned<HashMap<AstRef, u32, typeof OfU64>>>,
    /**
     * References observed at depth ≥ 1; resolved against `declDepth` after
     * the walk so hoisted (`var`/`function`) declarations seen later still
     * classify correctly.
     */
    readonly innerReferences: Inline<Pinned<Vec<[AstRef, u32]>>>,
    readonly innerReassignments: Inline<Pinned<Vec<[AstRef, u32]>>>,
    public error: Pinned<CompilerError> | null,
  ) {}

  depth(this: Pinned<ContextIdentifierVisitor>): u32 {
    return this.functionStack.length;
  }

  pushFunctionScope(this: Pinned<ContextIdentifierVisitor>): void {
    this.functionStack.push(true);
  }

  popFunctionScope(this: Pinned<ContextIdentifierVisitor>): void {
    if (this.functionStack.length > 0) this.functionStack.pop();
  }

  pushScope(this: Pinned<ContextIdentifierVisitor>, loc: Loc): void {
    const next = this.host.scopeForLoc(loc) ?? this.currentScope();
    this.scopeStack.push(next);
  }

  popScope(this: Pinned<ContextIdentifierVisitor>): void {
    if (this.scopeStack.length > 0) this.scopeStack.pop();
  }

  currentScope(this: Pinned<ContextIdentifierVisitor>): Pinned<Scope> {
    "use inline";
    if (this.scopeStack.length === 0) unreachable();
    return this.scopeStack.room[this.scopeStack.length - 1];
  }

  resolveRef(this: Pinned<ContextIdentifierVisitor>, ref_: AstRef): AstRef {
    if (refTag(ref_) === RefTag.Symbol) return ref_;
    const name = this.host.refName(ref_);
    let scope: Pinned<Scope> | null = this.currentScope();
    for (;;) {
      if (scope === null) break;
      const member = membersGet(scope.members, name);
      if (member !== null) return member.ref_;
      const parent: Pinned<Scope> | null = scope.parent;
      scope = parent !== null ? storeRefAsPtr<Pinned<Scope>>(parent)! : null;
    }
    return ref_;
  }

  recordDecl(this: Pinned<ContextIdentifierVisitor>, ref_: AstRef): void {
    if (refIsValid(ref_)) this.declDepth.insert(this.resolveRef(ref_), this.depth());
  }

  checkCapturedReference(this: Pinned<ContextIdentifierVisitor>, ref_: AstRef): void {
    if (!refIsValid(ref_)) return;
    if (this.functionStack.length === 0) return;
    const fnDepth = this.depth();
    this.innerReferences.push([this.resolveRef(ref_), fnDepth]);
  }

  handleReassignmentIdentifier(this: Pinned<ContextIdentifierVisitor>, ref_: AstRef): void {
    if (!refIsValid(ref_)) return;
    const ref2 = this.resolveRef(ref_);
    const info = this.bindingInfo.getOrInsertWith(ref2, () => BindingInfo.default());
    info.reassigned = true;
    if (this.functionStack.length > 0) this.innerReassignments.push([ref2, this.depth()]);
  }

  walkBindingDecl(this: Pinned<ContextIdentifierVisitor>, binding: Binding): void {
    if (!this.env.hasStack()) return;
    const data = binding.data;
    switch (data.kind) {
      case BKind.BIdentifier:
        this.recordDecl(storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref);
        return;
      case BKind.BArray: {
        const arr = data.value;
        for (const item of storeRefAsPtr<Pinned<BArray>>(arr)!.getItems()) {
          this.walkBindingDecl(item.binding);
          const default_ = item.defaultValue;
          if (default_ !== null) this.walkExpr(default_);
        }
        return;
      }
      case BKind.BObject: {
        const obj = data.value;
        for (const prop of storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties()) {
          if ((prop.flags & (1 << Property.IsComputed)) !== 0) this.walkExpr(prop.key);
          this.walkBindingDecl(prop.value);
          const default_ = prop.defaultValue;
          if (default_ !== null) this.walkExpr(default_);
        }
        return;
      }
      case BKind.BMissing:
        return;
    }
  }

  walkArgs(this: Pinned<ContextIdentifierVisitor>, args: Lasting<Pinned<Arg>[]>): void {
    "use inline";
    for (const arg of args) {
      this.walkBindingDecl(arg.binding);
      const default_ = arg.default_;
      if (default_ !== null) this.walkExpr(default_);
    }
  }

  walkFn(this: Pinned<ContextIdentifierVisitor>, func: Pinned<Fn>): void {
    this.pushFunctionScope();
    this.pushScope(func.openParensLoc);
    this.pushScope(func.body.loc);
    const name = func.name;
    if (name !== null) this.recordDecl(name.ref_);
    if (refIsValid(func.argumentsRef)) this.recordDecl(func.argumentsRef);
    this.walkArgs(func.args);
    this.walkStmts(func.body.stmts);
    this.popScope();
    this.popScope();
    this.popFunctionScope();
  }

  walkClass(this: Pinned<ContextIdentifierVisitor>, class_: Pinned<AstGClass>): void {
    const extends_ = class_.extends_;
    if (extends_ !== null) this.walkExpr(extends_);
    for (const d of class_.tsDecorators) this.walkExpr(d);
    for (const prop of class_.properties) {
      const block = prop.classStaticBlockRef();
      if (block !== null) {
        // Intentional deviation: upstream's AstWalker skips class bodies
        // entirely, but static blocks are function-scoped per spec.
        this.pushFunctionScope();
        for (const s of block.stmts.all()) this.walkStmt(s);
        this.popFunctionScope();
        continue;
      }
      for (const d of prop.tsDecorators) this.walkExpr(d);
      if ((prop.flags & (1 << Property.IsComputed)) !== 0) {
        const key = prop.key;
        if (key !== null) this.walkExpr(key);
      }
      const value = prop.value;
      if (value !== null) this.walkExpr(value);
      const init = prop.initializer;
      if (init !== null) this.walkExpr(init);
    }
  }

  walkStmts(this: Pinned<ContextIdentifierVisitor>, stmts: Lasting<Stmt[]>): void {
    "use inline";
    for (const s of stmts) this.walkStmt(s);
  }

  walkStmt(this: Pinned<ContextIdentifierVisitor>, stmt: Stmt): void {
    if (!this.env.hasStack()) return;
    const { loc: stmtLoc, data: x } = stmt;
    switch (x.kind) {
      case AstStmtDataKind.SBlock: {
        const b = x.value;
        this.pushScope(stmtLoc);
        this.walkStmts(storeRefAsPtr<Pinned<Block>>(b)!.stmts);
        this.popScope();
        return;
      }
      case AstStmtDataKind.SExpr:
        this.walkExpr(storeRefAsPtr<Pinned<SExpr>>(x.value)!.value);
        return;
      case AstStmtDataKind.SLocal:
        for (const decl of storeRefAsPtr<Pinned<Local>>(x.value)!.decls.all()) {
          this.walkBindingDecl(decl.binding);
          const value = decl.value;
          if (value !== null) this.walkExpr(value);
        }
        return;
      case AstStmtDataKind.SReturn: {
        const v = storeRefAsPtr<Pinned<Return>>(x.value)!.value;
        if (v !== null) {
          this.walkExpr(v);
          return;
        }
        return;
      }
      case AstStmtDataKind.SThrow:
        this.walkExpr(storeRefAsPtr<Pinned<Throw>>(x.value)!.value);
        return;
      case AstStmtDataKind.SIf: {
        const i = x.value;
        this.walkExpr(storeRefAsPtr<Pinned<AstSIf>>(i)!.test);
        this.walkStmt(storeRefAsPtr<Pinned<AstSIf>>(i)!.yes);
        const no = storeRefAsPtr<Pinned<AstSIf>>(i)!.no;
        if (no !== null) {
          this.walkStmt(no);
          return;
        }
        return;
      }
      case AstStmtDataKind.SFor: {
        const f = x.value;
        this.pushScope(stmtLoc);
        const init = storeRefAsPtr<Pinned<For>>(f)!.init;
        if (init !== null) this.walkStmt(init);
        const test = storeRefAsPtr<Pinned<For>>(f)!.test;
        if (test !== null) this.walkExpr(test);
        const update = storeRefAsPtr<Pinned<For>>(f)!.update;
        if (update !== null) this.walkExpr(update);
        this.walkStmt(storeRefAsPtr<Pinned<For>>(f)!.body);
        this.popScope();
        return;
      }
      case AstStmtDataKind.SForIn: {
        const f = x.value;
        this.pushScope(stmtLoc);
        this.walkStmt(storeRefAsPtr<Pinned<ForIn>>(f)!.init);
        this.walkExpr(storeRefAsPtr<Pinned<ForIn>>(f)!.value);
        this.walkStmt(storeRefAsPtr<Pinned<ForIn>>(f)!.body);
        this.popScope();
        return;
      }
      case AstStmtDataKind.SForOf: {
        const f = x.value;
        this.pushScope(stmtLoc);
        this.walkStmt(storeRefAsPtr<Pinned<ForOf>>(f)!.init);
        this.walkExpr(storeRefAsPtr<Pinned<ForOf>>(f)!.value);
        this.walkStmt(storeRefAsPtr<Pinned<ForOf>>(f)!.body);
        this.popScope();
        return;
      }
      case AstStmtDataKind.SWhile: {
        const w = x.value;
        this.walkExpr(storeRefAsPtr<Pinned<While>>(w)!.test);
        this.walkStmt(storeRefAsPtr<Pinned<While>>(w)!.body);
        return;
      }
      case AstStmtDataKind.SDoWhile: {
        const d = x.value;
        this.walkStmt(storeRefAsPtr<Pinned<DoWhile>>(d)!.body);
        this.walkExpr(storeRefAsPtr<Pinned<DoWhile>>(d)!.test);
        return;
      }
      case AstStmtDataKind.SSwitch: {
        const s = x.value;
        this.walkExpr(storeRefAsPtr<Pinned<Switch>>(s)!.test);
        this.pushScope(storeRefAsPtr<Pinned<Switch>>(s)!.bodyLoc);
        for (const case_ of storeRefAsPtr<Pinned<Switch>>(s)!.cases) {
          const v = case_.value;
          if (v !== null) this.walkExpr(v);
          this.walkStmts(case_.body);
        }
        this.popScope();
        return;
      }
      case AstStmtDataKind.STry: {
        const t = x.value;
        this.pushScope(stmtLoc);
        this.walkStmts(storeRefAsPtr<Pinned<Try>>(t)!.body);
        this.popScope();
        const catch_ = storeRefAsPtr<Pinned<Try>>(t)!.catch_;
        if (catch_ !== null) {
          this.pushScope(catch_.loc);
          const binding = catch_.binding;
          if (binding !== null) this.walkBindingDecl(binding);
          this.pushScope(catch_.bodyLoc);
          this.walkStmts(catch_.body);
          this.popScope();
          this.popScope();
        }
        const finally_ = storeRefAsPtr<Pinned<Try>>(t)!.finally_;
        if (finally_ !== null) {
          this.pushScope(finally_.loc);
          this.walkStmts(finally_.stmts);
          this.popScope();
          return;
        }
        return;
      }
      case AstStmtDataKind.SLabel:
        this.walkStmt(storeRefAsPtr<Pinned<Label>>(x.value)!.stmt);
        return;
      case AstStmtDataKind.SWith: {
        const w = x.value;
        this.walkExpr(storeRefAsPtr<Pinned<With>>(w)!.value);
        this.pushScope(storeRefAsPtr<Pinned<With>>(w)!.bodyLoc);
        this.walkStmt(storeRefAsPtr<Pinned<With>>(w)!.body);
        this.popScope();
        return;
      }
      case AstStmtDataKind.SFunction: {
        const f = x.value;
        // Record the declaration name AFTER walk_fn so the enclosing
        // depth wins the last-write into decl_depth (walk_fn re-records
        // func.name at the inner depth, which is correct only for
        // function *expressions*).
        this.walkFn(storeRefAsPtr<Pinned<SFunction>>(f)!.func);
        const name = storeRefAsPtr<Pinned<SFunction>>(f)!.func.name;
        if (name !== null) {
          this.recordDecl(name.ref_);
          return;
        }
        return;
      }
      case AstStmtDataKind.SClass: {
        const c = x.value;
        const name = storeRefAsPtr<Pinned<AstSClass>>(c)!.class_.className;
        if (name !== null) this.recordDecl(name.ref_);
        this.walkClass(storeRefAsPtr<Pinned<AstSClass>>(c)!.class_);
        return;
      }
      case AstStmtDataKind.SExportDefault: {
        const x2 = storeRefAsPtr<Pinned<ExportDefault>>(x.value)!.value;
        if (x2.kind === StmtOrExprKind.Stmt) {
          this.walkStmt(x2.value);
          return;
        }
        this.walkExpr(x2.value);
        return;
      }
      case AstStmtDataKind.SExportEquals:
        this.walkExpr(storeRefAsPtr<Pinned<ExportEquals>>(x.value)!.value);
        return;
      case AstStmtDataKind.SNamespace:
        this.walkStmts(storeRefAsPtr<Pinned<Namespace>>(x.value)!.stmts);
        return;
      case AstStmtDataKind.SEnum:
        for (const v of storeRefAsPtr<Pinned<Enum>>(x.value)!.values) {
          const value = v.value;
          if (value !== null) this.walkExpr(value);
        }
        return;
      case AstStmtDataKind.SLazyExport:
      case AstStmtDataKind.SBreak:
      case AstStmtDataKind.SContinue:
      case AstStmtDataKind.SComment:
      case AstStmtDataKind.SDirective:
      case AstStmtDataKind.SEmpty:
      case AstStmtDataKind.SDebugger:
      case AstStmtDataKind.STypeScript:
      case AstStmtDataKind.SImport:
      case AstStmtDataKind.SExportClause:
      case AstStmtDataKind.SExportFrom:
      case AstStmtDataKind.SExportStar:
        return;
    }
  }

  walkExpr(this: Pinned<ContextIdentifierVisitor>, e: Expr): void {
    if (!this.env.hasStack()) return;
    const data = e.data;
    switch (data.kind) {
      case AstExprDataKind.EObjectJSON:
      case AstExprDataKind.EArrayJSON:
        return;
      case AstExprDataKind.EIdentifier:
        this.checkCapturedReference(data.value);
        return;
      case AstExprDataKind.EImportIdentifier:
        this.checkCapturedReference(data.value);
        return;
      case AstExprDataKind.EBinary: {
        const b = data.value;
        if (codeBinaryAssignTarget(storeRefAsPtr<Pinned<Binary>>(b)!.op) !== AssignTarget.None) {
          if (this.error === null) {
            const result = failureOf(() => walkLvalForReassignment(this, storeRefAsPtr<Pinned<Binary>>(b)!.left), ThrownCompilerError);
            if (result instanceof ThrownCompilerError) this.error = result.error;
          }
        }
        this.walkExpr(storeRefAsPtr<Pinned<Binary>>(b)!.left);
        this.walkExpr(storeRefAsPtr<Pinned<Binary>>(b)!.right);
        return;
      }
      case AstExprDataKind.EUnary: {
        const u = data.value;
        const op = storeRefAsPtr<Pinned<Unary>>(u)!.op;
        if (op === Code.UnPreInc || op === Code.UnPreDec || op === Code.UnPostInc || op === Code.UnPostDec) {
          const data = storeRefAsPtr<Pinned<Unary>>(u)!.value.data;
          if (data.kind === AstExprDataKind.EIdentifier) {
            const ident = data.value;
            this.handleReassignmentIdentifier(ident);
          }
        }
        this.walkExpr(storeRefAsPtr<Pinned<Unary>>(u)!.value);
        return;
      }
      case AstExprDataKind.EArrow: {
        const a = data.value;
        this.pushFunctionScope();
        this.pushScope(storeRefAsPtr<Pinned<Arrow>>(a)!.body.loc);
        this.pushScope(storeRefAsPtr<Pinned<Arrow>>(a)!.body.loc);
        this.walkArgs(storeRefAsPtr<Pinned<Arrow>>(a)!.args);
        this.walkStmts(storeRefAsPtr<Pinned<Arrow>>(a)!.body.stmts);
        this.popScope();
        this.popScope();
        this.popFunctionScope();
        return;
      }
      case AstExprDataKind.EFunction:
        this.walkFn(storeRefAsPtr<Pinned<EFunction>>(data.value)!.func);
        return;
      case AstExprDataKind.EClass: {
        const c = data.value;
        const name = storeRefAsPtr<Pinned<AstGClass>>(c)!.className;
        if (name !== null) this.recordDecl(name.ref_);
        this.walkClass(storeRefAsPtr<Pinned<AstGClass>>(c)!);
        return;
      }
      case AstExprDataKind.EArray:
        for (const item of storeRefAsPtr<EArray>(data.value)!.items.all()) this.walkExpr(item);
        return;
      case AstExprDataKind.EObject:
        for (const p of storeRefAsPtr<EObject>(data.value)!.properties.all()) {
          if ((p.flags & (1 << Property.IsComputed)) !== 0) {
            const key = p.key;
            if (key !== null) this.walkExpr(key);
          }
          const value = p.value;
          if (value !== null) this.walkExpr(value);
          const init = p.initializer;
          if (init !== null) this.walkExpr(init);
        }
        return;
      case AstExprDataKind.ESpread:
        this.walkExpr(storeRefAsPtr<Pinned<Spread>>(data.value)!.value);
        return;
      case AstExprDataKind.EIf: {
        const c = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<AstEIf>>(c)!.test);
        this.walkExpr(storeRefAsPtr<Pinned<AstEIf>>(c)!.yes);
        this.walkExpr(storeRefAsPtr<Pinned<AstEIf>>(c)!.no);
        return;
      }
      case AstExprDataKind.EDot:
        this.walkExpr(storeRefAsPtr<Pinned<Dot>>(data.value)!.target);
        return;
      case AstExprDataKind.EIndex: {
        const i = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<Index>>(i)!.target);
        this.walkExpr(storeRefAsPtr<Pinned<Index>>(i)!.index);
        return;
      }
      case AstExprDataKind.ECall: {
        const c = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<Call>>(c)!.target);
        for (const a of storeRefAsPtr<Pinned<Call>>(c)!.args.all()) this.walkExpr(a);
        return;
      }
      case AstExprDataKind.ENew: {
        const n = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<New>>(n)!.target);
        for (const a of storeRefAsPtr<Pinned<New>>(n)!.args.all()) this.walkExpr(a);
        return;
      }
      case AstExprDataKind.EImport: {
        const i = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<Import>>(i)!.expr);
        this.walkExpr(storeRefAsPtr<Pinned<Import>>(i)!.options);
        return;
      }
      case AstExprDataKind.EAwait:
        this.walkExpr(storeRefAsPtr<Pinned<Await>>(data.value)!.value);
        return;
      case AstExprDataKind.EYield: {
        const v = storeRefAsPtr<Pinned<Yield>>(data.value)!.value;
        if (v !== null) {
          this.walkExpr(v);
          return;
        }
        return;
      }
      case AstExprDataKind.ETemplate: {
        const t = data.value;
        const tag = storeRefAsPtr<Pinned<Template>>(t)!.tag;
        if (tag !== null) this.walkExpr(tag.expr);
        for (const part of storeRefAsPtr<Pinned<Template>>(t)!.getParts()) this.walkExpr(part.value);
        return;
      }
      case AstExprDataKind.EJsxElement: {
        const j = data.value;
        const tag = storeRefAsPtr<Pinned<JSXElement>>(j)!.tag;
        if (tag !== null) this.walkExpr(tag);
        for (const p of storeRefAsPtr<Pinned<JSXElement>>(j)!.properties.all()) {
          if ((p.flags & (1 << Property.IsComputed)) !== 0) {
            const key = p.key;
            if (key !== null) this.walkExpr(key);
          }
          const value = p.value;
          if (value !== null) this.walkExpr(value);
          const init = p.initializer;
          if (init !== null) this.walkExpr(init);
        }
        for (const child of storeRefAsPtr<Pinned<JSXElement>>(j)!.children.all()) this.walkExpr(child);
        return;
      }
      case AstExprDataKind.EInlinedEnum:
        this.walkExpr(storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value);
        return;
      case AstExprDataKind.EPrivateIdentifier:
      case AstExprDataKind.ECommonjsExportIdentifier:
      case AstExprDataKind.EBoolean:
      case AstExprDataKind.EBranchBoolean:
      case AstExprDataKind.ENumber:
      case AstExprDataKind.EBigInt:
      case AstExprDataKind.EString:
      case AstExprDataKind.ERequireString:
      case AstExprDataKind.ERequireResolveString:
      case AstExprDataKind.ERequireCallTarget:
      case AstExprDataKind.ERequireResolveCallTarget:
      case AstExprDataKind.ERegExp:
      case AstExprDataKind.EMissing:
      case AstExprDataKind.EThis:
      case AstExprDataKind.ESuper:
      case AstExprDataKind.ENull:
      case AstExprDataKind.EUndefined:
      case AstExprDataKind.ENewTarget:
      case AstExprDataKind.EImportMeta:
      case AstExprDataKind.EImportMetaMain:
      case AstExprDataKind.ERequireMain:
      case AstExprDataKind.ESpecial:
      case AstExprDataKind.ENameOfSymbol:
        return;
    }
  }
}

/** Recursively walk an LVal pattern to find all reassignment target identifiers. */
function walkLvalForReassignment(visitor: Pinned<ContextIdentifierVisitor>, pattern: Expr): void {
  if (!visitor.env.hasStack()) return;
  const data = pattern.data;
  switch (data.kind) {
    case AstExprDataKind.EIdentifier: {
      const ident = data.value;
      visitor.handleReassignmentIdentifier(ident);
      return;
    }
    case AstExprDataKind.EImportIdentifier: {
      const ident = data.value;
      visitor.handleReassignmentIdentifier(ident);
      return;
    }
    case AstExprDataKind.EArray: {
      const pat = data.value;
      for (const element of storeRefAsPtr<EArray>(pat)!.items.all()) {
        if (element.data.kind !== AstExprDataKind.EMissing) walkLvalForReassignment(visitor, element);
      }
      return;
    }
    case AstExprDataKind.EObject: {
      const pat = data.value;
      for (const prop of storeRefAsPtr<EObject>(pat)!.properties.all()) {
        if (prop.kind === PropertyKind.Spread) {
          const value = prop.value;
          if (value !== null) walkLvalForReassignment(visitor, value);
        } else {
          const value = prop.value;
          if (value !== null) walkLvalForReassignment(visitor, value);
        }
      }
      return;
    }
    case AstExprDataKind.EBinary: {
      const pat = data.value;
      if (storeRefAsPtr<Pinned<Binary>>(pat)!.op === Code.BinAssign) {
        walkLvalForReassignment(visitor, storeRefAsPtr<Pinned<Binary>>(pat)!.left);
        return;
      }
      break;
    }
    case AstExprDataKind.ESpread: {
      const pat = data.value;
      walkLvalForReassignment(visitor, storeRefAsPtr<Pinned<Spread>>(pat)!.value);
      return;
    }
    case AstExprDataKind.EDot:
    case AstExprDataKind.EIndex:
      return;
  }
  // Interior mutability - not a variable reassignment
  recordUnsupportedLval(visitor.env, exprTypeName(pattern.data), convertLoc(pattern.loc));
}

function exprTypeName(data: Data): string {
  "use inline";
  switch (data.kind) {
    case AstExprDataKind.EBinary:
      return "BinaryExpression";
    case AstExprDataKind.EUnary:
      return "UnaryExpression";
    case AstExprDataKind.ECall:
      return "CallExpression";
    default:
      return "Expression";
  }
}

/**
 * Record the TS-faithful Todo for an unsupported assignment-target wrapper
 * node, mirroring the TypeScript `FindContextIdentifiers` pass. TS throws
 * immediately (CompilerError.throwTodo in handleAssignment's default case),
 * aborting before BuildHIR ever runs or logs, so this must return Err rather
 * than record-and-continue: otherwise Rust emits HIR debug entries for a
 * function TS never lowered.
 */
function recordUnsupportedLval(env: Pinned<Environment>, typeName: string, loc: SourceLocation | null): void {
  const err = pinned(CompilerError.new());
  err.pushErrorDetail(
    new CompilerErrorDetail(
      ErrorCategory.Todo,
      /* reason */ `[FindContextIdentifiers] Cannot handle Object destructuring assignment target ${typeName}`,
      /* description */ null,
      loc,
      /* suggestions */ null,
    ),
  );
  throw new ThrownCompilerError(err);
}

/**
 * Check if a binding declared at `binding_scope` is captured by a function at `functionScope`.
 * Returns true if the binding is declared above the function (in the parent scope or higher).
 */
function isCapturedByFunction(declDepth: u32 | null, fnDepth: u32): boolean {
  "use inline";
  if (declDepth !== null) return declDepth < fnDepth;
  return true;
}

/**
 * Find context identifiers for a function: variables that are captured across
 * function boundaries and need StoreContext/LoadContext semantics.
 *
 * A binding is a context identifier if:
 * - It is reassigned from inside a nested function (`reassignedByInnerFn`), OR
 * - It is reassigned AND referenced from inside a nested function
 *   (`reassigned && referencedByInnerFn`)
 *
 * This is the Rust equivalent of the TypeScript `FindContextIdentifiers` pass.
 */
export function findContextIdentifiers(func: FunctionNode, host: Host, env: Pinned<Environment>): HashSet<AstRef, typeof OfU64> {
  const visitor = pinned(
    new ContextIdentifierVisitor(
      host,
      env,
      /* scopeStack */ vecOf<Pinned<Scope>>([host.moduleScope()]),
      /* functionStack */ new Vec<true>(),
      /* bindingInfo */ HashMap.default2_2(OfU64),
      /* declDepth */ HashMap.default2(OfU64),
      /* innerReferences */ new Vec<[u64, u32]>(),
      /* innerReassignments */ new Vec<[u64, u32]>(),
      /* error */ null,
    ),
  );
  // Walk params and body (like Babel's func.traverse())
  visitor.pushScope(functionNodeArgsLoc(func));
  visitor.pushScope(functionNodeBody(func).loc);
  visitor.walkArgs(functionNodeArgs(func));
  visitor.walkStmts(functionNodeBody(func).stmts);
  if (!visitor.env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  const error = visitor.error;
  if (error !== null) throw new ThrownCompilerError(error);
  // Supplement the walker-based analysis with referenceToBinding data.
  // The AST walker doesn't visit identifiers inside type annotations,
  // but Babel's traverse (used by TS findContextIdentifiers) does.
  // Bun's parser strips type annotations before this pass runs, so the
  // upstream supplemental scan over `ref_node_id_to_binding` is a no-op
  // here and is omitted.
  // Resolve deferred inner-function references/reassignments against the
  // collected declaration depths.
  const all = visitor.innerReferences.taken().all();
  for (const [ref_, fnDepth] of all) {
    const visitorEq = visitor.declDepth.find(ref_);
    if (isCapturedByFunction(visitorEq !== null ? visitor.declDepth.rows.values.room[visitorEq] : null, fnDepth)) {
      const info = visitor.bindingInfo.getOrInsertWith(ref_, () => BindingInfo.default());
      info.referencedByInnerFn = true;
    }
  }
  const visitorAll = visitor.innerReassignments.taken().all();
  for (const [ref_, fnDepth] of visitorAll) {
    const visitorEq = visitor.declDepth.find(ref_);
    if (isCapturedByFunction(visitorEq !== null ? visitor.declDepth.rows.values.room[visitorEq] : null, fnDepth)) {
      const info = visitor.bindingInfo.getOrInsertWith(ref_, () => BindingInfo.default());
      info.reassignedByInnerFn = true;
    }
  }
  // Collect results
  const iterator = pinned(visitor.bindingInfo.moved().intoIterRecords());
  const set = pinned(HashSet.default2<AstRef, typeof OfU64>(OfU64));
  for (let next = iterator.next_3(); next !== null; next = iterator.next_3()) {
    const info = next[1];
    if (!(info.reassignedByInnerFn || (info.reassigned && info.referencedByInnerFn))) continue;
    const value = next[0];
    set.insert(value);
  }
  return set.moved();
}
