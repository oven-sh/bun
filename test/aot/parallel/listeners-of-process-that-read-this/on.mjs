process.on("exit", function () {
  console.log("SAID", typeof this.allowedNodeEnvironmentFlags.has);
});
