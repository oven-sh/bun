import { x } from './helper.mjs';
process.on('message', m => { console.log('message:' + m); setTimeout(() => process.disconnect(), 5); });
setImmediate(() => console.log('immediate'));
