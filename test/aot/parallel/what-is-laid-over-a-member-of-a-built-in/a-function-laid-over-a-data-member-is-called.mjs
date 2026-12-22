process.argv0 = function () {
  return typeof this.allowedNodeEnvironmentFlags.has;
};
console.log("SAID", process.argv0());
