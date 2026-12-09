"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Hashing, feed, finishHashing, newHashing } from "../../../../rust/calls.ts";

export function sha1Init(): Hashing {
  return newHashing("SHA1");
}

export function sha1Update(self: Hashing, data: Bytes): Hashing {
  "use inline";
  feed(self, data);
  return self;
}

export function sha1Final(self: Hashing, out: Bytes): Hashing {
  "use inline";
  finishHashing(self, out);
  return self;
}
