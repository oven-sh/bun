// Flags: --define=LEVEL=config.level --define=DEFAULT=ns.default --define=app.self=own.self --define=SELF=own.self --define=JOIN=path.posix.join --define=KIND=Kind.B --define=INNER=own.inner --define=REQUIRED=required.value --define=META=import.meta --define=app.env=import.meta.env --define=__dirname=import.meta.file --define=NONE=null --define=LIST=own.list --define=COUNT=count --define=MAX=math.max --define=app.sep=path.posix.sep
// Reference: bun build --compile
// The first name of a value is bound as if it were written there.
import * as path from "node:path";
import config, * as ns from "./config";
import required from "./required.cjs";
declare const LEVEL: any,
  DEFAULT: any,
  app: any,
  SELF: any,
  JOIN: any,
  KIND: any,
  INNER: any,
  REQUIRED: any,
  META: any,
  NONE: any;
enum Kind {
  A,
  B,
}
const own = {
  list: [1],
  name: "own",
  inner: { name: "inner" },
  self() {
    return this.name;
  },
};
console.log(LEVEL, DEFAULT.level, app.self(), SELF(), SELF``, JOIN("a", "b"), KIND, INNER.name, REQUIRED, NONE);
LEVEL.value++;
INNER.name = "changed";
console.log(LEVEL, own.inner.name, ((config: any) => LEVEL)({ level: "parameter" }));
process.env.OWN = "env";
console.log(typeof META.url, app.env.OWN, (() => typeof META.require)());
// The types are those of the keys.
declare const LIST: string[], MAX: (...values: number[]) => number;
declare let COUNT: string;
let count = 0;
const math = Math;
COUNT = "1";
console.log(
  LIST.map(it => it + COUNT),
  count,
  MAX(1, 2),
  app?.sep.length,
  app?.self().length,
  { LIST },
);
console.log((() => ({ LIST })).toString().includes("LIST: own.list"));
Object.assign(globalThis, {
  never() {
    const path = JOIN,
      count = COUNT;
    return path.x(count);
  },
});
