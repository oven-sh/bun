// three client sockets destroyed in one I/O callback, plus an immediate and a 1 ms timer
const net = require('net'); const log = [];
const server = net.createServer(s => { s.on('error', () => {}); });
server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  const socks = [];
  let connected = 0;
  for (let i = 0; i < 3; i++) {
    const c = net.connect(port, '127.0.0.1', () => { if (++connected === 3) kick(); });
    c.on('close', () => log.push('close' + i));
    socks.push(c);
  }
  function kick() {
    // run inside an I/O callback: use a 4th connection's data event
    const trig = net.connect(port, '127.0.0.1');
    trig.on('connect', () => {
      setTimeout(() => { log.push('timeout'); }, 1);
      socks[0].destroy(); socks[1].destroy(); socks[2].destroy();
      setImmediate(() => log.push('immediate'));
      const end = performance.now() + 5; while (performance.now() < end);
      trig.destroy();
      setTimeout(() => { console.log(log.join(',')); server.close(); process.exit(0); }, 50);
    });
    trig.on('close', () => log.push('closeT'));
  }
});
