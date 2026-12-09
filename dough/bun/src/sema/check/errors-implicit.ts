"use on demand";
"use among threads";
import { type Bytes, cut, isSame } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { siblingAccessorAtThisMoment } from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type SemaAtom, atomIsNone } from "../atom.ts";
import { type FnOwner, FnOwnerKind, MemberOwnerKind, ParentKind, SYM_FLAGS_TYPE, scopeIdIsSome } from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { declarationNameToString } from "./errors-names-and-exports.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerHir } from "./index.ts";
import { symbolOfMember } from "./shape.ts";
import { type Arg, ArgKind, errorAt } from "./sink.ts";
import { endOfFn, endOfMemberName, endOfNameAt, errorRangeOfFn } from "./spans.ts";
import {
  FLAGS_AMBIENT,
  FLAGS_PRIVATE,
  FLAGS_REPARSED,
  FileKind,
  FnBodyKind,
  type FnId,
  FnKind,
  type ParamId,
  PatKindTag,
  PropKeyKind,
  fnIdIsSome,
  hasBody,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { fnIdToNode } from "../node.ts";
import type { FileId } from "../program.ts";
import { TYPE_ID_ANY } from "../types.ts";

/**
 * `checkSignatureDeclaration` (7013 7020), `checkFunctionOrMethodDeclaration` (7010 7011 7012),
 * `getTypeOfAccessors` (7032 7033)
 */
export function checkSignatureImplicitlyAny(self: Checker, file: FileId, func: FnId): void {
  if (!moduleOptions(self, file).noImplicitAny) return;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const decl = hir.fns[func];
  const owner = bound.fns[func].owner;
  const isPrivateAmbient = isPrivateWithinAmbient(self, file, func);
  // `getTypeOfAccessors`: only the syntax matters, i.e. an annotation on either accessor or a body on the getter.
  // The resulting type is irrelevant.
  const kind = decl.kind;
  if (kind === FnKind.Getter || kind === FnKind.Setter) {
    if (isPrivateAmbient || !accessorHasNoTypeSource(self, file, func)) return;
    const start = startOfAccessorName(self, file, func);
    if (start === null) return;
    let code: u32;
    let isTheOneToBeTold: boolean;
    if ((decl.kind as FnKind) === FnKind.Setter) {
      const getter = siblingAccessorAtThisMoment(self, file, func, FnKind.Getter);
      code = 7032;
      isTheOneToBeTold = getter === null || accessorHasNoTypeSource(self, getter[0], getter[1]);
    } else {
      // The error is reported on the setter, if possible.
      const setter = siblingAccessorAtThisMoment(self, file, func, FnKind.Setter);
      const holds =
        setter === null || (accessorHasNoTypeSource(self, setter[0], setter[1]) && isPrivateWithinAmbient(self, setter[0], setter[1]));
      code = 7033;
      isTheOneToBeTold = holds;
    }
    if (isTheOneToBeTold) {
      const end = endOfNameAt(self, file, start);
      const name: Arg =
        owner.kind === FnOwnerKind.Member
          ? { kind: ArgKind.Sym, value: symbolOfMember(self, file, owner.value) }
          : { kind: ArgKind.Bytes, value: cut(cowDeref_U8s(hir.text), start, end) };
      errorAt(self, [file, start, end], code, [name]);
    }
    return;
  }
  if (typeNodeIdIsSome(decl.ret) || hasBody(decl)) return;
  const start = errorRangeOfFn(self, file, func)[0];
  const declKind = decl.kind as FnKind;
  {
    arm: {
      switch (declKind) {
        case FnKind.ConstructSignature:
          errorAt(self, [file, start, endOfFn(self, file, func)], 7013, []);
          // `checkObjectLiteralMethod`, unlike `checkFunctionOrMethodDeclaration`, doesn't report a missing body.
          return;
        case FnKind.CallSignature:
          errorAt(self, [file, start, endOfFn(self, file, func)], 7020, []);
          return;
        case FnKind.Method:
          if ((owner as FnOwner).kind === FnOwnerKind.Expr) return;
          if (!isPrivateAmbient) break arm;
          break;
        case FnKind.Decl:
          if (!isPrivateAmbient) break arm;
          break;
      }
      return;
    }
    const name = hir.withName(hir.node<FnId>(func, fnIdToNode));
    // `GetErrorRangeForNode` has no case for a method signature, so the error spans the whole node. A
    // missing name has zero length.
    const fnOwner = owner as FnOwner;
    let end: u32;
    if (fnOwner.kind === FnOwnerKind.Member && bound.memberOwner[fnOwner.value].kind !== MemberOwnerKind.Class) {
      const m = fnOwner.value;
      end = hir.members[m].loc.end;
    } else if (hir.isMissing(name)) {
      end = start;
    } else if ((decl.flags & FLAGS_REPARSED) !== 0) {
      end = errorRangeOfFn(self, file, func)[1];
    } else if (fnOwner.kind === FnOwnerKind.Member) {
      end = endOfMemberName(self, file, fnOwner.value);
    } else {
      end = endOfNameAt(self, file, start);
    }
    const any_: Arg = { kind: ArgKind.Type, value: TYPE_ID_ANY } as Arg;
    // `reportImplicitAny`: an unnamed one gets the message of a function expression.
    if ((decl.kind as FnKind) === FnKind.Decl && atomIsNone(decl.name)) {
      errorAt(self, [file, start, end], 7011, [any_]);
      return;
    }
    if ((decl.flags & FLAGS_REPARSED) !== 0) {
      errorAt(self, [file, start, end], 7012, [any_]);
      return;
    }
    const name2 = pinned(declarationNameToString(self, file, name));
    errorAt(self, [file, start, end], 7010, [{ kind: ArgKind.Bytes, value: name2.bytes() }, any_]);
  }
}

/** `isPrivateWithinAmbient` for the member whose function is `func`. */
export function isPrivateWithinAmbient(self: Checker, file: FileId, func: FnId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const owner = bound.fns[func].owner;
  if (owner.kind !== FnOwnerKind.Member) return false;
  const m = owner.value;
  const item = bound.memberOwner[m];
  if (item.kind !== MemberOwnerKind.Class) return false;
  const c = item.value;
  // `parseClassElement`: a member with `declare` is itself ambient.
  const holds =
    ((hir.classes[c].flags & FLAGS_AMBIENT) !== 0 || (hir.members[m].flags & FLAGS_AMBIENT) !== 0 || hir.kind === FileKind.Declaration) &&
    ((hir.members[m].flags & FLAGS_PRIVATE) !== 0 || hir.members[m].key.kind === PropKeyKind.Private);
  return holds;
}

/**
 * True if the accessor `func` gives `getTypeOfAccessors` no type source: a getter with neither an annotation nor a
 * body, or a setter without a parameter annotation.
 */
function accessorHasNoTypeSource(self: Checker, file: FileId, func: FnId): boolean {
  const hir = checkerHir(self, file);
  const f = hir.fns[func];
  if (f.kind === FnKind.Getter) return typeNodeIdIsNone(f.ret) && f.body.kind === FnBodyKind.None;
  return typeNodeIdIsNone(f.effectiveSetAccessorTypeAnnotationNode(hir));
}

/** Start of the name of the accessor `func`. */
function startOfAccessorName(self: Checker, file: FileId, func: FnId): u32 | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const owner = bound.fns[func].owner;
  if (owner.kind === FnOwnerKind.Member) {
    const m = owner.value;
    return hir.members[m].namePos;
  }
  if (owner.kind === FnOwnerKind.Expr) {
    const parentOfExpr = bound.parentOfExpr(owner.value);
    if (parentOfExpr.kind === ParentKind.Prop) {
      const p = parentOfExpr.value;
      return hir.props[p].pos;
    }
    return null;
  }
  return null;
}

/**
 * `reportImplicitAny`, `case KindParameter`: the name of the parameter `p`, if it's an identifier and `p.Parent`
 * is a call signature, a method signature or a function type.
 */
export function identifierOfSignatureParameter(self: Checker, file: FileId, p: ParamId): SemaAtom | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const func = bound.paramFn[p];
  const kind = hir.pats[hir.params[p].pat].kind;
  if (kind.kind !== PatKindTag.Ident) return null;
  const name = kind.value;
  let isSignature2 = fnIdIsSome(func);
  if (isSignature2) {
    const kind = hir.fns[func].kind;
    if (kind === FnKind.CallSignature || kind === FnKind.FunctionType) {
      isSignature2 = true;
    } else if (kind === FnKind.Method) {
      const owner = bound.fns[func].owner;
      if (owner.kind === FnOwnerKind.Member && bound.memberOwner[owner.value].kind !== MemberOwnerKind.Class) isSignature2 = true;
      else isSignature2 = false;
    } else {
      isSignature2 = false;
    }
  }
  return isSignature2 ? name : null;
}

/** `IsTypeNodeKind(IdentifierToKeywordKind(name))` */
export function isTypeNodeKeyword(self: Checker, name: SemaAtom): boolean {
  const atoms2 = atoms(self).bytes(name);
  return KEYWORDS.some(other => isSame(other, atoms2));
}

const KEYWORDS: Lasting<Bytes[]> = [
  letters("any"),
  letters("unknown"),
  letters("number"),
  letters("bigint"),
  letters("object"),
  letters("boolean"),
  letters("string"),
  letters("symbol"),
  letters("void"),
  letters("undefined"),
  letters("never"),
  letters("intrinsic"),
];

/** `(string) => void` was meant to be `(arg0: string) => void`. `checkUnused` records the use. */
export function isNameOfAType(self: Checker, file: FileId, func: FnId, name: SemaAtom): boolean {
  if (isTypeNodeKeyword(self, name)) return true;
  const scope = checkerBound(self, file).fns[func].scope;
  return scopeIdIsSome(scope) && self.files.resolveName(file, scope, name, SYM_FLAGS_TYPE) !== null;
}
