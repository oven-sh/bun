// A timer callback starts a connect that fails and attaches the 'error' listener in a setImmediate.
const net = require('net');
const srv = net.createServer();
srv.listen(0, '127.0.0.1', () => {
  const port = srv.address().port;
  srv.close(() => {
    setTimeout(() => {
      const s = net.connect(port, '127.0.0.1');
      setImmediate(() => {
        s.on('error', e => console.log('handled ' + e.code));
      });
    }, 1);
  });
});
process.on('exit', c => console.log('exit ' + c));
