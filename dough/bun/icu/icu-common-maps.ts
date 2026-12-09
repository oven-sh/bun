// Made by tools/from-rust/bun.sh.
import { bitOf, int } from "dough";
import { ThrownUsize } from "../rust/lists.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, orderOfBytes } from "../rust/buf.ts";
import { Vec, pinned, searchBy } from "../rust/vec.ts";
import type { CowU8s } from "./records-2.ts";

export function vecMapDefault_U8VecU8(): Vec<[u8, Pinned<Buf>]> {
  "use inline";
  return new Vec<[u8, Pinned<Buf>]>();
}

/** `insert(key, value)` */
export function vecMapTryInsert_U8VecU8(vecMap: Pinned<Vec<[u8, Pinned<Buf>]>>, key: u8, value: Pinned<Buf>): Pinned<Buf> | null {
  let result: usize | ThrownUsize;
  {
    const result2 = searchBy(vecMap.all(), (given: [u8, Pinned<Buf>]): int => {
      const probe = given[0];
      return probe < key ? -1 : bitOf(probe > key);
    });
    result = result2;
  }
  if (!(result instanceof ThrownUsize)) {
    const index = result as usize;
    let x: Pinned<Buf> | null;
    if (index < vecMap.length) {
      const x2 = vecMap.room[index];
      const old = x2[1];
      const old2 = pinned(old.moved());
      old.become(value);
      x = old2;
    } else {
      x = null;
    }
    return x;
  }
  const index = result.error;
  vecMap.insert(Math.min(index, vecMap.length), [key, value]);
  return null;
}

/** `insert(key, value)` */
export function vecMapTryInsert_U8sCowU8s(vecMap: Pinned<Vec<[Bytes, CowU8s]>>, key: Bytes, value: CowU8s): CowU8s | null {
  let result: usize | ThrownUsize;
  {
    const result2 = searchBy(vecMap.all(), (given: [Bytes, CowU8s]): int => {
      const probe = given[0];
      return orderOfBytes(probe, key);
    });
    result = result2;
  }
  if (!(result instanceof ThrownUsize)) {
    const index = result as usize;
    let x: CowU8s | null;
    if (index < vecMap.length) {
      const old = vecMap.room[index][1];
      vecMap.room[index] = [vecMap.room[index][0], value];
      x = old;
    } else {
      x = null;
    }
    return x;
  }
  const index = result.error;
  vecMap.insert(Math.min(index, vecMap.length), [key, value]);
  return null;
}

/** `entry(key).or_insert(value)` */
export function vecMapTryInsertIfAbsent_U8sCowU8s(vecMap: Pinned<Vec<[Bytes, CowU8s]>>, key: Bytes, value: CowU8s): void {
  let result: usize | ThrownUsize;
  {
    const result2 = searchBy(vecMap.all(), (given: [Bytes, CowU8s]): int => {
      const probe = given[0];
      return orderOfBytes(probe, key);
    });
    result = result2;
  }
  if (!(result instanceof ThrownUsize)) return;
  const index = result.error;
  vecMap.insert(Math.min(index, vecMap.length), [key, value]);
}
