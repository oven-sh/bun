"use on demand";
"use among threads";
import { orderOfBytes } from "../../../rust/buf.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { searchBy } from "../../../rust/vec.ts";
import type { ResolvedBuiltins } from "../builtins/resolve.ts";
import { BuiltinKind, Mutability } from "../builtins/table/entries.ts";
import { BuiltinId, builtinIdCmp } from "../../codegen/aot-builtin-ids.ts";
import { MemberLookupKind, findName, global, lookupEntry, member, ownMember } from "../../codegen/aot-builtin-table.ts";
import { type Interner, KNOWN_undefined, type SemaAtom, __proto__ } from "../../sema/atom.ts";
import { type BoundInInArena, ParentKind } from "../../sema/bind/index.ts";
import { BindingTag, CommonJsVariable, equalsBinding } from "../../sema/bind/runtime.ts";
import type { Decisions } from "../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  Chain,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FnBodyKind,
  type FnId,
  type IdList,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  VarKind,
  exprIdFrom,
  exprIdIsNone,
  fileInBranches,
  propIdFrom,
  stmtIdFrom,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";

export class Quiet implements Value {
  constructor(
    readonly atoms: Pinned<Interner>,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly decisions: Pinned<Decisions>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly allowsReadsOfOpenGlobals: boolean,
    readonly runsNothing: (a: CallId) => boolean,
  ) {}

  findLockedBuiltin(expression: ExprId): BuiltinId | null {
    const { hir, bound } = this;
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    const kind = hir.exprs[expression2].kind;
    let found: BuiltinId;
    if (kind.kind === ExprKindTag.Ident && isGlobalName(bound, expression2)) {
      const name = kind.value;
      const builtinName = findName(this.atoms.bytes(name));
      if (builtinName === null) return null;
      const builtinId = global(builtinName);
      if (builtinId === null) return null;
      found = builtinId;
    } else {
      const exprId = plainMember(hir, expression2);
      if (exprId === null) return null;
      const [object, name] = exprId;
      const holder = this.findLockedBuiltin(object);
      if (holder === null) return null;
      const builtinName = findName(this.atoms.bytes(name));
      if (builtinName === null) return null;
      const memberLookup = member(holder, builtinName);
      if (memberLookup.kind !== MemberLookupKind.Found) return null;
      found = memberLookup.value;
    }
    const entry = lookupEntry(found);
    const isFixedValue =
      entry.mutability === Mutability.AlwaysLocked && entry.kind !== BuiltinKind.Accessor && !this.builtins.isUnlocked(found);
    return isFixedValue ? found : null;
  }

  namesLockedObject(expression: ExprId): boolean {
    const found = this.findLockedBuiltin(expression);
    if (found === null) return false;
    const kind = lookupEntry(found).kind;
    return !(
      kind === BuiltinKind.Accessor ||
      kind === BuiltinKind.DataProperty ||
      kind === BuiltinKind.Constant ||
      kind === BuiltinKind.NativeBinding
    );
  }

  isThisOfFile(expression: ExprId): boolean {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    return this.hir.exprs[expression2].kind.kind === ExprKindTag.This && isInStatementOfFile(this.bound, expression2);
  }

  isUntouchedExports(expression: ExprId): boolean {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const kind = this.hir.exprs[expression2].kind;
    const isExportsVariable =
      kind.kind === ExprKindTag.Ident &&
      equalsBinding(this.bound.binding(expression2), { kind: BindingTag.CommonJs, value: CommonJsVariable.Exports }) &&
      hasFixedBinding(this.bound, expression2);
    return isExportsVariable || this.isThisOfFile(expression2);
  }

  isQuietName(expression: ExprId, name: SemaAtom): boolean {
    if (!hasFixedBinding(this.bound, expression)) return false;
    switch (this.bound.binding(expression).kind) {
      case BindingTag.Symbol:
      case BindingTag.CommonJs:
        return true;
      case BindingTag.Arguments:
        return false;
      case BindingTag.Free:
        return name === KNOWN_undefined || this.allowsReadsOfOpenGlobals || this.findLockedBuiltin(expression) !== null;
    }
  }

  isPathFromGlobal(expression: ExprId): boolean {
    const { hir, bound } = this;
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    const kind = hir.exprs[expression2].kind;
    if (kind.kind === ExprKindTag.ImportMeta) return true;
    if (kind.kind === ExprKindTag.Ident) return isGlobalName(bound, expression2);
    const member = plainMember(hir, expression2);
    return member !== null && this.isPathFromGlobal(member[0]);
  }

  isQuietMember(expression: ExprId): boolean {
    const member = plainMember(this.hir, expression);
    return (
      member !== null &&
      (this.findLockedBuiltin(expression) !== null ||
        this.isUntouchedExports(member[0]) ||
        (this.allowsReadsOfOpenGlobals && this.isPathFromGlobal(member[0])))
    );
  }

  isQuietLiteral(properties: Span<PropId>): boolean {
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    let found: boolean = true;
    for (let i = from; i < end; i++) {
      const property = propIdFrom(i);
      const property2 = this.hir.props[property];
      const hasPlainKey = property2.key.kind === PropKeyKind.Name;
      const kind = property2.kind;
      let holds: boolean;
      switch (kind) {
        case PropKind.Init:
        case PropKind.Shorthand:
          holds = hasPlainKey && this.isQuietExpression(property2.value);
          break;
        case PropKind.Method:
        case PropKind.Getter:
        case PropKind.Setter:
          holds = hasPlainKey;
          break;
        default:
          holds = false;
          break;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  isQuietWhenCalled(function_: FnId): boolean {
    const record = this.hir.fns[function_];
    if ((record.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0 || !record.params.isEmpty()) return false;
    const body = record.body;
    switch (body.kind) {
      case FnBodyKind.None:
        return false;
      case FnBodyKind.Expr: {
        const body2 = body.value;
        return this.isQuietExpression(body2);
      }
      case FnBodyKind.Block: {
        const statements = body.value;
        const range = statements.range();
        const all = this.hir.ids;
        const [from, to] = range;
        return allFrom(from, to, i => this.isQuietStatement(stmtIdFrom(all[i])));
      }
    }
  }

  isQuietCall(call: CallId): boolean {
    const hir = this.hir;
    const site = hir.calls[call];
    if (site.chain !== Chain.No) return false;
    if (this.runsNothing(call)) {
      const range = site.args.range();
      const all = hir.ids;
      const [from, to] = range;
      return allFrom(from, to, i => this.isQuietExpression(exprIdFrom(all[i])));
    }
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, site.callee)].kind;
    if (kind.kind === ExprKindTag.Fn) {
      const function_ = kind.value;
      return site.args.isEmpty() && this.isQuietWhenCalled(function_);
    }
    return false;
  }

  isQuietExpression(expression: ExprId): boolean {
    const hir = this.hir;
    for (;;) {
      if (exprIdIsNone(expression) || this.decisions.isDeadExpr(expression)) return true;
      expression = fileInSkipTypeAssertions(hir, expression);
      const kind = hir.exprs[expression].kind;
      if (!(
        kind.kind === ExprKindTag.Binary &&
        (kind.op === BinOp.And ||
          kind.op === BinOp.Or ||
          kind.op === BinOp.Nullish ||
          kind.op === BinOp.Comma ||
          kind.op === BinOp.EqEqEq ||
          kind.op === BinOp.NotEqEq) &&
        this.isQuietExpression(kind.right)
      )) {
        return this.isQuietOperand(expression);
      }
      expression = kind.left;
    }
  }

  isQuietOperand(expression: ExprId): boolean {
    const hir = this.hir;
    const kind = hir.exprs[expression].kind;
    switch (kind.kind) {
      case ExprKindTag.Missing:
      case ExprKindTag.This:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.ImportMeta:
      case ExprKindTag.Fn:
        return true;
      case ExprKindTag.Template:
        return kind.exprs.isEmpty();
      case ExprKindTag.Ident: {
        const name = kind.value;
        return this.isQuietName(expression, name);
      }
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        return this.isQuietMember(expression);
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not || kind.op === UnOp.Void || kind.op === UnOp.Typeof) return this.isQuietExpression(kind.operand);
        break;
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        return this.isQuietExpression(test) && this.isQuietExpression(branches2.yes) && this.isQuietExpression(branches2.no);
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        return this.isQuietLiteral(properties);
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        const range = elements.range();
        const all = hir.ids;
        const [from, to] = range;
        return allFrom(from, to, i => this.isQuietExpression(exprIdFrom(all[i])));
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        return this.isQuietCall(call);
      }
    }
    return false;
  }

  isQuietDeclaration(declaration: VarDeclId): boolean {
    const declaration2 = this.hir.varDecls[declaration];
    const holds =
      this.hir.pats[declaration2.pat].kind.kind === PatKindTag.Ident &&
      (declaration2.kind === VarKind.Var || declaration2.kind === VarKind.Let || declaration2.kind === VarKind.Const);
    return holds && this.isQuietExpression(declaration2.init);
  }

  isQuietStatement(statement: StmtId): boolean {
    const hir = this.hir;
    if (this.decisions.isDeadStmt(statement)) return true;
    const kind = hir.stmts[statement].kind;
    switch (kind.kind) {
      case StmtKindTag.Empty:
      case StmtKindTag.Directive:
      case StmtKindTag.Fn:
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.Import:
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar:
      case StmtKindTag.ExportAsNamespace:
        return true;
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        return allFrom(from, end, i => this.isQuietDeclaration(varDeclIdFrom(i)));
      }
      case StmtKindTag.Expr:
        return this.isQuietExpression(kind.value);
      case StmtKindTag.Return:
        return this.isQuietExpression(kind.value);
      case StmtKindTag.ExportDefault:
        return this.isQuietExpression(kind.value);
      default:
        return false;
    }
  }

  findEndOfHead(): u32 {
    return this.findEndOfHeadIn(this.hir.body);
  }

  findEndOfHeadIn(statements: IdList<StmtId>): u32 {
    const hir = this.hir;
    const range = statements.range();
    const all = hir.ids;
    const [from, to] = range;
    let first: u32 | null = null;
    for (let i = from; i < to; i++) {
      const item = stmtIdFrom(all[i]);
      if (!this.isQuietStatement(item)) {
        first = item;
        break;
      }
    }
    if (first === null) return 0xffffffff;
    const kind = hir.stmts[first].kind;
    if (kind.kind !== StmtKindTag.Var) return hir.stmts[first].start;
    const declarations = kind.value;
    const fromStart = declarations.start;
    const end = (declarations.start + declarations.len) >>> 0;
    let first2: u32 | null = null;
    for (let i = fromStart; i < end; i++) {
      const item = varDeclIdFrom(i);
      if (!this.isQuietDeclaration(item)) {
        first2 = item;
        break;
      }
    }
    const first3 = first2!;
    return hir.pats[hir.varDecls[first3].pat].pos;
  }
}

export function isAbsentFromObjectPrototype(atoms: Pinned<Interner>, added: Lasting<[BuiltinId, SemaAtom][]>, name: SemaAtom): boolean {
  const knownName = findName(atoms.bytes(name));
  const isInherited = knownName !== null && ownMember(BuiltinId.ObjectPrototype, knownName) !== null;
  const sought = atoms.bytes(name);
  const isAdded = !(
    searchBy(added, ([holder, laid]) => {
      const all = atoms.bytes(laid);
      return builtinIdCmp(holder, BuiltinId.ObjectPrototype) || orderOfBytes(all, sought);
    }) instanceof ThrownUsize
  );
  return !isInherited && !isAdded && name !== __proto__;
}

export function isInStatementOfFile(bound: Pinned<BoundInInArena>, expression: ExprId): boolean {
  const statementOfExpr = bound.statementOfExpr(expression);
  return statementOfExpr !== null && bound.parentOfStmt(statementOfExpr).kind === ParentKind.File;
}

export function hasFixedBinding(bound: Pinned<BoundInInArena>, name: ExprId): boolean {
  return bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: name }) === null;
}

export function isGlobalName(bound: Pinned<BoundInInArena>, name: ExprId): boolean {
  "use inline";
  return bound.binding(name).kind === BindingTag.Free && hasFixedBinding(bound, name);
}

export function plainMember(hir: Pinned<FileInInArena>, expression: ExprId): [ExprId, SemaAtom] | null {
  const kind = hir.exprs[expression].kind;
  if (!((kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) || (kind.kind === ExprKindTag.Index && kind.chain === Chain.No)))
    return null;
  const key = fileInMemberKey(hir, expression);
  if (key === null) return null;
  if (key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    return [object, name];
  }
  return null;
}
