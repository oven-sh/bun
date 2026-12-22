const log: string[] = [];
function say(name: string, ...values: unknown[]) {
  console.log(name, ...values.map(value => (Object.is(value, -0) ? "-0" : String(value))));
}

function twice(get: any, _context: any): any {
  return function (this: any) {
    return get.call(this) * 2;
  };
}
function plusOne(get: any, _context: any): any {
  return function (this: any) {
    return get.call(this) + 1;
  };
}
function clamp(set: any, _context: any): any {
  return function (this: any, value: number) {
    set.call(this, Math.min(100, Math.max(0, value)));
  };
}
function leave(_member: any, context: any): any {
  log.push(context.kind + " " + String(context.name));
}
function bounded(min: number, max: number) {
  return (accessor: any, _context: any): any => ({
    get(this: any) {
      return accessor.get.call(this);
    },
    set(this: any, value: number) {
      accessor.set.call(this, Math.min(max, Math.max(min, value)));
    },
  });
}
function readsTwice(accessor: any, _context: any): any {
  return {
    get(this: any) {
      return accessor.get.call(this) * 2;
    },
  };
}
function startsAt(start: number) {
  return (_accessor: any, _context: any): any => ({ init: () => start });
}

class GetterAlone {
  value = 3;
  @twice get level() {
    return this.value;
  }
}
class GetterBesideSetter {
  value = 3;
  @twice get level() {
    return this.value;
  }
  set level(value) {
    this.value = value;
  }
}
class SetterAlone {
  value = 3;
  @clamp set level(value: any) {
    this.value = value;
  }
}
class SetterBesideGetter {
  value = 3;
  get level() {
    return this.value;
  }
  @clamp set level(value) {
    this.value = value;
  }
}
class Both {
  #value = 3;
  @twice get level() {
    return this.#value;
  }
  @clamp set level(value) {
    this.#value = value;
  }
}
class Stacked {
  value = 3;
  @twice @plusOne get level() {
    return this.value;
  }
  @clamp @leave set level(value) {
    this.value = value;
  }
}
class Untouched {
  value = 3;
  @leave get level() {
    return this.value;
  }
  @leave set level(value) {
    this.value = value;
  }
}
class Accessor {
  @bounded(0, 100) accessor level = 5;
}
class AccessorReadTwice {
  @readsTwice accessor level = 5;
}
class AccessorStacked {
  @readsTwice @bounded(0, 50) @startsAt(7) accessor level = 5;
}
class AccessorUntouched {
  @leave accessor level = 5;
}
class Heir extends Both {}
class HeirThatDecorates extends Both {
  @plusOne get level() {
    return super.level;
  }
  @clamp set level(value) {
    super.level = value + 10;
  }
}

function inLoop(object: any, turns: number) {
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    object.level = i * 7 - 20;
    sum += object.level;
  }
  return sum;
}
function stores(object: any, turns: number) {
  for (let i = 0; i < turns; i++) object.level = i;
  return object.level;
}
function once(object: any) {
  const before = object.level;
  object.level = 1000;
  const high = object.level;
  object.level += 1;
  return [before, high, object.level].join();
}

function getterAlone() {
  const object = new GetterAlone();
  let sum = 0;
  for (let i = 0; i < 50; i++) {
    object.value = i;
    sum += object.level;
  }
  return sum;
}
function getterBesideSetter() {
  const object = new GetterBesideSetter();
  let sum = 0;
  for (let i = 0; i < 50; i++) {
    object.level = i;
    sum += object.level;
  }
  return sum + object.level;
}
function setterAlone() {
  const object = new SetterAlone();
  let sum = 0;
  for (let i = 0; i < 50; i++) {
    object.level = i * 5;
    sum += object.value;
  }
  return sum + String(object.level);
}
function setterBesideGetter() {
  const object = new SetterBesideGetter();
  let sum = 0;
  for (let i = 0; i < 50; i++) {
    object.level = i * 5;
    sum += object.level;
  }
  object.level = -5;
  return sum + object.level;
}
function both() {
  const object = new Both();
  let sum = 0;
  for (let i = 0; i < 50; i++) {
    object.level = i * 5 - 20;
    sum += object.level;
  }
  object.level = 1e9;
  return sum + object.level;
}
function accessor() {
  const object = new Accessor();
  let sum = object.level;
  for (let i = 0; i < 50; i++) {
    object.level = i * 5 - 20;
    sum += object.level;
  }
  object.level = 1e9;
  return sum + object.level;
}

say("alone", getterAlone(), getterBesideSetter(), setterAlone(), setterBesideGetter(), both(), accessor());
for (const Class of [
  GetterBesideSetter,
  SetterBesideGetter,
  Both,
  Stacked,
  Untouched,
  Accessor,
  AccessorReadTwice,
  AccessorStacked,
  AccessorUntouched,
  Heir,
  HeirThatDecorates,
]) {
  const object = new (Class as any)();
  say(Class.name, once(object), inLoop(object, 40), stores(object, 120), once(new (Class as any)()));
}
say("seen", log.join("|"));

function made(decorate: any) {
  return class {
    value = 3;
    @decorate get level() {
      return this.value;
    }
    @clamp set level(value) {
      this.value = value;
    }
  };
}
const First = made(twice),
  Second = made(plusOne);
for (const object of [new First(), new Second(), new First(), new Second()])
  say("made", inLoop(object, 30), once(object));

function changing(object: any, turns: number, at: number, change: () => void) {
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    if (i === at) change();
    object.level = i;
    sum += object.level;
  }
  return sum;
}
const changed = new Both();
say(
  "changed",
  changing(changed, 40, 20, () =>
    Object.defineProperty(Both.prototype, "level", {
      get() {
        return 1;
      },
      set() {},
      configurable: true,
    }),
  ),
  changed.level,
  new Heir().level,
  new HeirThatDecorates().level,
);
const own = new Accessor();
say(
  "own",
  changing(own, 40, 20, () => Object.defineProperty(own, "level", { value: 9, writable: true })),
  own.level,
  new Accessor().level,
);
say(
  "half",
  changing(new SetterBesideGetter(), 40, 20, () =>
    Object.defineProperty(SetterBesideGetter.prototype, "level", {
      set(this: any, value) {
        this.value = -value;
      },
    }),
  ),
);
say(
  "removed",
  changing(new AccessorReadTwice(), 40, 20, () => {
    delete (AccessorReadTwice.prototype as any).level;
  }),
);
class Other {
  get level() {
    return 77;
  }
  set level(_value) {}
}
const moved = new Stacked();
say(
  "moved",
  changing(moved, 40, 20, () => Object.setPrototypeOf(moved, Other.prototype)),
);
try {
  (Object.freeze(new Accessor()) as any).level = 3;
} catch (error) {
  say("frozen", (error as Error).name);
}
const descriptor = Object.getOwnPropertyDescriptor(Accessor.prototype, "level")!;
say("descriptor", descriptor.enumerable, descriptor.configurable, typeof descriptor.get, typeof descriptor.set);
try {
  descriptor.get!.call({});
} catch (error) {
  say("stranger", (error as Error).name);
}
