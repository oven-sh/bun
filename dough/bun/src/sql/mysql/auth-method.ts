"use on demand";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { letters } from "dough";
import { put32 } from "../../common/members.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { cachingSha2PasswordScramble, mysqlNativePasswordScramble } from "./protocol/auth.ts";
import type { PacketWriter } from "./protocol/packet-writer.ts";

export const enum AuthMethod {
  MysqlNativePassword,
  CachingSha2Password,
  Sha256Password,
}

const VALUES_MAP: [AuthMethod, AuthMethod, AuthMethod] = [
  AuthMethod.MysqlNativePassword,
  AuthMethod.CachingSha2Password,
  AuthMethod.Sha256Password,
];

const GET_TABLE_4: Lasting<AuthMethod[]> = [VALUES_MAP[0], VALUES_MAP[1], VALUES_MAP[2]];

export const enum Transport {
  Tcp,
  UnixSocket,
  Tls,
}

export const enum AuthResponseKind {
  Scramble,
  Password,
  /** The server answers with its RSA key, `EncryptedPassword` answers that. */
  PublicKeyRequest,
}
export type AuthResponse =
  | { readonly kind: AuthResponseKind.Scramble; readonly value: Bytes }
  | { readonly kind: AuthResponseKind.Password; readonly value: Bytes }
  | { readonly kind: AuthResponseKind.PublicKeyRequest; readonly value: u8 };

export function authResponseLen(self: AuthResponse): usize {
  "use inline";
  switch (self.kind) {
    case AuthResponseKind.Scramble:
      return self.value.length;
    case AuthResponseKind.Password: {
      const password = self.value;
      return password.length + 1;
    }
    case AuthResponseKind.PublicKeyRequest:
      return 1;
  }
}

export function authResponseWrite(self: AuthResponse, packet: Pinned<PacketWriter>): void {
  switch (self.kind) {
    case AuthResponseKind.Scramble: {
      const scramble = self.value;
      packet.write(scramble);
      return;
    }
    case AuthResponseKind.Password: {
      const password = self.value;
      packet.write(password);
      packet.int1(0);
      return;
    }
    case AuthResponseKind.PublicKeyRequest: {
      const request = self.value;
      packet.int1(request);
      return;
    }
  }
}

export function authMethodFirstResponse(self: AuthMethod, password: Bytes, nonce: Bytes, transport: Transport, buf: Bytes): AuthResponse {
  if (self === AuthMethod.Sha256Password) return authMethodFullAuthentication(self, password, transport);
  if (password.length === 0) return { kind: AuthResponseKind.Scramble, value: OF_TEXT_TABLE };
  if ((self as AuthMethod) === AuthMethod.MysqlNativePassword) {
    const scramble = mysqlNativePasswordScramble(password, nonce);
    buf.set(scramble);
    return { kind: AuthResponseKind.Scramble, value: buf.subarray(0, 20) };
  }
  put32(buf, 0, cachingSha2PasswordScramble(password, nonce));
  return { kind: AuthResponseKind.Scramble, value: buf };
}

/** The server has no cached hash to check a scramble against: it needs the password. */
export function authMethodFullAuthentication(self: AuthMethod, password: Bytes, transport: Transport): AuthResponse {
  if (password.length === 0 || authMethodReadsPasswordInClear(self, transport)) return { kind: AuthResponseKind.Password, value: password };
  return { kind: AuthResponseKind.PublicKeyRequest, value: self === AuthMethod.Sha256Password ? 1 : 2 };
}

/** The server decides by the transport how it reads the next packet; the client has to agree. */
function authMethodReadsPasswordInClear(self: AuthMethod, transport: Transport): boolean {
  "use inline";
  switch (self) {
    case AuthMethod.MysqlNativePassword:
      return false;
    case AuthMethod.CachingSha2Password:
      return transport !== Transport.Tcp;
    default:
      return transport === Transport.Tls;
  }
}

export function authMethodName(self: AuthMethod): Bytes {
  "use inline";
  switch (self) {
    case AuthMethod.MysqlNativePassword:
      return letters("mysql_native_password");
    case AuthMethod.CachingSha2Password:
      return letters("caching_sha2_password");
    default:
      return letters("sha256_password");
  }
}

export function authMethodFromString(s: Bytes): AuthMethod | null {
  return mapGet(true, s);
}

function mapGet(authMethodComptimeStringMapMAP: true, key: Bytes): AuthMethod | null {
  "use inline";
  const at = mapKeyIndex(key);
  return at < 3 ? GET_TABLE_4[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function mapKeyIndex(key: Bytes): u32 {
  "use inline";
  const x = key.length;
  if (x === 15) {
    if (isText(key, "sha256_password")) return 2;
    return 0xffffffff;
  }
  if (x === 21) {
    if (isText(key, "caching_sha2_password")) return 1;
    if (isText(key, "mysql_native_password")) return 0;
    return 0xffffffff;
  }
  return 0xffffffff;
}
