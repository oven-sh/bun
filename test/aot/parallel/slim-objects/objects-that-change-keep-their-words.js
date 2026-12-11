// A layout is not slim if its objects gain, lose or reorder a key, are frozen, or hold more than objects in their link.
// Flags: --aot-testing=SlimEveryLayout
const show = node => console.log(Object.keys(node).join(), JSON.stringify(node));

const gains = n => (n ? { a1: n | 0, a2: gains(n - 1) } : null);
const gained = gains(2);
gained.a2.added = true;
show(gained);

const loses = n => (n ? { b1: n | 0, b2: loses(n - 1) } : null);
const lost = loses(2);
delete lost.b2.b1;
show(lost);

const freezes = n => (n ? { c1: n | 0, c2: freezes(n - 1) } : null);
const frozen = Object.freeze(freezes(2));
console.log(Reflect.set(frozen, "c1", 7), Object.isFrozen(frozen), Object.isFrozen(frozen.c2));

const widens = n => (n ? { d1: n | 0, d2: widens(n - 1) } : null);
const widened = widens(2);
widened.d2.d2 = -1.5;
show(widened);

class Either {
  constructor(n) {
    const next = n ? new Either(n - 1) : null;
    if (n % 2) {
      this.e1 = n | 0;
      this.e2 = next;
    } else {
      this.e2 = next;
      this.e1 = n | 0;
    }
  }
}
show(new Either(2));

class Watched {
  constructor(n) {
    this.f1 = n | 0;
    show(this);
    this.f2 = n ? new Watched(n - 1) : null;
  }
}
show(new Watched(1));
