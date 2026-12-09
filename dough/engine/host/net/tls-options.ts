"use dough";
import { atom, errorOf, latin1, tally, weak } from "dough";
import { lowered } from "../../../bun/net/ascii.ts";
import { alsoBlocked } from "../../../bun/crypto/chain.ts";
import { Digest, digestOf } from "../../../bun/crypto/hash.ts";
import type { Bytes } from "../../../bun/crypto/reader.ts";
import { bundled, digestOfUsualStore, extra, ofOpenSsl, ofSystem, usesBundled, usesSystem } from "../../../bun/crypto/roots.ts";
import { usual, usualOptions } from "../../../bun/crypto/tls-context.ts";
import { Version } from "../../../bun/crypto/tls-suites.ts";
import { Credentials, Refusal, TICKET_KEYS, Tls, TlsContext, TlsOptions } from "../../../bun/crypto/tls.ts";
import { before } from "../../../bun/net/ascii.ts";
import * as Disk from "../../../bun/sys/disk.ts";
import { existsSync } from "../../../bun/sys/fs.ts";
import { base64 } from "../../../bun/websocket/handshake.ts";
import * as E from "../../index.ts";
import { JSObject, Loose, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { bytesOf, errorWithCode, expose, invalidArgument, typeError } from "../system.ts";
import { BlobObject, textOf } from "./blob.ts";
import { Members } from "./members.ts";
import { certificates, joined, Native, newError, newNodeBuffer, option, pkcs12, refuse, staticsFirst, typeErrorWith, utf8, variable } from "./shared.ts";
import { libraryError } from "./tls-trouble.ts";
import { withGlobal } from "../renewal.ts";

const KEPT = 16;
/** All that have been made. Those that are not to be found again are there under their number. */
const known = new Map<string, Weak<Made>>();
/** What clients have asked for last comes last. */
const kept: Made[] = [];
let count = 0;

function digestOfText(text: string): Uint8Array {
  const all = utf8(text), digest = digestOf(Digest.Sha256, all);
  all.fill(0);
  return digest;
}

class Made extends Credentials {
  readonly number: int = ++count;
  /** Where it is in `known` */
  key = "";
  /** How many serve with it */
  servers: int = 0;

  constructor(
    readonly options: TlsOptions,
    private essence: string,
    private readonly dependsOnRoots: boolean,
  ) {
    super(options);
    this.name("");
  }

  enter(key: string): void {
    if (count % KEPT === 0) forgetCollected();
    const cell = weak<Made>(1);
    cell[0] = this;
    known.set((this.key = key), cell);
    tally(known.size);
  }

  withdraw(): void {
    if (known.get(this.key)?.[0] === this) known.delete(this.key);
    this.enter("" + this.number);
  }

  name(sessions: string): void {
    const roots = this.dependsOnRoots ? latin1(digestOfUsualStore()) : "";
    this.realm = digestOfText(this.essence + "\0" + sessions + "\0" + roots);
  }

  trust(pem: string, sessions: string): boolean {
    if (!this.trustToo(pem)) return false;
    this.essence = latin1(digestOfText(this.essence + pem));
    this.name(sessions);
    return true;
  }
}

function forgetCollected(): void {
  for (const [key, cell] of known) if (cell[0] == null) known.delete(key);
}

function keep(made: Made): void {
  if (kept.at(-1) === made) return;
  const at = kept.indexOf(made);
  if (at >= 0 || kept.length === KEPT) kept.splice(Math.max(at, 0), 1);
  kept.push(made);
}

const enum Use {
  Client,
  Server,
  /** By an object that has it for many connections */
  Shared,
  Private,
}

function find(options: TlsOptions, use: Use): Made {
  const last = use === Use.Client ? kept.at(-1) : undefined;
  if (last?.options.isLike(options) === true) return last;
  const essence = latin1(digestOfText(joined(options.parts(), "\0"))), key = (use === Use.Server ? "server" : "other") + essence;
  let made = use === Use.Private ? null : (known.get(key)?.[0] ?? null);
  if (made === null) {
    extra.get();
    made = new Made(options.copy(), essence, use >= Use.Shared && options.requestCert && options.ca === "" && !options.trustsNobody);
    made.enter(use === Use.Private ? "" + made.number : key);
  }
  if (use === Use.Client) keep(made);
  return made;
}

/** They differ in how they put what is wrong with the options. */
export const enum Asker {
  Socket,
  Context,
  Server,
}

function errorFor({ library, reason, message }: Refusal, asker: Asker): JSObject {
  if (asker === Asker.Server) return reason === "" ? newError("Failed to create HTTP server") : libraryError(library, reason);
  const isAboutCiphers = message === "Invalid ciphers";
  if (message === "" || (isAboutCiphers && asker === Asker.Context)) return libraryError(library, reason);
  const isAboutRules = message === "Failed to parse CRL" || message === "Failed to set ECDH curve";
  return errorWithCode(realm.errorProto, isAboutRules ? "ERR_CRYPTO_OPERATION_FAILED" : "ERR_BORINGSSL", message);
}

export class Security {
  private made: Made | null = null;
  followsUsual = false;
  /** It says no more than whether to look at certificates. */
  isPlain = false;
  /** What it says about the certificates of clients counts for its name. */
  hasOwnPolicy = true;
  caFile = "";

  constructor(
    readonly options: TlsOptions,
    public serverName: string,
    private readonly use: Use,
  ) {}

  copy(): Security {
    const same = new Security(this.options.copy(), this.serverName, this.use);
    same.made = this.made;
    same.hasOwnPolicy = this.hasOwnPolicy;
    same.caFile = this.caFile;
    return same;
  }

  twin(): Security {
    const same = this.copy();
    same.followsUsual = this.followsUsual;
    same.isPlain = this.isPlain;
    return same;
  }

  /** Whether the file says something else now */
  readAgain(): boolean {
    const ca = this.caFile === "" ? this.options.ca : contentOf(this.caFile);
    if (ca === this.options.ca) return false;
    this.options.ca = ca;
    this.made = null;
    return true;
  }

  /** For who keeps it: if it has not said whom to trust, that may have changed. */
  current(): Security {
    const { options } = this, ca = usual.authorities ?? "", trustsNobody = usual.authorities === "";
    if (!this.followsUsual || (options.ca === ca && options.trustsNobody === trustsNobody)) return this.copy();
    options.ca = ca;
    options.trustsNobody = trustsNobody;
    this.made = null;
    return this.copy();
  }

  /** `other`, with what belongs to the connection */
  as(other: Security): Security {
    const both = other.copy();
    both.serverName = this.serverName;
    both.options.alpn = this.options.alpn.slice();
    both.options.rejectUnauthorized = this.options.rejectUnauthorized;
    both.options.requestCert = this.options.requestCert;
    both.options.ignoresHost = this.options.ignoresHost;
    both.options.needsProtocol = this.options.needsProtocol;
    return both;
  }

  /** For a server that listens */
  replacedBy(other: Security): Security {
    const next = this.as(other), { requestCert, rejectUnauthorized } = this.options;
    next.options.requestCert = other.options.requestCert;
    next.options.rejectUnauthorized = other.options.rejectUnauthorized || (requestCert && rejectUnauthorized);
    return next;
  }

  /** What a connection changes afterwards is its own matter. */
  settle(asker: Asker = Asker.Socket): Made {
    try {
      if (this.made !== null) return this.made;
      const made = (this.made = find(this.options, this.use));
      if (this.use === Use.Server) made.servers++;
      return made;
    } catch (e) {
      throw e instanceof Refusal ? errorFor(e, asker) : e;
    }
  }

  /** What `fetch` calls it if it cannot be used */
  flaw(): string {
    return E.attempt<string>(
      () => (this.settle(), ""),
      thrown => (E.getV(thrown, "message") === "Failed to parse CRL" ? "InvalidCRL" : "FailedToOpenSocket"),
    );
  }

  /** The next server with the same options has other keys for its tickets. */
  retire(): void {
    if (this.use !== Use.Server) return;
    this.made?.withdraw();
    this.made = null;
  }

  /** The same, if it has been the last one */
  leave(): void {
    if (this.made !== null && --this.made.servers === 0) this.retire();
  }

  /** Null if it cannot be made. */
  someContext(isServer: boolean): TlsContext | null {
    return E.attempt<TlsContext | null>(() => this.context(isServer), () => null);
  }

  /** A server has to turn away whom it does not trust. */
  context(isServer: boolean): TlsContext {
    const options = this.options.copy();
    options.rejectsAfterwards = isServer;
    return new TlsContext(options, this.settle());
  }

  contextForQuic(isServer: boolean): TlsContext {
    const context = this.context(isServer), { options } = context;
    options.alpn = ["h3"];
    options.needsProtocol = true;
    options.minVersion = options.maxVersion = Version.Tls13;
    return context;
  }

  /** The same for those that can stand in for each other */
  get key(): string {
    const { rejectUnauthorized, ignoresHost, alpn } = this.options;
    return joined([this.serverName, this.settle().number + (rejectUnauthorized ? "r" : "") + (ignoresHost ? "i" : "")].concat(alpn), "\0");
  }
}

function labelsOf(name: string): string[] {
  const all = lowered(name).split(".");
  return all.at(-1) === "" ? all.slice(0, -1) : all;
}

/** From the left, a label that is the same counts more than a wildcard. The last that has been added for a name counts. */
function securityNamed(name: string, all: Security[]): Security | null {
  const given = labelsOf(name);
  let found: Security | null = null, best = "";
  for (const each of all) {
    const wanted = labelsOf(each.serverName);
    if (wanted.length !== given.length || !wanted.every((label, i) => label === "*" || label === given[i])) continue;
    const rank = wanted.map(label => (label === "*" ? "0" : "1")).join("");
    if (rank >= best) [found, best] = [each, rank];
  }
  return given.length === 0 ? null : found;
}

function switchTo(named: Security, context: TlsContext): boolean {
  const made = named.settle(), { requestCert, rejectUnauthorized } = named.options, usual = context.options;
  if (made === context.shared) return true;
  context.switchTo(made, !named.hasOwnPolicy);
  if (named.hasOwnPolicy && requestCert) context.verify(true, rejectUnauthorized || (usual.requestCert && usual.rejectUnauthorized));
  return true;
}

export function contextForQuic(name: string, all: Security[]): TlsContext {
  const context = all[0].contextForQuic(true), named = securityNamed(name, all);
  if (named !== null) switchTo(named, context);
  return context;
}

/** False if that cannot be done */
export function switchByName(tls: Tls, all: Security[]): boolean {
  return E.attempt<boolean>(
    () => {
      const named = securityNamed(tls.serverName, all);
      return named === null || switchTo(named, tls.context);
    },
    () => false,
  );
}

/** What `node:tls` makes once and uses for many connections */
export class SecureContext extends Loose {
  sessions = "";
  readonly made: Made;

  constructor(
    shape: E.Shape,
    readonly security: Security,
    readonly isShared: boolean,
  ) {
    super(shape);
    this.made = security.settle(Asker.Context);
  }

  get own(): Made {
    if (this.isShared) throw newError("cannot mutate a shared SecureContext; use tls.createSecureContext()");
    return this.made;
  }
}

export function rejectsByDefault(): boolean {
  return variable("NODE_TLS_REJECT_UNAUTHORIZED") !== "0";
}

withGlobal(() => void (usual.authorities = usual.ciphers = null));

export function usualSecurity(isServer: boolean): Security {
  const options = usualOptions();
  options.rejectUnauthorized = isServer || rejectsByDefault();
  return new Security(options, "", isServer ? Use.Server : Use.Client);
}

/** They are about to change. */
function forgetUsual(): void {
  const { options } = usualSecurity(false), at = kept.findIndex(made => made.options.isLike(options));
  if (at >= 0) kept.splice(at, 1);
}

function isPrivate(v: JS): boolean {
  return v instanceof E.BufferView ? !v.block.isShared : v instanceof E.BufferObject && !v.block.isShared;
}

function oneFile(name: string, v: JS): string {
  if (typeof v === "string") return v;
  if (isPrivate(v)) return textOf(bytesOf(v, name));
  if (!(v instanceof BlobObject) || v.file === null) refuse("TLSOptions." + name + " is not a valid BunFile (non-BunFile `Blob`s are not supported)");
  const text = v.secretText();
  return text !== "" ? text : refuse("TLSOptions." + name + " is an empty file");
}

function upToZero(text: string): string {
  return before(text, "\0") + "\0";
}

function files(from: JSObject, name: Atom): string | null {
  const v = option(from, name);
  if (v instanceof E.JSArray) return v.length === 0 ? null : joined(E.listFrom(v).map(each => upToZero(oneFile(name, each))), "");
  return v == null ? null : upToZero(oneFile(name, v));
}

function readAndWipe(path: string): string {
  const opened = Disk.open(path, 0, 0);
  if (typeof opened === "number") throw errorOf(opened, "open", path);
  using fd = opened;
  const wiped = (bytes: Uint8Array): string => {
    const text = latin1(bytes);
    bytes.fill(0);
    return text;
  };
  const all = Disk.readAll<string>(fd, 0x7fffffff, few => wiped(few), many => wiped(many));
  if (typeof all === "number") throw errorOf(all, "read", path);
  return all;
}

function fileAt(from: JSObject, path: Atom): string | null {
  const file = text(from, path);
  if (file === null) return null;
  if (file.includes("\0")) throw typeErrorWith("ERR_INVALID_ARG_VALUE", "TLSOptions." + path + " must be a path without null bytes");
  if (!existsSync(file) || file.endsWith("/")) refuse("Unable to access " + path + " path");
  return contentOf(file);
}

function contentOf(file: string): string {
  try {
    return upToZero(readAndWipe(file));
  } catch {
    return "\0";
  }
}

function text(from: JSObject, name: Atom): string | null {
  const v = option(from, name);
  return typeof v === "string" ? v : null;
}

function flag(from: JSObject, name: Atom): boolean | null {
  const v = option(from, name);
  return typeof v === "boolean" ? v : null;
}

/** Each is preceded by its length. */
export function protocolsIn(wire: string): string[] {
  const all: string[] = [];
  for (let at = 0; at < wire.length; at += wire.charCodeAt(at) + 1) all.push(wire.slice(at + 1, at + 1 + wire.charCodeAt(at)));
  return all;
}

function protocols(v: JS): string[] {
  const wire = typeof v === "string" ? v : latin1(bytesOf(v, "ALPNProtocols").subarray(0, 65536));
  if (wire.length > 65535) refuse("TLSOptions.ALPNProtocols is too long");
  return protocolsIn(wire);
}

const TEXTS = "passphrase dhParamsFile ciphers sigalgs".split(" ");
const FLAGS = "lowMemoryMode allowPartialTrustChain".split(" ");
const VERSIONS = ["TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"];
const NUMBERS = "secureOptions clientRenegotiationLimit clientRenegotiationWindow sessionTimeout".split(" ");

const DECLARED =
  "passphrase dhParamsFile serverName lowMemoryMode rejectUnauthorized requestCert ca cert key secureOptions minVersion maxVersion keyFile " +
  "certFile caFile ALPNProtocols ciphers clientRenegotiationLimit clientRenegotiationWindow crl allowPartialTrustChain sessionTimeout sigalgs ecdhCurve";
const isFile = (v: JS): boolean => typeof v === "string" || isPrivate(v) || v instanceof BlobObject;

function member(all: Members, name: Atom): JS {
  if (name === "requestCert" || FLAGS.includes(name)) return all.flag(name);
  const v = all.any(name, name === "serverName" ? "servername" : null), isVersion = name.endsWith("Version");
  const least = name === "sessionTimeout" || isVersion ? -2147483648 : 0;
  if (v === undefined || (v === null && !NUMBERS.includes(name))) return undefined;
  if (NUMBERS.includes(name) || (isVersion && (typeof v === "number" || v instanceof E.JSBigInt))) return all.whole(name, v, least, least + 4294967295);
  if (name === "rejectUnauthorized") return typeof v === "boolean" ? v : all.mustBe(name, "a boolean");
  if (typeof v === "string") return v;
  if (isVersion) all.mustBe(name, "of type string, integer, or null");
  if (name === "ALPNProtocols") return isPrivate(v) ? v : all.mustBe(name, "of type string, ArrayBuffer, or null");
  if (!["ca", "cert", "key", "crl"].includes(name)) all.mustBe(name, "a string");
  if (isFile(v)) return v;
  if (!(v instanceof E.JSArray)) all.mustBe(name, "of type string, ArrayBuffer, Blob, array of <string, ArrayBuffer, or Blob>, or null");
  const each = E.listFrom(v);
  return each.every(isFile) ? E.arrayOf(each) : refuse("element of TLSOptions." + name + " must be of type string, ArrayBuffer, or Blob");
}

/** What it has is of the right type. */
function checked(given: JSObject): JSObject {
  const all = new Members(given, "TLSOptions"), made = new Loose(E.rootShape(null));
  for (const name of DECLARED.split(" ").map(atom)) made.append(name, member(all, name), E.P.All);
  return made;
}

function amount(from: JSObject, name: Atom): number {
  const v = option(from, name);
  return typeof v === "number" ? v : 0;
}

function codeOf(version: string): int {
  return VERSIONS.includes(version) ? 0x301 + VERSIONS.indexOf(version) : 0;
}

function version(from: JSObject, name: Atom, bound: string): number {
  const v = option(from, name);
  if (typeof v !== "string") return amount(from, name);
  const code = codeOf(v);
  if (code === 0) throw typeErrorWith("ERR_TLS_INVALID_PROTOCOL_VERSION", '"' + v + '" is not a valid ' + bound + " TLS protocol version");
  return code;
}

function ifKnown(code: number, otherwise: u16): u16 {
  return code >= 0x300 && code <= 0x304 ? code & 0xffff : otherwise;
}

function saysMore(from: JSObject): boolean {
  let says = files(from, "crl") !== null || (text(from, "ecdhCurve") ?? "auto") !== "auto" || version(from, "minVersion", "minimum") + version(from, "maxVersion", "maximum") !== 0;
  for (const name of TEXTS) says = text(from, atom(name)) !== null || says;
  for (const name of FLAGS) says = flag(from, atom(name)) === true || says;
  for (const name of NUMBERS) says = amount(from, atom(name)) !== 0 || says;
  return says;
}

function readRules(from: JSObject, into: TlsOptions): void {
  const curve = text(from, "ecdhCurve"), bits = amount(from, "secureOptions") >>> 0;
  into.crl = files(from, "crl") ?? into.crl;
  into.dhParams = fileAt(from, "dhParamsFile") ?? "";
  into.remarks = joined([text(from, "passphrase") ?? "", bits + (flag(from, "lowMemoryMode") === true ? "low" : "")], "\0");
  const ciphers = text(from, "ciphers"), least = ifKnown(version(from, "minVersion", "minimum"), 0x303);
  into.minVersion = ciphers === null && into.ciphers === "" ? 0x304 : Math.max(least, 0x301);
  into.ciphers = ciphers ?? into.ciphers;
  const sigalgs = text(from, "sigalgs");
  into.sigalgs = sigalgs === "" ? " " : (sigalgs ?? into.sigalgs);
  if (curve !== null && curve !== "auto") into.ecdhCurve = curve;
  into.allowPartialTrustChain ||= flag(from, "allowPartialTrustChain") === true;
  into.honorCipherOrder ||= (bits & 0x400000) !== 0;
  into.issuesTickets &&= (bits & 0x4000) === 0;
  into.maxVersion = ifKnown(version(from, "maxVersion", "maximum"), into.maxVersion);
  const isOff = (version: int): boolean => (bits & [0x04000000, 0x10000000, 0x08000000, 0x20000000][version - 0x301]) !== 0;
  while (into.minVersion <= into.maxVersion && isOff(into.minVersion)) into.minVersion++;
  for (let v = into.minVersion; v <= into.maxVersion; v++) if (isOff(v)) into.maxVersion = (v - 1) & 0xffff;
  into.sessionTimeout = Math.max(amount(from, "sessionTimeout") | 0, 0) || into.sessionTimeout;
  if (option(from, "clientRenegotiationLimit") !== undefined) into.renegotiationLimit = amount(from, "clientRenegotiationLimit") >>> 0;
  if (option(from, "clientRenegotiationWindow") !== undefined) into.renegotiationWindow = amount(from, "clientRenegotiationWindow") >>> 0;
}

function unlocked(key: string, from: JSObject): string {
  const passphrase = text(from, "passphrase") ?? undefined;
  return key.includes("ENCRYPTED") ? E.attempt<string>(() => E.toStr(certificates.call("unlocked", key, passphrase)), () => key) : key;
}

/** Null if it says nothing about the matter. */
function ownSecurity(given: JSObject, isServer: boolean, use: Use): Security | null {
  const from = checked(given), options = usualOptions();
  const name = text(from, "serverName");
  if (name?.includes("\0") === true) refuse('"serverName" must not contain null bytes');
  const rejects = flag(from, "rejectUnauthorized");
  const inFile = fileAt(from, "caFile"), ca = inFile ?? files(from, "ca");
  const cert = fileAt(from, "certFile") ?? files(from, "cert");
  const key = fileAt(from, "keyFile") ?? files(from, "key");
  const alpn = option(from, "ALPNProtocols");
  options.rejectUnauthorized = rejects ?? (isServer || rejectsByDefault());
  options.requestCert = flag(from, "requestCert") === true;
  const authorities = option(from, "ca");
  const isEmptyList = authorities instanceof E.JSArray && authorities.length === 0 && inFile === null;
  options.isCaInFile = inFile !== null;
  options.namesCa = ca !== null;
  options.ca = isEmptyList ? "" : (ca ?? options.ca);
  options.trustsNobody = isEmptyList || (options.trustsNobody && ca === null);
  options.cert = cert ?? "";
  options.key = key === null ? "" : unlocked(key, from);
  readRules(from, options);
  if (alpn != null) options.alpn = protocols(alpn);
  const isPlain = name === null && ca === null && cert === null && key === null && alpn == null && (!isEmptyList || isServer) && !saysMore(from);
  if (isPlain && rejects === null && !options.requestCert) return null;
  const security = new Security(options, name ?? "", use);
  security.followsUsual = ca === null && !isEmptyList;
  security.isPlain = isPlain;
  security.caFile = text(from, "caFile") ?? "";
  return security;
}

function optionsIn(v: JS): JSObject {
  return v instanceof JSObject && !E.isArray(v) ? v : refuse("TLSOptions must be an object");
}

export function sharedIn(from: JSObject): Security | null {
  const shared = option(from, "secureContext");
  if (shared == null || shared === "") return null;
  return shared instanceof SecureContext ? shared.security : invalidArgument("secureContext", "of type SecureContext", shared);
}

export function securityOfServer(from: JS): Security | null {
  return from == null ? null : ownSecurity(optionsIn(from), true, Use.Server);
}

/** What has come of the options of a request, and all that it depends on */
class Said {
  private readonly authorities: string | null = usual.authorities;
  private readonly ciphers: string | null = usual.ciphers;
  private readonly rejects: boolean = rejectsByDefault();

  private constructor(
    private readonly shape: E.Shape,
    private readonly values: JS[],
    readonly security: Security | null,
  ) {}

  /** Null if there is more to it than can be seen at a glance */
  static about(from: JSObject, security: Security | null): Said | null {
    const { shape } = from, values: JS[] = [];
    if (!(from instanceof E.PlainObject) || shape.isDict || shape.isSpecial || shape.proto !== realm.objectProto) return null;
    if (PATHS.some(name => from.hasOwn(atom(name)))) return null;
    for (let i = 0; i < shape.count; i++) values.push(from.slot(i));
    const isSimple = (v: JS): boolean => v == null || typeof v === "string" || typeof v === "boolean" || typeof v === "number" || E.isCallable(v);
    return values.every(isSimple) ? new Said(shape, values, security?.twin() ?? null) : null;
  }

  fits(from: JSObject): boolean {
    if (!(from instanceof E.PlainObject) || from.ownShape !== this.shape) return false;
    if (!this.values.every((v, i) => E.strictEquals(v, from.slot(i)))) return false;
    return usual.authorities === this.authorities && usual.ciphers === this.ciphers && rejectsByDefault() === this.rejects;
  }
}

const PATHS = "caFile certFile keyFile dhParamsFile".split(" ");
let said: Said | null = null;
withGlobal(() => void (said = null));

/** Requests tend to repeat themselves. */
export function securityOfRequest(from: JSObject): Security | null {
  const last = said;
  if (last?.fits(from) === true) return last.security?.twin() ?? null;
  const security = securityFrom(from, false);
  said = Said.about(from, security) ?? said;
  return security;
}

export function securityFrom(v: JS, isServer: boolean, keepsPolicy: boolean = false): Security | null {
  if (v == null) return null;
  const from = optionsIn(v), given = ownSecurity(from, isServer, isServer ? Use.Server : Use.Client), shared = sharedIn(from);
  if (shared === null) return given;
  const usual = given ?? usualSecurity(isServer);
  if (!isServer || !keepsPolicy) return usual.as(shared);
  if (usual.options.requestCert && !shared.options.requestCert) {
    throw typeErrorWith("ERR_INVALID_ARG_VALUE", "TLSOptions.requestCert needs a secureContext that was created with requestCert");
  }
  return usual.replacedBy(shared);
}

const interned = new Map<int, Weak<SecureContext>>();
withGlobal(() => interned.clear());

function intern(security: Security, shape: E.Shape): SecureContext {
  const { number } = security.settle(Asker.Context), found = interned.get(number)?.[0];
  if (found != null) return found;
  if (interned.size % KEPT === 0) for (const [key, cell] of interned) if (cell[0] == null) interned.delete(key);
  const made = new SecureContext(shape, security, true), cell = weak<SecureContext>(1);
  cell[0] = made;
  interned.set(number, cell);
  return made;
}

function pemsOf(all: Bytes[], width: int, end: string): JS {
  const lines = (text: string): string => {
    let all = "";
    for (let at = 0; at < text.length; at += width) all += text.slice(at, at + width) + "\n";
    return all;
  };
  return E.arrayOf(all.map<JS>(der => "-----BEGIN CERTIFICATE-----\n" + lines(base64(der)) + "-----END CERTIFICATE-----" + end));
}

export function defineSecureContext(into: JSObject): void {
  const c = new Native<SecureContext>("SecureContext", v => (v instanceof SecureContext ? v : null));
  const read = (options: JS, use: Use): Security => {
    if (options != null && !(options instanceof JSObject)) refuse("TLSOptions must be an object");
    return (options == null ? null : ownSecurity(options, true, use)) ?? new Security(usualOptions(), "", use);
  };
  c.getter("_external", () => undefined);
  c.method("addCACert", 1, (self, args) => {
    const own = self.own, pem = E.toStr(args.at(0));
    if (pem === "") refuse("addCACert requires a certificate");
    if (!own.trust(pem, self.sessions)) throw newError("Invalid CA certificate");
    return undefined;
  });
  c.method("setSessionIdContext", 1, (self, args) => {
    const own = self.own, name = E.toStr(args.at(0)), size = utf8(name).length;
    if (size > 32) throw typeError("sessionIdContext must be at most 32 bytes. Received " + size);
    return void own.name((self.sessions = name));
  });
  c.method("getTicketKeys", 0, self => {
    const { tickets } = self.made, keys = tickets.reveal();
    if (!self.isShared) tickets.fix(keys);
    return newNodeBuffer(keys);
  });
  c.method("setTicketKeys", 1, (self, args) => {
    const own = self.own, keys = bytesOf(args.at(0), "keys");
    if (keys.length !== TICKET_KEYS) throw newError("Failed to set the session ticket keys");
    return void own.tickets.fix(keys);
  });
  const shape = E.rootShape(c.proto);
  const constructor = c.finish(0, (args, derived) => new SecureContext(derived, read(args.at(0), Use.Shared), true));
  expose(constructor, "createPrivate", 1, (self, args) => new SecureContext(shape, read(args.at(0), Use.Private), false));
  expose(constructor, "intern", 1, (self, args) => intern(read(args.at(0), Use.Shared), shape));
  expose(constructor, "parsePkcs12", 2, (self, args) => pkcs12.call("parse", args.at(0), args.at(1)));
  staticsFirst(constructor);
  into.create("SecureContext", constructor);
  expose(into, "protocolVersionCode", 1, (self, args) => codeOf(E.toStr(args.at(0))));
  expose(into, "setUsualAuthorities", 1, (self, args) => void (forgetUsual(), (usual.authorities = E.toStr(args.at(0)))));
  expose(into, "setUsualCiphers", 1, (self, args) => void (forgetUsual(), (usual.ciphers = E.toStr(args.at(0)))));
  expose(into, "bundledRoots", 0, () => pemsOf(bundled.get(), 72, ""));
  expose(into, "extraRoots", 0, () => pemsOf(extra.get(), 64, "\n"));
  expose(into, "rootsOfSystem", 0, () => pemsOf(ofSystem.get(), 64, "\n"));
  expose(into, "rootsOfOpenSsl", 0, () => pemsOf(ofOpenSsl(), 64, "\n"));
  expose(into, "usualKindsOfRoots", 0, () => E.arrayOf((usesBundled() ? ["bundled"] : []).concat(usesSystem() ? ["system", "extra"] : ["extra"]).map<JS>(kind => kind)));
  expose(into, "blockKey", 1, (self, args) => void (args.length === 0 ? alsoBlocked.splice(0) : alsoBlocked.push(bytesOf(args.at(0), "hash").slice())));
  expose(into, "sslCtxLiveCount", 0, () => {
    E.collectAll();
    forgetCollected();
    return tally(known.size);
  });
}

export function usualAuthorities(): string | null {
  return usual.authorities;
}
