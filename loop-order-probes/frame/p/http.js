const http = require('http'); const { busy } = require('./pair'); const log = [];
const server = http.createServer((req, res) => { setTimeout(() => log.push('timeout'), 1); setImmediate(() => log.push('immediate')); busy(5); res.end('ok'); });
server.listen(0, () => http.get({ port: server.address().port, agent: false }, res => { res.resume(); res.on('end', () => setTimeout(() => { console.log(log.join(',')); server.close(); }, 20)); }));
