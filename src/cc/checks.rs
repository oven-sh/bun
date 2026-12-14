//! What the language forbids, as far as it takes more than a line to find or to tell.
use crate::decl::*;
use crate::expr::*;
use crate::lex::*;
use crate::pp::At;
use crate::types::*;
use crate::util::*;
use crate::*;
use bun_sort::SortByNumber;

const fn one(k: u8) -> u32 {
    1 << (k - K_VOID)
}
const SIGNS: u32 = one(K_SIGNED) | one(K_UNSIGNED);
const SIZES: u32 = one(K_SHORT) | one(K_LONG);

/// Of a set of keywords from `void` on.
pub(crate) fn go_together(keywords: u32, longs: u32) -> bool {
    let allowed = match keywords & !(SIGNS | SIZES) {
        it if it == 0 || it == one(K_INT) => SIGNS | SIZES,
        it if it == one(K_CHAR) || it == one(K_INT128) => SIGNS,
        it if it == one(K_DOUBLE) && longs < 2 => one(K_LONG),
        it if it.is_power_of_two() => 0,
        _ => return false,
    };
    let modifiers = keywords & (SIGNS | SIZES);
    modifiers & !allowed == 0
        && modifiers & SIGNS != SIGNS
        && modifiers & SIZES != SIZES
        && longs <= 2
}
pub(crate) fn may_be_repeated(k: u8) -> bool {
    one(k) & (SIGNS | SIZES) != 0
}

impl Tu {
    /// As in a cast, and in quotes.
    #[cold]
    pub(crate) fn spell_type(&self, ty: Ty) -> String {
        format!("\"{}\"", self.declaration_of(ty, 0))
    }
    fn declaration_of(&self, mut ty: Ty, depth: u32) -> String {
        const MOST_BYTES: usize = 200;
        const QUALIFIERS: [&str; 4] = ["", "const ", "volatile ", "const volatile "];
        #[rustfmt::skip]
        const BASIC: [&str; BASIC_TYPES] = [
            "void", "_Bool", "char", "signed char", "unsigned char", "short", "unsigned short", "int", "unsigned int", "long", "unsigned long", "long long",
            "unsigned long long", "__int128", "unsigned __int128", "float", "double", "long double", "_Float16", "_Float16", "__bf16", "__bf16", "__fp16",
            "_Float32", "_Float64", "_Float32x", "_Float64x", "_Float128",
        ];
        let mut inner = String::new();
        while inner.len() < MOST_BYTES && depth < 3 {
            let (t, qualifiers) = (self.t(ty), QUALIFIERS[ty as usize & 3]);
            let tagged = |keyword: &str| match t.len {
                0 => format!("{keyword} {{...}}"),
                tag => format!("{keyword} {}", lossy(self.name(tag as u32))),
            };
            let name = match t.kind {
                KPTR if t.fl & TF_NULLPTR != 0 => "nullptr_t".into(),
                KPTR => {
                    let sign = if t.fl & TF_BLOCK != 0 { '^' } else { '*' };
                    inner = format!("{sign}{qualifiers}{inner}").trim_ascii_end().into();
                    if matches!(self.kind(t.base), KARRAY | KVLA | KFUNC) {
                        inner = format!("({inner})");
                    }
                    ty = t.base;
                    continue;
                }
                KARRAY | KVLA => {
                    inner += &match (t.kind, t.len) {
                        (KVLA, _) => "[*]".into(),
                        (_, ..0) => "[]".into(),
                        (_, len) => format!("[{len}]"),
                    };
                    ty = t.base | ty & 3;
                    continue;
                }
                KFUNC => {
                    let parameters = self.params.slice(t.first, t.first + t.n.min(20)).iter();
                    let mut all: Vec<String> = parameters
                        .map(|it| self.declaration_of(it.ty, depth + 1))
                        .collect();
                    all.extend((t.fl & TF_VARIADIC != 0).then(|| "...".into()));
                    all.extend((t.fl & !TF_AS_ON_WINDOWS == 0 && t.n == 0).then(|| "void".into()));
                    inner += &format!("({})", all.join(", "));
                    if t.fl & TF_AS_ON_WINDOWS != 0 {
                        inner += " __attribute__((ms_abi))";
                    }
                    ty = t.base;
                    continue;
                }
                KSTRUCT => tagged("struct"),
                KUNION => tagged("union"),
                KVECTOR => {
                    let element = self.declaration_of(t.base, depth + 1);
                    format!("{element} __attribute__((vector_size({})))", t.size)
                }
                KCOMPLEX => format!("_Complex {}", self.declaration_of(t.base, depth + 1)),
                KFLOAT..=KLDOUBLE | KSOFT if t.base != 0 => BASIC[t.base as usize >> 2].into(),
                _ if t.fl & TF_ENUM != 0 => tagged("enum"),
                kind => BASIC[kind as usize].into(),
            };
            let atomic = if t.fl & TF_ATOMIC != 0 {
                "_Atomic "
            } else {
                ""
            };
            let space = if inner.is_empty() || inner.starts_with('[') {
                ""
            } else {
                " "
            };
            return format!("{qualifiers}{atomic}{name}{space}{inner}");
        }
        "...".into()
    }
    #[cold]
    pub(crate) fn err_about<T>(&mut self, message: &str, ty: Ty) -> Res<T> {
        self.err(&format!("{message} {}", self.spell_type(ty)))
    }
    #[cold]
    pub(crate) fn invalid_operands<T>(&mut self, operator: &str, l: Ty, r: Ty) -> Res<T> {
        let (l, r) = (self.spell_type(l), self.spell_type(r));
        self.err(&format!("invalid operands of {operator}: {l} and {r}"))
    }
    #[cold]
    pub(crate) fn bad_conversion<T>(&mut self, from: Ty, to: Ty) -> Res<T> {
        let (from, to) = (self.spell_type(from), self.spell_type(to));
        self.err(&format!("cannot convert {from} to {to}"))
    }
    #[cold]
    pub(crate) fn unknown_type<T>(&mut self, name: Tok) -> Res<T> {
        let message = format!("{} is not the name of a type", lossy(self.name(name.v())));
        self.err_at(At::Previous(name), &message)
    }
    /// Where nothing has been read of a type.
    #[cold]
    pub(crate) fn type_expected<T>(&mut self) -> Res<T> {
        match self.tok.k() {
            IDENT => self.unknown_type(self.tok),
            _ => self.err("type expected"),
        }
    }
    #[cold]
    pub(crate) fn redefinition<T>(&mut self, name: u32) -> Res<T> {
        self.err(&format!("redefinition of {}", lossy(self.name(name))))
    }
    #[cold]
    pub(crate) fn conflicting_types<T>(&mut self, name: u32, former: Ty, ty: Ty) -> Res<T> {
        let (name, former, ty) = (
            lossy(self.name(name)),
            self.spell_type(former),
            self.spell_type(ty),
        );
        self.err(&format!("{name} has been declared as {former}, not {ty}"))
    }

    #[cold]
    fn differs<T>(&mut self, name: u32, how: &str) -> Res<T> {
        let name = lossy(self.name(name));
        self.err(&format!(
            "{name} is {how} in one declaration, and not in another"
        ))
    }

    /// The symbol, if the program has declared the name in this scope.
    #[inline(always)]
    pub(crate) fn declared_here(&self, name: u32) -> Option<Sym> {
        let s = self.syms[self.lookup(name)];
        let is_given = s.kind == SY_BUILTIN || (s.kind == SY_TYPEDEF && s.v != 0);
        (s.depth == self.depth && s.kind != 0 && !is_given).then_some(s)
    }
    #[inline(always)]
    pub(crate) fn require_new_name(&mut self, name: u32) -> Res {
        match self.declared_here(name) {
            Some(_) => self.redefinition(name),
            None => Ok(()),
        }
    }
    /// For other compilers some of these are names like any other.
    #[cold]
    pub(crate) fn is_predefined(&mut self, name: u32) -> bool {
        self.lookup(name) <= self.last_predefined()
    }
    /// False if it is no news.
    pub(crate) fn check_typedef(&mut self, name: u32, ty: Ty) -> Res<bool> {
        match self.declared_here(name) {
            Some(s) if s.kind != SY_TYPEDEF || self.is_variably_modified(ty) => {
                self.redefinition(name)
            }
            Some(s) if !self.agree(s.ty, ty) => match self.is_predefined(name) {
                true => Ok(true),
                false => self.conflicting_types(name, s.ty, ty),
            },
            former => Ok(former.is_none()),
        }
    }
    /// The types of two declarations of a name.
    fn agree(&self, mut former: Ty, mut ty: Ty) -> bool {
        if self.compatible(former, ty) {
            return true;
        } else if !self.g.options.target.follows_microsoft() {
            return false;
        } else if self.kind(former) == KFUNC && self.kind(ty) == KFUNC {
            (former, ty) = (self.t(former).base, self.t(ty).base);
        }
        self.compatible(former, ty)
            || (self.is_int(former) && self.is_int(ty) && self.t(former).size == self.t(ty).size)
    }
    /// Ahead of `declare_global`.
    pub(crate) fn check_global(&mut self, name: u32, ty: Ty, storage: u8, at: &Attr) -> Res {
        let is_thread_local = at.fl & A_THREAD != 0;
        if let Some(s) = self.declared_here(name)
            && (!matches!(s.kind, SY_GLOBAL | SY_TLS) || self.has_no_linkage(&s))
            && !self.is_predefined(name)
        {
            return self.redefinition(name);
        }
        let s = self.visible_with_linkage(name);
        if s.kind == 0 {
            return Ok(());
        }
        if !self.agree(s.ty, ty) && !self.differ_by_implicit_int(&s, ty, at) {
            return self.conflicting_types(name, s.ty, ty);
        } else if is_thread_local != (s.kind == SY_TLS) {
            return self.differs(name, "thread-local");
        }
        let takes_over = storage == K_EXTERN || self.kind(ty) == KFUNC;
        let is_static = storage == K_STATIC || (takes_over && s.fl & SF_STATIC != 0);
        if is_static != (s.fl & SF_STATIC != 0)
            && !self.declared_inline.contains(&name)
            && !self.g.options.target.follows_microsoft()
        {
            return self.differs(name, "static");
        }
        Ok(())
    }
    pub(crate) fn visible_with_linkage(&self, name: u32) -> Sym {
        let mut s = self.lookup(name);
        while !matches!(self.syms[s].kind, 0 | SY_GLOBAL | SY_TLS)
            || self.has_no_linkage(&self.syms[s])
        {
            s = self.visible_from(self.syms[s].prev);
        }
        self.syms[s]
    }
    /// From `void`, which GCC lets pass.
    #[cold]
    fn differ_by_implicit_int(&self, former: &Sym, ty: Ty, at: &Attr) -> bool {
        let (x, y) = (self.t(former.ty), self.t(ty));
        (x.kind, y.kind) == (KFUNC, KFUNC)
            && match (x.base, y.base) {
                (T_VOID, T_INT) => at.fl & A_NO_TYPE != 0,
                (T_INT, T_VOID) => x.fl == TF_OLD && former.depth != 0,
                _ => false,
            }
    }
    pub(crate) fn has_no_linkage(&self, s: &Sym) -> bool {
        s.depth != 0 && s.fl & (SF_STATIC | SF_SAW_EXTERN) == SF_STATIC
    }
    pub(crate) fn check_members(&mut self, record: Ty) -> Res {
        let t = *self.t(record);
        let members = self.members.slice(t.first, t.first + t.n);
        let is_flexible = |it: &Member| self.kind(it.ty) == KARRAY && self.t(it.ty).len < 0;
        if t.kind == KSTRUCT && members.iter().rev().skip(1).any(is_flexible) {
            return self.err("only the last member may be an array without a size");
        }
        let base = self.args.n();
        (self.args).extend(self.member_names.slice(t.first, t.first + t.nall));
        self.require_different_names(base, "members")
    }
    pub(crate) fn check_parameters(&mut self, first: u32) -> Res {
        let base = self.args.n();
        for it in self.param_stack.slice(first, self.param_stack.n()) {
            self.args.push(it.name);
        }
        self.require_different_names(base, "parameters")
    }
    /// They lie on `args` from `base` on, and are taken off.
    pub(crate) fn require_different_names(&mut self, base: u32, of: &str) -> Res {
        let names = self.args.slice_mut(base, self.args.n());
        names.sort_numbers();
        let twice = names.array_windows().find(|[a, b]| a == b && *a != 0);
        let twice = twice.map(|it| it[0]);
        self.args.truncate(base);
        match twice {
            Some(name) => self.err(&format!("two {of} are named {}", lossy(self.name(name)))),
            None => Ok(()),
        }
    }
    pub(crate) fn has_constant_parts(&self, ty: Ty) -> bool {
        self.qualifiers_of_elements(ty) & Q_CONST != 0
            || (self.is_record(ty) && self.t(ty).fl & TF_HAS_CONST != 0)
    }
    #[inline(always)]
    pub(crate) fn require_modifiable(&mut self, l: Ex) -> Res {
        if ((matches!(l.k, E_VAR | E_REG) && l.ty & Q_CONST != 0)
            || (l.k == E_MEM && self.has_constant_parts(l.ty)))
            && self.builtins_being_read == 0
        {
            return self.err_about("cannot assign to", l.ty);
        } else if l.k == E_MEM && l.is_only_value() {
            return self.err("lvalue required");
        }
        Ok(())
    }
    pub(crate) fn check_storage_of_local(&mut self, s: &Spec, ty: Ty) -> Res {
        let lasts = s.storage == K_STATIC || s.storage == K_EXTERN;
        let message = match self.kind(ty) {
            _ if s.storage == K_TYPEDEF => return Ok(()),
            KFUNC if s.storage != 0 && s.storage != K_EXTERN => {
                "a function that is declared in a block has to be extern"
            }
            KVLA if lasts => "an array of variable length cannot be static or extern",
            _ if s.at.fl & A_THREAD != 0 && !lasts => {
                "a thread-local variable in a block has to be static or extern"
            }
            _ => return Ok(()),
        };
        self.err(message)
    }
}
