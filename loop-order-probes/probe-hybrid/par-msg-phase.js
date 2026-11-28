const { fork } = require('child_process');
if (process.argv[2] === 'child') { process.send('hi'); setTimeout(() => {}, 300); }
else {
  const log = []; const child = fork(__filename, ['child']);
  child.on('message', () => {
    setTimeout(() => { log.push('timeout'); }, 1);
    setImmediate(() => log.push('immediate'));
    const end = performance.now() + 5; while (performance.now() < end);
    setTimeout(() => { console.log(log.join(',')); child.kill(); }, 50);
  });
}
