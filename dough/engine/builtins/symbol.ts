"use dough";
import { atom, identityHash } from "dough";
import * as E from "../index.ts";
import { JSSymbol, method, P, realm } from "../index.ts";
import type { JS } from "../index.ts";

const registry = new Map<string, JSSymbol>();

function thisSymbol(name: string, self: JS): JSSymbol {
  const v = self instanceof E.PrimitiveObject ? self.value : self;
  if (!(v instanceof JSSymbol)) E.throwType("Symbol.prototype." + name + " requires that |this| be a symbol or a symbol object");
  return v;
}

export function registeredSymbol(key: string): JSSymbol {
  let s = registry.get(key);
  if (s === undefined) {
    s = E.marksLoops() ? E.symbolFrom("for", key) : new JSSymbol(key);
    s.isRegistered = true;
    registry.set(key, s);
  }
  return s;
}

export function installSymbol(): void {
  const proto = realm.symbolProto;
  const c = E.constructor("Symbol", 0, proto, (self, args, newTarget) => {
    if (newTarget !== undefined) E.notAConstructor(newTarget);
    const text = args.at(0) === undefined ? undefined : E.toStr(args.at(0));
    if (text === undefined || !E.marksLoops()) return new JSSymbol(text);
    return E.symbolFrom(String(identityHash(atom(E.runningFunction()?.code.source.path ?? ""))), text);
  });
  E.global("Symbol", c);
  const wellKnown = [E.symAsyncDispose, E.symAsyncIterator, E.symDispose, E.symHasInstance, E.symIsConcatSpreadable, E.symIterator, E.symMatch];
  wellKnown.push(E.symMatchAll, E.symReplace, E.symSearch, E.symSpecies, E.symSplit, E.symToPrimitive, E.symToStringTag, E.symUnscopables);
  for (const s of wellKnown) if (E.marksLoops() && s !== E.symHasInstance) E.tagSymbol(s, "\x02 " + s.description!);
  for (const s of wellKnown) E.constant(c, E.keyOfString(s.description!.slice(7)), s);
  method(c, "for", 1, (self, args) => registeredSymbol(E.toStr(args.at(0))));
  method(c, "keyFor", 1, (self, args) => {
    const s = args.at(0);
    if (!(s instanceof JSSymbol)) E.throwType("Symbol.keyFor requires that the first argument be a symbol");
    return s.isRegistered ? s.description : undefined;
  });
  method(proto, "toString", 0, self => E.symbolText(thisSymbol("toString", self)));
  method(proto, "valueOf", 0, self => thisSymbol("valueOf", self));
  E.accessor(proto, "description", self => thisSymbol("description", self).description, null);
  proto.append(
    E.symToPrimitive,
    E.newNative("[Symbol.toPrimitive]", 1, self => thisSymbol("valueOf", self)),
    P.Configurable,
  );
  E.tag(proto, "Symbol");
}
