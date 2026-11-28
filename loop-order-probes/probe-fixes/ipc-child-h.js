// same, but from an fs callback (a task in Bun)
require('fs').stat('.', () => {
  process.send('ready');
  setImmediate(() => { console.log('immediate'); process.on('message', m => { console.log('message:' + m); setTimeout(() => process.disconnect(), 5); }); });
});
