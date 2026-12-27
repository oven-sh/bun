import { inspect, types } from "node:util";

function show() {
  Object.defineProperty(arguments, 0, { get: () => console.log("read") });
  console.log(inspect(arguments), types.isArgumentsObject(arguments));
}
show(process.argv.length, "text");
