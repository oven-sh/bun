import { bcrypt as stretch } from "../../bun/crypto/bcrypt.ts";
import { Buffer } from "./bytes.ts";
import { $bytesFrom } from "./digests.ts";

export function bcrypt(cost: number, salt: unknown, key: unknown): Buffer {
  return Buffer.$of(stretch(cost as Int<4, 31>, $bytesFrom(salt), $bytesFrom(key)));
}
