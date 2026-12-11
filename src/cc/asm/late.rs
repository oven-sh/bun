//! `asm` for the optimizing code generator, which chooses the registers.
use super::constraint::*;
use super::statement::{Form, Lowering, Parsed, Use, has_any};
use super::text::Text;
use crate::expr::*;
use crate::ir::*;
use crate::target::Arch;
use crate::types::*;
use crate::util::lossy;
use crate::*;
use bun_sort::SortByNumber;

/// Whether the text counts on the frame of the baseline, or uses registers of which it has not told.
fn takes_liberties(text: &[u8], tells_of_registers: bool, arch: Arch) -> bool {
    let words = text.chunk_by(|a, b| a.is_ascii_alphanumeric() == b.is_ascii_alphanumeric());
    words.filter(|it| it[0].is_ascii_alphabetic()).any(|word| {
        matches!(word, b"ret" | b"retq" | b"leave" | b"leaveq")
            || register_named(word, arch).is_some_and(|it| {
                !tells_of_registers || matches!((arch, it), (Arch::X64, 5) | (Arch::Arm64, 29 | 30))
            })
    })
}

/// `lock addl $0, (%rsp)` does not care what is there.
fn without_fences(text: &[u8]) -> Vec<u8> {
    let is_fence = |statement: &[u8]| {
        let mut t = Text(statement);
        t.eat_word(b"lock");
        matches!(t.word(), b"addl" | b"addq" | b"orl" | b"orq")
            && matches!(t.item(), b"$0" | b"$0x0")
            && (t.item().strip_suffix(b"(%rsp)"))
                .is_some_and(|it| it.iter().all(|&c| c == b'-' || c.is_ascii_alphanumeric()))
    };
    let statements = text.chunk_by(|c, _| !matches!(c, b';' | b'\n'));
    let others = statements.filter(|it| !is_fence(&it[..it.len() - 1]));
    others.flatten().copied().collect()
}

impl Tu {
    /// What follows for the function from the registers that it names.
    pub(super) fn flags_for_registers(&self, it: &Parsed) -> u32 {
        let (target, is_letter) = (self.g.options.target, u8::is_ascii_alphanumeric);
        let registers = Registers::of(target);
        let mut pieces: Vec<&[u8]> = vec![b";"];
        pieces.extend(it.text.chunk_by(|a, b| is_letter(a) == is_letter(b)));
        pieces.extend([&b";"[..]; 2]);
        let (mut named, mut flags) = (0, 0);
        for &[ahead, word, behind, next] in pieces.array_windows() {
            let register = register_named(word, target.arch);
            let is_operand = !it.is_basic && ahead.ends_with(b"%") && !ahead.ends_with(b"%%");
            let Some(register) = register.filter(|_| word[0].is_ascii_alphabetic() && !is_operand)
            else {
                continue;
            };
            named |= one(register);
            let follows = behind.iter().find(|&&c| !matches!(c, b' ' | b'\t'));
            let is_set = match ahead.ends_with(b"%") {
                true => !matches!(follows, Some(b',' | b')')),
                false => ahead.trim_ascii().is_empty() && follows == Some(&b',') && next != word,
            };
            flags |= (is_set && register == registers.stack_pointer) as u32 * FN_VLA;
        }
        let link_register = (target.arch == Arch::Arm64) as Set * one(30);
        let of_stack = one(registers.frame_pointer) | one(registers.stack_pointer);
        flags |= ((named | it.clobbered) & of_stack | named & link_register != 0) as u32
            * FN_KEEPS_FRAME;
        let hides = named >> VECTOR0 != 0 || (named & !of_stack != 0 && it.is_basic);
        flags | (hides as u32 * FN_HIDES_VALUES)
    }

    fn suits_the_optimizer(&self, text: &[u8], tells_of_registers: bool) -> bool {
        self.f.flags & FN_NAKED == 0
            && self.asm.reads_as_it_is(text)
            && !has_any(text, &[b".align", b".balign", b".p2align", b".prefalign"])
            && !takes_liberties(text, tells_of_registers, self.g.options.target.arch)
    }

    /// What has no operands.
    pub(super) fn plain_text_late(&mut self, text: &[u8]) -> u32 {
        let others = without_fences(text);
        self.f.has_fence |= others.len() != text.len();
        if self.asm.number_in_use.take().is_some() || !self.suits_the_optimizer(&others, false) {
            self.f.flags |= FN_NO_TIER;
            return 0;
        }
        let effects = P_IS_STATEMENT | P_STAYS | P_READS | P_WRITES;
        let pattern = (self.g.link.patterns).add(text, effects, 0, [&[], &[]]);
        self.instruction_from(pattern, VOID, self.args.n())
    }

    /// The type in which a register of this kind holds it.
    fn held_as(&self, ty: Ty, is_general: bool) -> Option<u8> {
        match (vt_of(self.t(ty).mt), is_general) {
            (F80 | AGG.., _) | (V128.., true) => None,
            (vt @ (F32 | F64), true) => Some(vt - 2),
            (vt @ ..=I64, false) => Some(vt + 2),
            (vt, _) => Some(vt),
        }
    }

    /// False if it cannot be done.
    pub(super) fn lower_asm_late(&mut self, mut it: Parsed, mut l: Lowering) -> Res<bool> {
        let (arch, registers) = (l.arch, l.registers);
        let of_frame = one(registers.frame_pointer) | one(registers.stack_pointer);
        let of_system = if arch == Arch::Arm64 {
            one(18) | one(30)
        } else {
            0
        };
        if !it.labels.is_empty()
            || it.clobbered & (of_frame | of_system) != 0
            || !self.suits_the_optimizer(&it.text, true)
        {
            return Ok(false);
        }
        let constraints: Vec<Vec<u8>> =
            it.operands.iter().map(|it| it.constraint.clone()).collect();
        let allowed = self.choose_alternative(&constraints, &it.operands)?;
        let count = it.operands.len();
        // How each is passed, in what type, and as what value.
        let (mut how, mut types, mut values) = (vec![H_ANY; count], vec![0; count], vec![0; count]);
        let mut same_as = vec![None; count];
        for i in 0..count {
            if let Some(n) = self.constant_for(&it.operands[i], &allowed[i])? {
                (how[i], values[i]) = (H_ANY | H_NUMBER, n);
            } else if let Some(name) = allowed[i].same_as {
                let output = self.index_of_operand(name, &it.operands);
                let Some(output) = output.filter(|&at| at < count && it.operands[at].is_output)
                else {
                    return Ok(false);
                };
                it.operands[output].first = Some(it.operands[i].e);
                same_as[i] = Some(output);
            } else if allowed[i].takes_nothing_but_constants() {
                how[i] = H_ANY | H_NUMBER;
                values[i] = self.constant_to_be(it.operands[i].e, &allowed[i])?;
            }
            if values[i] != 0 && matches!(self.nd(values[i]).op, GADDR | LABELADDR | FCONST) {
                return Ok(false);
            }
        }
        let general = one(VECTOR0) - 1;
        let (mut restricted, mut read_where_pinned) = (Vec::new(), Vec::new());
        for i in (0..count).filter(|&i| values[i] == 0 && same_as[i].is_none()) {
            let operand = &it.operands[i];
            let e = operand.e;
            let ty = if operand.is_output {
                e.ty
            } else {
                self.rv(e)?.ty
            };
            let among = allowed[i].registers & registers.of_variables;
            let usage = match operand.is_output {
                false => Use::Read,
                true if operand.first.is_some() || allowed[i].is_written_early => Use::Both,
                true => Use::Written,
            };
            let pinned = self
                .pinned(operand.e)
                .or_else(|| self.pinned(operand.first?));
            let is_general = match pinned {
                Some(register) => register < VECTOR0,
                None => among & general != 0 && (among & !general == 0 || self.t(ty).mt <= I64),
            };
            let class = if is_general { general } else { !general };
            match self.held_as(ty, is_general).filter(|_| among & class != 0) {
                Some(held) => types[i] = held,
                None if allowed[i].memory
                    && matches!(operand.e.k, E_VAR | E_MEM)
                    && operand.e.fl & X_BITFIELD == 0 =>
                {
                    how[i] = H_ANY | H_MEMORY | (operand.is_output as u32 * H_APART);
                    continue;
                }
                None => return Ok(false),
            }
            if let Some(register) = pinned {
                let read = if operand.is_output {
                    operand.first
                } else {
                    Some(e)
                };
                let is_plain = |it: Ex| it.k == E_VAR && it.ty & Q_VOL == 0;
                let read = read.map(|it| (register, is_plain(it).then_some(it.n)));
                let is_rival = |it: &(u8, Option<u32>)| {
                    read.is_some_and(|own| own.0 == it.0 && (own.1.is_none() || own.1 != it.1))
                };
                if among & one(register) == 0 || read_where_pinned.iter().any(is_rival) {
                    return Ok(false);
                }
                read_where_pinned.extend(read);
                l.note(one(register), usage);
                how[i] = registers.for_generator(one(register)).trailing_zeros();
            } else if among & class != registers.of_variables & class {
                restricted.push((among & class, i, usage));
            }
        }
        restricted.sort_by_number(|it| it.0.count_ones());
        for (among, i, usage) in restricted {
            let Some(register) = l.take(among, usage, false) else {
                return Ok(false);
            };
            how[i] = registers.for_generator(one(register)).trailing_zeros();
        }

        // Results that continue an operand come first, and so do these operands.
        let is_result = |i: usize| it.operands[i].is_output && types[i] != 0;
        let continues =
            |i: usize| is_result(i) && it.operands[i].first.is_some() && how[i] == H_ANY;
        let rest = (0..count).filter(|&i| is_result(i) && !continues(i));
        let results: Vec<usize> = (0..count).filter(|&i| continues(i)).chain(rest).collect();
        let keeps_apart = (results.iter())
            .any(|&i| allowed[i].is_written_early && (continues(i) || how[i] != H_ANY));
        let how_of_results: Vec<u32> = (results.iter())
            .map(|&i| how[i] | ((allowed[i].is_written_early && !continues(i)) as u32 * H_APART))
            .collect();
        let with_first = results.iter().filter(|&&i| it.operands[i].first.is_some());
        let inputs = (0..count).filter(|&i| !is_result(i) && same_as[i].is_none());
        let operands: Vec<usize> = with_first.copied().chain(inputs).collect();
        let how_of_operands: Vec<u32> = (operands.iter())
            .map(|&i| match continues(i) {
                true => H_ANY | H_CONTINUES,
                false => how[i] | ((keeps_apart && how[i] & H_NUMBER == 0) as u32 * H_APART),
            })
            .collect();
        let mut forms = vec![Form::Undecided; count];
        for (number, &i) in results.iter().chain(&operands).enumerate() {
            if !matches!(forms[i], Form::Undecided) {
                continue;
            }
            let is_general = types[i] == I32 || types[i] == I64;
            forms[i] = Form::Late(number as u8, (types[i] != 0).then_some(is_general));
        }
        for (i, output) in same_as.into_iter().enumerate() {
            forms[i] = output.map_or_else(|| forms[i].clone(), Form::SameAs);
        }
        let mut text = self.text_with_operands(&it, &forms, &[])?;
        if self.asm.number_in_use.take().is_some() {
            return Ok(false);
        }
        for (number, &i) in results.iter().enumerate() {
            let Some(condition) = allowed[i].condition.map(lossy) else {
                continue;
            };
            let name = |modifier| [super::HOLE, number as u8, modifier];
            text.extend(match arch {
                Arch::X64 => {
                    let (set, low) = (format!("\nset{condition} "), name(b'b'));
                    [set.as_bytes(), &low, b"\nmovzbl ", &low, b",", &name(b'k')].concat()
                }
                Arch::Arm64 => [b"\ncset ", &name(b'w')[..], b",", condition.as_bytes()].concat(),
            });
        }

        let mut effects = P_IS_STATEMENT;
        if it.is_volatile || !it.operands.iter().any(|it| it.is_output) {
            effects |= P_STAYS;
        }
        if it.clobbers_memory {
            effects |= P_READS | P_WRITES;
        }
        for &i in &results {
            let operand = &mut it.operands[i];
            if operand.e.k == E_MEM {
                let address = self.stash(operand.e.n);
                let is_same = |it: &&mut Ex| it.k == E_MEM && it.n == operand.e.n;
                if let Some(first) = operand.first.as_mut().filter(is_same) {
                    first.n = address;
                }
                operand.e.n = address;
            }
        }
        let base = self.args.n();
        for &i in &operands {
            let operand = &it.operands[i];
            let n = if how[i] & H_NUMBER != 0 {
                values[i]
            } else if how[i] & H_MEMORY != 0 {
                effects |= P_READS | (operand.is_output as u32 * P_WRITES);
                self.address_of(operand.e)?.n
            } else {
                let value = self.rv(operand.first.unwrap_or(operand.e))?;
                if value.k != E_RV {
                    self.args.truncate(base);
                    return Ok(false);
                }
                self.same_bits(value.n, types[i])
            };
            self.args.push(n);
        }
        let clobbered = registers.for_optimizer(it.clobbered);
        let hows = [&how_of_results[..], &how_of_operands];
        let pattern = (self.g.link.patterns).add(&text, effects, clobbered, hows);
        let variables: Vec<u32> = results.iter().map(|&i| self.temp(types[i])).collect();
        let first = results.first().map_or(VOID, |&i| types[i]);
        self.args.extend(variables.get(1..).unwrap_or_default());
        let mut n = self.instruction_from(pattern, first, base);
        if let Some(&v) = variables.first() {
            n = self.set_var(v, n);
        }
        self.eval(n);
        for (i, v) in results.into_iter().zip(variables) {
            let to = it.operands[i].e;
            let (n, mt) = (self.var_node(v), self.t(to.ty).mt);
            let n = self.same_bits(n, mt);
            let n = if mt < I32 { self.ext(mt, n) } else { n };
            let n = self.assign(to, rvx(n, to.ty & !3))?;
            self.discard(n)?;
        }
        Ok(true)
    }
}
