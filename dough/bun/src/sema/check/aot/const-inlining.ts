"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { bun_bundle } from "../../atom.ts";
import { type BoundInInArena, ParentKind } from "../../bind/index.ts";
import {
  FLAGS_AMBIENT,
  FnBodyKind,
  type IdList,
  OfStmtId,
  PatKindTag,
  type StmtId,
  StmtKindTag,
  VarKind,
  caseIdFrom,
  exprIdIsSome,
  fileInIsTypeOnlyExport,
  fileInIsTypeOnlyImport,
  hasBody,
  stmtIdFrom,
  stmtIdSome,
  varDeclIdFrom,
} from "../../hir.ts";
import type { FileInInArena } from "../../node.ts";

export class ConstLocalPrefixes implements Value {
  constructor(readonly statements: Inline<Pinned<HashMap<StmtId, boolean, typeof OfStmtId>>>) {}

  static default(): ConstLocalPrefixes {
    return new ConstLocalPrefixes(HashMap.default2(OfStmtId));
  }

  contains(this: Pinned<ConstLocalPrefixes>, hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, statement: StmtId): boolean {
    const finish = this.statements.lookUp(statement);
    if (finish !== undefined) {
      const isInPrefix = finish;
      return isInPrefix;
    }
    const isAtFileLevel = bound.parentOfStmt(statement).kind === ParentKind.File;
    let isInPrefix = !(isAtFileLevel && hasExportFrom(hir));
    const lists = pinned(scopeStatementLists(hir, bound, statement));
    for (const part of lists.all()) {
      const range = part.range();
      const ids = hir.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const visited = stmtIdFrom(ids[i]);
        isInPrefix = isInPrefix && !endsConstLocalPrefix(hir, bound, visited);
        this.statements.insert(visited, isInPrefix);
      }
    }
    return this.statements.getOrInsert(statement, false);
  }
}

function scopeStatementLists(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, statement: StmtId): Vec<IdList<StmtId>> {
  const lists = pinned(new Vec<IdList<StmtId>>(64));
  const parentOfStmt = bound.parentOfStmt(statement);
  switch (parentOfStmt.kind) {
    case ParentKind.File:
      lists.push(hir.body);
      break;
    case ParentKind.Module: {
      const module = parentOfStmt.value;
      const list = hir.modules;
      lists.push((list !== null ? list.all() : [])[module].body);
      break;
    }
    case ParentKind.FnBody: {
      const function_ = parentOfStmt.value;
      const body = hir.fns[function_].body;
      if (body.kind === FnBodyKind.Block) {
        const body2 = body.value;
        lists.push(body2);
      }
      break;
    }
    case ParentKind.Stmt: {
      const parent = parentOfStmt.value;
      const stmtId = stmtIdSome(parent);
      const parent2 = stmtId !== null ? hir.stmts[stmtId].kind : null;
      if (parent2 !== null && parent2.kind === StmtKindTag.Block) {
        const body = parent2.value;
        lists.push(body);
      } else if (parent2 !== null && parent2.kind === StmtKindTag.Switch) {
        const cases = parent2.cases;
        const from = cases.start;
        const end = (cases.start + cases.len) >>> 0;
        for (let i = from; i < end; i++) lists.push(hir.cases[caseIdFrom(i)].body);
      }
      break;
    }
    case ParentKind.None:
    case ParentKind.Expr:
    case ParentKind.VarInit:
    case ParentKind.ParamDefault:
    case ParentKind.PatPropDefault:
    case ParentKind.PatElemDefault:
    case ParentKind.Prop:
    case ParentKind.PropKey:
    case ParentKind.PatKey:
    case ParentKind.MemberKey:
    case ParentKind.MethodKey:
    case ParentKind.MemberInit:
    case ParentKind.EnumInit:
    case ParentKind.Case:
    case ParentKind.ClassExtends:
    case ParentKind.ClassDecorator:
    case ParentKind.MemberDecorator:
    case ParentKind.ParamDecorator:
      break;
  }
  return lists.moved();
}

function endsConstLocalPrefix(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, statement: StmtId): boolean {
  const kind = hir.stmts[statement].kind;
  switch (kind.kind) {
    case StmtKindTag.Empty:
    case StmtKindTag.Debugger:
    case StmtKindTag.Directive:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.ExportAsNamespace:
    case StmtKindTag.Enum:
    case StmtKindTag.ImportEquals:
      return false;
    case StmtKindTag.Var: {
      const declarations = kind.value;
      const from = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      let found: boolean = false;
      for (let i = from; i < end; i++) {
        const declaration = varDeclIdFrom(i);
        const variable = hir.varDecls[declaration];
        const holds =
          variable.kind !== VarKind.Const &&
          exprIdIsSome(variable.init) &&
          (variable.flags & FLAGS_AMBIENT) === 0 &&
          hir.pats[variable.pat].kind.kind === PatKindTag.Ident;
        if (holds) {
          found = true;
          break;
        }
      }
      return found;
    }
    case StmtKindTag.Fn: {
      const function_ = kind.value;
      return hasBody(hir.fns[function_]) && (hir.fns[function_].flags & FLAGS_AMBIENT) === 0;
    }
    case StmtKindTag.Class: {
      const class_ = kind.value;
      return (hir.classes[class_].flags & FLAGS_AMBIENT) === 0;
    }
    case StmtKindTag.Module: {
      const module = kind.value;
      return bound.makesNamespaceObject(hir, module);
    }
    case StmtKindTag.Import: {
      const import_ = kind.value;
      return !fileInIsTypeOnlyImport(hir, import_) && hir.imports[import_].spec !== bun_bundle;
    }
    case StmtKindTag.ExportNamed: {
      const export_ = kind.value;
      return !fileInIsTypeOnlyExport(hir, export_);
    }
    case StmtKindTag.ExportStar:
      return !kind.typeOnly;
    default:
      return true;
  }
}

function hasExportFrom(hir: Pinned<FileInInArena>): boolean {
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  let found: boolean = false;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = hir.stmts[statement].kind;
    if (kind.kind === StmtKindTag.ExportNamed && hir.exports[kind.value].hasModuleSpecifier && !fileInIsTypeOnlyExport(hir, kind.value)) {
      found = true;
      break;
    }
  }
  return found;
}
