"use dough";
import * as E from "../index.ts";
import { method, realm } from "../index.ts";

export function installGlobals(): void {
  realm.eval = method(realm.global, "eval", 1, (self, args) => {
    const text = args.at(0);
    return typeof text === "string" ? E.evaluate(text, realm.globalScope, 0, E.runningFunction()?.code, -1) : text;
  });
  method(realm.global, "isNaN", 1, (self, args) => isNaN(E.toNumber(args.at(0))));
  method(realm.global, "isFinite", 1, (self, args) => isFinite(E.toNumber(args.at(0))));
}
