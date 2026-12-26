// As the package "global-agent" does, with an agent that has no options.
const http = require("node:http");
const https = require("node:https");
http.globalAgent = { protocol: "http:" };
https.globalAgent = { protocol: "https:" };
const run = require(process.argv[2]);
console.log(run("require('http').globalAgent") === http.globalAgent, run("require('https').globalAgent.protocol"));
