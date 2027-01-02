if (process.argv[2]) structuredClone({ pattern: /a/ });
for (const [digit] of process.argv[1].matchAll(/\d/g)) console.log(digit);
