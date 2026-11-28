process.send('ready');
process.nextTick(() => process.on('message', m => { console.log('message:' + m); process.disconnect(); }));
setImmediate(() => console.log('immediate'));
