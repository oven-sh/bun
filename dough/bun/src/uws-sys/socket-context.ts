"use on demand";
import type { Bytes } from "../../rust/bytes.ts";

export class BunSocketContextOptions implements Value {
  constructor(
    public keyFileName: Bytes | null,
    readonly certFileName: Bytes | null,
    readonly caFileName: Bytes | null,
    readonly sslCiphers: Bytes | null,
    readonly allowPartialTrustChain: i32,
    readonly key: Lasting<Bytes[]>,
    readonly cert: Lasting<Bytes[]>,
    readonly ca: Lasting<Bytes[]>,
    readonly sslMinVersion: i32,
    readonly sslMaxVersion: i32,
    readonly clientRenegotiationLimit: u32,
    readonly clientRenegotiationWindow: u32,
    readonly crl: Lasting<Bytes[]>,
    readonly sigalgs: Bytes | null,
    readonly ecdhCurve: Bytes | null,
  ) {}
}
