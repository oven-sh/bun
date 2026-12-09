"use dough";
import { noTrace } from "../builtins/error.ts";
import { errorWithCode } from "../host/system.ts";
import * as E from "../index.ts";
import { JSObject, P, realm } from "../index.ts";
import type { JS } from "../index.ts";

const CONSTANTS =
  "INDEX_SIZE DOMSTRING_SIZE HIERARCHY_REQUEST WRONG_DOCUMENT INVALID_CHARACTER NO_DATA_ALLOWED NO_MODIFICATION_ALLOWED NOT_FOUND " +
  "NOT_SUPPORTED INUSE_ATTRIBUTE INVALID_STATE SYNTAX INVALID_MODIFICATION NAMESPACE INVALID_ACCESS VALIDATION TYPE_MISMATCH SECURITY " +
  "NETWORK ABORT URL_MISMATCH QUOTA_EXCEEDED TIMEOUT INVALID_NODE_TYPE DATA_CLONE";
/** In the same order. Some codes have no name. */
const NAMES =
  "IndexSizeError  HierarchyRequestError WrongDocumentError InvalidCharacterError  NoModificationAllowedError NotFoundError " +
  "NotSupportedError InUseAttributeError InvalidStateError SyntaxError InvalidModificationError NamespaceError InvalidAccessError  " +
  "TypeMismatchError SecurityError NetworkError AbortError URLMismatchError QuotaExceededError TimeoutError InvalidNodeTypeError " +
  "DataCloneError";

export class DOMExceptionObject extends E.ErrorObject {
  constructor(
    shape: E.Shape,
    readonly name: string,
    readonly message: string,
  ) {
    super(shape);
  }

  internal(key: Atom): string | null {
    return key === "name" ? this.name : key === "message" ? this.message : null;
  }

  tellPlace(trace: E.Trace | null): void {
    const first = trace?.firstScript() ?? null, inBun = first?.columnInBun(11) ?? 0;
    if (first !== null && inBun === 0) {
      const { path, line, column } = E.placeOf(first.fn.code.source, first.position);
      this.append("line", line, P.All);
      this.append("column", column, P.All);
      if (!E.isNameless(first.fn.code.source)) this.append("sourceURL", path, P.All);
    } else if (trace !== null && trace.length > 0) {
      this.append("line", inBun > 0 ? 1 : 0, P.All);
      this.append("column", 0 + inBun, P.All);
    }
    this.append("stack", trace?.bare() ?? "", P.Hidden);
    this.trace = trace?.withoutSites() ?? null;
  }
}

export function newDOMException(name: string, message: string): DOMExceptionObject {
  const e = new DOMExceptionObject(E.rootShape(realm.intrinsic("DOMException.prototype")), name, message);
  e.trace = E.captureTrace(undefined);
  e.trace.isDisabled &&= !E.hasTraceLimit();
  return e;
}

/** Only those that native code throws have a stack. */
export function copiedDOMException(name: string, message: string): DOMExceptionObject {
  const e = newDOMException(name, message);
  e.trace = noTrace();
  return e;
}

export function throwCoded(code: string, message: string): never {
  throw errorWithCode(realm.typeErrorProto, code, message);
}

/** A class of the web platform. */
export function defineInterface(name: Atom, above: JSObject, make: Own<(args: E.Args, shape: E.Shape) => JSObject>, isDeclared = false): JSObject {
  const proto = E.newProto(above);
  const advice = isDeclared ? name + " constructor cannot be invoked without 'new'" : "Use `new " + name + "(...)` instead of `" + name + "(...)`";
  const c = E.constructor(name, 0, proto, (self, args, newTarget) => {
    if (newTarget === undefined) throwCoded("ERR_ILLEGAL_CONSTRUCTOR", advice);
    return make(args, E.shapeFor(newTarget, () => E.rootShape(proto)));
  });
  realm.global.append(name, c, P.All);
  return proto;
}

/** Is shown with its value. */
export class Attribute extends E.Accessor {}

export function attribute(on: JSObject, name: Atom, get: Own<E.Native>): void {
  on.append(name, new Attribute(E.newNative("get " + name, 0, get), undefined), P.Enumerable | P.Configurable | P.Accessor);
}

function thisException(self: JS, name: string): DOMExceptionObject {
  if (self instanceof DOMExceptionObject) return self;
  E.throwType("The DOMException." + name + " getter can only be used on instances of DOMException");
}

function construct(args: E.Args, shape: E.Shape): JSObject {
  const message = args.at(0) === undefined ? "" : E.toStr(args.at(0));
  const options = args.at(1);
  const name = options instanceof JSObject ? options.getProp("name") : options;
  const e = new DOMExceptionObject(shape, name === undefined ? "Error" : E.toStr(name), message);
  e.trace = E.runningFunction()?.code.source.isNative === true ? E.captureTrace(undefined) : noTrace();
  if (options instanceof JSObject && options.has("cause")) e.append("cause", options.getProp("cause"), P.Hidden);
  return e;
}

export function installDOMException(): void {
  const proto = defineInterface("DOMException", realm.errorProto, construct);
  attribute(proto, "code", self => {
    const name = thisException(self, "code").name;
    return name === "" ? 0 : NAMES.split(" ").indexOf(name) + 1;
  });
  attribute(proto, "name", self => thisException(self, "name").name);
  attribute(proto, "message", self => thisException(self, "message").message);
  let code = 0;
  for (const name of CONSTANTS.split(" ")) {
    const key = E.keyOfString(name + "_ERR");
    realm.intrinsic("DOMException").append(key, ++code, P.Enumerable);
    proto.append(key, code, P.Enumerable);
  }
  E.tag(proto, "DOMException");
}
