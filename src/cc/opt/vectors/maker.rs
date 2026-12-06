//! Makes the values that lie in vector registers, and counts what they cost.
use crate::asm::{MEANING, MEANS_SPLAT, OF_OPTIMIZER, Patterns, SHIFT_OF_SIZE};
use crate::features::Features;
use crate::ir::*;
use crate::opt::func::*;
use crate::target::Arch;
use crate::vector::Registers;

pub(super) struct Maker<'a> {
    pub(super) f: &'a mut Func,
    pub(super) patterns: &'a mut Patterns,
    pub(super) features: Features,
    /// Goes into `fl`.
    pub(super) takes_avx2: u8,
    /// Of what changes in the loop.
    pub(super) rank: u16,
    pub(super) cost: u32,
}

fn cost_of(description: &str) -> u32 {
    let own = |line: &[u8]| {
        let has = |word: &[u8]| bun_highway::memmem(line, word).is_some();
        match () {
            () if has(b"div") || has(b"sqrt") => 8,
            () if has(b"pmulld") || has(b"pmullq") || has(b"cvt") || has(b"maskmov") => 2,
            () => 1,
        }
    };
    let (mut rest, mut sum) = (description.as_bytes(), 0);
    while !rest.is_empty() {
        let end = bun_highway::index_of_any_char(rest, b";\n").unwrap_or(rest.len());
        if bun_highway::index_of_char(&rest[..end], b'|').is_some() {
            break;
        }
        sum += if end == 0 { 0 } else { own(&rest[..end]) };
        rest = &rest[rest.len().min(end + 1)..];
    }
    sum.max(1)
}

impl Maker<'_> {
    /// It stands in a block. `parts` is the number of results, which is not one.
    pub(super) fn with_effects(&mut self, description: &str, operands: &[V], parts: u32) -> Inst {
        let pattern = self
            .patterns
            .described_by(description.as_bytes(), self.f.target.arch);
        let pattern = pattern.expect("makes sense");
        let (effects, at) = (self.patterns.at(pattern).effects, self.f.extra.n());
        self.f.extra.extend(operands);
        match parts.checked_sub(1) {
            None => self.f.extra.push(VOID as u32),
            Some(more) => {
                self.f.extra.push(V128 as u32 | more << 8);
                (0..more).for_each(|_| self.f.extra.push(V128 as u32));
            }
        }
        Inst::new(
            INSN,
            VOID,
            effects as u8,
            pattern | OF_OPTIMIZER,
            at,
            operands.len() as u32,
        )
        .with(STAYS)
    }
}

impl Registers for Maker<'_> {
    fn arch(&self) -> Arch {
        self.f.target.arch
    }
    fn features_with(&self, _: u8) -> Features {
        self.features
    }
    fn type_of(&self, n: V) -> u8 {
        self.f.ty(n)
    }
    fn is_load(&self, _: V) -> bool {
        false
    }
    fn number_in(&self, n: V) -> Option<i64> {
        self.f.constant(n)
    }
    fn number(&mut self, number: i64) -> V {
        self.f.int(I32, number)
    }
    fn scalar(&mut self, op: u8, a: V, b: V) -> V {
        self.f.bin(op, I32, a, b)
    }
    fn ext(&mut self, mt: u8, n: V) -> V {
        self.f.un(EXT, I32, mt, n)
    }
    fn insn(&mut self, ty: u8, description: &str, operands: &[V]) -> V {
        let arch = self.arch();
        let pattern = self.patterns.described_by(description.as_bytes(), arch);
        let pattern = pattern.expect("makes sense");
        let effects = self.patterns.at(pattern).effects;
        if effects & P_KEEPS_BITS != 0 {
            return self.f.un(BITCAST, ty, 0, operands[0]);
        } else if let Some(same) = self.f.what_zero_leaves(ty, effects, operands) {
            return same;
        } else if effects & MEANING == MEANS_SPLAT
            && let Some(bytes) = self.bytes_of_constant(operands[0])
        {
            let size = 1 << (effects >> SHIFT_OF_SIZE & 7);
            return (self as &mut dyn Registers).repeated(ty, &bytes[..size]);
        }
        let (f, number) = (&mut *self.f, pattern | OF_OPTIMIZER);
        let (at, first_new) = (f.extra.n(), f.insts.n());
        f.extra.extend(operands);
        f.extra.push(ty as u32);
        let d = Inst::new(INSN, ty, effects as u8, number, at, operands.len() as u32);
        let v = f.intern(d.with(self.takes_avx2));
        if v < first_new {
            f.extra.truncate(at);
        } else if f.rank[v] >= self.rank {
            self.cost += cost_of(description);
        }
        v
    }
    fn same_bits(&mut self, n: V, to: u8) -> V {
        let (from, to) = (self.f.ty(n), vt_of(to));
        match (from, to) {
            _ if from == to => n,
            (..=I64, ..=I64) => self.f.un(if to == I64 { ZEXT } else { TRUNC }, to, 0, n),
            (..=I64, _) => {
                let n = self.f.un(BITCAST, from + 2, 0, n);
                self.same_bits(n, to)
            }
            (_, ..=I64) => {
                let n = self.same_bits(n, to + 2);
                self.f.un(BITCAST, to, 0, n)
            }
            _ => self.f.un(BITCAST, to, 0, n),
        }
    }
    fn value_of_bytes(&mut self, mt: u8, bytes: &[u8]) -> V {
        self.f
            .vector_of_bytes(mt, &bytes[..MT_SIZE[mt as usize] as usize])
    }
    fn bytes_of_constant(&mut self, n: V) -> Option<[u8; 64]> {
        let (d, mut bytes) = (*self.f.at(n), [0; 64]);
        let size = MT_SIZE[d.ty as usize] as usize;
        match d.op {
            FCONST if d.ty > F80 => bytes[..size].fill(d.b as u8),
            CONST | FCONST => bytes[..size].copy_from_slice(&d.imm().to_le_bytes()[..size]),
            VCONST => {
                let words = self.f.extra.slice(d.b, d.b + d.c).iter();
                let pairs = bytes.as_chunks_mut().0.iter_mut().zip(words);
                pairs.for_each(|(to, word)| *to = word.to_le_bytes());
            }
            BITCAST => return self.bytes_of_constant(d.a),
            _ => return None,
        }
        Some(bytes)
    }
    fn rereadable(&mut self, n: V) -> V {
        n
    }
}
