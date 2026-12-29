// A constructor that only a handler calls finishes its objects without a call into the run time. https://github.com/oven-sh/bun/issues/51838
// COUNT: operation:operationAOTTryFinishBirth <= 20
// STATISTIC: SlowBodiesToldWhatCopiesHandThem >= 1
class Span {
  duration = 0;
  constructor() {
    this.offset = Math.random();
  }
}
class Token {
  #uses = 0;
  #secret;
  constructor() {
    this.#secret = 1;
    this.salt = Math.random();
  }
  get sum() {
    return this.#uses + this.#secret;
  }
}
class Base {
  id = 0;
  constructor() {
    this.kind = 1;
  }
}
// It never makes the counted call. The statistic says that its super() meets a guard on new.target.
class Derived extends Base {
  duration = 0;
  constructor() {
    super();
    this.offset = Math.random();
  }
}
const routes = JSON.parse("{}");
routes.span = () => new Span();
routes.token = () => new Token();
routes.derived = () => new Derived();

const describe = made => [made.constructor.name, ...Object.entries(made).map(([key, value]) => key + ":" + typeof value)].join(" ");
for (const name of Object.keys(routes)) {
  let last;
  for (let i = 0; i < 2000; i++) last = routes[name]();
  console.log(describe(last), last.sum);
}

// Another new.target takes the general way.
function Other() {}
console.log(describe(Reflect.construct(routes.span().constructor, [], Other)));
