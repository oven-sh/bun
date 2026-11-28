const { fork } = require('child_process');
const opts = { stdio: ['inherit', 'pipe', 'inherit', 'ipc'] };
if (process.argv[3]) opts.execPath = process.argv[3];
const child = fork(process.argv[2], opts);
child.send('fork-time');
let out = '';
child.stdout.on('data', d => out += d);
child.on('exit', code => console.log(JSON.stringify(out.trim().split('\n')) + ' exit=' + code));
