//! One instruction for two accesses, or for an access and a step of the pointer.
use super::emit::{Emitter, written_by};
use super::*;
use crate::a64::{ADD_IMM, SUB_IMM, WIDE};
use crate::opt::func::{NOT_WITH_HIGHER, NOT_WITH_LOWER};
use crate::opt::mir::*;

const WINDOW: usize = 16;
const WIDE_WINDOW: usize = 96;

#[derive(Copy, Clone)]
pub(super) struct Access {
    pub(super) ins: u32,
    pub(super) log: u8,
    pub(super) register: u8,
    pub(super) base: u8,
    pub(super) offset: i32,
    pub(super) is_load: bool,
    /// To which nothing points.
    pub(super) is_of_slot: bool,
}

#[derive(Copy, Clone)]
pub(super) struct Step {
    pub(super) by: i32,
    pub(super) is_ahead: bool,
}

#[derive(Copy, Clone)]
pub(super) struct Joined {
    pub(super) first: Access,
    /// The register for what lies behind it.
    pub(super) second: Option<u8>,
    pub(super) step: Option<Step>,
}

impl Joined {
    pub(super) fn written(&self) -> u64 {
        let loaded = one(self.first.register) | self.second.map_or(0, one);
        (self.first.is_load as u64 * loaded) | self.step.map_or(0, |_| one(self.first.base))
    }
    fn names(&self, r: u8) -> bool {
        self.first.register == r || self.second == Some(r)
    }
    fn takes(&self, by: i32) -> bool {
        match self.second {
            None => (-256..256).contains(&by),
            Some(_) => {
                by % (1 << self.first.log) == 0 && (-64..64).contains(&(by >> self.first.log))
            }
        }
    }
}

#[derive(Copy, Clone)]
enum Memory {
    Untouched,
    At(Access),
    // In a way that is not known any better.
    Loaded,
    Stored,
}

/// What an instruction touches.
#[derive(Copy, Clone)]
struct Touch {
    reads: u64,
    writes: u64,
    memory: Memory,
    is_barrier: bool,
}

impl Touch {
    fn of(e: &Emitter<'_>, d: &MInst) -> Touch {
        // Others use that register without telling.
        let access = e.access_of(d).filter(|it| it.register != super::X16);
        let all = e.code.operands_of(d);
        let read = all.iter().filter(|it| it.how & USE != 0 && it.r < IN_SLOT);
        let is_plain = match d.op {
            LABEL | COPIES | NUMBER | WORD | CHANGE | TESTED | READ | WRITE | ADDRESS | PAGE
            | MOVE => true,
            PATTERN => e.only_computes(d),
            _ => false,
        };
        let is_between_places = d.op == MOVE
            && access.is_none()
            && (all[0].r >= IN_SLOT || (IN_SLOT..REMADE).contains(&all[1].r));
        let [reads, writes] = match d.op {
            COPIES => [0; 2],
            _ => [
                read.fold(0, |all, it| all | one(it.r as u8)),
                written_by(all),
            ],
        };
        Touch {
            reads,
            writes,
            memory: match (access, d.op) {
                (Some(it), _) => Memory::At(it),
                (_, READ) => Memory::Loaded,
                (_, MOVE) if all[1].r >= REMADE => Memory::Loaded,
                (_, WRITE) => Memory::Stored,
                _ => Memory::Untouched,
            },
            is_barrier: !is_plain
                || is_between_places
                || (matches!(d.op, WORD | READ | WRITE) && d.form & IS_VOLATILE != 0),
        }
    }
    fn access(&self) -> Option<Access> {
        match self.memory {
            Memory::At(it) => Some(it),
            Memory::Untouched | Memory::Loaded | Memory::Stored => None,
        }
    }
    /// The base of the access has not changed.
    fn lets_pass(&self, it: &Access) -> bool {
        let size = |it: &Access| 1 << it.log;
        let registers = if it.is_load {
            self.reads | self.writes
        } else {
            self.writes
        };
        registers & one(it.register) == 0
            && match self.memory {
                Memory::At(other) if other.is_load && it.is_load => true,
                Memory::At(other) if other.base == it.base => {
                    other.offset + size(&other) <= it.offset || it.offset + size(it) <= other.offset
                }
                Memory::At(other) => other.is_of_slot || it.is_of_slot,
                Memory::Untouched => true,
                Memory::Loaded => it.is_of_slot || it.is_load,
                Memory::Stored => it.is_of_slot,
            }
    }
}

fn step_of(e: &Emitter<'_>, d: &MInst, base: u8) -> Option<i32> {
    let (all, by) = (e.code.operands_of(d), (d.imm >> 10 & 0xfff) as i32);
    let is_it = d.op == WORD && d.x == D | N && all[0].r == base as Loc && all[1].r == base as Loc;
    match d.imm & !(0xfff << 10) {
        it if is_it && it == (WIDE | ADD_IMM) as i64 => Some(by),
        it if is_it && it == (WIDE | SUB_IMM) as i64 => Some(-by),
        _ => None,
    }
}

fn joined_at(all: &[Result<Joined, bool>], touches: &[Touch], i: usize) -> Option<Joined> {
    match all[i] {
        Ok(it) => Some(it),
        Err(stays) => touches[i].access().filter(|_| stays).map(|first| Joined {
            first,
            second: None,
            step: None,
        }),
    }
}

/// For each instruction: what stands in its place, or else whether it stays.
pub(super) fn join(e: &Emitter<'_>, insts: &[MInst]) -> Vec<Result<Joined, bool>> {
    let mut all = vec![Err(true); insts.len()];
    if !insts.iter().any(|d| matches!(d.op, READ | WRITE | MOVE)) {
        return all;
    }
    let mut touches: Vec<Touch> = insts.iter().map(|d| Touch::of(e, d)).collect();
    for i in 0..insts.len() {
        let (Some(a), Err(true)) = (touches[i].access().filter(|it| it.log >= 2), all[i]) else {
            continue;
        };
        if touches[i].writes & one(a.base) != 0 {
            continue;
        }
        for j in i + 1..insts.len().min(i + WINDOW) {
            let it = touches[j];
            if let (Some(b), Err(true)) = (it.access(), all[j])
                && (a.ins, a.base) == (b.ins, b.base)
                && (a.offset - b.offset).abs() == 1 << a.log
                && !(a.is_load && a.register == b.register)
            {
                let (first, second) = if a.offset < b.offset { (a, b) } else { (b, a) };
                let is_split = {
                    let (low, high) = if a.offset < b.offset { (i, j) } else { (j, i) };
                    e.stays_apart(&insts[low], NOT_WITH_HIGHER)
                        || e.stays_apart(&insts[high], NOT_WITH_LOWER)
                };
                let both = Joined {
                    first,
                    second: Some(second.register),
                    step: None,
                };
                let pass = |it: &Access| touches[i + 1..j].iter().all(|other| other.lets_pass(it));
                let goes_down = !a.is_load && pass(&a);
                if both.takes(first.offset) && !is_split && (goes_down || pass(&b)) {
                    let (at, gone) = if goes_down { (j, i) } else { (i, j) };
                    (all[at], all[gone]) = (Ok(both), Err(false));
                    let [x, y] = [touches[i], touches[j]];
                    touches[at] = Touch {
                        reads: x.reads | y.reads,
                        writes: x.writes | y.writes,
                        memory: match a.is_load {
                            true => Memory::Loaded,
                            false => Memory::Stored,
                        },
                        ..x
                    };
                    touches[gone] = Touch {
                        reads: 0,
                        writes: 0,
                        memory: Memory::Untouched,
                        ..x
                    };
                    if a.is_of_slot || b.is_of_slot {
                        touches[at].is_barrier = true;
                    }
                    break;
                }
            }
            if it.is_barrier || it.writes & one(a.base) != 0 {
                break;
            }
        }
    }
    for i in 0..insts.len() {
        let Some(it) = joined_at(&all, &touches, i) else {
            continue;
        };
        let (base, offset) = (it.first.base, it.first.offset);
        if base == SP || it.names(base) {
            continue;
        }
        let is_in_the_way = |j: &usize| {
            touches[*j].is_barrier || (touches[*j].reads | touches[*j].writes) & one(base) != 0
        };
        let can_follow = |j: &usize| {
            let other = joined_at(&all, &touches, *j).filter(|_| offset == 0);
            !touches[*j].is_barrier
                && other.is_some_and(|it| it.first.base == base && !it.names(base))
        };
        let step_at = |j: usize| {
            Some((
                j,
                step_of(e, &insts[j], base)
                    .filter(|&by| it.takes(by) && matches!(all[j], Err(true)))?,
            ))
        };
        let mut others = (i + 1..insts.len().min(i + WIDE_WINDOW)).filter(is_in_the_way);
        let moved = |j: usize, by: i32| {
            let mut it = joined_at(&all, &touches, j).expect("is one");
            it.first.offset -= by;
            (j, it)
        };
        let behind = others.clone().find(|j| !can_follow(j)).and_then(step_at);
        let followers: Vec<(usize, Joined)> = behind.map_or(Vec::new(), |(_, by)| {
            let before = others.by_ref().take_while(can_follow);
            before.map(|j| moved(j, by)).collect()
        });
        let behind = behind.filter(|_| followers.iter().all(|(_, it)| it.takes(it.first.offset)));
        let ahead = || {
            (i.saturating_sub(WINDOW)..i)
                .rev()
                .find(is_in_the_way)
                .and_then(step_at)
        };
        let (j, by, is_ahead) = match behind {
            Some((j, by)) if offset == 0 || offset == by => {
                for (at, it) in followers {
                    all[at] = Ok(it);
                }
                (j, by, offset != 0)
            }
            _ if offset == 0
                && let Some((j, by)) = ahead() =>
            {
                (j, by, true)
            }
            _ => continue,
        };
        (all[i], all[j]) = (
            Ok(Joined {
                step: Some(Step { by, is_ahead }),
                ..it
            }),
            Err(false),
        );
        touches[i].writes |= one(base);
        (touches[j].reads, touches[j].writes) = (0, 0);
    }
    all
}
