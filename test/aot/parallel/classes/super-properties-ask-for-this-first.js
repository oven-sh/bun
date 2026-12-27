const events = [];
const key = name => {
  events.push("key");
  return name;
};
const value = result => {
  events.push("value");
  return result;
};

class Parent {
  method() {
    return 1;
  }
}

const bodies = {
  store: class extends Parent {
    constructor() {
      super[key("x")] = value(1);
      super();
    }
  },
  "store by name": class extends Parent {
    constructor() {
      super.x = value(1);
      super();
    }
  },
  "compound store": class extends Parent {
    constructor() {
      super[key("x")] += value(1);
      super();
    }
  },
  "logical store": class extends Parent {
    constructor() {
      super[key("x")] ??= value(1);
      super();
    }
  },
  increment: class extends Parent {
    constructor() {
      super[key("x")]++;
      super();
    }
  },
  delete: class extends Parent {
    constructor() {
      delete super[key("x")];
      super();
    }
  },
  "for-of": class extends Parent {
    constructor() {
      for (super[key("x")] of [1]);
      super();
    }
  },
  "list pattern": class extends Parent {
    constructor() {
      [super[key("x")]] = [value(1)];
      super();
    }
  },
  "object pattern": class extends Parent {
    constructor() {
      ({ a: super[key("x")] } = { a: value(1) });
      super();
    }
  },
  "in an arrow function": class extends Parent {
    constructor() {
      (() => (super[key("x")] = value(1)))();
      super();
    }
  },
  "super() as the value": class extends Parent {
    constructor() {
      super.x = super();
    }
  },
  read: class extends Parent {
    constructor() {
      super[key("method")];
      super();
    }
  },
  call: class extends Parent {
    constructor() {
      super[key("method")](value(1));
      super();
    }
  },
};

const evaluated = { "list pattern": "value", "object pattern": "value" };
for (const name in bodies) {
  events.length = 0;
  let error = "nothing";
  try {
    new bodies[name]();
  } catch (thrown) {
    error = thrown.name;
  }
  const line = `${error} behind [${events}]`;
  const expected = `ReferenceError behind [${evaluated[name] ?? ""}]`;
  console.log(name, line);
  if (line !== expected) throw new Error(`${name}: ${line}, expected ${expected}`);
}

class Child extends Parent {
  constructor() {
    super();
    super.x = 1;
    super[key("y")] = 2;
    (() => (super.x = 3))();
    try {
      delete super.x;
    } catch (thrown) {
      console.log(thrown.name);
    }
  }
}
const child = new Child();
console.log(child.x, child.y, child.method());
