"use dough";
// Whether a certificate is to be trusted (RFC 5280, section 6), and for which host. The codes are those of Node.
import { domainToAscii } from "../url/idna.ts";
import { asciiLower, latin1 } from "dough";
import { parse4, parse6 } from "../net/address.ts";
import { fromHex, isEqual } from "./bytes.ts";
import { Digest, digestOf } from "./hash.ts";
import { blocksIn } from "./keys.ts";
import { flawInPolicies } from "./policies.ts";
import { Tag, malformed } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import { Certificate, GeneralName, NameKind, Purpose, Revocations, Usage, attributesOf, canonical, isSameName, subjectOf } from "./x509.ts";

export class Store {
  private readonly bySubject = new Map<string, Bytes[]>();
  private readonly parsed = new Map<string, Certificate[]>();
  /** How names are written here, by what they come to */
  private spellings: Map<string, string> | null = null;
  behind: Store | null = null;

  enter(der: Bytes): void {
    const subject = latin1(subjectOf(der));
    if (!this.bySubject.has(subject)) this.bySubject.set(subject, []);
    this.bySubject.get(subject)!.push(der);
    this.parsed.delete(subject);
    this.spellings = null;
  }

  private spellingOf(subject: Bytes): string {
    if (this.bySubject.has(latin1(subject))) return latin1(subject);
    try {
      if (this.spellings === null) {
        const all = (this.spellings = new Map<string, string>());
        for (const [name, ders] of this.bySubject) all.set(latin1(canonical(subjectOf(ders[0]))), name);
      }
      return this.spellings.get(latin1(canonical(subject))) ?? "";
    } catch {
      return "";
    }
  }

  add(pem: string): void {
    for (const block of blocksIn(pem, "CERTIFICATE").all) this.enter(block.der);
  }

  /** The subjects, or null if it is not PEM or begins with a certificate that cannot be read. What follows such a one is left out. */
  addChecked(pem: string): string[] | null {
    const subjects: string[] = [], { all, trouble } = blocksIn(pem, "CERTIFICATE");
    try {
      for (const { label, head, der } of all) {
        if (label !== "CERTIFICATE" && label !== "X509 CERTIFICATE") continue;
        if (head !== "") malformed();
        subjects.push(latin1(new Certificate(der).subject));
        this.enter(der);
      }
    } catch {
      return subjects.length > 0 ? subjects : null;
    }
    return subjects.length > 0 || (trouble === "" && pem.includes("-----BEGIN ")) ? subjects : null;
  }

  /** In the order in which they are tried */
  named(subject: Bytes): Certificate[] {
    const all = this.ownNamed(subject), behind = this.behind;
    if (behind !== null) for (const c of behind.named(subject)) all.push(c);
    all.sort((a, b) => (latin1(a.der) < latin1(b.der) ? -1 : 1));
    return all;
  }

  private ownNamed(subject: Bytes): Certificate[] {
    const name = this.spellingOf(subject);
    if (!this.parsed.has(name)) {
      const found: Certificate[] = [];
      for (const der of this.bySubject.get(name)?.slice() ?? []) {
        try {
          found.push(new Certificate(der));
        } catch {}
      }
      if (found.length === 0) return found;
      this.parsed.set(name, found);
    }
    return this.parsed.get(name)!.slice();
  }
}

export class Rules {
  /** If there are any, there has to be one from each issuer. */
  readonly revocations: Revocations[] = [];
  /** What is in the store need not be a root. */
  trustsAny = false;
  /** Nobody asks to go on after a flaw. The name of the host is then among what is looked at. */
  stopsAtFirst = false;
  host = "";
}

function lower(text: string): string {
  return asciiLower(text) ?? text;
}

function isWithinDomain(name: string, domain: string): boolean {
  return name === domain || name.endsWith(domain.startsWith(".") ? domain : "." + domain);
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz", DIGITS = "0123456789", PLAIN = LETTERS + DIGITS;
const OUTSIDE = "PERMITTED_VIOLATION", ODD_NAME = "UNSUPPORTED_NAME_SYNTAX", ODD_LIMIT = "UNSUPPORTED_CONSTRAINT_SYNTAX";

function isNumber(label: string): boolean {
  return label.startsWith("0x") ? consistsOf(label.slice(2), DIGITS + "abcdef") : label !== "" && consistsOf(label, DIGITS);
}

function isDomain(name: string): boolean {
  const labels = name.split(".");
  return labels.every(l => l !== "" && l.length < 64 && consistsOf(l, PLAIN + "-") && !l.startsWith("-") && !l.endsWith("-")) && !isNumber(labels[labels.length - 1]);
}

function hostIn(uri: string): string | null {
  const start = uri.indexOf("://");
  if (start < 1 || !LETTERS.includes(uri[0]) || !consistsOf(uri.slice(0, start), PLAIN + "+-.")) return null;
  let end = start + 3;
  while (end < uri.length && !"/?#".includes(uri[end])) end++;
  const both = uri.slice(start + 3, end).split(":"), host = withoutDot(both[0]);
  return both.length <= 2 && consistsOf(both.at(1) ?? "", DIGITS) && isDomain(host) ? host : null;
}

function isMailDomain(text: string): boolean {
  return text !== "" && consistsOf(lower(text), PLAIN + "-.");
}

function isMailbox(text: string): boolean {
  const at = text.indexOf("@");
  return at > 0 && consistsOf(lower(text.slice(0, at)), PLAIN + "!#$%&'*+-./=?^_`{|}~") && isMailDomain(text.slice(at + 1));
}

function covers(limit: string, host: string): boolean {
  return limit.startsWith(".") ? host.endsWith(limit) : host === limit;
}

/** Empty if it is within. A name that stands for many is within what is excluded if one of them is. */
function whyNotWithin(name: GeneralName, subtree: GeneralName, isExcluded: boolean): string {
  const a = name.value, b = subtree.value, text = latin1(a), limit = latin1(b);
  switch (name.kind) {
    case NameKind.Dns: {
      const host = withoutDot(lower(text)), domain = withoutDot(lower(limit)), dot = domain.indexOf(".");
      if (isExcluded && host.startsWith("*.") && dot >= 0 && domain.slice(dot) === host.slice(1)) return "";
      return limit === "" || isWithinDomain(host, domain) ? "" : OUTSIDE;
    }
    case NameKind.Address:
      if (a.length !== 4 && a.length !== 16) return ODD_NAME;
      if (b.length !== 8 && b.length !== 32) return ODD_LIMIT;
      if (b.length !== 2 * a.length) return OUTSIDE;
      for (let i = 0; i < a.length; i++) if (((a[i] ^ b[i]) & b[a.length + i]) !== 0) return OUTSIDE;
      return "";
    case NameKind.Directory: {
      const whole = canonical(a), start = canonical(b);
      return isEqual(whole.subarray(0, start.length), start) ? "" : OUTSIDE;
    }
    case NameKind.Email: {
      const at = text.indexOf("@") + 1, atLimit = limit.indexOf("@") + 1;
      if (!isMailbox(text) || !(atLimit > 0 ? isMailbox(limit) : isMailDomain(limit))) return ODD_NAME;
      if (atLimit === 0) return covers(lower(limit), lower(text.slice(at))) ? "" : OUTSIDE;
      return lower(text) === lower(limit) && ((isExcluded && name.isFromSubject) || text.slice(0, at) === limit.slice(0, atLimit)) ? "" : OUTSIDE;
    }
    case NameKind.Uri: {
      const host = hostIn(lower(text)), domain = withoutDot(lower(limit));
      if (host === null) return ODD_NAME;
      if (!isDomain(domain.startsWith(".") ? domain.slice(1) : domain)) return ODD_LIMIT;
      return covers(domain, host) ? "" : OUTSIDE;
    }
    default:
      return "UNSUPPORTED_CONSTRAINT_TYPE";
  }
}

function violationBy(name: GeneralName, by: Certificate): string {
  let flaw = "", isFound = false;
  for (const subtree of by.permitted) {
    if (subtree.kind !== name.kind) continue;
    if (subtree.hasBounds) return "SUBTREE_MINMAX";
    if (isFound) continue;
    flaw = whyNotWithin(name, subtree, false);
    if (flaw !== "" && flaw !== OUTSIDE) return flaw;
    isFound = flaw === "";
  }
  if (flaw !== "") return flaw;
  for (const subtree of by.excluded) {
    if (subtree.kind !== name.kind) continue;
    flaw = subtree.hasBounds ? "SUBTREE_MINMAX" : whyNotWithin(name, subtree, true) || "EXCLUDED_VIOLATION";
    if (flaw !== OUTSIDE) return flaw;
  }
  return "";
}

function violation(subject: Certificate, by: Certificate): string {
  const attributes = attributesOf(subject.subject);
  if ((attributes.length + subject.names.length) * (by.permitted.length + by.excluded.length) > 1 << 20) return "UNSPECIFIED";
  let flaw = attributes.length > 0 ? violationBy(new GeneralName(NameKind.Directory, subject.subject), by) : "";
  for (const a of attributes.filter(a => a.isEmail())) {
    const mailbox = new GeneralName(NameKind.Email, a.value);
    mailbox.isFromSubject = true;
    flaw ||= a.tag === Tag.Ascii ? violationBy(mailbox, by) : ODD_NAME;
  }
  for (const name of subject.names) flaw ||= violationBy(name, by);
  return flaw;
}

function mayBeTakenForHost(written: string): boolean {
  const name = lower(written.startsWith("*.") ? written.slice(2) : written);
  return name !== "" && consistsOf(name, PLAIN + "_:-.") && !name.startsWith("-") && !name.startsWith(".") && !name.includes("..");
}

function isHostOfLabels(name: string): boolean {
  const isWellJoined = !["..", "-.", ".-"].some(odd => name.includes(odd)) && !["-", "."].some(odd => name.startsWith(odd) || name.endsWith(odd));
  return name.includes(".") && consistsOf(name, PLAIN + "_-.") && isWellJoined;
}

/** For a leaf that lists no host, so that what it is called is taken for one */
function violationByCommonName(leaf: Certificate, by: Certificate): string {
  const isWithin = (host: string, subtree: GeneralName): boolean => subtree.value.length === 0 || isWithinDomain(host, lower(latin1(subtree.value)));
  const permitted = by.permitted.filter(s => s.kind === NameKind.Dns), excluded = by.excluded.filter(s => s.kind === NameKind.Dns);
  for (const a of attributesOf(leaf.subject).filter(a => a.isCommonName())) {
    let host = a.text();
    if (host === null) return "UNSPECIFIED";
    while (host.endsWith("\0")) host = host.slice(0, -1);
    if (host.includes("\0")) return ODD_NAME;
    const name = lower(host);
    if (!isHostOfLabels(name)) continue;
    if (permitted.some(s => s.isBounded)) return "SUBTREE_MINMAX";
    if (permitted.length > 0 && !permitted.some(s => isWithin(name, s))) return OUTSIDE;
    const first = excluded.find(s => s.isBounded || isWithin(name, s));
    if (first !== undefined) return first.isBounded ? "SUBTREE_MINMAX" : "EXCLUDED_VIOLATION";
  }
  return "";
}

function flawInTime(c: Certificate, now: number): string {
  return now > c.notAfter ? "CERT_HAS_EXPIRED" : now < c.notBefore ? "CERT_NOT_YET_VALID" : "";
}

function flawInTimeOf(list: Revocations, now: number): string {
  return list.notAfter >= 0 && now > list.notAfter ? "CRL_HAS_EXPIRED" : now < list.notBefore ? "CRL_NOT_YET_VALID" : "";
}

function concerns(list: Revocations, c: Certificate): boolean {
  return (c.isCa ? list.isForIssuers : list.isForLeaves) && (!list.place.isGiven || c.places.some(place => place.isLike(list.place)));
}

/** SHA-256 of keys that no chain may have, as X.509 writes them */
const BLOCKED =
  "49dd353dc2b919a3770645117d0e60c16115e7d1bc259eefe734b00ea434fe5f 5c0660a2b164910d8ff589c18e14552e9e0ec237dcefe2cb736d41a4811f81a0 " +
  "63ecefee431d49523bc1136c4e72d0206a477086caf606cd5cf025686c109cf8 92c063d67e8f14db71d288e11266ffdaf69cbf115f7bab14f3bc2f68d25e0e30 " +
  "ebed6475c2c2d80fcb199f3fe8dd6e6b3ce60b77eb15d4e42c3dec0c6f5b5105 ec4ffa1ad0ac88081314b7aaffef6a91f97cd57291bb5ba686c5415f5eb4f6b6 " +
  "43bffa19d6ef651451f6841e019931e96f6f2eaeff28ab4b6f1ce4576de2717b e0254c7fcdc265e2f0f8a428dabb75ab4ae039b4872d62f5ee57f0877d5a8a41 " +
  "04db3b7ddf683b1d4b5b64fe743a3a8d8c3d71f0c339d7dc25b343e665a9eb5b 34556838281688d1c967d43d1372a1bbaf389277222f03e1017b18b348a1f00e " +
  "8429351035ba90ba14ef3f7ae38ca35480605a0296aa6c263c6a9b26bb9a48e1 aa4216dc80a7299ae6de08444bea2c588dc873631ebc563c0776d83a1b61e3ce " +
  "c2690b6bf35a9364e697735ec630bfd9d2cd59040e3908a66765168e3282b04e 1a942e3925b809896b4b291a8cd2e7bc5f1d533aa523b8353b2df377b0f0adbe " +
  "0169613548123dab14afffcb5a3f0e804c70ac903f29ecad55ed43dc75f13881 c073efb31422ff4db99dc24d7442438e942c73cd3c61b529a8ba32542e946b86";
export const alsoBlocked: Uint8Array[] = [];
let blocked: Uint8Array[] | null = null;

function isBlocked(c: Certificate): boolean {
  const digest = digestOf(Digest.Sha256, c.keyInfo);
  return (blocked ??= BLOCKED.split(" ").map(fromHex)).some(b => isEqual(b, digest)) || alsoBlocked.some(b => isEqual(b, digest));
}

const LONGEST = 100;
const UNREADABLE = "UNREADABLE_NAME";

/** It goes one way up, and takes what is trusted before what has been sent. */
class Examination {
  private readonly path: Certificate[] = [];
  private anchor: Certificate | null = null;
  private trustsAny: boolean;
  /** Why something in the store has been passed over */
  private ignored = "";
  /** The first if that ends it, or else the last */
  private flaw = "";

  constructor(
    private readonly given: Certificate[],
    private readonly store: Store,
    private readonly purpose: Purpose,
    private readonly now: number,
    private readonly rules: Rules,
  ) {
    this.trustsAny = rules.trustsAny;
  }

  private note(flaw: string): void {
    if (flaw !== "" && (this.flaw === "" || !this.rules.stopsAtFirst)) this.flaw = flaw;
  }

  private get top(): Certificate {
    return this.path[this.path.length - 1];
  }

  private trustedIssuerOf(c: Certificate): Certificate | null {
    for (const other of this.store.named(c.issuer)) {
      if (!c.mayBeIssuedBy(other)) continue;
      const flaw = flawInTime(other, this.now);
      if (flaw === "") return other;
      this.ignored ||= flaw;
    }
    return null;
  }

  private isInStore(c: Certificate): boolean {
    return flawInTime(c, this.now) === "" && this.store.named(c.subject).some(other => isEqual(other.der, c.der));
  }

  private servesPurpose(c: Certificate, asCa: boolean): boolean {
    if ((c.purposes & this.purpose) === 0) return false;
    return asCa ? this.mayIssue(c) : (c.usage & (Usage.Signature | Usage.Agreement | (this.purpose === Purpose.Server ? Usage.Encipherment : 0))) !== 0;
  }

  private mayIssue(c: Certificate): boolean {
    return (c.usage & Usage.Certificates) !== 0 && (c.isCa || (c.version === 1 ? c.mayBeIssuedBy(c) : c === this.anchor && !c.hasConstraints && c.usage >= 0));
  }

  /** What is wrong with where it ends */
  private climb(): string {
    const path = this.path, left = this.given.slice(1);
    path.push(this.given[0]);
    while (path.length <= LONGEST && !this.top.mayBeIssuedBy(this.top) && this.trustedIssuerOf(this.top) === null) {
      const c = this.top, at = left.findIndex(other => c.mayBeIssuedBy(other));
      if (at < 0) break;
      path.push(left.splice(at, 1)[0]);
    }
    let root: Certificate | null = null;
    if (this.top.mayBeIssuedBy(this.top)) {
      if (path.length > 1) root = path.pop()!;
      else return this.isInStore(this.top) ? "" : ((this.ignored = ""), "DEPTH_ZERO_SELF_SIGNED_CERT");
    }
    const sent = path.length;
    while (path.length <= LONGEST && !this.top.mayBeIssuedBy(this.top) && !(this.trustsAny && path.length > sent)) {
      const issuer = this.trustedIssuerOf(this.top);
      if (issuer === null) break;
      path.push(issuer);
    }
    if (path.length > sent && (this.trustsAny || this.top.mayBeIssuedBy(this.top))) return "";
    if (this.trustsAny && this.isInStore(path[0])) return (path.length = 1), "";
    if (path.length > LONGEST) return "CERT_CHAIN_TOO_LONG";
    if (root === null || !this.top.mayBeIssuedBy(root)) return path.length > sent ? "UNABLE_TO_GET_ISSUER_CERT" : "UNABLE_TO_GET_ISSUER_CERT_LOCALLY";
    path.push(root);
    return "SELF_SIGNED_CERT_IN_CHAIN";
  }

  private checkExtensions(): void {
    let below = 0;
    for (const [i, c] of this.path.entries()) {
      if (c.hasUnknownCritical) this.note("UNHANDLED_CRITICAL_EXTENSION");
      if (i > 0 && !this.mayIssue(c)) this.note("INVALID_CA");
      if (!this.servesPurpose(c, i > 0)) this.note("INVALID_PURPOSE");
      if (i > 1 && c.pathLength >= 0 && below > c.pathLength) this.note("PATH_LENGTH_EXCEEDED");
      if (i > 0 && !c.isSelfIssued()) below++;
    }
  }

  private checkRevocation(at: int): void {
    const { path, now } = this, c = path[at], above = path.slice(Math.min(at + 1, path.length - 1));
    let best: Revocations | null = null, signer = c, most = 0;
    for (const list of this.rules.revocations) {
      if (list.isPartial || !isSameName(list.issuer, c.issuer)) continue;
      const by = above.findIndex(other => isSameName(other.subject, list.issuer) && list.authority.fits(other));
      if (by < 0) continue;
      const merit = (list.hasUnknownCritical ? 0 : 16) + (concerns(list, c) ? 8 : 0) + (flawInTimeOf(list, now) === "" ? 4 : 0) + (by === 0 ? 2 : 1);
      if (merit < most || (merit === most && list.notBefore <= best!.notBefore)) continue;
      best = list;
      signer = above[by];
      most = merit;
    }
    if (best === null) return this.note("UNABLE_TO_GET_CRL");
    if ((signer.usage & Usage.Revocations) === 0) this.note("KEYUSAGE_NO_CRL_SIGN");
    if (!concerns(best, c)) this.note("DIFFERENT_CRL_SCOPE");
    this.note(flawInTimeOf(best, now));
    if (!best.isSignedBy(signer)) this.note("CRL_SIGNATURE_FAILURE");
    if (best.hasUnknownCritical) this.note("UNHANDLED_CRITICAL_CRL_EXTENSION");
    if (best.serials.has(latin1(c.serial))) this.note("CERT_REVOKED");
  }

  private checkSignatures(): void {
    const path = this.path, top = path.length - 1, startsAtTop = this.trustsAny || this.top.mayBeIssuedBy(this.top);
    if (top === 0 && !startsAtTop) this.note(this.ignored || "UNABLE_TO_VERIFY_LEAF_SIGNATURE");
    for (let i = startsAtTop || top === 0 ? top : top - 1; i >= 0; i--) {
      if (i < top && !path[i].isSignedBy(path[i + 1])) this.note("CERT_SIGNATURE_FAILURE");
      this.note(flawInTime(path[i], this.now));
    }
  }

  private checkNames(): void {
    const path = this.path, leaf = path[0];
    for (let i = path.length - 1; i >= 0; i--) {
      for (let j = path.length - 1; j > i && (i === 0 || !path[i].isSelfIssued()); j--) if (path[j].limitsNames) this.note(violation(path[i], path[j]));
    }
    if (leaf.hasNames || !path.slice(1).some(c => c.limitsNames)) return;
    const odd = attributesOf(leaf.subject).find(a => a.isCommonName() && (a.text() === null || mayBeTakenForHost(a.text() ?? "")));
    if (odd !== undefined) this.note(odd.text() !== null ? "NAME_CONSTRAINTS_WITHOUT_SANS" : this.flaw === "" ? UNREADABLE : "OUT_OF_MEM");
  }

  private checkCommonNames(): void {
    const leaf = this.path[0];
    let flaw = "";
    for (const c of leaf.names.some(n => n.kind === NameKind.Dns) ? [] : this.path.slice(1)) if (c.limitsNames) flaw ||= violationByCommonName(leaf, c);
    this.note(flaw);
  }

  verdict(): string {
    const path = this.path, leaf = this.given[0], { host, revocations } = this.rules;
    if (!leaf.isSound) return "INVALID_EXTENSION";
    if (leaf.isSelfIssued() && !leaf.mayBeIssuedBy(leaf) && this.servesPurpose(leaf, false) && this.isInStore(leaf)) this.trustsAny = true;
    const end = this.climb();
    if (end !== "") this.note(this.ignored || end);
    else this.anchor = this.top;
    this.checkExtensions();
    if (host !== "" && !isFor(leaf, host)) this.note("ERR_TLS_CERT_ALTNAME_INVALID");
    for (let i = 0; i < path.length && revocations.length > 0; i++) this.checkRevocation(i);
    this.checkSignatures();
    this.checkNames();
    if (isFatal(this.flaw, true)) return this.flaw;
    if (end === "") this.note(flawInPolicies(path));
    this.checkCommonNames();
    return path.some(isBlocked) || (this.flaw !== "" && this.given.some(isBlocked)) ? "CERT_REVOKED" : this.flaw;
  }
}

/** What is above a certificate, as far as `store` has it */
export function chainAbove(c: Certificate, store: Store, now: number): Certificate[] {
  const all: Certificate[] = [];
  for (let below = c; !below.mayBeIssuedBy(below) && all.length < 16; ) {
    const subject = below, issuer = store.named(subject.issuer).find(other => subject.mayBeIssuedBy(other) && flawInTime(other, now) === "");
    if (issuer === undefined) break;
    all.push((below = issuer));
  }
  return all;
}

/** Nobody can ask to go on after it. Who would not have gone on after an earlier flaw has given up for that one. */
export function isFatal(flaw: string, goesOn: boolean): boolean {
  return flaw === "INVALID_EXTENSION" || flaw === UNREADABLE || (goesOn && flaw === "OUT_OF_MEM");
}

/** What is wrong with the first of `given`, if anything. `now` is in seconds since 1970. */
export function flawInChain(given: Certificate[], store: Store, purpose: Purpose, now: number, rules: Rules = new Rules()): string {
  try {
    return new Examination(given.slice(), store, purpose, now, rules).verdict();
  } catch {
    return "UNSPECIFIED";
  }
}

function withoutDot(name: string): string {
  return name.endsWith(".") ? name.slice(0, -1) : name;
}

function consistsOf(text: string, allowed: string): boolean {
  for (let i = 0; i < text.length; i++) if (!allowed.includes(text[i])) return false;
  return true;
}

function isHostName(host: string): boolean {
  const labels = lower(host).split(".");
  return consistsOf(lower(host), PLAIN + "-_.") && !(labels.length <= 4 && labels.every(isNumber));
}

function matches(written: string, host: string): boolean {
  const pattern = lower(withoutDot(written));
  const labels = pattern.split(".");
  for (let i = 0; i < pattern.length; i++) if (pattern.charCodeAt(i) < 0x21 || pattern.charCodeAt(i) > 0x7f) return false;
  if (labels.includes("")) return false;
  const around = labels[0].split("*");
  if (around.length !== 2 || labels[0].includes("xn--") || labels.length < 3) return pattern === host;
  const dot = host.indexOf(".");
  const first = host.slice(0, Math.max(dot, 0));
  return first !== "" && host.slice(dot) === pattern.slice(labels[0].length) && first.length >= labels[0].length - 1 && first.startsWith(around[0]) && first.endsWith(around[1]);
}

/** The zone of an IPv6 address does not count. */
export function addressIn(host: string): Uint8Array | null {
  const at = host.indexOf("%"), zone = lower(host.slice(at + 1));
  if (at < 0) return parse4(host) ?? parse6(host);
  return zone !== "" && consistsOf(zone, "abcdefghijklmnopqrstuvwxyz0123456789-.:") ? parse6(host.slice(0, at)) : null;
}

/** As `tls.checkServerIdentity`. */
export function isFor(c: Certificate, name: string): boolean {
  const address = addressIn(withoutDot(name));
  if (address !== null) return c.names.some(n => n.kind === NameKind.Address && isEqual(n.value, address));
  const host = withoutDot(withoutDot(asciiLower(name) ?? domainToAscii(name) ?? "*"));
  if (!isHostName(host)) return false;
  const names = c.names.filter(n => n.kind === NameKind.Dns).map(n => latin1(n.value));
  try {
    return (names.length > 0 ? names : c.commonNames()).some(n => matches(n, host));
  } catch {
    return false;
  }
}
