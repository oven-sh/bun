const { inspect } = require("node:util");
const form = new FormData();
form.append("a", "b");
for (const value of [new Response("a"), new Request("http://localhost/"), form]) console.log(inspect(value));
