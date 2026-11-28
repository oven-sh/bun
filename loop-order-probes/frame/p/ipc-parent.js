const { fork } = require('child_process');
const child = fork(process.argv[2], { stdio: ['inherit', 'pipe', 'inherit', 'ipc'] });
child.send('fork-time');
let out = '';
child.stdout.on('data', d => out += d);
child.on('message', m => { if (m === 'ready') {} });
child.on('exit', code => console.log(JSON.stringify(out.trim().split('\n')) + ' exit=' + code));
setTimeout(() => { child.kill(); }, 1500).unref();
