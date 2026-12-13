// A decorator that returns what its kind does not take, or adds an initializer when it is too late, gets the TypeError of plain Bun.
const fails = (what: string, f: () => unknown) => {
  try {
    f();
    console.log(what + ": nothing thrown");
  } catch (error) {
    console.log(what + ": " + (error as Error).name + ": " + (error as Error).message);
  }
};
const gives =
  (value: unknown): any =>
  () =>
    value;
fails("a class decorator returns a number", () => {
  @gives(1)
  class C {}
  return C;
});
fails("a method decorator returns an object", () => {
  class C {
    @gives({}) m() {}
  }
  return C;
});
fails("a getter decorator returns a text", () => {
  class C {
    @gives("no") get g() {
      return 1;
    }
  }
  return C;
});
fails("a field decorator returns null", () => {
  class C {
    @gives(null) f = 1;
  }
  return C;
});
fails("an accessor decorator returns a function", () => {
  class C {
    @gives(() => 1) accessor a = 1;
  }
  return C;
});
fails("an accessor decorator returns a get that is no function", () => {
  class C {
    @gives({ get: 1 }) accessor a = 1;
  }
  return C;
});
fails("an accessor decorator returns an init that is no function", () => {
  class C {
    @gives({ init: "no" }) accessor a = 1;
  }
  return C;
});
let late: any;
const keeps = (value: unknown, context: any): void => {
  late = context.addInitializer;
};
class Kept {
  @keeps m() {}
}
fails("an initializer is added behind the decorator", () => late(() => {}));
fails("an initializer that is no function", () => {
  class C {
    @((value: unknown, context: any) => context.addInitializer(1)) m() {}
  }
  return C;
});
console.log(typeof Kept);
export {};
