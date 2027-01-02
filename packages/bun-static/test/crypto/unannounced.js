// Nothing here is spelled so that the compiler expects a hash to be copied or used as a stream.
import { createHash, createHmac } from "node:crypto";

const uses = {
  update: hash => void hash.update("é"),
  digest: hash => hash.digest("hex"),
  copy: hash => hash.copy?.().update("more").digest("hex"),
  write: hash => hash.write("6162", "hex"),
  long: hash => hash.write(Buffer.alloc(70_000, 1)),
  end: hash => (hash.end?.(), hash.read()?.toString("hex")),
};
const makers = [
  ...["md5", "sha1", "sha224", "sha256", "sha384", "sha512"].map(name => () => createHash(name)),
  () => createHmac("md5", "key"),
  () => createHash("sha3-256"),
];
setTimeout(() => {
  const hmac = createHmac("md5", "key");
  createHash("md5")._flush.call(hmac, () => console.log(hmac.read().toString("hex")));
  for (const make of makers)
    for (const first in uses)
      for (const second in uses) {
        const hash = make().update("start");
        hash.on("error", () => {});
        const results = [first, second, "digest", "digest"].map(use => {
          try {
            return uses[use](hash);
          } catch (error) {
            return error.code;
          }
        });
        console.log(first, second, results.join());
      }
});
