const log = [];
setTimeout(() => log.push('timeout'), 0); setImmediate(() => log.push('immediate'));
setTimeout(() => console.log(log.join(',')), 30);
