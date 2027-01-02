// Each level has one more argument.
import { check } from "./check.js";

const ways = {
  spread: (...all) => ways.spread(0, ...all) + 1,
  call() {
    return ways.call.call(this, 0, ...arguments) + 1;
  },
  apply: (...all) => ways.apply.apply(null, [0, ...all]) + 1,
  reflect: (...all) => Reflect.apply(ways.reflect, null, [0, ...all]) + 1,
  construct: function () {
    new ways.construct(0, ...arguments);
  },
  bind: (...all) => ways.bind.bind(null, 0, ...all)() + 1,
};
for (const name in ways) check("endless recursion with " + name, () => ways[name](), 1);
check("long lists afterwards", log => log(((...all) => all.length)(...Array(100000))), 1);
