// the channel is first used from a timer; the 'message' listener is added in an immediate queued there
setTimeout(() => {
  process.send('ready');
  setImmediate(() => { console.log('immediate'); process.on('message', m => { console.log('message:' + m); setTimeout(() => process.disconnect(), 5); }); });
}, 10);
