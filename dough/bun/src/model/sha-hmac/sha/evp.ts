"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Hashing, feed, finishHashing, newHashing } from "../../../../rust/calls.ts";

export function sha1Init(): Hashing {
  return newHashing("SHA1");
}

export function sha256Init(): Hashing {
  return newHashing("SHA256");
}

export function md5Init(): Hashing {
  return newHashing("MD5");
}

export function sha384Init(): Hashing {
  return newHashing("SHA384");
}

function sha512_256Init(): Hashing {
  return newHashing("SHA512_256");
}

export function sha512Init(): Hashing {
  return newHashing("SHA512");
}

export function sha1Hash(bytes: Bytes, out: Bytes): void {
  let evpSHA1 = sha1Init();
  evpSHA1 = sha1Update(evpSHA1, bytes);
  evpSHA1 = sha1Final(evpSHA1, out);
}

export function sha256Hash(bytes: Bytes, out: Bytes): void {
  let evpSHA256 = sha256Init();
  evpSHA256 = sha256Update(evpSHA256, bytes);
  evpSHA256 = sha256Final(evpSHA256, out);
}

export function sha384Hash(bytes: Bytes, out: Bytes): void {
  let sha384 = sha384Init();
  sha384 = sha384Update(sha384, bytes);
  sha384 = sha384Final(sha384, out);
}

export function sha512_256Hash(bytes: Bytes, out: Bytes): void {
  let sha512256 = sha512_256Init();
  sha512256 = sha512_256Update(sha512256, bytes);
  sha512256 = sha512_256Final(sha512256, out);
}

export function sha512Hash(bytes: Bytes, out: Bytes): void {
  let sha512 = sha512Init();
  sha512 = sha512Update(sha512, bytes);
  sha512 = sha512Final(sha512, out);
}

export function sha1Update(self: Hashing, data: Bytes): Hashing {
  "use inline";
  feed(self, data);
  return self;
}

export function sha256Update(self: Hashing, data: Bytes): Hashing {
  "use inline";
  feed(self, data);
  return self;
}

export function md5Update(self: Hashing, data: Bytes): Hashing {
  "use inline";
  feed(self, data);
  return self;
}

export function sha384Update(self: Hashing, data: Bytes): Hashing {
  "use inline";
  feed(self, data);
  return self;
}

function sha512_256Update(self: Hashing, data: Bytes): Hashing {
  "use inline";
  feed(self, data);
  return self;
}

export function sha512Update(self: Hashing, data: Bytes): Hashing {
  "use inline";
  feed(self, data);
  return self;
}

export function sha1Final(self: Hashing, out: Bytes): Hashing {
  "use inline";
  finishHashing(self, out);
  return self;
}

export function sha256Final(self: Hashing, out: Bytes): Hashing {
  "use inline";
  finishHashing(self, out);
  return self;
}

export function md5Final(self: Hashing, out: Bytes): Hashing {
  "use inline";
  finishHashing(self, out);
  return self;
}

export function sha384Final(self: Hashing, out: Bytes): Hashing {
  "use inline";
  finishHashing(self, out);
  return self;
}

function sha512_256Final(self: Hashing, out: Bytes): Hashing {
  "use inline";
  finishHashing(self, out);
  return self;
}

export function sha512Final(self: Hashing, out: Bytes): Hashing {
  "use inline";
  finishHashing(self, out);
  return self;
}
