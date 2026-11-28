// parent: fork() inside a TIMER callback, spin until the child has sent, then add the
// 'message' listener in a setImmediate queued from that timer callback.
const { fork } = require('child_process');
if (process.argv[2] === 'child') {
  process.send('early');
  setTimeout(() => {}, 1500);
} else {
  const got = [];
  setTimeout(() => {
    const child = fork(__filename, ['child']);
    const end = performance.now() + 800; while (performance.now() < end);
    setImmediate(() => {
      child.on('message', m => got.push(m));
      setTimeout(() => { console.log(JSON.stringify(got)); child.kill(); }, 300);
    });
  }, 1);
}
