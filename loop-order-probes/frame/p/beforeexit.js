// immediate queued in 'beforeExit' revives the loop; order with a timer armed there
const order = []; let n = 0;
process.on('beforeExit', () => { if (n++ === 0) { setImmediate(() => order.push('immediate')); setTimeout(() => order.push('timeout'), 0); } });
process.on('exit', () => console.log(order.join(',')));
