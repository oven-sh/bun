//! Python objects overload the operators of JavaScript.

use crate::OpCode;
use crate::expr::{Data, PrimitiveType};

/// Of the compiled modules that tell the runtime what a Python module needs. Their paths are the keys of the latter.
pub const SET_UP_NAMESPACE: &[u8] = b"python-set-up";

/// The entry point of the processes that Python starts, in a bundle and in a compiled program.
pub const HOST: &[u8] = b"python::host";
pub const COMPILED_HOST: &[u8] = b"data:text/javascript,Bun.python";

/// By the bundler, for itself.
pub fn is_generated(text: &[u8]) -> bool {
    text.starts_with(b"python::") || text.ends_with(b".pyarchive")
}

/// What an archive ends with: a hash, and 1 if its files are installed, 2 if they are more than source code.
pub fn label_of(archive: &[u8]) -> Option<(u64, u8)> {
    let [hash @ .., kind] = *archive.last_chunk::<9>()?;
    Some((u64::from_le_bytes(hash), kind))
}

/// Of the directory for the installed packages of a build, if they need real files.
pub fn name_of_site<'a>(archives: impl Iterator<Item = &'a [u8]>) -> Option<String> {
    let installed = archives.filter_map(label_of).filter(|it| it.1 > 0);
    let (sum, kind) = installed.fold((0, 0), |a, b| (b.0.wrapping_add(a.0), b.1.max(a.1)));
    (kind > 1).then(|| format!("{sum:016x}"))
}

/// It finds its archives beside itself.
pub fn is_bundle_with_archives(text: &[u8]) -> bool {
    let has = |part: &[u8]| bun_core::strings::contains(text, part);
    text.starts_with(b"// @bun") && has(b"Bun.python(\"@") && has(b"/site-packages/\",")
}

pub fn is_specifier(text: &[u8]) -> bool {
    text.starts_with(b"python:") || text.ends_with(b".py")
}

/// An overloaded operator can give anything.
pub fn may_be_object(value: &Data) -> bool {
    may_be_object_at(value, 0)
}

/// A condition tests the parts of `value`, so that `__bool__` is not called as often as for a variable that holds it.
pub fn is_tested_in_parts(value: &Data) -> bool {
    match value {
        Data::EBinary(binary) => passes_test_on(binary.op) && may_be_object(value),
        _ => matches!(value, Data::EIf(_)) && may_be_object(value),
    }
}

pub fn may_test_operand(parent: &Data) -> bool {
    match parent {
        Data::EBinary(binary) => passes_test_on(binary.op),
        _ => matches!(parent, Data::EUnary(_) | Data::EIf(_)),
    }
}

pub fn passes_test_on(op: OpCode) -> bool {
    matches!(
        op,
        OpCode::BinLogicalAnd | OpCode::BinLogicalOr | OpCode::BinComma
    )
}

fn may_be_object_at(value: &Data, depth: u32) -> bool {
    let may_be = |operand: &crate::Expr| depth > 8 || may_be_object_at(&operand.data, depth + 1);
    match value {
        Data::EBinary(binary) => match binary.op {
            OpCode::BinStrictEq
            | OpCode::BinStrictNe
            | OpCode::BinInstanceof
            | OpCode::BinIn
            | OpCode::BinUShr
            | OpCode::BinUShrAssign => false,
            OpCode::BinAssign | OpCode::BinComma => may_be(&binary.right),
            _ => may_be(&binary.right) || may_be(&binary.left),
        },
        Data::EUnary(unary) => match unary.op {
            OpCode::UnVoid | OpCode::UnTypeof | OpCode::UnNot | OpCode::UnDelete => false,
            _ => may_be(&unary.value),
        },
        Data::EIf(choice) => may_be(&choice.yes) || may_be(&choice.no),
        _ => value.known_primitive() == PrimitiveType::Unknown,
    }
}
