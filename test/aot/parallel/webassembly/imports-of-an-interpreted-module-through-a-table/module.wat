;; Source of the bytes that main.js holds as hexadecimal text. Any assembler that supports the proposals below can rebuild them; the bytes may differ.
;; Proposals: tail-call, function-references.
(module
  (type $unary (func (param i32) (result i32)))
  (type $byIndex (func (param i32 i32) (result i32)))
  (type $byReference (func (param (ref null $unary) i32) (result i32)))
  (type $six (func (param i32 i32 i32 i32 i32 i32) (result i32)))
  (type $sixByIndex (func (param i32 i32 i32 i32 i32 i32 i32) (result i32)))
  (type $ten (func (param i32 i32 i32 i32 i32 i32 i32 i32 i32 i32) (result i32)))
  (type $tenByReference (func (param (ref null $ten) i32) (result i32)))
  (table (export "table") 8 funcref)
  (memory 1)
  (data (i32.const 0) "\07")
  (elem (i32.const 0) $own)
  (elem (i32.const 4) $ownSix)
  (elem (i32.const 6) $ownTen)
  (func $own (export "own") (type $unary) (i32.load8_u (local.get 0)))
  ;; Behind each call that left the instance, the caller reads its own memory again.
  (func (export "callThrough") (type $byIndex)
    (i32.add (i32.mul (call_indirect (type $unary) (local.get 1) (local.get 0)) (i32.const 100)) (call $own (i32.const 0))))
  (func $tailIndirect (type $byIndex) (return_call_indirect (type $unary) (local.get 1) (local.get 0)))
  (func (export "tailThrough") (type $byIndex)
    (i32.add (i32.mul (call $tailIndirect (local.get 0) (local.get 1)) (i32.const 100)) (call $own (i32.const 0))))
  ;; A tail call on one arm keeps the optimizing tier away from the call through the table on the other.
  (func (export "baselineThrough") (type $byIndex)
    (if (result i32) (i32.eq (local.get 1) (i32.const -1000))
      (then (return_call $own (i32.const 0)))
      (else (i32.add (i32.mul (call_indirect (type $unary) (local.get 1) (local.get 0)) (i32.const 100)) (call $own (i32.const 0))))))
  (func (export "refThrough") (type $byReference)
    (i32.add (i32.mul (call_ref $unary (local.get 1) (local.get 0)) (i32.const 100)) (call $own (i32.const 0))))
  (func $tailRef (type $byReference) (return_call_ref $unary (local.get 1) (local.get 0)))
  (func (export "tailRefThrough") (type $byReference)
    (i32.add (i32.mul (call $tailRef (local.get 0) (local.get 1)) (i32.const 100)) (call $own (i32.const 0))))
  (func $ownSix (type $six)
    local.get 0
    local.get 1 i32.const 2 i32.mul i32.add
    local.get 2 i32.const 3 i32.mul i32.add
    local.get 3 i32.const 4 i32.mul i32.add
    local.get 4 i32.const 5 i32.mul i32.add
    local.get 5 i32.const 6 i32.mul i32.add)
  ;; Six arguments are in registers where the call through the table is made, and the index is behind them.
  (func (export "sixThrough") (type $sixByIndex)
    (i32.add
      (i32.mul
        (call_indirect (type $six) (local.get 0) (local.get 1) (local.get 2) (local.get 3) (local.get 4) (local.get 5) (local.get 6))
        (i32.const 100))
      (call $own (i32.const 0))))
  (func $ownTen (export "ownTen") (type $ten)
    local.get 0
    local.get 1 i32.const 2 i32.mul i32.add
    local.get 2 i32.const 3 i32.mul i32.add
    local.get 3 i32.const 4 i32.mul i32.add
    local.get 4 i32.const 5 i32.mul i32.add
    local.get 5 i32.const 6 i32.mul i32.add
    local.get 6 i32.const 7 i32.mul i32.add
    local.get 7 i32.const 8 i32.mul i32.add
    local.get 8 i32.const 9 i32.mul i32.add
    local.get 9 i32.const 10 i32.mul i32.add)
  ;; A tail call through the table to a callee with more arguments than the caller has, and more than there are registers for:
  ;; the ten arguments are the second parameter and the nine numbers behind it.
  (func $tailTenIndirect (type $byIndex)
    (return_call_indirect (type $ten) (i32.add (local.get 1) (i32.const 0)) (i32.add (local.get 1) (i32.const 1)) (i32.add (local.get 1) (i32.const 2)) (i32.add (local.get 1) (i32.const 3)) (i32.add (local.get 1) (i32.const 4)) (i32.add (local.get 1) (i32.const 5)) (i32.add (local.get 1) (i32.const 6)) (i32.add (local.get 1) (i32.const 7)) (i32.add (local.get 1) (i32.const 8)) (i32.add (local.get 1) (i32.const 9)) (local.get 0)))
  (func (export "tenThrough") (type $byIndex)
    (i32.add (i32.mul (call $tailTenIndirect (local.get 0) (local.get 1)) (i32.const 100)) (call $own (i32.const 0))))
  ;; The same through a reference: a call, and a tail call.
  (func (export "refTenThrough") (type $tenByReference)
    (i32.add (i32.mul (call_ref $ten (i32.add (local.get 1) (i32.const 0)) (i32.add (local.get 1) (i32.const 1)) (i32.add (local.get 1) (i32.const 2)) (i32.add (local.get 1) (i32.const 3)) (i32.add (local.get 1) (i32.const 4)) (i32.add (local.get 1) (i32.const 5)) (i32.add (local.get 1) (i32.const 6)) (i32.add (local.get 1) (i32.const 7)) (i32.add (local.get 1) (i32.const 8)) (i32.add (local.get 1) (i32.const 9)) (local.get 0)) (i32.const 100)) (call $own (i32.const 0))))
  (func $tailRefTen (type $tenByReference)
    (return_call_ref $ten (i32.add (local.get 1) (i32.const 0)) (i32.add (local.get 1) (i32.const 1)) (i32.add (local.get 1) (i32.const 2)) (i32.add (local.get 1) (i32.const 3)) (i32.add (local.get 1) (i32.const 4)) (i32.add (local.get 1) (i32.const 5)) (i32.add (local.get 1) (i32.const 6)) (i32.add (local.get 1) (i32.const 7)) (i32.add (local.get 1) (i32.const 8)) (i32.add (local.get 1) (i32.const 9)) (local.get 0)))
  (func (export "tailRefTenThrough") (type $tenByReference)
    (i32.add (i32.mul (call $tailRefTen (local.get 0) (local.get 1)) (i32.const 100)) (call $own (i32.const 0))))
)
