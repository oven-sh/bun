"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../../rust/vec.ts";
import { int } from "dough";
import { memberTrust } from "../../../model/sema/check/aot/queries.ts";
import { type Decl, DeclKind } from "../../bind/index.ts";
import { ClassRef } from "./answers.ts";
import { isCompiledFile } from "./compiled-file.ts";
import type { Queries } from "./inferred-from-use.ts";
import { files, queriesRole } from "./queries.ts";
import { sigDecl } from "../decl.ts";
import { checkerHir, data, isStackLow } from "../index.ts";
import { mappedModifiersType } from "../relate.ts";
import { checkerMembers, declarationsOfProperty } from "../shape.ts";
import { FLAGS_AMBIENT } from "../../hir.ts";
import { type FileId, type Sym, fileIdCmp } from "../../program.ts";
import { FileRole } from "../../program/code-graph.ts";
import { type Origin, OriginKind, type Prop, PropSourceKind, TypeDataKind, type TypeId } from "../../types.ts";
import { ListKind, listDeref } from "../../util.ts";

function trustCmp(self: Trust, other: Trust): int {
  return orderOf(self, other);
}

export const enum Trust {
  Untrusted,
  Trusted,
}

function trustOfRole(role: FileRole): Trust {
  "use inline";
  if (role === FileRole.Checked) return Trust.Trusted;
  return Trust.Untrusted;
}

export function trustIsTrusted(self: Trust): boolean {
  "use inline";
  if (self === Trust.Trusted) return true;
  return false;
}

function trustStrongest(self: Trust, other: Trust): Trust {
  return trustCmp(other, self) < 0 ? self : other;
}

export function trustWeakest(self: Trust, other: Trust): Trust {
  return trustCmp(other, self) < 0 ? other : self;
}

export function fileTrust(self: Pinned<Queries>, file: FileId): Trust {
  const trust = trustOfRole(queriesRole(self, file));
  if (!trustIsTrusted(trust) || files(self).module(file).runsOtherCode) return Trust.Untrusted;
  const elsewhere = self.inputs.checkedElsewhere;
  if (elsewhere.length !== 0 && !(searchBy(elsewhere, x => fileIdCmp(x, file)) instanceof ThrownUsize)) return Trust.Untrusted;
  return trust;
}

export function symbolTrust(self: Pinned<Queries>, symbol: Sym): Trust {
  const declarations = files(self).declsOf(symbol);
  if (declarations.kind === ListKind.One) {
    const file = declarations.value[0];
    return fileTrust(self, file);
  }
  const all = listDeref<[FileId, Decl]>(declarations);
  let trust = Trust.Untrusted;
  for (const item of all) trust = trustStrongest(trust, fileTrust(self, item[0]));
  return trust;
}

export function compiledClass(self: Pinned<Queries>, symbol: Sym): ClassRef | null {
  const declarations = files(self).declsOf(symbol);
  let onlyClass: ClassRef | null = null;
  const all = listDeref<[FileId, Decl]>(declarations);
  for (const [file, decl] of all) {
    if (decl.kind === DeclKind.Class) {
      const class_ = decl.value;
      if (onlyClass !== null) return null;
      onlyClass = new ClassRef(file, class_);
    }
  }
  if (onlyClass === null) return null;
  const isAmbient = (checkerHir(self.c, onlyClass.file).classes[onlyClass.class_].flags & FLAGS_AMBIENT) !== 0;
  const hasCode = isCompiledFile(self.c, onlyClass.file) || files(self).module(onlyClass.file).holdsCodeThatNeverRuns;
  return hasCode && !isAmbient ? onlyClass : null;
}

export function isTypeFunctionFile(self: Pinned<Queries>, file: FileId): boolean {
  "use inline";
  return trustIsTrusted(fileTrust(self, file)) || files(self).module(file).isLib;
}

export function isTransparentAlias(self: Pinned<Queries>, alias: Sym): boolean {
  "use inline";
  return (self.c.p.aotSymbols.int32 !== null && self.c.p.aotSymbols.int32.equals(alias)) || isDeclaredInTypeFunctionFiles(self, alias);
}

export function isDeclaredInTypeFunctionFiles(self: Pinned<Queries>, symbol: Sym): boolean {
  const declarations = files(self).declsOf(symbol);
  const holds =
    listDeref<[FileId, Decl]>(declarations).length !== 0 &&
    listDeref<[FileId, Decl]>(declarations).every(x => isTypeFunctionFile(self, x[0]));
  return holds;
}

export function objectTypeTrust(self: Pinned<Queries>, ty: TypeId): Trust {
  "use inline";
  return objectTypeTrustWithin(self, ty, pinned(new Vec<u32>(64)));
}

function objectTypeTrustWithin(self: Pinned<Queries>, ty: TypeId, visited: Pinned<Vec<TypeId>>): Trust {
  if (visited.all().includes(ty) || isStackLow(self.c)) return Trust.Untrusted;
  visited.push(ty);
  const data2 = data(self.c, ty);
  switch (data2.it.kind) {
    case TypeDataKind.Ref:
      return symbolTrust(self, data2.it.target);
    case TypeDataKind.Anon:
      return originTrust(self, ty, data2.it.origin, visited);
    case TypeDataKind.Fns: {
      const all = data2.it.decls;
      let trust: Trust | null = null;
      for (const item of all) {
        const other = fileTrust(self, item[0]);
        trust = trust === null ? other : trustWeakest(trust, other);
      }
      return trust ?? Trust.Untrusted;
    }
    case TypeDataKind.Intersection: {
      const parts = data2.it.value;
      let trust = Trust.Untrusted;
      for (const part of parts) trust = trustStrongest(trust, objectTypeTrustWithin(self, part, visited));
      return trust;
    }
    case TypeDataKind.Synth:
    case TypeDataKind.ReverseMapped:
      return membersTrust(self, ty);
    default:
      return Trust.Untrusted;
  }
}

function originTrust(self: Pinned<Queries>, ty: TypeId, origin: Origin, visited: Pinned<Vec<TypeId>>): Trust {
  switch (origin.kind) {
    case OriginKind.TypeLiteral: {
      const file = origin.first;
      return fileTrust(self, file);
    }
    case OriginKind.ObjectLiteral: {
      const file = origin.first;
      return fileTrust(self, file);
    }
    case OriginKind.WidenedLiteral: {
      const file = origin.first;
      return fileTrust(self, file);
    }
    case OriginKind.Mapped: {
      const file = origin.first;
      const modifiersType = mappedModifiersType(self.c, ty);
      if (modifiersType !== null) return objectTypeTrustWithin(self, modifiersType, visited);
      if (modifiersType === null && isTypeFunctionFile(self, file)) return Trust.Trusted;
      return Trust.Untrusted;
    }
    case OriginKind.ClassStatic: {
      const symbol = origin.value;
      return symbolTrust(self, symbol);
    }
    case OriginKind.Function: {
      const symbol = origin.value;
      return symbolTrust(self, symbol);
    }
    case OriginKind.EnumObject: {
      const symbol = origin.value;
      return symbolTrust(self, symbol);
    }
    case OriginKind.Module: {
      const symbol = origin.value;
      return symbolTrust(self, symbol);
    }
    case OriginKind.Namespace: {
      const symbol = origin.module;
      return symbolTrust(self, symbol);
    }
    case OriginKind.GlobalThis:
      return Trust.Untrusted;
  }
}

function membersTrust(self: Pinned<Queries>, ty: TypeId): Trust {
  const members = checkerMembers(self.c, ty);
  if (members === null) return Trust.Untrusted;
  const shape = members.resolved.shape;
  if (shape.props.length !== 0) return strongestPropTrust(self, shape.props);
  const all = shape.call;
  const construct = shape.construct;
  const vec = pinned(new Vec<u32>(64));
  let found: boolean = true;
  outer: {
    for (const item of all) {
      const decl = sigDecl(self.c, item);
      if (decl !== null) vec.push(decl[0]);
      if (decl === null) {
        found = false;
        break outer;
      }
    }
    for (const item of construct) {
      const decl = sigDecl(self.c, item);
      if (decl !== null) vec.push(decl[0]);
      if (decl === null) {
        found = false;
        break outer;
      }
    }
  }
  const files = found ? vec : null;
  if (files !== null) {
    const all = files.all();
    let trust: Trust | null = null;
    for (const item of all) {
      const other = fileTrust(self, item);
      trust = trust === null ? other : trustWeakest(trust, other);
    }
    return trust ?? Trust.Untrusted;
  }
  return Trust.Untrusted;
}

function strongestPropTrust(self: Pinned<Queries>, props: Lasting<Pinned<Prop>[]>): Trust {
  let trust = Trust.Untrusted;
  for (const prop of props) {
    trust = trustStrongest(trust, propTrust(self, prop));
    if (trustIsTrusted(trust)) break;
  }
  return trust;
}

function propTrust(self: Pinned<Queries>, prop: Pinned<Prop>): Trust {
  if (isStackLow(self.c)) return Trust.Untrusted;
  const source = prop.source;
  let props: Lasting<Pinned<Prop>[]>;
  switch (source.kind) {
    case PropSourceKind.Symbol: {
      const symbol = source.value;
      const declarations = declarationsOfProperty(self.c, symbol);
      return memberTrust(self, declarations);
    }
    case PropSourceKind.Literal: {
      const file = source.first;
      return fileTrust(self, file);
    }
    case PropSourceKind.Type:
      return Trust.Untrusted;
    case PropSourceKind.Intersected: {
      const parts = source.second;
      props = parts;
      break;
    }
    case PropSourceKind.Copy: {
      const parts = source.second;
      props = parts;
      break;
    }
    case PropSourceKind.ReverseMapped: {
      const parts = source.second;
      props = parts;
      break;
    }
    case PropSourceKind.Mapped:
      props = prop.declaredByModifiersProperty();
      break;
  }
  return strongestPropTrust(self, props);
}
