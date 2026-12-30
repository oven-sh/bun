// A class decorator that returns nothing can still change the class: what it puts on the prototype is what a call reaches, in a class below it too.
function doubles(target: Function): void {
  const add = target.prototype.add;
  Object.defineProperty(target.prototype, "add", {
    value(this: unknown, count: number) {
      add.call(this, count);
      add.call(this, count);
    },
  });
}
const makers: Function[] = [];
function keeps(target: Function): void {
  makers.push(target);
}
@doubles
class Counter {
  total = 0;
  add(count: number): void {
    for (let i = 0; i < count; i++) this.total += i;
  }
}
class Below extends Counter {}
@keeps
class Kept {
  total = 0;
  add(count: number): void {
    for (let i = 0; i < count; i++) this.total += i;
  }
}
const all = [new Counter(), new Below(), new Kept()];
for (const it of all) it.add(10);
console.log(all.map(it => it.total).join());

// So can code that gets the class from the decorator later.
(makers[0] as any).prototype.add = function (this: Kept) {
  this.total = -1;
};
const changed = new Kept();
changed.add(10);
console.log(changed.total);
export {};
