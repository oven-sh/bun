//! What the letters in `generic.txt` mean.
//!
//! The text is an expression, in which `a`, `b` and so on stand for the arguments. `T` is the type of the first one, and `U` has unsigned integers of the same size instead.
//! Arguments: `v` a value, `c` converted to `T`, `u` not evaluated, `p` a pointer to `T`, and a dot for any number that do not matter.
//! A name lacks `__builtin_` unless it begins with underscores. `@` is the word, with backticks for blanks, and `$` the suffix of the functions of <math.h> for `T`.
//!
//! Marks: `B`, `H`, `W`, `X` and `O` a scalar of 8 to 128 bits, `Q` `__int128`, `F` floating point, `J` `__bf16`, `K` `__float128`, `U` unsigned, `P` a pointer, `V` a vector, `I` of integers,
//! `R` neither an integer nor a pointer, `S` no integer has the size, `M` the alignment is less than the size, `G` larger for being atomic,
//! `C` a constant, `Y` two arguments, `A` ARM64, `N` Windows, `E` the processor reads 128 bits at once.
use super::*;
use crate::features::AVX;
use crate::target::System;

static TABLE: &[u8] = include_bytes!("generic.txt");

impl Tu {
    fn generic_row(&mut self, name: &[u8], holds: &dyn Fn(u8) -> bool) -> Option<Row> {
        let index = self.g.generics.get_or_insert_with(|| Index::of(TABLE));
        index.find(
            TABLE,
            name.strip_prefix(b"__builtin_").unwrap_or(name),
            holds,
        )
    }

    pub(crate) fn is_generic(&mut self, id: u32) -> bool {
        let name = self.name(id).to_vec();
        name.starts_with(b"__") && self.generic_row(&name, &|_| true).is_some()
    }

    /// For any number of uses.
    pub(crate) extern "C" fn kept_value(&mut self, e: Ex) -> Res<Ex> {
        let e = self.rv(e)?;
        let mut e = self.rounded(e)?;
        if e.k != E_PAIR && self.kind(e.ty) != KVOID {
            e.n = self.stash(e.n);
        }
        Ok(e)
    }

    /// Reads the arguments that follow these, up to the parenthesis.
    pub(crate) extern "C" fn call_of_generic(&mut self, id: u32, mut args: Vec<Ex>) -> Res<Ex> {
        let name = self.name(id).to_vec();
        let any = self.generic_row(&name, &|_| true);
        let first = any.map_or(b'v', |it| it.signature[0]);
        while self.tok.k() != RP {
            let e = match first {
                b'u' => {
                    let mark = self.mark();
                    let e = self.assignment()?;
                    let e = self.rv(e)?;
                    self.rewind(mark);
                    rvx(0, self.type_of(e))
                }
                _ => {
                    let e = self.assignment()?;
                    self.kept_value(e)?
                }
            };
            args.push(e);
            if !self.eat(lex::COMMA)? {
                break;
            }
        }
        self.apply_generic(&name, None, args)
    }

    /// The arguments have been kept. With a word of the caller's they are not converted.
    pub(crate) fn apply_generic(
        &mut self,
        name: &[u8],
        word: Option<&[u8]>,
        mut args: Vec<Ex>,
    ) -> Res<Ex> {
        let any = self.generic_row(name, &|_| true);
        let mut subject = args.first().map_or(T_INT, |it| it.ty);
        if any.is_some_and(|it| it.signature[0] == b'p') {
            if self.kind(subject) != KPTR {
                return self.err("pointer required");
            }
            subject = self.t(subject).base;
        }
        let (t, plain, target) = (
            *self.t(subject),
            self.without_atomic(subject),
            self.g.options.target,
        );
        let is_word = self.is_int(subject) || t.kind == KPTR;
        let is_float = self.is_float(subject) || t.kind == KSOFT;
        let has_integer = matches!(t.size, 1 | 2 | 4 | 8 | 16) && t.kind != KVOID;
        let has_integers = t.kind == KVECTOR && self.is_int(t.base);
        let is_constant = args.first().is_some_and(|it| self.is_const(it.n));
        let has_grown = t.size > self.t(plain).size;
        let reads_pairs = match target.arch {
            Arch::X64 => self.features_with(I64) & AVX != 0,
            Arch::Arm64 => target.system == System::MacOs,
        };
        let holds = |mark: u8| match mark {
            b'F' => is_float,
            b'J' => t.base == T_BRAIN,
            b'K' => is_float && t.mt == V128,
            b'U' => is_word && t.fl & TF_UNSIGNED != 0,
            b'P' => t.kind == KPTR,
            b'V' => t.kind == KVECTOR,
            b'I' => has_integers,
            b'R' => !is_word,
            b'S' => !has_integer,
            b'M' => has_integer && (t.align as i64) < t.size,
            b'G' => has_grown,
            b'E' => reads_pairs,
            b'C' => is_constant,
            b'Y' => args.len() == 2,
            b'A' => target.arch == Arch::Arm64,
            b'N' => target.follows_microsoft(),
            b'Q' => is_word && t.size == 16,
            size => {
                let size = bun_highway::narrow::index_of_char(b"BHWXO", size).map(|it| 1 << it);
                (is_word || is_float) && size == Some(t.size)
            }
        };
        let word_is_given = word.is_some();
        let complaint = || format!("bad arguments for {}", lossy(name));
        let Some(row) = self.generic_row(name, &holds) else {
            return self.err(&complaint());
        };
        let (letters, rest) = split_at_char(row.signature, b'.');
        if args.len() < letters.len() || (args.len() > letters.len() && rest.is_none()) {
            return self.err(&complaint());
        }
        for (i, &letter) in letters.iter().enumerate() {
            if letter == b'c' && !word_is_given {
                let e = self.cast(args[i], plain)?;
                args[i] = self.kept_value(e)?;
            }
        }
        let unsigned = if t.kind == KVECTOR && !letters.starts_with(b"p") {
            let element = self.integer_of_size(self.t(t.base).size) + 4;
            self.vector_of(element, t.len, false)?
        } else if has_integer {
            self.integer_of_size(t.size) + 4
        } else {
            T_VOID
        };

        let own = name.strip_prefix(b"__builtin_").unwrap_or(name);
        let word = replaced(word.or(row.word).unwrap_or(own), b'`', b" ");
        let suffix: &[u8] = match t.kind {
            KDOUBLE => b"",
            KLDOUBLE => b"l",
            KSOFT if t.mt == V128 => b"f128",
            _ => b"f",
        };
        let text = [
            &replaced(&replaced(row.body, b'@', &word), b'$', suffix)[..],
            b";",
        ]
        .concat();
        let types: [(&[u8], Ty); 2] = [(b"T", plain), (b"U", unsigned)];
        let values = Vec::from_iter(NAMES.chunks(1).zip(args));
        let e = self.evaluate(&text, &types, &values);
        e.or_else(|_| match word_is_given {
            true => self.err("bad operands"),
            false => self.err(&complaint()),
        })
    }

    /// An expression with a `;` behind it.
    pub(crate) fn evaluate(
        &mut self,
        text: &[u8],
        types: &[(&[u8], Ty)],
        values: &[(&[u8], Ex)],
    ) -> Res<Ex> {
        let body = self.body_with(text);
        let (depth, in_static, syms) = (self.depth, self.in_static, self.syms.n());
        let mut outer = self.begin_late(&body)?;
        (self.depth, self.in_static) = (depth, in_static);
        for &(name, ty) in types {
            let name = self.intern_str(name);
            self.declare(name, SY_TYPEDEF, ty, 0);
        }
        for &(name, e) in values {
            let name = self.intern_str(name);
            self.declare_value(name, e);
        }
        self.builtins_being_read += 1;
        let e = self.next().and_then(|()| self.expr());
        self.builtins_being_read -= 1;
        let e = e.and_then(|it| if it.k == E_COND { Ok(it) } else { self.rv(it) });
        self.pop_syms(syms);
        outer.keep_state_of_function(&self.f);
        self.end_late(outer);
        e
    }

    pub(crate) extern "C" fn declare_value(&mut self, name: u32, e: Ex) {
        let s = self.declare(name, SY_VALUE, e.ty, e.n);
        if e.k == E_RV && self.nd(e.n).op == LADDR {
            let v = self.nd(e.n).a;
            self.ir.vars[v].addrs += 1;
        }
        let fl = if e.k == E_MEM { e.fl & !X_BITFIELD } else { 0 };
        self.syms[s].val = (fl as i64) << 40 | (e.k as i64) << 32 | e.aux as i64;
    }

    #[cold]
    pub(crate) extern "C" fn value_named(s: &Sym) -> Ex {
        Ex {
            k: [E_RV, E_MEM, E_VAR, E_COND, E_PAIR, E_REG][(s.val >> 32 & 7) as usize],
            aux: s.val as u32,
            fl: (s.val >> 40) as u8,
            ..rvx(s.v, s.ty)
        }
    }
}
