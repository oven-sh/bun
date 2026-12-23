// The descriptors that the library makes during a call inherit no fields.
import { AsyncResource } from "node:async_hooks";
import { statSync } from "node:fs";
import { cpus } from "node:os";
import { deprecate, inherits } from "node:util";

const cases = [
  () => deprecate(function (a) {}, "old").length,
  () => inherits(function () {}, Error),
  () => AsyncResource.bind((a, b) => {}).length,
  () => statSync("/").mtime instanceof Date,
  () => typeof cpus()[0].model,
  () => new Bun.CryptoHasher("md5").update("a").digest("hex"),
  () => new FormData().toJSON(),
  () => Bun.inspect(new URLSearchParams("a=1")),
  () => atob("!"),
  () => new SuppressedError(1, 2).suppressed,
  (o = Object.create(Intl.NumberFormat.prototype)) => Intl.NumberFormat.call(o, "en") === o,
  () => Bun.YAML.stringify(Object.assign(new EventTarget(), { a: 1 })),
];
for (const f of cases)
  for (const field of ["get", "set", "value", "writable"]) {
    let result;
    Object.defineProperty(Object.prototype, field, { value: () => 2, configurable: true, writable: true });
    try {
      result = f();
    } catch (error) {
      result = error.message;
    }
    delete Object.prototype[field];
    console.log(field, JSON.stringify(result));
  }
