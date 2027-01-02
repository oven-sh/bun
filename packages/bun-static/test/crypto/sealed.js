// A sealed build evaluates what it can of these.
import {
  createECDH,
  createHash,
  createHmac,
  createSecretKey,
  generateKeyPairSync,
  generateKeySync,
  randomInt,
} from "node:crypto";

const same = [createHash("sha256").update("a").digest("hex"), Bun.CryptoHasher.hash("md4", "a", "hex")];
const unfinished = createHmac("sha3-256", createSecretKey("key")).update("a");
const [usual, copied] = [createHmac("sha1", "key").update("a"), createHash("sha1").update("a")];
const integer = randomInt(2 ** 47);
const uuid = Bun.randomUUIDv7("hex", 1);
const secret = generateKeySync("aes", { length: 128 }).export().toString("hex");
const pair = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x;
const exchange = createECDH("prime256v1").generateKeys("hex");
const password = Bun.password.hashSync("a", { algorithm: "bcrypt", cost: 4 });
const token = Bun.CSRF.generate("a");

same.push(usual.update("b").digest("hex"), copied.copy().digest("hex"), copied.end("b").read().toString("hex"));
const random = [integer, uuid, secret, pair, exchange, password, token];
console.log(JSON.stringify({ same: [...same, unfinished.digest("hex")], random }));
