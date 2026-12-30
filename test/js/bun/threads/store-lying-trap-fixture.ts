// The store stops another thread, which changes nothing. What it finds afterwards differs from what the trap told it all the same.
const kind = process.argv[2];

class User {
  id: number = 1;
}
const nobody = new User();
class Fixed {
  declare owner: User;
  constructor() {
    Object.defineProperty(this, "owner", { value: nobody, enumerable: true, configurable: true });
  }
}
class WithAccessor {
  static flag = false;
  static get owner() {
    return WithAccessor.flag;
  }
}
class Without {
  static flag = false;
  static isOn() {
    return Without.flag;
  }
}
class WithMethod {
  static flag = false;
  static owner() {
    return WithMethod.flag;
  }
}

const target: any = {
  "a read-only field": new Fixed(),
  "an accessor": {
    get owner() {
      return nobody;
    },
  },
  "a static accessor": WithAccessor,
  "a missing static": Without,
  "a hidden static": WithMethod,
}[kind];
if (WithAccessor.owner || Without.isOn() || WithMethod.owner() || !new Fixed().owner.id) throw new Error("unexpected");

// Hidden from the compiler.
const key = JSON.parse('"owner"');
const value = JSON.parse("1.5");

// A prototype has the stop for every field.
if (!kind.includes("static") && !(key in Object.create(target))) throw new Error("no heir");

const step = new Int32Array(new SharedArrayBuffer(4));
const thread = new Thread(() => {
  Atomics.store(step, 0, 1);
  Atomics.wait(step, 0, 1);
  return target[key];
});
while (!Atomics.load(step, 0));

const lie = kind === "a hidden static" ? undefined : { value: 0, writable: true, configurable: true };
const isStored = Reflect.set({}, key, value, new Proxy(target, { getOwnPropertyDescriptor: () => lie }));
Atomics.store(step, 0, 2);
Atomics.notify(step, 0);
console.log(isStored, JSON.stringify(Object.getOwnPropertyDescriptor(target, key)), thread.join());
