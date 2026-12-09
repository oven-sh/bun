"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import { encryptedFor } from "../../../../../rust/sockets.ts";
import { pinned } from "../../../../../rust/vec.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "../../../../sql/mysql/protocol/any-my-sqlerror.ts";
import type { EncryptedPassword } from "../../../../sql/mysql/protocol/auth.ts";
import { PacketWriter } from "../../../../sql/mysql/protocol/packet-writer.ts";

export function write(it: Pinned<EncryptedPassword>, out: Pinned<Buf>): void {
  const all = it.password;
  const all2: Lasting<u8[]> = [0];
  const plain = pinned(new Buf());
  let count = 0;
  for (const item of all) {
    const i = count++;
    plain.push(item ^ it.nonce[i % 20]);
  }
  for (const item of all2) {
    const i = count++;
    plain.push(item ^ it.nonce[i % 20]);
  }
  const hidden = encryptedFor(it.publicKey, plain.bytes());
  if (hidden === null) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidPublicKey);
  if (hidden.length === 0) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.FailedToEncryptPassword);
  const packet = PacketWriter.withStart(out, it.sequenceId);
  packet.write(hidden);
  packet.end();
}
