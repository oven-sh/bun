let n = 0; const N = +process.argv[2];
(function go() { setImmediate(() => { if (++n < N) go(); }); })();
