// inside a TIMER callback: spawn a child that exits at once, spin until it has exited, attach 'exit' in a setImmediate
const { spawn } = require('child_process');
setTimeout(() => {
  const c = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  const end = performance.now() + (+process.env.SPIN || 800); while (performance.now() < end);
  const got = [];
  setImmediate(() => {
    c.on('exit', code => got.push('exit:' + code));
    setTimeout(() => console.log(JSON.stringify(got)), 300);
  });
}, 1);
