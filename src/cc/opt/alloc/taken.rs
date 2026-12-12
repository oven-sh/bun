//! Which registers are in use when.
use super::Segment;
use crate::opt::mir::one;

const GROUP: u32 = 64;
const CHUNK: u32 = 1024;

pub(super) struct Taken {
    /// By position: by pieces, unless they fill the group, and by instructions that have no choice.
    at: Vec<[u64; 2]>,
    /// By group: all of the above, and by pieces that fill it.
    groups: Vec<[u64; 3]>,
    /// By chunk and register: the start, the end and the piece.
    pieces: Vec<Vec<[u32; 3]>>,
}

/// Cut at the multiples of `size`.
fn cut([start, end]: Segment, size: u32) -> impl DoubleEndedIterator<Item = Segment> {
    let all = start / size..end.div_ceil(size);
    all.map(move |i| [start.max(i * size), end.min(i * size + size)])
}

impl Taken {
    pub(super) fn new(positions: usize) -> Taken {
        Taken {
            at: vec![[0; 2]; positions.next_multiple_of(GROUP as usize)],
            groups: vec![[0; 3]; positions.div_ceil(GROUP as usize)],
            pieces: vec![Vec::new(); positions.div_ceil(CHUNK as usize) * 64],
        }
    }
    pub(super) fn fix(&mut self, position: u32, registers: u64) {
        self.at[position as usize][1] |= registers;
        self.groups[(position / GROUP) as usize][1] |= registers;
    }
    pub(super) fn fixed_at(&self, position: u32) -> u64 {
        self.at[position as usize][1]
    }
    /// By pieces and by instructions.
    #[inline]
    pub(super) fn during(&self, segment: Segment) -> [u64; 2] {
        let mut all = [0; 2];
        for [start, end] in cut(segment, GROUP) {
            let group = self.groups[(start / GROUP) as usize];
            all[0] |= group[2];
            if end - start == GROUP {
                all = [all[0] | group[0], all[1] | group[1]];
            } else {
                for it in &self.at[start as usize..end as usize] {
                    all = [all[0] | it[0], all[1] | it[1]];
                }
            }
        }
        all
    }
    /// The positions at which an instruction has to have it.
    pub(super) fn fixed_during(&self, segment: Segment, register: u8) -> impl Iterator<Item = u32> {
        let has_any =
            move |it: &Segment| self.groups[(it[0] / GROUP) as usize][1] & one(register) != 0;
        let positions = cut(segment, GROUP)
            .filter(has_any)
            .flat_map(|it| it[0]..it[1]);
        positions.filter(move |&it| self.at[it as usize][1] & one(register) != 0)
    }
    fn is_taken_at(&self, position: u32, registers: u64) -> bool {
        let (it, group) = (
            self.at[position as usize],
            self.groups[(position / GROUP) as usize],
        );
        (it[0] | it[1] | group[2]) & registers != 0
    }
    /// The first and the last position at which one of them is not free.
    pub(super) fn ends_during(&self, segment: Segment, registers: u64) -> Option<[u32; 2]> {
        let has_any = |it: &Segment| {
            let [a, b, c] = self.groups[(it[0] / GROUP) as usize];
            (a | b | c) & registers != 0
        };
        let positions = cut(segment, GROUP)
            .filter(has_any)
            .flat_map(|it| it[0]..it[1]);
        let mut taken = positions.filter(|&it| self.is_taken_at(it, registers));
        let first = taken.next()?;
        Some([first, taken.next_back().unwrap_or(first)])
    }
    fn list(&self, position: u32, register: u8) -> usize {
        (position / CHUNK) as usize * 64 + register as usize
    }
    pub(super) fn pieces_during(
        &self,
        segment: Segment,
        register: u8,
    ) -> impl Iterator<Item = u32> {
        cut(segment, CHUNK).flat_map(move |[start, end]| {
            let list = &self.pieces[self.list(start, register)];
            let first = list.partition_point(|it| it[1] <= start);
            list[first..]
                .iter()
                .take_while(move |it| it[0] < end)
                .map(|it| it[2])
        })
    }
    pub(super) fn take(&mut self, segment: Segment, register: u8, piece: u32) {
        for [start, end] in cut(segment, GROUP) {
            let group = &mut self.groups[(start / GROUP) as usize];
            if end - start == GROUP {
                group[2] |= one(register);
            } else {
                group[0] |= one(register);
                (self.at[start as usize..end as usize].iter_mut())
                    .for_each(|it| it[0] |= one(register));
            }
        }
        for [start, end] in cut(segment, CHUNK) {
            let list = self.list(start, register);
            let list = &mut self.pieces[list];
            list.insert(
                list.partition_point(|it| it[0] < start),
                [start, end, piece],
            );
        }
    }
    pub(super) fn release(&mut self, segment: Segment, register: u8) {
        for [start, end] in cut(segment, GROUP) {
            let group = &mut self.groups[(start / GROUP) as usize];
            if end - start == GROUP {
                group[2] &= !one(register);
            } else {
                (self.at[start as usize..end as usize].iter_mut())
                    .for_each(|it| it[0] &= !one(register));
                let all = &self.at[(start / GROUP * GROUP) as usize..][..GROUP as usize];
                group[0] = all.iter().fold(0, |all, it| all | it[0]);
            }
        }
        for [start, _] in cut(segment, CHUNK) {
            let list = self.list(start, register);
            let list = &mut self.pieces[list];
            list.remove(list.partition_point(|it| it[0] < start));
        }
    }
}
