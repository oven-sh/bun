import http from "node:http";
const make = () => new http.ServerResponse(new http.IncomingMessage(null));
const show = res =>
  res
    .getHeaderNames()
    .map(name => name + "=" + String(res.getHeader(name)))
    .join(" ");
const res = make();
res.setHeader("X-First", "1");
res.setHeader("X-Second", "2");
res.setHeader("X-Third", "3");
let first = true;
const odd = {
  toString() {
    if (first) {
      first = false;
      res.removeHeader("X-First");
      res.setHeader("X-Inner", "in");
    }
    return "again";
  },
};
res.setHeader("X-Third", odd);
console.log(show(res));
