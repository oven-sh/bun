// Elements of a class's instances: the stub that adds them asks whether an object of the structure was given one before. What comes between the two, on the prototypes, must be seen.
const out = [];
const say = (...x) => out.push(x.join(" "));
const make = () => {
  class Base {}
  class List extends Base {
    constructor(from) {
      super();
      this.length = 0;
      if (from) {
        for (let i = 0; i < from.length; i++) this[i] = from[i];
        this.length = from.length;
      }
    }
    sum() {
      let s = "";
      for (let i = 0; i < this.length; i++) s += this[i] + ",";
      return s;
    }
  }
  return { Base, List };
};
const some = JSON.parse('[1,2.5,"a",null,{},6,7,8,9,10,11,12]');
const warm = (List, n = 40) => {
  let last;
  for (let i = 0; i < n; i++) last = new List(some.slice(0, i % 13));
  return last;
};
const look = (name, list) => say(name, list.sum(), Object.keys(list).join(), Object.getOwnPropertyNames(list).length);
{
  const { List } = make();
  look("plain", warm(List));
  look("again", warm(make().List));
  look("warm", warm(List, 300));
}
for (const where of ["Base", "List"]) {
  for (const key of ["0", "3"]) {
    for (const kind of ["accessor", "getter", "readonly", "value"]) {
      const made = make();
      warm(made.List);
      const seen = [];
      const descriptor = {
        accessor: {
          get: () => "got",
          set(v) {
            seen.push(v);
          },
          configurable: true,
        },
        getter: { get: () => "got", configurable: true },
        readonly: { value: "fixed", writable: false, configurable: true },
        value: { value: "usual", writable: true, configurable: true },
      }[kind];
      Object.defineProperty(made[where].prototype, key, descriptor);
      let list;
      try {
        list = warm(made.List, 12);
        look([where, key, kind].join(), list);
      } catch (e) {
        say(where, key, kind, e.constructor.name);
      }
      say(seen.join());
      const empty = new made.List();
      try {
        for (let i = 0; i < 5; i++) empty[i] = "x" + i;
      } catch (e) {
        say("empty", e.constructor.name);
      }
      say(Object.keys(empty).join(), empty[key]);
    }
  }
}
{
  const { Base, List } = make();
  warm(List);
  const seen = [];
  Object.setPrototypeOf(
    Base.prototype,
    new Proxy(
      {},
      {
        set(t, k, v, r) {
          seen.push(String(k));
          return Reflect.set(t, k, v, r);
        },
        get(t, k, r) {
          return Reflect.get(t, k, r);
        },
      },
    ),
  );
  const list = new List(some.slice(0, 4));
  look("proxy", list);
  say(seen.join());
}
{
  const { Base, List } = make();
  warm(List);
  Object.setPrototypeOf(Base.prototype, Object.freeze(["f0", "f1"]));
  try {
    look("frozen", new List(some.slice(0, 3)));
  } catch (e) {
    say("frozen", e.constructor.name);
  }
}
{
  const { List } = make();
  const kept = warm(List);
  for (const close of [Object.preventExtensions, Object.seal, Object.freeze]) {
    const list = new List(some.slice(0, 2)),
      none = new List();
    close(list);
    close(none);
    for (const o of [list, none]) {
      try {
        o[0] = "z";
        o[7] = "y";
        say("stored");
      } catch (e) {
        say(close.name, e.constructor.name);
      }
      say(Object.keys(o).join(), o[0], o[7]);
    }
  }
  look("kept", kept);
}
{
  const { List } = make();
  for (let i = 0; i < 20; i++) {
    const list = new List();
    list[i * 3] = i;
    list[1] = "one";
    list["x" + i] = i;
    list[2] = 2.5;
    delete list[1];
    list[0] = 0;
    say(Object.keys(list).join(), JSON.stringify(list));
  }
  const far = new List();
  far[100000] = 1;
  far[4294967295] = 2;
  far[-1] = 3;
  far[1.5] = 4;
  say(Object.keys(far).join());
  const child = Object.create(new List(some.slice(0, 2)));
  child[0] = "own";
  child[1] = "own";
  say(Object.keys(child).join(), child[0], child[2]);
  const other = new List(some.slice(0, 2));
  Object.setPrototypeOf(other, {
    get 2() {
      return "above";
    },
    set 2(v) {
      say("set", v);
    },
  });
  other[2] = 5;
  other[3] = 6;
  say(Object.keys(other).join(), other[2]);
}
{
  class Numbered {
    constructor() {
      this.n = 1;
    }
    get 1() {
      return "class";
    }
    set 1(v) {
      say("class set", v);
    }
  }
  for (let i = 0; i < 3; i++) {
    const it = new Numbered();
    for (let k = 0; k < 3; k++) it[k] = k;
    say(Object.keys(it).join(), it[1]);
  }
  class Fields {
    0 = "f";
    constructor(n) {
      for (let k = 0; k < n; k++) this[k] = k;
    }
  }
  for (let i = 0; i < 4; i++) say(Object.entries(new Fields(i)).join());
}
console.log(out.join("\n"));
