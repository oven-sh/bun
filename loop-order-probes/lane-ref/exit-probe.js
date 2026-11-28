const cp = require('child_process'); const log = [];
const c = cp.spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
c.on('exit', () => {
  setTimeout(() => log.push('timeout'), 1);
  setImmediate(() => log.push('immediate'));
  const end = performance.now() + 5; while (performance.now() < end);
  setTimeout(() => { console.log(log.join(',')); }, 20);
});
