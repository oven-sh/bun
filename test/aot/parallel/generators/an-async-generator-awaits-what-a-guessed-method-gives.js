// Each generator is also handed a value that nobody knows, so its method is guessed at.
class A {
  n = 5;
  async parsed(x) {
    return JSON.parse(x);
  }
  async thrown(x) {
    throw new Error(x);
  }
  async made(x) {
    return { x };
  }
  async ofThis(x) {
    return this.n + x;
  }
  async suspended(x) {
    await null;
    return x;
  }
  plain(x) {
    return Promise.resolve(x);
  }
}

async function* once(o) {
  yield o.parsed("1");
}
async function* oftenAndSent(o) {
  const sent = yield o.made("2");
  yield o.ofThis(sent);
  yield o["suspended"]("3");
}
async function* inLoop(o) {
  for (const x of ["4", "5"]) yield o.parsed(x);
  return o.parsed("6");
}
async function* caught(o) {
  try {
    yield o.parsed("7");
    yield o.thrown("8");
  } catch (error) {
    yield error.message;
  } finally {
    yield o.plain("9");
  }
}
async function* nested(o) {
  yield o.parsed(await o.parsed('"10"'));
  yield o.thrown("11");
}

for (const generator of [once, oftenAndSent, inLoop, caught, nested]) {
  const steps = generator(new A());
  for (let step = 0; step < 5; step++) {
    try {
      console.log(generator.name, await steps.next(step));
    } catch (error) {
      console.log(generator.name, error.message);
    }
  }
  try {
    for await (const value of generator(new A())) console.log(value);
  } catch (error) {
    console.log(error.message);
  }
  if (process.argv[9]) generator(JSON.parse(process.argv[9]));
}
