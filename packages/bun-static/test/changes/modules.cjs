// What a module from the disk changes in the built-in modules.
const { writeSync } = require("node:fs");
const run = require(process.argv[2]);
const check = (code, look) => void writeSync(1, `${code}: ${(run(code), look())}\n`);
const [fs, path, EE, http] = [require("node:fs"), require("node:path"), require("node:events"), require("node:http")];
const [util, os, dns, net] = [require("node:util"), require("node:os"), require("node:dns"), require("node:net")];
check("process.env.BAR = 5", () => require("child_process").execSync("echo -n $BAR").toString());
check("process.stderr.write = () => 5", () => process.stderr.write(""));
check("require('fs').existsSync = () => 5", () => fs.existsSync("/"));
check("require('fs').extra = 5", () => fs.extra);
check("require('fs').promises.stat = () => 5", () => fs.promises.stat("/"));
check("require('path').extname = () => 5", () => path.extname("a.b"));
check("require('os').homedir = () => 5", () => os.homedir());
check("require('events').defaultMaxListeners = 5", () => EE.defaultMaxListeners);
check("require('events').prototype.extra = 5", () => new EE().extra);
check("require('http').extra = 5", () => http.extra);
check("require('http').validateHeaderName = () => 5", () => http.validateHeaderName("a"));
check("require('util').inspect.defaultOptions.depth = 0", () => util.inspect({ a: { b: 1 } }));
check("require('dns').setDefaultResultOrder('ipv6first')", () => dns.getDefaultResultOrder());
check("require('dns').setServers(['127.0.0.5'])", () => dns.getServers());
check("require('net').setDefaultAutoSelectFamily(false)", () => net.getDefaultAutoSelectFamily());
check("require('tls').DEFAULT_MIN_VERSION = 'TLSv1.3'", () => require("node:tls").DEFAULT_MIN_VERSION);
check("require('http').globalAgent.maxSockets = 5", () => http.globalAgent.maxSockets);
check("require('https').globalAgent.options.ca = 'five'", () => require("node:https").globalAgent.options.ca);
const { globalAgent } = http;
check("globalThis.first = require('http').globalAgent; require('http').globalAgent = {}", () => http.globalAgent);
check("require('http').globalAgent = first", () => http.globalAgent === globalAgent);
check("require('http').globalAgent = { mark: 5 }", () => http.globalAgent.mark);
check("{ const fs = require('fs'), { statSync } = fs; fs.statSync = () => statSync('/') }", () =>
  fs.statSync("none").isDirectory(),
);
