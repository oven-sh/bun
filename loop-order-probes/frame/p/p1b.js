const { busy } = require('./pair'); const log = [];
setTimeout(() => log.push('timeout'), 1); setImmediate(() => log.push('immediate')); busy(5);
setTimeout(() => console.log(log.join(',')), 30);
