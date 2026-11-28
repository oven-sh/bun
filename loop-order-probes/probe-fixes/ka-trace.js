const http = require('http'); const { Agent } = require('_http_agent');
const busy = ms => { const end = performance.now() + ms; while (performance.now() < end); };
const agent = new Agent({ keepAlive: true, keepAliveMsecs: 1000, maxSockets: 5, maxFreeSockets: 5 });
const log = [];
let tracing = false;
const origSI = globalThis.setImmediate;
globalThis.setImmediate = function (fn, ...a) {
  if (tracing) log.push('setImmediate(' + (fn.name || 'anon') + ') from ' + new Error().stack.split('\n').slice(2, 7).map(s => s.trim().replace(/\(.*[\/\\]/, '(')).join(' < '));
  return origSI(function (...b) { if (tracing) log.push('RUN immediate ' + (fn.name || 'anon')); return fn.apply(this, b); }, ...a);
};
const server = http.createServer((req, res) => { res.destroy(); });
server.listen(0, () => {
  const name = `localhost:${server.address().port}:`;
  const req = http.get({ host: 'localhost', port: server.address().port, agent, path: '/error' }, () => {});
  req.on('socket', s => { tracing = true; s.on('close', () => log.push('socket close; agent.sockets=' + (agent.sockets[name] ? agent.sockets[name].length : 'undefined'))); s.on('end', () => log.push('socket end')); });
  req.on('error', err => {
    log.push('req error: ' + err.message + ' stack: ' + new Error().stack.split('\n').slice(2, 9).map(s => s.trim().replace(/\(.*[\/\\]/, '(')).join(' < '));
    setTimeout(() => {
      log.push('1ms timer; agent.sockets=' + (agent.sockets[name] ? agent.sockets[name].length : 'undefined'));
      tracing = false;
      console.log(log.join('\n'));
      server.close();
    }, 1);
    if (process.env.BUSY) busy(5);
  });
});
