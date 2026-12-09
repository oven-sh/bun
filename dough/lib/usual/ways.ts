// How `fetch`, `WebSocket` and `Bun.serve` get to the other side
import { Credentials, Refusal, Tls, TlsContext, TlsOptions, TlsState } from "../../bun/crypto/tls.ts";
import { Fields } from "../../bun/http/fields.ts";
import { Place } from "../../bun/http/pool.ts";
import { exemptionsBy, isExempt, Proxy, proxyNamedBy } from "../../bun/http/proxy.ts";
import { Parts } from "../../bun/http/url.ts";
import { FLAWS, inWords, lookUp, ONLY_FOR_FETCH } from "../../engine/host/net/tls-words.ts";
import { $CodedError, $CodedTypeError } from "./coded.ts";
import { $withBytes } from "./digests.ts";
import { readFileSync } from "./node-fs.ts";
import { URL } from "./url.ts";

export const WRONG_NAME = "ERR_TLS_CERT_ALTNAME_INVALID";
const VERSIONS = ["TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"];

export function option(options, name) {
  return options != null && typeof options === "object" && name in options ? options[name] : undefined;
}

export function mustLack(options, name): void {
  if ($isDynamic(options) || $kindOf(options) === $Kind.Record) check(option(options, name) === undefined);
  else if (options != null && typeof options === "object" && name in options) $refuse("The library does not have this option");
}

export function variable(name: Atom): string {
  return process.env[name] ?? "";
}

function pemIn<T>(given: T): string {
  return $asMade(given, (it): string => {
    if ($kindOf(it) === $Kind.List) {
      let all = "";
      for (const each of it) all += pemIn(each);
      return all;
    }
    return (typeof it === "string" ? it : $hasMember(it, "$contents") ? $decodeUtf8(it.$contents()) : $withBytes(it, "utf8", bytes => $decodeUtf8(bytes))).split("\0")[0] + "\0";
  });
}

function pemFor(options, name, file): string | null {
  const path = option(options, file), given = option(options, name);
  return path != null ? pemIn(readFileSync(path)) : given == null ? null : pemIn(given);
}

function versionIn<T>(given: T, bound: string, otherwise: u16): u16 {
  if (typeof given === "number") return given >= 0x301 && given <= 0x304 ? given & 0xffff : otherwise;
  if (typeof given !== "string") return otherwise;
  if (!VERSIONS.includes(given)) throw new $CodedTypeError("ERR_TLS_INVALID_PROTOCOL_VERSION", '"' + given + '" is not a valid ' + bound + " TLS protocol version");
  return (0x301 + VERSIONS.indexOf(given)) & 0xffff;
}

export class Security {
  private readonly options = new TlsOptions();
  private made: Credentials | Refusal | null = null;
  readonly serverName: string;
  readonly rejects: boolean | undefined;

  constructor(given?) {
    mustLack(given, "checkServerIdentity"), mustLack(given, "secureOptions"), mustLack(given, "ALPNProtocols"), mustLack(given, "secureContext"), mustLack(given, "dhParamsFile");
    const { options } = this, ca = pemFor(given, "ca", "caFile"), curve: string = option(given, "ecdhCurve") ?? "auto";
    this.serverName = option(given, "serverName") ?? option(given, "servername") ?? "";
    this.rejects = option(given, "rejectUnauthorized") ?? undefined;
    options.requestCert = option(given, "requestCert") === true;
    options.isCaInFile = option(given, "caFile") != null;
    options.namesCa = !!ca;
    options.trustsNobody = ca === "";
    options.ca = ca ?? "";
    options.cert = pemFor(given, "cert", "certFile") ?? "";
    options.key = pemFor(given, "key", "keyFile") ?? "";
    check(!options.key.includes("ENCRYPTED"));
    options.crl = option(given, "crl") == null ? "" : pemIn(option(given, "crl"));
    options.ciphers = option(given, "ciphers") ?? null;
    options.sigalgs = option(given, "sigalgs") ?? "";
    if (curve !== "auto") options.ecdhCurve = curve;
    options.allowPartialTrustChain = option(given, "allowPartialTrustChain") === true;
    options.minVersion = versionIn(option(given, "minVersion"), "minimum", options.minVersion);
    options.maxVersion = versionIn(option(given, "maxVersion"), "maximum", options.maxVersion);
  }

  private settle(): Credentials | Refusal {
    try {
      return (this.made ??= new Credentials(this.options));
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      return (this.made = e);
    }
  }

  /** The same for those that can stand in for each other */
  get key(): string {
    return this.serverName + "\0" + this.options.parts().join("\0");
  }

  forClient(rejects: boolean, offersHttp: boolean): TlsContext | string {
    const made = this.settle(), options = this.options.copy();
    if (made instanceof Refusal) return made.message === "Failed to parse CRL" ? "InvalidCRL" : "FailedToOpenSocket";
    options.rejectUnauthorized = rejects;
    if (offersHttp) options.alpn = ["http/1.1"];
    options.asksForProofs = offersHttp;
    return new TlsContext(options, made);
  }

  forServer(speaks1: boolean, speaks2: boolean): TlsContext {
    const made = this.settle(), options = this.options.copy();
    if (made instanceof Refusal && made.reason === "") throw new Error("Failed to create HTTP server");
    if (made instanceof Refusal) throw new $CodedError((made.library === "SSL" ? "ERR_" : "ERR_OSSL_") + made.library + (made.library === "" ? "" : "_") + made.reason, inWords(made.library, made.reason));
    options.rejectUnauthorized = this.rejects ?? true;
    options.rejectsAfterwards = true;
    options.alpn = !speaks2 ? [] : speaks1 ? ["h2", "http/1.1"] : ["h2"];
    options.needsProtocol = !speaks1;
    return new TlsContext(options, made);
  }
}

let usual: Security | null = null;
/** Those of late, so that what the options say is not read anew for each request */
const known = new Map<string, Security>();

function remembered(it: Security): Security {
  const { key } = it, found = known.get(key) ?? it;
  known.delete(key);
  known.set(key, found);
  if (known.size > 16) known.delete(known.keys().next().value!);
  return found;
}

function proxyAt(text: string, fields: Fields, hasExemptions: boolean, isStrict: boolean): Proxy {
  return new Proxy(new Parts(new URL(text.includes("://") ? text : "http://" + text).href), fields, hasExemptions, isStrict);
}

export class Route {
  private security: Security | null = null;
  private proxy: Proxy | null = null;
  unix = "";

  constructor(
    options,
    private isDirect: boolean,
  ) {
    const tls = option(options, "tls"), proxy = option(options, "proxy"), unix: string = option(options, "unix") ?? "";
    if ($mentions("node:bun/secure") && tls != null) this.security = remembered(new Security(tls));
    if (unix !== "") this.unix = unix.startsWith("/") || unix.startsWith("\0") ? unix : process.cwd() + "/" + unix;
    if (proxy === false) this.isDirect = true;
    else if (proxy != null && proxy !== "") this.readProxy(proxy);
  }

  private readProxy<T>(given: T): void {
    mustLack(given, "tls");
    const text = $textOf(option(given, "url") ?? given), headers = option(given, "headers");
    if (!URL.canParse(text.includes("://") ? text : "http://" + text)) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "fetch() proxy URL is invalid");
    this.proxy = proxyAt(text, new Headers(headers).$fields, option(given, "respectNoProxy") !== false, !this.isDirect);
    this.isDirect = false;
  }

  proxyFor(url: Parts): Proxy | null {
    const named = this.isDirect || this.unix !== "" || this.proxy !== null ? "" : proxyNamedBy(variable, url.isSecure);
    const proxy = this.isDirect || this.unix !== "" ? null : (this.proxy ?? (named === "" ? null : proxyAt(named, new Fields(), true, true)));
    return proxy === null || (proxy.hasExemptions && isExempt(exemptionsBy(variable), url.hostname, url.port)) ? null : proxy;
  }

  placeFor(url: Parts, offersHttp: boolean): Place {
    const proxy = this.proxyFor(url), first = proxy?.url ?? url, isTunnel = proxy !== null && url.scheme !== "http", isNamed = proxy === null || isTunnel, isSecure = url.isSecure || first.isSecure;
    const rejects = this.security?.rejects ?? variable("NODE_TLS_REJECT_UNAUTHORIZED") !== "0", name = isNamed ? (this.security?.serverName ?? "") : "";
    const key = [this.unix, proxy?.key ?? "", isNamed ? url.scheme + url.host : "", isSecure ? (this.security?.key ?? "") + rejects : ""].join("\0");
    const place = new Place(first.hostname, first.port, this.unix, name || (isNamed ? url : first).bareHostname, key);
    if (isTunnel) place.tunnel = proxy!.connectTo(url);
    if (!isSecure) return place;
    if (!$mentions("node:bun/secure")) return check(false), place;
    const security = this.security ?? (usual ??= new Security()), context = security.forClient(rejects, offersHttp);
    if (typeof context === "string") return (place.unusable = context), place;
    if (!isTunnel || url.isSecure) place.tls = context;
    if (isTunnel && first.isSecure) place.tlsOfProxy = security.forClient(rejects, true) as TlsContext;
    place.resumes = rejects && offersHttp;
    return place;
  }
}

/** What there is to say against a connection */
export class Trouble {
  private constructor(
    readonly code: string,
    readonly message: string,
    /** `fetch` has names for more. */
    readonly exactCode: string,
  ) {}

  static of(tls: Tls): Trouble | null {
    const code = tls.state === TlsState.Failed ? (tls.error?.code ?? "") : "";
    if (code === "") return null;
    if (code === "ERR_SSL_SSLV3_ALERT_CLOSE_NOTIFY") return new Trouble("ECONNRESET", "Client network socket disconnected before secure TLS connection was established", "ECONNRESET");
    if (code.startsWith("ERR_SSL_")) return new Trouble("EPROTO", inWords("SSL", code.slice(8)), "EPROTO");
    if (code === WRONG_NAME) return new Trouble(code, "Hostname/IP does not match certificate's altnames", code);
    if (lookUp(ONLY_FOR_FETCH, code) !== "") return new Trouble("UNSPECIFIED", lookUp(ONLY_FOR_FETCH, code), code);
    return new Trouble(code, lookUp(FLAWS, code) || "unknown certificate verification error", code === "UNSPECIFIED" ? "UNKNOWN_CERTIFICATE_VERIFICATION_ERROR" : code);
  }
}
