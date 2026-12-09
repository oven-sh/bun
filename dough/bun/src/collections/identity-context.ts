"use on demand";
import { unreachable } from "../../rust/core.ts";
import { int, u64 } from "dough";
import { atomEq, idEq } from "../common/answers.ts";
import type { Id } from "../install/package-manager-task.ts";

function u32IdentityHash(self: u32): u64 {
  return u64(self);
}

function u64IdentityHash(self: u64): u64 {
  return self;
}

function identityHashIdentityHash<T extends IdentityHash>(self: T): u64 {
  "use inline";
  if (typeof self === "bigint") return u64IdentityHash(self);
  if (typeof self === "number") return u32IdentityHash(self);
  unreachable();
}

type IdentityHash = u64 | u32;

export class IdentityContext<Key> implements Value {
  static ctxHash<K extends IdentityHash>(key: K): u64 {
    return identityHashIdentityHash(key);
  }

  static ctxEql<K>(a: K, b: K, eq: (self: K, other: K) => boolean): boolean {
    return eq(a, b);
  }
}

/**
 * When storing hashes as keys in a hash table, we don't want to hash the hashes or else we increase the chance of collisions. This is also marginally faster since it means hashing less stuff.
 * `ArrayIdentityContext` and `IdentityContext` are distinct because ArrayHashMap expects u32 hashes but HashMap expects u64 hashes.
 */
export class ArrayIdentityContext implements Value {
  static default(): ArrayIdentityContext {
    return ArrayIdentityContext.default2();
  }

  static default2(): ArrayIdentityContext {
    return new ArrayIdentityContext();
  }

  hash(key: u32): u32 {
    return key;
  }

  eql(a: u32, b: u32, bIndex: usize): boolean {
    return a === b;
  }
}

export class ArrayIdentityContextU64 implements Value {
  static default(): ArrayIdentityContextU64 {
    return ArrayIdentityContextU64.default2();
  }

  static default2(): ArrayIdentityContextU64 {
    return new ArrayIdentityContextU64();
  }

  hash(key: u64): u32 {
    return int(key & 0xffffffffn);
  }

  eql(a: u64, b: u64, bIndex: usize): boolean {
    return a === b;
  }
}

export class OfIdentityContextId {
  static ctxHash(key: Id): u64 {
    "use inline";
    return IdentityContext.ctxHash(key);
  }

  static ctxEql(a: Id, b: Id): boolean {
    "use inline";
    return IdentityContext.ctxEql(a, b, idEq);
  }
}

export class OfIdentityContextU32 {
  static ctxHash(key: u32): u64 {
    "use inline";
    return IdentityContext.ctxHash<u32>(key);
  }
}

export class OfIdentityContextU64 {
  static ctxHash(key: u64): u64 {
    "use inline";
    return IdentityContext.ctxHash(key);
  }

  static ctxEql(a: u64, b: u64): boolean {
    "use inline";
    return IdentityContext.ctxEql(a, b, idEq);
  }
}

export function identityContextCtxHash_U64(key: u64): u64 {
  return IdentityContext.ctxHash(key);
}

export function identityContextCtxEql_U64(a: u64, b: u64): boolean {
  return IdentityContext.ctxEql(a, b, idEq);
}

export function identityContextCtxHash_Id(key: Id): u64 {
  return IdentityContext.ctxHash(key);
}

export function identityContextCtxEql_Id(a: Id, b: Id): boolean {
  return IdentityContext.ctxEql(a, b, idEq);
}

export function identityContextCtxEql_U32(a: u32, b: u32): boolean {
  return IdentityContext.ctxEql<u32>(a, b, atomEq);
}
