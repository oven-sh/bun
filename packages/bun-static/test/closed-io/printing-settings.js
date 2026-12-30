// Prints plain data beside a server, after whatever the argument says.
const data = { list: [1, "two", { deep: { deeper: {} } }], map: new Map([[1, new Set([2])]]), date: new Date(0) };
const print = () => (console.log("é", data), console.error(data, 1), console.warn([data.list]), console.info(data));
const custom = Symbol.for("nodejs.util.inspect.custom");
class Odd {
  get ["constructor"]() {
    return (console.log("called"), Object);
  }
}
const server = Bun.serve({ port: 0, fetch: () => new Response("") });
switch (process.argv[2]) {
  case "nested":
    console.log("before", { [custom]: () => (print(), "custom") }, "after");
    break;
  case "unusual":
    data.list.push(data);
    console.log({ constructor: Object }, { constructor: 1 }, Object.create(null));
    console.log({
      get constructor() {
        return (console.log("called"), Object);
      },
    });
    console.log(new Odd());
    console.log({ [Symbol.toStringTag]: "Tag" }, { url: new URLSearchParams("a=1") }, Object.assign([1], { a: 1 }));
}
print();
server.stop(true);
