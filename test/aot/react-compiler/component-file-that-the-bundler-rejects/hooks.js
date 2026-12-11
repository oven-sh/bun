// `await` is a name in a CommonJS file. Bun's bundler takes it for the keyword there, so it rejects this file.
var await = ["as", "written"];

function useLines(title) {
  "use memo";
  return [title, ...await];
}

module.exports = { useLines };
