// edition:2024
#![allow(dead_code, mordant_state, mordant_checks, mordant_errors, mordant_duplication)]

use std::cell::Cell;

fn take(_: Vec<u8>) {}

fn look(it: &[u8]) -> bool {
    it.len() > 3
}

fn early_return(name: &[u8], skip: bool) {
    let copy = name.to_vec();
    if skip {
        return;
    }
    take(copy);
}

fn next_round(names: &[(String, bool)], out: &mut Vec<String>) {
    for (name, is_on) in names {
        let text = format!("{name}=");
        if !is_on {
            continue;
        }
        out.push(text);
    }
}

fn right_of_and(name: &[u8], wanted: bool) -> bool {
    let joined = [name, b"/"].concat();
    wanted && look(&joined)
}

fn only_for_failure(path: &str, size: usize) -> Result<usize, String> {
    let message = path.to_owned();
    if size < 10 {
        return Ok(size);
    }
    Err(message)
}

fn never_read(name: &[u8]) -> usize {
    let kept = Some(name.to_vec());
    let _ = kept;
    name.len()
}

#[derive(Clone)]
struct Options {
    names: Vec<String>,
    depth: u8,
}

fn owns_through_a_field(options: &Options, out: &mut Vec<Options>) {
    let copy = options.clone();
    if options.depth == 0 {
        return;
    }
    out.push(copy);
}

mod text {
    pub struct Shared(pub *const u8);
    pub struct Utf8(*mut u8);

    impl Shared {
        pub fn to_utf8(&self) -> Utf8 {
            Utf8(self.0.cast_mut())
        }
    }

    impl Utf8 {
        pub fn is_null(&self) -> bool {
            self.0.is_null()
        }
    }

    impl Drop for Utf8 {
        fn drop(&mut self) {
            self.0 = std::ptr::null_mut();
        }
    }
}

fn acts(count: &Cell<u8>) -> bool {
    count.set(count.get().wrapping_add(1));
    count.get() > 3
}

fn configured(name: &text::Shared, count: &Cell<u8>) -> bool {
    let utf8 = name.to_utf8();
    if acts(count) {
        return false;
    }
    utf8.is_null()
}

// The rest is quiet.

fn made_after(name: &[u8], skip: bool) {
    if skip {
        return;
    }
    take(name.to_vec());
}

fn dropped_by_failure(name: &[u8], size: Result<u8, u8>, bad: bool) -> Result<u8, u8> {
    let copy = name.to_vec();
    let size = size?;
    if bad {
        return Err(0);
    }
    take(copy);
    Ok(size)
}

fn dropped_by_none(name: &[u8], bad: bool) -> Option<Vec<u8>> {
    let copy = name.to_vec();
    if bad {
        return None;
    }
    Some(copy)
}

fn report_fault() {}

fn dropped_after_report(name: &[u8], bad: bool) {
    let copy = name.to_vec();
    if bad {
        report_fault();
        return;
    }
    take(copy);
}

fn for_a_loop(name: &[u8], rounds: &[u8]) -> usize {
    let copy = name.to_vec();
    let mut sum = 0;
    for _ in rounds {
        sum += usize::from(look(&copy));
    }
    sum
}

fn source_changes(names: &mut Vec<u8>) {
    let before = names.clone();
    names.push(0);
    if names.len() > 9 {
        return;
    }
    take(before);
}

fn source_moves(name: Vec<u8>, skip: bool) {
    let copy = name.clone();
    take(name);
    if skip {
        return;
    }
    take(copy);
}

fn call_changes_its_source(names: &mut Vec<u8>, skip: bool) {
    let all: Vec<u8> = names.drain(..).collect();
    if skip {
        return;
    }
    take(all);
}

fn runs_a_closure(ids: &[u8], count: &Cell<u8>, skip: bool) {
    let sent: Vec<u8> = ids.iter().map(|&id| id ^ u8::from(acts(count))).collect();
    if skip {
        return;
    }
    take(sent);
}

fn argument_acts(count: &Cell<u8>) -> usize {
    let id = acts(count).to_string();
    let _ = id;
    0
}

struct View(*const u8, usize);

impl View {
    fn bytes(&self) -> &[u8] {
        // SAFETY: whoever makes a view keeps the bytes alive.
        unsafe { std::slice::from_raw_parts(self.0, self.1) }
    }
}

fn other_code_can_change_it(view: &View, count: &Cell<u8>) {
    let copy = view.bytes().to_vec();
    if acts(count) {
        return;
    }
    take(copy);
}

fn call_can_fail(all: &[&str], skip: bool) -> Result<(), std::num::ParseIntError> {
    let parsed = all.iter().map(|it| it.parse()).collect::<Result<Vec<u8>, _>>()?;
    if skip {
        return Ok(());
    }
    take(parsed);
    Ok(())
}

fn set_in_two_places(name: &[u8], long: bool) -> bool {
    let copy = if long { Vec::new() } else { name.to_vec() };
    !long && look(&copy)
}

fn several_arms(name: &[u8], kind: u8, a: &mut Vec<Vec<u8>>, b: &mut Vec<Vec<u8>>) {
    let copy = name.to_vec();
    match kind {
        0 => a.push(copy),
        1 => b.push(copy),
        _ => {}
    }
}

fn middle_of_a_condition(name: &[u8], skip: bool) {
    let copy = name.to_vec();
    if skip || copy.is_empty() {
        return;
    }
    take(copy);
}

fn counted(shared: &std::rc::Rc<Vec<u8>>, out: &mut Vec<std::rc::Rc<Vec<u8>>>, skip: bool) {
    let more = shared.clone();
    if skip {
        return;
    }
    out.push(more);
}

fn held_on_purpose(name: &[u8]) -> usize {
    let _ballast = name.to_vec();
    name.len()
}

fn read_by_another_build(name: &[u8]) -> usize {
    let copy = name.to_vec();
    if cfg!(target_os = "none") {
        take(copy);
    }
    name.len()
}

#[allow(made_then_dropped, reason = "the time that this takes must not depend on `skip`")]
fn allowed(name: &[u8], skip: bool) {
    let copy = name.to_vec();
    if skip {
        return;
    }
    take(copy);
}

fn main() {}
