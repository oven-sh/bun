const { spawn } = require('child_process'); const { busy } = require('./pair'); const log = [];
const c = spawn(process.execPath, ['-e', 'console.log(1)']);
c.stdout.once('data', () => { setTimeout(() => log.push('timeout'), 1); setImmediate(() => log.push('immediate')); busy(5); });
c.on('close', () => setTimeout(() => console.log(log.join(',')), 20));
