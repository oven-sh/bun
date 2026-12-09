"use dough";
// What takes long enough to be left to another thread
import { alsoShared, conceal, declassify, isShared, setToSend, staleBytes } from "dough";
import { argon2, Kind } from "./argon2.ts";
import { bcrypt } from "./bcrypt.ts";
import { isSame } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { ChaChaPoly } from "./chacha.ts";
import { Authenticated, InBlocks } from "./cipher.ts";
import { Digest, digestOf, Hmac, pbkdf2 } from "./hash.ts";
import { KeyKind, PrivateKey, PublicKey, Scheme } from "./keys.ts";
import { isProbablyPrime, power, randomPrime } from "./primes.ts";
import { fillQuickly } from "./random.ts";
import { bitsOf } from "./rsa.ts";
import { scrypt } from "./scrypt.ts";

export const enum Labour {
  Pbkdf2,
  Scrypt,
  Bcrypt,
  Argon2,
  NewPrime,
  IsPrime,
  Power,
  NewRsa,
  Verify,
  Sign,
  Agree,
  Decrypt,
  Digest,
  Mac,
  Seal,
  Random,
}

export const enum Sealing {
  Cbc,
  Gcm,
  ChaCha,
}

/** If there is a secret, it is in the first part, between `from` and `to`. Others may have theirs beside it. */
export type Job = { what: Labour; parts: Uint8Array[]; numbers: int[]; from: int; to: int };

export function wipe(job: Job): void {
  if (job.from < job.to) job.parts[0].fill(0, job.from, job.to);
}

const NOTHING = new Uint8Array(0);

/** It begins with the secret. A message moves what is that long, and leaves no copy behind. */
export function carrierOf(secret: In, rest: Uint8Array = NOTHING): Uint8Array {
  const carrier = staleBytes(Math.max(secret.length + rest.length, 32769));
  carrier.set(declassify(secret));
  setToSend(carrier.subarray(secret.length), rest);
  return carrier;
}

function opened(secret: Own<Hidden | null>): Uint8Array | null {
  return secret === null ? null : declassify(secret);
}

function answer(isSo: boolean): Uint8Array | null {
  return isSo ? new Uint8Array(0) : null;
}

function derived(what: Labour, password: Uint8Array, rest: Uint8Array, parts: Uint8Array[], n: int[]): Uint8Array {
  const out: Hidden = new Uint8Array(n[2]);
  if (what === Labour.Pbkdf2) pbkdf2(n[3] as Digest, password, rest, n[4], out);
  else if (what === Labour.Scrypt) scrypt(password, rest, n[3], n[4], n[5], out);
  else argon2(n[3] as Kind, password, parts[1], rest, parts[2], n[4] as u32, n[5] as u32, n[6] as u32, out);
  return declassify(out);
}

export function macOf(how: Digest, key: Uint8Array, data: Uint8Array): Uint8Array {
  const mac = new Hmac(how, key);
  mac.update(data);
  return declassify(mac.finish()).slice();
}

function inBlocks(opens: boolean, key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array | null {
  if (opens && (data.length === 0 || data.length % 16 !== 0)) return null;
  const c = new InBlocks(true, key, iv, opens), out = staleBytes(c.readyAfter(data.length) + 16);
  const most = c.update(data, out), rest = c.finish(out.subarray(most));
  return rest < 0 ? null : opens ? out.slice(0, most + rest) : out;
}

/** The key and `iv` have the right lengths. The tag comes last. Null if it cannot be opened. */
export function sealed(how: Sealing, opens: boolean, key: Uint8Array, iv: Uint8Array, extra: Uint8Array, data: Uint8Array, tag: int): Uint8Array | null {
  if (how === Sealing.Cbc) return inBlocks(opens, key, iv, data);
  if (opens && data.length < tag) return null;
  const out = staleBytes(data.length + (opens ? -tag : tag));
  if (how === Sealing.ChaCha && opens) return new ChaChaPoly(key).open(iv, extra, data, out) ? out : null;
  if (how === Sealing.ChaCha) return (new ChaChaPoly(key).seal(iv, extra, data, out), out);
  const c = new Authenticated(key, iv, opens), length = Math.min(data.length, out.length);
  c.gcm.authenticate(extra);
  c.update(data.subarray(0, length), out);
  const made = c.gcm.finish();
  if (opens) return declassify(isSame(made.subarray(0, tag), data.subarray(length))) ? out : null;
  out.set(declassify(made).subarray(0, tag), length);
  return out;
}

/** The numbers begin with the lengths of what is in the carrier. */
function withCarrier(what: Labour, parts: Uint8Array[], n: int[]): Uint8Array | null {
  const secret = parts[0].subarray(0, n[0]), rest = parts[0].subarray(n[0], n[0] + n[1]);
  if (what === Labour.Bcrypt) return bcrypt(n[2] as Int<4, 31>, rest, secret);
  if (what === Labour.Mac) return macOf(n[2] as Digest, secret, rest);
  if (what === Labour.Seal) return sealed(n[2] as Sealing, n[3] === 1, secret, parts[1], parts[2], rest, n[4]);
  return derived(what, secret, rest, parts, n);
}

function filled(bytes: Own<Uint8Array>): Uint8Array {
  fillQuickly(bytes);
  return bytes;
}

let recent: PublicKey | null = null;

/** It remembers what it has worked out. */
function asBefore(key: PublicKey): PublicKey {
  if (recent === null || !recent.equals(key)) recent = key;
  return recent;
}

let lastShared: Uint8Array = new Uint8Array(0);

/** Memory that is shared costs nothing to get again while it is held. */
function secretOf({ parts, from, to }: Job): Hidden {
  if (isShared(parts[0])) lastShared = alsoShared(parts[0]);
  return conceal(parts[0].subarray(from, to));
}

/** The key comes first: its secret and its public parts, its kind and its curve. */
function withKey(job: Job): Uint8Array | null {
  const { what, parts, numbers: n } = job, kind = n[0] as KeyKind, how = n[2] as Digest;
  const known = asBefore(new PublicKey(kind, n[1] as u16, parts[1].slice(), parts[2].slice()));
  const scheme = new Scheme(kind, how, n[3] > -3, how, n[3]);
  if (what === Labour.Verify) return answer(known.holds(scheme, parts[3], parts[4].slice()));
  const key = PrivateKey.again(known, secretOf(job));
  if (what === Labour.Decrypt) return opened(key.rsa?.decryptOaep(how, n[3] as Digest, parts[4], parts[3]) ?? null);
  return what === Labour.Agree ? opened(key.agree(parts[3])) : key.signed(scheme, parts[3]);
}

function resultOf(job: Job): Uint8Array | null {
  "use gates";
  const { what, parts, numbers: n } = job;
  switch (what) {
    case Labour.Digest:
      return digestOf(n[0] as Digest, parts[0]);
    case Labour.Random:
      return filled(parts.pop()!);
    case Labour.NewPrime:
      return opened(randomPrime(n[0]));
    case Labour.IsPrime:
      return answer(isProbablyPrime(parts[0], bitsOf(parts[0]), n[0]));
    case Labour.Power:
      return opened(power(parts[1], secretOf(job), parts[2], bitsOf(parts[2])));
    case Labour.NewRsa:
      return carrierOf(PrivateKey.newRsa(n[0], parts[0]).secret);
    default:
      return what <= Labour.Argon2 || what >= Labour.Mac ? withCarrier(what, parts, n) : withKey(job);
  }
}

/** Null if it cannot be done, or if the answer is no. A new key is in a carrier. */
export function labour(job: Job): Uint8Array | null {
  try {
    return resultOf(job);
  } finally {
    wipe(job);
  }
}
