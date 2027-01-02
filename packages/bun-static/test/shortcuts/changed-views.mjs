import { steps, table } from "./show.mjs";
import { all, FEW, sum } from "./views.mjs";

const iterators = Object.getPrototypeOf([].values());
table("return", sum, FEW.slice(0, 5), [() => (iterators.return = () => (steps.push("return"), {})), view => view.a.b]);
delete iterators.return;
const leaving = leave => view => {
  iterators.return = function () {
    return (steps.push(`return ${this.next().value}`), delete iterators.return, {});
  };
  return leave(view);
};
table("late return", sum, FEW.slice(0, 5), [() => true, view => view.a.b].map(leaving));
const above = Object.getPrototypeOf(iterators);
Object.setPrototypeOf(iterators, {
  __proto__: above,
  return() {
    return (steps.push(`return ${this.next().value}`), {});
  },
});
table("inherited return", sum, FEW.slice(0, 5), [() => true, view => view.a.b]);
Object.setPrototypeOf(iterators, above);
Object.defineProperty(Uint16Array, Symbol.species, { value: Int16Array });
Float64Array.prototype[Symbol.iterator] = () => [7, 8].values();
all();
