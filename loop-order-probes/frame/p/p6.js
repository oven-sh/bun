const { busy } = require('./pair'); const fs = require('fs'); const log = [];
fs.stat('.', () => { setTimeout(() => log.push('timeout'), 1); setImmediate(() => log.push('immediate')); busy(5); });
setTimeout(() => console.log(log.join(',')), 50);
