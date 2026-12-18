# What parse returns, and what this program hands to stringify.
type Data = undefined | null | boolean | number | string | plain | array | Map | Set

in resolveSeq
  toJSON(_, _, _): Data
in resolveSeq stringifyString
  value: !object & !array
in Document
  resolveSeq.toJSON(_, _, _): Data
in Schema createNode
  value: Data
in warnings createPairs
  it: Data
