const { busy } = require('./pair'); const log = [];
setImmediate(() => { setTimeout(() => log.push('timeout'), 1); setImmediate(() => log.push('immediate2')); busy(5); });
setTimeout(() => console.log(log.join(',')), 50);
