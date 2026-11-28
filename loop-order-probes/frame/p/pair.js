const net = require('net');
exports.busy = ms => { const end = performance.now() + ms; while (performance.now() < end); };
// onData runs inside the client's first 'data' I/O callback
exports.pair = onData => {
  let serverSocket;
  const server = net.createServer(s => { serverSocket = s; s.write('go'); });
  server.listen(0, '127.0.0.1', () => {
    const client = net.connect(server.address().port, '127.0.0.1');
    client.once('data', () => onData(client, server, serverSocket));
  });
};
exports.finish = (log, client, server, ss) => { console.log(log.join(',')); client && client.destroy(); ss && ss.destroy(); server && server.close(); };
