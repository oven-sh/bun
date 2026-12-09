"use dough";
// Whom a program calls while it is rehearsed
import { latin1 } from "dough";
import { Digest } from "../../../bun/crypto/hash.ts";
import { KeyKind, PrivateKey, Scheme } from "../../../bun/crypto/keys.ts";
import { fillQuickly } from "../../../bun/crypto/random.ts";
import { Credentials, TlsContext, TlsOptions, trustToo } from "../../../bun/crypto/tls-context.ts";
import { Tls } from "../../../bun/crypto/tls.ts";
import { Acceptor } from "../../../bun/net/listener.ts";
import { Peer, Socket } from "../../../bun/net/socket.ts";
import { base64 } from "../../../bun/websocket/handshake.ts";
import { bytesOf } from "./actors.ts";
import { below } from "./lines.ts";
import { Mongo } from "./mongo.ts";
import { Postgres } from "./postgres.ts";
import { Redis } from "./redis.ts";
import { mood, Service } from "./service.ts";
import { Web } from "./web.ts";

const ECDSA_SHA256 = "\x30\x0a\x06\x08\x2a\x86\x48\xce\x3d\x04\x03\x02";
const P256 = "\x30\x13\x06\x07\x2a\x86\x48\xce\x3d\x02\x01\x06\x08\x2a\x86\x48\xce\x3d\x03\x01\x07";
const VALIDITY = "\x30\x1e\x17\x0d000101000000Z\x17\x0d491231000000Z";

function der(tag: u8, text: string): string {
  const n = text.length;
  return String.fromCharCode(tag, ...(n < 128 ? [n] : n < 256 ? [129, n] : [130, n >> 8, n & 255])) + text;
}

function pem(label: string, text: string): string {
  return "-----BEGIN " + label + "-----\n" + base64(bytesOf(text).bytes) + "\n-----END " + label + "-----\n";
}

const identities = new Map<string, Credentials>();

/** `name` is a GeneralName. It is trusted by a process that can reach nobody. */
function identityOf(name: string): Credentials {
  const known = identities.get(name);
  if (known !== undefined) return known;
  const secret = new Uint8Array(32),
    options = new TlsOptions();
  fillQuickly(secret);
  secret[0] &= 127;
  options.key = pem("PRIVATE KEY", der(0x30, "\x02\x01\0" + P256 + der(4, der(0x30, "\x02\x01\x01" + der(4, latin1(secret))))));
  const key = PrivateKey.allIn(options.key)[0];
  const subject = der(0x30, der(0x31, der(0x30, "\x06\x03\x55\x04\x03" + der(0x0c, "rehearsal " + identities.size))));
  const names = der(0xa3, der(0x30, der(0x30, "\x06\x03\x55\x1d\x11" + der(4, der(0x30, name)))));
  const point = der(0x30, P256 + der(3, "\0" + latin1(key.publicKey.bytes)));
  const body = der(0x30, "\xa0\x03\x02\x01\x02\x02\x01\x01" + ECDSA_SHA256 + subject + VALIDITY + subject + point + names);
  const signature = key.sign(new Scheme(KeyKind.Ec, Digest.Sha256), bytesOf(body).bytes)!;
  options.cert = pem("CERTIFICATE", der(0x30, body + ECDSA_SHA256 + der(3, "\0" + latin1(signature))));
  trustToo(options.cert);
  const made = new Credentials(options);
  identities.set(name, made);
  return made;
}

/** It is whatever the caller takes it for. */
class Stranger extends Peer {
  private heard = "";
  private service: Service | null = null;

  constructor(private readonly socket: Socket) {
    super();
    socket.peer = this;
  }

  private recognize(): Service | null {
    const text = this.heard;
    if (text.length < 8) return null;
    if (text.startsWith("*")) return new Redis(this.socket);
    if (text.startsWith("\0")) return new Postgres(this.socket);
    return text[3] === "\0" ? new Mongo(this.socket) : new Web(this.socket);
  }

  received(bytes: Uint8Array): void {
    "use alone";
    const isHello = bytes.length > 2 && bytes[0] === 22 && bytes[1] === 3 && this.socket.tls === null && this.heard === "";
    if (isHello && (this.service?.expectsTls ?? true)) return this.secure(bytes);
    this.heard += latin1(bytes);
    try {
      this.serve();
    } catch {
      this.socket.reset();
    }
  }

  private secure(hello: Uint8Array): void {
    const options = new TlsOptions();
    options.alpn = ["http/1.1"];
    try {
      this.socket.secure(Tls.server(new TlsContext(options), false, true), hello);
    } catch {
      this.socket.reset();
    }
  }

  asked(tls: Tls): boolean {
    "use alone";
    const ip = this.socket.localAddress()?.ip ?? "";
    const four = String.fromCharCode(...ip.split(".").map(part => parseInt(part) & 255));
    try {
      tls.context.switchTo(identityOf(tls.serverName !== "" ? der(0x82, tls.serverName) : der(0x87, four)), false);
    } catch {
      this.socket.close();
    }
    return true;
  }

  private serve(): void {
    const service = (this.service ??= this.recognize());
    if (service === null) return;
    for (let used = service.serve(this.heard); used > 0; used = this.heard === "" ? 0 : service.serve(this.heard)) {
      this.heard = this.heard.slice(used);
      if (mood.isBad && below(300) === 0) return this.socket.reset();
    }
    this.socket.flush();
  }

  ended(): void {
    this.socket.close();
  }

  closed(error: int): void {}
}

export class Strangers extends Acceptor {
  accepted(socket: Socket): void {
    if (mood.isBad && below(30) === 0) socket.reset();
    else new Stranger(socket);
  }
}
