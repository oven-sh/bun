"use on demand";
"use among threads";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { type BoundInInArena, DeclKind, OfSymbolId, type SymbolId } from "../bind/index.ts";
import { BindingKind, BindingTag } from "../bind/runtime.ts";
import { type TreeNode, TreeNodeTag, pushChildren } from "./children.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_STATIC,
  OfExprId,
  PatKindTag,
  type StmtId,
  StmtKindTag,
  exprIdIsSome,
  exprIdSome,
  memberIdFrom,
  stmtIdFrom,
  varDeclIdFrom,
} from "../hir.ts";
import { fileInSkipTypeAssertions } from "../hir/expr-flags.ts";
import { isMovedToFileStart } from "../hir/runtime-syntax.ts";
import type { FileInInArena } from "../node.ts";

const RUNS_LATER: u32 = 0xffffffff;

export class RunOrder implements Value {
  constructor(
    readonly statementOfInitializer: Inline<Pinned<HashMap<ExprId, u32, typeof OfExprId>>>,
    public statementOfRead: Pinned<Vec<u32>> | null,
    public firstFunctionUse: u32 | null,
  ) {}

  static new(hir: Pinned<FileInInArena>): RunOrder {
    const statementOfInitializer = pinned(HashMap.default2<ExprId, u32, typeof OfExprId>(OfExprId));
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    const count = to - from;
    for (let i = 0; i < count; i++) {
      const number = 1 + i;
      const statement = stmtIdFrom(all[from + i]);
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.Var) {
        const declarations = kind.value;
        const fromStart = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        for (let i2 = fromStart; i2 < end; i2++) {
          const k = exprIdSome(hir.varDecls[varDeclIdFrom(i2)].init);
          if (k === null) continue;
          statementOfInitializer.insert(k, number);
        }
      }
    }
    return new RunOrder(statementOfInitializer.moved(), null, null);
  }

  /** Like `isReadBehind`, for a read in a function too. */
  isInitializedAt(
    this: Pinned<RunOrder>,
    hir: Pinned<FileInInArena>,
    bound: Pinned<BoundInInArena>,
    read: ExprId,
    initializer: ExprId,
  ): boolean {
    const initialized = this.statementOfInitializer.lookUp(initializer);
    if (initialized === undefined) return false;
    this.statementOfRead ??= findStatementsOfReads(hir);
    const statement = this.statementOfRead.room[read];
    if (statement === 0) {
      this.firstFunctionUse ??= FunctionUses.findFirst(hir, bound);
      return initialized < this.firstFunctionUse;
    }
    return statement >= initialized;
  }

  isReadBehind(this: Pinned<RunOrder>, hir: Pinned<FileInInArena>, read: ExprId, initializer: ExprId): boolean {
    const initialized = this.statementOfInitializer.lookUp(initializer);
    if (initialized === undefined) return false;
    this.statementOfRead ??= findStatementsOfReads(hir);
    return this.statementOfRead.room[read] >= initialized;
  }
}

/**
 * Finds the first statement of a file that may call one of the file's functions, or pass one to
 * other code. No function of the file runs before it.
 */
class FunctionUses implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly exported: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly variablesWithFunctions: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
  ) {}

  static findFirst(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): u32 {
    const uses = pinned(
      new FunctionUses(hir, bound, exportedSymbols(hir, bound), /* variablesWithFunctions */ HashSet.default2(OfSymbolId)),
    );
    // An import cycle may call it before the first statement: plain Bun also moves classes and
    // default exports up.
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    const iterator = pinned(new Iter<SymbolId>(uses.exported.all.all(), 0));
    let found: boolean = false;
    for (let next: SymbolId | null = iterator.next(); next !== null; next = iterator.next()) {
      if (uses.holdsFunction(next)) {
        found = true;
        break;
      }
    }
    if (found || anyFrom(from, to, i => uses.isDefaultFunction(stmtIdFrom(all[i])))) return 0;
    const range2 = hir.body.range();
    const ids = hir.ids;
    const [from2, to2] = range2;
    const count = to2 - from2;
    let result: [u32, u32] | null = null;
    for (let i = 0; i < count; i++) {
      const item = 1 + i;
      const statement = stmtIdFrom(ids[from2 + i]);
      if (uses.hasUse(statement)) {
        result = [item, statement];
        break;
      }
    }
    return result !== null ? result[0] : 0xffffffff;
  }

  isDefaultFunction(this: Pinned<FunctionUses>, statement: StmtId): boolean {
    const kind = this.hir.stmts[statement].kind;
    if (kind.kind !== StmtKindTag.ExportDefault) return false;
    const stack = pinned(vecOf<TreeNode>([{ kind: TreeNodeTag.Expr, value: kind.value }]));
    while (stack.length > 0) {
      const node = stack.pop();
      if (node.kind === TreeNodeTag.Function || node.kind === TreeNodeTag.Class) return true;
      pushChildren(this.hir, node, stack);
    }
    return false;
  }

  hasUse(this: Pinned<FunctionUses>, statement: StmtId): boolean {
    const hir = this.hir;
    const stack = pinned(new Vec<TreeNode>());
    const kind = hir.stmts[statement].kind;
    switch (kind.kind) {
      case StmtKindTag.Fn:
        break;
      case StmtKindTag.Class:
        return !isMovedToFileStart(hir, statement);
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        for (let i = from; i < end; i++) {
          const declaration = hir.varDecls[varDeclIdFrom(i)];
          const exprId = exprIdSome(declaration.init);
          const init = exprId !== null ? fileInSkipTypeAssertions(hir, exprId) : null;
          if (hir.pats[declaration.pat].kind.kind === PatKindTag.Ident && init !== null && hir.exprs[init].kind.kind === ExprKindTag.Fn) {
            const symbol = this.bound.declaredSymbol({ kind: DeclKind.Var, value: declaration.pat });
            if (this.exported.has(symbol)) return true;
            this.variablesWithFunctions.insert(symbol);
            continue;
          }
          stack.push({ kind: TreeNodeTag.Pattern, value: declaration.pat });
          const some2 = exprIdSome(declaration.init);
          if (some2 !== null) stack.push({ kind: TreeNodeTag.Expr, value: some2 });
        }
        break;
      }
      default:
        stack.push({ kind: TreeNodeTag.Stmt, value: statement });
    }
    while (stack.length > 0) {
      const node = stack.pop();
      let mayRunFunction: boolean;
      switch (node.kind) {
        case TreeNodeTag.Function:
        case TreeNodeTag.Class:
          mayRunFunction = true;
          break;
        case TreeNodeTag.Expr:
          mayRunFunction = this.mayRunFunction(node.value);
          break;
        case TreeNodeTag.Stmt: {
          const stmt = node.value;
          mayRunFunction = mayRunFunctionUnnamed(hir, stmt);
          break;
        }
        case TreeNodeTag.Pattern:
          mayRunFunction = false;
          break;
      }
      if (mayRunFunction) return true;
      pushChildren(hir, node, stack);
    }
    return false;
  }

  mayRunFunction(this: Pinned<FunctionUses>, e: ExprId): boolean {
    switch (this.hir.exprs[e].kind.kind) {
      case ExprKindTag.Ident:
        return this.namesFunction(e);
      case ExprKindTag.Call:
        return this.bound.evalScope(e) !== null;
      case ExprKindTag.Jsx:
      case ExprKindTag.JsxText:
      case ExprKindTag.ImportCall:
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
      case ExprKindTag.Super:
      case ExprKindTag.PrivateIdentifier:
      case ExprKindTag.Yield:
      case ExprKindTag.NewTarget:
      case ExprKindTag.Missing:
        // The factory of an element is called without a mention of it.
        return true;
      case ExprKindTag.This:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.Template:
      case ExprKindTag.TaggedTemplate:
      case ExprKindTag.Array:
      case ExprKindTag.Object:
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
      case ExprKindTag.New:
      case ExprKindTag.Unary:
      case ExprKindTag.Binary:
      case ExprKindTag.Assign:
      case ExprKindTag.Cond:
      case ExprKindTag.Spread:
      case ExprKindTag.Await:
      case ExprKindTag.As:
      case ExprKindTag.Satisfies:
      case ExprKindTag.AsConst:
      case ExprKindTag.NonNull:
      case ExprKindTag.Instantiation:
      case ExprKindTag.ImportMeta:
        return false;
    }
  }

  namesFunction(this: Pinned<FunctionUses>, identifier: ExprId): boolean {
    "use inline";
    const binding = this.bound.binding(identifier);
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      return this.holdsFunction(symbol);
    }
    return false;
  }

  holdsFunction(this: Pinned<FunctionUses>, symbol: SymbolId): boolean {
    const kind = this.bound.bindingKind(symbol);
    let holds: boolean = kind === BindingKind.Function || kind === BindingKind.Class;
    if (!holds) {
      holds = this.variablesWithFunctions.has(symbol);
    }
    return holds || this.bound.symbol(symbol).decls.some(x => x.kind === DeclKind.Fn || x.kind === DeclKind.Class);
  }
}

function mayRunFunctionUnnamed(hir: Pinned<FileInInArena>, statement: StmtId): boolean {
  switch (hir.stmts[statement].kind.kind) {
    case StmtKindTag.Enum:
    case StmtKindTag.Module:
    case StmtKindTag.With:
    case StmtKindTag.ImportEquals:
    case StmtKindTag.Fn:
    case StmtKindTag.Class:
    case StmtKindTag.Return:
      return true;
    case StmtKindTag.Empty:
    case StmtKindTag.Debugger:
    case StmtKindTag.Expr:
    case StmtKindTag.Var:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.If:
    case StmtKindTag.For:
    case StmtKindTag.ForIn:
    case StmtKindTag.ForOf:
    case StmtKindTag.While:
    case StmtKindTag.DoWhile:
    case StmtKindTag.Block:
    case StmtKindTag.Switch:
    case StmtKindTag.Try:
    case StmtKindTag.Throw:
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
    case StmtKindTag.Labeled:
    case StmtKindTag.Import:
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAssign:
    case StmtKindTag.ExportAsNamespace:
    case StmtKindTag.Directive:
      return false;
  }
}

function exportedSymbols(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): HashSet<SymbolId, typeof OfSymbolId> {
  const symbols = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
  if (!hir.hasModuleSyntax) return symbols.moved();
  const all = bound.table(bound.symbol(bound.fileSymbol).exports);
  for (const [, exported] of all) {
    symbols.insert(exported);
    for (const declaration of bound.symbol(exported).decls) {
      if (declaration.kind === DeclKind.ExportSpec) {
        const spec = declaration.value;
        const exportedBinding = bound.exportedBinding(spec);
        if (exportedBinding.kind === BindingTag.Symbol) {
          const local = exportedBinding.value;
          symbols.insert(local);
        }
      } else if (declaration.kind === DeclKind.Var || declaration.kind === DeclKind.Fn || declaration.kind === DeclKind.Class) {
        symbols.insert(bound.declaredSymbol(declaration));
      }
    }
  }
  return symbols.moved();
}

function findStatementsOfReads(hir: Pinned<FileInInArena>): Vec<u32> {
  const statementOfRead = pinned(vecOf(filled<u32>(hir.exprs.length, 0)));
  const stack = pinned(new Vec<TreeNode>());
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = to - from;
  for (let i = 0; i < count; i++) {
    const number = 1 + i;
    const statement = stmtIdFrom(all[from + i]);
    stack.push({ kind: TreeNodeTag.Stmt, value: statement });
    while (stack.length > 0) {
      const node = stack.pop();
      switch (node.kind) {
        case TreeNodeTag.Function:
          continue;
        case TreeNodeTag.Expr: {
          const e = node.value;
          if (statementOfRead.room[e] === RUNS_LATER) {
            statementOfRead.room[e] = 0;
            continue;
          }
          const nodeE = node.value;
          if (hir.exprs[nodeE].kind.kind === ExprKindTag.Ident) {
            statementOfRead.room[nodeE] = number;
            break;
          }
          break;
        }
        case TreeNodeTag.Class: {
          const class_ = node.value;
          const self = hir.classes[class_].members;
          const fromStart = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i2 = fromStart; i2 < end; i2++) {
            const member = hir.members[memberIdFrom(i2)];
            if (exprIdIsSome(member.init) && (member.flags & FLAGS_STATIC) === 0) statementOfRead.room[member.init] = RUNS_LATER;
          }
          break;
        }
        case TreeNodeTag.Stmt:
        case TreeNodeTag.Pattern:
          break;
      }
      pushChildren(hir, node, stack);
    }
  }
  return statementOfRead.moved();
}
