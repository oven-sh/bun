// Flags: --define=LEVEL=config.level --define=app.self=own.self --define=SELF=own.self --define=JOIN=path.posix.join --define=INNER=own.inner --define=REQUIRED=required.value --define=META=import.meta --define=app.env=import.meta.env --define=__dirname=import.meta.file --define=NONE=null --define=LIST=own.list --define=COUNT=count --define=TRACE=trace --define=MAX=math.max --define=app.sep=path.posix.sep
// Reference: bun build --compile
// A value that is one name is bound as if it were written there. A path starts at a global or at a nested variable.
import * as paths from "node:path";
import settings from "./config";
import loaded from "./required.cjs";
declare const LEVEL: any, app: any, SELF: any, JOIN: any, INNER: any, REQUIRED: any, META: any, NONE: any;
const object = {
  list: [1],
  name: "own",
  inner: { name: "inner" },
  self() {
    return this.name;
  },
};
Object.assign(globalThis, { path: paths, config: settings, required: loaded, own: object, math: Math });
console.log(LEVEL, app.self(), SELF(), SELF``, JOIN("a", "b"), INNER.name, REQUIRED, NONE);
LEVEL.value++;
INNER.name = "changed";
console.log(LEVEL, object.inner.name, ((config: any) => LEVEL)({ level: "parameter" }));
process.env.OWN = "env";
console.log(typeof META.url, app.env.OWN, (() => typeof META.require)());
// The types are those of the keys.
declare const LIST: string[], MAX: (...values: number[]) => number;
declare let COUNT: string;
let count = 0;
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
declare const TRACE: (...values: unknown[]) => void;
const trace = () => console.log("decorated");
@TRACE
class Traced {}
Object.assign(globalThis, {
  never() {
    const path = JOIN,
      count = COUNT;
    return path.x(count);
  },
});
