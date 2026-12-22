const log = [];
const show = text => console.log(text);
const attempt = (name, work) => {
  log.length = 0;
  let said;
  try {
    said = JSON.stringify(work());
  } catch (error) {
    said = error.name + ": " + error.message;
  }
  show(name + " " + said + " " + log.join(","));
};
class Range {
  constructor(a, b) {
    this.a = a;
    this.b = b;
  }
  [Symbol.iterator]() {
    let i = this.a;
    const end = this.b;
    return { next: () => (i < end ? { value: i++, done: false } : { value: undefined, done: true }) };
  }
}
class Steps {
  constructor(i, end) {
    this.i = i;
    this.end = end;
  }
  next() {
    log.push("next");
    return this.i < this.end ? { value: this.i++, done: false } : { value: "end", done: true };
  }
  return() {
    log.push("return");
    return {};
  }
}
class Countable {
  constructor(n) {
    this.n = n;
  }
  [Symbol.iterator]() {
    log.push("open");
    return new Steps(0, this.n);
  }
}
class Itself {
  constructor(n) {
    this.n = n;
  }
  [Symbol.iterator]() {
    return this;
  }
  next() {
    return { value: this.n, done: this.n-- <= 0 };
  }
}
class Throws {
  constructor(at) {
    this.at = at;
  }
  [Symbol.iterator]() {
    let i = 0;
    const at = this.at;
    return {
      next() {
        if (i === at) throw new RangeError("at " + i);
        return { value: i++, done: false };
      },
      return() {
        log.push("closed");
        return {};
      },
    };
  }
}
class ThrowsOnOpen {
  constructor() {
    this.x = 1;
  }
  [Symbol.iterator]() {
    throw new Error("no");
  }
}
class AnswersNumber {
  constructor() {
    this.x = 1;
  }
  [Symbol.iterator]() {
    return 5;
  }
}
class NoNext {
  constructor() {
    this.x = 1;
  }
  [Symbol.iterator]() {
    return {};
  }
}
class StepsAreNumbers {
  constructor() {
    this.x = 1;
  }
  [Symbol.iterator]() {
    return {
      next() {
        return 5;
      },
    };
  }
}
class GettersInSteps {
  constructor(n) {
    this.n = n;
  }
  [Symbol.iterator]() {
    let left = this.n;
    return {
      next() {
        return {
          get done() {
            log.push("done");
            return left-- <= 0;
          },
          get value() {
            log.push("value");
            return left;
          },
        };
      },
    };
  }
}
class Grows {
  constructor() {
    this.list = [1, 2];
  }
  [Symbol.iterator]() {
    let i = 0;
    const list = this.list;
    return {
      next() {
        if (i < 4) list.push(i);
        return i < 4 ? { value: list[i++], done: 0 } : { done: 1 };
      },
    };
  }
}
class Nested {
  constructor(n) {
    this.n = n;
  }
  [Symbol.iterator]() {
    const inner = this.n > 0 ? [...new Nested(this.n - 1)] : [];
    let i = -1;
    const n = this.n;
    return {
      next() {
        i++;
        return i < inner.length
          ? { value: inner[i], done: false }
          : i === inner.length
            ? { value: n, done: false }
            : { done: true };
      },
    };
  }
}
class Makes {
  constructor(n) {
    this.n = n;
  }
  *[Symbol.iterator]() {
    for (let i = 0; i < this.n; i++) yield i;
  }
}
class StopsAnswering {
  constructor() {
    this.i = 0;
  }
  [Symbol.iterator]() {
    return this;
  }
  next() {
    if (this.i === 2) return undefined;
    this.i++;
    return { value: 1, done: false };
  }
}
class MayNotOpen {
  constructor(opens) {
    this.opens = opens;
  }
  [Symbol.iterator]() {
    return this.opens ? new Steps(0, 2) : null;
  }
}
class Holder {
  constructor() {
    this.rows = new Range(0, 3);
  }
  list() {
    return [...this.rows];
  }
}
const rangeUnless = absent => (absent ? undefined : new Range(0, 2));
const total = items => {
  let sum = 0;
  for (const item of items) sum += item;
  return sum;
};
const firstOver = (items, least) => {
  for (const item of items) if (item > least) return item;
  return -1;
};
function uses(make, name) {
  attempt(name + " spread", () => [...make()]);
  attempt(name + " between", () => [9, ...make(), 8, ...make()]);
  attempt(name + " call", () => Math.max(...make()));
  attempt(name + " from", () => Array.from(make()));
  attempt(name + " mapped", () => Array.from(make(), (x, i) => x + ":" + i));
  attempt(name + " mapper throws", () =>
    Array.from(make(), x => {
      if (x === 1) throw new Error("mapper");
      return x;
    }),
  );
  attempt(name + " rest", () => {
    const [a, b, ...rest] = make();
    return [a, b, rest];
  });
  attempt(name + " pair", () => {
    const [a, b = 7] = make();
    return [a, b];
  });
  attempt(name + " set", () => [...new Set(make())]);
  attempt(name + " set in turns", () => {
    let last;
    for (let turn = 0; turn < 2; turn++) last = new Set(make());
    return [...last].length;
  });
  attempt(name + " all", () => {
    Promise.all(make()).then(
      values => values,
      () => {},
    );
    return 1;
  });
  attempt(name + " total", () => total(make()));
  attempt(name + " first", () => firstOver(make(), 0));
}
for (let turn = 0; turn < 3; turn++) {
  attempt("range spread", () => [...new Range(1, 5)]);
  attempt("range mapped", () => Array.from(new Range(1, 5), x => x * 2));
  attempt("range total", () => total(new Range(1, 5)));
  attempt("range call", () => Math.max(...new Range(1, 5)));
  attempt("countable spread", () => [...new Countable(3)]);
  attempt("countable first", () => firstOver(new Countable(3), 0));
  attempt("itself spread", () => [...new Itself(3)]);
  attempt("itself twice", () => {
    const one = new Itself(3);
    return [...one, ...one];
  });
  attempt("throws spread", () => [...new Throws(2)]);
  attempt("throws from", () => Array.from(new Throws(2), x => x));
  attempt("open throws", () => [...new ThrowsOnOpen()]);
  attempt("number", () => [...new AnswersNumber()]);
  attempt("number from", () => Array.from(new AnswersNumber(), x => x));
  attempt("no next", () => [...new NoNext()]);
  attempt("no next from", () => Array.from(new NoNext(), x => x));
  attempt("numbers", () => [...new StepsAreNumbers()]);
  attempt("numbers total", () => total(new StepsAreNumbers()));
  attempt("getters", () => [...new GettersInSteps(2)]);
  attempt("grows", () => {
    const g = new Grows();
    return [[...g], g.list];
  });
  attempt("nested", () => [...new Nested(4)]);
  attempt("makes", () => [...new Makes(3), Math.max(...new Makes(4)), Array.from(new Makes(2), x => x + 1)]);
  attempt("holder", () => new Holder().list());
  attempt("set of steps that end in undefined", () => [...new Set(new StopsAnswering())]);
  attempt("set of what may not open", () => [...new Set(new MayNotOpen(turn === 1))]);
  attempt("set of what may be absent", () => [...new Set(rangeUnless(turn === 1))]);
  attempt("inner spreads", () => {
    const r = new Range(0, 2);
    return [...[...r, ...r], [...r]];
  });
}
uses(() => new Range(0, 3), "range");
uses(() => new Countable(3), "countable");
uses(() => new Itself(2), "itself");
uses(() => new Throws(1), "throws");
uses(() => new GettersInSteps(2), "getters");
uses(() => new AnswersNumber(), "number");
Range.prototype[Symbol.iterator] = function () {
  return [7][Symbol.iterator]();
};
attempt("replaced", () => [[...new Range(0, 3)], Array.from(new Range(0, 3), x => x), total(new Range(0, 3))]);
delete Range.prototype[Symbol.iterator];
attempt("deleted", () => [...new Range(0, 3)]);
attempt("deleted from", () => Array.from(new Range(0, 3), x => x));
attempt("deleted total", () => total(new Range(0, 3)));
Steps.prototype.next = () => ({ done: true });
attempt("next replaced", () => [...new Countable(3)]);
const own = new Range(0, 3);
own[Symbol.iterator] = () => [1, 2][Symbol.iterator]();
attempt("own", () => [...own]);
