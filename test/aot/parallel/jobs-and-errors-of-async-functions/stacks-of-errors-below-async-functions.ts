const errors: Error[] = [];
const keep = (what: string) => {
  const error = new Error(what);
  errors.push(error);
  return error;
};

async function leaf(what: string) {
  await null;
  keep(what);
  await null;
  keep(what + " again");
}

async function nested(depth: number, what: string): Promise<void> {
  if (depth) await nested(depth - 1, what);
  else await leaf(what);
}

async function tried(what: string) {
  try {
    await leaf(what);
  } finally {
    await nested(2, what + " behind a finally");
  }
}

async function* steps(what: string) {
  yield 1;
  await leaf(what);
  yield 2;
}

async function iterates(what: string) {
  for await (const _ of steps(what)) keep(what + " in the loop");
}

async function* stars(what: string) {
  yield* steps(what);
}

const arrow = async (what: string) => {
  await leaf(what);
};

class Methods {
  async method(what: string) {
    await this.other(what);
  }
  async other(what: string) {
    await arrow(what);
  }
  static async fixed(what: string) {
    return await new Methods().method(what);
  }
}

async function caught(what: string) {
  try {
    await null;
    throw keep(what);
  } catch (error) {
    errors.push(error as Error);
    await leaf(what + " behind a catch");
  }
}

async function callsBack(what: string) {
  await null;
  [1].map(() => keep(what));
  JSON.stringify({ toJSON: () => keep(what + " in a getter").message });
}

async function captures(what: string) {
  await nestedCapture(what);
}
async function nestedCapture(what: string) {
  await null;
  const holder = {} as Error;
  Error.captureStackTrace(holder);
  errors.push(holder);
  keep(what);
}

for (const limit of [0, 1, 2, 3, 5, 10, 70, Infinity]) {
  Error.stackTraceLimit = limit;
  const name = "limit " + limit + " ";
  await leaf(name + "leaf");
  await nested(1, name + "nested 1");
  await nested(12, name + "nested 12");
  await nested(80, name + "nested 80");
  await tried(name + "tried");
  await iterates(name + "iterates");
  for await (const _ of stars(name + "stars"));
  await arrow(name + "arrow");
  await Methods.fixed(name + "methods");
  await caught(name + "caught");
  await callsBack(name + "calls back");
  await captures(name + "captures");
  await Promise.all([leaf(name + "all"), nested(2, name + "all nested")]);
  await Promise.race([nested(2, name + "race")]);
  await Promise.allSettled([nested(2, name + "settled")]);
  await nested(2, name + "then").then(() => keep(name + "in then"));
  const late = nested(3, name + "awaited later");
  await null;
  await late;
  nested(2, name + "not awaited");
  await new Promise(resolve => setTimeout(resolve, 1));
}
Bun.gc(true);
for (const error of errors) console.log(String(error.stack).replace(/\(.*[\\/]/g, "("));
