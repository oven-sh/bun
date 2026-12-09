"use dough";
import { latin1 } from "dough";
import { Question } from "../../../bun/http/client.ts";
import { Offer, Place } from "../../../bun/http/pool.ts";
import { lowered } from "../../../bun/net/ascii.ts";
import * as E from "../../index.ts";
import type { JS } from "../../index.ts";
import { Plan } from "./fetch-call.ts";
import { files, newUint8Array, quietly, variable } from "./shared.ts";
import { usual } from "../translated.ts";

export const enum Verbosity {
  None,
  Fields,
  Curl,
}

export function verbosityFrom(v: JS): Verbosity {
  if (v !== undefined) return v === "curl" ? Verbosity.Curl : v === true ? Verbosity.Fields : Verbosity.None;
  const told = usual.isVerbose ? "1" : lowered(variable("BUN_CONFIG_VERBOSE_FETCH"));
  return told === "curl" ? Verbosity.Curl : told === "1" || told === "true" ? Verbosity.Fields : Verbosity.None;
}

export function showRequest(plan: Plan, question: Question, place: Place): void {
  const version = place.offer === Offer.Three ? "HTTP/3" : place.offer === Offer.Two ? "HTTP/2" : "HTTP/1.1";
  const body = plan.verbosity === Verbosity.Curl ? newUint8Array(question.body?.bytes.slice() ?? new Uint8Array(0)) : undefined;
  const target = version + " " + plan.url.href + (place.tls?.options.rejectUnauthorized === false ? " -k" : " ");
  quietly(() => process.stderr.write(E.toStr(files.call("showRequest", latin1(question.head.bytes), target, body))));
}

export function showResponse(head: Uint8Array): void {
  quietly(() => process.stderr.write(E.toStr(files.call("showResponse", latin1(head)))));
}
