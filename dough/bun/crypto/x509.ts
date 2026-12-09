"use dough";
// RFC 5280.
import { latin1 } from "dough";
import { fromHex, isEqual } from "./bytes.ts";
import { PublicKey, schemeIn } from "./keys.ts";
import { Reader, Tag, arc, malformed, only } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import { checkAlgorithm, checkBits, checkCertificate, checkExtension, checkId, checkName, flagIn, time } from "./shapes.ts";
import { Writer } from "./writer.ts";

const ATTRIBUTE = fromHex("5504");
const EXTENSION = fromHex("551d");
const PURPOSE = fromHex("2b060105050703");
const PKCS9 = fromHex("2a864886f70d0109");

export const enum NameKind {
  Email = 1,
  Dns = 2,
  Directory = 4,
  Uri = 6,
  Address = 7,
}

export class GeneralName {
  constructor(
    readonly kind: u8,
    readonly value: Bytes,
  ) {}

  /** As a constraint, it says how far it reaches, and that is not as far as it would. */
  hasBounds = false;
  isBounded = false;
  isFromSubject = false;

  static next(from: Reader): GeneralName {
    const tag = from.tag();
    if ((tag & 0xc0) !== Tag.Implicit) malformed();
    return new GeneralName(tag & 31, from.any());
  }
}

export const enum Usage {
  Signature = 128,
  Encipherment = 32,
  Agreement = 8,
  Certificates = 4,
  Revocations = 2,
}

export const enum Purpose {
  Server = 1,
  Client = 2,
}

const TEXTS: int[] = [Tag.Utf8, Tag.Printable, Tag.Teletex, Tag.Ascii, Tag.Visible, Tag.FourBytes, Tag.TwoBytes];
const OTHER_TEXTS: int[] = [Tag.Numeric, Tag.ShortTime, Tag.LongTime];

function utf8Of(tag: int, text: Bytes): Bytes {
  if (tag === Tag.Utf8 || text.every(c => c > 0 && c < 128)) return text;
  let all = "";
  for (const from = new Reader(text); !from.isEmpty(); ) all += String.fromCodePoint(Math.min(tag === Tag.FourBytes ? from.u32() : tag === Tag.TwoBytes ? from.u16() : from.u8(), 0x10ffff));
  return new TextEncoder().encode(all);
}

export class Attribute {
  constructor(
    readonly id: Bytes,
    readonly tag: int,
    readonly value: Bytes,
  ) {}

  /** The bytes of its UTF-8, or null if it is no text */
  text(): string | null {
    return TEXTS.includes(this.tag) || OTHER_TEXTS.includes(this.tag) ? latin1(utf8Of(this.tag, this.value)) : null;
  }

  isCommonName(): boolean {
    return arc(this.id, ATTRIBUTE) === 3;
  }

  isEmail(): boolean {
    return arc(this.id, PKCS9) === 1;
  }
}

export function attributesOf(name: Bytes): Attribute[] {
  "use total";
  const all: Attribute[] = [];
  for (const sets = only(name, Tag.Sequence); !sets.isEmpty(); ) {
    for (const set = sets.inside(Tag.Set); !set.isEmpty(); ) {
      const pair = set.inside(Tag.Sequence);
      all.push(new Attribute(pair.contents(Tag.Id), pair.tag(), pair.any()));
      pair.finish();
    }
  }
  return all;
}

/** Large ones are all the same. */
export function countIn(unsigned: Bytes): Int<0, 0xffff> {
  return unsigned.length > 2 ? 0xffff : unsigned.length === 2 ? (unsigned[0] << 8) | unsigned[1] : unsigned.length === 1 ? unsigned[0] : 0;
}

export const enum OnPolicies {
  Policies = 32,
  Mappings = 33,
  Constraints = 36,
  NoneForAny = 54,
}

export class Ruling {
  constructor(
    readonly id: int,
    readonly value: Bytes,
  ) {}
}

const ON_POLICIES: int[] = [OnPolicies.Policies, OnPolicies.Mappings, OnPolicies.Constraints, OnPolicies.NoneForAny];
const COUNTING: int[] = [14, 15, 17, 19, 30, 31, 35, 37];
const UNDERSTOOD: int[] = [15, 17, 19, 30, 32, 33, 36, 37, 54];

/** What is said about who has signed */
class Authority {
  private id: Bytes | null = null;
  private name: Bytes | null = null;
  private serial: Bytes | null = null;

  read(all: Reader): void {
    if (all.tag() === Tag.Implicit) this.id = all.any();
    for (const names = new Reader(all.optional(Tag.Explicit + 1)); !names.isEmpty(); ) {
      const name = GeneralName.next(names);
      if (name.kind === NameKind.Directory) this.name ??= name.value;
    }
    if (!all.isEmpty()) this.serial = all.any();
  }

  fits(c: Certificate): boolean {
    const { id, name, serial } = this, own = c.id;
    if (id !== null && own !== null && !isEqual(id, own)) return false;
    return (serial === null || isEqual(serial, c.serial)) && (name === null || isSameName(name, c.issuer));
  }
}

/** Where a list of revocations is to be found */
class Place {
  isGiven = false;
  private readonly names: GeneralName[] = [];

  /** One that is relative to the issuer is like no other. */
  read(place: Reader): void {
    this.isGiven = true;
    for (const list = new Reader(place.optional(Tag.Explicit)); !list.isEmpty(); ) this.names.push(GeneralName.next(list));
  }

  isLike(other: Place): boolean {
    const isSame = (a: GeneralName, b: GeneralName): boolean => a.kind === b.kind && (a.kind === NameKind.Directory ? isSameName(a.value, b.value) : isEqual(a.value, b.value));
    return !this.isGiven || this.names.some(a => other.names.some(b => isSame(a, b)));
  }
}

export class Certificate {
  readonly signed: Bytes;
  readonly algorithm: Bytes;
  readonly signature: Bytes;
  readonly version: int;
  readonly serial: Bytes;
  readonly issuer: Bytes;
  readonly subject: Bytes;
  readonly notBefore: int;
  readonly notAfter: int;
  readonly keyInfo: Bytes;
  readonly key: PublicKey;
  hasConstraints = false;
  isCa = false;
  pathLength: int = -1;
  /** -1 if it does not say. */
  usage: Int<-1, 255> = -1;
  purposes: Int<-1, 3> = -1;
  id: Bytes | null = null;
  private readonly authority = new Authority();
  /** Of the lists that are by the issuer, and for all reasons */
  readonly places: Place[] = [];
  hasUnknownCritical = false;
  /** No extension that counts is damaged or there twice. */
  isSound = true;
  hasDamagedUsage = false;
  hasNames = false;
  limitsNames = false;
  /** The extensions on policies, as they are written */
  readonly rulings: Ruling[] = [];
  readonly names: GeneralName[] = [];
  readonly permitted: GeneralName[] = [];
  readonly excluded: GeneralName[] = [];

  /** Throws `Malformed`. */
  constructor(readonly der: Bytes) {
    "use total";
    "use open";
    checkCertificate(this.der);
    const outer = only(this.der, Tag.Sequence);
    this.signed = outer.whole(Tag.Sequence);
    this.algorithm = outer.whole(Tag.Sequence);
    this.signature = outer.bits();
    outer.finish();
    const inner = only(this.signed, Tag.Sequence);
    this.version = inner.tag() === Tag.Explicit ? inner.inside(Tag.Explicit).small() + 1 : 1;
    this.serial = inner.contents(Tag.Integer);
    if (this.version > 3 || this.serial.length === 0 || !isEqual(inner.whole(Tag.Sequence), this.algorithm)) malformed();
    this.issuer = inner.whole(Tag.Sequence);
    const validity = inner.inside(Tag.Sequence);
    this.notBefore = time(validity);
    this.notAfter = time(validity);
    validity.finish();
    this.subject = inner.whole(Tag.Sequence);
    this.keyInfo = inner.whole(Tag.Sequence);
    this.key = PublicKey.from(this.keyInfo);
    inner.optional(Tag.Implicit + 1);
    inner.optional(Tag.Implicit + 2);
    if (this.version === 3 && !inner.isEmpty()) this.extensions(only(inner.contents(Tag.Explicit + 3), Tag.Sequence));
    inner.finish();
  }

  private extensions(all: Reader): void {
    const seen = new Uint8Array(256);
    while (!all.isEmpty()) {
      const extension = all.inside(Tag.Sequence);
      const id = arc(extension.contents(Tag.Id), EXTENSION);
      if (flagIn(extension) && !UNDERSTOOD.includes(id)) this.hasUnknownCritical = true;
      const value = extension.contents(Tag.Octets);
      if (ON_POLICIES.includes(id)) this.rulings.push(new Ruling(id, value));
      if (id < 0 || !COUNTING.includes(id)) continue;
      if (seen[id] === 1) this.isSound = false;
      else this.tryExtension(id, value);
      seen[id] = 1;
    }
  }

  private tryExtension(id: int, value: Bytes): void {
    try {
      checkExtension(id, value);
      this.extension(id, value);
    } catch {
      this.isSound = false;
      if (id === 15) this.hasDamagedUsage = true;
    }
  }

  private extension(id: int, value: Bytes): void {
    if (id === 14) return void (this.id = only(value, Tag.Octets).rest);
    if (id === 15) return void (this.usage = Math.max(new Reader(only(value, Tag.Bits).rest.subarray(1)).tag(), 0));
    const all = only(value, Tag.Sequence);
    if (id === 17) {
      this.hasNames = true;
      while (!all.isEmpty()) this.names.push(GeneralName.next(all));
    } else if (id === 19) {
      this.hasConstraints = true;
      this.isCa = flagIn(all);
      if (!all.isEmpty()) this.pathLength = countIn(all.unsigned());
    } else if (id === 30) {
      this.limitsNames = true;
      subtrees(new Reader(all.optional(Tag.Explicit)), this.permitted);
      subtrees(new Reader(all.optional(Tag.Explicit + 1)), this.excluded);
    } else if (id === 35) {
      this.authority.read(all);
    } else if (id === 31) {
      while (!all.isEmpty()) {
        const parts = all.inside(Tag.Sequence), place = new Place();
        if (parts.tag() === Tag.Explicit) place.read(parts.inside(Tag.Explicit));
        if (parts.isEmpty()) this.places.push(place);
      }
    } else if (id === 37) {
      let purposes = 0;
      while (!all.isEmpty()) {
        const purpose = arc(all.contents(Tag.Id), PURPOSE);
        if (purpose === Purpose.Server || purpose === Purpose.Client) purposes |= purpose;
      }
      this.purposes = purposes & 3;
    }
  }

  isSelfIssued(): boolean {
    return isSameName(this.subject, this.issuer);
  }

  /** Going by names, identifiers and what the key is for. */
  mayBeIssuedBy(other: Certificate): boolean {
    if (!isSameName(this.issuer, other.subject) || !this.isSound || !other.isSound || (other.usage & Usage.Certificates) === 0) return false;
    return this.authority.fits(other);
  }

  isSignedBy(other: Certificate): boolean {
    return this.isSignedWith(other.key);
  }

  isSignedWith(key: PublicKey): boolean {
    return isSigned(key, this.algorithm, this.signed, this.signature);
  }

  commonNames(): string[] {
    return attributesOf(this.subject)
      .filter(a => a.isCommonName() && a.text() !== null)
      .map(a => a.text() ?? "");
  }
}

function isSigned(key: PublicKey, algorithm: Bytes, signed: Bytes, signature: Bytes): boolean {
  try {
    const scheme = schemeIn(algorithm);
    return scheme !== null && key.verify(scheme, signed, signature);
  } catch {
    return false;
  }
}

class Extension implements Value {
  /** The last number of those in 2.5.29, or -1 */
  readonly id: int;
  readonly isCritical: boolean;
  readonly value: Bytes;

  constructor(parts: Reader) {
    const id = parts.contents(Tag.Id);
    checkId(id);
    this.id = arc(id, EXTENSION);
    this.isCritical = flagIn(parts);
    this.value = parts.contents(Tag.Octets);
    parts.finish();
  }
}

export class Revocations {
  private readonly signed: Bytes;
  private readonly algorithm: Bytes;
  private readonly signature: Bytes;
  private readonly agrees: boolean;
  readonly issuer: Bytes;
  readonly notBefore: int;
  /** -1 if it does not say. */
  readonly notAfter: int;
  readonly serials = new Set<string>();
  readonly authority = new Authority();
  hasUnknownCritical = false;
  /** It is divided in ways that are not followed here. */
  isPartial = false;
  isForLeaves = true;
  isForIssuers = true;
  readonly place = new Place();

  /** Throws `Malformed`. */
  constructor(der: Bytes) {
    "use open";
    const outer = only(der, Tag.Sequence);
    this.signed = outer.whole(Tag.Sequence);
    this.algorithm = outer.whole(Tag.Sequence);
    const bits = outer.contents(Tag.Bits);
    outer.finish();
    checkBits(bits);
    checkAlgorithm(only(this.algorithm, Tag.Sequence));
    this.signature = bits.subarray(1);
    const inner = only(this.signed, Tag.Sequence), isNew = inner.tag() === Tag.Integer;
    if (isNew && inner.small() !== 1) malformed();
    const algorithm = inner.whole(Tag.Sequence);
    checkAlgorithm(only(algorithm, Tag.Sequence));
    this.agrees = isEqual(algorithm, this.algorithm) && new Reader(bits).tag() === 0;
    this.issuer = inner.whole(Tag.Sequence);
    checkName(only(this.issuer, Tag.Sequence));
    this.notBefore = time(inner);
    this.notAfter = inner.tag() === Tag.ShortTime || inner.tag() === Tag.LongTime ? time(inner) : -1;
    for (const list = new Reader(inner.optional(Tag.Sequence)); !list.isEmpty(); ) this.entry(list.inside(Tag.Sequence), isNew);
    if (isNew && !inner.isEmpty()) this.extensions(only(inner.contents(Tag.Explicit), Tag.Sequence));
    inner.finish();
  }

  private entry(parts: Reader, isNew: boolean): void {
    this.serials.add(latin1(parts.integer()));
    time(parts);
    if (isNew && !parts.isEmpty()) {
      const all = parts.inside(Tag.Sequence);
      if (all.isEmpty()) malformed();
      while (!all.isEmpty()) if (new Extension(all.inside(Tag.Sequence)).isCritical) this.hasUnknownCritical = true;
    }
    parts.finish();
  }

  private extensions(all: Reader): void {
    const seen: int[] = [];
    if (all.isEmpty()) malformed();
    while (!all.isEmpty()) {
      const { id, isCritical, value } = new Extension(all.inside(Tag.Sequence));
      if (id !== 28 && id !== 35) {
        this.hasUnknownCritical ||= isCritical;
        continue;
      }
      if (seen.includes(id)) malformed();
      seen.push(id);
      checkExtension(id, value);
      if (id === 35) this.authority.read(only(value, Tag.Sequence));
      else this.scope(only(value, Tag.Sequence));
    }
  }

  private scope(parts: Reader): void {
    if (parts.tag() === Tag.Explicit) this.place.read(parts.inside(Tag.Explicit));
    let limits = 0;
    while (!parts.isEmpty()) {
      const which = parts.tag() - Tag.Implicit, isSet = new Reader(parts.any()).tag() !== 0;
      if (which === 3 || (which === 4 && isSet)) this.isPartial = true;
      else if (isSet) {
        limits++;
        this.isForLeaves &&= which === 1;
        this.isForIssuers &&= which === 2;
      }
    }
    if (limits > 1) this.isPartial = true;
  }

  isSignedBy(issuer: Certificate): boolean {
    return this.agrees && isSigned(issuer.key, this.algorithm, this.signed, this.signature);
  }
}

const FROM_ZERO = fromHex("800100");

function subtrees(list: Reader, into: GeneralName[]): void {
  while (!list.isEmpty()) {
    const subtree = list.inside(Tag.Sequence);
    const base = GeneralName.next(subtree);
    base.hasBounds = !subtree.isEmpty();
    base.isBounded = base.hasBounds && !isEqual(subtree.rest, FROM_ZERO);
    into.push(base);
  }
}

/** In small letters, with no more than a blank between them */
function wordsIn(text: Bytes): Uint8Array {
  const words = new Uint8Array(text.length);
  let end = 0;
  for (const c of text) {
    const isBlank = c === 32 || (c >= 9 && c <= 13);
    if (!isBlank) words[end++] = c >= 65 && c <= 90 ? c + 32 : c;
    else if (end > 0 && words[end - 1] !== 32) words[end++] = 32;
  }
  return words.slice(0, end > 0 && words[end - 1] === 32 ? end - 1 : end);
}

/** As OpenSSL compares names */
export function canonical(name: Bytes): Uint8Array {
  const all = new Writer();
  for (const sets = only(name, Tag.Sequence); !sets.isEmpty(); ) {
    const set = new Writer(), members: Bytes[] = [];
    for (const pairs = sets.inside(Tag.Set); !pairs.isEmpty(); ) {
      const pair = pairs.inside(Tag.Sequence), both = new Writer(), whole = new Writer();
      both.add(pair.whole(Tag.Id));
      if (TEXTS.includes(pair.tag())) both.element(Tag.Utf8, wordsIn(utf8Of(pair.tag(), pair.any())));
      else both.add(pair.rest);
      whole.element(Tag.Sequence, both.from(0));
      members.push(whole.from(0).slice());
    }
    for (const member of members.sort((a, b) => (latin1(a) < latin1(b) ? -1 : 1))) set.add(member);
    all.element(Tag.Set, set.from(0));
  }
  return all.from(0).slice();
}

export function isSameName(a: Bytes, b: Bytes): boolean {
  try {
    return isEqual(a, b) || isEqual(canonical(a), canonical(b));
  } catch {
    return false;
  }
}

/** Without looking at the rest. */
export function subjectOf(der: Bytes): Bytes {
  "use total";
  const inner = new Reader(der).inside(Tag.Sequence).inside(Tag.Sequence);
  inner.optional(Tag.Explicit);
  for (let i = 0; i < 4; i++) inner.any();
  return inner.whole(Tag.Sequence);
}
