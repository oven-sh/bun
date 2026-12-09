"use dough";
import { conceal, latin1 } from "dough";
import { concat, isEqual } from "./bytes.ts";
import { chainAbove, Rules, Store } from "./chain.ts";
import { Digest, digestOf } from "./hash.ts";
import { KeyKind, PrivateKey, blocksIn } from "./keys.ts";
import type { Block } from "./keys.ts";
import { Malformed } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import { digestOfUsualStore, usualStore } from "./roots.ts";
import { Session, Tickets } from "./tls-session.ts";
import { Choice, USUAL_GROUPS, USUAL_SIGNATURES, Version, areSignatures, groupsNamed, signaturesNamed, suitesNamed } from "./tls-suites.ts";
import { Certificate, Revocations, Usage } from "./x509.ts";

/** `code` is as in Node: `ERR_TLS_CERT_ALTNAME_INVALID`, `DEPTH_ZERO_SELF_SIGNED_CERT`, `ERR_SSL_WRONG_VERSION_NUMBER`... */
export class TlsError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** What the peer is told, or -1. */
    readonly alert: Int<-1, 255> = -1,
  ) {
    super(message);
  }
}

export class TlsOptions {
  /** PEM: chains, each with the own certificate first, and their private keys. A server needs both. What has been given as a list has \0 after each part. */
  cert = "";
  key = "";
  /** PEM: whom to trust. Empty: the usual roots. */
  ca = "";
  isCaInFile = false;
  /** Clients are told of `ca` when they are asked for a certificate. */
  namesCa = true;
  crl = "";
  dhParams = "";
  allowPartialTrustChain = false;
  alpn: string[] = [];
  /** For a client: that the certificate has not been revoked, and that it has been logged */
  asksForProofs = false;
  /** For a server: none of them is not enough. */
  needsProtocol = true;
  rejectUnauthorized = true;
  /** For a server. */
  requestCert = false;
  /** The handshake ends well with a certificate that is not trusted, and who has the connection closes it. */
  rejectsAfterwards = false;
  /** Not even the system, if there is no `ca` */
  trustsNobody = false;
  honorCipherOrder = false;
  issuesTickets = true;
  /** In seconds, or 0. */
  sessionTimeout: u32 = 0;
  /** For a client. */
  renegotiationLimit: u32 = 3;
  renegotiationWindow: u32 = 600;
  /** For a client that leaves it to `checkServerIdentity`. */
  ignoresHost = false;
  /** For a client: the server is told what it is called even if that is an address. */
  namesAddress = false;
  minVersion: u16 = Version.Tls12;
  maxVersion: u16 = Version.Tls13;
  /** As for OpenSSL. */
  ciphers: string | null = null;
  ecdhCurve: string = USUAL_GROUPS;
  sigalgs = "";
  /** What tells it from others, though it makes no difference here */
  remarks = "";

  copy(): TlsOptions {
    const o = new TlsOptions();
    [o.cert, o.key, o.ca, o.crl, o.ecdhCurve, o.sigalgs, o.remarks] = [this.cert, this.key, this.ca, this.crl, this.ecdhCurve, this.sigalgs, this.remarks];
    [o.isCaInFile, o.namesCa, o.trustsNobody, o.allowPartialTrustChain] = [this.isCaInFile, this.namesCa, this.trustsNobody, this.allowPartialTrustChain];
    [o.rejectUnauthorized, o.requestCert, o.rejectsAfterwards, o.ignoresHost] = [this.rejectUnauthorized, this.requestCert, this.rejectsAfterwards, this.ignoresHost];
    [o.honorCipherOrder, o.issuesTickets, o.needsProtocol] = [this.honorCipherOrder, this.issuesTickets, this.needsProtocol];
    [o.sessionTimeout, o.renegotiationLimit, o.renegotiationWindow] = [this.sessionTimeout, this.renegotiationLimit, this.renegotiationWindow];
    [o.minVersion, o.maxVersion] = [this.minVersion, this.maxVersion];
    o.ciphers = this.ciphers;
    o.dhParams = this.dhParams;
    o.alpn = this.alpn.slice();
    o.asksForProofs = this.asksForProofs;
    return o;
  }

  /** The `parts` are the same. */
  isLike(o: TlsOptions): boolean {
    if (this.cert !== o.cert || this.key !== o.key || this.ca !== o.ca || this.crl !== o.crl || this.dhParams !== o.dhParams) return false;
    if (this.ciphers !== o.ciphers || this.ecdhCurve !== o.ecdhCurve || this.sigalgs !== o.sigalgs || this.remarks !== o.remarks) return false;
    if (this.namesCa !== o.namesCa || this.allowPartialTrustChain !== o.allowPartialTrustChain || this.trustsNobody !== o.trustsNobody) return false;
    if (this.rejectUnauthorized !== o.rejectUnauthorized || this.requestCert !== o.requestCert) return false;
    if (this.honorCipherOrder !== o.honorCipherOrder || this.issuesTickets !== o.issuesTickets || this.sessionTimeout !== o.sessionTimeout) return false;
    if (this.renegotiationLimit !== o.renegotiationLimit || this.renegotiationWindow !== o.renegotiationWindow) return false;
    return this.minVersion === o.minVersion && this.maxVersion === o.maxVersion;
  }

  /** What is the same for all connections that share their `Credentials`. The first has the lengths of the others. */
  parts(): string[] {
    const flags = [this.namesCa, this.allowPartialTrustChain, this.rejectUnauthorized, this.requestCert, this.honorCipherOrder, this.issuesTickets, this.trustsNobody];
    const numbers = [this.minVersion, this.maxVersion, this.sessionTimeout, this.renegotiationLimit, this.renegotiationWindow];
    const all = [this.cert, this.key, this.ca, this.crl, this.dhParams, this.ciphers ?? "\0", this.ecdhCurve, this.sigalgs, this.remarks, flags.join(), numbers.join()];
    return [all.map(part => part.length).join()].concat(all);
  }
}

/** What `node:tls` has been told to go by if nothing else is said */
export const usual = { authorities: null as string | null, ciphers: null as string | null };

export function usualOptions(): TlsOptions {
  const options = new TlsOptions();
  options.ciphers = usual.ciphers;
  options.ca = usual.authorities ?? options.ca;
  options.namesCa = false;
  options.trustsNobody = usual.authorities === "";
  if (usual.ciphers === "") options.minVersion = 0x304;
  return options;
}

export function trustToo(pem: string): void {
  usualStore().add(pem);
}

/** An option cannot be used. */
export class Refusal extends Error {
  constructor(
    /** What OpenSSL says, if anything */
    readonly library: string,
    readonly reason: string,
    /** What is said in its place by some */
    message: string = "",
  ) {
    super(message);
  }
}

function refuse(library: string, reason: string, message: string = ""): never {
  throw new Refusal(library, reason, message);
}

function partsOf(list: string): string[] {
  return list === "" ? [] : list.endsWith("\0") ? list.slice(0, -1).split("\0") : [list];
}

function blocksCalled(label: string, pem: string, most: number = 1): Block[] {
  const found = blocksIn(pem, label, most), hasHead = found.all.some(block => block.head !== "");
  if (found.all.length > 0 && found.trouble === "" && !hasHead) return found.all.slice();
  found.wipe();
  return refuse("PEM", hasHead ? "NOT_PROC_TYPE" : found.trouble || "NO_START_LINE");
}

function chainIn(pem: string): Certificate[] {
  try {
    return blocksCalled("CERTIFICATE", pem, Infinity).map(block => new Certificate(block.der));
  } catch (e) {
    throw e instanceof Malformed ? new Refusal("ASN1", "DECODE_ERROR") : e;
  }
}

const DSA = "\x06\x07\x2a\x86\x48\xce\x38\x04\x01";

/** Null if it is of a kind that cannot sign here */
function keyIn(pem: string): PrivateKey | null {
  if (pem.includes("-----BEGIN ENCRYPTED") || pem.includes("Proc-Type: 4,ENCRYPTED")) refuse("", "BAD_DECRYPT");
  const all = blocksCalled("PRIVATE KEY", pem), start = latin1(all[0].der.subarray(0, 24));
  try {
    if (all[0].label === "DSA PRIVATE KEY" || start.includes(DSA)) return null;
    return PrivateKey.from(conceal(all[0].der));
  } catch (e) {
    const why = e instanceof Malformed ? e.message : "";
    if (why === "unknown") refuse("EVP", "UNSUPPORTED_ALGORITHM");
    if (why === "no seed") refuse("EVP", "PRIVATE_KEY_WAS_NOT_SEED");
    return refuse(all[0].label === "PRIVATE KEY" ? "ASN1" : "EVP", "DECODE_ERROR");
  } finally {
    for (const block of all) block.der.fill(0);
  }
}

export class Identity {
  private completed: Bytes[] = [];
  private completedFrom: Store | null = null;

  constructor(
    readonly key: PrivateKey,
    private readonly given: Bytes[],
  ) {}

  /** A certificate that has come alone gets what is above it from `store`. */
  chain(store: Store): Bytes[] {
    if (this.given.length !== 1) return this.given.slice();
    if (this.completedFrom === store) return this.completed.slice();
    const all = this.given.concat(chainAbove(new Certificate(this.given[0]), store, Date.now() / 1000).map(c => c.der));
    this.completed = all.slice();
    this.completedFrom = store;
    return all;
  }

  get leaf(): Bytes {
    return this.given[0];
  }

  forgetChain(): void {
    this.completedFrom = null;
  }
}

const MOST_REMEMBERED = 32;

/** What is costly to make. Throws a `Refusal`. */
export class Credentials {
  /** One for each kind of key, the preferred first. */
  readonly identities: Identity[] = [];
  /** The certificate of the last key, or one that has no key */
  leaf: Bytes | null = null;
  areListed = false;
  private readonly own = new Store();
  private hasOwn: boolean;
  /** Whose certificates a client should come with */
  authorities: string[] = [];
  readonly rules = new Rules();
  readonly tickets = new Tickets();
  readonly choice: Choice;
  readonly groups: u16[];
  readonly accepted: u16[];
  readonly preferred: u16[];
  readonly namesSuites: boolean;
  readonly namesSignatures: boolean;
  readonly verifies: boolean;
  /** A session is only resumed where it is the same. */
  realm: Uint8Array = new Uint8Array(0);
  private readonly remembered = new Map<string, Session>();

  constructor(options: TlsOptions) {
    "use open";
    this.match(partsOf(options.cert).map(chainIn), partsOf(options.key).map(keyIn));
    this.hasOwn = options.ca !== "" || options.trustsNobody;
    for (const part of partsOf(options.ca)) {
      const subjects = this.own.addChecked(part);
      if (options.isCaInFile && (subjects?.length ?? 0) === 0) refuse("PEM", "NO_START_LINE", "Failed to load CA file");
      if (subjects === null) refuse("", "", "Invalid CA");
      if (options.namesCa) this.announce(subjects);
    }
    if (options.dhParams !== "") blocksCalled("DH PARAMETERS", options.dhParams);
    const suites = suitesNamed(options.ciphers ?? "ALL");
    this.choice = typeof suites === "string" ? refuse("SSL", suites, "Invalid ciphers") : suites;
    try {
      for (const part of partsOf(options.crl)) this.rules.revocations.push(new Revocations(blocksCalled("X509 CRL", part)[0].der));
    } catch {
      refuse("PEM", "NO_START_LINE", "Failed to parse CRL");
    }
    this.rules.trustsAny = options.allowPartialTrustChain;
    this.accepted = signaturesNamed(options.sigalgs || USUAL_SIGNATURES) ?? refuse("SSL", (areSignatures(options.sigalgs) ? "DUPLICATE" : "INVALID") + "_SIGNATURE_ALGORITHM");
    if (this.accepted.length === 0) refuse("SSL", "INVALID_SIGNATURE_ALGORITHM");
    this.preferred = signaturesNamed(options.sigalgs || USUAL_SIGNATURES + ":ECDSA+SHA1") ?? [];
    const areKnown = (): boolean => options.ecdhCurve.split(":").every(it => groupsNamed(it) !== null);
    this.groups = groupsNamed(options.ecdhCurve) ?? refuse("SSL", areKnown() ? "DUPLICATE_GROUP" : "UNSUPPORTED_ELLIPTIC_CURVE", "Failed to set ECDH curve");
    this.namesSuites = options.ciphers !== null;
    this.namesSignatures = options.sigalgs !== "";
    this.verifies = options.requestCert;
  }

  private match(chains: Certificate[][], given: (PrivateKey | null)[]): void {
    for (const [leaf] of chains) {
      if (leaf.key.kind !== KeyKind.Ec) continue;
      if (leaf.hasDamagedUsage) refuse("SSL", "CANNOT_PARSE_LEAF_CERT");
      if ((leaf.usage & Usage.Signature) === 0) refuse("SSL", "KEY_USAGE_BIT_INCORRECT");
    }
    const keys: PrivateKey[] = [];
    for (const key of given) if (key !== null) keys.push(key);
    let last = -1;
    for (const kind of [KeyKind.MlDsa65, KeyKind.MlDsa87, KeyKind.MlDsa44, KeyKind.Ec, KeyKind.Ed25519, KeyKind.Rsa]) {
      const at = chains.findLastIndex(chain => chain[0].key.kind === kind);
      if (at < 0) continue;
      const leaf = chains[at][0], its = keys.findLastIndex(k => k.publicKey.equals(leaf.key));
      if (its >= last) this.leaf = leaf.der;
      last = Math.max(last, its);
      if (its >= 0) this.identities.push(new Identity(keys[its], chains[at].map(c => c.der)));
      else if (keys.some(k => k.publicKey.kind === kind)) refuse("X509", "KEY_VALUES_MISMATCH");
      else if (given.length === 1 && chains.length === 1) refuse("X509", "KEY_TYPE_MISMATCH");
    }
    if (chains.length > 0 && (this.leaf === null || given.length === 0)) this.leaf = chains[chains.length - 1][0].der;
    this.areListed = chains.length > 1 || given.length > 1;
  }

  private announce(subjects: string[]): void {
    this.authorities = [...new Set(this.authorities.concat(subjects))];
  }

  /** False if it cannot be read. */
  trustToo(pem: string): boolean {
    if (!this.hasOwn) this.own.behind = usualStore();
    this.hasOwn = true;
    const subjects = this.own.addChecked(pem);
    if (subjects !== null) this.announce(subjects);
    for (const identity of this.identities) identity.forgetChain();
    return subjects !== null;
  }

  trusted(): Store {
    return this.hasOwn ? this.own : usualStore();
  }

  remember(server: string, session: Session): void {
    this.remembered.delete(server);
    if (this.remembered.size >= MOST_REMEMBERED) this.remembered.delete([...this.remembered.keys()][0]);
    this.remembered.set(server, session);
  }

  /** Once. */
  recall(server: string): Session | null {
    const session = this.remembered.get(server) ?? null;
    this.remembered.delete(server);
    return session;
  }
}

function both(a: Uint8Array, b: Uint8Array): Uint8Array {
  return digestOf(Digest.Sha256, concat(a, b));
}

/** All that a connection goes by. A server can change some of it when it knows what the client asks for. */
export class TlsContext {
  /** Whose certificates are shown */
  shown: Credentials;
  /** They are all that has been taken from there. */
  hasOtherKey = false;
  /** Who completes their chains */
  private completer: Credentials;
  /** Who says whom to trust */
  judge: Credentials;
  /** Whose ciphers count, and whose ways to sign */
  ciphers: Credentials;
  signatures: Credentials;
  private narrowed: Uint8Array | null = null;

  constructor(
    readonly options: TlsOptions,
    readonly shared: Credentials = new Credentials(options),
  ) {
    this.shown = this.completer = this.judge = this.ciphers = this.signatures = shared;
    if (options.requestCert && !shared.verifies) this.narrow(digestOfUsualStore());
  }

  realm(): Uint8Array {
    return (this.narrowed ?? this.shared.realm).slice();
  }

  private narrow(by: Uint8Array): void {
    this.narrowed = both(this.realm(), by);
  }

  private narrowTo(other: Credentials): void {
    this.narrow(other.realm);
    if (this.options.requestCert && !other.verifies) this.narrow(digestOfUsualStore());
  }

  identities(): Identity[] {
    return this.shown.identities.slice();
  }

  chainOf(identity: Identity): Bytes[] {
    const own = this.hasOtherKey && this.shown.areListed ? identity.chain(this.shown.trusted()) : [];
    return own.length > 1 ? own : identity.chain(this.completer.trusted());
  }

  /** For the name that a client has asked for */
  switchTo(other: Credentials, keepsPolicy: boolean): void {
    if (!keepsPolicy || other.namesSuites || !this.completer.namesSuites) this.ciphers = other;
    if (!keepsPolicy || other.namesSignatures || !this.completer.namesSignatures) this.signatures = other;
    this.shown = this.completer = this.judge = other;
    this.hasOtherKey = false;
    this.narrowTo(other);
  }

  /** False if it has none. */
  useKeyOf(other: Credentials): boolean {
    if (other.identities.length === 0) return false;
    this.shown = this.judge = other;
    this.hasOtherKey = true;
    this.narrowTo(other);
    return true;
  }

  verify(requests: boolean, rejects: boolean): void {
    if (requests && !this.options.requestCert) this.narrow(digestOfUsualStore());
    this.options.requestCert = requests;
    this.options.rejectUnauthorized = rejects;
  }
}
