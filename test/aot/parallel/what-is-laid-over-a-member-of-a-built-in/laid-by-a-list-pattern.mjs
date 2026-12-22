[process.cwd] = [
  function () {
    return typeof this.allowedNodeEnvironmentFlags.has;
  },
];
console.log("SAID", process.cwd());
