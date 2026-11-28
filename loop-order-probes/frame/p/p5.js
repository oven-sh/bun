const { busy } = require('./pair'); const log = [];
setTimeout(() => { setTimeout(() => log.push('timeout2'), 1); setImmediate(() => log.push('immediate')); busy(5); }, 1);
setTimeout(() => console.log(log.join(',')), 50);
