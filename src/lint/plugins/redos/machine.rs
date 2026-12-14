//! Counts the steps of a backtracking matcher without taking them all: what a choice costs at a position is remembered
//! (Davis, Servant and Lee, 2021). A step is an [`Instruction`].

use super::Budget;
use super::alphabet::{Letter, Letters, WIDE};
use super::interner::{Interner, Rows};
use super::pattern::{Direction, Pattern, Set};
use super::program::{Instruction, Pc, Program};
use rustc_hash::FxHashMap;

const UNSET: u32 = u32::MAX;
/// In place of the captures of a success.
const FAILED: u32 = u32::MAX;
/// How many positions share one hash lookup.
const PAGE: u32 = 16;

/// An index into [`Machine::ops`], and how many instructions it takes to get there and run it.
#[derive(Copy, Clone)]
struct Jump {
    to: u32,
    steps: u32,
}

impl Jump {
    /// Both in one, where the outcome of the first op is already known.
    fn then(self, next: Jump) -> Jump {
        Jump {
            steps: self.steps + next.steps,
            ..next
        }
    }
}

/// An [`Instruction`] for which it is known whether the iteration is still empty, so there is no `Enter` or `Leave`.
#[derive(Copy, Clone)]
enum Op {
    Fail,
    Accept,
    Read(Set, Jump),
    ReadBackward(Set, Jump),
    /// `can_repeat`: the matcher can get here twice with the same position and captures. Only that is worth remembering.
    Split {
        first: Jump,
        second: Jump,
        can_repeat: bool,
    },
    Look {
        body: Jump,
        yes: Jump,
        no: Jump,
    },
    Save {
        slot: u32,
        next: Jump,
    },
    Clear {
        group: u32,
        next: Jump,
    },
    Reference {
        direction: Direction,
        group: u32,
        next: Jump,
        if_empty: Jump,
    },
}

/// A `Split` or a `Look` that waits for a result.
#[derive(Copy, Clone)]
struct Frame {
    op: u32,
    at: u32,
    captures: u32,
    /// How many of [`Machine::open`] wait for more than this result.
    open: u32,
}

#[derive(Copy, Clone)]
pub(super) struct Run {
    pub(super) steps: u64,
    pub(super) work: usize,
    /// The matcher cannot tell these from the last letter of the input, so with each of them there, the run is the same.
    pub(super) last_letters: Letters<WIDE>,
}

pub(super) struct Machine<'a> {
    sets: &'a [Letters<WIDE>],
    ops: Vec<Op>,
    start: Jump,
    /// The start of each group in the low half of a word, and its end in the high half.
    captures: Rows,
    row: Vec<u64>,
    /// An op, captures, and a position divided by [`PAGE`].
    pages: Interner<(u32, u32, u32)>,
    /// The page that each op used last. It can be left over from another input.
    last_page: Vec<u32>,
    /// For each position of each page, an index into `results` plus one.
    known: Vec<[u32; PAGE as usize]>,
    /// The steps from a `Split` on, and the captures if it succeeds. While it is in `open`, the steps before it.
    results: Vec<(u64, u32)>,
    open: Vec<u32>,
    stack: Vec<Frame>,
}

fn compile(program: &Program) -> (Vec<Op>, Jump) {
    let mut numbers = vec![[UNSET; 2]; program.instructions.len()];
    // The ops that the matcher can get to twice in the same state.
    let mut repeated = Vec::new();
    let mut jump = |queue: &mut Vec<(Pc, bool)>, mut pc: Pc, mut is_empty: bool| {
        let mut steps = 1;
        loop {
            match program.instructions[pc as usize] {
                Instruction::Enter(next) => (pc, is_empty) = (next, true),
                Instruction::Leave(_) if is_empty => break,
                Instruction::Leave(next) | Instruction::Unsure(next) => pc = next,
                _ => break,
            }
            steps += 1;
        }
        let number = &mut numbers[pc as usize][usize::from(is_empty)];
        if *number == UNSET {
            *number = queue.len() as u32;
            queue.push((pc, is_empty));
        } else {
            repeated.push(*number);
        }
        Jump { to: *number, steps }
    };
    let (mut queue, mut ops) = (Vec::new(), Vec::new());
    let start = jump(&mut queue, program.start, false);
    while let Some(&(pc, is_empty)) = queue.get(ops.len()) {
        let mut to = |pc, is_empty| jump(&mut queue, pc, is_empty);
        ops.push(match program.instructions[pc as usize] {
            // Of the last three, `jump` only stops at a `Leave` that fails.
            Instruction::Fail
            | Instruction::Enter(_)
            | Instruction::Leave(_)
            | Instruction::Unsure(_) => Op::Fail,
            Instruction::Accept => Op::Accept,
            Instruction::Read {
                direction,
                set,
                next,
                ..
            } => match direction {
                Direction::Forward => Op::Read(set, to(next, false)),
                Direction::Backward => Op::ReadBackward(set, to(next, false)),
            },
            Instruction::Split(first, second) => Op::Split {
                first: to(first, is_empty),
                second: to(second, is_empty),
                can_repeat: false,
            },
            Instruction::Look { body, yes, no, .. } => Op::Look {
                body: to(body, false),
                yes: to(yes, is_empty),
                no: to(no, is_empty),
            },
            Instruction::Save { slot, next } => Op::Save {
                slot,
                next: to(next, is_empty),
            },
            Instruction::Clear { group, next } => Op::Clear {
                group,
                next: to(next, is_empty),
            },
            Instruction::Reference {
                direction,
                group,
                next,
            } => Op::Reference {
                direction,
                group,
                next: to(next, false),
                if_empty: to(next, is_empty),
            },
        });
    }
    for op in &ops {
        // These can make different captures the same.
        if let Op::Save { next, .. } | Op::Clear { next, .. } | Op::Look { yes: next, .. } = op {
            repeated.push(next.to);
        }
    }
    let mut is_done = vec![false; ops.len()];
    while let Some(op) = repeated.pop() {
        if std::mem::replace(&mut is_done[op as usize], true) {
            continue;
        }
        match &mut ops[op as usize] {
            Op::Fail | Op::Accept | Op::Save { .. } | Op::Clear { .. } => {}
            Op::Split { can_repeat, .. } => *can_repeat = true,
            Op::Read(_, next) | Op::ReadBackward(_, next) => repeated.push(next.to),
            Op::Look { body, no, .. } => repeated.extend([body.to, no.to]),
            Op::Reference { next, if_empty, .. } => repeated.extend([next.to, if_empty.to]),
        }
    }
    (ops, start)
}

fn text_of(input: &[Letter], group: u64) -> Option<&[Letter]> {
    input.get(group as u32 as usize..(group >> 32) as usize)
}

impl<'a> Machine<'a> {
    pub(super) fn new(pattern: &'a Pattern, program: &Program) -> Machine<'a> {
        let (ops, start) = compile(program);
        Machine {
            sets: &pattern.alphabet.sets,
            last_page: vec![0; ops.len()],
            ops,
            start,
            captures: Rows::new(pattern.groups.len()),
            row: vec![0; pattern.groups.len()],
            pages: Interner::new(),
            known: Vec::new(),
            results: Vec::new(),
            open: Vec::new(),
            stack: Vec::new(),
        }
    }

    /// The result of a `Split`. If there is none yet, the next one is remembered.
    #[inline]
    fn recall(&mut self, op: u32, at: u32, captures: u32, steps: u64) -> Option<(u64, u32)> {
        let (key, page) = ((op, captures, at / PAGE), &mut self.last_page[op as usize]);
        if self.pages.items.get(*page as usize) != Some(&key) {
            *page = self.pages.intern(key);
            if *page as usize == self.known.len() {
                self.known.push([0; PAGE as usize]);
            }
        }
        let known = &mut self.known[*page as usize][(at % PAGE) as usize];
        if *known != 0 {
            return Some(self.results[*known as usize - 1]);
        }
        self.open.push(self.results.len() as u32);
        self.results.push((steps, FAILED));
        *known = self.results.len() as u32;
        None
    }

    fn with_group(&mut self, captures: u32, group: u32, value: u64) -> u32 {
        let old = self.captures.get(captures);
        if old[group as usize] == value {
            return captures;
        }
        self.row.copy_from_slice(old);
        self.row[group as usize] = value;
        self.captures.intern(&self.row)
    }

    /// At least 1 step. It stops counting above `max_steps`.
    pub(super) fn run(&mut self, input: &[Letter], max_steps: u64, budget: &Budget) -> Option<Run> {
        self.captures.clear();
        self.pages.clear();
        self.known.clear();
        self.results.clear();
        self.open.clear();
        self.stack.clear();
        self.row.fill(u64::MAX);
        let (mut jump, mut at, mut captures) = (self.start, 0u32, self.captures.intern(&self.row));
        // Threads that captured the same text in different places go on alike.
        let mut first_capture = FxHashMap::default();
        let (mut steps, mut work, max_work) = (0u64, 0, budget.left());
        let sets = self.sets;
        let (&last, rest) = input.split_last()?;
        let mut last_letters = !Letters::NONE;
        let mut reads = |set: Set, at: u32| {
            let set = &sets[set as usize];
            match rest.get(at as usize) {
                Some(&letter) => set.has(letter),
                None if at as usize == rest.len() => {
                    last_letters = last_letters & set.side_of(last);
                    set.has(last)
                }
                None => false,
            }
        };
        'run: while steps < max_steps {
            let result = loop {
                steps += u64::from(jump.steps);
                work += jump.steps as usize;
                if work > max_work {
                    break 'run;
                }
                let op = jump.to;
                jump = match self.ops[op as usize] {
                    Op::Accept => break captures,
                    Op::Read(set, next) if reads(set, at) => {
                        at += 1;
                        next
                    }
                    Op::ReadBackward(set, next) if reads(set, at.wrapping_sub(1)) => {
                        at -= 1;
                        next
                    }
                    Op::Fail | Op::Read(..) | Op::ReadBackward(..) => break FAILED,
                    Op::Split {
                        first,
                        second,
                        can_repeat,
                    } => {
                        if can_repeat
                            && let Some((more, result)) = self.recall(op, at, captures, steps)
                        {
                            steps += more;
                            break result;
                        }
                        let frame = Frame {
                            op,
                            at,
                            captures,
                            open: self.open.len() as u32,
                        };
                        match self.ops[first.to as usize] {
                            Op::Read(set, next) if reads(set, at) => {
                                self.stack.push(frame);
                                at += 1;
                                first.then(next)
                            }
                            Op::Read(..) => first.then(second),
                            _ => {
                                self.stack.push(frame);
                                first
                            }
                        }
                    }
                    Op::Look { body, .. } => {
                        self.stack.push(Frame {
                            op,
                            at,
                            captures,
                            open: self.open.len() as u32,
                        });
                        body
                    }
                    Op::Save { slot, next } => {
                        let (group, shift) = (slot / 2, slot % 2 * 32);
                        let other_end = self.captures.get(captures)[group as usize]
                            & !(u64::from(UNSET) << shift);
                        let mut value = other_end | (u64::from(at) << shift);
                        let text = text_of(input, value);
                        work += text.map_or(0, |it| it.len() / 32) + self.row.len() * 2;
                        // Most captures are thrown away by the next instruction.
                        if !matches!(self.ops[next.to as usize], Op::Read(set, _) if !reads(set, at))
                        {
                            if let Some(text) = text {
                                value = *first_capture.entry(text).or_insert(value);
                            }
                            captures = self.with_group(captures, group, value);
                        }
                        next
                    }
                    Op::Clear { group, next } => {
                        work += self.row.len() * 2;
                        captures = self.with_group(captures, group, u64::MAX);
                        next
                    }
                    Op::Reference {
                        direction,
                        group,
                        next,
                        if_empty,
                    } => {
                        let captured = text_of(input, self.captures.get(captures)[group as usize])
                            .unwrap_or_default();
                        let to = match direction {
                            Direction::Forward => at + captured.len() as u32,
                            Direction::Backward => at.wrapping_sub(captured.len() as u32),
                        };
                        let Some(text) = input.get(at.min(to) as usize..at.max(to) as usize) else {
                            break FAILED;
                        };
                        let same = text
                            .iter()
                            .zip(captured)
                            .take_while(|(a, b)| a == b)
                            .count();
                        work += same / 8;
                        steps += same as u64;
                        if same < captured.len() {
                            break FAILED;
                        }
                        at = to;
                        if same == 0 { if_empty } else { next }
                    }
                };
            };
            (jump, at, captures) = loop {
                let Some(frame) = self.stack.pop() else {
                    break 'run;
                };
                for &index in &self.open[frame.open as usize..] {
                    let known = &mut self.results[index as usize];
                    *known = (steps - known.0, result);
                }
                self.open.truncate(frame.open as usize);
                match self.ops[frame.op as usize] {
                    Op::Split { second: other, .. } | Op::Look { no: other, .. }
                        if result == FAILED =>
                    {
                        break (other, frame.at, frame.captures);
                    }
                    Op::Look { yes, .. } => break (yes, frame.at, result),
                    _ => {}
                }
            };
        }
        budget.spend(work)?;
        // Captured texts are compared, so it also matters which other letters of the input the last one equals.
        if !self.row.is_empty() {
            let mut others = Letters::NONE;
            rest.iter().for_each(|it| others.insert(*it));
            last_letters = if others.has(last) {
                Letters::only(last)
            } else {
                last_letters & !others
            };
        }
        Some(Run {
            steps,
            work,
            last_letters,
        })
    }
}
