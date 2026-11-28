// like ipc-child-a.js, but the listener is added one loop turn later (after the first poll on main)
process.send('ready');
setImmediate(() => setImmediate(() => {
  console.log('immediate2');
  process.on('message', m => { console.log('message:' + m); setTimeout(() => process.disconnect(), 5); });
}));
