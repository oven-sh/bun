"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { vecOf } from "../../../rust/vec.ts";
import { type Decl, DeclKind, getValueOfDecl } from "../bind/index.ts";
import { errorRangeOfDeclaration } from "./errors.ts";
import { declarationNameStart } from "./errors-duplicates.ts";
import type { Checker } from "./flow.ts";
import { checkerHir } from "./index.ts";
import { valueDeclaration } from "./shape.ts";
import { Reported, sinkHeld } from "./sink.ts";
import { endOfNameAt, endOfTokenAt } from "./spans.ts";
import type { FileId, Sym } from "../program.ts";
import { type Prop, PropSourceKind } from "../types.ts";
import { listDeref } from "../util.ts";

/** Spans the name, number or string token that starts at `start` in `file`. */
export function spanOfToken(self: Checker, file: FileId, start: u32): [FileId, u32, u32] {
  return [file, start, endOfTokenAt(self, file, start)];
}

/** `GetErrorRangeForNode` of a declaration. */
export function errorSpanOfDeclaration(self: Checker, file: FileId, decl: Decl): [FileId, u32, u32] | null {
  "use inline";
  const errorRange = errorRangeOfDeclaration(self, file, decl);
  if (errorRange !== null) {
    const [start, end] = errorRange;
    return [file, start, end];
  }
  return spanOfDeclaration(self, file, decl);
}

/** `GetNameOfDeclaration(decl) ?? decl`: the declaration's name, or its start if it's unnamed. */
export function spanOfDeclaration(self: Checker, file: FileId, decl: Decl): [FileId, u32, u32] | null {
  const start = declarationNameStart(self, file, decl);
  if (start === null) return null;
  if (decl.kind === DeclKind.Member || decl.kind === DeclKind.Property || decl.kind === DeclKind.EnumMember)
    return [file, start, Math.max(endOfNameAt(self, file, start), start)];
  return spanOfToken(self, file, start);
}

/** `symbol.ValueDeclaration`, falling back to the first declaration. */
export function spanOfSymbol(self: Checker, sym: Sym): [FileId, u32, u32] | null {
  const files = self.files;
  const valueDeclaration = files.valueDeclaration(files.canonical(sym));
  let fileId: [FileId, Decl] | null;
  if (valueDeclaration !== null) {
    fileId = valueDeclaration;
  } else {
    const all = listDeref<[FileId, Decl]>(files.declsOf(sym));
    fileId = all.length > 0 ? all[0] : null;
  }
  if (fileId === null) return null;
  const [file, decl] = fileId;
  return spanOfDeclaration(self, file, decl);
}

/** The property's name at `prop.ValueDeclaration`. `null` for a synthesized property. */
export function spanOfProp(self: Checker, prop: Pinned<Prop>): [FileId, u32, u32] | null {
  const declaration = valueDeclaration(prop);
  if (declaration === null) return null;
  switch (declaration.kind) {
    case PropSourceKind.Literal: {
      const { first: file, second: prop } = declaration;
      return spanOfToken(self, file, checkerHir(self, file).props[prop].pos);
    }
    case PropSourceKind.Symbol: {
      const sym = declaration.value;
      const valueDeclaration2 = self.files.valueDeclaration(sym);
      if (
        valueDeclaration2 !== null &&
        (valueDeclaration2[1].kind === DeclKind.Expando || valueDeclaration2[1].kind === DeclKind.ThisProperty)
      ) {
        const file = valueDeclaration2[0];
        const first = getValueOfDecl(valueDeclaration2[1]);
        return spanOfToken(self, file, checkerHir(self, file).exprs[first].pos);
      }
      return spanOfSymbol(self, sym);
    }
    case PropSourceKind.Type:
    case PropSourceKind.Intersected:
    case PropSourceKind.Mapped:
    case PropSourceKind.Copy:
    case PropSourceKind.ReverseMapped:
      return null;
  }
}

/** The `GetErrorRangeForNode` span of `prop.Declarations[0]`. `null` if it has no declaration. */
export function spanOfFirstPropDeclaration(self: Checker, prop: Pinned<Prop>): [FileId, u32, u32] | null {
  return spanOfFirstPropDeclarationWithin(self, prop, 0);
}

function spanOfFirstPropDeclarationWithin(self: Checker, prop: Pinned<Prop>, depth: u32): [FileId, u32, u32] | null {
  if (depth > 8) return null;
  const source = prop.source;
  let parts: Lasting<Pinned<Prop>[]>;
  switch (source.kind) {
    case PropSourceKind.Literal: {
      const { first: file, second: literalProp } = source;
      return errorSpanOfDeclaration(self, file, { kind: DeclKind.Property, value: literalProp });
    }
    case PropSourceKind.Symbol: {
      const sym = source.value;
      const all = listDeref<[FileId, Decl]>(self.files.declsOf(sym));
      if (all.length === 0) return null;
      const [file, decl] = all[0];
      return errorSpanOfDeclaration(self, file, decl);
    }
    case PropSourceKind.Intersected: {
      const sourceParts = source.second;
      parts = sourceParts;
      break;
    }
    case PropSourceKind.Copy: {
      const sourceParts = source.second;
      parts = sourceParts;
      break;
    }
    case PropSourceKind.ReverseMapped: {
      const sourceParts = source.second;
      parts = sourceParts;
      break;
    }
    case PropSourceKind.Mapped: {
      // `resolveMappedTypeMembers` uses the declarations of the property the modifiers come
      // from.
      const all = prop.declaredByModifiersProperty();
      // `createUnionOrIntersectionProperty` concatenates the declarations of all the parts.
      let found: [u32, u32, u32] | null = null;
      for (const item of all) {
        const fileId = spanOfFirstPropDeclarationWithin(self, item, (depth + 1) >>> 0);
        if (fileId !== null) {
          found = fileId;
          break;
        }
      }
      return found;
    }
    case PropSourceKind.Type:
      return null;
  }
  let found: [u32, u32, u32] | null = null;
  for (const part of parts) {
    const fileId = spanOfFirstPropDeclarationWithin(self, part, (depth + 1) >>> 0);
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  return found;
}

/** `'{0}' is declared here.` */
export function declaredHere(self: Checker, at: [FileId, u32, u32], name: Pinned<Buf>): Reported {
  "use alone";
  "use among threads";
  return Reported.new(at, 2728, sinkHeld(vecOf([name])));
}
