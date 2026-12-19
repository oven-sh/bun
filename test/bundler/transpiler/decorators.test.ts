// @ts-nocheck
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, normalizeBunSnapshot } from "harness";
import { join } from "node:path";
import DecoratedClass from "./decorator-export-default-class-fixture";
import DecoratedAnonClass from "./decorator-export-default-class-fixture-anon";

test("decorator order of evaluation", () => {
  let counter = 0;
  const computedProp: unique symbol = Symbol("computedProp");

  @decorator1
  @decorator2
  class BugReport {
    @decorator7
    type: string;

    @decorator3
    x: number = 20;

    @decorator5
    private _y: number = 12;

    @decorator10
    get y() {
      return this._y;
    }
    @decorator11
    set y(newY: number) {
      this._y = newY;
    }

    @decorator9
    [computedProp]: string = "yes";

    constructor(@decorator8 type: string) {
      this.type = type;
    }

    @decorator6
    move(newX: number, @decorator12 newY: number) {
      this.x = newX;
      this._y = newY;
    }

    @decorator4
    jump() {
      this._y += 30;
    }
  }

  function decorator1(target, propertyKey) {
    expect(counter++).toBe(11);
    expect(target === BugReport).toBe(true);
    expect(propertyKey).toBe(undefined);
  }

  function decorator2(target, propertyKey) {
    expect(counter++).toBe(10);
    expect(target === BugReport).toBe(true);
    expect(propertyKey).toBe(undefined);
  }

  function decorator3(target, propertyKey) {
    expect(counter++).toBe(1);
    expect(target === BugReport.prototype).toBe(true);
    expect(propertyKey).toBe("x");
  }

  function decorator4(target, propertyKey) {
    expect(counter++).toBe(8);
    expect(target === BugReport.prototype).toBe(true);
    expect(propertyKey).toBe("jump");
  }

  function decorator5(target, propertyKey) {
    expect(counter++).toBe(2);
    expect(target === BugReport.prototype).toBe(true);
    expect(propertyKey).toBe("_y");
  }

  function decorator6(target, propertyKey) {
    expect(counter++).toBe(7);
    expect(target === BugReport.prototype).toBe(true);
    expect(propertyKey).toBe("move");
  }

  function decorator7(target, propertyKey) {
    expect(counter++).toBe(0);
    expect(target === BugReport.prototype).toBe(true);
    expect(propertyKey).toBe("type");
  }

  function decorator8(target, propertyKey) {
    expect(counter++).toBe(9);
    expect(target === BugReport).toBe(true);
    expect(propertyKey).toBe(undefined);
  }

  function decorator9(target, propertyKey) {
    expect(counter++).toBe(5);
    expect(target === BugReport.prototype).toBe(true);
    expect(propertyKey).toBe(computedProp);
  }

  function decorator10(target, propertyKey) {
    expect(counter++).toBe(3);
    expect(target === BugReport.prototype).toBe(true);
    expect(propertyKey).toBe("y");
  }

  function decorator11(target, propertyKey) {
    expect(counter++).toBe(4);
    expect(target === BugReport.prototype).toBe(true);
    expect(propertyKey).toBe("y");
  }

  function decorator12(target, propertyKey) {
    expect(counter++).toBe(6);
    expect(target === BugReport.prototype).toBe(true);
    expect(propertyKey).toBe("move");
  }

  expect(counter).toBe(12);
});

test("decorator factories order of evaluation", () => {
  let counter = 0;
  const computedProp: unique symbol = Symbol("computedProp");

  @decorator1()
  @decorator2()
  class BugReport {
    @decorator7()
    type: string;

    @decorator3()
    x: number = 20;

    @decorator5()
    private _y: number = 12;

    @decorator10()
    get y() {
      return this._y;
    }
    @decorator11()
    set y(newY: number) {
      this._y = newY;
    }

    @decorator9()
    [computedProp]: string = "yes";

    constructor(@decorator8() type: string) {
      this.type = type;
    }

    @decorator6()
    move(newX: number, @decorator12() newY: number) {
      this.x = newX;
      this._y = newY;
    }

    @decorator4()
    jump() {
      this._y += 30;
    }
  }

  function decorator1() {
    expect(counter++).toBe(18);
    return function (target, descriptorKey) {
      expect(counter++).toBe(23);
    };
  }

  function decorator2() {
    expect(counter++).toBe(19);
    return function (target, descriptorKey) {
      expect(counter++).toBe(22);
    };
  }

  function decorator3() {
    expect(counter++).toBe(2);
    return function (target, descriptorKey) {
      expect(counter++).toBe(3);
    };
  }

  function decorator4() {
    expect(counter++).toBe(16);
    return function (target, descriptorKey) {
      expect(counter++).toBe(17);
    };
  }

  function decorator5() {
    expect(counter++).toBe(4);
    return function (target, descriptorKey) {
      expect(counter++).toBe(5);
    };
  }

  function decorator6() {
    expect(counter++).toBe(12);
    return function (target, descriptorKey) {
      expect(counter++).toBe(15);
    };
  }

  function decorator7() {
    expect(counter++).toBe(0);
    return function (target, descriptorKey) {
      expect(counter++).toBe(1);
    };
  }

  function decorator8() {
    expect(counter++).toBe(20);
    return function (target, descriptorKey) {
      expect(counter++).toBe(21);
    };
  }

  function decorator9() {
    expect(counter++).toBe(10);
    return function (target, descriptorKey) {
      expect(counter++).toBe(11);
    };
  }

  function decorator10() {
    expect(counter++).toBe(6);
    return function (target, descriptorKey) {
      expect(counter++).toBe(7);
    };
  }

  function decorator11() {
    expect(counter++).toBe(8);
    return function (target, descriptorKey) {
      expect(counter++).toBe(9);
    };
  }

  function decorator12() {
    expect(counter++).toBe(13);
    return function (target, descriptorKey) {
      expect(counter++).toBe(14);
    };
  }

  expect(counter).toBe(24);
});

test("parameter decorators", () => {
  let counter = 0;
  class HappyDecorator {
    width: number;
    height: number;
    x: number;
    y: number;

    move(@d4 x: number, @d5 @d6 y: number) {
      this.x = x;
      this.y = y;
    }

    constructor(one: number, two: string, three: boolean, @d1 @d2 width: number, @d3 height: number) {
      this.width = width;
      this.height = height;
    }

    dance(@d7 @d8 intensity: number) {
      this.width *= intensity;
      this.height *= intensity;
    }
  }

  function d1(target, propertyKey, parameterIndex) {
    expect(counter++).toBe(7);
    expect(target === HappyDecorator).toBe(true);
    expect(propertyKey).toBe(undefined);
    expect(parameterIndex).toBe(3);
  }

  function d2(target, propertyKey, parameterIndex) {
    expect(counter++).toBe(6);
    expect(target === HappyDecorator).toBe(true);
    expect(propertyKey).toBe(undefined);
    expect(parameterIndex).toBe(3);
  }

  function d3(target, propertyKey, parameterIndex) {
    expect(counter++).toBe(5);
    expect(target === HappyDecorator).toBe(true);
    expect(propertyKey).toBe(undefined);
    expect(parameterIndex).toBe(4);
  }

  function d4(target, propertyKey, parameterIndex) {
    expect(counter++).toBe(2);
    expect(target === HappyDecorator.prototype).toBe(true);
    expect(propertyKey).toBe("move");
    expect(parameterIndex).toBe(0);
  }

  function d5(target, propertyKey, parameterIndex) {
    expect(counter++).toBe(1);
    expect(target === HappyDecorator.prototype).toBe(true);
    expect(propertyKey).toBe("move");
    expect(parameterIndex).toBe(1);
  }

  function d6(target, propertyKey, parameterIndex) {
    expect(counter++).toBe(0);
    expect(target === HappyDecorator.prototype).toBe(true);
    expect(propertyKey).toBe("move");
    expect(parameterIndex).toBe(1);
  }

  function d7(target, propertyKey, parameterIndex) {
    expect(counter++).toBe(4);
    expect(target === HappyDecorator.prototype).toBe(true);
    expect(propertyKey).toBe("dance");
    expect(parameterIndex).toBe(0);
  }

  function d8(target, propertyKey, parameterIndex) {
    expect(counter++).toBe(3);
    expect(target === HappyDecorator.prototype).toBe(true);
    expect(propertyKey).toBe("dance");
    expect(parameterIndex).toBe(0);
  }

  class Maybe {
    constructor(
      @m1 private x: number,
      @m2 public y: boolean,
      @m3 protected z: string,
    ) {}
  }

  function m1(target, propertyKey, index) {
    expect(counter++).toBe(10);
    expect(target === Maybe).toBe(true);
    expect(propertyKey).toBe(undefined);
    expect(index).toBe(0);
  }

  function m2(target, propertyKey, index) {
    expect(counter++).toBe(9);
    expect(target === Maybe).toBe(true);
    expect(propertyKey).toBe(undefined);
    expect(index).toBe(1);
  }

  function m3(target, propertyKey, index) {
    expect(counter++).toBe(8);
    expect(target === Maybe).toBe(true);
    expect(propertyKey).toBe(undefined);
    expect(index).toBe(2);
  }

  expect(counter).toBe(11);
});

test("decorators random", () => {
  @Frozen
  class IceCream {}

  function Frozen(constructor: Function) {
    Object.freeze(constructor);
    Object.freeze(constructor.prototype);
  }

  expect(Object.isFrozen(IceCream)).toBe(true);

  class IceCreamComponent {
    @Emoji()
    flavor = "vanilla";
  }

  // Property Decorator
  function Emoji() {
    return function (target: Object, key: string | symbol) {
      let val = target[key];

      const getter = () => {
        return val;
      };
      const setter = next => {
        val = `🍦 ${next} 🍦`;
      };

      Object.defineProperty(target, key, {
        get: getter,
        set: setter,
        enumerable: true,
        configurable: true,
      });
    };
  }

  const iceCream = new IceCreamComponent();
  expect(iceCream.flavor === "🍦 vanilla 🍦").toBe(true);
  iceCream.flavor = "chocolate";
  expect(iceCream.flavor === "🍦 chocolate 🍦").toBe(true);

  const i: unique symbol = Symbol.for("i");
  const h: unique symbol = Symbol.for("h");
  const t: unique symbol = Symbol.for("t");
  const q: unique symbol = Symbol.for("q");
  const p: unique symbol = Symbol.for("p");
  const u3: unique symbol = Symbol.for("u3");
  const u5: unique symbol = Symbol.for("u5");
  const u6: unique symbol = Symbol.for("u6");
  const u8: unique symbol = Symbol.for("u8");

  class S {
    @StringAppender("😛") k = 35;
    @StringAppender("🤠") static j = 4;
    @StringAppender("😵‍💫") private static [h] = 30;
    @StringAppender("🤯") private static u = 60;
    @StringAppender("🤪") private [t] = 32;
    @StringAppender("🤑") [i] = 8;
    @StringAppender("🎃") private e = 10;
    @StringAppender("👻") static [q] = 202;
    @StringAppender("😇") r = S[h];
    _y: number;
    @StringAppender("🤡") get y() {
      return this._y;
    }
    set y(next) {
      this._y = next;
    }
    #o = 100;

    @StringAppender("😍") u1: number;
    @StringAppender("🥳") static u2: number;
    @StringAppender("🤓") private static [u3]: number;
    @StringAppender("🥺") private static u4: number;
    @StringAppender("🤯") private [u5]: number;
    @StringAppender("🤩") [u6]: number;
    @StringAppender("☹️") private u7: number;
    @StringAppender("🙃") static [u8]: number;

    @StringAppender("🤔") u9 = this.u1;
    @StringAppender("🤨") u10 = this.u2;
    @StringAppender("🙂") u11 = S[u3];
    @StringAppender("🙁") u12 = S.u4;
    @StringAppender("😐") u13 = this[u5];
    @StringAppender("😑") u14 = this[u6];
    @StringAppender("😶") u15 = this.u7;
    @StringAppender("😏") u16 = S[u8];

    constructor() {
      this.k = 3;
      expect(this.k).toBe("3 😛");
      expect(S.j).toBe(4);
      expect(this[i]).toBe("8 🤑");
      expect(this.e).toBe("10 🎃");
      expect(S[h]).toBe(30);
      expect(S.u).toBe(60);
      expect(this[t]).toBe("32 🤪");
      expect(S[q]).toBe(202);
      expect(this.#o).toBe(100);
      expect(this.r).toBe("30 😇");
      expect(this.y).toBe(undefined);
      this.y = 100;
      expect(this.y).toBe(100);

      expect(this.u1).toBe(undefined);
      expect(S.u2).toBe(undefined);
      expect(S[u3]).toBe(undefined);
      expect(S.u4).toBe(undefined);
      expect(this[u5]).toBe(undefined);
      expect(this[u6]).toBe(undefined);
      expect(this.u7).toBe(undefined);
      expect(S[u8]).toBe(undefined);

      expect(this.u9).toBe("undefined 🤔");
      expect(this.u10).toBe("undefined 🤨");
      expect(this.u11).toBe("undefined 🙂");
      expect(this.u12).toBe("undefined 🙁");
      expect(this.u13).toBe("undefined 😐");
      expect(this.u14).toBe("undefined 😑");
      expect(this.u15).toBe("undefined 😶");
      expect(this.u16).toBe("undefined 😏");

      this.u1 = 100;
      expect(this.u1).toBe("100 😍");
      S.u2 = 100;
      expect(S.u2).toBe("100 🥳");
      S[u3] = 100;
      expect(S[u3]).toBe("100 🤓");
      S.u4 = 100;
      expect(S.u4).toBe("100 🥺");
      this[u5] = 100;
      expect(this[u5]).toBe("100 🤯");
      this[u6] = 100;
      expect(this[u6]).toBe("100 🤩");
      this.u7 = 100;
      expect(this.u7).toBe("100 ☹️");
      S[u8] = 100;
      expect(S[u8]).toBe("100 🙃");

      expect(this.u9).toBe("undefined 🤔");
      expect(this.u10).toBe("undefined 🤨");
      expect(this.u11).toBe("undefined 🙂");
      expect(this.u12).toBe("undefined 🙁");
      expect(this.u13).toBe("undefined 😐");
      expect(this.u14).toBe("undefined 😑");
      expect(this.u15).toBe("undefined 😶");
      expect(this.u16).toBe("undefined 😏");
    }
  }

  let s = new S();
  expect(s.u9).toBe("undefined 🤔");
  expect(s.u10).toBe("undefined 🤨");
  expect(s.u11).toBe("undefined 🙂");
  expect(s.u12).toBe("undefined 🙁");
  expect(s.u13).toBe("undefined 😐");
  expect(s.u14).toBe("undefined 😑");
  expect(s.u15).toBe("undefined 😶");
  expect(s.u16).toBe("undefined 😏");

  s.u9 = 35;
  expect(s.u9).toBe("35 🤔");
  s.u10 = 36;
  expect(s.u10).toBe("36 🤨");
  s.u11 = 37;
  expect(s.u11).toBe("37 🙂");
  s.u12 = 38;
  expect(s.u12).toBe("38 🙁");
  s.u13 = 39;
  expect(s.u13).toBe("39 😐");
  s.u14 = 40;
  expect(s.u14).toBe("40 😑");
  s.u15 = 41;
  expect(s.u15).toBe("41 😶");
  s.u16 = 42;
  expect(s.u16).toBe("42 😏");

  function StringAppender(emoji: string) {
    return function (target: Object, key: string | symbol) {
      let val = target[key];

      const getter = () => {
        return val;
      };
      const setter = value => {
        val = `${value} ${emoji}`;
      };

      Object.defineProperty(target, key, {
        get: getter,
        set: setter,
        enumerable: true,
        configurable: true,
      });
    };
  }
});

test("class field order", () => {
  class N {
    l = 455;
  }
  class M {
    u = 4;
    @d1 w = 9;
    constructor() {
      // this.w = 9 should be moved here
      expect(this.u).toBe(4);
      expect(this.w).toBe(9);
      this.u = 3;
      this.w = 6;
      expect(this.u).toBe(3);
      expect(this.w).toBe(6);
    }
  }

  function d1(target, propertyKey) {
    expect(target === M.prototype).toBe(true);
    expect(propertyKey).toBe("w");
  }

  let m = new M();
  expect(m.u).toBe(3);
  expect(m.w).toBe(6);
});

test("changing static method", () => {
  class A {
    static bar() {
      return 1;
    }
  }

  @changeMethodReturn("bar", 5)
  class A_2 {
    static bar() {
      return 7;
    }
  }

  function changeMethodReturn(method, value) {
    return function (target) {
      target[method] = function () {
        return value;
      };
      return target;
    };
  }

  @changeMethodReturn("bar", 2)
  class B extends A {}

  @changeMethodReturn("bar", 9)
  class C extends B {}

  expect(A_2.bar()).toBe(5);
  expect(A.bar()).toBe(1);
  expect(B.bar()).toBe(2);
  expect(C.bar()).toBe(9);
});

test("class extending from another class", () => {
  class A {
    a: number;
    constructor() {
      this.a = 3;
    }
  }

  class B extends A {
    a: number = 9;
  }

  expect(new A().a).toBe(3);
  expect(new B().a).toBe(9);

  class C {
    a: number = 80;
  }

  class D extends C {
    a: number = 32;
    constructor() {
      super();
    }
  }

  expect(new C().a).toBe(80);
  expect(new D().a).toBe(32);

  class E {
    a: number = 40;
    constructor() {
      expect(this.a).toBe(40);
    }
  }

  class F extends E {
    @d1 a: number = 50;
    constructor() {
      super();
      expect(this.a).toBe(50);
      this.a = 60;
      expect(this.a).toBe(60);
    }
  }

  function d1(target) {
    target.a = 100;
  }

  expect(new F().a).toBe(60);
  expect(F.prototype.a).toBe(100);
});

test("decorated fields moving to constructor", () => {
  class A {
    @d1 a = 3;
    @d2 b = 4;
    @d3 c = 5;
  }

  function d1(target, propertyKey) {
    expect(target === A.prototype).toBe(true);
    expect(propertyKey).toBe("a");
  }

  function d2(target, propertyKey) {
    expect(target === A.prototype).toBe(true);
    expect(propertyKey).toBe("b");
  }

  function d3(target, propertyKey) {
    expect(target === A.prototype).toBe(true);
    expect(propertyKey).toBe("c");
  }

  let a = new A();
  expect(a.a).toBe(3);
  expect(a.b).toBe(4);
  expect(a.c).toBe(5);
});

describe("members of a decorated class", () => {
  // reflect-metadata, which another test file of the same run may load, converts some keys and refuses others.
  const { decorate, metadata } = Reflect;
  beforeAll(() => {
    Object.assign(Reflect, { decorate: undefined, metadata: undefined });
  });
  afterAll(() => {
    Object.assign(Reflect, { decorate, metadata });
  });

  const dec = (...args) => {};
  const replace = Class =>
    class extends Class {
      static replaced = true;
    };

  test("a decorated static field sees the static members after it", () => {
    let key = "computed";
    class A {
      @dec static instance = new A();
      @dec static [key] = A.instance.values;
      static field = 1;
      static #hidden = 2;
      values = [A.field, A.#hidden];
    }
    class B {
      @dec static copy = B.fromBlock;
      static {
        this.fromBlock = 3;
      }
    }
    expect([...A.computed, B.copy]).toEqual([1, 2, 3]);
  });

  test("a decorated field does not hide the accessor that its decorator defines", () => {
    const log = [];
    const observe = (target, key) => void Object.defineProperty(target, key, { set: value => log.push(key, value) });
    class A {
      @observe a = 1;
      b = log.push("b");
      @observe c;
      @observe d = 2;
    }
    expect(Object.keys(new A())).toEqual(["b"]);
    expect(log).toEqual(["b", "a", 1, "d", 2]);
  });

  test("the setter of a decorated field can use the fields after it", () => {
    const observe = (target, key) => void Object.defineProperty(target, key, { set: target[key + "Changed"] });
    class A {
      @observe size = 2;
      next: number;
      seen = new Set();
      last = 0;
      #hidden = 0;
      sizeChanged(value) {
        this.seen.add((this.next = this.last = this.#hidden = value));
      }
      values = () => [this.next, this.last, this.#hidden, ...this.seen];
    }
    expect(new A().values()).toEqual([2, 2, 2, 2]);
  });

  test("a decorated static field can call a function that names the class", () => {
    const make = () => new A();
    class A {
      @dec static instance = make();
    }
    expect(A.instance).toBeInstanceOf(A);
  });

  test("a decorated field is initialized after a nested super()", () => {
    class Base {}
    class A extends Base {
      @dec a = 1;
      constructor(early) {
        if (early) {
          super();
          return;
        }
        super();
      }
    }
    expect([new A(true).a, new A(false).a]).toEqual([1, 1]);
  });

  test("a constructor whose only super() is dead can return another object", () => {
    class Base {}
    class A extends Base {
      constructor(public a) {
        if (false) super();
        return { a: a + 1 };
      }
    }
    expect(new A(1)).toEqual({ a: 2 });
  });

  test("a super() in dead code does not cost a closure", () => {
    class Base {}
    class A extends Base {
      @dec a = 1;
      constructor(public b) {
        if (true) super();
        else super(b);
      }
    }
    expect({ ...new A(2) }).toEqual({ a: 1, b: 2 });
    expect(String(A)).not.toContain("=>");
  });

  test("the initializer of a declared field is dropped", () => {
    class A {
      @dec declare readonly a = 1;
      @dec declare static readonly b = 2;
    }
    expect([Object.keys(new A()), Object.keys(A)]).toEqual([[], []]);
  });

  // https://github.com/oven-sh/bun/issues/50720
  test("the class name is the class that the decorators return, once they have run", () => {
    const classes = [];
    for (let i = 0; i < 2; i++) {
      @replace
      class A {
        static early = A;
        static late = () => A;
        field = A;
        @dec decorated = A;
        static make() {
          return new A();
        }
        method() {
          return A;
        }
      }
      classes.push(A);
    }
    for (const A of classes) {
      const made = A.make();
      const seen = [A.late(), made.constructor, made.field, made.decorated, made.method()];
      expect(seen.map(it => it === A)).toEqual([true, true, true, true, true]);
      expect(A.early).toBe(Object.getPrototypeOf(A));
    }
  });

  test("beside a static accessor, the class name is the class as written", () => {
    @replace
    class A {
      static accessor count = 1;
      value = A.count;
    }
    expect(new A().value).toBe(1);
  });

  test("beside a static #private member, the class name is the class as written", () => {
    @replace
    class A {
      @dec static field = 1;
      static #count = 1;
      values = [A.name, A.#count];
    }
    expect(new A().values).toEqual(["A", 1]);
  });

  test("the text of a class that does not name itself names nothing outside of it", () => {
    @dec
    class A {
      static self = () => this;
      #hidden = 1;
      @(() => void A) method(other: A) {}
    }
    class B {
      @dec static field = 1;
    }
    @dec
    class C {
      @dec static list = [];
      @dec [Symbol.iterator]() {}
      @dec static self = () => C;
      @dec static method = function () {
        return this;
      };
    }
    class D extends Map {
      @dec static field = 1;
    }
    const [a, ...others] = new Function(`return [${[A, B, C, D]}]`)();
    expect([a.self(), ...others.map(Class => Class.name)]).toEqual([a, "B", "C", "D"]);
  });

  test("the computed key of a decorated method or accessor is evaluated once", () => {
    const log = [];
    const key = name => {
      log.push(`key ${name}`);
      return name;
    };
    const note = name => {
      log.push(`decorator ${name}`);
      return (_target, property, _descriptor?) => void log.push(`decorates ${property}`);
    };
    class A {
      @note("a") [key("a")]() {}
      @note("b") static [key("b")]() {}
      @note("c") get [key("c")]() {
        return 1;
      }
      @note("d") set [key("d")](value) {}
      [key("e")]() {}
      [key("f")](@note("parameter") value) {}
    }
    const names = ["a", "b", "c", "d", "e", "f"];
    expect(log).toEqual([
      ...names.map(name => `key ${name}`),
      ...["a", "c", "d"].flatMap(name => [`decorator ${name}`, `decorates ${name}`]),
      ...["decorator parameter", "decorates f", "decorator b", "decorates b"],
    ]);
    expect(Object.getOwnPropertyNames(A.prototype)).toEqual(["constructor", "a", "c", "d", "e", "f"]);
    expect(Object.hasOwn(A, "b")).toBe(true);
  });

  test("the computed key of a decorated field is evaluated once", () => {
    let count = 0;
    const key = name => name + count++;
    const keys = [];
    const note = (_target, property) => void keys.push(property);
    const classes = [];
    for (const name of ["a", "b"]) {
      class A {
        @note static [key("static")] = 1;
        static early = new A();
        @note [key(name)] = 1;
        @note [key("declared")]: number;
      }
      classes.push(A);
    }
    expect(count).toBe(6);
    for (const A of classes) {
      const names = [A.early, new A(), new A()].map(instance => Object.keys(instance).join());
      expect(names).toEqual([names[0], names[0], names[0]]);
      expect(keys).toContain(names[0]);
      expect(keys).toContain(Object.keys(A)[0] === "early" ? Object.keys(A)[1] : Object.keys(A)[0]);
    }
    expect(classes.map(A => Object.keys(new A())[0][0])).toEqual(["a", "b"]);
  });

  test("the computed key of a decorated field is evaluated once if it is null or undefined", () => {
    let count = 0;
    const key = value => {
      count++;
      return value;
    };
    const keys = [];
    const note = (_target, property) => void keys.push(property);
    class A {
      @note [key(undefined)] = 1;
      @note [key(null)] = 2;
    }
    expect([new A(), new A()].map(instance => Object.entries(instance))).toEqual([
      [
        ["undefined", 1],
        ["null", 2],
      ],
      [
        ["undefined", 1],
        ["null", 2],
      ],
    ]);
    expect(keys.map(String)).toEqual(["undefined", "null"]);
    expect(count).toBe(2);
  });

  test("the computed key of a decorated method can be a symbol or a number", () => {
    const symbol = Symbol("key");
    const two = 2;
    const keys = [];
    const note = (_target, property) => void keys.push(property);
    class A {
      @note [symbol]() {}
      @note [Symbol.iterator]() {}
      @note [two]() {}
      @note ["text"]() {}
    }
    expect(keys).toEqual([symbol, Symbol.iterator, 2, "text"]);
    expect(Reflect.ownKeys(A.prototype)).toEqual(["2", "constructor", "text", symbol, Symbol.iterator]);
  });

  test("in a decorated static field, the class name is the class that the decorators return", () => {
    const classes = [];
    for (let i = 0; i < 2; i++) {
      @replace
      class A {
        @dec static early = A.replaced;
        @dec static self = () => this;
        @dec static late = () => A;
      }
      classes.push(A);
    }
    for (const A of classes) {
      expect([A.early, A.replaced]).toEqual([undefined, true]);
      expect(A.late()).toBe(A);
    }
  });

  test("a decorator sees the private names of its class", () => {
    const log = [];
    const note = value => () => void log.push(value);
    class A {
      static #a = 1;
      #b = 2;
      constructor(@note(#b in {}) arg) {}
      @note(A.#a) method(@note(new A().#b) arg) {}
    }
    expect(log).toEqual([2, 1, false]);
  });

  test("a parameter decorator is evaluated in the scope of the class", async () => {
    const log = [];
    const note = value => () => void log.push(value);
    const arg = "outer";
    class A {
      constructor(@note(arg) private arg) {}
      method(arg = () => {}, @note(await Promise.resolve((() => arg)())) other = () => {}) {}
    }
    expect(log).toEqual(["outer", "outer"]);
  });

  test("accessor", () => {
    const log = [];
    const note = (target, key, descriptor) => void log.push([key, typeof descriptor?.get]);
    const double = (target, key, { get }) => ({
      get() {
        return get.call(this) * 2;
      },
    });
    abstract class A {
      accessor a = 1;
      @note @double accessor b = this.a + 1;
      @note abstract accessor c;
      @note static accessor d = 3;
    }
    expect([new A().a, new A().b, A.d, Object.keys(new A())]).toEqual([1, 4, 3, []]);
    expect(log).toEqual([
      ["b", "function"],
      ["c", "undefined"],
      ["d", "function"],
    ]);
  });
});

test("only class decorator", () => {
  let a = 0;
  @d1
  class A {}

  let aa = new A();

  function d1(target) {
    a = 1;
    expect(target).toBe(A);
  }

  expect(a).toBe(1);
});

test("decorators with different property key types", () => {
  function d1(x) {
    return function (target, propertyKey) {
      expect(propertyKey).toBeDefined();

      // If Reflect.decorate is defined, propertyKey will be stringified
      expect(String(propertyKey)).toBe(String(x));
    };
  }
  function foo(x, y, z) {
    class A {
      @d1(arguments[0])
      [arguments[0]]() {}
      @d1(y)
      [y] = 10;
      @d1(z)
      [arguments[2]] = 20;
      @d1("string")
      "string" = 30;
      @d1("string method")
      "string method"() {}
      @d1(12000)
      12e3 = "number key";
      @d1(12e3 + 1)
      [12e3 + 1]() {}
    }

    return A;
  }

  let A = foo("a", "b", "c");
});

test("only property decorators", () => {
  let a = 0;
  class A {
    @d1 a() {}
  }

  let b = 0;
  class B {
    @d2 b = 3;
  }

  let c = 0;
  class C {
    @d3 get c() {
      return 3;
    }
  }

  function d1(target, propertyKey) {
    a = 1;
    expect(target === A.prototype).toBe(true);
    expect(propertyKey).toBe("a");
  }
  expect(a).toBe(1);

  function d2(target, propertyKey) {
    b = 1;
    expect(target === B.prototype).toBe(true);
    expect(propertyKey).toBe("b");
  }
  expect(b).toBe(1);

  function d3(target, propertyKey) {
    c = 1;
    expect(target === C.prototype).toBe(true);
    expect(propertyKey).toBe("c");
  }
  expect(c).toBe(1);
});

test("only argument decorators", () => {
  let a = 0;
  class A {
    a(@d1 a: string) {}
  }

  function d1(target, propertyKey, parameterIndex) {
    a = 1;
    expect(target === A.prototype).toBe(true);
    expect(propertyKey).toBe("a");
    expect(parameterIndex).toBe(0);
  }

  expect(a).toBe(1);
});

test("no decorators", () => {
  let a = 0;
  class A {
    b: number;
    constructor() {
      a = 1;
      this.b = 300000;
    }
  }

  let aa = new A();
  expect(a).toBe(1);
  expect(aa.b).toBe(300000);
});

describe("constructor statements", () => {
  test("with parameter properties", () => {
    class A {
      constructor(readonly d: string = "default") {
        expect(d).toBe(d);
        expect(this.d).toBe(d);
      }
    }

    const a = new A("c");
    expect(a.d).toBe("c");

    class B extends A {}

    const b = new B();
    expect(b.d).toBe("default");

    class C extends A {
      constructor(public f: number) {
        super();
        expect(this.d).toBe("default");
        expect(f).toBe(f);
        expect(this.f).toBe(f);
      }
    }

    const c = new C(5);
    expect(c.d).toBe("default");
    expect(c.f).toBe(5);
  });

  test("class expressions (no decorators)", () => {
    const A = class a {
      constructor(readonly b: string = "default") {
        expect(b).toBe(b);
        expect(this.b).toBe(b);
      }
    };

    const a = new A("hello class expression");
    expect(a.b).toBe("hello class expression");

    const B = class b extends A {};
    const b = new B();
    expect(b.b).toBe("default");

    const C = class c extends A {
      constructor(public f: number) {
        super();
        expect(this.b).toBe("default");
        expect(this.f).toBe(f);
        expect(f).toBe(f);
      }
    };

    const c = new C(5);
    expect(c.b).toBe("default");
    expect(c.f).toBe(5);
  });

  test("with parameter properties and statements", () => {
    class B {
      value: number;
      v2: number;
      constructor(value: number) {
        this.value = value;
        this.v2 = 0;
      }
    }

    class A extends B {
      constructor(
        value: number,
        public v: string = "test",
      ) {
        const newValue = value * 10;
        super(newValue);
      }
    }

    const a = new A(10);
    expect(a.value).toBe(100);
    expect(a.v).toBe("test");
    expect(a.v2).toBe(0);
  });

  test("with parameter properties, statements, and decorators", () => {
    class B {
      value: number;
      v2: number;
      constructor(value: number) {
        this.value = value;
        this.v2 = 0;
      }
    }

    function d1() {}

    class A extends B {
      b: number;
      constructor(
        value: number,
        @d1 b: number,
        public v: string = "test",
      ) {
        const newValue = value * 10;
        super(newValue);
        expect(this.v).toBe("test");
        this.b = b;
        expect(this.b).toBe(b);
      }
    }

    const a = new A(10, 1);
    expect(a.b).toBe(1);
    expect(a.value).toBe(100);
    expect(a.v).toBe("test");
    expect(a.v2).toBe(0);
  });

  test("with more parameter properties, statements, and decorators", () => {
    let decoratorCounter = 0;
    function d1() {
      expect(decoratorCounter).toBe(1);
      decoratorCounter += 1;
    }
    function d2() {
      expect(decoratorCounter).toBe(0);
      decoratorCounter += 1;
    }
    function d3() {
      expect(decoratorCounter).toBe(2);
      decoratorCounter += 1;
    }
    function d4() {
      expect(decoratorCounter).toBe(3);
      decoratorCounter += 1;
    }

    class A {
      l: number;
      constructor(
        protected u: string,
        @d1 l: number = 3,
        @d2 public k: number = 4,
      ) {
        this.l = l;
      }
    }

    class B extends A {
      @d3 e: string = "hello test";

      constructor(private i: number) {
        super("protected");
        expect(this.i).toBe(i);
        expect(this.u).toBe("protected");
      }

      @d4 f() {}
    }

    let b = new B(9);
    expect(b.k).toBe(4);
    expect(b.l).toBe(3);
    expect(b.e).toBe("hello test");
  });

  test("expression with parameter properties and statements", () => {
    const B = class b {
      value: number;
      v2: number;
      constructor(value: number) {
        this.value = value;
        this.v2 = 0;
      }
    };

    const A = class a extends B {
      constructor(
        value: number,
        public v: string = "test",
      ) {
        const newValue = value * 10;
        super(newValue);
      }
    };

    const a = new A(10);
    expect(a.value).toBe(100);
    expect(a.v).toBe("test");
    expect(a.v2).toBe(0);
  });
});

test("export default class Named works", () => {
  expect(new DecoratedClass()["methoddecorated"]).toBe(true);
});

test("export default class works (anonymous name)", () => {
  expect(new DecoratedAnonClass()["methoddecorated"]).toBe(true);
});

test("field with supra-BMP string-literal key and initializer is assigned under the correct key", () => {
  function dec(_t: any, _k: any) {}
  class Foo {
    @dec "\u{20BB7}\u{91BB6}": number = 42;
    @dec static "\u{20BB7}\u{91BB6}": number = 7;
  }
  const f = new Foo();
  expect({
    instance: f["\u{20BB7}\u{91BB6}"],
    instanceKeys: Object.getOwnPropertyNames(f),
    staticVal: Foo["\u{20BB7}\u{91BB6}"],
  }).toEqual({
    instance: 42,
    instanceKeys: ["\u{20BB7}\u{91BB6}"],
    staticVal: 7,
  });
});

test("decorator and declare", () => {
  let counter = 0;
  function d1() {
    counter++;
  }
  class A {
    @d1
    declare a: number;

    m() {
      counter++;
    }
  }

  new A();
  expect(counter).toBe(1);
});

test("removes decorated declare and abstract fields from a class expression", async () => {
  const source = `
    const A = class {
      @dec declare a: number;
      @dec static declare b: number;
      @dec abstract c: string;
      @dec declare [key]: number;
      @dec declare private d: number;
      e = 1;
      @dec f = 2;
      @dec m() {}
    };
  `;
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const transpiler = new Bun.Transpiler({
          loader: "ts",
          tsconfig: { compilerOptions: { experimentalDecorators: true } },
        });
        process.stdout.write(transpiler.transformSync(${JSON.stringify(source)}));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(normalizeBunSnapshot(stdout)).toMatchInlineSnapshot(`
    "const A = class {
      e = 1;
      f = 2;
      m() {}
    };"
  `);
  expect(exitCode).toBe(0);
});

test("lowering many decorated instance fields into a large constructor body stays linear", async () => {
  // M fields and N statements together cost what each costs alone, 1x to 1.3x the sum. If the splice-after-super()
  // were O(M*N) instead of O(M+N), it would be ~3x (debug) / over 100x (release).
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        function gen(M, N) {
          let src = "function d(t,k){}\\nclass Base {}\\nclass Foo extends Base {\\n";
          for (let i = 0; i < M; i++) src += "@d f" + i + " = " + i + ";\\n";
          src += "constructor() {\\nsuper();\\n";
          src += Buffer.alloc(N * 2, "{}").toString();
          src += "\\n}\\n}\\n";
          return src;
        }
        const t = new Bun.Transpiler({
          loader: "ts",
          tsconfig: { compilerOptions: { experimentalDecorators: true } },
        });
        function time(M, src) {
          const start = process.cpuUsage();
          const out = t.transformSync(src);
          const { user, system } = process.cpuUsage(start);
          if (!out.includes("this.f0 = 0") || !out.includes("this.f" + (M - 1) + " = " + (M - 1)))
            throw new Error("instance-field initializers missing from lowered constructor at M=" + M);
          return (user + system) / 1000;
        }
        // In time of the processor, and added up: Windows counts it in ticks of 15.6 ms.
        const [fields, statements, both] = [gen(50000, 100), gen(100, 500000), gen(50000, 500000)];
        let [apart, together] = [0, 0];
        for (let i = 0; i < ${isDebug ? 1 : 7}; i++) {
          apart += time(50000, fields) + time(100, statements);
          together += time(50000, both);
        }
        console.log(JSON.stringify({ apart, together }));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toMatchObject({
    stdout: expect.stringMatching(/^\{"apart":[\d.]+,"together":[\d.]+\}\n$/),
    exitCode: 0,
  });
  const { apart, together } = JSON.parse(stdout);
  expect(together / apart).toBeLessThan(2);
}, 90_000);

test.each([
  ["variables of the constructor", i => `var v${i};`, members => `constructor() { ${members} }`],
  ["private names", i => `#p${i};`, members => members],
])("lowering many decorated fields next to many %s stays linear", (_, member, wrap) => {
  const repeat = each => Array.from({ length: isDebug ? 4_000 : 40_000 }, (_, i) => each(i)).join("");
  const [fields, others] = [repeat(i => `@d f${i} = x;`), wrap(repeat(member))];
  const tsconfig = { compilerOptions: { experimentalDecorators: true } };
  const transpiler = new Bun.Transpiler({ loader: "ts", tsconfig });
  const time = source => {
    const start = process.cpuUsage();
    transpiler.transformSync(source);
    const { user, system } = process.cpuUsage(start);
    // Windows counts in ticks of 15.6 ms.
    return user + system + 15_600;
  };
  const apart = time(`class A { ${fields} } class B { ${others} }`);
  expect(time(`class A { ${fields} ${others} }`) / apart).toBeLessThan(5);
});

test.skipIf(!isASAN)("the metadata of a dotted type does not leak", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        // Out of the module loader's stack, whose leaks are suppressed.
        await new Promise(resolve => setImmediate(resolve));
        const compilerOptions = { experimentalDecorators: true, emitDecoratorMetadata: true };
        const t = new Bun.Transpiler({ loader: "ts", tsconfig: { compilerOptions } });
        for (const type of ["a.b", "a.b.c.d", "a.b<T>.c", "(a.b).c", "a.b!.c"]) {
          const out = t.transformSync("class A { @d p: " + type + " }");
          console.log(out.match(/"design:type", .* Object : (.*)\\)/)[1]);
        }
      `,
    ],
    env: {
      ...bunEnv,
      ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
      LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dirname, "../../leaksan.supp")}`,
      BUN_DESTRUCT_VM_ON_EXIT: "1",
    },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "a.b\na.b.c.d\na.b.c\na.b.c\na.b.c\n",
    stderr: "",
    exitCode: 0,
  });
});
