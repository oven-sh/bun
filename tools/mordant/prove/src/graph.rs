//! The dependency graph of functions, and the control flow of each body.
use crate::ir::*;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    /// A specification function: a symbol with a definition.
    Spec,
    /// Proof code that is called for its `ensures`.
    Lemma,
    /// Ordinary code with clauses. Callers use its contract.
    Contracted,
    /// Inlined at each call.
    Inlined,
}

pub struct Shape {
    /// The rank of each block in reverse postorder.
    pub order: Vec<usize>,
    /// The blocks of the loop that has this header.
    pub loops: HashMap<BlockId, Vec<bool>>,
    /// The locals that are live at the start of each block.
    pub live: Vec<Vec<bool>>,
    /// The locals that are borrowed mutably or whose address is taken.
    pub borrowed: Vec<bool>,
    /// The locals that are borrowed at all.
    pub viewed: Vec<bool>,
    /// No loop and no call that returns is reachable from the block, and few paths leave it.
    pub tail: Vec<bool>,
}

pub struct Graph {
    pub write_sets: crate::cells::WriteSets,
    edges: Vec<Vec<FnId>>,
    cycles: Vec<usize>,
    recursive: Vec<bool>,
    roles: Vec<Role>,
    keywords: Vec<Vec<Keyword>>,
    shapes: Vec<Option<Shape>>,
}

impl Graph {
    pub fn of(program: &Program) -> Graph {
        let shapes: Vec<Option<Shape>> = program.fns.iter().map(|it| shape(program, it)).collect();
        let entry_clauses: Vec<Vec<&Clause>> = program
            .fns
            .iter()
            .zip(&shapes)
            .map(|(it, shape)| clauses_at_entry(it, shape.as_ref()))
            .collect();
        let keywords: Vec<Vec<Keyword>> = entry_clauses
            .iter()
            .map(|it| it.iter().map(|clause| clause.keyword).collect())
            .collect();
        let roles: Vec<Role> = (keywords.iter().enumerate())
            .map(|(it, keywords)| role(program, it, keywords))
            .collect();
        let mut named = TypeRefs::of(program);
        let edges: Vec<Vec<FnId>> = (0..program.fns.len())
            .map(|it| match has_trusted(&keywords[it]) {
                true => entry_clauses[it]
                    .iter()
                    .map(|clause| clause.closure)
                    .chain(named.in_signature(it, roles[it]))
                    .collect(),
                false => named.in_body(it, roles[it]),
            })
            .collect();
        let cycles = cycles(&edges);
        let mut sizes = vec![0; edges.len()];
        cycles.iter().for_each(|&cycle| sizes[cycle] += 1);
        let recursive = (0..edges.len())
            .map(|it| sizes[cycles[it]] > 1 || edges[it].contains(&it))
            .collect();
        Graph {
            write_sets: crate::cells::WriteSets::of(
                program,
                |it| {
                    has_trusted(&keywords[it])
                        || !keywords[it].is_empty() && !program.fns[it].is_local
                },
                |it| keywords[it].contains(&Keyword::Leaf) || program.fns[it].is_recorded_leaf,
            ),
            edges,
            cycles,
            recursive,
            roles,
            keywords,
            shapes,
        }
    }

    pub fn dependencies(&self, function: FnId) -> &[FnId] {
        &self.edges[function]
    }

    /// The same number for mutually dependent functions.
    pub fn cycle(&self, function: FnId) -> usize {
        self.cycles[function]
    }

    pub fn is_recursive(&self, function: FnId) -> bool {
        self.recursive[function]
    }

    pub fn role(&self, function: FnId) -> Role {
        self.roles[function]
    }

    /// Whether the function has a clause of this kind at its entry.
    pub fn has(&self, function: FnId, keyword: Keyword) -> bool {
        self.keywords[function].contains(&keyword)
    }

    /// Its body is not verified.
    pub fn is_trusted(&self, function: FnId) -> bool {
        has_trusted(&self.keywords[function])
    }

    /// It has a contract, and writes only through its `&mut` parameters.
    pub fn is_leaf(&self, function: FnId) -> bool {
        self.roles[function] == Role::Contracted
            && *self.write_sets.writes(function) == Default::default()
    }

    /// `None` if it has no body or irreducible control flow.
    pub fn shape(&self, function: FnId) -> Option<&Shape> {
        self.shapes[function].as_ref()
    }

    /// The roots, and among the functions that they reach, the local ones with a contract and the
    /// recursive specification functions.
    pub fn to_verify(&self, program: &Program, roots: &[FnId]) -> Vec<FnId> {
        let mut seen = vec![false; program.fns.len()];
        let mut todo = roots.to_vec();
        while let Some(it) = todo.pop() {
            if !std::mem::replace(&mut seen[it], true) {
                todo.extend(&self.edges[it]);
            }
        }
        let needs_verifying = |it: FnId| match self.roles[it] {
            Role::Contracted | Role::Lemma => roots.contains(&it) || program.fns[it].is_local,
            Role::Spec => self.recursive[it] || self.has(it, Keyword::Ensures),
            Role::Inlined => roots.contains(&it),
        };
        (0..seen.len())
            .filter(|&it| {
                seen[it]
                    && needs_verifying(it)
                    && !(self.is_trusted(it) && self.roles[it] == Role::Spec)
            })
            .collect()
    }
}

fn has_trusted(keywords: &[Keyword]) -> bool {
    keywords.contains(&Keyword::Trusted)
}

/// `requires`, `ensures`, and the clauses other than `by` before the first branch, call or loop.
fn clauses_at_entry<'a>(function: &'a Function, shape: Option<&Shape>) -> Vec<&'a Clause> {
    let mut found: Vec<&Clause> = function.clauses.iter().collect();
    let Some(blocks) = &function.blocks else {
        return found;
    };
    let mut at = 0;
    for _ in blocks {
        for statement in &blocks[at].statements {
            let Statement::Clause(clause, _) = statement else {
                continue;
            };
            match clause.keyword {
                Keyword::Invariant => return found,
                Keyword::By => {}
                _ => found.push(clause),
            }
        }
        match blocks[at].terminator {
            Terminator::Goto(to) if shape.is_some_and(|it| !it.loops.contains_key(&to)) => at = to,
            _ => break,
        }
    }
    found
}

fn role(program: &Program, id: FnId, keywords: &[Keyword]) -> Role {
    let function = &program.fns[id];
    let is_invariant =
        |it: &Type| matches!(&it.kind, Kind::Adt(adt) if adt.invariants.contains(&id));
    let returns_unit =
        matches!(&program.types[function.locals[0].0].kind, Kind::Tuple(parts) if parts.is_empty());
    let is_written = function.kind == FnKind::Item
        && !function.is_std
        && (function.in_normal_build || !program.types.iter().any(is_invariant));
    let is_support_crate = ["mordant_ghost", "mordant_model"].contains(&function.krate.as_str());
    match (function.in_normal_build, returns_unit) {
        (true, _) if !keywords.is_empty() => Role::Contracted,
        (false, true) if is_written && !keywords.is_empty() => Role::Lemma,
        (false, false) if is_written && !is_support_crate => Role::Spec,
        _ => Role::Inlined,
    }
}

/// The functions that types refer to.
struct TypeRefs<'a> {
    program: &'a Program,
    /// Closures and function items, then invariants.
    found: HashMap<TyId, (Vec<FnId>, Vec<FnId>)>,
    has_any: Vec<bool>,
}

pub fn inside(kind: &Kind) -> Vec<TyId> {
    match kind {
        Kind::Slice(it)
        | Kind::Array(it, _)
        | Kind::Pattern(it)
        | Kind::Ref { to: it, .. }
        | Kind::Ptr { to: it, .. } => vec![*it],
        Kind::Tuple(all) | Kind::Closure { captures: all, .. } => all.clone(),
        Kind::Adt(adt) => adt
            .variants
            .iter()
            .flat_map(|it| &it.fields)
            .map(|it| it.1)
            .chain(adt.args.iter().copied())
            .collect(),
        _ => vec![],
    }
}

impl<'a> TypeRefs<'a> {
    fn of(program: &'a Program) -> TypeRefs<'a> {
        let mut holders = vec![vec![]; program.types.len()];
        let mut todo = vec![];
        for (id, it) in program.types.iter().enumerate() {
            inside(&it.kind)
                .into_iter()
                .for_each(|part| holders[part].push(id));
            match &it.kind {
                Kind::Closure { .. } | Kind::FnDef(_) => todo.push(id),
                Kind::Adt(adt) if !adt.invariants.is_empty() => todo.push(id),
                _ => {}
            }
        }
        let mut has_any = vec![false; program.types.len()];
        while let Some(it) = todo.pop() {
            if !std::mem::replace(&mut has_any[it], true) {
                todo.extend(&holders[it]);
            }
        }
        TypeRefs {
            program,
            found: HashMap::new(),
            has_any,
        }
    }

    fn add(&mut self, ty: TyId, with_invariants: bool, to: &mut Vec<FnId>) {
        if !self.has_any[ty] {
            return;
        }
        let (called, invariants) = self.found.entry(ty).or_insert_with(|| {
            let (mut called, mut invariants) = (vec![], vec![]);
            let (mut seen, mut todo) = (std::collections::HashSet::new(), vec![ty]);
            while let Some(it) = todo.pop() {
                if !self.has_any[it] || !seen.insert(it) {
                    continue;
                }
                let kind = &self.program.types[it].kind;
                match kind {
                    Kind::Closure { body: it, .. } | Kind::FnDef(it) => called.push(*it),
                    Kind::Adt(adt) => invariants.extend(&adt.invariants),
                    _ => {}
                }
                todo.extend(inside(kind));
            }
            (called, invariants)
        });
        to.extend(called.iter());
        if with_invariants {
            to.extend(invariants.iter());
        }
    }

    /// Invariants are assumed and required in ordinary code and lemmas, not in clauses or
    /// specifications.
    fn in_locals(&mut self, id: FnId, role: Role, count: usize) -> Vec<FnId> {
        let function = &self.program.fns[id];
        let mut found = vec![];
        for local in function.locals.iter().take(count) {
            self.add(
                local.0,
                function.in_normal_build || role == Role::Lemma,
                &mut found,
            );
        }
        if function.kind == FnKind::Closure {
            found.retain(|&it| it != id);
        }
        found
    }

    fn in_signature(&mut self, id: FnId, role: Role) -> Vec<FnId> {
        self.in_locals(id, role, self.program.fns[id].params + 1)
    }

    fn in_body(&mut self, id: FnId, role: Role) -> Vec<FnId> {
        let function = &self.program.fns[id];
        let mut found = self.in_locals(id, role, usize::MAX);
        found.extend(function.clauses.iter().map(|it| it.closure));
        let mut shared = HashSet::new();
        for block in function.blocks.iter().flatten() {
            for statement in &block.statements {
                if let Statement::Clause(clause, _) = statement {
                    found.push(clause.closure);
                }
            }
            match block.terminator {
                Terminator::Call {
                    callee: Some(it), ..
                }
                | Terminator::Drop { glue: it, .. } => found.push(it),
                _ => {}
            }
            for operand in operands(block) {
                if let Operand::Const(value, ty) = operand {
                    self.add(*ty, function.in_normal_build, &mut found);
                    items(value, &mut shared, &mut found);
                }
            }
        }
        found.sort_unstable();
        found.dedup();
        found
    }
}

fn items(value: &Const, seen: &mut HashSet<*const Const>, to: &mut Vec<FnId>) {
    match value {
        Const::Fn(it) => to.push(*it),
        Const::Aggregate { parts, .. } => parts.iter().for_each(|it| items(it, seen, to)),
        Const::Ref(it) => items(it, seen, to),
        Const::Shared(it) if seen.insert(Arc::as_ptr(it)) => items(it, seen, to),
        _ => {}
    }
}

/// The type before each projection, and that of the place.
pub fn types_along(program: &Program, function: &Function, place: &Place) -> Vec<TyId> {
    let mut types = vec![function.locals[place.local].0];
    for step in &place.projections {
        let last = types[types.len() - 1];
        types.push(match (step, &program.types[last].kind) {
            (Projection::Field(_, it), _) => *it,
            (Projection::Downcast(_) | Projection::Subslice { .. }, _) => last,
            (
                _,
                Kind::Ref { to: it, .. }
                | Kind::Ptr { to: it, .. }
                | Kind::Slice(it)
                | Kind::Array(it, _),
            ) => *it,
            _ => last,
        });
    }
    types
}

pub fn operands_of_statement(statement: &Statement) -> Vec<&Operand> {
    match statement {
        Statement::Assume(it) | Statement::Clause(_, it) => vec![it],
        Statement::Opaque(_) | Statement::Unsupported(_) => vec![],
        Statement::Assign(_, value, _) => match value {
            Rvalue::Use(it)
            | Rvalue::Not(it)
            | Rvalue::Neg(it)
            | Rvalue::Length(it)
            | Rvalue::Cast(_, it, _)
            | Rvalue::Repeat(it, _) => vec![it],
            Rvalue::Binary(_, one, other) => vec![one, other],
            Rvalue::Aggregate { parts, .. } => parts.iter().collect(),
            Rvalue::Ref { .. }
            | Rvalue::SliceAddress(_)
            | Rvalue::BoxDeref(_)
            | Rvalue::Discriminant(_)
            | Rvalue::Address(_) => vec![],
        },
    }
}

fn operands_of_terminator(terminator: &Terminator) -> Vec<&Operand> {
    match terminator {
        Terminator::Switch { on: it, .. } | Terminator::Assert { test: it, .. } => vec![it],
        Terminator::Call { args, .. } => args.iter().collect(),
        Terminator::Goto(_)
        | Terminator::Return
        | Terminator::Unreachable
        | Terminator::Abort
        | Terminator::Drop { .. } => vec![],
    }
}

pub fn operands(block: &Block) -> impl Iterator<Item = &Operand> {
    block
        .statements
        .iter()
        .flat_map(operands_of_statement)
        .chain(operands_of_terminator(&block.terminator))
}

/// Tarjan's strongly connected components, without recursion.
fn cycles(edges: &[Vec<FnId>]) -> Vec<usize> {
    const NONE: usize = usize::MAX;
    let (mut number, mut low, mut cycle) = (
        vec![NONE; edges.len()],
        vec![0; edges.len()],
        vec![NONE; edges.len()],
    );
    let (mut open, mut numbers, mut count) = (vec![], 0, 0);
    for start in 0..edges.len() {
        if number[start] != NONE {
            continue;
        }
        let mut path = vec![(start, 0)];
        while let Some(&mut (it, ref mut next)) = path.last_mut() {
            if *next == 0 {
                (number[it], low[it]) = (numbers, numbers);
                numbers += 1;
                open.push(it);
            }
            if let Some(&to) = edges[it].get(*next) {
                *next += 1;
                if number[to] == NONE {
                    path.push((to, 0));
                } else if cycle[to] == NONE {
                    low[it] = low[it].min(number[to]);
                }
                continue;
            }
            path.pop();
            if let Some(&(above, _)) = path.last() {
                low[above] = low[above].min(low[it]);
            }
            if low[it] == number[it] {
                while cycle[it] == NONE {
                    cycle[open.pop().unwrap()] = count;
                }
                count += 1;
            }
        }
    }
    cycle
}

fn shape(program: &Program, function: &Function) -> Option<Shape> {
    let blocks = function.blocks.as_ref()?;
    let next: Vec<Vec<BlockId>> = blocks.iter().map(|it| it.terminator.successors()).collect();
    let ranked = reverse_postorder(&next);
    let mut order = vec![usize::MAX; blocks.len()];
    let mut before = vec![vec![]; blocks.len()];
    for (rank, &block) in ranked.iter().enumerate() {
        order[block] = rank;
        next[block].iter().for_each(|&to| before[to].push(block));
    }
    let loops = loops(&ranked, &order, &next, &before)?;
    let (mut tail, mut paths) = (vec![false; blocks.len()], vec![1usize; blocks.len()]);
    for &block in ranked.iter().rev() {
        let onward = next[block].iter().map(|&to| paths[to]);
        paths[block] = match &blocks[block].terminator {
            Terminator::Switch { on, .. } if !is_drop_test(blocks, on) => {
                onward.sum::<usize>().min(99)
            }
            _ => onward.max().unwrap_or(1),
        };
        let calls = matches!(
            blocks[block].terminator,
            Terminator::Call { to: Some(_), .. }
        );
        tail[block] = !calls
            && paths[block] <= 8
            && !loops.values().any(|it| it[block])
            && next[block].iter().all(|&to| tail[to]);
    }
    let (live, [borrowed, viewed]) = live(program, function, blocks, &ranked, &next);
    Some(Shape {
        order,
        loops,
        live,
        borrowed,
        viewed,
        tail,
    })
}

/// Drop flags and variants are usually constant on an unmerged path.
fn is_drop_test(blocks: &[Block], on: &Operand) -> bool {
    let (Operand::Copy(tested) | Operand::Move(tested)) = on else {
        return false;
    };
    blocks
        .iter()
        .flat_map(|it| &it.statements)
        .all(|it| match it {
            Statement::Assign(place, value, _) if place.local == tested.local => {
                matches!(
                    value,
                    Rvalue::Use(Operand::Const(..)) | Rvalue::Discriminant(_)
                )
            }
            _ => true,
        })
}

fn reverse_postorder(next: &[Vec<BlockId>]) -> Vec<BlockId> {
    let (mut seen, mut done, mut path) = (vec![false; next.len()], vec![], vec![(0, 0)]);
    seen[0] = true;
    while let Some(&mut (block, ref mut at)) = path.last_mut() {
        match next[block].get(*at) {
            Some(&to) => {
                *at += 1;
                if !std::mem::replace(&mut seen[to], true) {
                    path.push((to, 0));
                }
            }
            None => {
                done.push(block);
                path.pop();
            }
        }
    }
    done.reverse();
    done
}

/// `None` if the target of a back edge doesn't dominate its loop.
fn loops(
    ranked: &[BlockId],
    order: &[usize],
    next: &[Vec<BlockId>],
    before: &[Vec<BlockId>],
) -> Option<HashMap<BlockId, Vec<bool>>> {
    let mut loops: HashMap<BlockId, Vec<bool>> = HashMap::new();
    for &from in ranked {
        for &head in next[from].iter().filter(|&&to| order[to] <= order[from]) {
            let inside = loops.entry(head).or_insert_with(|| vec![false; next.len()]);
            inside[head] = true;
            let mut todo = vec![from];
            while let Some(block) = todo.pop() {
                if std::mem::replace(&mut inside[block], true) {
                    continue;
                }
                if order[block] < order[head] {
                    return None;
                }
                todo.extend(&before[block]);
            }
        }
    }
    Some(loops)
}

fn read(place: &Place, live: &mut [bool]) {
    live[place.local] = true;
    for step in &place.projections {
        if let Projection::Index(local) = step {
            live[*local] = true;
        }
    }
}

fn written(place: &Place, live: &mut [bool]) {
    if place.projections.is_empty() {
        live[place.local] = false;
    } else {
        read(place, live);
    }
}

fn used(operands: Vec<&Operand>, live: &mut [bool]) {
    for operand in operands {
        if let Operand::Copy(place) | Operand::Move(place) = operand {
            read(place, live);
        }
    }
}

fn live(
    program: &Program,
    function: &Function,
    blocks: &[Block],
    ranked: &[BlockId],
    next: &[Vec<BlockId>],
) -> (Vec<Vec<bool>>, [Vec<bool>; 2]) {
    let mut borrowed = vec![false; function.locals.len()];
    let mut viewed = borrowed.clone();
    let is_reference = |ty: TyId| matches!(program.types[ty].kind, Kind::Ref { .. });
    let is_in_local = |it: &Place| {
        !matches!(it.projections.first(), Some(Projection::Deref))
            || !is_reference(function.locals[it.local].0)
    };
    for block in blocks {
        for statement in &block.statements {
            if let Statement::Assign(
                _,
                Rvalue::Ref {
                    place,
                    mutable: true,
                }
                | Rvalue::Address(place)
                | Rvalue::BoxDeref(place),
                _,
            ) = statement
            {
                borrowed[place.local] |= is_in_local(place);
            }
            if let Statement::Assign(_, Rvalue::Ref { place, .. }, _) = statement {
                viewed[place.local] |= is_in_local(place);
            }
            if let Statement::Opaque(it) = statement {
                it.changed.iter().for_each(|it| borrowed[it.local] = true);
            }
        }
        for operand in operands(block) {
            if let Operand::Copy(place) = operand {
                borrowed[place.local] |= !program.types[place.ty].is_copy
                    && !is_reference(place.ty)
                    && is_in_local(place);
            }
        }
    }
    let mut live = vec![borrowed.clone(); blocks.len()];
    let mut has_grown = true;
    while std::mem::take(&mut has_grown) {
        for &block in ranked.iter().rev() {
            let mut now = vec![false; borrowed.len()];
            for &to in &next[block] {
                now.iter_mut()
                    .zip(&live[to])
                    .for_each(|(it, &there)| *it |= there);
            }
            match &blocks[block].terminator {
                Terminator::Return => now[0] = true,
                Terminator::Drop { place, .. } => read(place, &mut now),
                Terminator::Call { dest, .. } => written(dest, &mut now),
                _ => {}
            }
            used(operands_of_terminator(&blocks[block].terminator), &mut now);
            for statement in blocks[block].statements.iter().rev() {
                if let Statement::Assign(place, value, _) = statement {
                    written(place, &mut now);
                    if let Rvalue::Ref { place, .. }
                    | Rvalue::SliceAddress(place)
                    | Rvalue::Address(place)
                    | Rvalue::BoxDeref(place)
                    | Rvalue::Discriminant(place) = value
                    {
                        read(place, &mut now);
                    }
                }
                if let Statement::Opaque(it) = statement {
                    it.assigned.iter().for_each(|it| written(it, &mut now));
                    it.read.iter().for_each(|it| read(it, &mut now));
                }
                used(operands_of_statement(statement), &mut now);
            }
            now.iter_mut()
                .zip(&borrowed)
                .for_each(|(it, &always)| *it |= always);
            if now != live[block] {
                live[block] = now;
                has_grown = true;
            }
        }
    }
    (live, [borrowed, viewed])
}
