// STATISTIC: ImageFunctionsEmitted <= 10
const start = performance.now();
function ring(name, delay) { console.log(name, delay, performance.now() - start >= delay / 2); }
setTimeout(ring, 0, "early", 0);
setTimeout(ring, 30, "late", 30);
