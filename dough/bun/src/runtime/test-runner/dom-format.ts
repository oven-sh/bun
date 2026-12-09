"use on demand";
import { Buf, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isAsciiAlphanumeric, isText, lower, startsWithText } from "../../../rust/bytes.ts";
import { USIZE_MAX, caught, failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { u32OfFloat } from "../../../rust/formatting.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { inCase } from "../../../rust/texts.ts";
import { Vec, chunkByList, pinned } from "../../../rust/vec.ts";
import { ch, int, letters } from "dough";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { JsError, SetForScope, ThrownJsError } from "../../bun-core/global.ts";
import { containsChar, indexOfAny, strUtf8 } from "../../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../../bun-core/string/immutable/unicode.ts";
import { CoreString, encodedSliceCharAt, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { VecU8AsWrite, type Write } from "../../bun-core/util.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import { stringToJs } from "../../jsc/bun-string-jsc.ts";
import { type JscFormatter, ToSingleLineOfFormatter, tagGet } from "../../jsc/console-object.ts";
import { jsGlobalObjectClearExceptionExceptTermination, jsGlobalObjectThrowStackOverflow } from "../../jsc/jsglobal-object.ts";
import { PropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import { JSTYPE_Array, JSTYPE_CompiledObject, JSTYPE_FinalObject, JSTYPE_InternalFunction, JSTYPE_ProxyObject } from "../../jsc/jstype.ts";
import {
  jsValueAsNumber,
  jsValueGet2,
  jsValueGetIndex,
  jsValueIsCallable,
  jsValueIsIterable,
  jsValueIsObject,
  jsValueIsString,
  jsValueToBoolean,
  jsValueToBunString,
  jsValueTryForEach,
} from "../../jsc/jsvalue.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { JSPropertyIterator } from "../../model/jsc/js-property-iterator.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../../model/jsc/js-value.ts";
import { MAX_INDENT, type PrettyFormatFormatter, isUnquotableKey } from "./pretty-format.ts";
import { Format, formatIsPrettyFormat } from "./snapshot.ts";

abstract class Host {
  abstract print(a: Pinned<Buf>, b: JSValue, c: u32, d: u32): void;
  abstract checkLength(a: usize, b: usize): void;
}

class FormatterFormatterAsHost_4 extends Host {
  constructor(readonly it: Pinned<JscFormatter>) {
    super();
  }

  print(a: Pinned<Buf>, b: JSValue, c: u32, d: u32): void {
    formatterPrint(this.it, a, b, c, d);
  }

  checkLength(a: usize, b: usize): void {
    checkLength(this.it, a, b);
  }
}

class PrettyFormatFormatterAsHost_4 extends Host {
  constructor(readonly it: Pinned<PrettyFormatFormatter>) {
    super();
  }

  print(a: Pinned<Buf>, b: JSValue, c: u32, d: u32): void {
    this.it.print(a, b, c, d);
  }

  checkLength(a: usize, b: usize): void {
    this.it.hostCheckLength(a, b);
  }
}

/** Mirrors jest-matcher-utils' `stringify`. */
export function printInMessage(formatter: Pinned<JscFormatter>, writer: Write, value: JSValue): boolean {
  if (!isDom(value)) return false;
  const depth = formatter.depth;
  let maxDepth: u32 = 10;
  let maxWidth: u32 = 10;
  for (;;) {
    // A UTF-16 code unit is at most 3 bytes of UTF-8.
    const printer = pinned(
      new Printer(
        new FormatterFormatterAsHost_4(formatter),
        /* out */ new Buf(),
        /* min */ true,
        /* isInline */ false,
        /* keepsCarriageReturns */ true,
        /* shadowRoots */ false,
        maxDepth,
        maxWidth,
        /* giveUpAt */ maxDepth > 1 || maxWidth > 1 ? MAX_LENGTH * 3 : USIZE_MAX,
      ),
    );
    if (!printer.printDom(value, 0, depth)) return false;
    const out = printer.out;
    if (out.length >= MAX_LENGTH && elementLengthUtf8IntoUtf16(out.bytes()) >= MAX_LENGTH) {
      if (maxDepth > 1) {
        maxDepth = Math.trunc(maxDepth / 2);
        continue;
      }
      if (maxWidth > 1) {
        maxWidth = Math.trunc(maxWidth / 2);
        continue;
      }
    }
    formatter.addForNewLine(out.length);
    failureOf(() => writer.writeAll(out.bytes()), ThrownErrorError);
    return true;
  }
}

const MAX_LENGTH: usize = 10000;

export function printInSnapshot(formatter: Pinned<PrettyFormatFormatter>, writer: Write, value: JSValue): boolean {
  const format = formatter.snapshotFormat;
  // pretty-format lets an exception from a plugin's `test()` propagate. `isDom` swallows it.
  if (!(formatIsPrettyFormat(format) ? classify(value) !== null : isDom(value))) return false;
  const { indent, depth } = formatter;
  const printer = pinned(
    new Printer(
      new PrettyFormatFormatterAsHost_4(formatter),
      /* out */ new Buf(),
      /* min */ formatter.isInline,
      formatter.isInline,
      /* keepsCarriageReturns */ formatIsPrettyFormat(format),
      /* shadowRoots */ format === Format.Vitest,
      formatter.maxDepth,
      formatter.maxWidth,
      /* giveUpAt */ USIZE_MAX,
    ),
  );
  if (!printer.printDom(value, indent, depth)) return false;
  const out = printer.out;
  formatter.countCopied(out.length);
  const extraLineBreaks = indent === 0 && !formatIsPrettyFormat(format) && containsChar(out.bytes(), 10);
  if (extraLineBreaks) failureOf(() => writer.writeAll(letters("\n")), ThrownErrorError);
  failureOf(() => writer.writeAll(out.bytes()), ThrownErrorError);
  if (extraLineBreaks) failureOf(() => writer.writeAll(letters("\n")), ThrownErrorError);
  return true;
}

function checkLength(self: Pinned<JscFormatter>, printed: usize, copied: usize): void {
  "use inline";
}

function formatterPrint(self: Pinned<JscFormatter>, out: Pinned<Buf>, value: JSValue, indent: u32, depth: u32): void {
  const tag = tagGet(value);
  using made = SetForScope.new<Pinned<JscFormatter>, boolean>(self, this_ => new ToSingleLineOfFormatter(this_), true);
  made.target.format(tag, new VecU8AsWrite(out), value, false);
}

const enum DomKind {
  Element,
  Fragment,
  Text,
  Comment,
  List,
  NamedNodeMap,
  Record,
}
type Dom =
  | { readonly kind: DomKind.Element; readonly tagName: CoreString }
  | { readonly kind: DomKind.Fragment }
  | { readonly kind: DomKind.Text; readonly data: CoreString }
  | { readonly kind: DomKind.Comment; readonly data: CoreString }
  | { readonly kind: DomKind.List; readonly name: CoreString }
  | { readonly kind: DomKind.NamedNodeMap; readonly name: CoreString }
  | { readonly kind: DomKind.Record; readonly name: CoreString };

/** A value whose getters throw counts as non-DOM instead of failing the print. */
function isDom(value: JSValue): boolean {
  const dom = caught(() => classify(value), ThrownJsError);
  if (!(dom instanceof ThrownJsError)) return dom !== null;
  if (dom instanceof ThrownJsError && dom.error === JsError.Thrown && jsGlobalObjectClearExceptionExceptTermination()) return false;
  if (!(dom instanceof ThrownJsError)) unreachable();
  throw new ThrownJsError(dom.error);
}

function classify(value: JSValue): Dom | null {
  const jsType = value.jsType();
  if (!(jsType === JSTYPE_FinalObject || jsType === JSTYPE_CompiledObject || jsType === JSTYPE_ProxyObject || jsType === JSTYPE_Array))
    return null;
  // `get` skips `Object.prototype`, so a plain object returns here. An array gets the native `Array` constructor.
  const constructor_ = jsValueGet2(value, "constructor");
  if (constructor_ === null) return null;
  if (constructor_.jsType() === JSTYPE_InternalFunction) return null;
  const name = stringProperty(constructor_, "name") ?? CoreString.EMPTY();
  const nodeType2 = jsValueGet2(value, "nodeType");
  const nodeType = nodeType2 !== null && nodeType2.isNumber() ? jsValueAsNumber(nodeType2) : 0;
  if (nodeType === 1) {
    const tagName = stringProperty(value, "tagName");
    if (tagName === null) return null;
    const isElement = isElementName(utf8BytesSlice(name.toUtf8())) || tagName.indexOfAsciiChar(ch("-")) !== null || hasIsAttribute(value);
    return isElement ? { kind: DomKind.Element, tagName } : null;
  }
  if (nodeType === 3 && name.eqAscii(letters("Text"))) {
    const data = stringProperty(value, "data");
    return data !== null ? { kind: DomKind.Text, data } : null;
  }
  if (nodeType === 8 && name.eqAscii(letters("Comment"))) {
    const data = stringProperty(value, "data");
    return data !== null ? { kind: DomKind.Comment, data } : null;
  }
  if (nodeType === 11 && name.eqAscii(letters("DocumentFragment"))) return { kind: DomKind.Fragment };
  if (name.eqAscii(letters("NamedNodeMap"))) return { kind: DomKind.NamedNodeMap, name };
  // pretty-format has no DOMTokenList plugin and prints it as a plain object.
  if (name.eqAscii(letters("DOMStringMap")) || name.eqAscii(letters("DOMTokenList"))) return { kind: DomKind.Record, name };
  const isList = isListName(utf8BytesSlice(name.toUtf8()));
  return isList ? { kind: DomKind.List, name } : null;
}

function stringProperty(object: JSValue, name: string): CoreString | null {
  const value = jsValueGet2(object, name);
  if (value !== null && jsValueIsString(value)) return jsValueToBunString(value);
  return null;
}

function hasIsAttribute(value: JSValue): boolean {
  const hasAttribute = jsValueGet2(value, "hasAttribute");
  if (hasAttribute !== null && jsValueIsCallable(hasAttribute))
    return jsValueToBoolean(hasAttribute.withCall(value, [stringToJs(CoreString.staticString("is"))]));
  return false;
}

function isWord(bytes: Bytes): boolean {
  "use inline";
  return bytes.every(x => isAsciiAlphanumeric(x) || x === ch("_"));
}

/** `/^((HTML|SVG)\w*)?Element$/` */
function isElementName(name: Bytes): boolean {
  "use inline";
  const prefix = stripSuffix(name, "Element");
  return prefix !== null && (prefix.length === 0 || ((startsWithText(prefix, "HTML") || startsWithText(prefix, "SVG")) && isWord(prefix)));
}

/** `/^(HTML\w*Collection|NodeList)$/` */
function isListName(name: Bytes): boolean {
  if (isText(name, "NodeList")) return true;
  const rest = stripPrefix(name, "HTML");
  const bytes = rest !== null ? stripSuffix(rest, "Collection") : null;
  return bytes !== null && isWord(bytes);
}

/** Same order as `Array.prototype.sort()` with no comparator. */
function compareCodeUnits(a: CoreString, b: CoreString): int {
  const a2 = a.toEncodedSlice();
  const b2 = b.toEncodedSlice();
  const end = Math.min(a2.len, b2.len);
  let found: int | null = null;
  for (let i = 0; i < end; i++) {
    const order = orderOf(encodedSliceCharAt(a2, i), encodedSliceCharAt(b2, i));
    if (order !== 0) {
      found = order;
      break;
    }
  }
  return found ?? orderOf(a2.len, b2.len);
}

function lengthOf(list: JSValue): u32 {
  "use inline";
  const length = jsValueGet2(list, "length");
  return length !== null && length.isNumber() ? u32OfFloat(jsValueAsNumber(length)) : 0;
}

function forEachItem(list: JSValue, each: (a: JSValue) => void): void {
  if (!jsValueIsObject(list)) return;
  if (jsValueIsIterable(list)) {
    jsValueTryForEach(list, each);
    return;
  }
  const end = lengthOf(list);
  for (let i = 0; i < end; i++) {
    const index = jsValueGetIndex(list, i);
    if (index.isUndefined()) break;
    each(index);
  }
}

const enum PrintedKind {
  String,
  Other,
}
type Printed =
  { readonly kind: PrintedKind.String; readonly value: CoreString } | { readonly kind: PrintedKind.Other; readonly value: Pinned<Buf> };

function sortEntries(entries: Pinned<Vec<[CoreString, Printed]>>): void {
  sortSliceBy<[CoreString, Printed]>(entries.all(), (a, b) => compareCodeUnits(a[0], b[0]));
}

class Printer implements Value {
  constructor(
    readonly host: Host,
    readonly out: Inline<Pinned<Buf>>,
    /** pretty-format's `min` option. */
    readonly min: boolean,
    /** See `pretty_format::Formatter.isInline`. */
    readonly isInline: boolean,
    /** False only for Bun's own snapshot format. `print_snapshot` normalizes Jest and Vitest snapshots as a whole. */
    readonly keepsCarriageReturns: boolean,
    readonly shadowRoots: boolean,
    readonly maxDepth: u32,
    readonly maxWidth: u32,
    /** Stop printing once `out` has this many bytes: the caller will discard it and retry. */
    readonly giveUpAt: usize,
  ) {}

  printDom(this: Pinned<Printer>, value: JSValue, indent: u32, depth: u32): boolean {
    if (indent > MAX_INDENT || !isSafeToRecurse(init())) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    if (this.out.length >= this.giveUpAt) return true;
    this.host.checkLength(this.out.length, 0);
    const dom = classify(value);
    if (dom === null) return false;
    switch (dom.kind) {
      case DomKind.Text:
        this.writeText(dom.data);
        break;
      case DomKind.Comment: {
        const data = dom.data;
        this.out.addShort(0x2d2d213cn, 4);
        this.writeText(data);
        this.out.addShort(0x3e2d2dn, 3);
        break;
      }
      case DomKind.Element: {
        const utf82 = dom.tagName.toUtf8();
        const text = strUtf8(utf8BytesSlice(utf82));
        const tag = text !== null ? pinned(Buf.ofText(inCase(text, false))) : pinned(mappedBytes(utf8BytesSlice(utf82), lower));
        this.printElement(value, tag.bytes(), true, indent, depth);
        break;
      }
      case DomKind.Fragment:
        this.printElement(value, letters("DocumentFragment"), false, indent, depth);
        break;
      case DomKind.List:
        if (this.openCollection(dom.name, ch("["), depth, false)) {
          this.printItems(value, indent, (depth + 1) >>> 0);
          this.out.push(ch("]"));
        }
        break;
      case DomKind.NamedNodeMap:
        if (this.openCollection(dom.name, ch("{"), depth, false)) {
          const attributes = pinned(this.readAttributes(value, (indent + 1) >>> 0, (depth + 1) >>> 0, !this.isInline));
          this.printEntries(attributes, indent);
          this.out.push(ch("}"));
        }
        break;
      case DomKind.Record: {
        const name = dom.name;
        // Under `min`, Vitest only drops the names its DOMCollection plugin prints. DOMTokenList isn't one.
        const keepsName = this.isInline && name.eqAscii(letters("DOMTokenList"));
        if (this.openCollection(name, ch("{"), depth, keepsName)) {
          const properties = pinned(this.readProperties(value, (indent + 1) >>> 0, (depth + 1) >>> 0));
          this.printEntries(properties, indent);
          this.out.push(ch("}"));
        }
        break;
      }
    }
    return true;
  }

  printValue(this: Pinned<Printer>, value: JSValue, indent: u32, depth: u32): void {
    if (jsValueIsString(value)) this.writeQuoted(jsValueToBunString(value));
    else if (!this.printDom(value, indent, depth)) this.host.print(this.out, value, indent, depth);
  }

  printElement(this: Pinned<Printer>, node: JSValue, tag: Bytes, hasAttributes: boolean, indent: u32, depth: u32): void {
    this.out.push(ch("<"));
    this.out.add(tag);
    if (depth >= this.maxDepth) {
      this.out.addShort(0x3e2f20a680e220n, 7);
      return;
    }
    const depth2 = (depth + 1) >>> 0;
    const attributes2 = hasAttributes ? jsValueGet2(node, "attributes") : null;
    const attributes =
      attributes2 !== null
        ? pinned(this.readAttributes(attributes2, (indent + 2) >>> 0, depth2, true))
        : pinned(new Vec<[CoreString, Printed]>());
    for (const sameName of chunkByList(attributes.all(), (a, b) => a[0].eql(b[0]))) {
      for (const [name] of sameName) {
        this.itemLine((indent + 1) >>> 0);
        this.out.add(utf8BytesSlice(name.toUtf8()));
        this.out.push(ch("="));
        const x = sameName[sameName.length - 1][1];
        if (x.kind === PrintedKind.String) {
          this.writeQuoted(x.value);
        } else {
          const value = x.value;
          const multiline = containsChar(value.bytes(), 10);
          this.out.push(ch("{"));
          if (multiline) this.line((indent + 2) >>> 0);
          this.out.add(value.bytes());
          if (multiline) this.line((indent + 1) >>> 0);
          this.out.push(ch("}"));
        }
      }
    }
    if (attributes.length !== 0) this.line(indent);
    const endOfOpenTag = this.out.length;
    this.out.push(ch(">"));
    if (this.shadowRoots && hasAttributes) this.printShadowRoot(node, (indent + 1) >>> 0, depth2);
    const jsValue = jsValueGet2(node, "childNodes");
    let children: JSValue | null = jsValue !== null && jsValueIsObject(jsValue) ? jsValue : null;
    if (children === null) {
      const jsValue = jsValueGet2(node, "children");
      children = jsValue !== null && jsValueIsObject(jsValue) ? jsValue : null;
    }
    if (children !== null) {
      const end = lengthOf(children);
      for (let i = 0; i < end; i++) {
        const child = jsValueGetIndex(children, i);
        if (child.isUndefined() || this.out.length >= this.giveUpAt) break;
        this.line((indent + 1) >>> 0);
        if (jsValueIsString(child)) this.writeText(jsValueToBunString(child));
        else this.printValue(child, (indent + 1) >>> 0, depth2);
      }
    }
    if (this.out.length === endOfOpenTag + 1) {
      this.out.truncate(endOfOpenTag);
      if (attributes.length === 0 || this.min) this.out.push(ch(" "));
      this.out.addShort(0x3e2fn, 2);
    } else {
      this.line(indent);
      this.out.addShort(0x2f3cn, 2);
      this.out.add(tag);
      this.out.push(ch(">"));
    }
  }

  printShadowRoot(this: Pinned<Printer>, host: JSValue, indent: u32, depth: u32): void {
    const shadowRoot = jsValueGet2(host, "shadowRoot");
    if (!(shadowRoot !== null && jsValueIsObject(shadowRoot))) return;
    const children = jsValueGet2(shadowRoot, "children");
    if (!(children !== null && jsValueIsObject(children))) return;
    const end = lengthOf(children);
    for (let i = 0; i < end; i++) {
      if (i === 0) {
        this.line(indent);
        this.out.addText("#shadow-root");
      }
      this.line((indent + 1) >>> 0);
      const child = jsValueGetIndex(children, i);
      this.printValue(child, (indent + 1) >>> 0, depth);
    }
  }

  openCollection(this: Pinned<Printer>, name: CoreString, bracket: u8, depth: u32, keepsName: boolean): boolean {
    const name2 = name.toUtf8();
    if (depth >= this.maxDepth) {
      this.out.push(ch("["));
      this.out.add(utf8BytesSlice(name2));
      this.out.push(ch("]"));
      return false;
    }
    if (!this.min || keepsName) {
      this.out.add(utf8BytesSlice(name2));
      this.out.push(ch(" "));
    }
    this.out.push(bracket);
    return true;
  }

  printItems(this: Pinned<Printer>, list: JSValue, indent: u32, depth: u32): void {
    let count: u32 = 0;
    forEachItem(list, item => {
      if (count <= this.maxWidth) {
        this.separate(count === 0, (indent + 1) >>> 0);
        if (count === this.maxWidth) this.out.addShort(0xa680e2n, 3);
        else this.printValue(item, (indent + 1) >>> 0, depth);
      }
      count = saturatingAddU32(count, 1);
    });
    if (this.isInline && count > this.maxWidth) this.writeCount((count - this.maxWidth) >>> 0);
    if (count > 0) this.close(indent);
  }

  writeCount(this: Pinned<Printer>, count: u32): void {
    "use inline";
    const out = this.out;
    out.push(40);
    out.addDigits(count);
    out.push(41);
  }

  printEntries(this: Pinned<Printer>, entries: Pinned<Vec<[CoreString, Printed]>>, indent: u32): void {
    const all = chunkByList(entries.all(), (a, b) => a[0].eql(b[0]));
    for (let i = 0; i < all.length; i++) {
      const sameKey = all[i];
      this.separate(i === 0, (indent + 1) >>> 0);
      if (this.isInline && i === this.maxWidth) {
        this.out.addShort(0xa680e2n, 3);
        this.writeCount((chunkByList(entries.all(), (a, b) => a[0].eql(b[0])).length - i) >>> 0);
        break;
      }
      const key = sameKey[0][0].toUtf8();
      if (this.isInline && isUnquotableKey(utf8BytesSlice(key))) this.out.add(utf8BytesSlice(key));
      else this.writeQuoted(sameKey[0][0]);
      this.out.addShort(0x203an, 2);
      const x = sameKey[sameKey.length - 1][1];
      if (x.kind === PrintedKind.String) {
        this.writeQuoted(x.value);
      } else {
        const value = x.value;
        this.out.add(value.bytes());
      }
    }
    if (entries.length !== 0) this.close(indent);
  }

  readAttributes(this: Pinned<Printer>, attributes: JSValue, indent: u32, depth: u32, isSorted: boolean): Vec<[CoreString, Printed]> {
    const entries = pinned(new Vec<[CoreString, Printed]>());
    forEachItem(attributes, attribute => {
      if (jsValueIsObject(attribute)) {
        const name = jsValueGet2(attribute, "name") ?? JSVALUE_UNDEFINED;
        const name2 = jsValueToBunString(name);
        entries.push([name2, this.capture(jsValueGet2(attribute, "value") ?? JSVALUE_UNDEFINED, indent, depth)]);
      }
    });
    if (isSorted) sortEntries(entries);
    return entries.moved();
  }

  readProperties(this: Pinned<Printer>, object: JSValue, indent: u32, depth: u32): Vec<[CoreString, Printed]> {
    const entries = pinned(new Vec<[CoreString, Printed]>());
    const cell = object.getObject();
    if (cell === null) return entries.moved();
    const properties = pinned(JSPropertyIterator.initPropertyIteratorOptions(cell, new PropertyIteratorOptions(false, true)));
    for (let item = properties.next(); item !== null; item = properties.next()) {
      const [key, value] = item;
      entries.push([key.clone(), this.capture(value, indent, depth)]);
    }
    if (!this.isInline) sortEntries(entries);
    return entries.moved();
  }

  capture(this: Pinned<Printer>, value: JSValue, indent: u32, depth: u32): Printed {
    if (jsValueIsString(value)) return { kind: PrintedKind.String, value: jsValueToBunString(value) };
    const start = this.out.length;
    this.printValue(value, indent, depth);
    this.host.checkLength(start, this.out.length - start);
    return { kind: PrintedKind.Other, value: this.out.splitOff(start) };
  }

  /** pretty-format's `spacingOuter + indentation`. */
  line(this: Pinned<Printer>, indent: u32): void {
    "use inline";
    if (this.isInline) {
      this.out.push(ch(" "));
      return;
    }
    if (!this.min) {
      this.out.push(10);
      this.out.resize(this.out.length + indent * 2, ch(" "));
    }
  }

  /** pretty-format's `spacingInner + indentation`. */
  itemLine(this: Pinned<Printer>, indent: u32): void {
    if (this.min) {
      this.out.push(ch(" "));
      return;
    }
    this.line(indent);
  }

  separate(this: Pinned<Printer>, isFirst: boolean, indent: u32): void {
    if (isFirst) {
      this.line(indent);
      return;
    }
    this.out.push(ch(","));
    this.itemLine(indent);
  }

  close(this: Pinned<Printer>, indent: u32): void {
    if (!this.min) this.out.push(ch(","));
    this.line(indent);
  }

  writeText(this: Pinned<Printer>, text: CoreString): void {
    "use inline";
    this.writeReplacing(text, this.keepsCarriageReturns ? letters("<>") : letters("<>\r"));
  }

  /** pretty-format's `escapeString` is on in a message (`min`) and off in a snapshot. */
  writeQuoted(this: Pinned<Printer>, text: CoreString): void {
    if (this.isInline) {
      this.out.push(ch("'"));
      this.out.add(utf8BytesSlice(text.toUtf8()));
      this.out.push(ch("'"));
      return;
    }
    this.out.push(ch('"'));
    this.writeReplacing(text, this.min ? letters('"\\') : this.keepsCarriageReturns ? NOTHING : letters("\r"));
    this.out.push(ch('"'));
  }

  writeReplacing(this: Pinned<Printer>, text: CoreString, special: Bytes): void {
    const utf82 = text.toUtf8();
    let rest = utf8BytesSlice(utf82);
    for (;;) {
      const i = indexOfAny(rest, special);
      if (i === null) break;
      this.out.add(rest.subarray(0, i));
      let replacement: Bytes;
      let replaced: usize;
      switch (rest[i]) {
        case ch("<"):
          replacement = letters("&lt;");
          replaced = 1;
          break;
        case ch(">"):
          replacement = letters("&gt;");
          replaced = 1;
          break;
        case ch('"'):
          replacement = letters('\\"');
          replaced = 1;
          break;
        case ch("\\"):
          replacement = letters("\\\\");
          replaced = 1;
          break;
        default: {
          // CRLF and CR become LF, like jest-snapshot's `normalizeNewlines`.
          const at = i + 1;
          replacement = letters("\n");
          replaced = at < rest.length && rest[at] === 10 ? 2 : 1;
        }
      }
      this.out.add(replacement);
      rest = rest.subarray(i + replaced);
    }
    this.out.add(rest);
  }
}
