// call() and apply() read in loops off functions that nothing is known of: untouched functions, and ones that answer the names themselves.
import m from "./callers.cjs";
const t = { v: 10 };
const C = process.argv[2] === "x" ? "zz" : ["ca", "ll"].join(""),
  A = ["app", "ly"].join("");
const put = (o, c, a) => {
  Object.defineProperty(o, C, { value: c, configurable: true, writable: true });
  if (a) Object.defineProperty(o, A, { value: a, configurable: true, writable: true });
  return o;
};
function plain(a, i) {
  return [this && this.v, a, i].join();
}
const arrow = (a, i) => "arrow" + a + i;
function ownCall(a) {
  return "never" + a;
}
put(
  ownCall,
  function (x, a) {
    return "own" + a;
  },
  function (x, l) {
    return "ownapply" + l[0];
  },
);
function otherProto(a) {
  return "op" + a;
}
Object.setPrototypeOf(
  otherProto,
  put(
    {},
    (x, a) => "proto" + a,
    (x, l) => "protoapply" + l[0],
  ),
);
function nullProto(a) {
  return "np";
}
Object.setPrototypeOf(nullProto, null);
class K {
  constructor() {}
}
put(K, (x, a) => "static" + a);
class P {
  constructor() {}
}
class Sub extends P {}
const bound = plain.bind({ v: 99 });
const proxy = new Proxy(plain, {
  get(o, k) {
    return k === C ? (x, a) => "trap" + a : k === A ? (x, l) => "trapapply" + l[0] : o[k];
  },
  apply() {
    return "applied";
  },
});
const getter = function () {
  return 1;
};
Object.defineProperty(getter, C, {
  get() {
    return (x, a) => "got" + a;
  },
});
async function as() {
  return 1;
}
function* gen() {
  yield 1;
}
function props(a) {
  return "props" + a;
}
props.extra = 1;
delete props.extra;
const objectWithCall = put(
  {},
  (x, a) => "obj" + a,
  (x, l) => "objapply" + l[0],
);
const fns = {
  plain,
  arrow,
  ownCall,
  otherProto,
  nullProto,
  K,
  P,
  Sub,
  bound,
  proxy,
  getter,
  as,
  gen,
  props,
  objectWithCall,
  undef: undefined,
  nul: null,
  num: 5,
  str: "s",
  max: Math.max,
  toS: Object.prototype.toString,
  ctor: Map,
};
const out = [];
for (const k in fns)
  for (let r = 0; r < 3; r++) {
    out.push(
      k +
        ":" +
        [
          m.each([1, 2], fns[k], t),
          m.all([3], fns[k], undefined),
          m.method([Object.assign(Object.create(null), { run: fns[k] }), { run: plain, v: 3 }]),
          m.list(fns[k], t, [[1], null, undefined, { length: 2, 0: "a", 1: "b" }, 5]),
        ]
          .map(x => x.map(String).join("|"))
          .join(" / "),
    );
  }
out.push(m.every(Object.values(fns), t).join("|"));
for (let i = 0; i < 300; i++) m.each([i, i + 1], plain, t);
delete fns.x;
out.push(m.each([1], plain, null));
put(plain, () => "late");
out.push(m.each([1, 2], plain, t));
delete plain[C];
out.push(m.each([1, 2], plain, t));
Object.setPrototypeOf(
  arrow,
  put({}, () => "latep"),
);
out.push(m.each([1], arrow, t));
const kept = Function.prototype[C];
try {
  Function.prototype[C] = function () {
    return "replaced";
  };
  Function.prototype[C] = kept;
} catch {}
out.push(
  m.each(
    [1],
    function q(a) {
      return "q" + a;
    },
    t,
  ),
);
console.log(out.join("\n"));
