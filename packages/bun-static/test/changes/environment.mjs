// The engine's own code changes the variables.
console.log(process.env.LOADED);
process.loadEnvFile("variables");
console.log(process.env.LOADED);
