function N(e) {
  return e && e.__esModule ? e : { default: e };
}
const answer = N(require("./part.cjs"));
const { default: whole } = answer;
whole.default = 5;
whole.__esModule = true;
