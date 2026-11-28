// entry script queues one immediate; a 30 ms timer keeps the loop alive
setImmediate(() => {});
setTimeout(() => {}, 30);
