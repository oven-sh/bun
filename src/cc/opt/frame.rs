//! Where the variables lie that have stayed in memory.
use super::func::{Func, Home};
use super::mir::{AT_SLOT, Code};

pub(super) struct Variables {
    offsets: Vec<u32>,
    /// A multiple of 16.
    pub(super) bytes: u32,
}

impl Variables {
    /// Scopes that do not overlap share the stack.
    pub(super) fn of(f: &Func, code: &Code) -> Option<Variables> {
        const MOST_BYTES: u64 = 1 << 30;
        let mut is_used = vec![false; f.slots.len()];
        let insts = code
            .insts
            .iter()
            .chain(code.remakes.iter().map(|it| &it.inst));
        insts
            .filter(|d| d.m.at == AT_SLOT)
            .for_each(|d| is_used[d.m.symbol as usize] = true);
        code.slots_of_patterns
            .iter()
            .for_each(|&it| is_used[it as usize] = true);
        let in_frame = |&slot: &usize| is_used[slot] && f.slots[slot].home == Home::Frame;
        let mut slots: Vec<usize> = (0..f.slots.len()).filter(in_frame).collect();
        slots.sort_by_key(|&it| f.slots[it].size);
        let (mut offsets, mut sizes) = (vec![0; f.slots.len()], vec![0u64; f.scopes.len()]);
        for &slot in &slots {
            let it = f.slots[slot];
            let align = if it.size >= 16 { 16 } else { it.align.min(16) };
            let size = &mut sizes[it.scope as usize];
            offsets[slot] = size.next_multiple_of(align as u64);
            *size = offsets[slot] + it.size as u64;
        }
        let (mut starts, mut bytes) = (vec![0u64; sizes.len()], sizes[0]);
        for scope in 1..sizes.len() {
            let parent = f.scopes[scope] as usize;
            starts[scope] = starts[parent] + sizes[parent].next_multiple_of(16);
            bytes = bytes.max(starts[scope] + sizes[scope]);
        }
        slots
            .into_iter()
            .for_each(|it| offsets[it] += starts[f.slots[it].scope as usize]);
        (bytes <= MOST_BYTES).then(|| Variables {
            offsets: offsets.into_iter().map(|it| it as u32).collect(),
            bytes: bytes.next_multiple_of(16) as u32,
        })
    }
    /// From the first of them, or else from the first argument on the stack.
    pub(super) fn place_of(&self, f: &Func, slot: u32) -> Result<i32, i32> {
        match f.slots[slot as usize].home {
            Home::Frame => Ok(self.offsets[slot as usize] as i32),
            Home::Incoming(offset) => Err(offset as i32),
        }
    }
}
