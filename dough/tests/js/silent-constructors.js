// Constructors that do not say `this`, called for objects of another kind.
class Other {
  constructor(n) {
    this.n = n;
  }
}
class Silent {
  list = [];
  visits = 0;
  isDirty = true;
}
class Busy {
  count = 1;
  share = 0.5;
  constructor(note) {
    note.calls++;
  }
}
class Louder extends Silent {
  more = 2;
}
const note = { calls: 0 };
const born = (Class, as) => Reflect.construct(Class, [note], as);
const weigh = o => (o.list?.length ?? 0) + (o.visits ?? o.count) + (o.isDirty ? 1 : o.share);
let weight = 0;
for (let i = 0; i < 3000; i++) weight += weigh(new Silent()) + weigh(new Busy(note)) + weigh(born(Silent, Silent)) + weigh(born(Busy, Busy));
console.log(weight, note.calls, JSON.stringify([born(Silent, Other), born(Busy, Other), born(Silent, Louder), born(Busy, Silent), new Louder()]));
