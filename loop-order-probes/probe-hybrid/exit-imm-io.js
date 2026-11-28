// inside an I/O callback: same
const { spawn } = require('child_process'); const { pair } = require('/tmp/frame/p/pair');
pair((client, server, ss) => {
  const c = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  const end = performance.now() + (+process.env.SPIN || 800); while (performance.now() < end);
  const got = [];
  setImmediate(() => {
    c.on('exit', code => got.push('exit:' + code));
    setTimeout(() => { console.log(JSON.stringify(got)); client.destroy(); ss.destroy(); server.close(); }, 300);
  });
});
