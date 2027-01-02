// A job of the engine changes objects that it only has copies of, between two events of one turn.
import { runInThisContext } from "node:vm";

const READ = "const { date, url, query, pattern, buffer } = state";
const CHANGE = "date.setTime(5), url.pathname = 'b', query.set('a', '2'), pattern.lastIndex = 3, buffer.transfer()";
const JOBS = {
  // The first one starts the engine.
  "after a call": `${READ}; print("call"); ${CHANGE}`,
  "alone": `${READ}; ${CHANGE}`,
  "before a call": `${READ}; ${CHANGE}; print("call")`,
  "after a job": `${READ}; await later(); ${CHANGE}`,
  "among many": `for (const date of state.dates) date.setTime(1); ${READ}; ${CHANGE}`,
  "after many": `[...state.dates]; ${READ}; print("call"); ${CHANGE}`,
  "many after a call": `const dates = [...state.dates]; print("call"); for (const date of dates) date.setTime(1)`,
  "many calls": `for (let n = 0; n < 1100; n++) state.date, state.nothing(); ${READ}; ${CHANGE}`,
  "many beyond its lists": `for (let n = 0; n < 70000; n++) state.dates[0], state.bytes; ${READ}; print("call"); ${CHANGE}`,
};

for (const [name, job] of Object.entries(JOBS))
  for (const isAwaited of [false, true]) {
    // What a job does to a copy that it has kept across a call only arrives at the end of the event.
    const isLate = /(print|later)\(.*;/.test(job);
    const state = {
      date: new Date(0),
      url: new URL("http://a/"),
      query: new URLSearchParams("a=1"),
      pattern: /a/g,
      buffer: new ArrayBuffer(8),
      bytes: new ArrayBuffer(8),
      nothing() {},
      dates: Array.from({ length: 100 }, () => new Date(0)),
    };
    const { date, url, query, pattern, buffer, dates } = state;
    const total = () => dates.reduce((sum, date) => sum + +date, 0);
    const print = when =>
      console.log(`${name}, ${when}: ${[+date, url, query, pattern.lastIndex, buffer.detached, total()]}`);
    const later = () => Promise.resolve("job").then(print);
    function callEngine() {
      const [other, bytes] = [new URL("http://c/"), new ArrayBuffer(8)];
      runInThisContext("(url, bytes) => (url.hash = 'd', bytes.transfer())")(other, bytes);
      console.log(other.href, bytes.detached);
      date.setTime(7);
    }
    const { port1, port2 } = new MessageChannel();
    await new Promise(resolve => {
      port1.onmessage = ({ data: isFirst }) => {
        if (!isFirst) return (print("next event"), (url.search = "q"), port1.close(), void setTimeout(resolve));
        const done = runInThisContext(`async (state, print, later) => { await 0; ${job} }`)(state, print, later);
        if (isAwaited) done.then(() => (isLate || print("awaited"), callEngine()));
      };
      (port2.postMessage(true), port2.postMessage(false));
    });
    print("next turn");
  }
