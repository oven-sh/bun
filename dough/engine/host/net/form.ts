"use dough";
import { latin1, storeLatin1, utf8Length } from "dough";
import { OTHER } from "../../../bun/http/mime.ts";
import { addEscaped, isUtf8JavaScript, partsOf, Text, typeOverDeclared } from "../../../bun/http/multipart.ts";
import { lowered } from "../../../bun/net/ascii.ts";
import { Queue } from "../../../bun/net/queue.ts";
import { symLength } from "../../../bun/test/matchers-collections.ts";
import * as E from "../../index.ts";
import { Args, Gives, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Attribute, throwCoded } from "../../web/dom-exception.ts";
import { randomDigits } from "../chance.ts";
import { isListFull, isTooLong, outOfMemory, tooLong } from "../limits.ts";
import { Json, symPrintAs } from "../printable.ts";
import { bytesOf, expose } from "../system.ts";
import { dress } from "../tables.ts";
import { Interface, need, usv, wrongThis } from "../web/interface.ts";
import { BlobObject, textOf } from "./blob.ts";
import { copyOf, isBinary, refuse, typeErrorWith, withBytes } from "./shared.ts";
import { pairsOfForm } from "./url.ts";
import { eachGlobal, former } from "../renewal.ts";

let formShape = E.NO_SHAPE;
let iteratorShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(formShape, (formShape = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(iteratorShape, (iteratorShape = it)), () => E.NO_SHAPE);
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export class FormObject extends Loose {
  /** Names and values take turns. */
  pairs: JS[] = [];

  add(name: string, value: JS): void {
    if (isListFull(this.pairs.length >> 1, 24)) throw outOfMemory();
    this.pairs.push(name, value);
  }

  find(name: string, from: int): int {
    for (let i = from; i < this.pairs.length; i += 2) if (this.pairs[i] === name) return i;
    return -1;
  }

  drop(name: string, from: int): void {
    let to = this.find(name, from);
    if (to < 0) return;
    for (let i = to + 2; i + 1 < this.pairs.length; i += 2) {
      if (this.pairs[i] === name) continue;
      this.pairs[to++] = this.pairs[i];
      this.pairs[to++] = this.pairs[i + 1];
    }
    this.pairs.length = to;
  }

  toObject(): JSObject {
    const o = E.newObject();
    for (let i = 0; i + 1 < this.pairs.length; i += 2) {
      const key = E.keyOfString(this.pairs[i] as string);
      const before = o.hasOwn(key) ? o.getProp(key) : undefined;
      if (before instanceof E.JSArray) before.push(this.pairs[i + 1]);
      else o.create(key, before === undefined ? this.pairs[i + 1] : E.arrayOf([before, this.pairs[i + 1]]));
    }
    return o;
  }

  /** Unless something has to be escaped or read */
  private encodedLength(boundary: string): int {
    let length = boundary.length + 6;
    for (let i = 0; i + 1 < this.pairs.length; i += 2) {
      const value = this.pairs[i + 1];
      length += boundary.length + 49 + utf8Length(this.pairs[i] as string);
      if (!(value instanceof BlobObject)) length += utf8Length(value as string);
      else length += 29 + utf8Length(value.fileName ?? "") + utf8Length(value.contentType || OTHER) + (value.file === null ? value.view().length : 0);
    }
    return length;
  }

  encode(): BlobObject {
    const boundary = "----WebKitFormBoundary" + randomDigits();
    const all = new Queue();
    all.expect(this.encodedLength(boundary));
    for (let i = 0; i + 1 < this.pairs.length; i += 2) {
      const value = this.pairs[i + 1];
      all.addLatin1("--" + boundary + '\r\nContent-Disposition: form-data; name="');
      addEscaped(all, this.pairs[i] as string, Text.Name);
      if (value instanceof BlobObject) {
        all.addLatin1('"; filename="');
        addEscaped(all, value.hidesName ? "" : (value.fileName ?? ""), Text.FileName);
        withBytes('"\r\nContent-Type: ' + (value.contentType || OTHER) + "\r\n\r\n", bytes => all.add(bytes));
        if (value.file === null) all.add(value.view());
        else all.add(value.readNow());
      } else {
        all.addLatin1('"\r\n\r\n');
        addEscaped(all, value as string, Text.Value);
      }
      all.addLatin1("\r\n");
    }
    all.addLatin1("--" + boundary + "--\r\n");
    const blob = all.hasGap ? E.throwRange("Out of memory") : BlobObject.of(all.take());
    blob.type = "multipart/form-data; boundary=" + boundary;
    blob.hasSetType = true;
    return blob;
  }
}

class FormIterator extends Loose {
  private at = 0;

  constructor(
    private readonly of: FormObject,
    private readonly gives: Gives,
  ) {
    super(iteratorShape);
  }

  next(): JSObject {
    const { at, gives } = this;
    const pairs = this.of.pairs;
    if (at + 1 >= pairs.length) return E.resultObject(undefined, true);
    this.at = at + 2;
    return E.resultObject(
      gives === Gives.Keys ? pairs[at] : gives === Gives.Values ? pairs[at + 1] : E.newArray([pairs[at], pairs[at + 1]]),
      false,
    );
  }
}

function asFile(blob: BlobObject, name: string | null): BlobObject {
  const file = blob.copy();
  file.isFile = true;
  file.hidesName = name === "";
  if (name !== null && name !== "") file.name = name;
  return file;
}

/** From a character for each byte */
function decoded(text: string): string {
  const bytes = new Uint8Array(text.length);
  storeLatin1(bytes, 0, text);
  return decoder.decode(bytes);
}

/** Without a boundary it is like a query. What is wrong is said between `before` and `after`. */
export function formFrom(bytes: Uint8Array, boundary: string): FormObject {
  const form = new FormObject(formShape);
  if (boundary === "") {
    if (isTooLong(bytes.length)) throw tooLong();
    const pairs = pairsOfForm(textOf(bytes), 0);
    for (let i = 0; i + 1 < pairs.length; i += 2) form.add(pairs[i], pairs[i + 1]);
    return form;
  }
  const parts = partsOf(bytes, boundary);
  if (typeof parts === "string") throw typeErrorWith("ERR_FORMDATA_PARSE_ERROR", "FormData parse error " + parts);
  for (const part of parts) {
    const body = bytes.subarray(part.start, part.end);
    const name = part.fileName === null ? null : decoded(part.fileName);
    if (name === null) {
      form.add(decoded(part.name), textOf(body, true));
      continue;
    }
    const file = asFile(BlobObject.of(copyOf(body)), name);
    const said = lowered(part.type);
    const declared = said.includes(",") && said.includes("/", said.indexOf(",")) ? "" : said;
    const better = typeOverDeclared(part.fileName!, declared, body);
    file.type = better ?? declared;
    file.hasSetType = better === null ? declared !== "" : better.startsWith("text/javascript") && isUtf8JavaScript(declared);
    form.add(decoded(part.name), file);
  }
  return form;
}

export function formOfInput(input: JS, boundary: JS): FormObject {
  if (typeof input !== "string" && !isBinary(input) && !(input instanceof BlobObject))
    refuse("input must be a string, ArrayBuffer or ArrayBufferView");
  if (boundary != null && typeof boundary !== "string" && !isBinary(boundary)) refuse("boundary must be a string, ArrayBuffer or ArrayBufferView");
  const text = boundary == null ? "" : isBinary(boundary) ? latin1(bytesOf(boundary, "boundary")) : E.toStr(boundary);
  const read = input instanceof BlobObject ? input.read() : withBytes(input, copyOf);
  return formFrom(read instanceof JSObject ? new Uint8Array(0) : read, text);
}

function valueIn(args: Args): JS {
  const value = args.at(1);
  if (value instanceof BlobObject)
    return args.at(2) !== undefined ? asFile(value, usv(args.at(2))) : value.isFile ? value : asFile(value, null);
  return args.length > 2 ? E.throwType("Expected argument to be a Blob.") : usv(value);
}

export function defineForms(into: JSObject): void {
  const c = new Interface("FormData", 0, null, (args, shape) => new FormObject(shape));
  const method = (name: Atom, arity: u8, body: Own<(form: FormObject, args: Args) => JS>): void =>
    c.method(name, arity, (self, args) => {
      if (!(self instanceof FormObject)) wrongThis("FormData", name);
      need(name === "forEach" ? 0 : arity, args);
      return body(self, args);
    });
  c.c.append("from", E.newNative("from", 1, (self, args) => formOfInput(args.at(0), args.at(1))), P.Enumerable);
  method("append", 2, (form, args) => {
    const name = usv(args.at(0));
    const value = valueIn(args);
    return void form.add(name, value);
  });
  method("delete", 1, (form, args) => void form.drop(usv(args.at(0)), 0));
  method("get", 1, (form, args) => {
    const at = form.find(usv(args.at(0)), 0);
    return at < 0 ? null : form.pairs[at + 1];
  });
  method("getAll", 1, (form, args) => {
    const name = usv(args.at(0));
    return E.arrayOf(form.pairs.filter((v, i) => (i & 1) === 1 && form.pairs[i - 1] === name));
  });
  method("has", 1, (form, args) => form.find(usv(args.at(0)), 0) >= 0);
  method("set", 2, (form, args) => {
    const name = usv(args.at(0));
    const value = valueIn(args);
    const at = form.find(name, 0);
    if (at < 0) return void form.add(name, value);
    form.pairs[at + 1] = value;
    return void form.drop(name, at + 2);
  });
  method("entries", 0, form => new FormIterator(form, Gives.Entries));
  method("keys", 0, form => new FormIterator(form, Gives.Keys));
  method("values", 0, form => new FormIterator(form, Gives.Values));
  method("forEach", 1, (form, args) => {
    if (!E.isCallable(args.at(0))) throwCoded("ERR_INVALID_ARG_TYPE", "Cannot call callback on a non-function");
    for (let i = 0; i + 1 < form.pairs.length; i += 2) E.call3(args.at(0), args.at(1), form.pairs[i + 1], form.pairs[i], form);
    return undefined;
  });
  method("toJSON", 0, form => {
    const o = form.toObject();
    if (form.pairs.length > 0) o.append(E.symToStringTag, "FormData", P.Configurable);
    return o;
  });
  dress(c.proto, "toJSON/1", "wc");
  const size = E.newNative("get length", 0, self => (self instanceof FormObject ? self.pairs.length >> 1 : E.throwType("Type error")));
  c.proto.append("length", new Attribute(size, undefined), P.Accessor);
  c.proto.append(symLength, size, P.Hidden);
  c.proto.append(E.symIterator, c.proto.getProp("entries"), P.Hidden);
  E.method(c.proto, symPrintAs, 0, self => (self instanceof FormObject ? Json.AsObject : undefined));
  c.putOn(into);
  formShape = c.shape;
  const iterators = E.newProto(realm.iteratorProto);
  expose(iterators, "next", 0, self =>
    self instanceof FormIterator ? self.next() : throwCoded("ERR_INVALID_THIS", "Cannot call next() on a non-Iterator object"),
  );
  E.tag(iterators, "FormData Iterator");
  iteratorShape = E.rootShape(iterators);
}
