"use dough";
// What js/test.js makes `bun:test` of.
import * as E from "../../engine/index.ts";
import { JSObject, P } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { expose, typeError } from "../../engine/host/system.ts";
import { makeExpect, makeExpectTypeOf } from "./expect.ts";
import { current } from "./file.ts";
import { callerPath } from "./module-api.ts";
import { runner } from "./runner.ts";
import { HOOKS, newDeclarer, newHook } from "./scopes.ts";
import { Mode, settings } from "./tree.ts";
import { lookAtOutput } from "./output.ts";

function setDefaultTimeout(ms: JS): JS {
  if (typeof ms !== "number") throw typeError("setTimeout() expects a number (milliseconds)");
  const timeout = ms > 0 && ms < 4294967295 ? (Math.max(Math.trunc(ms), 1) as int) : 0;
  if (runner.isLoadingPreload) settings.timeout = timeout;
  else settings.timeoutOfFile = timeout;
  return undefined;
}

export function newTesting(): JSObject {
  lookAtOutput();
  const t = E.newObject();
  for (const name of ["test", "describe"]) {
    t.append(name, newDeclarer(name, name === "describe", Mode.Normal), P.All);
    t.create(E.keyOfString("x" + name), newDeclarer("x" + name, name === "describe", Mode.Skip));
  }
  for (const [hook, name] of HOOKS.entries()) t.create(E.keyOfString(name), newHook(hook));
  t.append("expect", makeExpect(), P.All);
  t.append("expectTypeOf", makeExpectTypeOf(), P.All);
  runner.isInPreload = () => runner.isLoadingPreload || current.file?.isInHookOfPreload() === true;
  for (const name of ["setDefaultTimeout", "setTimeout"]) expose(t, name, 1, (self, args) => setDefaultTimeout(args.at(0)));
  expose(t, "pathOfFile", 0, () => current.file?.path);
  expose(t, "pathOfCaller", 0, () => callerPath());
  return t;
}
