"use dough";
import * as typed from "typed:crypto";
import { secretOf } from "./crypto-streams.ts";

export function hkdfSync(digest, key, salt, info, length) {
  return typed.hkdfSync(digest, secretOf(key), salt, info, length);
}

export function hkdf(digest, key, salt, info, length, done) {
  typed.hkdf(digest, secretOf(key), salt, info, length, done);
}
