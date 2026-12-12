// Todo: "undefined" | "object": the event comes from the signal, so that node:events alone does not keep Event
const { addAbortListener } = require("node:events");
addAbortListener({ aborted: true }, event => console.log(typeof event));
