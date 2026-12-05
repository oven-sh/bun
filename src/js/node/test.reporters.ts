// Hardcoded module "node:test/reporters"
export default {
  get dot() {
    return require("internal/test_runner/reporter/dot");
  },
  get junit() {
    return require("internal/test_runner/reporter/junit");
  },
  spec: function spec(...args: unknown[]) {
    return new (require("internal/test_runner/reporter/spec"))(...args);
  },
  get tap() {
    return require("internal/test_runner/reporter/tap");
  },
  lcov: function lcov(...args: unknown[]) {
    return new (require("internal/test_runner/reporter/lcov"))(...args);
  },
};
