// What fuzzing has found in programs that only call the host.
import Database from "bun:sqlite";

console.log(new Database(":memory:").query("select 1 as a").get().a);
console.log(Bun.inspect(new AggregateError([1, 2], "all")));
console.log({ [Symbol.toPrimitive]() {} });
