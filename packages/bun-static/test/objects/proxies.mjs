import { steps, table } from "../shortcuts/show.mjs";
import { KEYS, SUBJECTS, twice } from "./subjects.mjs";

const TARGETS = SUBJECTS.filter(
  make => Object(make()) !== Object(make()) && /^(object|function)$/.test(typeof make()) && make(),
);
const everyTrap = make => Object.fromEntries(["get", "set", "has"].map(name => [name, make(name)]));
const logged = name =>
  function (...args) {
    steps.push([name, args.length, typeof args[1], String(args[1]), name in this] + "");
    return Reflect[name](...args);
  };
const HANDLERS = [
  {},
  Object.create(null),
  everyTrap(logged),
  Object.create(everyTrap(logged)),
  new Proxy(everyTrap(logged), everyTrap(logged)),
  everyTrap(name => Reflect[name]),
  ...[null, 1, () => 0, () => 5, target => void Object.freeze(target)].map(trap => everyTrap(() => trap)),
  everyTrap(() => target => !!Object.freeze(target)),
  everyTrap(name => () => {
    throw new RangeError(name);
  }),
  { defineProperty: logged("defineProperty") },
  { getOwnPropertyDescriptor: logged("getOwnPropertyDescriptor"), set: logged("set") },
  {
    get get() {
      return (steps.push("trap"), logged("get"));
    },
  },
];
const OPERATIONS = {
  get: (p, key) => typeof p[key],
  named: p => [typeof p.a, (p.b = 2), p.b] + "",
  inherited: (p, key) => [typeof Object.create(p)[key], key in Object.create(p)] + "",
  has: (p, key) => key in p,
  set: (p, key, target) => ((p[key] = 3), target[key] === 3),
  offer: (p, key, target) => [Reflect.set(p, key, 3), Reflect.set(target, key, 4, p), target[key] === 4] + "",
};
for (const [name, operate] of Object.entries(OPERATIONS))
  table(
    name,
    (make, handler, key, target = make()) => twice(() => operate(new Proxy(target, handler), key, target)),
    TARGETS,
    HANDLERS,
    operate.length > 1 ? KEYS.filter(key => key != "lastIndex" && (name !== "set" || typeof key !== "symbol")) : [0],
  );

table(
  "revoked",
  operate => {
    const { proxy, revoke } = Proxy.revocable(
      {},
      everyTrap(() => () => (steps.push("trap"), revoke(), true)),
    );
    return twice(() => operate(proxy, "a", {}));
  },
  Object.values(OPERATIONS),
);
table("new", (target, handler) => typeof new Proxy(target, handler), ...Array(2).fill([{}, () => {}, [], 1, null]));
table("call", () => Proxy({}, {}));
table(
  "endless",
  (handler, operate) => {
    const target = {};
    const proxy = new Proxy(target, handler);
    return operate(proxy, "a", Object.setPrototypeOf(target, proxy));
  },
  [{}, everyTrap(name => Reflect[name])],
  [OPERATIONS.get, OPERATIONS.has],
);
function Traced() {
  this.frames = new Error().stack.match(/at (new \w+|construct)\b/g);
}
const { construct } = Reflect;
console.log("frames " + construct(Traced, []).frames);
