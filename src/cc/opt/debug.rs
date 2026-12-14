//! For whoever works on the optimizer. See ../README.md.
use super::World;
use super::cfg::{Cfg, frequencies};
use super::func::*;
use super::mir::*;
use crate::ir::*;
use crate::util::lossy;
use core::fmt::{Arguments, Write};
use core::sync::atomic::{AtomicU32, Ordering::Relaxed};
use std::sync::OnceLock;

struct Settings {
    words: Vec<Vec<u8>>,
    limit: Option<u32>,
    print: fn(&str),
}

static SETTINGS: OnceLock<Settings> = OnceLock::new();

pub fn debug_optimizer(words: &[u8], print: fn(&str)) {
    SETTINGS.get_or_init(|| {
        let words: Vec<Vec<u8>> = words
            .split(u8::is_ascii_whitespace)
            .map(<[u8]>::to_vec)
            .collect();
        let limit = words
            .iter()
            .find_map(|it| lossy(it.strip_prefix(b"limit=")?).parse().ok());
        Settings {
            words,
            limit,
            print,
        }
    });
}

fn values_of(key: &'static [u8]) -> impl Iterator<Item = &'static [u8]> {
    let words = SETTINGS.get().into_iter().flat_map(|it| &it.words);
    words.filter_map(move |it| it.strip_prefix(key))
}
fn name_of_function<'a>(symbol: u32, world: &World<'a>) -> &'a [u8] {
    if symbol == NONE {
        b"(loop)"
    } else {
        world.link.name(symbol)
    }
}
pub(super) fn skips(pass: &str) -> bool {
    values_of(b"skip=").any(|it| it == pass.as_bytes())
}
pub(super) fn is_left_out(symbol: u32, world: &World<'_>) -> bool {
    let is_meant = |it| it == name_of_function(symbol, world);
    assert!(!values_of(b"crash=").any(is_meant), "as asked for");
    values_of(b"only=").count() != 0 && !values_of(b"only=").any(is_meant)
}
pub(super) fn may(symbol: u32, what: Arguments<'_>) -> bool {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let Some(&Settings {
        limit: Some(limit),
        print,
        ..
    }) = SETTINGS.get()
    else {
        return true;
    };
    let number = COUNT.fetch_add(1, Relaxed) + 1;
    if number == limit {
        print(&format!("the last change, in function {symbol}: {what}\n"));
    }
    number <= limit
}
pub(super) fn tell(topic: &str, what: Arguments<'_>) {
    if let (true, Some(it)) = (
        values_of(b"show=").any(|it| it == topic.as_bytes()),
        SETTINGS.get(),
    ) {
        (it.print)(&format!("{what}\n"));
    }
}
fn printer_for(f: &Func, world: &World<'_>, pass: &str) -> Option<fn(&str)> {
    let name = name_of_function(f.symbol, world);
    let is_meant = |it: &[u8]| match it.strip_prefix(name).or_else(|| it.strip_prefix(b"*")) {
        Some([b':', wanted @ ..]) => wanted == pass.as_bytes(),
        rest => rest == Some(b""),
    };
    values_of(b"show=")
        .any(is_meant)
        .then(|| SETTINGS.get().map(|it| it.print))?
}

const TYPES: [&str; 14] = [
    "i8", "u8", "i16", "u16", "i32", "i64", "f32", "f64", "f80", "v128", "v256", "v512", "agg",
    "void",
];
const CONDITIONS: [&str; 12] = [
    "==", "!=", "<", ">=", "<=", ">", "<u", ">=u", "<=u", ">u", "unord", "ord",
];

struct Printer<'a> {
    f: &'a Func,
    world: &'a World<'a>,
    /// In this block.
    is_shown: Vec<bool>,
    out: String,
}

impl Printer<'_> {
    fn symbol(&self, g: u32) -> String {
        match self.world.link.name(g) {
            [] => format!("#{g}"),
            name => lossy(name),
        }
    }
    fn show(&mut self, mark: &str, v: V) {
        if !core::mem::replace(&mut self.is_shown[v as usize], true) {
            let (text, known) = (self.inst(v, 0), self.known(v));
            let _ = writeln!(
                self.out,
                "      {mark}%{v}:{} = {text}{known}",
                TYPES[self.f.ty(v) as usize]
            );
        }
    }
    fn value(&mut self, v: V, depth: u32) -> String {
        let (f, v) = (self.f, self.f.find(v));
        let d = f.at(v);
        match d.op {
            _ if v == 0 => "undef".into(),
            CONST => format!("{}{}", d.imm(), if d.ty == I32 { "" } else { "L" }),
            FCONST if d.ty == F64 => format!("{:?}", f64::from_bits(d.imm() as u64)),
            FCONST if d.ty == F32 => format!("{:?}f", f32::from_bits(d.b)),
            FCONST => format!("{}:{}", TYPES[d.ty as usize], d.imm()),
            GADDR if d.a == 0 => format!("&{:x}", d.imm()),
            GADDR => format!("&{}", self.symbol(d.a)),
            SLOT => format!("slot{}", d.a),
            _ if !d.floats() => format!("%{v}"),
            _ if (f.uses[v] > 1 && d.arity() != 0) || depth > 6 => {
                self.show(". ", v);
                format!("%{v}")
            }
            _ => format!("({})", self.inst(v, depth + 1)),
        }
    }
    fn known(&self, v: V) -> String {
        let (it, ty) = (self.f.known[v], self.f.ty(v));
        match ty > I64 || it == Known::nothing(ty) {
            true => String::new(),
            false => format!("   ; {}..{} z{:x}", it.lo, it.hi, it.zeros),
        }
    }
    fn inst(&mut self, v: V, depth: u32) -> String {
        const SIGNS: [&str; 13] = [
            "+", "-", "*", "/", "/u", "%", "%u", "&", "|", "^", "<<", ">>>", ">>",
        ];
        let (f, d) = (self.f, *self.f.at(v));
        let all: Vec<String> = f.operands(v).map(|it| self.value(it, depth)).collect();
        let (list, ty) = (all.join(", "), TYPES.get(d.x as usize).unwrap_or(&""));
        let fl = if d.fl & !STAYS == 0 {
            String::new()
        } else {
            format!(".{:x}", d.fl)
        };
        match d.op {
            ADD..=SAR => format!("{} {}{fl} {}", all[0], SIGNS[(d.op - ADD) as usize], all[1]),
            CMP => {
                let not = if d.x & C_NEG != 0 { "!" } else { "" };
                format!(
                    "{not}{} {} {}",
                    all[0],
                    CONDITIONS[d.x as usize & 15],
                    all[1]
                )
            }
            SELECT => format!("{} ? {} : {}", all[0], all[1], all[2]),
            LOAD => format!("load.{ty}{fl} [{list}]"),
            STORE => format!("store.{ty}{fl} [{}] = {}", all[0], all[1]),
            EXT => format!("ext.{ty} {list}"),
            CALL if d.x & CALL_DIRECT != 0 => format!("call{fl} {}({list})", self.symbol(d.a)),
            CALL => format!("call{fl} *{list}"),
            PARAM => format!("param {:x}", d.a),
            PART => format!("part {list} {}", d.b),
            GET => format!("get v{}", d.a),
            SET => format!("set v{} = {list}", d.a),
            COPY => format!("copy [{}] = [{}] {}", all[0], all[1], d.c),
            ZERO => format!("fill [{list}] = {} {}", d.b, d.c),
            SWITCH => format!(
                "switch {list} {:?}",
                (0..d.c).map(|i| f.range(&d, i)).collect::<Vec<_>>()
            ),
            _ => {
                let name = NAMES_OF_OPS
                    .iter()
                    .chain(NAMES_OF_MORE_OPS)
                    .nth(d.op as usize);
                format!("{}{fl}.{} {list}", name.unwrap_or(&"").to_lowercase(), d.x)
            }
        }
    }
    fn block(&mut self, b: B) {
        let (f, block) = (self.f, self.f.block(b));
        let is_computed = |v: V| f.at(v).floats() && f.at(v).arity() != 0;
        self.is_shown.fill(false);
        for &v in &block.phis {
            let operands = f.operands_of_phi(v).iter().map(|&it| f.find(it));
            let name = |it: V| {
                if is_computed(it) {
                    format!("%{it}")
                } else {
                    self.value(it, 0)
                }
            };
            let (all, known) = (
                operands.map(name).collect::<Vec<_>>().join(", "),
                self.known(v),
            );
            let _ = writeln!(
                self.out,
                "      %{v}:{} = phi {all}{known}",
                TYPES[f.ty(v) as usize]
            );
        }
        for &v in &block.insts {
            if let (true, &[to]) = (f.at(v).ends_block(), &block.succs[..]) {
                let incoming = f
                    .block(to)
                    .phis
                    .iter()
                    .map(|&phi| f.incoming(phi, f.index_of_pred(to, b)));
                incoming
                    .map(|it| f.find(it))
                    .filter(|&it| is_computed(it))
                    .for_each(|it| self.show("> ", it));
            }
            if f.ty(v) != VOID {
                self.show("", v);
                continue;
            }
            let text = self.inst(v, 0);
            let _ = match f.at(v).ends_block() {
                true => writeln!(self.out, "      {text} -> {:?}", block.succs),
                false => writeln!(self.out, "      {text}"),
            };
        }
    }
}

pub(super) fn show_function(f: &Func, world: &World<'_>, pass: &str) {
    let Some(print) = printer_for(f, world, pass) else {
        return;
    };
    let c = Cfg::of(&mut f.clone());
    let (often, name) = (frequencies(f, &c), lossy(name_of_function(f.symbol, world)));
    let mut it = Printer {
        f,
        world,
        is_shown: vec![false; f.insts.len()],
        out: format!("=== {name}:{pass}\n"),
    };
    for &b in &c.walk {
        let (block, depth, often) = (f.block(b), c.depth(b), often[b as usize]);
        let cold = if block.is_cold { " cold" } else { "" };
        let _ = writeln!(
            it.out,
            "  b{b}: from {:?} depth {depth} often {often:.3}{cold}",
            block.preds
        );
        it.block(b);
    }
    print(&it.out);
}

pub(super) fn show_code(f: &Func, code: &Code, world: &World<'_>, pass: &str) {
    let Some(print) = printer_for(f, world, pass) else {
        return;
    };
    let own = if f.is_arm64() {
        super::arm64::NAMES
    } else {
        super::x86_64::NAMES
    };
    let operand = |it: &Operand| {
        let place = match it.r {
            ..IN_SLOT => format!("r{}", it.r),
            IN_SLOT..REMADE => format!("[s{}]", it.r - IN_SLOT),
            _ => format!("re{}", it.r.wrapping_sub(REMADE)),
        };
        let fixed = if it.how & FIXED != 0 {
            format!("@{}", it.fixed)
        } else {
            String::new()
        };
        let mark = |how: u8, text| if it.how & how != 0 { text } else { "" };
        format!("{}{place}{fixed}{}", mark(DEF, "="), mark(APART, "&"))
    };
    let mut out = format!("=== {}:{pass}\n", lossy(name_of_function(f.symbol, world)));
    for (block, b) in code.blocks.iter().zip(0..) {
        let _ = writeln!(
            out,
            "  m{b}: from {:?} to {:?} often {:.3}",
            block.preds, block.succs, block.often
        );
        for (d, i) in code.insts_of(b).iter().zip(block.first..) {
            let name = NAMES
                .iter()
                .chain(own)
                .nth(d.op as usize)
                .unwrap_or(&"")
                .to_lowercase();
            let all = code
                .operands_of(d)
                .iter()
                .map(operand)
                .collect::<Vec<_>>()
                .join(", ");
            let (
                ty,
                MInst {
                    x,
                    cc,
                    form,
                    m,
                    imm,
                    ..
                },
            ) = (TYPES[d.ty as usize], d);
            let _ = write!(out, "   {i:5} {name}.{ty} x{x} cc{cc} f{form} {all}");
            if m.at != NO_MEMORY {
                let (base, index) = (m.base as i8, m.index as i8);
                let _ = write!(
                    out,
                    " [at{} s{} b{base} i{index}<<{} {:+}]",
                    m.at, m.symbol, m.shift, m.offset
                );
            }
            let _ = writeln!(out, " #{imm:x}");
        }
    }
    print(&out);
}
