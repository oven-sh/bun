//! Code that Bun has compiled from C.

use bun_core::debug::target_of_call;
use std::sync::OnceLock;

use crate::compiled_frames::{describe_or_end_process, is_own_code, keep_own_segments};
use crate::draft::TraceSeed;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
use crate::unwind_tables::{Registers, Unwinder};

type Write<'a> = &'a mut dyn FnMut(&[u8]);

pub struct CCode {
    /// Takes no lock.
    pub is_code: fn(usize) -> bool,
    /// Of the start of a function of Bun: C calls it in place of one of a library. Takes no lock.
    pub is_stand_in: fn(usize) -> bool,
    pub describe_code_at: fn(usize, Write<'_>),
    /// In whole lines, if the thread is in the compiler. Takes no lock.
    pub describe_work_of_this_thread: fn(Write<'_>),
}

static KNOWN: OnceLock<CCode> = OnceLock::new();

pub fn report_crashes_in_c(known: CCode) {
    keep_own_segments();
    let _ = KNOWN.set(known);
}

pub(crate) fn is_c_code(address: usize) -> bool {
    KNOWN.get().is_some_and(|it| (it.is_code)(address))
}

pub(crate) fn write_work_of_this_thread(write: Write<'_>) {
    if let Some(known) = KNOWN.get() {
        (known.describe_work_of_this_thread)(write);
    }
}

fn is_known(address: usize) -> bool {
    is_c_code(address) || is_own_code(address)
}

pub(crate) struct Caller {
    pub(crate) return_address: usize,
    /// A call that is over may have left it behind.
    pub(crate) is_a_guess: bool,
}

/// In C or in Bun. Where no frame record leads there, a few pages are searched.
#[cfg(all(unix, target_arch = "x86_64"))]
pub(crate) fn caller_below_record(pc: usize, sp: usize, fp: usize) -> Option<Caller> {
    use bun_core::debug::{StackIterator, lowest_return_address};
    const BYTES_OF_LEAF: usize = 64;
    const BYTES_OF_FUNCTION: usize = 4 << 10;
    const BYTES_SEARCHED: usize = 16 << 10;
    let mut records = StackIterator::init(fp);
    let below_record = core::iter::from_fn(|| Some((records.fp.wrapping_sub(sp), records.next()?)))
        .take_while(|it| it.0 < BYTES_SEARCHED)
        .find(|it| cfg!(target_os = "macos") || is_known(it.1))
        .map_or(BYTES_SEARCHED, |it| it.0);
    let lowest = |most: usize, is_wanted: &dyn Fn(usize, &[usize]) -> bool| {
        lowest_return_address(sp, below_record.min(most), is_wanted)
    };
    let caller = |is_a_guess| {
        move |return_address| Caller {
            return_address,
            is_a_guess,
        }
    };
    // Only there can any address be read without harm.
    let is_looked_at = |it, _: &_| (cfg!(target_os = "linux") && it >= 8) || is_known(it);
    let of_leaf = lowest(BYTES_OF_LEAF, &is_looked_at).filter(|&it| is_known(it));
    let awaits_result = |it: usize, below: &[usize]| {
        let target = is_known(it).then(|| target_of_call(it)).flatten();
        target.filter(|&it| !is_c_code(it)).is_some_and(|target| {
            (below.iter().chain([&pc])).any(|place| place.wrapping_sub(target) < BYTES_OF_FUNCTION)
        })
    };
    let on_top = lowest(8, &|it, _| is_known(it));
    if is_own_code(pc) {
        let recorded = StackIterator::init(fp).next();
        return match recorded.is_some_and(|it| awaits_result(it, &[])) {
            true => None,
            false => lowest(BYTES_OF_LEAF, &|it, _| awaits_result(it, &[])).or(on_top),
        }
        .map(caller(false));
    } else if on_top.is_some() || of_leaf.is_some_and(|it| awaits_result(it, &[])) {
        return of_leaf.map(caller(false));
    }
    let likely = [
        lowest(BYTES_SEARCHED, &|it, _| awaits_result(it, &[])),
        of_leaf,
        lowest(BYTES_SEARCHED, &awaits_result),
    ];
    (likely.into_iter().flatten().find(|&it| is_c_code(it)))
        .map(caller(false))
        .or_else(|| lowest(BYTES_SEARCHED, &|it, _| is_c_code(it)).map(caller(true)))
        .or_else(|| of_leaf.map(caller(false)))
}

/// Those in C or in Bun. None if the frames between `at` and the first of them have no tables.
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
pub(crate) fn callers_through_libraries(mut at: Registers, out: &mut [usize]) -> &[usize] {
    const MOST_FRAMES: usize = 1 << 10;
    let (mut unwinder, mut count, mut has_met_one) = (Unwinder::INIT, 0, false);
    for _ in 0..MOST_FRAMES {
        let caller = match is_known(at.pc) {
            true => unwinder.caller_by_record(at),
            false => (unwinder.caller_by_table(at))
                .or_else(|| has_met_one.then(|| unwinder.caller_by_record(at))?),
        };
        has_met_one |= is_known(at.pc);
        let Some(caller) = caller.filter(|_| count < out.len()) else {
            break;
        };
        at = caller;
        if is_known(at.pc) {
            out[count] = at.pc + 1;
            count += 1;
        }
    }
    &out[..count]
}

/// The frames of a trace that are in C, from the innermost on.
#[derive(Default)]
pub(crate) struct Frames {
    addresses: [usize; 21],
    count: usize,
    /// No code of Bun runs inside of them.
    pub(crate) have_crashed: bool,
}

impl Frames {
    pub(crate) fn of(trace: &[usize], seed: TraceSeed<'_>) -> Frames {
        let mut it = Frames::default();
        let (Some(known), [pc, callers @ ..]) = (KNOWN.get(), trace) else {
            return it;
        };
        let mut room = [0; 20];
        let exact = seed.callers_through_libraries(&mut room);
        let callers = if exact.is_empty() { callers } else { exact };
        // A call may be the last instruction of a function.
        let recorded = callers.iter().map(|it| it.wrapping_sub(1));
        let called_by_record = (recorded.clone().find(|&it| is_known(it)))
            .filter(|&it| is_c_code(it) && !is_known(*pc))
            .and_then(|it| target_of_call(it + 1));
        let missed = (!is_c_code(*pc) && (exact.is_empty() || is_known(*pc)))
            .then(|| seed.caller_without_record())
            .flatten()
            .filter(|it| !it.is_a_guess || called_by_record.is_none_or(is_c_code));
        let all = (core::iter::once(*pc))
            .chain(missed.iter().map(|it| it.return_address.wrapping_sub(1)))
            .chain(recorded);
        let is_bun = |it| is_own_code(it) && !is_c_code(it);
        let is_bun_itself = |it| is_bun(it) && !(known.is_stand_in)(it);
        let innermost = all.clone().find(|&it| is_c_code(it));
        it.have_crashed = is_c_code(*pc)
            || called_by_record.is_some_and(|it| !is_bun_itself(it))
            || innermost.is_some_and(|it| match target_of_call(it + 1) {
                _ if missed.as_ref().is_some_and(|it| it.is_a_guess) => false,
                Some(target) if is_bun(target) => !is_bun_itself(target),
                _ => all.clone().find(|&it| is_known(it)) == innermost,
            });
        for address in all.filter(|&it| is_c_code(it)) {
            if it.count < it.addresses.len() && it.addresses[..it.count].last() != Some(&address) {
                it.addresses[it.count] = address;
                it.count += 1;
            }
        }
        it
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.count == 0
    }

    /// For a process that is crashing: the tables that are read may be what is broken.
    pub(crate) fn write(&self, write: Write<'_>) {
        let Some(known) = KNOWN.get().filter(|_| !self.is_empty()) else {
            return;
        };
        write(b"C code on the stack:\n");
        describe_or_end_process(|| {
            for &address in &self.addresses[..self.count] {
                write(b"  ");
                (known.describe_code_at)(address, write);
                write(b"\n");
            }
        });
        write(b"\n");
    }
}
