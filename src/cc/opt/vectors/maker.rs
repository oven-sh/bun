//! Makes the values that lie in vector registers, and counts what they cost.
use crate::asm::{MEANING, MEANS_EXTRACT, MEANS_SPLAT, OF_OPTIMIZER, Patterns, SHIFT_OF_SIZE};
use crate::features::Features;
use crate::ir::*;
use crate::opt::func::*;
use crate::opt::known::known_of_type;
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
    /// By rank: how much a step counts. If there are none, only those in the loop do.
    pub(super) weights: Vec<u32>,
    /// Where it is needed.
    pub(super) most_weight: u32,
    pub(super) cost: u32,
    /// Of the instructions that have been paid for, if there are weights.
    pub(super) delays: Vec<(V, u32)>,
}

fn changes_kind_of_register(description: &str, arch: Arch) -> bool {
    let has = |word: &[u8; 2]| bun_highway::narrow::memmem(description.as_bytes(), word).is_some();
    arch == Arch::Arm64 && [b"%w", b"%x"].into_iter().any(has)
}

fn delay_of(description: &str, arch: Arch) -> u32 {
    let has = |word: &&str| {
        bun_highway::narrow::memmem(description.as_bytes(), word.as_bytes()).is_some()
    };
    if changes_kind_of_register(description, arch) {
        return 6;
    }
    let kinds: [(&[&str], u32); 4] = [
        (&["div", "sqrt"], 14),
        (&["pmulld"], 10),
        (
            &[
                "mul", "madd", "mla", "mls", "cvt", "addp", "subp", "fadd", "fsub",
            ],
            4,
        ),
        (&["pinsr", "pextr", "movd", "movq", "umov", "dup"], 3),
    ];
    kinds
        .iter()
        .find(|it| it.0.iter().any(has))
        .map_or(1 + (arch == Arch::Arm64) as u32, |it| it.1)
}

fn cost_of(description: &str) -> u32 {
    let own = |line: &[u8]| {
        let has = |word: &[u8]| bun_highway::narrow::memmem(line, word).is_some();
        match () {
            () if has(b"div") || has(b"sqrt") => 8,
            () if has(b"pmulld") || has(b"pmullq") || has(b"cvt") || has(b"maskmov") => 2,
            () => 1,
        }
    };
    let (mut rest, mut sum) = (description.as_bytes(), 0);
    while !rest.is_empty() {
        let end = bun_highway::narrow::index_of_any_char(rest, b";\n").unwrap_or(rest.len());
        if bun_highway::narrow::index_of_char(&rest[..end], b'|').is_some() {
            break;
        }
        sum += if end == 0 { 0 } else { own(&rest[..end]) };
        rest = &rest[rest.len().min(end + 1)..];
    }
    sum.max(1)
}

impl<'a> Maker<'a> {
    pub(super) fn of(f: &'a mut Func, patterns: &'a mut Patterns) -> Maker<'a> {
        Maker {
            features: f.features,
            takes_avx2: 0,
            rank: 0,
            weights: Vec::new(),
            most_weight: 0,
            cost: 0,
            delays: Vec::new(),
            f,
            patterns,
        }
    }
    /// For steps that take place as often as the value is computed.
    pub(super) fn charge(&mut self, v: V, steps: u32) {
        let rank = self.f.rank[v];
        self.cost += steps
            * (self.weights.get(rank as usize))
                .map_or((rank >= self.rank) as u32, |&it| it.min(self.most_weight));
    }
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
        let extracts = effects & MEANING == MEANS_EXTRACT && ty <= F64;
        let mt = if ty > I64 {
            ty
        } else {
            [U8, U16, I32, I64][(effects >> SHIFT_OF_SIZE & 3) as usize]
        };
        let v = if extracts && !f.has_had_vectors {
            f.lane(operands[0], mt, f.at(operands[1]).b)
        } else {
            f.extra.extend(operands);
            f.extra.push(ty as u32);
            let d = Inst::new(INSN, ty, effects as u8, number, at, operands.len() as u32);
            f.intern(d.with(self.takes_avx2))
        };
        if v < first_new {
            f.extra.truncate(at);
        } else if extracts && f.at(v).op == INSN {
            f.known[v] = known_of_type(mt);
        }
        let is_at_hand = v < f.first_uncounted && f.uses[v] != 0;
        if self.weights.is_empty() {
            self.charge(v, (v >= first_new) as u32 * cost_of(description));
        } else if let (false, Err(at)) =
            (is_at_hand, self.delays.binary_search_by_key(&v, |it| it.0))
        {
            self.delays.insert(at, (v, delay_of(description, arch)));
            // Many processors have only one unit for them.
            let moves_lanes = [
                "shuf", "unpck", "insert", "movlh", "alignr", "pinsr", "pextr", "pack",
            ];
            let has = |word: &&str| {
                bun_highway::narrow::memmem(description.as_bytes(), word.as_bytes()).is_some()
            };
            let (cost, ()) = (
                self.cost,
                self.charge(v, moves_lanes.iter().any(has) as u32),
            );
            self.cost = cost + (self.cost - cost) / 2;
            self.charge(v, changes_kind_of_register(description, arch) as u32);
            self.charge(v, cost_of(description));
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
            FCONST if d.ty == F80 => return None,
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
