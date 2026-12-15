// Callbacks of the host that the analysis follows on a thread. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import { analyze, expectAsListed, isExact, lose, passed } from "./harness/sharing";
import { describe, test } from "./supported";

// The main thread keeps changing an object that the analysis has lost, which untracked code on a thread would make shared.
const besideMain = (head: string, body: string) => `${lose}
  ${head}
  const config = lose({ list: [] });
  const threads = [0, 1].map(() => new Thread(async () => {
    const own = [];
    ${body}
  }).asyncJoin());
  process.nextTick(() => config.list.push(1));
  console.log((await Promise.all(threads)).every(result => result === true));`;

const withLog = (head: string, body: string) =>
  besideMain(
    `const log = [];
    const note = () => log.push(1); // shared
    ${head}`,
    `${body}
    return log.length > 0; // shared`,
  );

const missesNothing = { missed: [], run: passed };

function testCallbacks(api: string, later: string) {
  const head = `const later = ${later};`;

  test("shares only what is listed", async () => {
    const body = `return await new Promise(done => later(list => done(list.push({}) === 1), own));`;
    await expectAsListed(api, besideMain(head, body));
  });

  test.each([
    ["the callback", `await new Promise(done => later(() => done(note())));`],
    ["its argument", `await new Promise(done => later(call => done(call()), note));`],
    ["a thread that it starts", `await new Promise(done => later(() => done(new Thread(note).join())));`],
  ])("follows %s", async (name, body) => {
    await expectAsListed(`${api}: ${name}`, withLog(head, body), { ...missesNothing, untracked: [] });
  });

  test("a join waits for the callback, and hands over what that has used", async () => {
    const program = `${head}
      const list = new Thread(() => {
        const list = [];
        later(given => given.push(1), list);
        return list;
      }).join();
      console.log(list.push(0) === 2);`;
    await expectAsListed(`${api}: a join`, program);
  });

  test("the main thread goes on where the callback settles its promise", async () => {
    const program = `${head}
      const list = [];
      const { promise, resolve } = Promise.withResolvers();
      (async () => {
        await promise;
        list.push(1); // shared
      })();
      new Thread(() => later(resolve));
      console.log(list.push(0) > 0); // shared`;
    expect(await analyze(program)).toMatchObject(missesNothing);
  });

  test("a listener gets what the callback throws", async () => {
    const listens = `${head} for (const event of ["uncaughtException", "unhandledRejection"]) process.on(event, call => call());`;
    const body = `await new Promise(done => later(() => { throw () => done(note()); }));`;
    expect(await analyze(withLog(listens, body))).toMatchObject(missesNothing);
  });
}

describe.concurrent("setTimeout", () => {
  testCallbacks("setTimeout", `(callback, value) => void setTimeout(callback, Math.random() + 1, value)`);

  test("the main thread prints the warning of a delay", async () => {
    const stderr = expect.stringContaining("TimeoutOverflowWarning");
    const program = `console.log(new Thread(() => !clearTimeout(setTimeout(() => {}, 2 ** 40))).join());`;
    expect(await analyze(program)).toEqual({ ...isExact, run: { ...passed, stderr } });
  });

  test("a listener gets that warning on the thread of the timer", async () => {
    const head = `const main = Thread.current;
      process.removeAllListeners("warning").on("warning", () => Thread.current !== main && note());`;
    const body = `await new Promise(done => setTimeout(done, 2 ** 40));`;
    expect(await analyze(withLog(head, body))).toMatchObject(missesNothing);
  });

  test.each([
    ["converts the delay", `await new Promise(done => setTimeout(done, { valueOf: note }));`],
    ["is given another callback", `await new Promise(done => (setTimeout(() => {})._onTimeout = () => done(note())));`],
    ["is the receiver", `await new Promise(done => (setTimeout(function () { done(this.call()); }).call = note));`],
  ])("a timer that %s", async (_, body) => {
    expect(await analyze(withLog("", body))).toMatchObject(missesNothing);
  });

  test("a timer without a reference ends with its thread, and the next one does not run it", async () => {
    const program = `
      const list = new Thread(() => {
        const list = [];
        setInterval(() => list.push(1), 1).unref();
        return list;
      }).join();
      const { length } = list;
      for (let i = 0; i < 4; i++) new Thread(() => Bun.sleep(3)).join(); // shared
      console.log(list.push(0) === length + 1);`;
    expect(await analyze(program)).toEqual(isExact);
  });

  test.each([
    ["its callback", `setTimeout(change, 1).unref();`, { untracked: [] }],
    ["its argument", `const timer = setTimeout(call => call(), 1, change); timer.unref.call(timer);`, {}],
    ["what awaits it", `(async () => (await new Promise(done => setTimeout(done, 1).unref()), change()))();`, {}],
    ["process.unref()", `process.unref(setTimeout(change, 1));`, {}],
  ])("a join does not hand over what a timeout without a reference uses: %s", async (_, start, more) => {
    const program = `
      const list = new Thread(() => {
        const list = [];
        const change = () => list.push(1); // shared
        ${start}
        return list;
      }).join();
      for (let i = 0; i < 2000 && !list.includes(1); i++) await Bun.sleep(5); // shared
      console.log(list.push(0) === 2); // shared`;
    expect(await analyze(program)).toMatchObject({ ...missesNothing, ...more });
  });

  test("a join does not hand over what a timer in the result uses", async () => {
    const program = `
      const [list, timer] = new Thread(() => {
        const list = [];
        return [list, setTimeout(() => list.push(1), 1)]; // shared
      }).join();
      new Thread(() => { try { timer.refresh(); } catch {} });
      console.log(list.push(0) > 0); // shared`;
    expect(await analyze(program)).toMatchObject(missesNothing);
  });
});

describe.concurrent("setInterval", () => {
  testCallbacks(
    "setInterval",
    `(callback, value) => { const timer = setInterval(() => (clearInterval(timer), callback(value)), 1); }`,
  );

  test("a turn runs beside the thread that the last one has started", async () => {
    const program = `console.log(await new Thread(() => new Promise(done => {
      const list = [];
      let turns = 0;
      const timer = setInterval(() => {
        list.push(1); // shared
        new Thread(() => list.length); // shared
        if (++turns === 3) clearInterval(timer), done(true);
      }, 1);
    })).asyncJoin());`;
    expect(await analyze(program)).toMatchObject(missesNothing);
  });
});

describe.concurrent("process.nextTick", () => {
  testCallbacks("process.nextTick", `(callback, value) => process.nextTick(callback, value)`);

  test("many ticks, with many arguments or without a function", async () => {
    const body = `for (let i = 0; i < 10000; i++) process.nextTick((a, b, c, d, list) => list.push(i), 1, 2, 3, 4, own);
      await new Promise(done => process.nextTick(done));
      try { process.nextTick(1); } catch { return own.length === 10000; }`;
    await expectAsListed("process.nextTick: many", besideMain("", body));
  });

  test.each([
    ["a hook", `import { createHook } from "node:async_hooks"; createHook({ init: note }).enable();`, `() => {}`],
    ["a replacement", `process.nextTick = note;`, `() => {}`],
    ["what is described in an error", ``, `{ get constructor() { note(); } }`],
  ])("follows %s", async (_, head, callback) => {
    expect(await analyze(withLog(head, `try { process.nextTick(${callback}); } catch {}`))).toMatchObject(
      missesNothing,
    );
  });
});

describe.concurrent("fetch", () => {
  const serves = `const server = Bun.serve({ port: 0, fetch: async request => new Response(await request.text()) });
    server.unref();
    const url = "http://localhost:" + server.port;`;

  testCallbacks(
    "fetch",
    `(callback, value) => void fetch("data:,a").then(response => response.text()).then(() => callback(value))`,
  );

  test("shares only what is listed of a request and its response", async () => {
    const body = `const response = await fetch(url, { method: "POST", headers: { a: "b" }, body: '{"list":[]}' });
      own.push(response.status, response.url, response.headers.get("date"));
      await fetch("none:").catch(error => own.push(error.code)); // either
      return (await response.json()).list.push(own) === 1;`;
    await expectAsListed("fetch: a request", besideMain(serves, body));
  });

  test.each([
    ["a getter of an option", `await fetch(url, { get method() { note(); } });`],
    ["an inherited getter", `await fetch(url, Object.create({ get method() { note(); } }));`],
    ["the conversion of a header", `await fetch(url, { headers: [["a", { toString: note }]] });`],
    [
      "a body that is generated",
      `await fetch(url, { method: "POST", body: (async function* () { yield "" + note(); })() });`,
    ],
    ["a body that is a stream", `await new Response(new ReadableStream({ pull: it => it.close(note()) })).text();`],
    [
      "what is kept on the headers",
      `const it = await fetch(url); it.headers.kept = log; note();
      const { kept } = it.headers;
      kept.push(1); // shared`,
    ],
    ["the reason of a signal", `await fetch(url, { signal: AbortSignal.abort(note) }).catch(call => call());`],
  ])("follows %s", async (_, body) => {
    expect(await analyze(withLog(serves, body))).toMatchObject(missesNothing);
  });

  test("follows a subscriber of a channel", async () => {
    const head = `${serves} import { subscribe } from "node:diagnostics_channel"; subscribe("undici:request:create", note);`;
    expect(await analyze(withLog(head, `await fetch(url);`))).toMatchObject(missesNothing);
  });

  test.each([
    ["parsed data", `await (await fetch('data:,{"cause":{}}')).json()`],
    ["an error", `await fetch("none:").catch(error => error)`],
  ])("follows what %s leads to", async (_, make) => {
    const body = `const made = ${make};
      const change = ({ cause }) => {
        if (cause) cause.count = 1; // shared
      };
      const other = new Thread(change, made);
      change(made);
      return !other.join();`;
    expect(await analyze(besideMain("", body))).toMatchObject(missesNothing);
  });

  test("options that another thread changes are shared", async () => {
    const body = `options.headers["a" + own.length] = "b"; // shared
      return (await fetch(url, options)).ok; // shared`;
    expect(await analyze(besideMain(`${serves} const options = { headers: {} };`, body))).toMatchObject(missesNothing);
  });

  test("a thread does not end before a body that it reads", async () => {
    const program = `
      async function* slowly() { yield "a"; await Bun.sleep(50); yield "b"; }
      using server = Bun.serve({ port: 0, fetch: () => new Response(slowly()) });
      const list = await new Thread(url => {
        const list = [];
        fetch(url).then(response => void response.text().then(text => list.push(text)));
        return list;
      }, "http://localhost:" + server.port).asyncJoin();
      console.log(list[0] === "ab");`;
    await expectAsListed("fetch: a slow body", program);
  });

  test("a thread that reads the response of another stays where it is", async () => {
    const body = `const response = await fetch(url, { method: "POST", body: "a".repeat(1e6) });
      return await new Thread(async () => {
        const self = Thread.current;
        return (await response.text()).length === 1e6 && self === Thread.current;
      }).asyncJoin();`;
    expect(await analyze(besideMain(serves, body))).toMatchObject(missesNothing);
  });
});
