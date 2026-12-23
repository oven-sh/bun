;; Source of module.wasm. Any assembler that supports the proposals below can rebuild it; the bytes may differ.
;; Proposals: none.
(module
  (import "env" "called" (func $called (param i32) (result i32)))
  (memory (export "memory") 1 8)

  (func $grow (param i32) (result i32)
    (memory.grow (local.get 0)))

  ;; The access lies behind a call of this module that grows the memory.
  (func (export "storeBehindGrow") (param $at i32) (param $value i32) (result i32)
    (drop (call $grow (i32.const 1)))
    (i32.store (local.get $at) (local.get $value))
    (i32.load (local.get $at)))

  ;; The access lies behind a call of JavaScript, which may grow the memory.
  (func (export "storeBehindCall") (param $at i32) (param $value i32) (result i32)
    (drop (call $called (local.get $at)))
    (i32.store (local.get $at) (local.get $value))
    (i32.add (i32.load (local.get $at)) (memory.size)))

  ;; Two accesses through one local, with the call between them.
  (func (export "storeAroundCall") (param $at i32) (param $value i32) (result i32)
    (i32.store (local.get $at) (local.get $value))
    (drop (call $called (local.get $at)))
    (i32.add (i32.load (local.get $at)) (i32.load offset=4 (local.get $at))))

  ;; Each turn of the loop loads, then calls.
  (func (export "sum") (param $at i32) (param $count i32) (result i32)
    (local $sum i32)
    (block $done
      (loop $next
        (br_if $done (i32.eqz (local.get $count)))
        (local.set $sum (i32.add (local.get $sum) (i32.load (local.get $at))))
        (drop (call $called (local.get $at)))
        (local.set $at (i32.add (local.get $at) (i32.const 4)))
        (local.set $count (i32.sub (local.get $count) (i32.const 1)))
        (br $next)))
    (local.get $sum))

  (func (export "load") (param i32) (result i32)
    (i32.load (local.get 0)))
  (func (export "load64") (param i32) (result i64)
    (i64.load (local.get 0)))
  (func (export "store8") (param i32 i32)
    (i32.store8 (local.get 0) (local.get 1)))
  ;; The offset alone is beyond every memory of 32 bits that has pages behind it.
  (func (export "loadFar") (param i32) (result i32)
    (i32.load offset=0xfffffff0 (local.get 0)))
  ;; Nothing uses what these load. The access still has to be made: behind the end of the memory it traps.
  (func (export "touch") (param i32)
    (drop (i32.load (local.get 0))))
  (func (export "touchTwice") (param i32) (result i32)
    (drop (i64.load (local.get 0)))
    (drop (i32.load8_u offset=8 (local.get 0)))
    (i32.const 1))
  (func (export "pages") (result i32)
    (memory.size))
)
