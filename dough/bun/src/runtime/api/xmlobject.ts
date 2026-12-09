"use on demand";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { Ref, failureOf } from "../../../rust/core.ts";
import { Formatter, displayed, formatted, u32OfFloat } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { storedAll } from "../../../rust/pointers.ts";
import { Pieces } from "../../../rust/texts.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters, load16, rawEquals, store16 } from "dough";
import { Log, Source } from "../../ast/index.ts";
import { JsError, ThrownJsError, xmlParseInc } from "../../bun-core/global.ts";
import { u16GetSupplementary, u16IsLead, u16IsTrail } from "../../bun-core/index.ts";
import { allocateLatin1IntoUtf8 } from "../../bun-core/string/immutable/unicode.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { type AutoHashContext, HashMap, OfAutoHashContext8 } from "../../collections/zig-hash-map.ts";
import { exprExprJscToJs, viaToJSError } from "../../js-parser-jsc/expr-jsc.ts";
import { type StringOrJsBytes, StringOrJsBytesKind } from "../../jsc/bindgen.ts";
import {
  jsGlobalObjectCreateSyntaxErrorInstance,
  jsGlobalObjectThrow,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowStackOverflow,
  jsGlobalObjectThrowValue,
} from "../../jsc/jsglobal-object.ts";
import { JSPropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import {
  jsValueArrayIterator,
  jsValueAsNumber,
  jsValueGet2,
  jsValueGetBooleanStrict,
  jsValueGetOwn,
  jsValueIsArray,
  jsValueIsBigInt,
  jsValueIsCallable,
  jsValueIsDate,
  jsValueIsFunction,
  jsValueIsObject,
  jsValueIsString,
  jsValueIsSymbol,
  jsValueToBunString,
  jsValueToObject,
  jsValueUnwrapBoxedPrimitive,
} from "../../jsc/jsvalue.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { cloneUtf8 } from "../../model/core/string.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { JSPropertyIterator } from "../../model/jsc/js-property-iterator.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../../model/jsc/js-value.ts";
import {
  stringBuilderAppendLatin1,
  stringBuilderAppendLchar,
  stringBuilderAppendString,
  stringBuilderAppendUchar,
  stringBuilderInit,
  stringBuilderToString,
} from "../../model/jsc/string-builder.ts";
import { ErrorKind, ThrownParsersErrorError } from "../../parsers/error.ts";
import { InputEncoding, Options, isNameChar, isNameStartChar, isXmlChar, xmlParse, xmlParseUtf16 } from "../../parsers/xml.ts";
import { withTextFormatSource } from "../index.ts";

export function parse(input: StringOrJsBytes, options: JSValue): JSValue {
  // A function here is reserved for a reviver; reject it rather than read
  // it as an options object with no keys.
  let compact: boolean;
  if (options.isUndefinedOrNull()) compact = true;
  else if (jsValueIsObject(options) && !jsValueIsCallable(options)) compact = jsValueGetBooleanStrict(options, "compact") ?? true;
  else throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("XML.parse options must be an object"));
  const compact2 = compact;
  // Bytes (TypedArray, ArrayBuffer, DataView, Blob) go through BOM /
  // UTF-16 / declared-encoding detection. A string is already-decoded text
  // whose encoding declaration must not be acted upon: a Latin-1 string is
  // parsed byte-per-character as is, a UTF-16 one by its code units.
  const copy_ = pinned(new Buf());
  let utf16: Lasting<u16[]> | null = null as Lasting<u16[]> | null;
  let text: CoreString;
  let bytes: Bytes;
  let encoding: InputEncoding;
  if (input.kind === StringOrJsBytesKind.Bytes) {
    const inputBytes = input.value;
    // The parser reads a byte more than once, and the result's strings are made from the input.
    const inputBytesBytes = inputBytes.getOrCopyIfShared(copy_);
    bytes = inputBytesBytes;
    encoding = InputEncoding.Bytes;
  } else {
    text = input.value;
    if (text.is8bit()) {
      bytes = text.latin1();
      encoding = InputEncoding.Latin1;
    } else {
      const units = text.utf16();
      utf16 = units;
      bytes = storedAll(units, 2, (bytes2, to, at) => {
        store16(to, at, load16(to, at) | bytes2);
      });
      encoding = InputEncoding.Text;
    }
  }
  const encoding2 = encoding;
  return withTextFormatSource(bytes, letters("input.xml"), (log, source) => {
    xmlParseInc();
    const options = new Options(compact2, encoding2);
    const units = utf16;
    const expr = units !== null ? xmlParseUtf16(source, units, log, options) : xmlParse(source, log, options);
    let root = expr;
    let utf82: Pinned<Buf>;
    let utf8Source: Pinned<Source>;
    if (root instanceof ThrownParsersErrorError && root.error.kind === ErrorKind.NeedsWiderEncoding) {
      // A character reference the Latin-1 result cannot hold: once
      // more, over the same text as UTF-8.
      utf82 = allocateLatin1IntoUtf8(cowDeref_U8s(source.contents));
      utf8Source = Source.initPathString(letters("input.xml"), utf82.bytes());
      log.become(Log.init());
      const options = new Options(compact2, InputEncoding.Text);
      root = xmlParse(utf8Source, log, options);
    }
    if (root instanceof ThrownParsersErrorError) {
      if (root instanceof ThrownParsersErrorError && root.error.kind === ErrorKind.StackOverflow)
        throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
      if (root instanceof ThrownParsersErrorError && root.error.kind === ErrorKind.Alloc) throw new ThrownJsError(JsError.OutOfMemory);
      if (log.msgs.length > 0) {
        const firstMsg = log.msgs.room[0];
        throw new ThrownJsError(
          jsGlobalObjectThrowValue(jsGlobalObjectCreateSyntaxErrorInstance(`XML Parse error: ${asUtf8(cowDeref_U8s(firstMsg.data.text))}`)),
        );
      }
      throw new ThrownJsError(jsGlobalObjectThrowValue(jsGlobalObjectCreateSyntaxErrorInstance("XML Parse error: Unable to parse XML")));
    }
    const root3 = root;
    return viaToJSError(() => exprExprJscToJs(root3));
  });
}

export function stringify(value: JSValue, replacer: JSValue, space: JSValue): JSValue {
  if (skipped(value)) return JSVALUE_UNDEFINED;
  if (!replacer.isUndefinedOrNull()) throw new ThrownJsError(jsGlobalObjectThrow("XML.stringify does not support the replacer argument"));
  const root = jsValueUnwrapBoxedPrimitive(value);
  if (!jsValueIsObject(root) || jsValueIsArray(root)) {
    throw new ThrownJsError(
      jsGlobalObjectThrow(
        "XML.stringify expects an object: a { name, attributes, children } node or an object with a single root element key",
      ),
    );
  }
  const stringifier = pinned(
    new Stringifier(init(), stringBuilderInit(), /* indent */ 0, spaceInit(space), /* visiting */ HashMap.default2(OfAutoHashContext8)),
  );
  let result: true | ThrownXmlObjectStringifyError;
  if (isNode(root)) {
    const name = jsValueGet2(root, "name");
    const result2 = failureOf(() => stringifier.stringifyNode(root, name), ThrownXmlObjectStringifyError);
    result = result2;
  } else {
    const result2 = failureOf(() => stringifier.stringifyCompactDocument(root), ThrownXmlObjectStringifyError);
    result = result2;
  }
  if (result instanceof ThrownXmlObjectStringifyError) {
    const err = result.error;
    if (err.kind === StringifyErrorKind.Js) {
      const jsErr = err.value;
      throw new ThrownJsError(jsErr);
    }
    throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
  }
  const ref = new Ref<Pieces>(stringifier.builder);
  try {
    return stringBuilderToString(ref);
  } finally {
    stringifier.builder = ref.value;
  }
}

/**
 * A top-level value is taken as a `{ name, attributes, children }` node
 * (rather than a compact document) when it has a string `name` and a
 * `children` or `attributes` property; their types are checked when the node
 * is written.
 */
function isNode(value: JSValue): boolean {
  if (!jsValueIsObject(value) || jsValueIsArray(value)) return false;
  const name = jsValueGet2(value, "name");
  if (name === null) return false;
  if (!jsValueIsString(name)) return false;
  for (const key of ["children", "attributes"] as const) {
    // `get` (which walks the prototype chain, so accessors count) maps
    // an undefined value to None; an own property that holds undefined
    // still marks the shape.
    if (jsValueGet2(value, key) !== null || jsValueGetOwn(value, CoreString.static(bytesOf(key))) !== null) return true;
  }
  return false;
}

const enum StringifyErrorKind {
  Js,
  StackOverflow,
}
type StringifyError =
  { readonly kind: StringifyErrorKind.Js; readonly value: JsError } | { readonly kind: StringifyErrorKind.StackOverflow };

function stringifyErrorFrom(e: JsError): StringifyError {
  return { kind: StringifyErrorKind.Js, value: e };
}

const enum SpaceKind {
  Minified,
  Number,
  Str,
}
type Space =
  | { readonly kind: SpaceKind.Minified }
  | { readonly kind: SpaceKind.Number; readonly value: u32 }
  | { readonly kind: SpaceKind.Str; readonly value: CoreString };

/** Same interpretation as `JSON.stringify`'s `space`. */
function spaceInit(spaceValue: JSValue): Space {
  const space = jsValueUnwrapBoxedPrimitive(spaceValue);
  if (space.isNumber()) {
    const n = jsValueAsNumber(space);
    if (!rawEquals(n, n) || n < 1) return { kind: SpaceKind.Minified };
    return { kind: SpaceKind.Number, value: n > 10 ? 10 : u32OfFloat(n) };
  }
  if (jsValueIsString(space)) {
    const str = jsValueToBunString(space);
    if (str.getLength() === 0) return { kind: SpaceKind.Minified };
    return { kind: SpaceKind.Str, value: str };
  }
  return { kind: SpaceKind.Minified };
}

function spaceIsPretty(self: Space): boolean {
  return self.kind !== SpaceKind.Minified;
}

/** How a JS value is written as element content or an attribute value. */
const enum ScalarKind {
  /** Nothing to write (undefined, function, symbol). */
  Skip,
  /** An empty element / absent text (null). */
  Empty,
  Text,
}
type Scalar =
  { readonly kind: ScalarKind.Skip } | { readonly kind: ScalarKind.Empty } | { readonly kind: ScalarKind.Text; readonly value: CoreString };

class Stringifier implements Value {
  constructor(
    readonly stackCheck: StackCheck,
    public builder: Pieces,
    public indent: usize,
    readonly space: Space,
    readonly visiting: Inline<Pinned<HashMap<JSValue, true, AutoHashContext, typeof OfAutoHashContext8>>>,
  ) {}

  markVisiting(this: Pinned<Stringifier>, value: JSValue): void {
    "use inline";
    const wasPresent = this.visiting.getOrPutTrue(value).foundExisting;
    if (wasPresent)
      throw new ThrownXmlObjectStringifyError(stringifyErrorFrom(jsGlobalObjectThrow("Converting circular structure to XML")));
  }

  /**
   * `{ name, attributes, children }` → `<name ...>children</name>`;
   * `name` is the node's already-fetched `name` property.
   */
  stringifyNode(this: Pinned<Stringifier>, node: JSValue, name: JSValue | null): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownXmlObjectStringifyError({ kind: StringifyErrorKind.StackOverflow });
    this.markVisiting(node);
    const result = failureOf(() => this.stringifyNodeInner(node, name), ThrownXmlObjectStringifyError);
    this.visiting.remove_2(node);
    if (result instanceof ThrownXmlObjectStringifyError) throw result;
  }

  stringifyNodeInner(this: Pinned<Stringifier>, node: JSValue, name: JSValue | null): void {
    if (!(name !== null && jsValueIsString(name))) {
      throw new ThrownXmlObjectStringifyError(
        stringifyErrorFrom(
          jsGlobalObjectThrow(
            "XML.stringify: element children must be strings, { name, attributes, children } elements, { comment } or { target, data }",
          ),
        ),
      );
    }
    const name2 = viaJsError(() => jsValueToBunString(name));
    this.checkName(name2, "element");
    this.builder = stringBuilderAppendLchar(this.builder, ch("<"));
    this.builder = stringBuilderAppendString(this.builder, name2);
    const via$xmlObjectStringifyErrorFrom$ThrownJsError2: JSValue | null = viaJsError(() => jsValueGet2(node, "attributes"));
    if (via$xmlObjectStringifyErrorFrom$ThrownJsError2 !== null) {
      const attributes = via$xmlObjectStringifyErrorFrom$ThrownJsError2;
      if (!attributes.isNull()) {
        if (!jsValueIsObject(attributes) || jsValueIsArray(attributes))
          throw new ThrownXmlObjectStringifyError(
            stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify: a node's attributes must be an object")),
          );
        const iter: Pinned<JSPropertyIterator> = viaJsError(() =>
          JSPropertyIterator.init(
            viaJsError(() => jsValueToObject(attributes)),
            iterOptions(),
          ),
        );
        for (;;) {
          const via$xmlObjectStringifyErrorFrom$ThrownJsError2: [CoreString, JSValue] | null = viaJsError(() => iter.next());
          if (via$xmlObjectStringifyErrorFrom$ThrownJsError2 === null) break;
          const attrName = via$xmlObjectStringifyErrorFrom$ThrownJsError2[0];
          const propValue = via$xmlObjectStringifyErrorFrom$ThrownJsError2[1];
          const scalar = this.scalar(propValue, "an attribute value");
          if (!(scalar.kind === ScalarKind.Skip || scalar.kind === ScalarKind.Empty)) {
            const text = scalar.value;
            this.appendAttribute(attrName, text);
          }
        }
      }
    }
    const via$xmlObjectStringifyErrorFrom$ThrownJsError3: JSValue | null = viaJsError(() => jsValueGet2(node, "children"));
    let children: JSValue | null;
    done: {
      if (via$xmlObjectStringifyErrorFrom$ThrownJsError3 !== null) {
        const children2 = via$xmlObjectStringifyErrorFrom$ThrownJsError3;
        if (jsValueIsArray(children2)) {
          children = children2;
          break done;
        }
      }
      done2: {
        if (via$xmlObjectStringifyErrorFrom$ThrownJsError3 !== null) {
          const children2 = via$xmlObjectStringifyErrorFrom$ThrownJsError3;
          if (children2.isNull()) {
            children = null;
            break done2;
          }
        }
        if (via$xmlObjectStringifyErrorFrom$ThrownJsError3 !== null)
          throw new ThrownXmlObjectStringifyError(
            stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify: a node's children must be an array")),
          );
        children = null;
      }
    }
    if (children === null) {
      const ref = new Ref<Pieces>(this.builder);
      ref.value = stringBuilderAppendLatin1(ref.value, letters("/>"));
      this.builder = ref.value;
      return;
    }
    const children2 = children;
    // Element-only content is indented when pretty-printing; any text
    // child makes the content inline so character data is kept exactly.
    let count: usize = 0;
    let hasText: boolean = false;
    const iter = viaJsError(() => jsValueArrayIterator(children2));
    for (;;) {
      const via$xmlObjectStringifyErrorFrom$ThrownJsError2: JSValue | null = viaJsError(() => iter.next());
      if (via$xmlObjectStringifyErrorFrom$ThrownJsError2 === null) break;
      const child = via$xmlObjectStringifyErrorFrom$ThrownJsError2;
      const child2 = viaJsError(() => jsValueUnwrapBoxedPrimitive(child));
      if (child2.isNull() || skipped(child2)) continue;
      count++;
      if (!jsValueIsObject(child2) || jsValueIsArray(child2) || jsValueIsDate(child2)) hasText = true;
    }
    if (count === 0) {
      const ref = new Ref<Pieces>(this.builder);
      ref.value = stringBuilderAppendLatin1(ref.value, letters("/>"));
      this.builder = ref.value;
      return;
    }
    const ref = new Ref<Pieces>(this.builder);
    ref.value = stringBuilderAppendLchar(ref.value, ch(">"));
    this.builder = ref.value;
    const pretty = spaceIsPretty(this.space) && !hasText;
    if (pretty) this.indent++;
    const iter2 = viaJsError(() => jsValueArrayIterator(children2));
    for (;;) {
      const via$xmlObjectStringifyErrorFrom$ThrownJsError2: JSValue | null = viaJsError(() => iter2.next());
      if (via$xmlObjectStringifyErrorFrom$ThrownJsError2 === null) break;
      const child = via$xmlObjectStringifyErrorFrom$ThrownJsError2;
      const child2 = viaJsError(() => jsValueUnwrapBoxedPrimitive(child));
      if (child2.isNull() || skipped(child2)) continue;
      if (pretty) this.newline();
      if (jsValueIsObject(child2) && !jsValueIsArray(child2) && !jsValueIsDate(child2)) {
        // Inside `children` there is no compact/node ambiguity: any
        // object is an element (`name`), a comment (`comment`) or a
        // processing instruction (`target`).
        const name = viaJsError(() => jsValueGet2(child2, "name"));
        if (name === null && this.stringifyMarkup(child2)) continue;
        this.stringifyNode(child2, name);
      } else {
        if (jsValueIsArray(child2))
          throw new ThrownXmlObjectStringifyError(
            stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify: a node's children cannot contain arrays")),
          );
        const scalar = this.scalar(child2, "a text child");
        if (!(scalar.kind === ScalarKind.Skip || scalar.kind === ScalarKind.Empty)) {
          const text = scalar.value;
          this.appendText(text);
        }
      }
    }
    if (pretty) {
      this.indent--;
      this.newline();
    }
    this.appendEndTag(name2);
  }

  /**
   * `{ comment }` → `<!--comment-->`, `{ target, data }` → `<?target data?>`;
   * `false` if `child` is neither.
   */
  stringifyMarkup(this: Pinned<Stringifier>, child: JSValue): boolean {
    const via$xmlObjectStringifyErrorFrom$ThrownJsError2: JSValue | null = viaJsError(() => jsValueGet2(child, "comment"));
    if (via$xmlObjectStringifyErrorFrom$ThrownJsError2 !== null) {
      const comment = via$xmlObjectStringifyErrorFrom$ThrownJsError2;
      const via$xmlObjectStringifyErrorFrom$ThrownJsError3: JSValue | null = viaJsError(() => jsValueGet2(child, "target"));
      if (via$xmlObjectStringifyErrorFrom$ThrownJsError3 !== null)
        throw new ThrownXmlObjectStringifyError(
          stringifyErrorFrom(
            jsGlobalObjectThrow(
              "XML.stringify: a child with both 'comment' and 'target' is neither a comment nor a processing instruction",
            ),
          ),
        );
      if (!jsValueIsString(comment))
        throw new ThrownXmlObjectStringifyError(
          stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify: a comment node's 'comment' must be a string")),
        );
      const text = viaJsError(() => jsValueToBunString(comment));
      const len = text.getLength();
      let i: usize = 0;
      let prevDash: boolean = false;
      while (i < len) {
        const [cp, w]: [u32, usize] = codePointAt(text, i);
        i += w;
        if (!isXmlChar(cp)) {
          const how = Formatter.with(1761607712, 4, null);
          throw new ThrownXmlObjectStringifyError(
            stringifyErrorFrom(
              jsGlobalObjectThrow(`XML.stringify: XML cannot represent the character U+${how.number(cp.toString(16).toUpperCase(), "0x")}`),
            ),
          );
        }
        if (cp === 45 && (prevDash || i === len))
          throw new ThrownXmlObjectStringifyError(
            stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify: a comment cannot contain '--' or end with '-'")),
          );
        prevDash = cp === 45;
      }
      const ref = new Ref<Pieces>(this.builder);
      ref.value = stringBuilderAppendLatin1(ref.value, letters("<!--"));
      this.builder = ref.value;
      const ref2 = new Ref<Pieces>(this.builder);
      ref2.value = stringBuilderAppendString(ref2.value, text);
      this.builder = ref2.value;
      const ref3 = new Ref<Pieces>(this.builder);
      ref3.value = stringBuilderAppendLatin1(ref3.value, letters("-->"));
      this.builder = ref3.value;
      return true;
    }
    const via$xmlObjectStringifyErrorFrom$ThrownJsError3: JSValue | null = viaJsError(() => jsValueGet2(child, "target"));
    if (via$xmlObjectStringifyErrorFrom$ThrownJsError3 !== null) {
      const target = via$xmlObjectStringifyErrorFrom$ThrownJsError3;
      if (!jsValueIsString(target))
        throw new ThrownXmlObjectStringifyError(
          stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify: a processing instruction's 'target' must be a string")),
        );
      const text = viaJsError(() => jsValueToBunString(target));
      this.checkName(text, "processing instruction target");
      if (text.getLength() === 3) {
        const lower = (i: usize): u16 => text.charAt(i) | 32;
        if (lower(0) === 120 && lower(1) === 109 && lower(2) === 108)
          throw new ThrownXmlObjectStringifyError(
            stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify: 'xml' is reserved and cannot be a processing instruction target")),
          );
      }
      const ref = new Ref<Pieces>(this.builder);
      ref.value = stringBuilderAppendLatin1(ref.value, letters("<?"));
      this.builder = ref.value;
      const ref2 = new Ref<Pieces>(this.builder);
      ref2.value = stringBuilderAppendString(ref2.value, text);
      this.builder = ref2.value;
      const via$xmlObjectStringifyErrorFrom$ThrownJsError2: JSValue | null = viaJsError(() => jsValueGet2(child, "data"));
      if (via$xmlObjectStringifyErrorFrom$ThrownJsError2 !== null) {
        done3: {
          if (via$xmlObjectStringifyErrorFrom$ThrownJsError2 !== null) {
            const data = via$xmlObjectStringifyErrorFrom$ThrownJsError2;
            if (data.isNull()) break done3;
          }
          done4: {
            if (via$xmlObjectStringifyErrorFrom$ThrownJsError2 !== null) {
              const data = via$xmlObjectStringifyErrorFrom$ThrownJsError2;
              if (jsValueIsString(data)) {
                const data2 = viaJsError(() => jsValueToBunString(data));
                const len = data2.getLength();
                if (len > 0) {
                  let i: usize = 0;
                  let prevQ: boolean = false;
                  while (i < len) {
                    const [cp, w]: [u32, usize] = codePointAt(data2, i);
                    i += w;
                    if (!isXmlChar(cp)) {
                      const how = Formatter.with(1761607712, 4, null);
                      throw new ThrownXmlObjectStringifyError(
                        stringifyErrorFrom(
                          jsGlobalObjectThrow(
                            `XML.stringify: XML cannot represent the character U+${how.number(cp.toString(16).toUpperCase(), "0x")}`,
                          ),
                        ),
                      );
                    }
                    if (prevQ && cp === 62)
                      throw new ThrownXmlObjectStringifyError(
                        stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify: processing instruction data cannot contain '?>'")),
                      );
                    prevQ = cp === 63;
                  }
                  const ref = new Ref<Pieces>(this.builder);
                  ref.value = stringBuilderAppendLchar(ref.value, ch(" "));
                  this.builder = ref.value;
                  this.builder = stringBuilderAppendString(this.builder, data2);
                }
                break done4;
              }
            }
            throw new ThrownXmlObjectStringifyError(
              stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify: a processing instruction's 'data' must be a string")),
            );
          }
        }
      }
      const ref3 = new Ref<Pieces>(this.builder);
      ref3.value = stringBuilderAppendLatin1(ref3.value, letters("?>"));
      this.builder = ref3.value;
      return true;
    }
    return false;
  }

  /** `{ [root]: value }` → the root element. */
  stringifyCompactDocument(this: Pinned<Stringifier>, document: JSValue): void {
    this.markVisiting(document);
    const result = failureOf(() => this.stringifyCompactDocumentInner(document), ThrownXmlObjectStringifyError);
    this.visiting.remove_2(document);
    if (result instanceof ThrownXmlObjectStringifyError) throw result;
  }

  stringifyCompactDocumentInner(this: Pinned<Stringifier>, document: JSValue): void {
    let root: [CoreString, JSValue] | null = null;
    const iter: Pinned<JSPropertyIterator> = viaJsError(() =>
      JSPropertyIterator.init(
        viaJsError(() => jsValueToObject(document)),
        iterOptions(),
      ),
    );
    for (;;) {
      const via$xmlObjectStringifyErrorFrom$ThrownJsError2: [CoreString, JSValue] | null = viaJsError(() => iter.next());
      if (via$xmlObjectStringifyErrorFrom$ThrownJsError2 === null) break;
      const key = via$xmlObjectStringifyErrorFrom$ThrownJsError2[0];
      const propValue = via$xmlObjectStringifyErrorFrom$ThrownJsError2[1];
      const value = viaJsError(() => jsValueUnwrapBoxedPrimitive(propValue));
      if (skipped(value)) continue;
      if (key.startsWithAscii(letters("@")) || key.startsWithAscii(letters("#"))) {
        throw new ThrownXmlObjectStringifyError(
          stringifyErrorFrom(
            jsGlobalObjectThrow(
              `XML.stringify: the top-level object is the document, so it can only contain the root element (found '${displayed(key)}')`,
            ),
          ),
        );
      }
      if (root !== null)
        throw new ThrownXmlObjectStringifyError(
          stringifyErrorFrom(
            jsGlobalObjectThrow(
              "XML.stringify: an XML document has exactly one root element, but the top-level object has more than one key",
            ),
          ),
        );
      if (jsValueIsArray(value)) {
        throw new ThrownXmlObjectStringifyError(
          stringifyErrorFrom(
            jsGlobalObjectThrow(
              `XML.stringify: the root element '${displayed(key)}' cannot be an array (an XML document has exactly one root element)`,
            ),
          ),
        );
      }
      root = [key, value];
    }
    if (root === null)
      throw new ThrownXmlObjectStringifyError(
        stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify: the top-level object must have one key naming the root element")),
      );
    const name = root[0];
    this.stringifyCompactElement(name, root[1], false);
  }

  /**
   * Whether a compact property value produces any output: everything but
   * skipped scalars, and arrays holding only those.
   */
  static hasOutput(value: JSValue): boolean {
    const jsValue = jsValueUnwrapBoxedPrimitive(value);
    if (skipped(jsValue)) return false;
    if (!jsValueIsArray(jsValue)) return true;
    const iter = jsValueArrayIterator(jsValue);
    for (let item = iter.next(); item !== null; item = iter.next()) if (!skipped(jsValueUnwrapBoxedPrimitive(item))) return true;
    return false;
  }

  /**
   * One `name: value` pair of a compact object as an element (or, for an
   * array, one element per item). `separate` is whether the enclosing
   * content is being indented, so array items go on their own lines.
   */
  stringifyCompactElement(this: Pinned<Stringifier>, name: CoreString, value: JSValue, separate: boolean): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownXmlObjectStringifyError({ kind: StringifyErrorKind.StackOverflow });
    const value2 = viaJsError(() => jsValueUnwrapBoxedPrimitive(value));
    if (!jsValueIsObject(value2) || jsValueIsDate(value2)) {
      this.stringifyCompactLeaf(name, value2);
      return;
    }
    this.markVisiting(value2);
    let result: true | ThrownXmlObjectStringifyError;
    if (jsValueIsArray(value2)) {
      try {
        this.stringifyCompactArray(name, value2, separate);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownXmlObjectStringifyError)) throw e;
        result = e;
      }
    } else {
      try {
        this.stringifyCompactObject(name, value2);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownXmlObjectStringifyError)) throw e;
        result = e;
      }
    }
    this.visiting.remove_2(value2);
    if (result instanceof ThrownXmlObjectStringifyError) throw result;
  }

  /** One element per item that is not skipped. */
  stringifyCompactArray(this: Pinned<Stringifier>, name: CoreString, value: JSValue, separate: boolean): void {
    const iter = viaJsError(() => jsValueArrayIterator(value));
    let first: boolean = true;
    for (;;) {
      const via$xmlObjectStringifyErrorFrom$ThrownJsError2: JSValue | null = viaJsError(() => iter.next());
      if (via$xmlObjectStringifyErrorFrom$ThrownJsError2 === null) break;
      const jsValue = via$xmlObjectStringifyErrorFrom$ThrownJsError2;
      const item = viaJsError(() => jsValueUnwrapBoxedPrimitive(jsValue));
      if (skipped(item)) continue;
      if (jsValueIsArray(item)) {
        throw new ThrownXmlObjectStringifyError(
          stringifyErrorFrom(
            jsGlobalObjectThrow(`XML.stringify: nested arrays cannot be represented (element '${formatted(f => name.fmt2(f))}')`),
          ),
        );
      }
      if (!first && separate) this.newline();
      first = false;
      this.stringifyCompactElement(name, item, separate);
    }
  }

  /** A scalar as `<name>text</name>` (or `<name/>`). */
  stringifyCompactLeaf(this: Pinned<Stringifier>, name: CoreString, value: JSValue): void {
    this.checkName(name, "element");
    const scalar = this.scalar(value, "element content");
    switch (scalar.kind) {
      case ScalarKind.Skip:
        break;
      case ScalarKind.Empty:
        this.appendEmptyElement(name);
        break;
      case ScalarKind.Text: {
        const text = scalar.value;
        if (text.getLength() === 0) {
          this.appendEmptyElement(name);
          break;
        }
        const scalarText = scalar.value;
        this.builder = stringBuilderAppendLchar(this.builder, ch("<"));
        this.builder = stringBuilderAppendString(this.builder, name);
        this.builder = stringBuilderAppendLchar(this.builder, ch(">"));
        this.appendText(scalarText);
        this.appendEndTag(name);
        break;
      }
    }
  }

  /** An object as `<name @attrs>children #text</name>`. */
  stringifyCompactObject(this: Pinned<Stringifier>, name: CoreString, value: JSValue): void {
    this.checkName(name, "element");
    // Pass 1: the start tag with `@` attributes; note what content follows.
    const object2 = viaJsError(() => jsValueToObject(value));
    this.builder = stringBuilderAppendLchar(this.builder, ch("<"));
    this.builder = stringBuilderAppendString(this.builder, name);
    let hasElements: boolean = false;
    let hasText: boolean = false;
    const iter: Pinned<JSPropertyIterator> = viaJsError(() => JSPropertyIterator.init(object2, iterOptions()));
    for (;;) {
      let string2: [CoreString, JSValue] | null;
      try {
        string2 = iter.next();
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        throw new ThrownXmlObjectStringifyError(stringifyErrorFrom(e.error));
      }
      if (string2 === null) break;
      const [key, child] = string2;
      if (skipped(child)) continue;
      if (key.startsWithAscii(letters("@"))) {
        const scalar = this.scalar(child, "an attribute value");
        if (!(scalar.kind === ScalarKind.Skip || scalar.kind === ScalarKind.Empty)) {
          const text = scalar.value;
          this.appendAttribute(key.substring(1), text);
        }
      } else if (key.eqAscii(letters("#text"))) {
        const scalar = this.scalar(child, "#text");
        if (scalar.kind === ScalarKind.Text) {
          const text = scalar.value;
          if (text.getLength() > 0) hasText = true;
        }
      } else {
        if (key.startsWithAscii(letters("#"))) {
          throw new ThrownXmlObjectStringifyError(
            stringifyErrorFrom(
              jsGlobalObjectThrow(
                `XML.stringify: unknown key '${displayed(key)}' (keys starting with '#' are reserved; text content is "#text")`,
              ),
            ),
          );
        }
        if (viaJsError(() => Stringifier.hasOutput(child))) hasElements = true;
      }
    }
    if (!hasElements && !hasText) {
      const ref = new Ref<Pieces>(this.builder);
      ref.value = stringBuilderAppendLatin1(ref.value, letters("/>"));
      this.builder = ref.value;
      return;
    }
    const ref = new Ref<Pieces>(this.builder);
    ref.value = stringBuilderAppendLchar(ref.value, ch(">"));
    this.builder = ref.value;
    // Pass 2: child elements and text, in key order. Element-only
    // content is indented when pretty-printing.
    const pretty = spaceIsPretty(this.space) && !hasText;
    if (pretty) this.indent++;
    const iter2: Pinned<JSPropertyIterator> = viaJsError(() => JSPropertyIterator.init(object2, iterOptions()));
    for (;;) {
      let string2: [CoreString, JSValue] | null;
      try {
        string2 = iter2.next();
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        throw new ThrownXmlObjectStringifyError(stringifyErrorFrom(e.error));
      }
      if (string2 === null) break;
      const [key, child] = string2;
      if (skipped(child) || key.startsWithAscii(letters("@"))) continue;
      if (key.eqAscii(letters("#text"))) {
        const scalar = this.scalar(child, "#text");
        if (scalar.kind === ScalarKind.Text) {
          const text = scalar.value;
          this.appendText(text);
        }
        continue;
      }
      if (!viaJsError(() => Stringifier.hasOutput(child))) continue;
      if (pretty) this.newline();
      this.stringifyCompactElement(key, child, pretty);
    }
    if (pretty) {
      this.indent--;
      this.newline();
    }
    this.appendEndTag(name);
  }

  /** The text form of a leaf value. `what` names the position for errors. */
  scalar(this: Pinned<Stringifier>, value: JSValue, what: string): Scalar {
    const value2 = viaJsError(() => jsValueUnwrapBoxedPrimitive(value));
    if (skipped(value2)) return { kind: ScalarKind.Skip };
    if (value2.isNull()) return { kind: ScalarKind.Empty };
    if (jsValueIsString(value2) || value2.isNumber() || value2.isBoolean() || jsValueIsBigInt(value2)) {
      return { kind: ScalarKind.Text, value: viaJsError(() => jsValueToBunString(value2)) };
    }
    if (jsValueIsDate(value2)) {
      const buf = zeros(64);
      const iso = value2.toIsoString(buf);
      if (iso === null)
        throw new ThrownXmlObjectStringifyError(stringifyErrorFrom(jsGlobalObjectThrow("XML.stringify cannot serialize an invalid Date")));
      return { kind: ScalarKind.Text, value: cloneUtf8(iso) };
    }
    throw new ThrownXmlObjectStringifyError(
      stringifyErrorFrom(jsGlobalObjectThrow(`XML.stringify: ${what} must be a string, number, boolean, bigint, Date, or null`)),
    );
  }

  /**
   * Element and attribute names must match the XML `Name` production, or
   * the output would not parse.
   */
  checkName(this: Pinned<Stringifier>, name: CoreString, what: string): void {
    const len = name.getLength();
    let valid: boolean = len > 0;
    let i: usize = 0;
    while (valid && i < len) {
      const [cp, width]: [u32, usize] = codePointAt(name, i);
      valid = i === 0 ? isNameStartChar(cp) : isNameChar(cp);
      i += width;
    }
    if (valid) return;
    throw new ThrownXmlObjectStringifyError(
      stringifyErrorFrom(jsGlobalObjectThrow(`XML.stringify: '${formatted(f => name.fmt2(f))}' is not a valid XML ${what} name`)),
    );
  }

  appendEmptyElement(this: Pinned<Stringifier>, name: CoreString): void {
    this.builder = stringBuilderAppendLchar(this.builder, ch("<"));
    this.builder = stringBuilderAppendString(this.builder, name);
    this.builder = stringBuilderAppendLatin1(this.builder, letters("/>"));
  }

  appendEndTag(this: Pinned<Stringifier>, name: CoreString): void {
    this.builder = stringBuilderAppendLatin1(this.builder, letters("</"));
    this.builder = stringBuilderAppendString(this.builder, name);
    this.builder = stringBuilderAppendLchar(this.builder, ch(">"));
  }

  /**
   * ` name="value"` with `& < > "` and whitespace other than space
   * escaped (tabs and newlines would otherwise be normalized to spaces
   * when parsed back, §3.3.3).
   */
  appendAttribute(this: Pinned<Stringifier>, name: CoreString, value: CoreString): void {
    this.checkName(name, "attribute");
    this.builder = stringBuilderAppendLchar(this.builder, ch(" "));
    this.builder = stringBuilderAppendString(this.builder, name);
    this.builder = stringBuilderAppendLatin1(this.builder, letters('="'));
    this.appendEscaped(value, true);
    this.builder = stringBuilderAppendLchar(this.builder, ch('"'));
  }

  /**
   * Character data with `& < >` and CR escaped (`>` for the `]]>` rule,
   * CR because a literal one would be normalized to LF when parsed).
   */
  appendText(this: Pinned<Stringifier>, text: CoreString): void {
    this.appendEscaped(text, false);
  }

  appendEscaped(this: Pinned<Stringifier>, text: CoreString, attribute: boolean): void {
    const len = text.getLength();
    let i: usize = 0;
    while (i < len) {
      const [cp, width]: [u32, usize] = codePointAt(text, i);
      i += width;
      switch (cp) {
        case 38: {
          const ref = new Ref<Pieces>(this.builder);
          ref.value = stringBuilderAppendLatin1(ref.value, letters("&amp;"));
          this.builder = ref.value;
          continue;
        }
        case 60: {
          const ref = new Ref<Pieces>(this.builder);
          ref.value = stringBuilderAppendLatin1(ref.value, letters("&lt;"));
          this.builder = ref.value;
          continue;
        }
        case 62: {
          const ref = new Ref<Pieces>(this.builder);
          ref.value = stringBuilderAppendLatin1(ref.value, letters("&gt;"));
          this.builder = ref.value;
          continue;
        }
        case 34:
          if (attribute) {
            const ref = new Ref<Pieces>(this.builder);
            ref.value = stringBuilderAppendLatin1(ref.value, letters("&quot;"));
            this.builder = ref.value;
            continue;
          }
          break;
        case 9:
          if (attribute) {
            const ref = new Ref<Pieces>(this.builder);
            ref.value = stringBuilderAppendLatin1(ref.value, letters("&#x9;"));
            this.builder = ref.value;
            continue;
          }
          break;
        case 10:
          if (attribute) {
            const ref = new Ref<Pieces>(this.builder);
            ref.value = stringBuilderAppendLatin1(ref.value, letters("&#xA;"));
            this.builder = ref.value;
            continue;
          }
          break;
        case 13: {
          const ref = new Ref<Pieces>(this.builder);
          ref.value = stringBuilderAppendLatin1(ref.value, letters("&#xD;"));
          this.builder = ref.value;
          continue;
        }
      }
      if (!isXmlChar(cp)) {
        const how = Formatter.with(1761607712, 4, null);
        throw new ThrownXmlObjectStringifyError(
          stringifyErrorFrom(
            jsGlobalObjectThrow(`XML.stringify: XML cannot represent the character U+${how.number(cp.toString(16).toUpperCase(), "0x")}`),
          ),
        );
      }
      if (cp >= 0x10000) {
        const ref = new Ref<Pieces>(this.builder);
        ref.value = stringBuilderAppendUchar(ref.value, text.charAt(i - 2));
        this.builder = ref.value;
        this.builder = stringBuilderAppendUchar(this.builder, text.charAt(i - 1));
        continue;
      }
      const ref = new Ref<Pieces>(this.builder);
      ref.value = stringBuilderAppendUchar(ref.value, cp & 0xffff);
      this.builder = ref.value;
    }
  }

  newline(this: Pinned<Stringifier>): void {
    const space = this.space;
    switch (space.kind) {
      case SpaceKind.Minified:
        return;
      case SpaceKind.Number: {
        const n = space.value;
        const ref = new Ref<Pieces>(this.builder);
        ref.value = stringBuilderAppendLchar(ref.value, 10);
        this.builder = ref.value;
        const end = this.indent * n;
        for (let i = 0; i < end; i++) {
          const ref = new Ref<Pieces>(this.builder);
          ref.value = stringBuilderAppendLchar(ref.value, ch(" "));
          this.builder = ref.value;
        }
        return;
      }
      case SpaceKind.Str: {
        const s = space.value;
        const ref = new Ref<Pieces>(this.builder);
        ref.value = stringBuilderAppendLchar(ref.value, 10);
        this.builder = ref.value;
        const clamped = s.trunc(10);
        const end = this.indent;
        for (let i = 0; i < end; i++) {
          const ref = new Ref<Pieces>(this.builder);
          ref.value = stringBuilderAppendString(ref.value, clamped);
          this.builder = ref.value;
        }
        return;
      }
    }
  }
}

function iterOptions(): JSPropertyIteratorOptions {
  return JSPropertyIteratorOptions.new(false, true);
}

/** Values `stringify` leaves out entirely, as `JSON.stringify` does. */
function skipped(value: JSValue): boolean {
  return value.isUndefined() || jsValueIsSymbol(value) || jsValueIsFunction(value);
}

/**
 * The code point starting at UTF-16 index `i` and how many code units it
 * spans. Unpaired surrogates are returned as-is (and rejected by the `Char`
 * check).
 */
function codePointAt(s: CoreString, i: usize): [u32, usize] {
  const c = s.charAt(i);
  if (u16IsLead(c) && i + 1 < s.getLength()) {
    const next = s.charAt(i + 1);
    if (u16IsTrail(next)) return [u16GetSupplementary(c, next), 2];
  }
  return [c, 1];
}

class ThrownXmlObjectStringifyError {
  constructor(readonly error: StringifyError) {}
}

function viaJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownXmlObjectStringifyError(stringifyErrorFrom(e.error));
  }
}
