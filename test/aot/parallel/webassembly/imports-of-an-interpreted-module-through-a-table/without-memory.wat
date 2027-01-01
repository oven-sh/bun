;; Source of the second module that main.js holds as hexadecimal text. Any assembler can rebuild the bytes; they may differ.
;; The module has no memory.
(module
  (type $unary (func (param i32) (result i32)))
  (type $six (func (param i32 i32 i32 i32 i32 i32) (result i32)))
  (type $byIndex (func (param i32 i32) (result i32)))
  (type $sixByIndex (func (param i32 i32 i32 i32 i32 i32 i32) (result i32)))
  (table (export "table") 3 funcref)
  (func (export "callThrough") (type $byIndex)
    (i32.add (call_indirect (type $unary) (local.get 1) (local.get 0)) (i32.const 1)))
  (func (export "sixThrough") (type $sixByIndex)
    (i32.add
      (call_indirect (type $six) (local.get 0) (local.get 1) (local.get 2) (local.get 3) (local.get 4) (local.get 5) (local.get 6))
      (i32.const 1)))
)
