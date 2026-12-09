"use on demand";
import type { BunTest, DescribeScope } from "./bun-test.ts";

export function dumpDescribe(buntest: BunTest, describe: Pinned<DescribeScope>): void {
  // `BStr`'s `Debug` impl quotes and escapes the name.
  "use inline";
}

export function dumpOrder(buntest: BunTest): void {
  "use inline";
}
