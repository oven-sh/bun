process.send('ready');
setTimeout(() => {
  console.log('timer');
  process.on('message', m => { console.log('message:' + m); setTimeout(() => process.disconnect(), 5); });
}, 1);
