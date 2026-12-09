"use on demand";
import { orderOfBytes } from "../../rust/buf.ts";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { makeOnce } from "../../rust/threads.ts";
import { only, pinned, searchBy } from "../../rust/vec.ts";
import { ch, floatOf, letters } from "dough";
import {
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L10,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L11,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L12,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L13,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L14,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L15,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L16,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L17,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L18,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L19,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L20,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L21,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L22,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L24,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L4,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L5,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L6,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L7,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L8,
  LOOKUP_PURE_GLOBAL_IDENTIFIER_L9,
} from "../ahead.ts";
import { CallUnwrap, type ENumber, Undefined, newNumber } from "../ast/e.ts";
import { DataKind } from "../ast/expr.ts";
import { DefineData, Options } from "./index.ts";

const GLOBAL_NO_SIDE_EFFECT_PR_ARRAY_ETC: Lasting<Lasting<Bytes[]>[]> = [
  [letters("Array"), letters("from")],
  [letters("Array"), letters("isArray")],
  [letters("Array"), letters("of")],
  [letters("JSON"), letters("parse")],
  [letters("JSON"), letters("stringify")],
  [letters("Math"), letters("E")],
  [letters("Math"), letters("LN10")],
  [letters("Math"), letters("LN2")],
  [letters("Math"), letters("LOG10E")],
  [letters("Math"), letters("LOG2E")],
  [letters("Math"), letters("PI")],
  [letters("Math"), letters("SQRT1_2")],
  [letters("Math"), letters("SQRT2")],
  [letters("Math"), letters("abs")],
  [letters("Math"), letters("acos")],
  [letters("Math"), letters("acosh")],
  [letters("Math"), letters("asin")],
  [letters("Math"), letters("asinh")],
  [letters("Math"), letters("atan")],
  [letters("Math"), letters("atan2")],
  [letters("Math"), letters("atanh")],
  [letters("Math"), letters("cbrt")],
  [letters("Math"), letters("ceil")],
  [letters("Math"), letters("clz32")],
  [letters("Math"), letters("cos")],
  [letters("Math"), letters("cosh")],
  [letters("Math"), letters("exp")],
  [letters("Math"), letters("expm1")],
  [letters("Math"), letters("floor")],
  [letters("Math"), letters("fround")],
  [letters("Math"), letters("hypot")],
  [letters("Math"), letters("imul")],
  [letters("Math"), letters("log")],
  [letters("Math"), letters("log10")],
  [letters("Math"), letters("log1p")],
  [letters("Math"), letters("log2")],
  [letters("Math"), letters("max")],
  [letters("Math"), letters("min")],
  [letters("Math"), letters("pow")],
  [letters("Math"), letters("random")],
  [letters("Math"), letters("round")],
  [letters("Math"), letters("sign")],
  [letters("Math"), letters("sin")],
  [letters("Math"), letters("sinh")],
  [letters("Math"), letters("sqrt")],
  [letters("Math"), letters("tan")],
  [letters("Math"), letters("tanh")],
  [letters("Math"), letters("trunc")],
  [letters("Number"), letters("isFinite")],
  [letters("Number"), letters("isInteger")],
  [letters("Number"), letters("isNaN")],
  [letters("Number"), letters("isSafeInteger")],
  [letters("Number"), letters("parseFloat")],
  [letters("Number"), letters("parseInt")],
  [letters("Object"), letters("assign")],
  [letters("Object"), letters("create")],
  [letters("Object"), letters("defineProperties")],
  [letters("Object"), letters("defineProperty")],
  [letters("Object"), letters("entries")],
  [letters("Object"), letters("freeze")],
  [letters("Object"), letters("fromEntries")],
  [letters("Object"), letters("getOwnPropertyDescriptor")],
  [letters("Object"), letters("getOwnPropertyDescriptors")],
  [letters("Object"), letters("getOwnPropertyNames")],
  [letters("Object"), letters("getOwnPropertySymbols")],
  [letters("Object"), letters("getPrototypeOf")],
  [letters("Object"), letters("groupBy")],
  [letters("Object"), letters("hasOwn")],
  [letters("Object"), letters("is")],
  [letters("Object"), letters("isExtensible")],
  [letters("Object"), letters("isFrozen")],
  [letters("Object"), letters("isSealed")],
  [letters("Object"), letters("keys")],
  [letters("Object"), letters("preventExtensions")],
  [letters("Object"), letters("seal")],
  [letters("Object"), letters("setPrototypeOf")],
  [letters("Object"), letters("values")],
  [letters("Object"), letters("prototype"), letters("__defineGetter__")],
  [letters("Object"), letters("prototype"), letters("__defineSetter__")],
  [letters("Object"), letters("prototype"), letters("__lookupGetter__")],
  [letters("Object"), letters("prototype"), letters("__lookupSetter__")],
  [letters("Object"), letters("prototype"), letters("hasOwnProperty")],
  [letters("Object"), letters("prototype"), letters("isPrototypeOf")],
  [letters("Object"), letters("prototype"), letters("propertyIsEnumerable")],
  [letters("Object"), letters("prototype"), letters("toLocaleString")],
  [letters("Object"), letters("prototype"), letters("toString")],
  [letters("Object"), letters("prototype"), letters("unwatch")],
  [letters("Object"), letters("prototype"), letters("valueOf")],
  [letters("Object"), letters("prototype"), letters("watch")],
  [letters("Reflect"), letters("apply")],
  [letters("Reflect"), letters("construct")],
  [letters("Reflect"), letters("defineProperty")],
  [letters("Reflect"), letters("deleteProperty")],
  [letters("Reflect"), letters("get")],
  [letters("Reflect"), letters("getOwnPropertyDescriptor")],
  [letters("Reflect"), letters("getPrototypeOf")],
  [letters("Reflect"), letters("has")],
  [letters("Reflect"), letters("isExtensible")],
  [letters("Reflect"), letters("ownKeys")],
  [letters("Reflect"), letters("preventExtensions")],
  [letters("Reflect"), letters("set")],
  [letters("Reflect"), letters("setPrototypeOf")],
  [letters("Symbol"), letters("asyncDispose")],
  [letters("Symbol"), letters("asyncIterator")],
  [letters("Symbol"), letters("dispose")],
  [letters("Symbol"), letters("hasInstance")],
  [letters("Symbol"), letters("isConcatSpreadable")],
  [letters("Symbol"), letters("iterator")],
  [letters("Symbol"), letters("match")],
  [letters("Symbol"), letters("matchAll")],
  [letters("Symbol"), letters("replace")],
  [letters("Symbol"), letters("search")],
  [letters("Symbol"), letters("species")],
  [letters("Symbol"), letters("split")],
  [letters("Symbol"), letters("toPrimitive")],
  [letters("Symbol"), letters("toStringTag")],
  [letters("Symbol"), letters("unscopables")],
  [letters("Symbol"), letters("keyFor")],
  [letters("console"), letters("assert")],
  [letters("console"), letters("clear")],
  [letters("console"), letters("count")],
  [letters("console"), letters("countReset")],
  [letters("console"), letters("debug")],
  [letters("console"), letters("dir")],
  [letters("console"), letters("dirxml")],
  [letters("console"), letters("error")],
  [letters("console"), letters("group")],
  [letters("console"), letters("groupCollapsed")],
  [letters("console"), letters("groupEnd")],
  [letters("console"), letters("info")],
  [letters("console"), letters("log")],
  [letters("console"), letters("table")],
  [letters("console"), letters("time")],
  [letters("console"), letters("timeEnd")],
  [letters("console"), letters("timeLog")],
  [letters("console"), letters("trace")],
  [letters("console"), letters("warn")],
  [letters("Promise"), letters("resolve")],
  [letters("Promise"), letters("reject")],
  [letters("Promise"), letters("all")],
  [letters("crypto"), letters("randomUUID")],
];

export function lookupPureGlobalIdentifier(key: Bytes): PureGlobalIdentifierValue | null {
  switch (key.length) {
    case 3:
      switch (key[0]) {
        case ch("C"):
          return isText(key, "CSS") ? PureGlobalIdentifierValue.Other : null;
        case ch("M"):
          return isText(key, "Map") ? PureGlobalIdentifierValue.Other : null;
        case ch("N"):
          return isText(key, "NaN") ? PureGlobalIdentifierValue.NaN : null;
        case ch("S"):
          return isText(key, "Set") ? PureGlobalIdentifierValue.Other : null;
        case ch("U"):
          return isText(key, "URL") ? PureGlobalIdentifierValue.Other : null;
        case ch("t"):
          return isText(key, "top") ? PureGlobalIdentifierValue.Other : null;
        default:
          return null;
      }
      break;
    case 4: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L4, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L4[result][1] : null;
    }
    case 5: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L5, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L5[result][1] : null;
    }
    case 6: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L6, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L6[result][1] : null;
    }
    case 7: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L7, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L7[result][1] : null;
    }
    case 8: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L8, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L8[result][1] : null;
    }
    case 9: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L9, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L9[result][1] : null;
    }
    case 10: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L10, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L10[result][1] : null;
    }
    case 11: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L11, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L11[result][1] : null;
    }
    case 12: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L12, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L12[result][1] : null;
    }
    case 13: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L13, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L13[result][1] : null;
    }
    case 14: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L14, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L14[result][1] : null;
    }
    case 15: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L15, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L15[result][1] : null;
    }
    case 16: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L16, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L16[result][1] : null;
    }
    case 17: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L17, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L17[result][1] : null;
    }
    case 18: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L18, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L18[result][1] : null;
    }
    case 19: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L19, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L19[result][1] : null;
    }
    case 20: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L20, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L20[result][1] : null;
    }
    case 21: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L21, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L21[result][1] : null;
    }
    case 22: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L22, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L22[result][1] : null;
    }
    case 23:
      switch (key[9]) {
        case ch("C"):
          return isText(key, "HTMLTableCaptionElement") ? PureGlobalIdentifierValue.Other : null;
        case ch("S"):
          return isText(key, "HTMLTableSectionElement") ? PureGlobalIdentifierValue.Other : null;
        case ch("e"):
          return isText(key, "SVGAnimateMotionElement") ? PureGlobalIdentifierValue.Other : null;
        case ch("r"):
          return isText(key, "SVGFEColorMatrixElement") ? PureGlobalIdentifierValue.Other : null;
        case ch("n"):
          return isText(key, "SVGForeignObjectElement") ? PureGlobalIdentifierValue.Other : null;
        default:
          return null;
      }
      break;
    case 24: {
      const result = searchBy(LOOKUP_PURE_GLOBAL_IDENTIFIER_L24, ([k]) => {
        return orderOfBytes(k, key);
      });
      return !(result instanceof ThrownUsize) ? LOOKUP_PURE_GLOBAL_IDENTIFIER_L24[result][1] : null;
    }
    case 25:
      switch (key[0]) {
        case ch("B"):
          return isText(key, "ByteLengthQueuingStrategy") ? PureGlobalIdentifierValue.Other : null;
        case ch("I"):
          return isText(key, "IntersectionObserverEntry") ? PureGlobalIdentifierValue.Other : null;
        case ch("P"):
          return isText(key, "PerformanceResourceTiming") ? PureGlobalIdentifierValue.Other : null;
        case ch("R"):
          return isText(key, "RTCPeerConnectionIceEvent") ? PureGlobalIdentifierValue.Other : null;
        case ch("S"):
          return isText(key, "SVGTextPositioningElement") ? PureGlobalIdentifierValue.Other : null;
        case ch("X"):
          return isText(key, "XMLHttpRequestEventTarget") ? PureGlobalIdentifierValue.Other : null;
        default:
          return null;
      }
      break;
    case 26:
      switch (key[3]) {
        case ch("L"):
          return isText(key, "HTMLFormControlsCollection") ? PureGlobalIdentifierValue.Other : null;
        case ch("i"):
          return isText(key, "MediaStreamAudioSourceNode") ? PureGlobalIdentifierValue.Other : null;
        case ch("A"):
          return isText(key, "SVGAnimateTransformElement") ? PureGlobalIdentifierValue.Other : null;
        case ch("F"):
          return isText(key, "SVGFEConvolveMatrixElement") ? PureGlobalIdentifierValue.Other : null;
        case ch("G"):
          return isText(key, "WebGLShaderPrecisionFormat") ? PureGlobalIdentifierValue.Other : null;
        case ch("e"):
          return isText(key, "onwebkitanimationiteration") ? PureGlobalIdentifierValue.Other : null;
        default:
          return null;
      }
      break;
    case 27:
      switch (key[7]) {
        case ch("e"):
          return isText(key, "MediaElementAudioSourceNode") ? PureGlobalIdentifierValue.Other : null;
        case ch("A"):
          return isText(key, "OfflineAudioCompletionEvent") ? PureGlobalIdentifierValue.Other : null;
        case ch("f"):
          return isText(key, "SVGFEDiffuseLightingElement") ? PureGlobalIdentifierValue.Other : null;
        case ch("s"):
          return isText(key, "SVGFEDisplacementMapElement") ? PureGlobalIdentifierValue.Other : null;
        default:
          return null;
      }
      break;
    case 28:
      switch (key[2]) {
        case ch("r"):
          return isText(key, "PerformanceObserverEntryList") ? PureGlobalIdentifierValue.Other : null;
        case ch("G"):
          return isText(key, "SVGFESpecularLightingElement") ? PureGlobalIdentifierValue.Other : null;
        case ch("c"):
          return isText(key, "SecurityPolicyViolationEvent") ? PureGlobalIdentifierValue.Other : null;
        default:
          return null;
      }
      break;
    case 29:
      return isText(key, "SVGFEComponentTransferElement") ? PureGlobalIdentifierValue.Other : null;
    case 30:
      return isText(key, "SVGAnimatedPreserveAspectRatio") ? PureGlobalIdentifierValue.Other : null;
    case 31:
      return isText(key, "MediaStreamAudioDestinationNode") ? PureGlobalIdentifierValue.Other : null;
    case 35:
      return isText(key, "SVGComponentTransferFunctionElement") ? PureGlobalIdentifierValue.Other : null;
    default:
      return null;
  }
}

export const GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES: Lasting<Lasting<Bytes[]>[]> = GLOBAL_NO_SIDE_EFFECT_PR_ARRAY_ETC;
export const GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING: Lasting<Lasting<Bytes[]>[]> = [[letters("Symbol"), letters("for")]];

function pureGlobalIdentifierDefine(): Pinned<DefineData> {
  makeOnce(PURE_GLOBAL_IDENTIFIER_DEFINE_CELL, 0, () =>
    pinned(
      DefineData.init(
        new Options(
          /* originalName */ null,
          { kind: DataKind.EUndefined, value: new Undefined() },
          /* valueless */ true,
          /* canBeRemovedIfUnused */ true,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* methodCallMustBeReplacedWithUndefined */ false,
        ),
      ),
    ),
  );
  return PURE_GLOBAL_IDENTIFIER_DEFINE_CELL[0]!;
}

const PURE_GLOBAL_IDENTIFIER_DEFINE_CELL: Lasting<(Pinned<DefineData> | null)[]> = only<Pinned<DefineData> | null>(null);
const NAN_VAL: ENumber = newNumber(floatOf(0x7ff8000000000000n));
const INF_VAL: ENumber = newNumber(floatOf(0x7ff0000000000000n));

function identifiersUndefined(): Pinned<DefineData> {
  makeOnce(UNDEFINED_CELL, 0, () =>
    pinned(
      DefineData.init(
        new Options(
          /* originalName */ null,
          { kind: DataKind.EUndefined, value: new Undefined() },
          /* valueless */ false,
          /* canBeRemovedIfUnused */ true,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* methodCallMustBeReplacedWithUndefined */ false,
        ),
      ),
    ),
  );
  return UNDEFINED_CELL[0]!;
}

const UNDEFINED_CELL: Lasting<(Pinned<DefineData> | null)[]> = only<Pinned<DefineData> | null>(null);

function nan(): Pinned<DefineData> {
  makeOnce(NAN_CELL, 0, () =>
    pinned(
      DefineData.init(
        new Options(
          /* originalName */ null,
          { kind: DataKind.ENumber, value: NAN_VAL },
          /* valueless */ false,
          /* canBeRemovedIfUnused */ false,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* methodCallMustBeReplacedWithUndefined */ false,
        ),
      ),
    ),
  );
  return NAN_CELL[0]!;
}

const NAN_CELL: Lasting<(Pinned<DefineData> | null)[]> = only<Pinned<DefineData> | null>(null);

function infinity(): Pinned<DefineData> {
  makeOnce(INFINITY_CELL, 0, () =>
    pinned(
      DefineData.init(
        new Options(
          /* originalName */ null,
          { kind: DataKind.ENumber, value: INF_VAL },
          /* valueless */ false,
          /* canBeRemovedIfUnused */ false,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* methodCallMustBeReplacedWithUndefined */ false,
        ),
      ),
    ),
  );
  return INFINITY_CELL[0]!;
}

const INFINITY_CELL: Lasting<(Pinned<DefineData> | null)[]> = only<Pinned<DefineData> | null>(null);

export const enum PureGlobalIdentifierValue {
  NaN,
  Infinity,
  StrictUndefined,
  Other,
}

export function pureGlobalIdentifierValueValue(self: PureGlobalIdentifierValue): Pinned<DefineData> {
  "use inline";
  switch (self) {
    case PureGlobalIdentifierValue.NaN:
      return nan();
    case PureGlobalIdentifierValue.Infinity:
      return infinity();
    case PureGlobalIdentifierValue.StrictUndefined:
      return identifiersUndefined();
    default:
      return pureGlobalIdentifierDefine();
  }
}

/** Whether the parser leaves a read of the free name out where nothing takes its value. */
export function isPureGlobalIdentifier(name: Bytes): boolean {
  return lookupPureGlobalIdentifier(name) !== null;
}
