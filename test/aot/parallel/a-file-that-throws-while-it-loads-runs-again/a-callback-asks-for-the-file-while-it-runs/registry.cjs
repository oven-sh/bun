const listeners = [];
exports.onLoad = listener => {
  listeners.push(listener);
};
exports.load = name => {
  for (const listener of listeners) listener(name);
};
