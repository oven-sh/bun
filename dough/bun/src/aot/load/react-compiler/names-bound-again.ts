"use on demand";
"use among threads";
import { Ref, orderOf } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { OfU32 } from "../../../common/manuals.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { AtomInternerAsIntern, type Interner, type SemaAtom } from "../../../sema/atom.ts";
import { BindOptions, type BoundInInArena, type Decl, DeclKind, FnOwnerKind, bind, equalsDecl } from "../../../sema/bind/index.ts";
import { BindingTag, RuntimeBindOptions, equalsBinding } from "../../../sema/bind/runtime.ts";
import { type ExprId, ExprKindTag, FLAGS_REPLACED_BODY, type Func, type PatId } from "../../../sema/hir.ts";
import type { FileInInArena } from "../../../sema/node.ts";

function findReplacedFunctions(
  written: Pinned<FileInInArena>,
  compiled: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
): Vec<[u32, u32]> {
  const all = compiled.fns;
  const count = Math.min(all.length, written.fns.length);
  const vec = pinned(new Vec<[u32, u32]>());
  for (let item = 0; item < count; item++) {
    const function_ = all[item];
    if ((function_.flags & FLAGS_REPLACED_BODY) === 0) continue;
    const f = ([index]: [usize, Func]): [u32, u32] | null => {
      const function_ = index >>> 0;
      const owner = bound.fns[function_].owner;
      let end: u32;
      switch (owner.kind) {
        case FnOwnerKind.Expr: {
          const owner2 = owner.value;
          end = written.exprs[owner2].end;
          break;
        }
        case FnOwnerKind.Stmt: {
          const owner2 = owner.value;
          end = written.stmts[owner2].loc.end;
          break;
        }
        case FnOwnerKind.Member: {
          const owner2 = owner.value;
          end = written.members[owner2].loc.end;
          break;
        }
        case FnOwnerKind.Type:
        case FnOwnerKind.None:
          return null;
      }
      return [written.fns[function_].start, end];
    };
    const f2 = f([item, function_]);
    if (f2 === null) continue;
    vec.push(f2);
  }
  return vec.moved();
}

function findPosition(written: Pinned<FileInInArena>, declaration: Decl): u32 | null {
  let name: PatId;
  switch (declaration.kind) {
    case DeclKind.Var:
      name = declaration.value;
      break;
    case DeclKind.Param:
      name = declaration.value;
      break;
    case DeclKind.Require:
      name = declaration.value;
      break;
    case DeclKind.Fn: {
      const function_ = declaration.value;
      return written.fns[function_].start;
    }
    case DeclKind.Class: {
      const class_ = declaration.value;
      return written.classes[class_].start;
    }
    case DeclKind.Enum: {
      const declared = declaration.value;
      const list = written.enums;
      return (list !== null ? list.all() : [])[declared].namePos;
    }
    case DeclKind.ImportDefault:
    case DeclKind.ImportNamespace:
    case DeclKind.ImportSpec:
    case DeclKind.ImportEquals:
    case DeclKind.Module:
      return 0;
    default:
      return null;
  }
  return written.pats[name].pos;
}

export function findNameBoundElsewhere(
  written: Pinned<FileInInArena>,
  compiled: Pinned<FileInInArena>,
  atoms: Pinned<Interner>,
): [u32, SemaAtom] | null {
  const options = new BindOptions(
    /* emitStandardClassFields */ false,
    /* beforeEs2020 */ false,
    /* beforeEs2017 */ false,
    RuntimeBindOptions.default(),
  );
  const before = bind(written, options, new AtomInternerAsIntern(atoms));
  const after = bind(compiled, options, new AtomInternerAsIntern(atoms));
  const replaced = pinned(findReplacedFunctions(written, compiled, before));
  const findFunctionAround = (at: u32): [u32, u32] | null => {
    const all = replaced.all();
    let best: [u32, u32] | null = null;
    let top: u32 | null = null;
    for (const item of all) {
      if (!(item[0] <= at && at < item[1])) continue;
      const key = item[0];
      if (top === null || orderOf(key, top) < 0) {
        best = item;
        top = key;
      }
    }
    return best;
  };
  const namesWritten = pinned(HashMap.default2<u32, ExprId, typeof OfU32>(OfU32));
  const all = written.exprs;
  for (let index = 0; index < all.length; index++) {
    const expression = all[index];
    const isName = expression.kind.kind === ExprKindTag.Ident;
    if (isName && findFunctionAround(expression.pos) !== null) namesWritten.insert(expression.pos, index >>> 0);
  }
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([written.exprs.length, compiled.exprs.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  let found: [u32, u32] | null = null;
  for (let item = from; item < end; item++) {
    const f = (index: usize): [u32, SemaAtom] | null => {
      const copy_ = index >>> 0;
      const kind = compiled.exprs[copy_].kind;
      if (kind.kind !== ExprKindTag.Ident) return null;
      const name = kind.value;
      const position = compiled.exprs[copy_].pos;
      const original = namesWritten.lookUp(position);
      if (original === undefined) return null;
      const writtenKind = written.exprs[original].kind;
      if (!(writtenKind.kind === ExprKindTag.Ident && writtenKind.value === name)) return null;
      const functionAround = findFunctionAround(position);
      if (functionAround === null) return null;
      const [start, end] = functionAround;
      const was = before.binding(original);
      const is = after.binding(copy_);
      let isBoundAsBefore: boolean;
      if (was.kind === BindingTag.Symbol) {
        const was2 = was.value;
        const decls = before.symbol(was2).decls;
        if (decls.length === 0) return null;
        const declaration = decls[0];
        const declaredAt = findPosition(written, declaration);
        if (declaredAt === null) return null;
        if (start <= declaredAt && declaredAt < end) return null;
        done3: {
          if (is.kind === BindingTag.Symbol) {
            const decls = after.symbol(is.value).decls;
            if (decls.length > 0 && equalsDecl(decls[0], declaration)) {
              isBoundAsBefore = true;
              break done3;
            }
          }
          isBoundAsBefore = false;
        }
      } else if (was.kind === BindingTag.Arguments && is.kind === BindingTag.Arguments) {
        isBoundAsBefore = true;
      } else {
        isBoundAsBefore = equalsBinding(was, is);
      }
      return !isBoundAsBefore ? [position, name] : null;
    };
    const atom = f(item);
    if (atom !== null) {
      found = atom;
      break;
    }
  }
  return found;
}
