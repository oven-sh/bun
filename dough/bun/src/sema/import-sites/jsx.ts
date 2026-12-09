"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { Vec } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { type SemaAtom, key } from "../atom.ts";
import { type BoundInInArena, ParentKind } from "../bind/index.ts";
import type { Decisions } from "../fold.ts";
import {
  type ExprId,
  ExprKindTag,
  type JsxId,
  type Prop,
  type PropId,
  PropKeyKind,
  PropKind,
  equalsPropKey,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  propIdFrom,
} from "../hir.ts";
import { type ImportSiteKind, ImportSiteKindTag } from "../import-sites.ts";
import type { FileInInArena } from "../node.ts";

export class AutomaticJsx implements Value {
  constructor(
    readonly runtimeSpecifier: SemaAtom,
    readonly packageSpecifier: SemaAtom,
    readonly isDevelopment: boolean,
  ) {}
}

export const enum JsxModeKind {
  Classic,
  Automatic,
}
export type JsxMode = { readonly kind: JsxModeKind.Classic } | { readonly kind: JsxModeKind.Automatic; readonly value: AutomaticJsx };

export const enum JsxImport {
  Jsx,
  Jsxs,
  JsxDev,
  Fragment,
  CreateElement,
}

export const JSX_IMPORT_ALL: [JsxImport, JsxImport, JsxImport, JsxImport, JsxImport] = [
  JsxImport.Jsx,
  JsxImport.Jsxs,
  JsxImport.JsxDev,
  JsxImport.Fragment,
  JsxImport.CreateElement,
];

export function jsxImportSiteKind(self: JsxImport): ImportSiteKind {
  "use inline";
  if (self === JsxImport.Jsx || self === JsxImport.Jsxs || self === JsxImport.JsxDev || self === JsxImport.Fragment) {
    return { kind: ImportSiteKindTag.JsxRuntime };
  }
  return { kind: ImportSiteKindTag.JsxPackage };
}

export function jsxImportExportName(self: JsxImport): Bytes {
  "use inline";
  switch (self) {
    case JsxImport.Jsx:
      return letters("jsx");
    case JsxImport.Jsxs:
      return letters("jsxs");
    case JsxImport.JsxDev:
      return letters("jsxDEV");
    case JsxImport.Fragment:
      return letters("Fragment");
    default:
      return letters("createElement");
  }
}

export type JsxImportSet = u8;

export function jsxImportSetContains(self: JsxImportSet, import_: JsxImport): boolean {
  "use inline";
  return (self & ((1 << import_) & 255)) !== 0;
}

function jsxImportSetInsert(self: JsxImportSet, import_: JsxImport): JsxImportSet {
  "use inline";
  self |= (1 << import_) & 255;
  return self;
}

export const enum JsxCalleeKind {
  Factory,
  Import,
}
export type JsxCallee = { readonly kind: JsxCalleeKind.Factory } | { readonly kind: JsxCalleeKind.Import; readonly value: JsxImport };

class KeyAttribute implements Value {
  constructor(readonly isAfterSpread: boolean) {}
}

function isNamedKey(attribute: Prop): boolean {
  "use inline";
  return attribute.kind === PropKind.Init && equalsPropKey(attribute.key, { kind: PropKeyKind.Name, value: key });
}

export function jsxCallee(hir: Pinned<FileInInArena>, mode: JsxMode, jsx: JsxId): JsxCallee {
  if (mode.kind === JsxModeKind.Classic) return { kind: JsxCalleeKind.Factory };
  const automatic = mode.value;
  const import_ = findKeyAttribute(hir, jsx).isAfterSpread
    ? JsxImport.CreateElement
    : automatic.isDevelopment
      ? JsxImport.JsxDev
      : hasStaticChildren(hir, jsx)
        ? JsxImport.Jsxs
        : JsxImport.Jsx;
  return { kind: JsxCalleeKind.Import, value: import_ };
}

export function collectJsxImports(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  mode: JsxMode,
): JsxImportSet {
  let imports: JsxImportSet = 0;
  if (mode.kind === JsxModeKind.Classic || (hir.jsx !== null ? hir.jsx.all() : []).length === 0) return imports;
  const all = hir.exprs;
  for (let index = 0; index < all.length; index++) {
    const expr = all[index];
    const kind = expr.kind;
    if (kind.kind !== ExprKindTag.Jsx) continue;
    const jsx = kind.value;
    const e = index >>> 0;
    if (bound.parentOfExpr(e).kind === ParentKind.None || decisions.isDeadExpr(e)) continue;
    const callee = jsxCallee(hir, mode, jsx);
    if (callee.kind === JsxCalleeKind.Import) {
      const import_ = callee.value;
      const ref = new Ref<u8>(imports);
      ref.value = jsxImportSetInsert(ref.value, import_);
      imports = ref.value;
    }
    const list = hir.jsx;
    if (exprIdIsNone((list !== null ? list.all() : [])[jsx].tag)) {
      const ref = new Ref<u8>(imports);
      ref.value = jsxImportSetInsert(ref.value, JsxImport.Fragment);
      imports = ref.value;
    }
  }
  return imports;
}

function findKeyAttribute(hir: Pinned<FileInInArena>, jsx: JsxId): KeyAttribute {
  let found: KeyAttribute = new KeyAttribute(false);
  let hasSpread: boolean = false;
  const list = hir.jsx;
  const self = (list !== null ? list.all() : [])[jsx].attrs;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = propIdFrom(i);
    const attribute = hir.props[id];
    if (attribute.kind === PropKind.Spread) hasSpread = true;
    else if (isNamedKey(attribute) && exprIdIsSome(attribute.value)) found = new KeyAttribute(hasSpread);
  }
  return found;
}

export function isIgnoredKey(hir: Pinned<FileInInArena>, attribute: PropId): boolean {
  "use inline";
  const attribute2 = hir.props[attribute];
  return isNamedKey(attribute2) && exprIdIsNone(attribute2.value);
}

export function hasStaticChildren(hir: Pinned<FileInInArena>, jsx: JsxId): boolean {
  const list = hir.jsx;
  const pair = (list !== null ? list.all() : [])[jsx].children.range();
  const all = hir.ids;
  const [from, to] = pair;
  const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
  for (let i = from; i < to; i++) {
    const child = exprIdFrom(all[i]);
    if (hir.exprs[child].kind.kind === ExprKindTag.Missing) continue;
    vec.push(child);
  }
  let children = vec.all();
  const left = children;
  if (left.length > 0) children = subarray(left, 1);
  const only = left.length > 0 ? left[0] : null;
  const left2 = children;
  if (left2.length > 0) children = subarray(left2, 1);
  if (only !== null && left2.length > 0) return true;
  if (only !== null && left2.length === 0) {
    if (hir.exprs[only].kind.kind === ExprKindTag.Spread) return true;
    return false;
  }
  return false;
}
