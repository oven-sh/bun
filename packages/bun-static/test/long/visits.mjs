let count = 0;
[].forEach.call(",".repeat(Number(process.argv[2])), () => count++);
console.log(count);
