"use dough";
import { contact, makeConstants } from "dough";
import { conventions, keyOfString } from "../index.ts";
import { breakPromise, FUNCTIONS, generations, global, installGenerators, markNatives, P, Realm, realm, noteTwinned, serials } from "../index.ts";
import { installArray } from "./array.ts";
import { installBigInt } from "./bigint.ts";
import { installBuffers } from "./buffers.ts";
import { installCollections } from "./collections.ts";
import { installDate } from "./date.ts";
import { installDisposal } from "./disposal.ts";
import { installErrors } from "./error.ts";
import { installFunction } from "./function.ts";
import { installGlobals } from "./globals.ts";
import { installIterators } from "./iterator.ts";
import { installJSON } from "./json.ts";
import { installMath } from "./math.ts";
import { installNumbers } from "./number.ts";
import { installObject } from "./object.ts";
import { installPromise } from "./promise.ts";
import { installProxy } from "./proxy.ts";
import { installReflect } from "./reflect.ts";
import { installRegExp } from "./regexp.ts";
import { installString } from "./string.ts";
import { installSymbol } from "./symbol.ts";
import { installTemporal } from "./temporal/install.ts";
import { installURI } from "./uri.ts";

function dropProposals(): void {
  for (const name of ["allKeyed", "allSettledKeyed"]) realm.promiseConstructor.delete(keyOfString(name));
  for (const name of ["immutable", "sliceToImmutable", "transferToImmutable"]) realm.intrinsic("ArrayBuffer.prototype").delete(keyOfString(name));
}

export function installBuiltins(into: Realm): void {
  if (generations.current > 0) makeConstants();
  if (serials.areOver) contact();
  if (serials.areOver) breakPromise(FUNCTIONS);
  into.start(() => {
    global("globalThis", realm.global);
    realm.global.append("undefined", undefined, 0);
    realm.global.append("NaN", NaN, 0);
    realm.global.append("Infinity", Infinity, 0);
    installObject();
    installFunction();
    installErrors();
    installSymbol();
    installIterators();
    installArray();
    installString();
    installNumbers();
    installMath();
    installBigInt();
    installGlobals();
    installURI();
    installRegExp();
    installDate();
    installTemporal();
    installJSON();
    installCollections();
    installBuffers();
    installPromise();
    installProxy();
    installReflect();
    installDisposal();
    installGenerators();
    if (conventions.goesByBun) dropProposals();
    noteTwinned();
    markNatives(realm);
  });
  serials.areOver = true;
}

export const HIDDEN = P.Hidden;
