// top level: spawn a child that exits at once, spin until it has exited, then attach 'exit' in the first setImmediate
const { spawn } = require('child_process');
const c = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
const end = performance.now() + (+process.env.SPIN || 800); while (performance.now() < end);
const got = [];
setImmediate(() => {
  c.on('exit', code => got.push('exit:' + code));
  c.on('close', code => got.push('close:' + code));
  setTimeout(() => console.log(JSON.stringify(got)), 300);
});
