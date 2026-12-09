"use on demand";
"use among threads";
import { stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Pulled, Vec, pinned } from "../../../rust/vec.ts";
import { type Interner, KNOWN_arguments, KNOWN_default, type SemaAtom, atomIsSome, exports } from "../atom.ts";
import { type BoundInInArena, FnOwnerKind, ParentKind, type SymbolId } from "../bind/index.ts";
import { BindingTag, CommonJsVariable, equalsBinding } from "../bind/runtime.ts";
import {
  BinOp,
  type ExprId,
  ExprKindTag,
  FnKind,
  PatKindTag,
  PropKeyKind,
  StmtKindTag,
  UnOp,
  importSpecIdFrom,
  patPropIdFrom,
} from "../hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInTypeAssertionOperand, getValueOfMemberKey } from "../hir/expr-flags.ts";
import { type ImportSiteKind, ImportSiteKindTag } from "../import-sites.ts";
import { mayChangeOrHandOnItsObject } from "./alternatives.ts";
import { isFreeCommonJs } from "./call-sites.ts";
import { isExported } from "./parameters.ts";
import type { FileInInArena } from "../node.ts";

export function isOnlyTested(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const above = parentOfExpr.value;
  const kind = hir.exprs[above].kind;
  switch (kind.kind) {
    case ExprKindTag.Binary:
      if (kind.op === BinOp.And) return kind.left === e;
      if (kind.op === BinOp.EqEq || kind.op === BinOp.NotEq || kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq) return true;
      break;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Not || kind.op === UnOp.Typeof) return true;
      break;
  }
  return false;
}

export function standsInFunctionWithArguments(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const isDeclared = bound.binding(e).kind === BindingTag.Symbol;
  const all = bound.fns;
  const count = all.length;
  if (isDeclared) return true;
  let found: boolean = false;
  for (let item = 0; item < count; item++) {
    const owner = all[item].owner;
    let holds: boolean;
    if (hir.fns[item].kind === FnKind.Arrow) {
      holds = false;
    } else if (owner.kind === FnOwnerKind.Expr) {
      const written = owner.value;
      const pos = hir.exprs[e].pos;
      holds = pos >= hir.exprs[written].pos && pos < hir.exprs[written].end;
    } else if (owner.kind === FnOwnerKind.Stmt) {
      const declared = owner.value;
      const pos = hir.exprs[e].pos;
      holds = pos >= hir.stmts[declared].loc.pos && pos < hir.stmts[declared].loc.end;
    } else {
      holds = false;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

function leadsOnOffModule(member: Bytes): boolean {
  "use inline";
  if (
    isText(member, "parent") ||
    isText(member, "children") ||
    isText(member, "require") ||
    isText(member, "constructor") ||
    isText(member, "__proto__")
  )
    return true;
  return false;
}

function leadsOnOffProcess(member: Bytes): boolean {
  "use inline";
  if (
    isText(member, "mainModule") ||
    isText(member, "binding") ||
    isText(member, "_linkedBinding") ||
    isText(member, "getBuiltinModule") ||
    isText(member, "constructor") ||
    isText(member, "__proto__")
  )
    return true;
  return false;
}

function leadsOnOffGlobalObject(member: Bytes): boolean {
  if (
    isText(member, "process") ||
    isText(member, "eval") ||
    isText(member, "Function") ||
    isText(member, "globalThis") ||
    isText(member, "global") ||
    isText(member, "self") ||
    isText(member, "window") ||
    isText(member, "require") ||
    isText(member, "module") ||
    isText(member, "constructor") ||
    isText(member, "__proto__")
  )
    return true;
  return false;
}

function leadsOnOffAnything(member: Bytes): boolean {
  "use inline";
  if (isText(member, "mainModule") || isText(member, "_cache") || isText(member, "_load")) return true;
  return false;
}

export function isModuleThatReachesModules(name: Bytes): boolean {
  "use inline";
  const rest = stripPrefix(name, "node:") ?? name;
  if (isText(rest, "module") || isText(rest, "process") || isText(rest, "vm") || isText(rest, "repl") || isText(rest, "inspector"))
    return true;
  return false;
}

function isCallee(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const user = parentOfExpr.value;
    const kind = hir.exprs[user].kind;
    switch (kind.kind) {
      case ExprKindTag.Call: {
        const call = kind.value;
        if (hir.calls[call].callee === e) return true;
        break;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        if (hir.calls[call].callee === e) return true;
        break;
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        if (hir.calls[call].callee === e) return true;
        break;
      }
    }
  }
  return false;
}

function readsMembersThatLeadNowhere(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Pinned<Interner>,
  e: ExprId,
  leadsOn: (a: Bytes) => boolean,
): boolean {
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const above = parentOfExpr.value;
    const key = fileInMemberKey(hir, above);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const of = key[0];
      const read = getValueOfMemberKey(key[1]);
      if (of === e) return !leadsOn(atoms.bytes(read)) || isOnlyTested(hir, bound, above);
    }
    return isOnlyTested(hir, bound, e);
  }
  if (parentOfExpr.kind === ParentKind.VarInit) {
    const declaration = parentOfExpr.value;
    const kind = hir.pats[hir.varDecls[declaration].pat].kind;
    if (kind.kind === PatKindTag.Object) {
      const taken = kind.value;
      const from = taken.start;
      const end = (taken.start + taken.len) >>> 0;
      let found: boolean = true;
      for (let i = from; i < end; i++) {
        const it = patPropIdFrom(i);
        if (!(
          !hir.patProps[it].isRest &&
          holdsFor(hir.patProps[it].key, key => key.kind === PropKeyKind.Name && !leadsOn(atoms.bytes(key.value)))
        )) {
          found = false;
          break;
        }
      }
      return found;
    }
    return false;
  }
  return false;
}

function isMentionedHarmlessly(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Pinned<Interner>,
  e: ExprId,
  name: SemaAtom,
): boolean {
  if (isFreeCommonJs(hir, bound, e, CommonJsVariable.Module)) return readsMembersThatLeadNowhere(hir, bound, atoms, e, leadsOnOffModule);
  if (isFreeCommonJs(hir, bound, e, CommonJsVariable.Require)) {
    const onlyResolves = (member: Bytes): boolean => !isText(member, "resolve");
    return isCallee(hir, bound, e) || readsMembersThatLeadNowhere(hir, bound, atoms, e, onlyResolves);
  }
  if (name === KNOWN_arguments) return standsInFunctionWithArguments(hir, bound, e);
  if (bound.binding(e).kind !== BindingTag.Free) return true;
  const bytes = atoms.bytes(name);
  if (isText(bytes, "process")) return readsMembersThatLeadNowhere(hir, bound, atoms, e, leadsOnOffProcess);
  if (isText(bytes, "globalThis") || isText(bytes, "global") || isText(bytes, "self") || isText(bytes, "window"))
    return readsMembersThatLeadNowhere(hir, bound, atoms, e, leadsOnOffGlobalObject);
  if (isText(bytes, "eval") || isText(bytes, "Function")) {
    if (isOnlyTested(hir, bound, e)) return true;
    const parentOfExpr = bound.parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const above = parentOfExpr.value;
      const kind = hir.exprs[above].kind;
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Instanceof && kind.right === e) return true;
    }
    return false;
  }
  return true;
}

export function reachesModulesUnnamed(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, atoms: Pinned<Interner>): boolean {
  const all = hir.stmts;
  const end = hir.exprs.length;
  const vec = pinned(new Vec<u32>());
  vec.reserve(end);
  for (let item = 0; item < end; item++) vec.push(item);
  const left = new Pulled<u32>(vec.all());
  let holds = all.some(x => {
    return x.kind.kind === StmtKindTag.With;
  });
  if (!holds) {
    let found: boolean = false;
    while (!!left.has()) {
      const it = left.take();
      const kind = hir.exprs[it].kind;
      const key = fileInMemberKey(hir, it);
      let holds: boolean;
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        holds = !isMentionedHarmlessly(hir, bound, atoms, it, name);
      } else if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const read = getValueOfMemberKey(key[1]);
        const atomsRead = atoms.bytes(read);
        holds = leadsOnOffAnything(atomsRead) || (isText(atomsRead, "constructor") && isCallee(hir, bound, it));
      } else {
        holds = false;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    holds = found;
  }
  return holds;
}

export function touchesExport(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Pinned<Interner>,
  site: ImportSiteKind,
  key: SemaAtom,
): boolean {
  let call: ExprId;
  switch (site.kind) {
    case ImportSiteKindTag.Require:
      call = site.value;
      break;
    case ImportSiteKindTag.ImportMetaRequire:
      call = site.value;
      break;
    case ImportSiteKindTag.Import: {
      const import_ = site.value;
      const import2 = hir.imports[import_];
      const from = import2.named.start;
      const end = (import2.named.start + import2.named.len) >>> 0;
      const takesAll = atomIsSome(import2.default_) || atomIsSome(import2.namespace);
      let takesNothing = !takesAll;
      if (takesNothing) {
        const fromStart = import2.named.start;
        const end = (import2.named.start + import2.named.len) >>> 0;
        takesNothing = fromStart >= end;
      }
      return (
        !import2.typeOnly &&
        !takesNothing &&
        (takesAll ||
          key === exports ||
          anyFrom(from, end, i => {
            const it = importSpecIdFrom(i);
            return hir.importSpecs[it].imported === key || hir.importSpecs[it].imported === KNOWN_default;
          }))
      );
    }
    case ImportSiteKindTag.RequireResolve:
    case ImportSiteKindTag.ImportMetaResolve:
      return false;
    default:
      return true;
  }
  const room = pinned(new Vec<u32>(64));
  return touchesThrough(hir, bound, atoms, call, key, room);
}

function touchesThrough(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Pinned<Interner>,
  value: ExprId,
  key: SemaAtom,
  names: Pinned<Vec<SymbolId>>,
): boolean {
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(value);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const above = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, above) === null) break;
    value = above;
  }
  const parentOfExpr = bound.parentOfExpr(value);
  switch (parentOfExpr.kind) {
    case ParentKind.Stmt: {
      const statement = parentOfExpr.value;
      return hir.stmts[statement].kind.kind !== StmtKindTag.Expr;
    }
  }
  if (key === exports) return true;
  switch (parentOfExpr.kind) {
    case ParentKind.Expr: {
      const above = parentOfExpr.value;
      const exprId = fileInMemberKey(hir, above);
      let holds: boolean = false;
      if (exprId !== null && exprId[1].kind === MemberKeyKind.Name) {
        const of = exprId[0];
        const other = getValueOfMemberKey(exprId[1]);
        if (of === value && other !== key && !mayChangeOrHandOnItsObject(atoms.bytes(other))) holds = true;
      }
      return !holds;
    }
    case ParentKind.VarInit: {
      const declaration = parentOfExpr.value;
      const kind = hir.pats[hir.varDecls[declaration].pat].kind;
      if (kind.kind === PatKindTag.Ident) {
        const initializedBinding = bound.initializedBinding(hir.varDecls[declaration].pat);
        if (initializedBinding.kind !== BindingTag.Symbol) return true;
        const name = initializedBinding.value;
        if (names.all().includes(name)) return false;
        names.push(name);
        const all = hir.exprs;
        const count = all.length;
        return (
          !bound.isStableBinding(name) ||
          isExported(hir, bound, name) ||
          bound.isVisibleToEval(name) ||
          anyFrom(0, count, i => {
            const written = all[i];
            return (
              written.kind.kind === ExprKindTag.Ident &&
              equalsBinding(bound.binding(i), { kind: BindingTag.Symbol, value: name }) &&
              touchesThrough(hir, bound, atoms, i, key, names)
            );
          })
        );
      }
      if (kind.kind === PatKindTag.Object) {
        const taken = kind.value;
        const from = taken.start;
        const end = (taken.start + taken.len) >>> 0;
        let found: boolean = false;
        for (let i = from; i < end; i++) {
          const it = patPropIdFrom(i);
          const holds =
            hir.patProps[it].isRest ||
            holdsFor(
              hir.patProps[it].key,
              key2 => !(key2.kind === PropKeyKind.Name && key2.value !== key && !mayChangeOrHandOnItsObject(atoms.bytes(key2.value))),
            );
          if (holds) {
            found = true;
            break;
          }
        }
        return found;
      }
      return true;
    }
  }
  return true;
}
