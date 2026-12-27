// compile-flags: --crate-type=lib --edition=2024
// Each module but the first two reaches the state that its plain methods rule out, so nothing is flagged in it.
#![allow(unused, leaked_on_exit)]

// Keeps a function from being inlined.
macro_rules! pad {
    () => { std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); std::hint::black_box(0u8); };
}

pub mod flagged {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
}

pub mod flagged_cells {
    use std::cell::Cell;
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
}

pub mod picked_cell_set {
    use std::cell::Cell;
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    pub fn t(k: bool) -> bool { let (p, q) = (C::new(), C::new()); p.x(); let c = if k { &p } else { &q }; c.is_y.set(true); p.both() }
}

pub mod picked_guard {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub fn t(k: bool) -> bool { let (mut p, mut q) = (S::new(), S::new()); let s = if k { &mut p } else { &mut q }; if !s.is_a { s.a(); s.is_b = true; } p.both() }
}

pub mod list_walk {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    struct N { s: S, next: Option<Box<N>> } fn mark(mut n: &mut N) { loop { let b = &mut n.s.is_b; *b = true; match &mut n.next { Some(x) => n = x, None => return } } } pub fn t() -> bool { let mut h = N { s: S::new(), next: None }; h.s.a(); mark(&mut h); h.s.both() }
}

pub mod builder {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    impl S { fn with_a(mut self) -> S { self.is_a = true; self } fn with_b(mut self) -> S { self.is_b = true; self } } pub fn t() -> bool { S::new().with_a().with_b().both() }
}

pub mod moved_arg {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    fn take(mut s: S) -> bool { for _ in 0..1 {} s.is_b = true; s.both() } pub fn t() -> bool { let mut o = S::new(); o.a(); take(o) }
}

pub mod temp_lit {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub fn t(k: bool) -> bool { S { is_a: k, is_b: k }.both() }
}

pub mod repeat_temp {
    #[derive(Clone, Copy)] struct S { is_a: bool, is_b: bool } pub fn t(k: bool) -> bool { let o = S { is_a: k, is_b: !k }; let a = [S { is_a: k, is_b: k }; 2]; a[0].is_a && a[1].is_b && o.is_a }
}

pub mod only_read_built {
    struct S { is_on: bool, last: usize } impl S { fn off() -> S { S { is_on: false, last: 0 } } fn get(&self) -> usize { std::hint::black_box(&1u8); if self.is_on { self.last } else { 0 } } } pub fn t(n: usize) -> usize { let s = S { is_on: true, last: n }; let o = S::off(); s.get() + o.get() + S::off().last }
}

pub mod overwrite_outer {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    struct O { s: S, n: u8 } fn f(o: &mut O, p: O) -> bool { pad!(); o.s.is_b = true; let r = o.s.both(); *o = p; r } pub fn t() -> bool { let mut o = O { s: S::new(), n: 0 }; o.s.a(); f(&mut o, O { s: S::new(), n: 0 }) }
}

pub mod asyncfn {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub async fn t() -> bool { let mut s = S::new(); s.a(); std::future::ready(()).await; s.is_b = true; s.both() }
}

pub mod reenter_drops_built {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    pub fn t(f: &dyn Fn()) -> bool { let c = C { is_x: Cell::new(true), is_y: Cell::new(true) }; f(); c.both() }
}

pub mod other_slot_overwrite {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    fn f(s: &mut S) -> bool { pad!(); s.is_b = true; let r = s.both(); s.is_a = false; r } pub fn t() -> bool { let mut s = S::new(); s.a(); f(&mut s) }
}

pub mod raw_backref {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    struct Owner { s: *mut S } fn poke(o: &Owner) { pad!(); unsafe { (*o.s).a() } } unsafe fn f(p: *mut S, o: &Owner) { pad!(); unsafe { if !(*p).is_a { poke(o); (*p).is_b = true; } } } pub fn t() -> bool { let p = Box::into_raw(Box::new(S::new())); unsafe { f(p, &Owner { s: p }); (*p).both() } }
}

pub mod raw_twin {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    unsafe fn f(p: *mut S, q: *mut S) { pad!(); unsafe { if !(*p).is_a { (*q).a(); (*p).is_b = true; } } } pub fn t() -> bool { let mut s = S::new(); let p = &raw mut s; unsafe { f(p, p) }; s.both() }
}

pub mod ptr_stored {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    struct H { p: *mut S } pub fn t() -> bool { let mut s = S::new(); let h = H { p: &raw mut s }; if !s.is_a { unsafe { (*h.p).a(); } s.is_b = true; } s.both() }
}

pub mod local_ptr_write {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub fn t(k: bool) -> bool { let mut x = k; let v = [&raw mut x]; if !x { unsafe { *v[0] = true; } let s = S { is_a: true, is_b: x }; return s.both(); } false }
}

pub mod escaped_field_ptr {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    fn set(p: *mut bool) { std::hint::black_box(&1u8); unsafe { *p = true; } } pub fn t() -> bool { let mut s = S::new(); s.b(); let v = vec![&raw mut s.is_b]; let p = &raw mut s; unsafe { (*p).a(); } set(v[0]); s.both() }
}

pub mod stale_ref {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    struct H<'a> { cur: &'a C } fn f<'a>(h: &mut H<'a>, q: &'a C) { pad!(); let old = h.cur; h.cur = q; if !old.is_x.get() { h.cur.is_y.set(true); } } pub fn t() -> bool { let (s, q) = (C::new(), C::new()); q.x(); let mut h = H { cur: &s }; f(&mut h, &q); q.both() }
}

pub mod const_at_mutated {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    #[derive(PartialEq, Clone, Copy)] pub enum E { X, Y } fn flip(e: &mut E) { pad!(); *e = E::Y; } pub fn t(e: E) -> bool { let mut k = E::X; flip(&mut k); let s = S { is_a: e == k, is_b: e == E::Y }; s.both() }
}

pub mod derived_const_mutated {
    #[derive(Clone, Copy)] enum K { A, B } struct R { kind: K, len: u32 } fn bump(n: &mut u32) { *n += 1; } pub fn t(x: bool) -> u32 { let mut n = 1; bump(&mut n); let r = if x { R { kind: K::A, len: 1 } } else { R { kind: K::B, len: 2 } }; let q = R { kind: K::A, len: n }; r.len + q.len + r.kind as u32 + q.kind as u32 }
}

pub mod invalid_const {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    const INVALID: i32 = -1; pub fn t() -> bool { let n = INVALID; let s = S { is_a: n != 0, is_b: true }; s.both() }
}

pub mod float_neg {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub fn t() -> bool { let n = -0.0f64; let s = S { is_a: n == 0.0, is_b: true }; s.both() }
}

pub mod gt_bool {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub fn t(x: bool) -> bool { let s = S { is_a: !x, is_b: !(x > true) }; s.both() }
}

pub mod take_nonzero {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    struct N(u8); impl Default for N { fn default() -> N { N(1) } } impl N { fn is_empty(&self) -> bool { pad!(); self.0 == 0 } } pub fn t(mut n: u8) -> bool { let mut n = N(n); let _ = std::mem::take(&mut n); let s = S { is_a: !n.is_empty(), is_b: true }; s.both() }
}

pub mod trunc_cast {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub fn t(n: u32) -> bool { let m = n as u8; let s = S { is_a: m == 0, is_b: n != 0 }; s.both() }
}

pub mod is_null_pointee {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub fn t() -> bool { let n = 0u32; let p = &raw const n; let s = S { is_a: !p.is_null(), is_b: true }; s.both() }
}

pub mod mem_drop {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    struct D(Rc<C>); impl Drop for D { fn drop(&mut self) { self.0.x(); } } pub fn t() -> bool { let c = Rc::new(C::new()); let d = D(c.clone()); if !c.is_x.get() { drop(d); c.is_y.set(true); } c.both() }
}

pub mod generic_drop {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    struct D(Rc<C>); impl Drop for D { fn drop(&mut self) { self.0.x(); } } fn f<T>(c: &C, t: T) { pad!(); if !c.is_x.get() { { let _t = t; } c.is_y.set(true); } } pub fn t() -> bool { let c = Rc::new(C::new()); f(&c, D(c.clone())); c.both() }
}

pub mod generic_std_trait {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    struct D(Rc<C>); impl Iterator for D { type Item = u8; fn next(&mut self) -> Option<u8> { self.0.x(); None } } fn step<I: Iterator>(i: &mut I) { pad!(); i.next(); } pub fn t() -> bool { let c = Rc::new(C::new()); let mut d = D(c.clone()); if !c.is_x.get() { step(&mut d); c.is_y.set(true); } c.both() }
}

pub mod ok_or_else {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    pub fn t(o: Option<u8>) -> bool { let c = Rc::new(C::new()); let d = c.clone(); let f = move || { d.x(); 0u8 }; if !c.is_x.get() { let _ = o.ok_or_else(f); c.is_y.set(true); } c.both() }
}

pub mod cell_set_drop {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    struct D(Rc<C>); impl Drop for D { fn drop(&mut self) { self.0.x(); } } pub fn t() -> bool { let c = Rc::new(C::new()); let o = Cell::new(Some(D(c.clone()))); if !c.is_x.get() { o.set(None); c.is_y.set(true); } c.both() }
}

pub mod clone_reenter {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    struct D(Rc<C>); impl Clone for D { fn clone(&self) -> D { self.0.x(); D(self.0.clone()) } } pub fn t() -> bool { let c = Rc::new(C::new()); let o = Some(D(c.clone())); if !c.is_x.get() { let _p = o.clone(); c.is_y.set(true); } c.both() }
}

pub mod observer {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    fn see(q: &Rc<C>) -> bool { pad!(); q.both() } pub fn t() -> bool { let c = Rc::new(C::new()); let q = c.clone(); c.x(); std::hint::black_box(&c); c.is_y.set(true); let r = see(&q); c.is_x.set(false); r }
}

pub mod twin_alias {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    fn f(p: &C, q: &C) { pad!(); let x = p.is_x.get(); q.x(); p.is_y.set(!x); } pub fn t() -> bool { let c = C::new(); f(&c, &c); c.both() }
}

pub mod twin_written {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    fn f(p: &C, q: &C) { pad!(); p.is_x.set(false); q.x(); p.is_y.set(true); } pub fn t() -> bool { let c = C::new(); f(&c, &c); c.both() }
}

pub mod twin_entry {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    fn f(p: &C, q: &C) { pad!(); q.x(); p.is_y.set(true); } pub fn t() -> bool { let c = C::new(); if !c.is_x.get() { f(&c, &c); } c.both() }
}

pub mod field_cell_param {
    use std::{cell::Cell, rc::Rc};
    struct C { is_x: Cell<bool>, is_y: Cell<bool> }
    impl C { fn new() -> C { C { is_x: Cell::new(false), is_y: Cell::new(false) } } fn x(&self) { self.is_y.set(false); self.is_x.set(true); } fn y(&self) { self.is_x.set(false); self.is_y.set(true); } fn both(&self) -> bool { self.is_x.get() && self.is_y.get() } }
    pub fn base(k: bool) -> bool { let c = C::new(); if k { c.x() } else { c.y() } c.both() }
    fn f(c: &C, b: &Cell<bool>) { pad!(); c.is_x.set(false); c.is_y.set(true); b.set(true); } pub fn t() -> bool { let c = C::new(); f(&c, &c.is_x); c.both() }
}

pub mod derived_const_static {
    #[derive(Clone, Copy)] enum K { A, B } struct R(K, u32); pub fn t(x: bool) -> u32 { let r = if x { R(K::A, 1) } else { R(K::B, 2) }; let f = R; let q = f(K::A, 9); r.1 + q.1 + r.0 as u32 + q.0 as u32 }
}

pub mod ret_mut {
    pub fn r(k: bool) -> (Option<u8>, bool) { let mut t = if k { (Some(1), true) } else { (None, false) }; t.1 = true; t }
}

pub mod ret_swap {
    pub fn r(k: bool) -> (bool, bool, u8) { let mut t = if k { (true, false, 0) } else { (false, true, 0) }; let (a, b, _) = &mut t; *a = true; *b = true; t }
}

pub mod ret_unwrap {
    pub fn r(k: u8, o: &mut Option<(Option<u8>, bool)>) -> (Option<u8>, bool) { if k == 0 { return (Some(1), true); } if k == 1 { return (None, false); } o.take().unwrap() }
}

pub mod extern_ret {
    unsafe extern "Rust" { fn other() -> (Option<u8>, bool); } pub fn r(k: u8) -> (Option<u8>, bool) { if k == 0 { return (Some(1), true); } if k == 1 { return (None, false); } unsafe { other() } }
}

pub mod cast_method {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub fn t(b: &mut [u8; 2]) -> bool { let s = unsafe { &*b.as_mut_ptr().cast::<S>() }; s.both() }
}

pub mod transmute_wrapped {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    struct W<T> { t: T } pub fn t(b: [u8; 2]) -> bool { let w: W<S> = unsafe { std::mem::transmute(b) }; w.t.both() }
}

pub mod union_pun {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    union U { s: std::mem::ManuallyDrop<S>, b: [u8; 2] } pub fn t() -> bool { let u = U { b: [1, 1] }; unsafe { u.s.both() } }
}

pub mod write_bytes {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub fn t() -> bool { let mut s = S::new(); unsafe { std::ptr::write_bytes(&raw mut s, 1, 1); } s.both() }
}

pub mod derived_const_transmute {
    #[derive(Clone, Copy)] enum K { A, B } struct R { kind: K, len: u8 } pub fn t(x: bool, b: [u8; 2]) -> u8 { let r = if x { R { kind: K::A, len: 1 } } else { R { kind: K::B, len: 2 } }; let q: R = unsafe { std::mem::zeroed() }; r.len + q.len + r.kind as u8 + q.kind as u8 }
}

pub mod const_index {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    pub fn t(j: usize) -> bool { let mut v = [S::new(), S::new()]; std::hint::black_box(&mut v); let [f, _] = &v; if !f.is_a { v[j].a(); let [f, _] = &mut v; f.is_b = true; } v[0].both() }
}

pub mod first_last {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    fn f(v: &mut [S]) { pad!(); if let [f, ..] = v && !f.is_a { if let [.., l] = v { l.a(); } if let [f, ..] = v { f.is_b = true; } } } pub fn t() -> bool { let mut v = [S::new()]; f(&mut v); v[0].both() }
}

pub mod deref_custom {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    struct W { x: S, y: S } impl std::ops::Deref for W { type Target = S; fn deref(&self) -> &S { pad!(); &self.x } } impl std::ops::DerefMut for W { fn deref_mut(&mut self) -> &mut S { pad!(); &mut self.y } } pub fn t() -> bool { let mut w = W { x: S::new(), y: S::new() }; w.y.a(); if !w.is_a { w.is_b = true; } w.y.both() }
}

pub mod pruned_escape {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    struct W { o: Option<S> } fn seta(o: &mut Option<S>) { pad!(); if let Some(s) = o { s.a() } } pub fn t() -> bool { let w = W { o: Some(S::new()) }; let mut x = w; seta(&mut x.o); let mut y = x; if let Some(s) = &mut y.o { s.is_b = true; return s.both(); } false }
}

pub mod promoted_call {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    const fn mk() -> S { S { is_a: true, is_b: true } } static G: &S = &mk(); pub fn t() -> bool { G.both() }
}

pub mod branch_cf {
    use std::task::Poll; struct G { is_x: bool, is_y: bool } fn f(p: Poll<Result<u8, ()>>, g: &mut G) -> Result<(), ()> { let pending = matches!(p, Poll::Pending); let _v = p?; g.is_x = pending; g.is_y = true; Ok(()) } pub fn t(p: Poll<Result<u8, ()>>) -> bool { let mut g = G { is_x: false, is_y: false }; let _ = f(p, &mut g); let h = G { is_x: true, is_y: false }; g.is_x && g.is_y && h.is_x }
}

pub mod clone_custom_enum {
    struct S { is_a: bool, is_b: bool }
    impl S { fn new() -> S { S { is_a: false, is_b: false } } fn a(&mut self) { self.is_a = true; self.is_b = false; } fn b(&mut self) { self.is_a = false; self.is_b = true; } fn both(&self) -> bool { self.is_a && self.is_b } }
    pub fn base(x: bool) -> bool { let mut s = S::new(); if x { s.a() } else { s.b() } s.both() }
    enum E { X, Y } impl Clone for E { fn clone(&self) -> E { pad!(); E::Y } } pub fn t() -> bool { let e = E::X; let c = e.clone(); let s = S { is_a: matches!(e, E::X), is_b: matches!(c, E::Y) }; s.both() }
}

pub mod fn_shim {
    struct S { is_a: bool, is_b: bool } fn set(s: &mut S) { s.is_a = true; } fn mk() -> impl Fn(&mut S) { set } pub fn t() -> bool { let mut s = S { is_a: false, is_b: false }; mk()(&mut s); s.is_a && s.is_b }
}

pub mod nested_default {
    #[derive(Default)] struct D { is_a: bool, is_b: bool }
    #[derive(Default)] struct C { f0: D, f1: D, f2: D, f3: D, f4: D, f5: D, f6: D, f7: D, f8: D, f9: D, f10: D, f11: D, f12: D, f13: D, f14: D, f15: D, f16: D, f17: D, f18: D, f19: D, f20: D, f21: D, f22: D, f23: D, f24: D, f25: D, f26: D, f27: D, f28: D, f29: D }
    #[derive(Default)] struct B { f0: C, f1: C, f2: C, f3: C, f4: C, f5: C, f6: C, f7: C, f8: C, f9: C, f10: C, f11: C, f12: C, f13: C, f14: C, f15: C, f16: C, f17: C, f18: C, f19: C, f20: C, f21: C, f22: C, f23: C, f24: C, f25: C, f26: C, f27: C, f28: C, f29: C }
    #[derive(Default)] struct A { f0: B, f1: B, f2: B, f3: B, f4: B, f5: B, f6: B, f7: B, f8: B, f9: B, f10: B, f11: B, f12: B, f13: B, f14: B, f15: B, f16: B, f17: B, f18: B, f19: B, f20: B, f21: B, f22: B, f23: B, f24: B, f25: B, f26: B, f27: B, f28: B, f29: B }
    pub fn t() -> bool { let a = A::default(); a.f0.f0.f0.is_a && a.f0.f0.f0.is_b }
}
