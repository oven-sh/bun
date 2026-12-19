// "internal/util" under --expose-internals.
export default {
  ...require("internal/util/side_effect_free_regexp"),
  pendingDeprecate: require("internal/util/pending_deprecate"),
};
