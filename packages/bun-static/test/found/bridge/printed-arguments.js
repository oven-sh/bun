import { format, inspect } from "node:util";

function show() {
  for (const first of ["changed", "again"]) {
    console.log(inspect(arguments), format("%O", [arguments]));
    console.log(arguments, { inner: arguments });
    if (arguments.length) arguments[0] = first;
  }
}
show();
show(1, process.argv.length);
show({ a: [1] }, "text", undefined);
