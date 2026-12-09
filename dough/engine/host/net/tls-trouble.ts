"use dough";
import { isFor } from "../../../bun/crypto/chain.ts";
import { Tls, TlsState } from "../../../bun/crypto/tls.ts";
import { Certificate } from "../../../bun/crypto/x509.ts";
import * as E from "../../index.ts";
import { JSObject, P, realm } from "../../index.ts";
import { errorOfSystem } from "../system.ts";
import { certificates, newError, newNodeBuffer } from "./shared.ts";
import { FLAWS, inWords, LIBRARIES, lookUp, ONLY_FOR_FETCH } from "./tls-words.ts";

export const WRONG_NAME = "ERR_TLS_CERT_ALTNAME_INVALID";
const NO_ISSUER = "UNABLE_TO_GET_ISSUER_CERT";

/** As OpenSSL puts it */
export function libraryError(library: string, reason: string): JSObject {
  const e = newError(inWords(library, reason));
  e.append("library", lookUp(LIBRARIES, library).slice(3), P.All);
  e.append("function", "OPENSSL_internal", P.All);
  e.append("reason", reason, P.All);
  e.append("code", (library === "SSL" ? "ERR_" : "ERR_OSSL_") + library + (library === "" ? "" : "_") + reason, P.All);
  return e;
}

export function isRightPeer(tls: Tls): boolean {
  try {
    return tls.peerCertificates.length > 0 && isFor(new Certificate(tls.peerCertificates[0]), tls.serverName);
  } catch {
    return false;
  }
}

/** What there is to say against a connection */
export class Trouble {
  constructor(
    readonly code: string,
    readonly message: string,
    /** `fetch` has names for more. */
    readonly exactCode: string = code,
  ) {}

  /** The peer does not speak the protocol, or has given up. */
  get isProtocolError(): boolean {
    return this.code === "EPROTO";
  }

  static named(code: string): Trouble {
    if (lookUp(ONLY_FOR_FETCH, code) !== "") return new Trouble("UNSPECIFIED", lookUp(ONLY_FOR_FETCH, code), code);
    return new Trouble(code, lookUp(FLAWS, code) || "unknown certificate verification error", code === "UNSPECIFIED" ? "UNKNOWN_CERTIFICATE_VERIFICATION_ERROR" : code);
  }

  static ofLeaving(): Trouble {
    return new Trouble("ECONNRESET", "Client network socket disconnected before secure TLS connection was established");
  }

  static of(tls: Tls): Trouble | null {
    return tls.state === TlsState.Failed ? Trouble.called(tls.error?.code ?? "", tls) : Trouble.withPeerOf(tls);
  }

  static withPeerOf(tls: Tls): Trouble | null {
    return Trouble.called(tls.peerCertificates.length === 0 ? NO_ISSUER : tls.authorizationError, tls);
  }

  static called(code: string, tls: Tls): Trouble | null {
    if (code === "") return null;
    if (code === "ERR_SSL_SSLV3_ALERT_CLOSE_NOTIFY") return Trouble.ofLeaving();
    if (code.startsWith("ERR_SSL_")) return new Trouble("EPROTO", inWords("SSL", code.slice(8)));
    if (code !== WRONG_NAME) return Trouble.named(code);
    return new Trouble(code, E.attempt<string>(() => E.toStr(certificates.call("mismatch", tls.serverName, newNodeBuffer(tls.peerCertificates[0].slice()))), () => code));
  }

  toError(): JSObject {
    return errorOfSystem(realm.errorProto, this.message, this.code, "", "", "", 0);
  }
}
