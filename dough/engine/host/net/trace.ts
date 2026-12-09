"use dough";
// Tells the `undici:*` channels of node:diagnostics_channel of the steps of a request. See js/bun/internal-undici_channels.js.
import { asciiLower, latin1 } from "dough";
import { Onlooker } from "../../../bun/http/client.ts";
import { Fields, FieldValue, Name, scanFields } from "../../../bun/http/fields.ts";
import { ResponseHead } from "../../../bun/http/response-head.ts";
import { Parts } from "../../../bun/http/url.ts";
import { Address, Family } from "../../../bun/net/address.ts";
import { soon, Task } from "../../../bun/net/poller.ts";
import * as E from "../../index.ts";
import { JSObject } from "../../index.ts";
import type { JS } from "../../index.ts";
import { hooks } from "../diagnostics.ts";
import { strings } from "../system.ts";
import { textOf } from "./blob.ts";
import { newNodeBuffer, newUint8Array, quietly } from "./shared.ts";

const enum Step {
  WantedChunks,
  Create,
  Connecting,
  HeadSent,
  BodyChunkSent,
  BodySent,
  ResponseHead,
  BodyChunkReceived,
  ResponseEnd,
  Error,
  Abort,
}

class News {
  constructor(readonly words: () => JS[]) {}
}

class Telling extends Task {
  constructor(private readonly trace: Trace) {
    super();
  }

  run(): void {
    this.trace.isDue = false;
    this.trace.tell();
  }
}

/** Undefined for both if it is none on a network */
export function placeOf(address: Address | null): JS[] {
  return address?.family === Family.V4 || address?.family === Family.V6 ? [address.ip, address.port] : [undefined, undefined];
}

function asFrames(head: string): string {
  const [first, ...lines] = head.split("\r\n");
  const [method, path] = first.split(" ");
  let text = ":method: " + method + "\r\n:scheme: https\r\n:path: " + path + "\r\n";
  for (const line of lines.filter(each => each !== "")) {
    const spelled = line.slice(0, line.indexOf(":")), name = asciiLower(spelled) ?? spelled;
    if (name === "connection" || name === "transfer-encoding") continue;
    text += (name === "host" ? ":authority" : name) + line.slice(name.length) + "\r\n";
  }
  return text;
}

export class Trace extends Onlooker {
  isDue = false;
  /** As it is shown */
  head = "";
  readonly wantsReceived: boolean;
  private readonly wantsSent: boolean;
  private readonly news: News[] = [];
  private isTelling = false;
  /** The asynchronous context of the caller, unless it may lead to what has to be collectable */
  private context: JS = E.asyncContext.current;
  private weakly: E.JSWeakRef | null = null;
  private readonly ties: E.WeakTable = new E.WeakTable();

  private constructor(private readonly publish: JS) {
    super();
    const wanted = E.toInt32(E.call1(publish, undefined, Step.WantedChunks));
    this.wantsSent = (wanted & 1) !== 0;
    this.wantsReceived = (wanted & 2) !== 0;
  }

  /** Null if nobody is subscribed */
  static begin(): Trace | null {
    const hook = hooks.size === 0 ? undefined : hooks.get("undici:request");
    return hook === undefined ? null : new Trace(E.call0(hook, undefined));
  }

  private call(words: JS[]): JS {
    const before = E.asyncContext.current;
    E.asyncContext.current = this.context ?? this.weakly?.deref();
    try {
      return E.callWith(this.publish, undefined, words);
    } finally {
      E.asyncContext.current = before;
    }
  }

  /** The fields to send in place of `fields`, or null. The caller of the first keeps what a subscriber enters. */
  create(isFirst: boolean, method: string, url: Parts, fields: string[], hasBody: boolean, length: JS): Fields | null {
    const origin = (url.isSecure ? "https://" : "http://") + url.host;
    const words: JS[] = [Step.Create, method, origin, url.target, strings(fields), hasBody, length];
    const changed = isFirst ? E.callWith(this.publish, undefined, words) : this.call(words);
    if (isFirst) this.context = E.asyncContext.current;
    if (!(changed instanceof JSObject)) return null;
    const all = E.listFrom(changed).map(v => E.toStr(v));
    const made = new Fields();
    for (let i = 0; i + 1 < all.length; i += 2) {
      const name = Name.of(all[i]);
      const value = FieldValue.of(all[i + 1]);
      if (name !== null && value !== null) made.append(name, value);
    }
    return made;
  }

  /** The request ends when `reader` is collected. Null: somebody waits for its end. */
  tieTo(reader: JSObject | null): void {
    const context = this.context ?? this.weakly?.deref();
    if (!(context instanceof JSObject)) return;
    this.weakly ??= new E.JSWeakRef(E.NO_SHAPE, context);
    this.context = reader === null ? context : undefined;
    if (reader !== null) this.ties.set(reader, context);
  }

  private note(words: Own<() => JS[]>): void {
    this.news.push(new News(words));
    if (!this.isDue) soon(new Telling(this));
    this.isDue = true;
  }

  tell(): void {
    if (this.isTelling) return;
    this.isTelling = true;
    for (let next = this.news.shift(); next !== undefined; next = this.news.shift()) {
      const told = next;
      quietly(() => void this.call(told.words()));
    }
    this.isTelling = false;
  }

  connecting(): void {
    this.note(() => [Step.Connecting]);
  }

  sentHead(remote: Address | null, local: Address | null, version: 1 | 2 | 3): void {
    const head = this.head;
    const places = placeOf(remote).concat(placeOf(local));
    this.note(() => [Step.HeadSent, version === 1 ? head : asFrames(head), version, ...places]);
  }

  sent(bytes: Uint8Array): void {
    if (!this.wantsSent || bytes.length === 0) return;
    const copy: Gc<Uint8Array> = bytes.slice();
    this.note(() => [Step.BodyChunkSent, newUint8Array(copy.slice())]);
  }

  sentAll(isAsDeclared: boolean): void {
    this.note(() => [Step.BodySent, isAsDeclared]);
  }

  answered(head: ResponseHead, bytes: Uint8Array): void {
    const all: Gc<Uint8Array> = bytes.slice();
    const { status, textStart, textEnd, fieldsStart } = head;
    this.note(() => {
      const fields: JS[] = [];
      const part = (from: usize, to: usize): JS => newNodeBuffer(all.slice(from, to));
      scanFields(all, fieldsStart, (name, colon, start, end) => fields.push(part(name, colon), part(start, end)) < 0);
      return [Step.ResponseHead, status, textOf(all.subarray(textStart, textEnd)), E.arrayOf(fields)];
    });
  }

  received(bytes: Uint8Array): void {
    if (!this.wantsReceived || bytes.length === 0) return;
    const copy: Gc<Uint8Array> = bytes.slice();
    this.note(() => [Step.BodyChunkReceived, newNodeBuffer(copy.slice())]);
  }

  ended(): void {
    this.note(() => [Step.ResponseEnd]);
  }

  /** `isAbort`: the caller has given up. */
  failed(error: JS, isAbort: boolean): void {
    this.note(() => [Step.Error, error, isAbort]);
  }

  /** What has not been told is dropped. */
  aborted(reason: JS): void {
    quietly(() => void this.call([Step.Abort, reason]));
  }
}

/** Without the empty line */
export function textOfHead(head: Uint8Array): string {
  return latin1(head.subarray(0, Math.max(head.length - 2, 0)));
}
