// parent adds its 'message' listener LATE (from a 100 ms timer); child sends at once.
const { fork } = require('child_process');
if (process.argv[2] === 'child') {
  process.send('early');
  setTimeout(() => {}, 400);
} else {
  const child = fork(__filename, ['child']);
  const got = [];
  setTimeout(() => {
    child.on('message', m => { got.push(m); });
    setTimeout(() => { console.log(JSON.stringify(got)); child.kill(); }, 200);
  }, 300);
}
