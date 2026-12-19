// Changes to built-ins that are found by their names.
import { one, show } from "./common.js";

const hide = x => JSON.parse("[]").concat([x])[one - 1];
const root = hide(globalThis);

function define(target, key, value) {
  Object.defineProperty(target, key, { value, writable: true, configurable: true });
}
function install({ name, isStatic }, members) {
  const target = isStatic ? root[name] : root[name] && root[name].prototype;
  for (const key in members) define(target, key, members[key]);
}
install({ name: "Object", isStatic: true }, { is: () => "mine" });
install(
  { name: "Set" },
  {
    first() {
      return [...this][0];
    },
  },
);
show("by name", () => [Object.is(one, one), new Set([one]).first()]);

function wrap(path, change) {
  const steps = path.split(".");
  let holder = root;
  while (steps.length > 1) holder = holder[steps.shift()];
  holder[steps[0]] = change(holder[steps[0]]);
}
wrap(
  "String.prototype.padStart",
  original =>
    function (...args) {
      return `!${original.apply(this, args)}`;
    },
);
show("by path", () => `${one}`.padStart(2));

const members = root.Map.prototype;
show("off an unknown global object", () => ((members.has = () => "always"), new Map().has(one)));

Object.defineProperty(Object.prototype, "watched", { set: value => console.log("set", value) });
show("a setter for all", () => {
  const o = {};
  return (o.watched = one);
});
