const http = require('http'); const { busy } = require('./pair'); const log = [];
const server = http.createServer((req, res) => res.end('ok'));
server.listen(0, () => fetch('http://127.0.0.1:' + server.address().port).then(r => { setTimeout(() => log.push('timeout'), 1); setImmediate(() => log.push('immediate')); busy(5);
  return r.text(); }).then(() => setTimeout(() => { console.log(log.join(',')); server.close(); }, 20)));
