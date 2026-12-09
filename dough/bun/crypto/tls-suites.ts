"use dough";
"use on demand";
// What the two sides can agree on, and what OpenSSL calls it.
import { aes128 } from "dough";
import { Digest, sizeOf } from "./hash.ts";
import { KeyKind, PublicKey, Scheme } from "./keys.ts";

export const enum Version {
  Tls10 = 0x301,
  Tls11,
  Tls12,
  Tls13,
}

export class Suite {
  readonly name: string;
  readonly standardName: string;
  readonly digest: Digest;
  /** For CBC. */
  readonly mac: Digest | null;
  readonly keySize: 16 | 24 | 32;
  /** For CBC. */
  readonly blockSize: 8 | 16;
  readonly isChaCha: boolean;
  readonly isEphemeral: boolean;
  readonly usesRsa: boolean;
  readonly since: Version;
  private readonly aliases: string[];
  private readonly isTriple: boolean;

  constructor(
    readonly code: u16,
    exchange: string,
    cipher: string,
  ) {
    const isNew = exchange === "TLS";
    const isChained = cipher.includes("CBC");
    this.isChaCha = cipher.startsWith("CHACHA");
    this.standardName = (isNew ? "TLS_" : "TLS_" + exchange + "_WITH_") + cipher;
    const short = this.isChaCha ? "CHACHA20_POLY1305" : cipher === "3DES_EDE_CBC_SHA" ? "DES_CBC3_SHA" : cipher.replace("AES_", "AES").replace(exchange.endsWith("PSK") ? "?" : "_CBC", "");
    this.name = isNew ? this.standardName : ((exchange === "RSA" ? "" : exchange + "_") + short).replaceAll("_", "-");
    this.digest = cipher.endsWith("SHA384") ? Digest.Sha384 : Digest.Sha256;
    this.mac = !isChained ? null : cipher.endsWith("SHA") ? Digest.Sha1 : Digest.Sha256;
    this.isTriple = cipher.startsWith("3DES");
    this.keySize = this.isTriple ? 24 : cipher.includes("128") ? 16 : 32;
    this.blockSize = this.isTriple ? 8 : 16;
    this.isEphemeral = exchange.startsWith("ECDHE");
    this.usesRsa = exchange.endsWith("RSA");
    this.since = isNew ? Version.Tls13 : this.mac === Digest.Sha1 ? Version.Tls10 : Version.Tls12;
    const how = this.isEphemeral ? "kECDHE kEECDH ECDH ECDHE EECDH" : this.usesRsa ? "kRSA RSA" : "kPSK PSK";
    const who = this.usesRsa ? "aRSA" : exchange.endsWith("PSK") ? "aPSK" : "aECDSA ECDSA";
    const bulk = this.isChaCha ? "CHACHA20" : this.isTriple ? "3DES" : "AES AES" + String(this.keySize * 8) + (isChained ? "" : " AESGCM");
    this.aliases = `ALL HIGH FIPS ${how} ${who} ${bulk} ${this.since === Version.Tls10 ? "SHA SHA1 SSLv3 TLSv1" : "TLSv1.2"}`.split(" ");
  }

  /** What is out of favour has to be asked for by name, but goes like the others. */
  isCalled(words: string[], isAdded: boolean): boolean {
    if (words.length === 1 && (words[0] === this.name || words[0] === this.standardName)) return true;
    if (isAdded && (this.mac === Digest.Sha256 || (this.isTriple && !words.includes("3DES")))) return false;
    return words.every(word => this.aliases.includes(word));
  }

  get strength(): int {
    return this.isTriple ? 112 : this.keySize * 8;
  }

  /** The others are known by name only. */
  get isThere(): boolean {
    return !this.name.includes("PSK");
  }
}

const SUITES: Suite[] = [];
for (const row of [
  "1301 TLS AES_128_GCM_SHA256,1302 TLS AES_256_GCM_SHA384,1303 TLS CHACHA20_POLY1305_SHA256",
  "c02b ECDHE_ECDSA AES_128_GCM_SHA256,c02f ECDHE_RSA AES_128_GCM_SHA256,c02c ECDHE_ECDSA AES_256_GCM_SHA384,c030 ECDHE_RSA AES_256_GCM_SHA384",
  "cca9 ECDHE_ECDSA CHACHA20_POLY1305_SHA256,cca8 ECDHE_RSA CHACHA20_POLY1305_SHA256,ccac ECDHE_PSK CHACHA20_POLY1305_SHA256",
  "c009 ECDHE_ECDSA AES_128_CBC_SHA,c013 ECDHE_RSA AES_128_CBC_SHA,c035 ECDHE_PSK AES_128_CBC_SHA,c00a ECDHE_ECDSA AES_256_CBC_SHA",
  "c014 ECDHE_RSA AES_256_CBC_SHA,c036 ECDHE_PSK AES_256_CBC_SHA,c023 ECDHE_ECDSA AES_128_CBC_SHA256,c027 ECDHE_RSA AES_128_CBC_SHA256",
  "9c RSA AES_128_GCM_SHA256,9d RSA AES_256_GCM_SHA384,2f RSA AES_128_CBC_SHA,8c PSK AES_128_CBC_SHA,35 RSA AES_256_CBC_SHA",
  "8d PSK AES_256_CBC_SHA,a RSA 3DES_EDE_CBC_SHA",
]) {
  for (const parts of row.split(",").map(entry => entry.split(" "))) SUITES.push(new Suite(parseInt(parts[0], 16) & 0xffff, parts[1], parts[2]));
}

export function suiteOf(code: int): Suite | null {
  return SUITES.find(s => s.code === code && s.isThere) ?? null;
}

export function hasFastAes(): boolean {
  return aes128() !== null;
}

function fastestFirst(all: Suite[]): Suite[] {
  return hasFastAes() ? all.slice() : all.filter(s => s.isChaCha).concat(all.filter(s => !s.isChaCha));
}

export function newSuites(): Suite[] {
  return fastestFirst(SUITES.filter(s => s.since === Version.Tls13));
}

/** Those for the versions before 1.3 */
export class Choice {
  constructor(
    readonly suites: Suite[],
    /** Of each. Among equals the client has its way. */
    readonly ranks: int[],
  ) {}

  /** What a server makes of an offer */
  among(offered: u16[], insistsOnOrder: boolean): Suite[] {
    const all: Suite[] = [];
    for (let from = 0, to = 1; from < this.suites.length; from = to++) {
      while (to < this.suites.length && (!insistsOnOrder || this.ranks[to] === this.ranks[from])) to++;
      const equals = this.suites.slice(from, to);
      for (const code of offered) for (const s of equals) if (s.code === code && !all.includes(s)) all.push(s);
    }
    return all;
  }
}

const choices = new Map<string, Choice>();
const codesOfLists = new Map<string, Gc<u16[]>>();
const MOST_LISTS = 16;
const BETWEEN = ":,; ";

/** Or what is wrong with the list */
export function suitesNamed(list: string): Choice | string {
  const known = choices.get(list);
  if (known !== undefined) return known;
  const made = choose(list.slice(0, list.includes("\0") ? list.indexOf("\0") : list.length));
  if (typeof made !== "string" && choices.size < MOST_LISTS) choices.set(list, made);
  return made;
}

function isLetterOrDigit(c: int): boolean {
  return (c >= 48 && c <= 57) || ((c | 32) >= 97 && (c | 32) <= 122);
}

function endOfWord(list: string, from: int): int {
  let at = from;
  while (at < list.length && (isLetterOrDigit(list.charCodeAt(at)) || "-._".includes(list[at]))) at++;
  return at;
}

class Selection {
  /** What has been taken out comes back in the order that it had. */
  private left = fastestFirst(SUITES.filter(s => s.since < Version.Tls13));
  private chosen: Suite[] = [];
  private readonly groups = new Map<u16, int>();

  /** `group` is 0 outside of one. */
  follow(sign: string, words: string[], group: int): void {
    const is = (s: Suite): boolean => s.isCalled(words, sign === "");
    const named = (sign === "" ? this.left : this.chosen).filter(is), others = this.chosen.filter(s => !is(s));
    if (sign === "") for (const s of named) this.groups.set(s.code, group);
    if (sign === "-") this.left = named.concat(this.left);
    else if (sign !== "+") this.left = this.left.filter(s => !is(s));
    this.chosen = sign === "" || sign === "+" ? (sign === "" ? this.chosen : others).concat(named) : others.slice();
  }

  putStrongestFirst(): void {
    this.chosen = [256, 128, 112].flatMap<Suite>(bits => this.chosen.filter(s => s.strength === bits));
  }

  get isEmpty(): boolean {
    return this.chosen.length === 0;
  }

  result(): Choice {
    const there = this.chosen.filter(s => s.isThere);
    return new Choice(there, there.map<int>((s, i) => this.groups.get(s.code) || -1 - i));
  }
}

function choose(list: string): Choice | string {
  const selection = new Selection();
  let at = list.startsWith("DEFAULT") ? 7 : 0, groups = 0, isInGroup = false;
  if (at > 0) selection.follow("", ["ALL"], 0);
  while (at < list.length) {
    const c = list[at], sign = !isInGroup && "-+!@".includes(c) ? c : "";
    if (isInGroup ? c === "]" || c === "|" : c === "[" || BETWEEN.includes(c)) {
      if (c === "[") groups++;
      isInGroup = c === "[" || c === "|";
      at++;
      continue;
    }
    if (isInGroup && !isLetterOrDigit(list.charCodeAt(at))) return "UNEXPECTED_OPERATOR_IN_GROUP";
    if (sign !== "" && groups > 0) return "MIXED_SPECIAL_OPERATOR_WITH_GROUPS";
    const words: string[] = [];
    at += sign.length;
    for (let isMore = true; isMore; ) {
      const end = endOfWord(list, at);
      if (end === at) return "INVALID_COMMAND";
      words.push(list.slice(at, end));
      isMore = sign !== "@" && list.startsWith("+", end);
      at = isMore ? end + 1 : end;
    }
    if (sign !== "@") {
      selection.follow(sign, words, isInGroup ? groups : 0);
      continue;
    }
    if (words[0] !== "STRENGTH") return "INVALID_COMMAND";
    selection.putStrongestFirst();
    while (at < list.length && !BETWEEN.includes(list[at])) at++;
  }
  return isInGroup ? "INVALID_COMMAND" : selection.isEmpty && list !== "" ? "NO_CIPHER_MATCH" : selection.result();
}

export const enum Group {
  P256 = 0x17,
  P384 = 0x18,
  P521 = 0x19,
  X25519 = 0x1d,
  MlKem1024 = 0x202,
  X25519MlKem768 = 0x11ec,
}

export const USUAL_GROUPS = "X25519MLKEM768:X25519:P-256:P-384";
export const USUAL_SIGNATURES =
  "mldsa65:mldsa87:mldsa44:ECDSA+SHA256:PSS+SHA256:RSA+SHA256:ECDSA+SHA384:PSS+SHA384:RSA+SHA384:PSS+SHA512:RSA+SHA512:ed25519:ECDSA+SHA512:RSA+SHA1";
const GROUPS = "17 P-256 prime256v1,18 P-384 secp384r1,19 P-521 secp521r1,1d X25519 x25519,11ec X25519MLKEM768,202 MLKEM1024";
const SIGNATURES =
  "201 RSA+SHA1 rsa_pkcs1_sha1,401 RSA+SHA256 rsa_pkcs1_sha256,501 RSA+SHA384 rsa_pkcs1_sha384,601 RSA+SHA512 rsa_pkcs1_sha512,203 ECDSA+SHA1 ecdsa_sha1," +
  "403 ECDSA+SHA256 ecdsa_secp256r1_sha256,503 ECDSA+SHA384 ecdsa_secp384r1_sha384,603 ECDSA+SHA512 ecdsa_secp521r1_sha512,807 ed25519,ff01 rsa_pkcs1_md5_sha1,904 mldsa44,905 mldsa65,906 mldsa87," +
  "804 PSS+SHA256 RSA-PSS+SHA256 rsa_pss_rsae_sha256,805 PSS+SHA384 RSA-PSS+SHA384 rsa_pss_rsae_sha384,806 PSS+SHA512 RSA-PSS+SHA512 rsa_pss_rsae_sha512";

/** Of the versions before 1.2. It has a name, but is never offered. */
const IMPLIED = 0xff01;

function rowOf(table: string, name: string): string | undefined {
  return table.split(",").find(r => r.split(" ").indexOf(name) > 0);
}

/** Null if one is unknown, or there twice. */
function codesIn(table: string, list: string): u16[] | null {
  const key = table.slice(0, 8) + list, known = codesOfLists.get(key);
  if (known !== undefined) return known.slice();
  const codes: u16[] = [];
  for (const name of list.split(":")) {
    const row = rowOf(table, name);
    const code = parseInt(row ?? "0", 16) & 0xffff;
    if (row === undefined || codes.includes(code)) return null;
    codes.push(code);
  }
  if (codesOfLists.size < MOST_LISTS) codesOfLists.set(key, codes.slice());
  return codes;
}

export function isOnlyForTls13(group: u16): boolean {
  return group === Group.X25519MlKem768 || group === Group.MlKem1024;
}

export function isOnLattice(signature: u16): boolean {
  return signature >> 8 === 9;
}

export function groupsNamed(list: string): u16[] | null {
  return codesIn(GROUPS, list);
}

export function signaturesNamed(list: string): u16[] | null {
  return codesIn(SIGNATURES, list)?.filter(code => code !== IMPLIED) ?? null;
}

export function areSignatures(list: string): boolean {
  return list.split(":").every(name => rowOf(SIGNATURES, name) !== undefined);
}

export function groupOf(key: PublicKey): u16 {
  return key.curveBits === 256 ? Group.P256 : key.curveBits === 384 ? Group.P384 : key.curveBits === 521 ? Group.P521 : 0;
}

/** Null if the key cannot sign a handshake that way. Before 1.2 there is no choice. */
export function schemeFor(code: u16, key: PublicKey, version: u16): Scheme | null {
  if (version < Version.Tls12) return key.kind === KeyKind.Rsa ? new Scheme(key.kind, Digest.Md5Sha1) : key.kind === KeyKind.Ec ? new Scheme(key.kind, Digest.Sha1) : null;
  if (code === 0x807) return key.kind === KeyKind.Ed25519 ? new Scheme(key.kind, Digest.Sha512) : null;
  if (isOnLattice(code)) return key.kind === KeyKind.MlDsa44 + code - 0x904 && key.dsa() !== null && version >= Version.Tls13 ? new Scheme(key.kind, Digest.Sha512) : null;
  const isPss = code >> 8 === 8;
  const which = isPss ? code & 255 : code >> 8;
  if (which !== 4 && which !== 5 && which !== 6 && code !== 0x201 && code !== 0x203) return null;
  const digest = which === 2 ? Digest.Sha1 : which === 4 ? Digest.Sha256 : which === 5 ? Digest.Sha384 : Digest.Sha512;
  if (isPss) return key.kind === KeyKind.Rsa && key.bytes.length >= 2 * sizeOf(digest) + 2 ? new Scheme(key.kind, digest, true, digest, sizeOf(digest)) : null;
  if ((code & 255) === 1) return key.kind === KeyKind.Rsa && version < Version.Tls13 ? new Scheme(key.kind, digest) : null;
  const fits = version < Version.Tls13 ? groupOf(key) > 0 : groupOf(key) === Group.P256 + which - 4 && which > 2;
  return (code & 255) === 3 && fits ? new Scheme(key.kind, digest) : null;
}
