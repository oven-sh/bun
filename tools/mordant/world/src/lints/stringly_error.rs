use crate::bools::names::words;
use crate::ir::*;
use crate::messages::{Messages, Slot, Types, Way, error_of, names_failure};
use crate::{Config, FieldId, Finding, Lint, Pass, World};

/// A failure that travels as a message: a `Result` whose error is a text, or an error with a
/// field that gets a sentence. Whoever receives it can show it, but cannot tell what went wrong.
///
/// Stays quiet on a text that the workspace did not write, such as what another program said.
pub const STRINGLY_ERROR: Lint = Lint {
    name: "stringly_error",
    group: "errors",
    summary: "a failure that is passed on as a message",
};

/// A test of the words of a message, or of the name of an error. It breaks when the words change.
pub const MESSAGE_MATCHED: Lint = Lint {
    name: "message_matched",
    group: "errors",
    summary: "a failure that is told apart by its text",
};

pub const LINTS: &[Lint] = &[STRINGLY_ERROR, MESSAGE_MATCHED];

pub struct StringlyError<'a>(pub &'a Config);

impl Pass for StringlyError<'_> {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        let types = Types::new(world, &self.0.text_types);
        let says_nothing = |it| {
            types.is_text(it) || self.0.stringly_error_include_box_dyn && types.is_any_error(it)
        };
        let returned = |ty| match *world.ty(ty) {
            TyKind::FnPtr(_, it) => it,
            _ => ty,
        };
        let fails_with_text = |ty| {
            world.mentions(ty, &|it| {
                error_of(world, returned(it)).is_some_and(says_nothing)
            })
        };
        let has_message = |id: FieldId| {
            let name = world.field(id).map_or("", |it| world.str(it.name));
            types.is_of_failure(id) || words(name).iter().any(|it| it == "message" || it == "msg")
        };
        let is_logged = |id| self.0.logged_messages.matches(&world.field_path(id));
        let mut messages = Messages::new(&types, |it| has_message(it) || is_logged(it));
        let is_shown = |it: &Slot, _: &mut _| matches!(*it, Slot::Field(it) if is_logged(it));
        let out_of_logs = Vec::from_iter(messages.next.extract_if(is_shown));
        let held = messages.reach(
            messages.written.iter().chain(&messages.of_errors).copied(),
            4,
        );
        let mut report = |at: Span, message: String, written: Option<&Span>| {
            let note = |&it| (world.location(it), "a message is written here".to_string());
            found.push(Finding {
                lint: STRINGLY_ERROR.name,
                at: world.location(at),
                message,
                notes: Vec::from_iter(written.map(note)),
                help: "use an enum with a variant for each failure and the data in its payload, \
                    and make the text where it is shown"
                    .into(),
            });
        };
        let is_closure = |it: &Func| world.def(it.def).kind == DefKind::Closure;
        let is_reported = |it: &Func| {
            fails_with_text(it.output)
                || !is_closure(it) && it.inputs.iter().any(|&it| fails_with_text(it))
        };
        let around = |it| std::iter::successors(world.func(it), |it| world.func(it.parent?));
        for func in world.funcs().filter(|it| world.is_member(it.def)) {
            let (info, name) = (world.def(func.def), world.name(func.def));
            if is_closure(func) && is_reported(func) && !around(func.def).skip(1).any(is_reported) {
                report(info.span, "this fails with a message".into(), None);
            }
            if !matches!(info.kind, DefKind::Fn | DefKind::Method)
                || (func.implements.and_then(|it| world.func(it))).is_some_and(is_reported)
                || world.path(func.def).split("::").skip(1).eq(["main"])
            {
                continue;
            }
            let may_say = func.inputs.iter().any(|&it| types.is_error(it))
                || func.implements.is_some_and(|it| world.is_member(it));
            for (param, _) in (1..).zip(&func.inputs).filter(|it| types.lends(*it.1)) {
                if !may_say
                    && let Some(written) = held.get(&Slot::Local(func.def, param))
                    && let Some(body) = world.body(func.def)
                    && let LocalDecl {
                        name: Some(name),
                        span,
                        ..
                    } = body.locals[param as usize]
                    && names_failure(world.str(name))
                {
                    let message = "this gives a failure back as a message";
                    report(span, message.into(), Some(written));
                }
            }
            let returned = held.get(&Slot::Local(func.def, RETURN));
            if is_reported(func) {
                report(
                    info.span,
                    format!("`{name}` has a `Result` whose error is a message"),
                    None,
                );
            } else if world.adt_path(func.output) == "core::option::Option"
                && (names_failure(name) || name.starts_with("validate"))
                && !may_say
                && returned.is_some()
            {
                report(
                    info.span,
                    format!("`{name}` returns a failure as a message"),
                    returned,
                );
            }
        }
        for adt in world.adts().filter(|it| world.is_member(it.def)) {
            for (variant, fields) in (0..).zip(adt.variants.iter().map(|it| &it.fields)) {
                for (index, field) in (0..).zip(fields) {
                    let id = FieldId {
                        adt: adt.def,
                        variant,
                        index,
                    };
                    let written = held.get(&Slot::Field(id)).filter(|_| {
                        types.is_of_failure(id)
                            || has_message(id) && names_failure(world.name(adt.def))
                    });
                    if written.is_some() || fails_with_text(field.ty) {
                        report(
                            field.span,
                            "this field holds a failure as a message".into(),
                            written,
                        );
                    }
                }
            }
        }
        for (slot, written) in &held {
            if let Slot::Err(func, at) = *slot
                && !around(func).any(is_reported)
            {
                report(at, "this fails with a message".into(), Some(written));
            }
        }
        messages.next.extend(out_of_logs);
        let fields = held.iter().filter(|it| matches!(it.0, Slot::Field(_)));
        let fields = fields.map(|(&slot, &at)| (slot, Way::Along, at));
        let of_failures = messages.reach(messages.of_errors.iter().copied().chain(fields), 1);
        for (slot, at) in &messages.tested {
            found.extend(of_failures.get(slot).map(|&written| Finding {
                lint: MESSAGE_MATCHED.name,
                at: world.location(*at),
                message: "this tells a failure apart by its text".into(),
                notes: vec![(world.location(written), "a text that gets here".into())],
                help: "match on the variant of the error".into(),
            }));
        }
    }
}
