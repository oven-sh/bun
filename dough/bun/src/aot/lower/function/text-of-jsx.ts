"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiAlphanumeric, isAsciiDigit } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { printString } from "./text.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { type Interner, KNOWN_this, type SemaAtom } from "../../../sema/atom.ts";
import { ReplacedText } from "../../../sema/erasure/type-ranges.ts";
import {
  type ExprId,
  ExprKindTag,
  type Jsx,
  type JsxId,
  OfExprId,
  PropKeyKind,
  exprIdFrom,
  exprIdSome,
  isIntrinsicJsxName,
  jsxExpressionAround,
  propIdFrom,
} from "../../../sema/hir.ts";
import { fileInJsxAttributeText } from "../../../sema/hir/expr-flags.ts";
import {
  type JsxCallee,
  JsxCalleeKind,
  JsxImport,
  type JsxMode,
  JsxModeKind,
  hasStaticChildren,
  isIgnoredKey,
  jsxCallee,
  jsxImportExportName,
} from "../../../sema/import-sites/jsx.ts";
import type { FileInInArena } from "../../../sema/node.ts";
import type { JsxSettings } from "../../../sema/resolve/code/config.ts";

class Writer implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly atoms: Pinned<Interner>,
    readonly mode: JsxMode,
    readonly settings: JsxSettings,
    readonly writtenInFront: Inline<Pinned<HashMap<ExprId, [string, u32], typeof OfExprId>>>,
    readonly replaced: Inline<Pinned<Vec<ReplacedText>>>,
  ) {}

  replace(this: Pinned<Writer>, start: u32, end: u32, text: Pinned<Buf>): void {
    const text2 = text.bytes();
    this.replaced.push(new ReplacedText(start, end, text2));
  }

  leaveOut(this: Pinned<Writer>, start: u32, end: u32): void {
    this.replace(start, end, new Buf());
  }

  findIntrinsicTagName(this: Pinned<Writer>, tag: ExprId): SemaAtom | null {
    const kind = this.hir.exprs[tag].kind;
    switch (kind.kind) {
      case ExprKindTag.String:
        return kind.value;
      case ExprKindTag.This:
        return KNOWN_this;
      case ExprKindTag.Ident: {
        const name = kind.value;
        return isIntrinsicJsxName(this.atoms.bytes(name)) ? name : null;
      }
      default:
        return null;
    }
  }

  writeCallee(this: Pinned<Writer>, callee: JsxCallee): Buf {
    if (callee.kind === JsxCalleeKind.Factory) {
      const all = pinned(new Buf());
      let isFirst = true;
      for (const item of this.settings.factory.all()) {
        if (!isFirst) all.push(ch("."));
        isFirst = false;
        all.add(item.bytes());
      }
      return all.moved();
    }
    const import_ = callee.value;
    return concat(letters("$"), jsxImportExportName(import_));
  }

  writeFragment(this: Pinned<Writer>): Buf {
    if (this.mode.kind === JsxModeKind.Classic) {
      const all = pinned(new Buf());
      let isFirst = true;
      for (const item of this.settings.fragment.all()) {
        if (!isFirst) all.push(ch("."));
        isFirst = false;
        all.add(item.bytes());
      }
      return all.moved();
    }
    return this.writeCallee({ kind: JsxCalleeKind.Import, value: JsxImport.Fragment });
  }

  writeAttributes(this: Pinned<Writer>, jsx: JsxId, endOfTag: u32): [boolean, u32] {
    const hir = this.hir;
    let hasProps: boolean = false;
    let start: u32 = endOfTag;
    const list = hir.jsx;
    const self = (list !== null ? list.all() : [])[jsx].attrs;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const attribute = propIdFrom(i);
      const prop = hir.props[attribute];
      const start2 = start;
      start = prop.end;
      if (isIgnoredKey(hir, attribute)) {
        this.leaveOut(start2, prop.end);
        continue;
      }
      const text = hasProps ? pinned(Buf.ofText(", ")) : pinned(Buf.ofText(", { "));
      hasProps = true;
      const key = prop.key;
      if (key.kind !== PropKeyKind.Name) {
        this.replace(start2, (prop.start + 1) >>> 0, text);
        this.leaveOut((prop.end - 1) >>> 0, prop.end);
        continue;
      }
      const name = key.value;
      const name2 = this.atoms.bytes(name);
      if (isWrittenAsName(name2)) {
        text.add(name2);
      } else {
        const buffer = pinned(printString(name2));
        text.add(buffer.bytes());
      }
      text.addShort(0x203an, 2);
      const value = exprIdSome(prop.value);
      const braces: [u32, u32] | null = value !== null ? jsxExpressionAround(hir, value) : null;
      if (value === null) {
        text.addShort(0x65757274n, 4);
        this.replace(start2, prop.end, text);
      } else if (value !== null && braces !== null) {
        const [open, close] = braces;
        this.replace(start2, (open + 1) >>> 0, text);
        this.leaveOut((close - 1) >>> 0, close);
      } else if (value !== null && braces === null && hir.exprs[value].kind.kind === ExprKindTag.String) {
        const buffer = pinned(printString(this.atoms.bytes(fileInJsxAttributeText(hir, prop.value))));
        text.add(buffer.bytes());
        this.replace(start2, prop.end, text);
      } else {
        if (!(value !== null && braces === null)) unreachable();
        this.replace(start2, hir.exprs[value].pos, text);
      }
    }
    return [hasProps, start];
  }

  writeChildren(this: Pinned<Writer>, jsx: JsxId, first: string): [boolean, u32] {
    const hir = this.hir;
    let inFront = first;
    let hasChildren: boolean = false;
    const list = hir.jsx;
    let start: u32 = (list !== null ? list.all() : [])[jsx].openingEnd;
    const list2 = hir.jsx;
    const pair = (list2 !== null ? list2.all() : [])[jsx].children.range();
    const all = hir.ids;
    const [from, to] = pair;
    for (let i = from; i < to; i++) {
      const child = exprIdFrom(all[i]);
      const braces = jsxExpressionAround(hir, child);
      const end = braces !== null ? braces[1] : hir.exprs[child].end;
      const start2 = start;
      start = end;
      const kind = hir.exprs[child].kind;
      if (kind.kind === ExprKindTag.Missing) {
        this.leaveOut(start2, end);
        continue;
      }
      if (braces !== null) {
        const [open, close] = braces;
        this.replace(start2, (open + 1) >>> 0, Buf.ofText(inFront));
        this.leaveOut((close - 1) >>> 0, close);
      } else if (kind.kind === ExprKindTag.JsxText && braces === null) {
        const text = kind.value;
        const text2 = pinned(concat(bytesOf(inFront), printString(this.atoms.bytes(text)).bytes()));
        this.replace(start2, end, text2);
      } else {
        this.writtenInFront.insert(child, [inFront, start2]);
      }
      inFront = ", ";
      hasChildren = true;
    }
    return [hasChildren, start];
  }

  writeElement(this: Pinned<Writer>, expression: ExprId, jsx: JsxId): void {
    const hir = this.hir;
    const list = hir.jsx;
    const element: Jsx = (list !== null ? list.all() : [])[jsx];
    const callee = jsxCallee(hir, this.mode, jsx);
    const takesChildrenAsArguments =
      callee.kind === JsxCalleeKind.Factory || (callee.kind === JsxCalleeKind.Import && callee.value === JsxImport.CreateElement);
    const inFront = this.writtenInFront.get(expression);
    const [inFront2, start]: [string, u32] = inFront ?? ["", hir.exprs[expression].pos];
    let head: Pinned<Buf> = concat(bytesOf(inFront2), this.writeCallee(callee).bytes(), letters("("));
    const tag = exprIdSome(element.tag);
    let endOfTag: u32;
    if (tag === null) {
      const buffer = pinned(this.writeFragment());
      head.add(buffer.bytes());
      endOfTag = start;
    } else {
      const name = this.findIntrinsicTagName(tag);
      let endOfHead: u32;
      if (name !== null) {
        const buffer = pinned(printString(this.atoms.bytes(name)));
        head.add(buffer.bytes());
        endOfHead = hir.exprs[tag].end;
      } else {
        endOfHead = hir.exprs[tag].pos;
      }
      const old = head;
      head = new Buf();
      this.replace(start, endOfHead, old);
      endOfTag = hir.exprs[tag].end;
    }
    const [hasProps, endOfAttributes]: [boolean, u32] = this.writeAttributes(jsx, endOfTag);
    const isStatic = hasStaticChildren(hir, jsx);
    const first = takesChildrenAsArguments
      ? ", "
      : !takesChildrenAsArguments && hasProps && !isStatic
        ? ", children: "
        : !takesChildrenAsArguments && hasProps && isStatic
          ? ", children: ["
          : !takesChildrenAsArguments && !hasProps && !isStatic
            ? ", { children: "
            : ", { children: [";
    const [hasChildren, endOfChildren]: [boolean, u32] = this.writeChildren(jsx, first);
    const endOfProps: Bytes =
      (takesChildrenAsArguments && hasProps) || (!takesChildrenAsArguments && hasProps && !hasChildren)
        ? letters(" }")
        : takesChildrenAsArguments && !hasProps
          ? letters(", null")
          : !takesChildrenAsArguments && !hasProps && !hasChildren
            ? letters(", {}")
            : NOTHING;
    head.add(endOfProps);
    const tail: Bytes =
      takesChildrenAsArguments || (!takesChildrenAsArguments && !hasChildren)
        ? letters(")")
        : !takesChildrenAsArguments && hasChildren && !isStatic
          ? letters(" })")
          : letters("] })");
    if (element.closePos === 0xffffffff) head.add(tail);
    else this.replace(endOfChildren, element.end, Buf.of(tail));
    this.replace(endOfAttributes, element.openingEnd, head);
  }
}

function isWrittenAsName(key: Bytes): boolean {
  "use inline";
  const isPart = (byte: u8): boolean => isAsciiAlphanumeric(byte) || byte === 95 || byte === 36;
  return key.length > 0 && !isAsciiDigit(key[0]) && key.every(x => isPart(x));
}

export function findTextWrittenForJsx(
  hir: Pinned<FileInInArena>,
  atoms: Pinned<Interner>,
  mode: JsxMode,
  settings: JsxSettings,
): Vec<ReplacedText> {
  const list = hir.jsx;
  if ((list !== null ? list.all() : []).length === 0) return new Vec<ReplacedText>();
  const writer = pinned(new Writer(hir, atoms, mode, settings, /* writtenInFront */ HashMap.default2(OfExprId), new Vec<ReplacedText>()));
  const all = hir.exprs;
  for (let i = all.length - 1; i >= 0; i--) {
    const expression = all[i];
    const kind = expression.kind;
    if (kind.kind === ExprKindTag.Jsx) {
      const jsx = kind.value;
      writer.writeElement(i >>> 0, jsx);
    }
  }
  return writer.replaced.moved();
}
