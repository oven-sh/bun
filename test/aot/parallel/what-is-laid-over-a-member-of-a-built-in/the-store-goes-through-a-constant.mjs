const held = process;
held.cwd = function () {
  return typeof this.allowedNodeEnvironmentFlags.has;
};
console.log("SAID", held.cwd());
