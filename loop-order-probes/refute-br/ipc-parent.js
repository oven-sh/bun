// Parent: fork the child (argv[2]) with execPath argv[3] (default: this runtime), send {seq:1} at fork time,
// and {seq:2} once the child says it is listening. Print the echoes.
const { fork } = require('child_process');
const opts = { stdio: ['inherit', 'inherit', 'inherit', 'ipc'] };
if (process.argv[3]) opts.execPath = process.argv[3];
const child = fork(process.argv[2], opts);
const echoes = [];
let done = false;
function finish(why) { if (done) return; done = true; console.log(JSON.stringify(echoes) + ' ' + why); if (child.connected) child.disconnect(); child.kill(); }
child.on('message', m => {
  if (m.stage === 'listening') child.send({ seq: 2 });
  else if (m.echo !== undefined) { echoes.push(m.echo); if (m.echo === 2) finish('ok'); }
});
child.on('exit', code => finish('child-exit=' + code));
child.send({ seq: 1 });
setTimeout(() => finish('timeout'), 60000).unref();
