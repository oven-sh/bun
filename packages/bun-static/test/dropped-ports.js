// The arguments are a case, and when the engine starts.
const [name, when] = process.argv.slice(2);
const startEngine = () => require("node:vm").runInThisContext("/* bun:jsc */ 1");
const pass = (prepare = () => {}) =>
  new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = resolve;
    channel.port2.postMessage(0);
    prepare(channel);
  });
const later = f => void setTimeout(f, 300).unref();
const staysAlive = () => later(() => (console.log("alive"), process.exit()));
const cases = {
  async once() {
    await pass();
  },
  async often() {
    for (let n = 0; n < 2000; n++) await pass();
  },
  async beforeTimer() {
    await pass();
    await new Promise(resolve => setTimeout(resolve, 50));
  },
  async again() {
    await pass();
    process.once("beforeExit", () => void pass().then(() => console.log("again")));
  },
  async besideLive() {
    await pass(({ port1 }) => later(() => (console.log("closing"), port1.close())));
    await pass();
  },
  async sender() {
    await pass(({ port1, port2 }) => {
      port1.addEventListener("message", print);
      later(() => port2.postMessage("late"));
    });
  },
  async referenced() {
    await pass();
    (new MessageChannel().port1.ref(), staysAlive());
  },
  async unused() {
    await pass();
    const channel = new MessageChannel();
    ((channel.port1.onmessage = () => channel), staysAlive());
  },
  async both() {
    await pass(({ port2 }) => (port2.onmessage = print));
    staysAlive();
  },
};
const print = event => console.log(event.data);

if (when === "first") startEngine();
cases[name]().then(() => {
  if (when === "last") startEngine();
  console.log("done");
});
