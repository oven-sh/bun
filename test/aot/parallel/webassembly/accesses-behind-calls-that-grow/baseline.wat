;; Source of baseline.wasm. Any assembler that supports the proposals below can rebuild it; the bytes may differ.
;; Proposals: exceptions (the legacy form), simd.
;; A function with a handler, and one that uses vectors, is compiled by the baseline tier.
(module
  (import "env" "called" (func $called (param i32) (result i32)))
  (memory (export "memory") 1 4)
  (tag $thrown (param i32))

  ;; Nothing uses what it loads.
  (func (export "touch") (param i32)
    (try
      (do (drop (i32.load (local.get 0))))
      (catch_all)))

  ;; The access lies behind a call of JavaScript, which may grow the memory or throw.
  (func (export "storeBehindCall") (param $at i32) (param $value i32) (result i32)
    (try (result i32)
      (do
        (drop (call $called (local.get $at)))
        (i32.store (local.get $at) (local.get $value))
        (i32.add (i32.load (local.get $at)) (memory.size)))
      (catch $thrown)))

  (func (export "throwBehindStore") (param $at i32) (param $value i32) (result i32)
    (try (result i32)
      (do
        (i32.store8 (local.get $at) (local.get $value))
        (throw $thrown (i32.load8_u (local.get $at))))
      (catch $thrown)))

  (func (export "loadWide") (param i32) (result i64)
    (i64x2.extract_lane 1 (v128.load (local.get 0))))
  (func (export "storeWide") (param i32 i64)
    (v128.store (local.get 0) (i64x2.splat (local.get 1))))
  (func (export "pages") (result i32)
    (memory.size))
)
