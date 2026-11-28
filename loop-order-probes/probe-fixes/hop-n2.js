// I/O callback -> immediate A (writes to a loopback peer, optionally starts pool work) -> immediate B: has the peer seen the data?
const net = require('net'); const fs = require('fs');
const withTask = process.argv[2] === 'task';
let recv = false, serverSocket;
const server = net.createServer(s => { serverSocket = s; s.on('data', () => { recv = true; }); s.write('go'); });
server.listen(0, '127.0.0.1', () => {
  const client = net.connect(server.address().port, '127.0.0.1');
  client.once('data', () => {
    setImmediate(() => {
      client.write('x');
      if (withTask) fs.stat('.', () => { setImmediate(() => {}); });
      setImmediate(() => { console.log(recv ? 'B-after-recv' : 'B-BEFORE-recv'); client.destroy(); serverSocket.destroy(); server.close(); });
    });
  });
});
