"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { split } from "../../bun-core/string/immutable.ts";
import { jsonStringify } from "../../bun-core/string/index.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import { Align, Kind, ReferenceType } from "../../format/markdown/ast.ts";
import { parse } from "../json.ts";
import { Document, Mdast, type Node as MarkdownDocumentNode } from "./document.ts";
import { Dialect } from "./index.ts";
import { type Json, JsonKind, jsonAsStr, jsonGet } from "../../sema/json.ts";

function pushField(name: string, value: Bytes | null, out: Pinned<Buf>): void {
  "use inline";
  if (value !== null) {
    out.push(32);
    out.addText(name);
    out.push(61);
    jsonStringify(value, out);
  }
}

function pushNode(node: MarkdownDocumentNode, depth: usize, out: Pinned<Buf>): void {
  const raw = node.raw();
  if (raw === null) return;
  for (let i = 0; i < depth; i++) out.push(ch(" "));
  out.addText(node.typeName());
  out.push(32);
  out.addDigits(raw.start);
  out.push(45);
  out.addDigits(raw.end);
  const kind = node.kind();
  if (kind === Kind.Heading) {
    out.addShort(0x3d687470656420n, 7);
    out.addDigits(node.depth());
  }
  if (kind === Kind.Code) pushField("lang", node.lang(), out);
  if (kind === Kind.Code || kind === Kind.Math) pushField("meta", node.meta(), out);
  pushField("value", node.value(), out);
  if (kind === Kind.Link || kind === Kind.Image || kind === Kind.Definition) {
    pushField("url", node.url(), out);
    pushField("title", node.title(), out);
  }
  if (kind === Kind.Image || kind === Kind.ImageReference) pushField("alt", node.alt(), out);
  switch (kind) {
    case Kind.Definition:
    case Kind.LinkReference:
    case Kind.ImageReference:
    case Kind.FootnoteDefinition:
    case Kind.FootnoteReference:
      pushField("identifier", node.identifier(), out);
      pushField("label", node.label(), out);
      break;
  }
  if (kind === Kind.LinkReference || kind === Kind.ImageReference) {
    const referenceType = raw.referenceType;
    let name: string;
    switch (referenceType) {
      case ReferenceType.Shortcut:
        name = "shortcut";
        break;
      case ReferenceType.Collapsed:
        name = "collapsed";
        break;
      default:
        name = "full";
        break;
    }
    out.addText(' referenceType="');
    out.addText(name);
    out.push(34);
  }
  if (kind === Kind.List) {
    out.addText(" ordered=");
    out.addText(String(raw.ordered));
    if (raw.ordered) {
      out.addShort(0x3d747261747320n, 7);
      out.addDigits(raw.number);
    }
  }
  if (kind === Kind.List || kind === Kind.ListItem) {
    out.addShort(0x3d64616572707320n, 8);
    out.addText(String(raw.spread));
  }
  if (kind === Kind.ListItem && raw.checked > 0) {
    out.addText(" checked=");
    out.addText(String(raw.checked === 2));
  }
  if (kind === Kind.Table) {
    const all = node.aligns();
    const names = pinned(new Vec<string>());
    names.reserve(all.length);
    for (const item of all) {
      let x: string;
      switch (item) {
        case Align.None:
          x = "null";
          break;
        case Align.Left:
          x = '"left"';
          break;
        case Align.Center:
          x = '"center"';
          break;
        default:
          x = '"right"';
          break;
      }
      names.push(x);
    }
    out.addShort(0x5b3d6e67696c6120n, 8);
    out.addText(names.all().join(","));
    out.push(93);
  }
  out.push(10);
}

/** Prints the tree of `document`, one line per node. */
function pushTree(document: Pinned<Document>, out: Pinned<Buf>): void {
  const node = document.root();
  let node2 = node;
  let depth: usize = 0;
  for (;;) {
    pushNode(node2, depth, out);
    const child = node2.firstChild();
    if (child !== null) {
      node2 = child;
      depth += 1;
      continue;
    }
    for (;;) {
      const next = node2.next();
      if (next !== null) {
        node2 = next;
        break;
      }
      const parent = node2.parent();
      if (parent !== null) {
        node2 = parent;
        depth -= 1;
      } else {
        return;
      }
    }
  }
}

/**
 * `input` has one line of JSON per case: `{ id, text, language, languageOptions }`. Returns `### id` and then the tree
 * for each case, one line per node.
 */
export function trees(input: Bytes): Buf {
  const out = pinned(new Buf());
  const iterator = split(input, letters("\n"));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (next.length === 0) continue;
    const case_ = parse(next);
    if (case_ === null) continue;
    const json = jsonGet(case_, letters("text"));
    const bytes = json !== null ? jsonAsStr(json) : null;
    const text = bytes ?? NOTHING;
    const json2 = jsonGet(case_, letters("language"));
    const bytes2 = json2 !== null ? jsonAsStr(json2) : null;
    const name = bytes2 ?? NOTHING;
    out.addShort(0x20232323n, 4);
    const json3 = jsonGet(case_, letters("id"));
    const bytes3 = json3 !== null ? jsonAsStr(json3) : null;
    out.add(bytes3 ?? NOTHING);
    out.push(10);
    const null_: Json = { kind: JsonKind.Null };
    const options = jsonGet(case_, letters("languageOptions")) ?? null_;
    const dialect = caught(() => Dialect.new(stripPrefix(name, "markdown/") ?? name, options), ThrownVecU8);
    let dialect2: Dialect | null;
    try {
      if (dialect instanceof ThrownVecU8) throw dialect;
      dialect2 = dialect;
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      dialect2 = null;
    }
    const mdast = dialect2 !== null ? Mdast.parse(text, dialect2) : null;
    if (mdast !== null) pushTree(pinned(Document.new(mdast, text)), out);
    else out.addShort(0xa44455355464552n, 8);
  }
  return out.moved();
}
