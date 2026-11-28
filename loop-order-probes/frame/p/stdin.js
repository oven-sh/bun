const { busy } = require('./pair'); const log = [];
process.stdin.once('data', () => { setTimeout(() => log.push('timeout'), 1); setImmediate(() => log.push('immediate')); busy(5);
  setTimeout(() => { console.log(log.join(',')); process.stdin.pause(); }, 20); });
