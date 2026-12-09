"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import type { SemaAtom } from "../atom.ts";
import { ValueKind } from "./evaluate.ts";
import { Effects, folderFolded } from "./folder.ts";
import type { Folder } from "./known-to-bun-run.ts";
import { type ExprId, type IdList, type PropId, PropKeyKind, PropKind, type Span, exprIdFrom, propIdFrom } from "../hir.ts";
import { fileInRuntimePropertyKey, isProtoSetter } from "../hir/runtime-syntax.ts";
import type { FileInInArena } from "../node.ts";
import { positionSetContains, positionSetInsert } from "../util.ts";

export function noteArrayLiteral(self: Pinned<Folder>, e: ExprId, items: IdList<ExprId>): void {
  const hir = self.hir;
  const range = items.range();
  const all = hir.ids;
  const [from, to] = range;
  if (allFrom(from, to, i => isDataPart(self, exprIdFrom(all[i])))) positionSetInsert(self.dataLiterals, e);
}

export function noteObjectLiteral(self: Pinned<Folder>, e: ExprId, props: Span<PropId>): void {
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  if (allFrom(from, end, i => isDataProperty(self, propIdFrom(i)))) positionSetInsert(self.dataLiterals, e);
}

function isDataPart(self: Pinned<Folder>, e: ExprId): boolean {
  const isLiteral = e < self.hir.exprs.length && positionSetContains(self.dataLiterals, e);
  return isLiteral || isPureConstant(self, e);
}

function isDataProperty(self: Pinned<Folder>, prop: PropId): boolean {
  const dataKey = findDataKey(self.hir, prop);
  let hasConstantKey: boolean;
  switch (dataKey.kind) {
    case DataKeyKind.Unknown:
      hasConstantKey = false;
      break;
    case DataKeyKind.Name:
      hasConstantKey = true;
      break;
    case DataKeyKind.Computed: {
      const key = dataKey.value;
      hasConstantKey = isPureConstant(self, key);
      break;
    }
  }
  return hasConstantKey && isDataPart(self, self.hir.props[prop].value);
}

function isPureConstant(self: Pinned<Folder>, e: ExprId): boolean {
  const folded = folderFolded(self, e);
  const x = folded.value;
  switch (folded.effects) {
    case Effects.None:
      if (x.kind === ValueKind.Known) return true;
      break;
    case Effects.Unknown:
    case Effects.LeftOutUnderMinifySyntax:
    case Effects.LeftOutByBunRun:
    case Effects.TypeTest:
    case Effects.DeadZoneCheck:
    case Effects.MemberRead:
      if (x.kind === ValueKind.Known) return false;
      break;
  }
  if (x.kind === ValueKind.Unknown) return false;
  unreachable();
}

const enum DataKeyKind {
  Unknown,
  Name,
  Computed,
}
type DataKey =
  | { readonly kind: DataKeyKind.Unknown }
  | { readonly kind: DataKeyKind.Name; readonly value: SemaAtom }
  | { readonly kind: DataKeyKind.Computed; readonly value: ExprId };

function findDataKey(hir: Pinned<FileInInArena>, prop: PropId): DataKey {
  const property = hir.props[prop];
  switch (property.kind) {
    case PropKind.Init:
    case PropKind.Shorthand:
      break;
    default:
      return { kind: DataKeyKind.Unknown };
  }
  const propertyKey = fileInRuntimePropertyKey(hir, prop);
  switch (propertyKey.kind) {
    case PropKeyKind.Name: {
      if (isProtoSetter(property)) return { kind: DataKeyKind.Unknown };
      const name = propertyKey.value;
      return { kind: DataKeyKind.Name, value: name };
    }
    case PropKeyKind.Computed: {
      const key = propertyKey.value;
      return { kind: DataKeyKind.Computed, value: key };
    }
    case PropKeyKind.None:
    case PropKeyKind.Private:
      return { kind: DataKeyKind.Unknown };
  }
}
