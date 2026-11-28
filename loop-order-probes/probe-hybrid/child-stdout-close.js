// child stdout: 'end' handler queues an immediate and a 1 ms timer, spins; where do stdout 'close' and the child's 'close' land?
const { spawn } = require('child_process'); const log = [];
const c = spawn(process.execPath, ['-e', 'process.stdout.write("x")'], { stdio: ['ignore', 'pipe', 'ignore'] });
c.stdout.resume();
c.stdout.on('end', () => {
  log.push('end');
  setTimeout(() => log.push('timeout'), 1);
  setImmediate(() => log.push('immediate'));
  const end = performance.now() + 5; while (performance.now() < end);
});
c.stdout.on('close', () => log.push('stdout-close'));
c.on('close', () => { log.push('child-close'); setTimeout(() => console.log(log.join(',')), 30); });
