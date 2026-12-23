import crypto from "crypto";
import { bench, run } from "../runner.mjs";

bench("randomInt - sync", () => {
  crypto.randomInt(1000);
});

bench("randomInt - async", async () => {
  const { promise, resolve } = Promise.withResolvers();
  crypto.randomInt(1000, () => {
    resolve();
  });
  await promise;
});

for (const size of [16, 32, 64, 128, 256, 257, 1024, 65536]) {
  bench(`randomBytes - ${size}`, () => {
    crypto.randomBytes(size);
  });
}

const buf = Buffer.alloc(65536);
const buf16 = Buffer.alloc(16);

bench("randomFill - 32", async () => {
  const { promise, resolve } = Promise.withResolvers();
  crypto.randomFill(buf, 0, 32, () => {
    resolve();
  });
  await promise;
});

bench("randomFill - 256", async () => {
  const { promise, resolve } = Promise.withResolvers();
  crypto.randomFill(buf, 0, 256, () => {
    resolve();
  });
  await promise;
});

bench("randomFillSync - 16 (whole buffer)", () => {
  crypto.randomFillSync(buf16);
});

for (const size of [16, 32, 64, 128, 256, 257, 1024, 65536]) {
  bench(`randomFillSync - ${size}`, () => {
    crypto.randomFillSync(buf, 0, size);
  });
}

await run();
