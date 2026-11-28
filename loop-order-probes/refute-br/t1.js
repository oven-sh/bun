setTimeout(() => console.log('timeout'), 1);
setImmediate(() => console.log('immediate'));
console.log('main');
