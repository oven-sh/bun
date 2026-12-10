(function (root) {
  root.Promise = { all: async ([loading]) => [{ a: Object.keys(await loading).join() }] };
})(typeof self !== "undefined" ? self : this);
