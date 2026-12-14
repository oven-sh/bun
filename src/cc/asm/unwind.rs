//! `.seh_*`, by which Windows unwinds the stack.
use super::constraint::VECTOR0;
use super::expr::Part;
use super::*;

const END_ON_ARM64: u8 = 0xe4;
const MOST_BYTES_ON_ARM64: i64 = 1 << 20;

struct Function {
    section: u32,
    start: u32,
    /// These two are zero until they are known.
    end: u32,
    record: u32,
    end_of_prologue: Option<u32>,
    /// The label behind the instruction, and what is to be undone.
    prologue: Vec<(u32, Vec<u8>)>,
    /// The label ahead of it, and its steps.
    epilogues: Vec<(u32, Vec<u8>)>,
    is_in_epilogue: bool,
    frame_pointer: u8,
    /// And when it is called.
    handler: Option<(u32, u8)>,
}

#[derive(Default)]
pub(super) struct Frames {
    open: Option<Function>,
    /// The start, the end and the origin.
    described: Vec<[u32; 3]>,
}

fn between(minus: u32, plus: u32) -> Value {
    Value {
        plus,
        minus,
        ..Value::default()
    }
}

/// `number / unit`, if that is what it takes to fill so many bits.
fn scaled(number: i64, unit: i64, bits: u32) -> Res<u32> {
    match number % unit == 0 && (number / unit) >> bits == 0 {
        true => Ok((number / unit) as u32),
        false => Err(format!("{number} does not fit")),
    }
}

impl Assembler {
    fn label_here(&mut self) -> u32 {
        self.nameless(self.here())
    }

    fn saved_register(&mut self, t: &mut Text<'_>) -> Res<u8> {
        if t.peek().is_ascii_digit() {
            return Ok(scaled(self.number(t)?, 1, 4)? as u8);
        }
        let name = Lower::new(t.item());
        let register = constraint::register_named(&name, self.target.arch);
        let register = register
            .filter(|&it| it < VECTOR0 + 32)
            .ok_or("register expected")?;
        Ok(register % VECTOR0)
    }

    fn register_and_offset(&mut self, t: &mut Text<'_>) -> Res<(u8, i64)> {
        let register = self.saved_register(t)?;
        t.eat(b',');
        Ok((register, self.number(t)?))
    }

    fn step_on_x64(&mut self, name: &[u8], t: &mut Text<'_>, it: &mut Function) -> Res<Vec<u8>> {
        let near_or_far = |near: u8, far: u8, number: i64, unit: i64| -> Res<Vec<u8>> {
            Ok(match scaled(number, unit, 16) {
                Ok(it) => [&[near][..], &(it as u16).to_le_bytes()].concat(),
                Err(_) => [&[far][..], &scaled(number, 1, 32)?.to_le_bytes()].concat(),
            })
        };
        Ok(match name {
            b"pushreg" => vec![self.saved_register(t)? << 4],
            b"stackalloc" => match self.number(t)? {
                small @ 8..=128 => vec![(scaled(small, 8, 5)? as u8 - 1) << 4 | 2],
                large => near_or_far(1, 0x11, large, 8)?,
            },
            b"setframe" => {
                let (register, offset) = self.register_and_offset(t)?;
                it.frame_pointer = register | (scaled(offset, 16, 4)? as u8) << 4;
                vec![3]
            }
            b"savereg" | b"savexmm" => {
                let (register, offset) = self.register_and_offset(t)?;
                let (step, unit) = if name == b"savereg" { (4, 8) } else { (8, 16) };
                near_or_far(register << 4 | step, register << 4 | step | 1, offset, unit)?
            }
            b"pushframe" => vec![(!t.item().is_empty() as u8) << 4 | 10],
            _ => return Err("unknown directive".into()),
        })
    }

    fn step_on_arm64(&mut self, name: &[u8], t: &mut Text<'_>) -> Res<Vec<u8>> {
        // The name, the step, the first register, the distance to the next one and the bits for the offset.
        const SAVES: [(&[u8], u32, u8, u8, u32); 9] = [
            (b"save_regp", 0xc800, 19, 1, 6),
            (b"save_regp_x", 0xcc00, 19, 1, 6),
            (b"save_reg", 0xd000, 19, 1, 6),
            (b"save_reg_x", 0xd400, 19, 1, 5),
            (b"save_lrpair", 0xd600, 19, 2, 6),
            (b"save_fregp", 0xd800, 8, 1, 6),
            (b"save_fregp_x", 0xda00, 8, 1, 6),
            (b"save_freg", 0xdc00, 8, 1, 6),
            (b"save_freg_x", 0xde00, 8, 1, 5),
        ];
        if let Some(&(_, step, first, stride, bits)) = SAVES.iter().find(|it| it.0 == name) {
            let (register, offset) = self.register_and_offset(t)?;
            let register = scaled(register as i64 - first as i64, stride as i64, 4)?;
            let offset = scaled(
                offset.saturating_sub(8 * name.ends_with(b"_x") as i64),
                8,
                bits,
            )?;
            return Ok((step | register << bits | offset).to_be_bytes()[2..].to_vec());
        }
        if let Some(form) = name.strip_prefix(b"save_any_reg") {
            let kind = b"xdq"
                .iter()
                .position(|it| *it == t.peek() | 0x20)
                .unwrap_or(0) as u8;
            let (register, offset) = self.register_and_offset(t)?;
            let (is_pair, moves) = (form.starts_with(b"_p"), form.ends_with(b"x"));
            let unit = if is_pair || moves || kind == 2 { 16 } else { 8 };
            let offset = scaled(offset.saturating_sub(16 * moves as i64), unit, 6)? as u8;
            return Ok(vec![
                0xe7,
                register | (moves as u8) << 5 | (is_pair as u8) << 6,
                offset | kind << 6,
            ]);
        }
        Ok(match name {
            b"stackalloc" => match scaled(self.number(t)?, 16, 24)? {
                small @ ..32 => vec![small as u8],
                medium @ ..2048 => (0xc000 | medium as u16).to_be_bytes().to_vec(),
                large => (0xe000_0000 | large).to_be_bytes().to_vec(),
            },
            b"save_r19r20_x" => vec![0x20 | scaled(self.number(t)?, 8, 5)? as u8],
            b"save_fplr" => vec![0x40 | scaled(self.number(t)?, 8, 6)? as u8],
            b"save_fplr_x" => vec![0x80 | scaled(self.number(t)?.saturating_sub(8), 8, 6)? as u8],
            b"set_fp" => vec![0xe1],
            b"add_fp" => vec![0xe2, scaled(self.number(t)?, 8, 8)? as u8],
            b"nop" => vec![0xe3],
            b"save_next" => vec![0xe6],
            b"trap_frame" => vec![0xe8],
            b"pushframe" => vec![0xe9],
            b"context" => vec![0xea],
            b"ec_context" => vec![0xeb],
            b"clear_unwound_to_call" => vec![0xec],
            b"pac_sign_lr" => vec![0xfc],
            _ => return Err("unknown directive".into()),
        })
    }

    fn emit_offset_in_program(&mut self, plus: u32) -> Res {
        let part = Part::FromStartOfProgram;
        self.emit_value(
            Value {
                plus,
                part,
                ..Value::default()
            },
            4,
        )
    }

    fn switch_to_table(&mut self, name: &[u8], contents: Contents, it: &Function) -> Res {
        let group = self.sections[it.section as usize].group.clone();
        self.switch_to(name, &group, 0, (contents, false));
        self.align(4, u32::MAX, Pattern::Number { value: 0, size: 1 })
    }

    fn write_record_for_x64(&mut self, it: &Function) -> Res {
        let slots: usize = it.prologue.iter().map(|it| it.1.len().div_ceil(2)).sum();
        self.emit(&[1 | it.handler.map_or(0, |it| it.1) << 3])?;
        self.emit_value(between(it.start, it.end_of_prologue.unwrap_or(it.start)), 1)?;
        self.emit(&[scaled(slots as i64, 1, 8)? as u8, it.frame_pointer])?;
        for (label, step) in it.prologue.iter().rev() {
            self.emit_value(between(it.start, *label), 1)?;
            self.emit(step)?;
        }
        let has_nothing = slots == 0 && it.handler.is_none();
        self.emit(&[0; 4][..if has_nothing { 4 } else { slots % 2 * 2 }])
    }

    /// The number of instructions up to a label, and more in the bits above.
    fn emit_instructions_to(&mut self, label: u32, it: &Function, more: u32) -> Res {
        let count = Meaning::Computed(
            Operator::ShiftRight,
            between(it.start, label),
            Value::of_number(2),
        );
        let plus = self.nameless(count);
        self.emit_value(
            Value {
                plus,
                number: more as i64,
                ..Value::default()
            },
            4,
        )
    }

    fn write_record_for_arm64(&mut self, it: &Function) -> Res {
        let mut steps: Vec<u8> = it
            .prologue
            .iter()
            .rev()
            .flat_map(|it| it.1.iter().copied())
            .collect();
        steps.push(END_ON_ARM64);
        let mut firsts = Vec::new();
        for (_, own) in &it.epilogues {
            firsts.push(bun_highway::narrow::memmem(&steps, own).unwrap_or_else(|| {
                steps.extend(own);
                steps.len() - own.len()
            }));
        }
        steps.resize(steps.len().next_multiple_of(4), END_ON_ARM64);
        let words = scaled(steps.len() as i64, 4, 8)?;
        let epilogues = scaled(firsts.len() as i64, 1, 16)?;
        let has_handler = (it.handler.is_some() as u32) << 20;
        if words < 32 && epilogues < 32 {
            self.emit_instructions_to(it.end, it, has_handler | epilogues << 22 | words << 27)?;
        } else {
            self.emit_instructions_to(it.end, it, has_handler)?;
            self.emit(&(epilogues | words << 16).to_le_bytes())?;
        }
        for (epilogue, first) in it.epilogues.iter().zip(firsts) {
            self.emit_instructions_to(epilogue.0, it, (first as u32) << 22)?;
        }
        self.emit(&steps)
    }

    fn write_record(&mut self, it: &mut Function) -> Res {
        if it.end == 0 {
            it.end = self.label_here();
        }
        self.switch_to_table(b".xdata", Contents::Constants, it)?;
        it.record = self.label_here();
        match self.target.arch {
            Arch::X64 => self.write_record_for_x64(it)?,
            Arch::Arm64 => self.write_record_for_arm64(it)?,
        }
        it.handler
            .map_or(Ok(()), |it| self.emit_offset_in_program(it.0))
    }

    fn finish_description(&mut self, mut it: Function) -> Res {
        let (sections, end) = ([self.current, self.previous], self.label_here());
        if it.record == 0 {
            self.write_record(&mut it)?;
        }
        self.switch_to_table(b".pdata", Contents::Functions, &it)?;
        self.emit_offset_in_program(it.start)?;
        match self.target.arch {
            Arch::X64 => self.emit_offset_in_program(end)?,
            Arch::Arm64 => self.frames.described.push([it.start, it.end, self.origin]),
        }
        self.emit_offset_in_program(it.record)?;
        [self.current, self.previous] = sections;
        Ok(())
    }

    pub(super) fn describe_frame(&mut self, name: &[u8], t: &mut Text<'_>) -> Res {
        let is_x64 = self.target.arch == Arch::X64;
        let Some(mut it) = self.frames.open.take() else {
            if name != b"proc" {
                return Err("there is no .seh_proc".into());
            }
            t.name()?;
            self.frames.open = Some(Function {
                section: self.current,
                start: self.label_here(),
                end: 0,
                record: 0,
                end_of_prologue: None,
                prologue: Vec::new(),
                epilogues: Vec::new(),
                is_in_epilogue: false,
                frame_pointer: 0,
                handler: None,
            });
            return Ok(());
        };
        match name {
            b"endproc" => return self.finish_description(it),
            b"endprologue" => it.end_of_prologue = Some(self.label_here()),
            b"endfunclet" => it.end = self.label_here(),
            b"handlerdata" => self.write_record(&mut it)?,
            b"handler" => {
                let (handler, mut when) = (self.symbol(t.name()?), 0);
                t.eat(b',');
                while !t.is_over() {
                    when |= if t.item().ends_with(b"except") { 1 } else { 2 };
                }
                it.handler = Some((handler, when));
            }
            // These are told by their instructions.
            b"startepilogue" | b"endepilogue" | b"unwindv2start" | b"unwindversion" if is_x64 => {
                t.item();
            }
            b"startepilogue" => {
                it.epilogues.push((self.label_here(), Vec::new()));
                it.is_in_epilogue = true;
            }
            b"endepilogue" => {
                it.epilogues
                    .last_mut()
                    .ok_or("there is no .seh_startepilogue")?
                    .1
                    .push(END_ON_ARM64);
                it.is_in_epilogue = false;
            }
            _ => {
                let step = match is_x64 {
                    true => self.step_on_x64(name, t, &mut it)?,
                    false => self.step_on_arm64(name, t)?,
                };
                match it.epilogues.last_mut().filter(|_| it.is_in_epilogue) {
                    Some(epilogue) => epilogue.1.extend(step),
                    None if it.end_of_prologue.is_some() => {
                        return Err("the prologue is over".into());
                    }
                    None => it.prologue.push((self.label_here(), step)),
                }
            }
        }
        self.frames.open = Some(it);
        Ok(())
    }

    pub(super) fn check_descriptions_of_frames(&mut self) -> Res {
        if self.frames.open.is_some() {
            return Err("there is no .seh_endproc".into());
        }
        for &[start, end, origin] in &self.frames.described {
            if self
                .distance(start, end)
                .is_none_or(|it| it >= MOST_BYTES_ON_ARM64)
            {
                self.origin = origin;
                return Err("unsupported: .seh_proc for this much code".into());
            }
        }
        Ok(())
    }
}
