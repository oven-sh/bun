const lines: string[] = [];
const show = (what: string, error: any) => {
  const stack = String(error?.stack).replace(/\(.*[\\/]/g, "(").replace(/at \S*[\\/]/g, "at ");
  lines.push(`== ${what}`, stack, Object.keys(error).join(), JSON.stringify(Object.getOwnPropertyDescriptor(error, "stack"))?.length > 0 ? "own" : "none");
};

class Direct extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Direct";
    Error.captureStackTrace(this, Direct);
  }
}
class OfConstructor extends Error {
  constructor(message: string) {
    super(message);
    Error.captureStackTrace(this, this.constructor);
    this.name = this.constructor.name;
  }
}
class Below extends OfConstructor {
  constructor(message: string) {
    super(message + " below");
  }
}
class Implicit extends OfConstructor {}
class OfTarget extends Error {
  constructor(message: string) {
    super(message);
    Error.captureStackTrace?.(this, new.target);
  }
}
class Inner extends OfTarget {}
class Without extends Error {
  constructor(message: string) {
    super(message);
    Error.captureStackTrace(this);
  }
}
class InMethod extends Error {
  constructor(message: string) {
    super(message);
    this.capture();
  }
  capture() {
    Error.captureStackTrace(this, this.capture);
  }
}
class SameName extends Error {
  constructor(message: string) {
    super(message);
    function SameNameHelper(error: Error) {
      Error.captureStackTrace(error, SameName);
    }
    SameNameHelper(this);
  }
}
class ReadFirst extends Error {
  constructor(message: string) {
    super(message);
    void this.stack;
    Error.captureStackTrace(this, ReadFirst);
  }
}
class Twice extends Error {
  constructor(message: string) {
    super(message);
    Error.captureStackTrace(this, Twice);
    Error.captureStackTrace(this, Twice);
  }
}
class Late extends Error {
  constructor(message: string) {
    super(message);
    Error.captureStackTrace(this, Late);
    this.message = message + " changed";
    this.name = "Renamed";
  }
}
function Old(this: any, message: string) {
  this.message = message;
  Error.captureStackTrace(this, Old);
}
Old.prototype = Object.create(Error.prototype);
function helper(message: string) {
  const error = new Error(message);
  Error.captureStackTrace(error, helper);
  return error;
}
function tail(error: Error) {
  return Error.captureStackTrace(error, tail);
}
function inTail(message: string) {
  const error = new Error(message);
  tail(error);
  return error;
}
function notThere() {}
function elsewhere(message: string) {
  const error = new Error(message);
  Error.captureStackTrace(error, notThere);
  return error;
}
const makers: [string, (m: string) => any][] = [
  ["direct", m => new Direct(m)],
  ["of constructor", m => new OfConstructor(m)],
  ["below", m => new Below(m)],
  ["implicit", m => new Implicit(m)],
  ["of target", m => new OfTarget(m)],
  ["of target below", m => new Inner(m)],
  ["without", m => new Without(m)],
  ["in method", m => new InMethod(m)],
  ["same name", m => new SameName(m)],
  ["read first", m => new ReadFirst(m)],
  ["twice", m => new Twice(m)],
  ["late", m => new Late(m)],
  ["old", m => new (Old as any)(m)],
  ["helper", helper],
  ["in tail", inTail],
  ["elsewhere", elsewhere],
];
function deep(depth: number, make: (m: string) => any, what: string): any {
  if (!depth) return make(what);
  const error = deep(depth - 1, make, what);
  return error;
}
async function awaited(depth: number, make: (m: string) => any, what: string): Promise<any> {
  if (depth) return await awaited(depth - 1, make, what);
  await null;
  const error = deep(1, make, what);
  return error;
}
async function inJob(make: (m: string) => any, what: string) {
  await null;
  return make(what);
}
for (const limit of [0, 1, 2, 5, 10, 30, Infinity]) {
  Error.stackTraceLimit = limit;
  for (const [name, make] of makers) {
    for (const depth of [0, 1, 4, 9, 10, 12, 40]) show(`${name} ${limit} ${depth}`, deep(depth, make, "m"));
    show(`${name} ${limit} awaited`, await awaited(3, make, "m"));
    show(`${name} ${limit} awaited deep`, await awaited(14, make, "m"));
    show(`${name} ${limit} in a job`, await inJob(make, "m"));
    show(`${name} ${limit} in all`, (await Promise.all([inJob(make, "m"), awaited(1, make, "n")]))[1]);
    show(`${name} ${limit} in a callback`, [1].map(() => make("m"))[0]);
    let sorted: any;
    [2, 1].sort(() => ((sorted = make("m")), 0));
    show(`${name} ${limit} in a comparison`, sorted);
    try {
      throw make("m");
    } catch (error) {
      show(`${name} ${limit} thrown`, error);
    }
    const kept = deep(3, make, "kept");
    Bun.gc(true);
    show(`${name} ${limit} kept`, kept);
  }
}
Error.prepareStackTrace = (error, sites) => error + " " + sites.map(site => site.getFunctionName() + ":" + site.getLineNumber()).join(" < ");
for (const [name, make] of makers) show(`${name} prepared`, deep(2, make, "m"));
console.log(lines.join("\n"));
