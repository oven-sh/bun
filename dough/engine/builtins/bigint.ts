"use dough";
import * as E from "../index.ts";
import { JSBigInt, method, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { grouped } from "./number.ts";

function thisBigInt(self: JS): JSBigInt {
  const v = self instanceof E.PrimitiveObject ? self.value : self;
  if (!(v instanceof JSBigInt)) E.throwType("'this' value must be a BigInt or BigIntObject");
  return v;
}

export function installBigInt(): void {
  const proto = realm.bigintProto;
  const c = E.constructor("BigInt", 1, proto, (self, args, newTarget) => {
    if (newTarget !== undefined) E.notAConstructor(newTarget);
    const v = E.toPrimitive(args.at(0), "number");
    return typeof v === "number" ? E.bigFromNumber(v) : E.toBigInt(v);
  });
  E.global("BigInt", c);
  method(c, "asIntN", 2, (self, args) => {
    const bits = E.toIndex(args.at(0), "number of bits");
    return E.asIntN(bits, E.toBigInt(args.at(1)));
  });
  method(c, "asUintN", 2, (self, args) => {
    const bits = E.toIndex(args.at(0), "number of bits");
    return E.asUintN(bits, E.toBigInt(args.at(1)));
  });
  method(proto, "toLocaleString", 0, self => {
    const text = thisBigInt(self).toString(10);
    return text[0] === "-" ? "-" + grouped(text.slice(1)) : grouped(text);
  });
  method(proto, "toString", 0, (self, args) => {
    const x = thisBigInt(self);
    const radix = args.at(0) === undefined ? 10 : E.toInteger(args.at(0));
    if (radix < 2 || radix > 36) E.throwRange("toString() radix argument must be between 2 and 36");
    return x.toString(radix as int);
  });
  method(proto, "valueOf", 0, self => thisBigInt(self));
  E.tag(proto, "BigInt");
}
