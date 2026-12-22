import http from "node:http";
const store = Object.getOwnPropertyDescriptor(http.OutgoingMessage.prototype, "headers").set;
const show = res =>
  res
    .getHeaderNames()
    .map(name => name + "=" + String(res.getHeader(name)))
    .join(" ");
const res = new http.ServerResponse(new http.IncomingMessage(null));
res.setHeader("X-Old", "old");
res.setHeader("X-Older", "older");
store.call(res, { "X-A": "1", "X-B": 2 });
console.log(show(res), res.hasHeader("x-old"));
res.setHeader("X-Late", "late");
console.log(show(res));
