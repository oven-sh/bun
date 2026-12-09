"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { boxed } from "../../../rust/pointers.ts";
import { callInternal } from "../../../rust/script.ts";
import { pinned } from "../../../rust/vec.ts";
import { type JSValue, jsValueOf } from "../jsc/js-value.ts";
import { callCheckSlow } from "../jsc/top-exception-scope.ts";
import { u8Given, u8sGiven } from "../outside.ts";
import { LocalKey } from "../std/thread/local.ts";
import { sslConfigFromJs } from "../../runtime/hw-exports.ts";
import { RareData, type SQLErrorClass, SqlRuntimeHooks } from "../../sql-jsc/jsc.ts";
import "../../resolver/tables.ts";
import "../../runtime/api/archive.ts";
import "../../runtime/bake/router/index.ts";
import "../../runtime/jsc-hooks.ts";
import "../../runtime/server/htmlbundle.ts";

let RARE_HERE: PerThread<Pinned<LocalKey<Pinned<RareData>>> | null> = null;
function RARE(): Pinned<LocalKey<Pinned<RareData>>> {
  return (RARE_HERE ??= pinned(new LocalKey<Pinned<RareData>>(RAREAtFirst())));
}

let HOOKS_HERE: PerThread<Pinned<LocalKey<SqlRuntimeHooks>> | null> = null;
function HOOKS(): Pinned<LocalKey<SqlRuntimeHooks>> {
  return (HOOKS_HERE ??= pinned(new LocalKey<SqlRuntimeHooks>(HOOKSAtFirst())));
}

export function hooks(): SqlRuntimeHooks {
  return HOOKS().value;
}

export function createSqlError(class_: SQLErrorClass, message: Bytes): JSValue {
  return callCheckSlow<JSValue>(() => jsValueOf(callInternal("sqlError", [u8Given(class_), u8sGiven(message)])));
}

function HOOKSAtFirst(): SqlRuntimeHooks {
  "use inline";
  return boxed<SqlRuntimeHooks>(
    new SqlRuntimeHooks(given => {
      return RARE().value;
    }, sslConfigFromJs),
  ).value;
}

function RAREAtFirst(): Pinned<RareData> {
  return RareData.default();
}
