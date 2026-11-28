// An immediate queues an immediate; a thread-pool callback (fs.stat) that finished meanwhile starts a connect.
const fs = require('fs'); const net = require('net'); const log = [];
const busy = ms => { const end = performance.now() + ms; while (performance.now() < end); };
const server = net.createServer(s => s.end());
server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  const trig = net.connect(port, '127.0.0.1', () => {
    setImmediate(() => {
      setImmediate(() => log.push('immediate'));
      fs.stat('.', () => {
        const c = net.connect(port, '127.0.0.1');
        c.on('connect', () => log.push('connect'));
        c.on('close', () => { console.log(log.join(',')); server.close(); trig.destroy(); });
        c.resume();
      });
      busy(+process.argv[2] || 0);
    });
  });
});
