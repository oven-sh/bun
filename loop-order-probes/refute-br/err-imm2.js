// Same as err-imm.js, with markers appended (synchronously) to $PORT_LOG so they interleave with the gdb log.
const net = require('net');
const fs = require('fs');
const L = m => { if (process.env.PORT_LOG) fs.appendFileSync(process.env.PORT_LOG, '  JS: ' + m + '\n'); else console.log(m); };
const srv = net.createServer();
srv.listen(0, '127.0.0.1', () => {
  const port = srv.address().port;
  srv.close(() => {
    L('server closed; arming 1 ms timer');
    setTimeout(() => {
      L('timer: net.connect + setImmediate(attach error listener)');
      const s = net.connect(port, '127.0.0.1');
      setImmediate(() => {
        L('immediate: attaching error listener');
        s.on('error', e => { L('handled ' + e.code); console.log('handled ' + e.code); });
      });
    }, 1);
  });
});
process.on('uncaughtExceptionMonitor', e => L('UNCAUGHT ' + e.code));
process.on('exit', c => { L('exit ' + c); console.log('exit ' + c); });
