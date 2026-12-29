// A script times out while an object moves to the engine.
import vm from "node:vm";
import { attempt } from "./room.mjs";

const same = vm.runInThisContext("/* bun:jsc */ x => x");
let changes = 0;
function hasHeaders(message, headers) {
  headers.set("change", ++changes);
  return same(message).headers === same(headers) && +message.headers.get("change") === changes;
}
const cases = {
  headers() {
    const headers = new Headers({ a: "b" });
    return () => same(headers) === headers && headers.get("a") === "b";
  },
  response() {
    const response = new Response("text", { headers: { a: "b" } });
    const { headers } = response;
    return () => hasHeaders(response, headers) && headers.get("a") === "b";
  },
  request() {
    const request = new Request("http://localhost/", { method: "POST", body: "text" });
    const { body, headers } = request;
    return () => hasHeaders(request, headers) && request.body === same(body);
  },
  form() {
    const form = new FormData();
    form.append("a", "b");
    return () => same(form).get("a") === "b";
  },
};
const script = new vm.Script("for (;;) step()");
for (const [name, make] of Object.entries(cases))
  attempt(name, () => {
    let isRight = make();
    globalThis.step = () => (isRight = make())();
    for (let n = 0; n < 200; n++)
      try {
        script.runInThisContext({ timeout: 1 });
      } catch {
        if (!isRight()) return false;
      }
    return true;
  });

// The move calls the script's function.
attempt("endless", () => {
  globalThis.step = () => cases.form()();
  globalThis.form = new FormData();
  vm.runInThisContext("Object.getPrototypeOf(form).append = () => { for (;;); }; for (;;) step()", { timeout: 100 });
});
