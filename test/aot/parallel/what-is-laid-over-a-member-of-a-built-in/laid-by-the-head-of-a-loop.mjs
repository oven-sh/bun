for (process.cwd of [
  function () {
    return typeof this.allowedNodeEnvironmentFlags.has;
  },
]);
console.log("SAID", process.cwd());
