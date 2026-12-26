console.log('await import("bun:main");');
if (process.argv[2]) import("bun:main").then(main => console.log(typeof main));
