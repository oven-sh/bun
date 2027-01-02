use std::cell::Cell;

#[mordant::requires(n > 0)] //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved
fn positive(n: u8) -> u8 {
    9 / n
}

#[mordant::trusted("runs a script")]
#[mordant::ensures(true)]
fn script() {}

#[mordant::ensures(true)]
fn runs_script() {
    script()
}

pub fn caller(n: &u8, callback: fn()) -> u8 {
    if *n == 0 {
        return 0;
    }
    callback();
    positive(*n) //~ `requires` of `positive` may not hold, because a call through a pointer may write behind a reference //~ counterexample
}

#[mordant::requires(*n > 0)]
fn proved(n: &u8) -> u8 {
    script();
    9 / *n //~ possible division by zero, because an earlier call may write behind a reference (`script`) //~ counterexample
}

#[mordant::requires(!bytes.is_empty())]
fn through_proved(bytes: &Vec<u8>) -> u8 {
    runs_script();
    bytes[0] //~ possible index out of bounds, because an earlier call may write behind a reference (`runs_script > script`) //~ counterexample
}

pub struct Stream<'a> {
    window: u8,
    limit: &'a u8,
}

impl Stream<'_> {
    #[mordant::requires(self.window > 0)]
    fn shared(&self) -> u8 {
        script();
        positive(self.window) //~ `requires` of `positive` may not hold, because an earlier call may write behind a reference (`script`) //~ counterexample
    }

    #[mordant::requires(self.window > 0)]
    fn exclusive(&mut self) -> u8 {
        script();
        positive(self.window) //~ `requires` of `positive` may not hold, because an earlier call may write behind a reference (`script`) //~ counterexample
    }

    #[mordant::requires(*self.limit > 0)]
    fn owned(self) -> u8 {
        script();
        positive(*self.limit) //~ `requires` of `positive` may not hold, because an earlier call may write behind a reference (`script`) //~ counterexample
    }
}

#[mordant::requires(match n { Some(it) => *it > 0, None => true })]
fn in_option(n: Option<&u8>) -> u8 {
    script();
    n.map_or(0, |it| 9 / *it) //~ possible division by zero, because an earlier call may write behind a reference (`script`) //~ counterexample
}

#[mordant::requires(all.len() == 1 && *all[0] > 0)]
fn in_list(all: Vec<&u8>) -> u8 {
    script();
    positive(*all[0]) //~ `requires` of `positive` may not hold, because an earlier call may write behind a reference (`script`) //~ counterexample
}

#[mordant::requires(*n > 0)]
fn in_loop(n: &u8) {
    for _ in 0..200u8 {
        positive(*n); //~ `requires` of `positive` may not hold //~ counterexample
        script();
    }
}

#[mordant::requires(*n > 0)]
fn made_with_as_ptr(n: &u8, cell: &Cell<u8>) -> u8 {
    cell.set(0);
    positive(*n) //~ `requires` of `positive` may not hold, because an earlier call may write behind a reference (`replace`) //~ counterexample
}

#[mordant::requires(*n > 0)]
#[mordant::ensures(*n > 0)] //~ not proved
fn at_exit(n: &u8) { //~ `ensures` may not hold, because an earlier call may write behind a reference (`at_exit > script`) //~ counterexample
    script()
}

#[mordant::ensures(implies!(n.is_some(), old(n.is_some())))] //~ not proved
fn at_entry(n: &Option<u8>) { //~ `ensures` may not hold, because an earlier call may write behind a reference (`at_entry > script`) //~ counterexample
    script()
}

#[mordant::ensures(result == 1)]
fn variant_is_gone(n: &mut Option<u8>) -> u8 {
    if let Some(it) = n {
        script();
        *it = 1; //~ not supported by `prove`: dereferencing a raw pointer
        return n.unwrap();
    }
    1
}

#[mordant::invariant(*self.0 > 0)] //~ the invariant of `stale_reference_parameter::Positive<'_>` may stop holding when what is behind a reference changes //~ counterexample
pub struct Positive<'a>(&'a u8);

#[mordant::requires(*n > 0)]
fn invariant_outlives_check(n: &u8) -> Positive<'_> {
    Positive(n)
}

#[mordant::invariant(self.0 > 0)]
pub struct Count(u8);

#[mordant::ensures(true)]
fn script_sees_broken_invariant(count: &mut Count) { //~ this function never returns
    count.0 = 0;
    script(); //~ the invariant of `stale_reference_parameter::Count` may not hold //~ counterexample
    count.0 = 1;
}

#[mordant::requires(counts.len() == 1)]
fn script_kept_pointer_to_item(mut counts: Vec<Count>) -> Vec<Count> { //~ this function never returns
    counts[0].0 = 0;
    script(); //~ the invariant of `alloc::vec::Vec<stale_reference_parameter::Count>` may not hold //~ counterexample
    counts[0].0 = 1;
    counts
}

#[mordant::leaf]
fn not_leaf() { //~ this `leaf` function may write a cell or call code that isn't `leaf`
    script()
}

#[mordant::requires(*n.get() > 0)] //~ not supported by `prove`: a reference that is read from a `Cell`
fn reference_in_cell(n: &Cell<&u8>, cell: &Cell<u8>) -> u8 {
    cell.set(0);
    positive(*n.get())
}

#[mordant::requires(!bytes.is_empty() && bytes[0] > 0)]
fn read_as_bytes(bytes: &[u8], cell: &Cell<u32>) -> u8 {
    cell.set(0);
    positive(bytes[0]) //~ `requires` of `positive` may not hold, because an earlier call may write behind a reference (`replace`) //~ counterexample
}

#[mordant::requires(*n > 0)]
fn read_as_other_number(n: &i16, cell: &Cell<u32>) -> i16 {
    cell.set(0);
    9 / *n //~ possible division by zero, because an earlier call may write behind a reference (`replace`) //~ counterexample
}

#[mordant::requires(*n == 1)]
fn read_across_cells(n: &u16, cells: &[Cell<u8>; 2]) -> u16 {
    cells[0].set(0);
    cells[1].set(0);
    9 / *n //~ possible division by zero, because an earlier call may write behind a reference (`replace`) //~ counterexample
}

#[mordant::requires(*n > 0)]
fn writes_other(n: &u8, other: &mut u8) -> u8 {
    *other = 0;
    9 / *n
}

pub fn passes_both(cell: &Cell<u8>) -> u8 {
    let (n, other) = unsafe { (&*cell.as_ptr(), &mut *cell.as_ptr()) };
    if *n == 0 {
        return 0;
    }
    writes_other(n, other) //~ not supported by `prove`: passing a `&mut` and a reference that may overlap it
}
