"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { letters } from "dough";
import { ImportMeta, type SemaAtom } from "../../atom.ts";
import { type Decl, SYM_FLAGS_NAMESPACE } from "../../bind/index.ts";
import type { Checker } from "../flow.ts";
import { data } from "../index.ts";
import type { FileId, Files, Sym } from "../../program.ts";
import { filesKeepTree } from "../../program/retire.ts";
import { OriginKind, type Prop, PropSourceKind, TypeDataKind, type TypeId } from "../../types.ts";
import { listDeref } from "../../util.ts";

export function equalsDiagnosticSubject(diagnosticSubject: DiagnosticSubject, diagnosticSubject2: DiagnosticSubject): boolean {
  switch (diagnosticSubject.kind) {
    case DiagnosticSubjectKind.None:
      return diagnosticSubject2.kind === DiagnosticSubjectKind.None;
    case DiagnosticSubjectKind.ModuleSpecifier:
      return diagnosticSubject2.kind === DiagnosticSubjectKind.ModuleSpecifier && diagnosticSubject.value === diagnosticSubject2.value;
    case DiagnosticSubjectKind.MemberContainer:
      return diagnosticSubject2.kind === DiagnosticSubjectKind.MemberContainer && diagnosticSubject.value.equals(diagnosticSubject2.value);
  }
}

export function diagnosticSubjectDefault(): DiagnosticSubject {
  return { kind: DiagnosticSubjectKind.None };
}

export const enum DiagnosticSubjectKind {
  None,
  ModuleSpecifier,
  MemberContainer,
}
export type DiagnosticSubject =
  | { readonly kind: DiagnosticSubjectKind.None }
  | { readonly kind: DiagnosticSubjectKind.ModuleSpecifier; readonly value: SemaAtom }
  | { readonly kind: DiagnosticSubjectKind.MemberContainer; readonly value: Sym };

export function diagnosticSubjectOr(self: DiagnosticSubject, other: DiagnosticSubject): DiagnosticSubject {
  "use inline";
  if (self.kind === DiagnosticSubjectKind.None) return other;
  return self;
}

export function containersCompletedByBunTypes(files: Files): [Sym | null, Sym | null, Sym | null, Sym | null] {
  const lookup = files.atoms.lookup(letters("bun"));
  const bunModule = lookup !== null ? files.tryFindAmbientModule(lookup) : null;
  const globalTypeSymbol = files.globalTypeSymbol(ImportMeta);
  const importMeta = globalTypeSymbol !== null ? files.canonical(globalTypeSymbol) : null;
  const filesLookup = files.atoms.lookup(letters("ErrorConstructor"));
  const sym = filesLookup !== null ? files.globalTypeSymbol(filesLookup) : null;
  const errorConstructor = sym !== null ? files.canonical(sym) : null;
  const lookup2 = files.atoms.lookup(letters("NodeJS"));
  const sym2 = lookup2 !== null ? files.global(lookup2, SYM_FLAGS_NAMESPACE) : null;
  const nodeNamespace = sym2 !== null ? files.canonical(sym2) : null;
  return [bunModule, importMeta, errorConstructor, nodeNamespace];
}

/**
 * True if the member is there by the brought declarations alone, whoever has declared what it is a member of:
 * `fetch.preconnect`. What several files declare is one symbol that lies in the file of its first declaration.
 */
export function isPropBrought(self: Checker, prop: Pinned<Prop>): boolean {
  const source = prop.source;
  if (source.kind !== PropSourceKind.Symbol) return false;
  const symbol = source.value;
  const files = self.files;
  const declarations = files.declsOf(files.canonical(symbol));
  const holds =
    listDeref<[FileId, Decl]>(declarations).length !== 0 && listDeref<[FileId, Decl]>(declarations).every(x => files.isBrought(x[0]));
  return holds;
}

export function memberContainer(self: Checker, symbol: Sym): DiagnosticSubject {
  const container = self.files.canonical(symbol);
  filesKeepTree(self.files, container.file);
  return { kind: DiagnosticSubjectKind.MemberContainer, value: container };
}

export function memberContainerOfType(self: Checker, ty: TypeId): DiagnosticSubject {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Ref) return memberContainer(self, tyData.it.target);
  if (
    tyData.it.kind === TypeDataKind.Anon &&
    (tyData.it.origin.kind === OriginKind.Module ||
      tyData.it.origin.kind === OriginKind.Namespace ||
      tyData.it.origin.kind === OriginKind.Function)
  ) {
    const module =
      tyData.it.origin.kind === OriginKind.Module
        ? tyData.it.origin.value
        : tyData.it.origin.kind === OriginKind.Namespace
          ? tyData.it.origin.module
          : tyData.it.origin.kind === OriginKind.Function
            ? tyData.it.origin.value
            : unreachable();
    return memberContainer(self, module);
  }
  return { kind: DiagnosticSubjectKind.None };
}
