"use dough";
import { Digest, digestOf } from "../../../bun/crypto/hash.ts";
import type { Bytes } from "../../../bun/crypto/reader.ts";
import { groupsNamed, newSuites } from "../../../bun/crypto/tls-suites.ts";
import { Refusal, TlsContext, TlsOptions } from "../../../bun/crypto/tls-context.ts";
import { Security } from "../../../bun/quic/tls.ts";
import * as E from "../../index.ts";
import { realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { joined, refuse, utf8 } from "../net/shared.ts";
import { usualAuthorities } from "../net/tls-options.ts";
import { errorWithCode } from "../system.ts";
import { bytewise, flagIn, textIn, valueIn } from "./shared.ts";

function pems(v: JS): string[] {
  const all: string[] = [];
  for (const each of E.isArray(v) ? E.listFrom(v) : [v]) {
    const text = bytewise(each);
    if (text !== null) all.push(text.split("\0")[0]);
  }
  return all;
}

function listed(all: string[]): string {
  return joined(all.map(each => each + "\0"), "");
}

const LIST = "-----BEGIN X509 CRL-----";

function eachList(pem: string): string[] {
  const parts = pem.split(LIST);
  return parts.length === 1 ? parts : parts.slice(1).map(part => LIST + part);
}

function fail(reason: string): never {
  throw errorWithCode(realm.errorProto, "ERR_INVALID_STATE", "Failed to create TLS context: " + reason);
}

/** Each is preceded by its length. */
function protocols(wire: string): string[] {
  const all: string[] = [];
  for (let at = 0; at < wire.length; at += wire.charCodeAt(at) + 1) all.push(wire.slice(at + 1, at + 1 + wire.charCodeAt(at)));
  return all;
}

export class Config {
  readonly options = new TlsOptions();
  readonly serverName: string;
  readonly logsKeys: boolean;
  takesEarlyData: boolean;
  private readonly ciphers: string[];

  constructor(
    from: JS,
    private readonly isServer: boolean,
  ) {
    const { options } = this;
    const ca = valueIn(from, "ca"), trusted = ca === undefined ? usualAuthorities() : listed(pems(ca));
    options.ca = trusted ?? "";
    options.trustsNobody = trusted === "";
    options.namesCa = ca !== undefined;
    options.alpn = protocols(bytewise(valueIn(from, "alpn")) ?? "");
    if (options.alpn.length === 0 && !isServer) options.alpn = ["h3"];
    this.serverName = textIn(from, "servername") ?? "localhost";
    if (this.serverName.includes("\0")) refuse("servername must not contain null bytes");
    options.cert = listed(pems(valueIn(from, "certs")));
    options.key = listed(pems(valueIn(from, "keys")));
    options.crl = listed(pems(valueIn(from, "crl")).flatMap(eachList));
    options.rejectUnauthorized = flagIn(from, "verifyPeerStrict", false) || isServer;
    options.ignoresHost = !flagIn(from, "verifyHostname", false);
    options.requestCert = flagIn(from, "verifyClient", false) && isServer;
    this.logsKeys = flagIn(from, "keylog", false);
    this.takesEarlyData = flagIn(from, "enableEarlyData", true);
    this.ciphers = textIn(from, "ciphers")?.split(":") ?? [];
    options.ecdhCurve = textIn(from, "groups") ?? options.ecdhCurve;
    options.minVersion = options.maxVersion = 0x304;
  }

  /** Null if only some are */
  get isHttp(): boolean | null {
    const count = this.options.alpn.filter(name => name === "h3" || name.startsWith("h3-")).length;
    return count === this.options.alpn.length ? true : count === 0 ? false : null;
  }

  /** A resumed handshake checks no certificate, so this covers all that decides which server is accepted. */
  digest(): Bytes {
    const { options } = this;
    return digestOf(Digest.Sha256, utf8(joined(options.parts().concat([this.serverName, String(options.ignoresHost)]), "\0")));
  }

  private context(): TlsContext {
    try {
      const made = new TlsContext(this.options.copy());
      made.shared.rules.stopsAtFirst = true;
      if (!this.isServer && !this.options.ignoresHost) made.shared.rules.host = this.serverName;
      return made;
    } catch (e) {
      if (e instanceof Refusal) fail(e.message === "Failed to parse CRL" ? "Invalid CRL" : e.reason || e.message);
      throw e;
    }
  }

  build(): Security {
    if (groupsNamed(this.options.ecdhCurve) === null) fail("invalid TLS groups list");
    if (!this.isServer && !this.options.ignoresHost && this.serverName === "") fail("verifyHostname requires a non-empty servername");
    const made = new Security(this.context());
    const named = newSuites().filter(suite => this.ciphers.includes(suite.name));
    if (named.length > 0 && !named.some(suite => suite.isChaCha)) {
      made.suites = named.length === 1 && named[0].keySize === 32 ? named.slice() : newSuites().filter(suite => !suite.isChaCha);
    }
    made.takesEarlyData = this.takesEarlyData;
    made.logsKeys = this.logsKeys;
    return made;
  }
}
