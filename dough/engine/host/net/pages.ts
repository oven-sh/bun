"use dough";
// What only the bundler can serve, see js/html-routes.js
import { CONTENT_LENGTH, ETAG, FieldValue, Name } from "../../../bun/http/fields.ts";
import { Method } from "../../../bun/http/request-head.ts";
import type { Status } from "../../../bun/http/status.ts";
import { Task } from "../../../bun/net/poller.ts";
import * as E from "../../index.ts";
import { JSObject } from "../../index.ts";
import type { JS } from "../../index.ts";
import { builtin } from "../builtins.ts";
import { witness } from "../inspect-errors.ts";
import { bytesOf } from "../system.ts";
import { translated } from "../translated.ts";
import { blobFrom } from "./blob.ts";
import { fieldsFrom } from "./headers.ts";
import { Bundled, ResponseObject } from "./response.ts";
import { ServedRequest } from "./served-request.ts";
import { option, pages, quietly } from "./shared.ts";

function holdsPage(v: JS, depth: int): boolean {
  if (!(v instanceof JSObject) || v instanceof ResponseObject) return false;
  if (depth > 0 && (typeof option(v, "index") === "string" || option(v, "style") !== undefined)) return true;
  return depth < 2 && E.enumerableKeys(v).some(key => holdsPage(v.getProp(key), depth + 1));
}

export function hasPages(options: JS): boolean {
  if (translated.exports === null || !(options instanceof JSObject)) return false;
  return (
    translated.entry !== "" || E.toBoolean(option(options, "app")) || holdsPage(option(options, "routes") ?? option(options, "static"), 0)
  );
}

export function askPages(name: Atom, ...values: JS[]): JS {
  return E.callWith(E.getV(builtin("internal/html-routes"), name), undefined, values);
}

export function hasDevelopmentServer(site: JSObject | null): boolean {
  return site !== null && askPages("isHot", site) === true;
}

/** What the bundler has made, for a route */
export function bundled(fields: JS, body: JS): Bundled {
  const response = new Bundled();
  response.fields = fieldsFrom(fields);
  response.body = blobFrom(body, false);
  return response;
}

/** As the bundler's servers write it. Without a body, the fields say what there is to say about its length. */
export function answerPage(request: ServedRequest, status: Status, reason: string, given: JS, body: JS, closes: boolean): void {
  const texts = E.listFrom(given).map(it => E.toStr(it)), bytes = body === undefined ? null : bytesOf(body, "body");
  const serving = request.serving;
  if (serving === null) return;
  const head = serving.startAs(status, reason);
  if (head === null) return;
  for (let i = 0; i + 1 < texts.length; i += 2) {
    const name = Name.of(texts[i]), value = FieldValue.of(texts[i + 1]);
    if (name === null || value === null) continue;
    if (name.lower === texts[i]) head.field(name, value);
    else head.spelledField(name, value);
  }
  if (closes) head.closeAfterwards();
  if (texts.includes(ETAG.lower) || texts.includes(ETAG.spelled)) serving.server.advertise(serving.connection);
  if (bytes !== null && request.method !== Method.Head) return head.endWithCopy(bytes);
  if (bytes !== null) head.spelledField(CONTENT_LENGTH, FieldValue.number(bytes.length));
  head.endBare();
}

/** About what `report` prints */
export function errorPage(message: () => string, report: () => void): string {
  const { seen, messages } = witness;
  witness.seen = [];
  witness.messages = [];
  report();
  const exceptions = E.arrayOf(witness.seen ?? []), complaints = E.arrayOf(witness.messages ?? []);
  witness.seen = seen;
  witness.messages = messages;
  const text = message();
  return E.attempt(() => E.toStr(pages.call("errorPage", text, exceptions, complaints)), () => text);
}

export class ClosePages extends Task {
  constructor(private readonly pages: JSObject) {
    super();
  }

  run(): void {
    quietly(() => void askPages("close", this.pages));
  }
}
