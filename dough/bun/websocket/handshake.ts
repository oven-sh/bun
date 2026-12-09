"use dough";
import { brief, latin1, narrowBytes } from "dough";
import { Digest, digestOf } from "../crypto/hash.ts";
import { fillQuickly } from "../crypto/random.ts";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function base64(bytes: Uint8Array): string {
  const text = new Uint8Array(Math.trunc((bytes.length + 2) / 3) * 4).fill(61);
  for (let i = 0, at = 0; i < bytes.length; i += 3, at += 4) {
    const left = bytes.length - i;
    const n = (bytes[i] << 16) | (left > 1 ? bytes[i + 1] << 8 : 0) | (left > 2 ? bytes[i + 2] : 0);
    for (let k = 0; k < 4 && k <= left; k++) text[at + k] = ALPHABET.charCodeAt((n >> (18 - 6 * k)) & 63);
  }
  return latin1(text);
}

export function acceptFor(key: string): string {
  return brief(() => base64(digestOf(Digest.Sha1, narrowBytes(key.slice(0, 64) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11", 0))));
}

const entropy = new Uint8Array(4096);
let used = entropy.length;

export function randomBytes(count: u8): View<Uint8Array> {
  if (used + count > entropy.length) {
    fillQuickly(entropy);
    used = 0;
  }
  used += count;
  return entropy.subarray(used - count, used);
}

const MOST_BITS = 15;

/** What has been agreed on for `permessage-deflate`. 0 bits: each message stands for itself. */
export class Agreement {
  constructor(
    readonly serverBits: u8,
    readonly clientBits: u8,
    /** How far back the server may refer, also within a message */
    readonly serverLimit: u8,
    readonly clientLimit: u8,
    readonly response: string,
  ) {}
}

/** -1: it is not there. */
class Parameters {
  serverForgets = false;
  clientForgets = false;
  serverBits = -1;
  clientBits = -1;

  /** Null if it is not valid. */
  static parse(text: string, isOffer: boolean): Parameters | null {
    const parts = text.split(";").map(part => part.trim());
    if (parts[0] !== "permessage-deflate") return null;
    const p = new Parameters();
    for (const part of parts.slice(1)) {
      const equals = part.indexOf("=");
      const name = equals < 0 ? part : part.slice(0, equals);
      const value = part.slice(equals + 1);
      const digits = value.length > 1 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
      const bits = equals < 0 ? -1 : "8 9 10 11 12 13 14 15".split(" ").indexOf(digits) + 8;
      if (bits === 7) return null;
      if (name === "server_no_context_takeover" && bits < 0 && !p.serverForgets) p.serverForgets = true;
      else if (name === "client_no_context_takeover" && bits < 0 && !p.clientForgets) p.clientForgets = true;
      else if (name === "server_max_window_bits" && bits > 0 && p.serverBits < 0) p.serverBits = bits;
      else if (name === "client_max_window_bits" && (bits > 0 || isOffer) && p.clientBits < 0) p.clientBits = bits < 0 ? MOST_BITS : bits;
      else return null;
    }
    return p;
  }
}

export function negotiate(offers: string, serverBits: u8, clientBits: u8): Agreement | null {
  for (const text of offers.split(",")) {
    const offer = Parameters.parse(text, true);
    if (offer === null) continue;
    let server = offer.serverForgets ? 0 : serverBits;
    let client = offer.clientForgets ? 0 : clientBits;
    if (offer.serverBits >= 0 && server === 0 && offer.serverBits < MOST_BITS) continue;
    if (offer.serverBits >= 0) server = Math.min(server, offer.serverBits);
    if (offer.clientBits >= 0) client = Math.min(client, offer.clientBits);
    else if (client < MOST_BITS) client = 0;
    let response = "permessage-deflate";
    if (client < MOST_BITS) response += client === 0 ? "; client_no_context_takeover" : "; client_max_window_bits=" + client;
    if (server === 0) response += "; server_no_context_takeover";
    if (offer.serverBits >= 0 || (server > 0 && server < MOST_BITS)) response += "; server_max_window_bits=" + (server || MOST_BITS);
    return new Agreement(server, client, server || MOST_BITS, client || MOST_BITS, response);
  }
  return null;
}

export function agreedIn(given: string): Agreement | null {
  const p = Parameters.parse(given, false);
  if (p === null) return null;
  const server = p.serverBits < 0 ? MOST_BITS : p.serverBits;
  const client = p.clientBits < 0 ? MOST_BITS : p.clientBits;
  let response = "permessage-deflate";
  if (p.serverForgets) response += "; server_no_context_takeover";
  if (p.clientForgets) response += "; client_no_context_takeover";
  if (server < MOST_BITS) response += "; server_max_window_bits=" + server;
  if (client < MOST_BITS) response += "; client_max_window_bits=" + client;
  return new Agreement(p.serverForgets ? 0 : server, p.clientForgets ? 0 : client, server, client, response);
}

/** Safari 15.0 to 15.3 */
export function hasBrokenCompression(agent: string): boolean {
  const at = agent.indexOf(" Version/15.") + 12;
  const end = agent.indexOf(" ", at);
  const minor = agent.slice(at, end);
  return at >= 12 && end > at && "0123".includes(minor.slice(-1)) && minor.slice(0, -1).replaceAll("0", "") === "" && agent.includes(" Safari/", end);
}
