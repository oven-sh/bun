"use dough";
// From runtime/valkey_jsc/protocol_jsc.rs and valkey/command.rs
import { latin1, validUtf8 } from "dough";
import { Reply } from "../../../bun/valkey/client.ts";
import { Kind } from "../../../bun/valkey/reader.ts";
import type { Reader } from "../../../bun/valkey/reader.ts";
import * as E from "../../index.ts";
import { JSObject, Loose, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { builtin } from "../builtins.ts";
import { decode, Encoding } from "../text.ts";
import { copyOf, newNodeBuffer } from "./shared.ts";

export function coded(code: string, message: string): JSObject {
  return E.toObject(E.call2(E.getV(builtin("internal/errors"), "withCode"), undefined, code, message));
}

export function redisError(code: string, message: string): JSObject {
  const name = (): string => code.split("_").map(word => word[0] + word.slice(1).toLowerCase()).join("");
  return coded("ERR_REDIS_" + code, message || "Valkey error: " + name());
}

function isText(r: Reader, bytes: Uint8Array, key: usize): boolean {
  return r.kinds[key] <= Kind.BigNumber ? validUtf8(r.bytesOf(bytes, key)) !== null : r.kinds[key] < Kind.Array;
}

/** The keys of an object are text. */
function hasBinaryKey(r: Reader, bytes: Uint8Array, at: usize): boolean {
  for (let i = at, end = r.after(at); i < end; i++) {
    if (r.kinds[i] !== Kind.Map) continue;
    for (let key = i + 1; key < r.ends[i]; key = r.after(r.after(key))) if (!isText(r, bytes, key)) return true;
  }
  return false;
}

function isInteger(text: Uint8Array): boolean {
  const digits = text.subarray(text.length > 0 && text[0] === 45 ? 1 : 0);
  return digits.length > 0 && digits.every(byte => byte >= 48 && byte <= 57);
}

function textOrBuffer(text: Uint8Array, isBuffer: boolean): JS {
  "use inline";
  return isBuffer ? newNodeBuffer(copyOf(text)) : decode(text, Encoding.Utf8);
}

function listOf(r: Reader, from: usize, to: usize, each: (at: usize) => JS): JSObject {
  "use inline";
  const all = E.newArray([]);
  for (let at = from; at < to; at = r.after(at)) E.createIndex(all, all.elems.length, each(at));
  return all;
}

function pairsOf(r: Reader, bytes: Uint8Array, map: usize, reply: Reply): JSObject {
  const all = E.newArray([]);
  for (let key = map + 1; key < r.ends[map]; key = r.after(r.after(key))) {
    const isBytes = r.kinds[key] <= Kind.BigNumber && !isText(r, bytes, key);
    const first = isBytes ? textOrBuffer(r.bytesOf(bytes, key), true) : valueOf(r, bytes, key, reply, true);
    E.createIndex(all, all.elems.length, E.newArray([first, valueOf(r, bytes, r.after(key), reply, true)]));
  }
  return all;
}

export function valueOf(r: Reader, bytes: Uint8Array, at: usize, reply: Reply = Reply.Value, makesPairs: boolean = false): JS {
  const kind = r.kinds[at];
  switch (kind) {
    case Kind.Simple:
      return textOrBuffer(r.bytesOf(bytes, at), reply === Reply.Buffer);
    case Kind.Bulk:
    case Kind.Verbatim:
      return textOrBuffer(r.bytesOf(bytes, at), reply >= Reply.Binary);
    case Kind.Error:
      return redisError("SERVER_ERROR", decode(r.bytesOf(bytes, at), Encoding.Utf8));
    case Kind.BigNumber: {
      const text = r.bytesOf(bytes, at);
      if (reply === Reply.Buffer || !isInteger(text)) return textOrBuffer(text, reply === Reply.Buffer);
      return E.bigFromString(latin1(text));
    }
    case Kind.Integer:
    case Kind.Double:
      return r.numbers[at];
    case Kind.Boolean:
      return r.numbers[at] === 1;
    case Kind.Null:
      return null;
  }
  const end = r.ends[at];
  if (kind === Kind.Array && reply === Reply.Page) {
    const replyAt = (i: usize): Reply => (i === at + 1 && r.kinds[i] === Kind.Bulk ? Reply.Value : Reply.Binary);
    return listOf(r, at + 1, end, i => valueOf(r, bytes, i, replyAt(i), makesPairs));
  }
  if (kind === Kind.Array || kind === Kind.Set) return listOf(r, at + 1, end, i => valueOf(r, bytes, i, reply, makesPairs));
  if (kind === Kind.Map && makesPairs) return pairsOf(r, bytes, at, reply === Reply.Page ? Reply.Binary : reply);
  const o = new Loose(E.rootShape(null));
  if (kind === Kind.Push) {
    o.append("type", textOrBuffer(r.bytesOf(bytes, at + 1), false), P.All);
    o.append("data", listOf(r, at + 2, end, i => valueOf(r, bytes, i, reply, makesPairs)), P.All);
    return o;
  }
  for (let key = at + 1; key < end; key = r.after(r.after(key))) {
    const name = valueOf(r, bytes, key), value = valueOf(r, bytes, r.after(key), reply);
    o.create(E.toKey(name), value);
  }
  return o;
}

export function isRefused(r: Reader, bytes: Uint8Array, at: usize, reply: Reply): boolean {
  return (reply === Reply.Binary || reply === Reply.Page) && hasBinaryKey(r, bytes, at);
}

/** The command has run, so the data goes along. */
export function refusalOf(r: Reader, bytes: Uint8Array, at: usize, reply: Reply): JS {
  const value = valueOf(r, bytes, at, reply, true);
  const why = "The reply has a key that is not UTF-8 text, which an object cannot hold. error.reply has it as [key, value] pairs";
  const error = coded("ERR_ENCODING_INVALID_ENCODED_DATA", why);
  error.append("reply", value, P.Hidden);
  return error;
}

/** Each is converted, or refused, on its own. */
export function resultsOf(r: Reader, bytes: Uint8Array, replies: Reply[]): JS {
  let i = 0;
  return listOf(r, 1, r.ends[0], at => {
    const reply = replies[i++];
    return isRefused(r, bytes, at, reply) ? refusalOf(r, bytes, at, reply) : valueOf(r, bytes, at, reply);
  });
}
