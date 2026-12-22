// A tracing channel says whether one of its five channels has subscribers, whoever subscribes and however.
import dc, { channel, tracingChannel } from "node:diagnostics_channel";

const names = ["start", "end", "asyncStart", "asyncEnd", "error"];
const listener = () => {};
let log = "";
const ask = traced => {
  let said = 0;
  for (let i = 0; i < 50; i++) said += traced.hasSubscribers ? 1 : 0;
  log += said === 50 ? "1" : said === 0 ? "0" : "?";
};
const say = text => {
  console.log(text, log);
  log = "";
};

const traced = tracingChannel("traced");
ask(traced);
for (const name of names) {
  traced[name].subscribe(listener);
  ask(traced);
  traced[name].unsubscribe(listener);
  ask(traced);
  dc.subscribe(`tracing:traced:${name}`, listener);
  ask(traced);
  ask(tracingChannel("other"));
  dc.unsubscribe(`tracing:traced:${name}`, listener);
  ask(traced);
}
say("one by one");

traced.subscribe({ start: listener, error: listener });
ask(traced);
traced.unsubscribe({ start: listener });
ask(traced);
traced.unsubscribe({ error: listener });
ask(traced);
say("several");

const store = new (await import("node:async_hooks")).AsyncLocalStorage();
traced.start.bindStore(store);
ask(traced);
traced.start.unbindStore(store);
ask(traced);
say("a store");

const own = tracingChannel({
  start: channel("own:start"),
  end: channel("own:end"),
  asyncStart: channel("own:asyncStart"),
  asyncEnd: channel("own:asyncEnd"),
  error: channel("own:error"),
});
ask(own);
channel("own:end").subscribe(listener);
ask(own);
channel("own:end").unsubscribe(listener);
ask(own);
Object.defineProperty(channel("own:asyncEnd"), "hasSubscribers", { configurable: true, value: true });
ask(own);
delete channel("own:asyncEnd").hasSubscribers;
ask(own);
say("channels of its own");

const prototype = Object.getPrototypeOf(channel("own:start"));
const described = Object.getOwnPropertyDescriptor(prototype, "hasSubscribers");
Object.defineProperty(prototype, "hasSubscribers", { configurable: true, get: () => true });
ask(own);
Object.defineProperty(prototype, "hasSubscribers", described);
ask(own);
own.start.subscribe(listener);
ask(own);
say("the getter replaced");

let calls = 0;
const heard = tracingChannel("heard");
heard.traceSync(() => calls++);
heard.subscribe({ start: () => (calls += 10), end: () => (calls += 100), error: () => (calls += 1000) });
heard.traceSync(() => calls++);
try {
  heard.traceSync(() => {
    throw new Error("thrown");
  });
} catch (error) {
  console.log(error.message, calls);
}
