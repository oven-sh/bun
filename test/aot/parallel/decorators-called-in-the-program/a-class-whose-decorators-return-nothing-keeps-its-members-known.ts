// Decorators that return nothing leave the class as it was made: the compiler reads their bodies, and keeps the types of the members.
// STATISTIC: AccessesUnknown <= 100
// Every kind of member is decorated, in a class and in the class that extends it.
const seen: string[] = [];
function note(value: unknown, context: DecoratorContext): void {
  seen.push(context.kind + ":" + String(context.name));
}
@note
class Counter {
  @note total = 0;
  @note accessor step = 1;
  @note static made = 0;
  @note #hidden = 2;
  @note add(n: number): void {
    for (let i = 0; i < n; i++) this.total += i * this.step + this.#bonus();
  }
  @note get twice(): number {
    return this.total * 2;
  }
  @note #bonus(): number {
    return this.#hidden;
  }
}
@note
class Slower extends Counter {
  @note override accessor step = 2;
  @note override add(n: number): void {
    super.add(n - 1);
    Counter.made++;
  }
}
const rounds = Number(process.argv[2] ?? "10");
let sum = 0;
for (const counter of [new Counter(), new Slower()]) {
  counter.add(rounds);
  sum += counter.total + counter.twice;
}
console.log(sum, Counter.made, seen.join(" "));
export {};
