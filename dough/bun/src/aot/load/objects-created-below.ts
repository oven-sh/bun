"use on demand";
"use among threads";
import { isText } from "../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned, roomy, searchBy, sortPart } from "../../../rust/vec.ts";
import { finishFile } from "./react-compiler/module-items.ts";
import "../../model/rustc-hash.ts";
import { HashMap, IntoValues } from "../../model/std/collections/hash/map.ts";
import { ATOM_NONE, type Interner, type SemaAtom, __proto__, prototype as atomPrototype } from "../../sema/atom.ts";
import { type BoundInInArena, DeclKind, OfSymbolId, type Parent, ParentKind, type SymbolId } from "../../sema/bind/index.ts";
import { BindingTag } from "../../sema/bind/runtime.ts";
import {
  BinOp,
  Call,
  type CallId,
  Chain,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FnBodyKind,
  FnKind,
  Func,
  PARAM_ID_NONE,
  PatKindTag,
  PropKeyKind,
  PropKind,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  type VarDecl,
  type VarDeclId,
  VarKind,
  exprIdFrom,
  exprIdSome,
  fileInAddCall,
  fileInAddFn,
  fileInAddVarDecls,
  fileInDot,
  fileInExpr,
  fileInFromFile,
  fileInList,
  fileInSetStmtKind,
  fileInStmt,
  propIdFrom,
  stmtIdFrom,
  stmtIdSome,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import { fileInIsWrittenInBrackets } from "../../sema/hir/expr-flags.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { TreeChange } from "../../sema/resolve/code-host.ts";

class Prototype implements Value {
  constructor(
    readonly statement: StmtId,
    readonly declaration: VarDeclId,
    readonly value: ExprId,
    readonly above: SymbolId | null,
    readonly mentions: Inline<Pinned<Vec<ExprId>>>,
    readonly created: Inline<Pinned<Vec<[ExprId, CallId]>>>,
  ) {}

  moved(): Prototype {
    return new Prototype(this.statement, this.declaration, this.value, this.above, this.mentions.moved(), this.created.moved());
  }
}

class Finder implements Value {
  constructor(
    readonly atoms: Pinned<Interner>,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
  ) {}

  isLiteralOfMethods(literal: ExprId): boolean {
    const hir = this.hir;
    const kind = hir.exprs[literal].kind;
    if (kind.kind !== ExprKindTag.Object) return false;
    const properties = kind.value;
    const isFunction = (value: ExprId): boolean => {
      if (hir.exprs[value].kind.kind === ExprKindTag.Fn) return true;
      return false;
    };
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    if (!anyFrom(from, end, i => isFunction(hir.props[propIdFrom(i)].value))) return false;
    const fromStart = properties.start;
    const end2 = (properties.start + properties.len) >>> 0;
    let found: boolean = true;
    for (let i = fromStart; i < end2; i++) {
      const id = propIdFrom(i);
      const property = hir.props[id];
      const kind = hir.exprs[property.value].kind;
      let isConstant: boolean;
      switch (kind.kind) {
        case ExprKindTag.Null:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Number:
        case ExprKindTag.String:
          isConstant = true;
          break;
        default:
          isConstant = false;
      }
      const propertyKind = property.kind;
      const holds =
        (propertyKind === PropKind.Method || propertyKind === PropKind.Init) &&
        holdsFor(property.key, key => key.kind === PropKeyKind.Name && key.value !== __proto__);
      if (!(holds && (isConstant || isFunction(property.value)))) {
        found = false;
        break;
      }
    }
    return found;
  }

  findParent(call: CallId): [SymbolId, ExprId] | null {
    const hir = this.hir;
    const call2 = hir.calls[call];
    const { callee, args, chain } = call2;
    const kind = hir.exprs[callee].kind;
    if (kind.kind !== ExprKindTag.Dot) return null;
    const { obj: object, name } = kind;
    const kind2 = hir.exprs[object].kind;
    if (kind2.kind !== ExprKindTag.Ident) return null;
    const holder = kind2.value;
    const holds =
      fileInIsWrittenInBrackets(hir, callee) || chain !== Chain.No || args.len !== 1 || !isText(this.atoms.bytes(name), "create");
    if (holds || !isText(this.atoms.bytes(holder), "Object") || this.bound.binding(object).kind !== BindingTag.Free) return null;
    const range = args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom >= to) return null;
    const parent = exprIdFrom(ids[rangeFrom]);
    const kind3 = hir.exprs[parent].kind;
    const binding = this.bound.binding(parent);
    if (kind3.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      return [symbol, parent];
    }
    return null;
  }

  findPrototypes(): Pinned<HashMap<SymbolId, Pinned<Prototype>, typeof OfSymbolId>> {
    const { hir, bound } = this;
    const prototypes = pinned(HashMap.default2<SymbolId, Pinned<Prototype>, typeof OfSymbolId>(OfSymbolId));
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      if (kind.kind !== StmtKindTag.Var) continue;
      const declarations = kind.value;
      const fromStart = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      for (let i2 = fromStart; i2 < end; i2++) {
        const declaration = varDeclIdFrom(i2);
        const varDecl = hir.varDecls[declaration];
        const { pat, init } = varDecl;
        if (varDecl.kind !== VarKind.Const || init === EXPR_ID_NONE || hir.pats[pat].kind.kind !== PatKindTag.Ident) continue;
        const kind = hir.exprs[init].kind;
        let above: SymbolId | null;
        if (kind.kind === ExprKindTag.Call) {
          const call = kind.value;
          const parent = this.findParent(call);
          above = parent !== null ? parent[0] : null;
        } else {
          above = null;
        }
        if (above === null && !this.isLiteralOfMethods(init)) continue;
        const symbol = bound.declaredSymbol({ kind: DeclKind.Var, value: pat });
        if (bound.isStableBinding(symbol) && !bound.isExportedByContainer({ kind: DeclKind.Var, value: pat }))
          prototypes.insert(
            symbol,
            new Prototype(
              statement,
              declaration,
              /* value */ init,
              above,
              /* mentions */ new Vec<u32>(),
              /* created */ new Vec<[u32, u32]>(),
            ),
          );
      }
    }
    return prototypes;
  }

  runsOnce(expression: ExprId): boolean {
    const { hir, bound } = this;
    let parent = bound.parentOfExpr(expression);
    for (;;) {
      let parent3: Parent;
      switch (parent.kind) {
        case ParentKind.File:
          return true;
        case ParentKind.Expr: {
          const above = parent.value;
          parent3 = bound.parentOfExpr(above);
          break;
        }
        case ParentKind.VarInit: {
          const declaration = parent.value;
          const statement = stmtIdSome(bound.varStmt[declaration]);
          if (statement !== null) parent3 = bound.parentOfStmt(statement);
          else return false;
          break;
        }
        case ParentKind.Prop: {
          const property = parent.value;
          const owner = exprIdSome(bound.propOwner[property]);
          if (owner !== null && hir.props[property].kind === PropKind.Init) parent3 = bound.parentOfExpr(owner);
          else return false;
          break;
        }
        case ParentKind.Stmt: {
          const statement = parent.value;
          switch (hir.stmts[statement].kind.kind) {
            case StmtKindTag.Expr:
            case StmtKindTag.Var:
            case StmtKindTag.Block:
            case StmtKindTag.If:
            case StmtKindTag.Try:
              parent3 = bound.parentOfStmt(statement);
              break;
            default:
              return false;
          }
          break;
        }
        default:
          return false;
      }
      parent = parent3;
    }
  }

  mayReadPrototype(mention: ExprId): boolean {
    const { hir, bound } = this;
    if (bound.isStoreTarget(mention)) return false;
    const parent = bound.parentOfExpr(mention);
    if (parent.kind === ParentKind.Prop) {
      const property = parent.value;
      if (hir.props[property].kind !== PropKind.Init) return false;
    }
    if (this.runsOnce(mention)) return true;
    if (parent.kind !== ParentKind.Expr) return false;
    const around = parent.value;
    const kind = hir.exprs[around].kind;
    if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq)) return true;
    if (kind.kind === ExprKindTag.Dot) {
      const { obj, name } = kind;
      if (obj === mention) {
        const calls = (name: SemaAtom): boolean => {
          const bytes = this.atoms.bytes(name);
          if (isText(bytes, "call") || isText(bytes, "apply")) return true;
          return false;
        };
        if (isText(this.atoms.bytes(name), "isPrototypeOf")) return true;
        const parentOfExpr = bound.parentOfExpr(around);
        if (parentOfExpr.kind === ParentKind.Expr) {
          const method = parentOfExpr.value;
          const kind = hir.exprs[method].kind;
          if (kind.kind === ExprKindTag.Dot && kind.obj === around && calls(kind.name)) return true;
        }
        return false;
      }
    }
    return false;
  }

  findCreated(): Pinned<HashMap<SymbolId, Pinned<Prototype>, typeof OfSymbolId>> {
    const { hir, bound } = this;
    const prototypes = this.findPrototypes();
    if (prototypes.rows.keys.length === 0) return prototypes;
    const parents = pinned(new Vec<u32>());
    const all = hir.exprs;
    for (let index = 0; index < all.length; index++) {
      const expression = all[index];
      const id = index >>> 0;
      const kind = expression.kind;
      if (kind.kind === ExprKindTag.Ident) {
        const binding = bound.binding(id);
        if (binding.kind === BindingTag.Symbol) {
          const symbol = binding.value;
          const prototype = prototypes.lookUp(symbol);
          if (prototype !== undefined) {
            prototype.mentions.push(id);
          }
        }
      } else if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const parent = this.findParent(call);
        if (parent !== null) {
          const [symbol, parent2] = parent;
          const prototype = prototypes.lookUp(symbol);
          if (prototype !== undefined) {
            prototype.created.push([id, call]);
            parents.push(parent2);
          }
        }
      }
    }
    const end = hir.exportSpecs.length;
    for (let spec = 0; spec < end; spec++) {
      const exportedBinding = bound.exportedBinding(spec);
      if (exportedBinding.kind === BindingTag.Symbol) {
        const symbol = exportedBinding.value;
        const i = prototypes.find(symbol);
        if (i !== null) prototypes.rows.remove_2(i);
      }
    }
    sortPart(parents.room, 0, parents.length, (x, y) => orderOf(x, y));
    prototypes.retain_2((given, prototype) => {
      const mentions = prototype.mentions;
      mentions.retain(mention => searchBy(parents.all(), x => orderOf(x, mention)) instanceof ThrownUsize);
      return prototype.created.length !== 0 && mentions.all().every(x => this.mayReadPrototype(x));
    });
    for (;;) {
      const iterator = pinned(prototypes.iter<Pinned<Prototype>, Pinned<Prototype>>());
      let found: u32 | null = null;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const f = ([symbol, prototype]: [SymbolId, Pinned<Prototype>]): SymbolId | null => {
          const above = prototype.above;
          if (above === null) return null;
          return !prototypes.has(above) ? symbol : null;
        };
        const symbolId = f(next);
        if (symbolId !== null) {
          found = symbolId;
          break;
        }
      }
      const orphan = found;
      if (orphan !== null) {
        const i = prototypes.find(orphan);
        if (i !== null) prototypes.rows.remove_2(i);
      } else {
        return prototypes;
      }
    }
  }
}

export function constructObjectsCreatedBelow(
  atoms: Pinned<Interner>,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
): TreeChange {
  const holds = !hir.isJs || hir.hasErrors || hir.ranOutOfStack || (hir.withBodies !== null ? hir.withBodies.all() : []).length !== 0;
  const holds2 = holds || (hir.knownEvaluations !== null ? hir.knownEvaluations.all() : []).length !== 0;
  if (holds2 || !bound.runtime.isComputed() || bound.runtime.evalScopes().length !== 0) return TreeChange.Unchanged;
  const finder = new Finder(atoms, hir, bound);
  const iterator: Pinned<IntoValues<SymbolId, Pinned<Prototype>>> = new IntoValues<SymbolId, Pinned<Prototype>>(
    finder.findCreated().intoIter(),
  );
  const prototypes = pinned(new Vec<Pinned<Prototype>>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) prototypes.push(next);
  if (prototypes.length === 0) return TreeChange.Unchanged;
  sortPart(prototypes.room, 0, prototypes.length, (x, y) => orderOf(x.declaration, y.declaration));
  const range = hir.body.range();
  const ids = hir.ids;
  const [from, to] = range;
  const body = pinned(new Vec<u32>());
  body.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) body.push(stmtIdFrom(ids[i]));
  const file = fileInFromFile(hir);
  const statements = pinned(roomy<u32>(body.length + prototypes.length));
  for (const statement of body.all()) {
    statements.push(statement);
    const kind = file.stmts.room[statement].kind;
    if (kind.kind !== StmtKindTag.Var) continue;
    const declarations = kind.value;
    if (!prototypes.all().some(x => x.statement === statement)) continue;
    const written = pinned(new Vec<VarDecl>());
    let isFirst: boolean = true;
    const fromStart = declarations.start;
    const end = (declarations.start + declarations.len) >>> 0;
    for (let i = fromStart; i < end; i++) {
      const declaration = varDeclIdFrom(i);
      const held = file.varDecls.room[declaration];
      written.push(held);
      const prototypesPrototype = prototypes.all().find(item => item.declaration === declaration) ?? null;
      if (prototypesPrototype === null) continue;
      const kind = file.pats.room[held.pat].kind;
      if (kind.kind !== PatKindTag.Ident) unreachable();
      const name = kind.value;
      const at = file.pats.room[held.pat].end;
      const value = file.exprs.room[prototypesPrototype.value];
      const noStatements = fileInList<StmtId>(file, []);
      const function_ = fileInAddFn(
        file,
        new Func(
          FnKind.Expr,
          /* flags */ 0,
          /* name */ ATOM_NONE,
          /* namePos */ at,
          /* typeParams */ EMPTY_SPAN,
          /* params */ EMPTY_SPAN,
          /* thisParam */ PARAM_ID_NONE,
          /* ret */ TYPE_NODE_ID_NONE,
          { kind: FnBodyKind.Block, value: noStatements },
          /* anchor */ at,
          /* start */ at,
          /* textStart */ at,
          /* isStrict */ true,
          /* isStrictBySyntax */ false,
        ),
      );
      const function2 = fileInExpr(file, { kind: ExprKindTag.Fn, value: function_ }, at, at);
      const last = written.length - 1;
      if (written.length > 0) {
        written.room[last] = written.room[last].withInit(function2);
        written.room[last] = written.room[last].withLoc(written.room[last].loc.withEnd(at));
      }
      const declared: StmtKind = { kind: StmtKindTag.Var, value: fileInAddVarDecls(file, written.all()) };
      written.length = 0;
      if (isFirst) fileInSetStmtKind(file, statement, declared);
      else statements.push(fileInStmt(file, declared, at));
      isFirst = false;
      const object = fileInExpr(file, { kind: ExprKindTag.Ident, value: name }, value.pos, value.pos);
      const target = fileInDot(file, [object, Chain.No], [atomPrototype, value.pos], value.pos);
      const target2 = fileInExpr(file, target, value.pos, value.pos);
      const assignment: ExprKind = { kind: ExprKindTag.Assign, op: 255, target: target2, value: prototypesPrototype.value };
      const assignment2 = fileInExpr(file, assignment, value.pos, value.end);
      statements.push(fileInStmt(file, { kind: StmtKindTag.Expr, value: assignment2 }, value.pos));
    }
    if (written.length !== 0) {
      const at = file.pats.room[written.room[0].pat].pos;
      const declared: StmtKind = { kind: StmtKindTag.Var, value: fileInAddVarDecls(file, written.all()) };
      statements.push(fileInStmt(file, declared, at));
    }
  }
  for (const prototype of prototypes.all()) {
    const all = prototype.created.all();
    for (const [expression, call] of all) {
      const written = file.calls.room[call];
      const parent = file.ids.room[written.args.start];
      const noArguments = fileInList<ExprId>(file, []);
      const construction = fileInAddCall(
        file,
        new Call(/* callee */ parent, /* args */ noArguments, /* typeArgs */ 0xffffffff, written.closePos, written.chain, written.isPure),
      );
      file.exprs.room[expression] = file.exprs.room[expression].withKind({ kind: ExprKindTag.New, value: construction });
    }
    for (const mention of prototype.mentions.all()) {
      const written = file.exprs.room[mention];
      const object = fileInExpr(file, written.kind, written.pos, written.end);
      const names = atomPrototype;
      const writtenNames = written.pos;
      const next = fileInDot(file, [object, Chain.No], [names, writtenNames], written.end);
      file.exprs.room[mention] = file.exprs.room[mention].withKind(next);
    }
  }
  file.body = fileInList<StmtId>(file, statements.all());
  hir.become(finishFile(file, atoms));
  return TreeChange.Changed;
}
