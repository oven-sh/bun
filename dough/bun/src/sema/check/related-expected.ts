"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { pinned } from "../../../rust/vec.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { SemaAtom } from "../atom.ts";
import { type Decl, DeclKind } from "../bind/index.ts";
import { startInsideParentheses } from "./errors.ts";
import { reducedApparentType } from "./errors-access.ts";
import { spanOfSignatureDeclaration } from "./errors-call.ts";
import { atomText } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerHir, data } from "./index.ts";
import { keyTypeOfName } from "./mapped.ts";
import { typeToString } from "./print.ts";
import { spanOfDeclaration, spanOfFirstPropDeclaration } from "./related.ts";
import { applicableIndexInfo, getPropertyOfType, structuredMembers } from "./shape.ts";
import { ArgKind, Reported, newDiagnostic } from "./sink.ts";
import { endInsideParentheses, endOfTypeNode, errorRangeOfClass, errorRangeOfMember } from "./spans.ts";
import type { ExprId, TypeNodeId } from "../hir.ts";
import type { FileId, Sym } from "../program.ts";
import { OriginKind, TypeDataKind, type TypeId } from "../types.ts";
import { listDeref } from "../util.ts";

/**
 * The tail of `elaborateElement`. Returns the related information for an error about property
 * or element `name` of an expression compared with `target`.
 */
export function expectedProperty(self: Checker, target: TypeId, name: SemaAtom): Pinned<Reported> | null {
  "use inline";
  // Comparisons made here aren't part of the comparison being reported, so its flag is
  // restored.
  const tooComplex = self.relationTooComplex;
  const related = relatedInfoForExpectedProperty(self, target, name);
  self.relationTooComplex = tooComplex;
  return related;
}

/**
 * Returns 6501 at `target`'s index signature that applies to `name`, or 6500 at the property's
 * declaration, falling back to `target`'s declaration. Never points into the default library.
 */
function relatedInfoForExpectedProperty(self: Checker, target: TypeId, name: SemaAtom): Pinned<Reported> | null {
  const property = firstDeclarationOfProperty(self, target, name);
  if (property === undefined) {
    const signature = declarationOfApplicableIndexSignature(self, target, name);
    if (signature !== null && !self.files.module(signature[0]).isLib) return Reported.bare(signature, 6501);
  }
  const declarationSpan2 = property !== undefined ? property : null;
  let declarationSpan: [FileId, u32, u32];
  if (declarationSpan2 !== null) {
    declarationSpan = declarationSpan2;
  } else {
    const firstDeclaration = firstDeclarationOfTypeSymbol(self, target);
    if (firstDeclaration === null) return null;
    declarationSpan = firstDeclaration;
  }
  if (self.files.module(declarationSpan[0]).isLib) return null;
  let propertyName: Pinned<Buf>;
  if (atoms(self).isSymbolName(name)) {
    const key = keyTypeOfName(self, name);
    if (key === null) return null;
    propertyName = typeToString(self, key);
  } else {
    propertyName = atomText(self, name);
  }
  const onType = pinned(typeToString(self, target));
  return newDiagnostic(self, declarationSpan, 6500, [
    { kind: ArgKind.Bytes, value: propertyName.bytes() },
    { kind: ArgKind.Bytes, value: onType.bytes() },
  ]);
}

/**
 * Returns the span that `range` computes for the node at `start` in `file`. If the default
 * library's text isn't stored, its end positions are unknown and the span is empty.
 */
function spanInFile(self: Checker, file: FileId, start: u32, range: (a: Checker) => [u32, u32]): [FileId, u32, u32] {
  if (cowDeref_U8s(checkerHir(self, file).text).length === 0) return [file, start, start];
  const [start2, end]: [u32, u32] = range(self);
  return [file, start2, end];
}

/**
 * `GetErrorRangeForNode` of `getPropertyOfType(ty, name).Declarations[0]`. `null` if there's
 * no such property, `Some(None)` if it has no declaration.
 */
function firstDeclarationOfProperty(self: Checker, ty: TypeId, name: SemaAtom): [FileId, u32, u32] | null | undefined {
  "use inline";
  const propertyOfType = getPropertyOfType(self, ty, name);
  if (propertyOfType === null) return undefined;
  const prop = propertyOfType[0];
  return spanOfFirstPropDeclaration(self, prop);
}

/** `GetErrorRangeForNode` of `ty.symbol.Declarations[0]` */
export function firstDeclarationOfTypeSymbol(self: Checker, ty: TypeId): [FileId, u32, u32] | null {
  const tyData = data(self, ty);
  let sym: Sym;
  switch (tyData.it.kind) {
    case TypeDataKind.Ref:
      sym = tyData.it.target;
      break;
    case TypeDataKind.Fns: {
      const all = tyData.it.decls;
      if (all.length === 0) return null;
      const [file, func] = all[0];
      return spanOfSignatureDeclaration(self, file, func);
    }
    case TypeDataKind.Anon: {
      const origin = tyData.it.origin;
      matched2: {
        let file: FileId;
        let node: TypeNodeId;
        let file2: FileId;
        let e: ExprId;
        arm2: {
          switch (origin.kind) {
            case OriginKind.TypeLiteral: {
              const { first: file2, second: node2 } = origin;
              file = file2;
              node = node2;
              break;
            }
            case OriginKind.Mapped: {
              const { first: file2, second: node2 } = origin;
              file = file2;
              node = node2;
              break;
            }
            case OriginKind.ObjectLiteral: {
              const { first: file, second: e2 } = origin;
              file2 = file;
              e = e2;
              break arm2;
            }
            case OriginKind.WidenedLiteral: {
              const { first: file, second: e2 } = origin;
              file2 = file;
              e = e2;
              break arm2;
            }
            case OriginKind.ClassStatic:
              sym = origin.value;
              break matched2;
            case OriginKind.Function:
              sym = origin.value;
              break matched2;
            case OriginKind.EnumObject:
              sym = origin.value;
              break matched2;
            case OriginKind.Module:
              sym = origin.value;
              break matched2;
            case OriginKind.Namespace:
              sym = origin.module;
              break matched2;
            case OriginKind.GlobalThis:
              return null;
          }
          const file3 = file;
          const node2 = node;
          const start = checkerHir(self, file3).types[node2].pos;
          const range = (c: Checker): [u32, u32] => [start, endOfTypeNode(c, file3, node2)];
          return spanInFile(self, file3, start, range);
        }
        const start = startInsideParentheses(self, file2, e);
        return [file2, start, endInsideParentheses(self, file2, e)];
      }
      break;
    }
    default:
      return null;
  }
  const all = listDeref<[FileId, Decl]>(self.files.declsOf(sym));
  if (all.length === 0) return null;
  const [file, decl] = all[0];
  if (decl.kind === DeclKind.Class) {
    const class_ = decl.value;
    const [start, end]: [u32, u32] = errorRangeOfClass(self, file, class_);
    return [file, start, end];
  }
  if (decl.kind === DeclKind.Fn) {
    const func = decl.value;
    return spanOfSignatureDeclaration(self, file, func);
  }
  return spanOfDeclaration(self, file, decl);
}

/**
 * `getApplicableIndexInfo(target, nameType).declaration`, where `nameType` is the name type of
 * property `name`.
 */
function declarationOfApplicableIndexSignature(self: Checker, target: TypeId, name: SemaAtom): [FileId, u32, u32] | null {
  const ty = reducedApparentType(self, target);
  const members = structuredMembers(self, ty);
  if (members === null) return null;
  const keyType = keyTypeOfName(self, name);
  if (keyType === null) return null;
  const info = applicableIndexInfo(self, members, keyType);
  if (info === null) return null;
  const declaration = info.declaration;
  if (declaration === null) return null;
  const [file, m] = declaration;
  const start = checkerHir(self, file).members[m].start;
  return spanInFile(self, file, start, c => errorRangeOfMember(c, file, m));
}
