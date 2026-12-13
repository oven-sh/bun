#include "config.h"
#include "Py.h"

#define XML_STATIC
#include "expat/expat.h"

namespace JSC::Py {

int onUnknownEncoding(void*, const char* name, XML_Encoding*);

PY_STATIC(elementPath, &thisFile)
PY_STATIC(deepCopyFunction, &thisFile)
PY_STATIC(defaultCommentFactory, &thisFile)
PY_STATIC(defaultPIFactory, &thisFile)
static JSValue parseError() { return STATE(newExceptionType("xml.etree.ElementTree.ParseError", ty().SyntaxError)); }

struct PyElement : PyObject {
    PY_CELL(PyElement, PyObject)
    PY_FIELDS(JSValue, tag, JSValue, text, JSValue, tail, JSValue, attributes, ValueArray*, storage)
    static PyType* pythonType();
    static PyElement* create(JSValue tag, JSValue attributes)
    {
        auto* element = make<PyElement>(pythonType());
        element->initialize(tag, attributes);
        return element;
    }
    static bool check(JSValue value) { return isInstanceOf(value, pythonType()) || typeError("expected an Element, not \"%.200s\"", value); }
    void visitMoreReferences(ReferenceVisitor& visitor) { std::ranges::for_each(children(), std::ref(visitor)); }
    void initialize(JSValue newTag, JSValue newAttributes)
    {
        if (newAttributes && (!isExactDict(newAttributes) || asDict(newAttributes)->size()))
            clearExtra(), attributes = newAttributes;
        tag = newTag;
        setText(None), setTail(None);
    }
    void setText(JSValue value, bool isInPieces = false) { text = value, isTextInPieces = isInPieces; }
    void setTail(JSValue value, bool isInPieces = false) { tail = value, isTailInPieces = isInPieces; }
    JSValue joinedText() { return isTextInPieces && isExactList(text) ? setText(TRY(join(emptyStr(), text))), text.get() : text.get(); }
    JSValue joinedTail() { return isTailInPieces && isExactList(tail) ? setTail(TRY(join(emptyStr(), tail))), tail.get() : tail.get(); }
    PyDict* attributeDict() { return isAnyDict(attributes) ? asDict(noted(attributes)) : badInternalCall(); }
    JSValue ensureAttributes() { return attributes ? attributes.get() : (attributes = newDict()).get(); }
    Values children() { return { storage ? storage->data() : nullptr, static_cast<size_t>(count) }; }
    PyElement* child(ssize i) { return as<PyElement>(noted(storage->data()[i])); }
    bool reserve(ssize more)
    {
        if (ssize size = count + more; !storage || size > storage->size) {
            ValueArray* larger = TRY(ValueArray::create(size <= 4 ? 4 : size + (size >> 3) + (size < 9 ? 3 : 6)));
            copyValues(larger->data(), children());
            Py::vm().writeBarrier(larger);
            storage = larger;
        }
        return true;
    }
    bool replace(ssize start, ssize stop, Values items)
    {
        ssize growth = items.size() - (stop - start);
        TRY(reserve(growth));
        didAdd(this, items);
        willRemove(this, children().subspan(start, stop - start));
        gcSafeMemmove(storage->data() + stop + growth, storage->data() + stop, (count - stop) * sizeof(JSValue));
        copyValues(storage->data() + start, items);
        std::fill_n(storage->data() + (count += growth), -growth, JSValue());
        Py::vm().writeBarrier(storage.get());
        return true;
    }
    bool append(JSValue item) { return check(item) && replace(count, count, { &item, 1 }); }
    void clearExtra()
    {
        attributes.clear();
        if (count)
            std::reverse(storage->data(), storage->data() + count), replace(0, count, { });
        storage.clear();
    }
    Maybe findFrom(ssize& i, JSValue path)
    {
        for (PoolMark mark; i < count; mark.finish()) {
            if (PyElement* item = child(i++); TRY(equals(noted(item->tag), path)))
                return item;
        }
        return JSValue();
    }
    ssize count { 0 };
    bool isTextInPieces { false }; // A list that has yet to be joined.
    bool isTailInPieces { false };
};

static Maybe mergeAttributes(JSValue attributes, const Args& args)
{
    PyDict* keywords = args.keywords ? TRY(args.keywordsAsDict()) : nullptr;
    if (!attributes && keywords && (attributes = *keywords->pop(ID(attrib))) && !isAnyDict(attributes))
        return typeError("attrib must be dict or frozendict, not %T", attributes);
    if (!attributes)
        return keywords;
    PyDict* result = newDict();
    TRY(result->merge(attributes) && (!keywords || result->merge(keywords)));
    return result;
}
static bool isPath(JSValue tag)
{
    Str text = TRY_OR(return true, isStr(tag) ? asStr(tag) : isBytes(tag) ? decodeLatin1(asBytesObject(tag)->span()) : nullptr);
    if (text.size() >= 3 && text[0] == '{' && (text[1] == '}' || (text[1] == '*' && text[2] == '}')))
        return true;
    for (bool isInBraces = false; char32_t c : text) {
        if (isInBraces = c == '{' || (isInBraces && c != '}'); !isInBraces && (c == '/' || c == '*' || c == '[' || c == '@' || c == '.'))
            return true;
    }
    return false;
}

struct PyElementIterator : PyObject {
    PY_CELL(PyElementIterator, PyObject)
    PY_FIELDS(PyList*, parents /* Each is followed by the index of the next child. */, JSValue, tag, PyElement*, root)
    bool yieldsText { false };
};
PY_TYPE(ElementIterator, "_elementtree._element_iterator", PyElementIterator, object)
SLOT(ElementIterator, tp_iternext)(PyElementIterator* self)
{
    for (PoolMark mark;; mark.finish()) {
        ssize size = self->parents->size();
        PyElement* element = size ? as<PyElement>(noted(self->parents->at(size - 2))) : TRY_OR(return raiseObject(ty().StopIteration), self->root.take());
        ssize index = size ? smallIntValue(self->parents->at(size - 1)) : -1;
        JSValue text = None;
        if (index >= element->count) {
            self->parents->resize(size - 2);
            if (self->yieldsText && size > 2)
                text = element->joinedTail();
        } else {
            if (size)
                element = element->child(index), self->parents->set(size - 1, pyInt(index + 1));
            TRY(self->parents->append(element) && self->parents->append(pyInt(0)));
            if (!self->yieldsText && (isNone(self->tag) || TRY(equals(noted(element->tag), self->tag))))
                return element;
            if (self->yieldsText && (isNone(element->tag) || isStr(element->tag)))
                text = element->joinedText();
        }
        if (noted(TRY(text)); TRY(isTrue(text)))
            return text;
    }
}
static JSValue iterate(PyElement* root, JSValue tag, bool yieldsText)
{
    auto* iterator = make<PyElementIterator>(TYPE(ElementIterator));
    iterator->parents = newList(), iterator->tag = tag, iterator->root = root, iterator->yieldsText = yieldsText;
    return iterator;
}

PY_TYPE(Element, "xml.etree.ElementTree.Element", PyElement, object)
PyType* PyElement::pythonType() { return TYPE(Element); }
NEW(Element)(PyType* type, const Args&)
{
    auto* element = make<PyElement>(type);
    element->initialize(None, { });
    return element;
}
INIT(Element)(PyElement* self, const Args& args)
{
    TRY(checkParseTuple("Element", args.positional(), 1, 2));
    if (args.size() > 1 && !isAnyDict(args[1]))
        return typeError("Element() argument 2 must be dict or frozendict, not %T", args[1]);
    return self->initialize(args[0], TRY(mergeAttributes(args.get(1), args))), true;
}
ONLY_WRITES(Element, Nothing, get, find, findtext, findall, items, keys, iter, itertext)
DEF(Element, append)(PyElement* self, PyElement* item) { return noneIf(self->append(item)); }
DEF(Element, clear)(PyElement* self) { return self->clearExtra(), settle(), self->setText(None), settle(), self->setTail(None), None; }
DEF(Element, __copy__)(PyElement* self)
{
    PyElement* copy = PyElement::create(self->tag, self->attributes);
    copy->setText(self->text, self->isTextInPieces), copy->setTail(self->tail, self->isTailInPieces);
    return !self->storage || copy->replace(0, 0, self->children()) ? copy : nullptr;
}
static JSValue deepCopy(JSValue, PyDict* memo);
DEF(Element, __deepcopy__)(PyElement* self, PyDict* memo)
{
    JSValue tag = TRY(checkStack(" in Element.__deepcopy__") ? deepCopy(self->tag, memo) : JSValue());
    PyElement* copy = PyElement::create(tag, self->attributes ? TRY(deepCopy(self->attributes, memo)) : JSValue());
    copy->text = OWN(TRY(deepCopy(self->text, memo)));
    copy->isTextInPieces = self->isTextInPieces;
    copy->tail = OWN(TRY(deepCopy(self->tail, memo)));
    copy->isTailInPieces = self->isTailInPieces;
    TRY(!self->storage || copy->reserve(self->count));
    for (PoolMark mark; copy->count < self->count; mark.finish())
        TRY(copy->append(TRY(deepCopy(self->child(copy->count), memo))));
    return memo->set(idOf(self), copy) ? copy : nullptr;
}
static JSValue deepCopy(JSValue object, PyDict* memo)
{
    if (isNone(object) || isExactStr(object))
        return object;
    bool isUnshared = isCounting(object) && lifeOf(object.asCell()) / Life::one == 1 && countOf(object.asCell()) == 1 && !TRY(memo->contains(idOf(object)));
    if (isUnshared && isExactly(object, TYPE(Element)))
        return Element___deepcopy__(as<PyElement>(noted(object)), memo);
    if (isUnshared && isExactDict(object) && std::ranges::all_of(asDict(object)->keys()->span(), isExactStr) && std::ranges::all_of(asDict(object)->values()->span(), isExactStr))
        return asDict(object)->copy();
    return call(deepCopyFunction(), noted(object), memo);
}
DEF(Element, __sizeof__)(PyElement* self) { return pyInt(typeOf(self)->basicSize + (self->storage || self->attributes) * 64 + (self->storage && self->storage->size > 4 ? self->storage->size * 8 : 0)); }
DEF(Element, __getstate__)(PyElement* self)
{
    PyDict* state = newDict();
    state->set(newStr("tag"), self->tag), state->set(newStr("_children"), TRY(newList(self->children()))), state->set(newStr("attrib"), self->attributes.get() ?: newDict()), state->set(newStr("text"), self->text), state->set(newStr("tail"), self->tail);
    return state;
}
DEF(Element, __setstate__)(PyElement* self, JSValue state)
{
    ArgsBuffer buffer;
    TRY_KEEPING(isExactDict(state) ? buffer.initialize({ }, asDict(state)) : typeError("Don't know how to unpickle \"%.200R\" as an Element", state));
    BIND_ARGUMENTS(values, buffer.args, nullptr, 0, "tag", "attrib", "text", "tail", "_children");
    self->tag = TRY(values[0] ?: typeError("tag may not be NULL"));
    self->setText(orNone(values[2]), isExactList(orNone(values[2])));
    self->setTail(orNone(values[3]), isExactList(orNone(values[3])));
    if (JSValue children = values[4]) {
        Values items = TRY(givesList(children) ? asList(children) : typeError("'_children' is not a list"))->span();
        TRY(self->replace(0, self->count, { items.begin(), std::ranges::find_if_not(items, PyElement::check) }) && !hasError());
    }
    if (values[1] || values[4])
        self->attributes = values[1];
    return None;
}
DEF(Element, extend)(PyElement* self, JSValue elements)
{
    for (JSValue item : TRY(FastSequence::of(elements, "'elements' must be an iterable")).span())
        TRY(self->append(item));
    return None;
}
DEF(Element, find)(PyElement* self, JSValue path, JSValue namespaces)
{
    ssize i = 0;
    return isPath(path) || !isNone(namespaces) ? callMethod(elementPath(), ID(find), self, path, namespaces) : orNone(TRY(self->findFrom(i, path)));
}
DEF(Element, findtext)(PyElement* self, JSValue path, JSValue otherwise, JSValue namespaces)
{
    if (isPath(path) || !isNone(namespaces))
        return callMethod(elementPath(), ID(findtext), self, path, otherwise, namespaces);
    ssize i = 0;
    JSValue found = TRY(self->findFrom(i, path));
    return found ? unlessNone(TRY(as<PyElement>(found)->joinedText())) ?: emptyStr() : otherwise;
}
DEF(Element, findall)(PyElement* self, JSValue path, JSValue namespaces)
{
    if (isPath(path) || !isNone(namespaces))
        return callMethod(elementPath(), ID(findall), self, path, namespaces);
    PyList* result = newList();
    for (ssize i = 0, mark = pool.size; JSValue found = TRY(self->findFrom(i, path)); drainPool(mark))
        TRY(result->append(found));
    return result;
}
DEF(Element, iterfind)(PyElement* self, JSValue path, JSValue namespaces) { return callMethod(elementPath(), ID(iterfind), self, path, namespaces); }
DEF(Element, get)(PyElement* self, JSValue key, JSValue otherwise) { return self->attributes ? TRY(TRY(self->attributeDict())->find(key)) ?: otherwise : otherwise; }
DEF(Element, set)(PyElement* self, JSValue key, JSValue value)
{
    JSValue attributes = noted(self->ensureAttributes());
    return noneIf(isDict(attributes) ? asDict(attributes)->set(key, value) : isFrozenDict(attributes) ? typeError("frozendict object does not support item assignment") : badInternalCall());
}
DEF(Element, items)(PyElement* self) { return self->attributes ? TRY(self->attributeDict())->items() : newList(); }
DEF(Element, keys)(PyElement* self) { return self->attributes ? TRY(self->attributeDict())->keys() : newList(); }
DEF(Element, iter)(PyElement* self, JSValue tag) { return iterate(self, (isStr(tag) ? equalStrings(asStr(tag), "*") : isBytes(tag) && textOf(asBytesObject(tag)->span()) == "*") ? None : tag, false); }
DEF(Element, itertext)(PyElement* self) { return iterate(self, None, true); }
DEF(Element, insert)(PyElement* self, ssize index, PyElement* item)
{
    index = std::clamp<ssize>(index + (index < 0) * self->count, 0, self->count);
    return noneIf(self->replace(index, index, { { item } }));
}
DEF(Element, makeelement)(JSValue, JSValue tag, PyDict* attributes) { return PyElement::create(tag, TRY(mergeAttributes(attributes, { }))); }
DEF(Element, remove)(PyElement* self, PyElement* item)
{
    for (ssize i = 0; i < self->count; ++i) {
        if (PoolScope scope; TRY(equals(self->child(i), item)))
            return noneIf(i >= self->count || self->replace(i, i + 1, { }));
    }
    return valueError("%R not in %R", item, self);
}
SLOT(Element, tp_repr)(PyElement* self)
{
    ReprGuard guard(self);
    return guard.isRecursive ? runtimeError("reentrant call inside %s.__repr__", self) : format("<Element %R at %p>", self->tag, self);
}
SLOT(Element, nb_bool)(PyElement* self)
{
    TRY(deprecationWarning("Testing an element's truth value will always return True in future versions.  Use specific 'len(elem)' or 'elem is not None' test instead."));
    return !!self->count;
}
SLOT(Element, sq_length)(PyElement* self) { return self->count; }
USE_SLOT(Element, mp_length, Element_sq_length)
SLOT(Element, sq_item)(PyElement* self, ssize i) { return isValidIndex(i, self->count) ? self->child(i) : indexError("child index out of range"); }
SLOT(Element, sq_ass_item)(PyElement* self, ssize i, JSValue item)
{
    return isValidIndex(i, self->count) ? (!item || PyElement::check(item)) && self->replace(i, i + 1, Values(&item, !!item)) : indexError("child assignment index out of range");
}
SLOT(Element, mp_subscript)(PyElement* self, JSValue key)
{
    if (ssize i; hasIndex(key))
        return i = TRY(toSize(key, ty().IndexError)), Element_sq_item(self, i + (i < 0) * self->count);
    auto range = TRY(isSlice(key) ? as<PySlice>(key)->unpack() : typeError("element indices must be integers"));
    PyList* result = TRY(newList(range.adjust(self->count)));
    for (ssize i = 0; i < result->size(); ++i)
        result->set(i, self->children()[range.start + i * range.step]);
    return result;
}
SLOT(Element, mp_ass_subscript)(PyElement* self, JSValue key, JSValue value)
{
    if (ssize i; hasIndex(key))
        return i = TRY(toSize(key, ty().IndexError)), Element_sq_ass_item(self, i + (i < 0) * self->count, value);
    auto range = TRY(isSlice(key) ? as<PySlice>(key)->unpack() : typeError("element indices must be integers"));
    Items items = TRY(FastSequence::of(value ?: emptyTuple(), "assignment expects an iterable")).span();
    ssize length = range.adjust(self->count);
    if (value && range.step != 1 && std::ssize(items) != length)
        return valueError("attempt to assign sequence of size %zd to extended slice of size %zd", items.size(), length);
    TRY(std::ranges::all_of(items, PyElement::check));
    if (range.step == 1)
        return self->replace(range.start, range.start + length, items);
    PyList* children = TRY(newList(self->children()));
    PySlice* slice = newSlice(pyInt(range.start), range.stop < 0 ? None : pyInt(range.stop), pyInt(range.step));
    return !length || (ty().list->mp_ass_subscript(children, slice, value ? newTuple(items) : nullptr) && self->replace(0, self->count, children->span()));
}
static bool isPresent(JSValue value) { return value || attributeError("can't delete element attribute"); }
GETTER(Element, tag)(PyElement* self) { return self->tag; }
GETTER(Element, text)(PyElement* self) { return self->joinedText(); }
GETTER(Element, tail)(PyElement* self) { return self->joinedTail(); }
GETTER(Element, attrib)(PyElement* self) { return self->ensureAttributes(); }
SETTER(Element, tag)(PyElement* self, JSValue value) { return isPresent(value) && (self->tag = value); }
SETTER(Element, text)(PyElement* self, JSValue value) { return isPresent(value) && (self->setText(value), true); }
SETTER(Element, tail)(PyElement* self, JSValue value) { return isPresent(value) && (self->setTail(value), true); }
SETTER(Element, attrib)(PyElement* self, JSValue value) { return isPresent(value) && (isAnyDict(value) || typeError("attrib must be dict or frozendict, not %T", value)) && (self->attributes = value); }

enum Event { Start, End, StartNamespace, EndNamespace, Comment, PI, EventCount };
struct PyTreeBuilder : PyObject {
    PY_CELL(PyTreeBuilder, PyObject)
    PY_FIELDS(PyTuple*, events, JSValue, appendEvent, PyList*, stack, JSValue, data, JSValue, last, JSValue, lastForTail, JSValue, current, JSValue, piFactory, JSValue, commentFactory, JSValue, elementFactory, JSValue, root)
    bool flush()
    {
        PoolScope poolScope;
        TRY_OR(return true, !!data);
        JSValue element = noted(orNone(lastForTail ?: last.get()));
        if (auto* plain = as<PyElement>(element); isExactly(element, TYPE(Element))) {
            JSValue old = lastForTail ? plain->tail.get() : plain->text.get();
            if (isNone(old))
                return lastForTail ? plain->setTail(data, isExactList(data)) : plain->setText(data, isExactList(data)), data.clear(), true;
            if (lastForTail ? plain->isTailInPieces : plain->isTextInPieces)
                return setSequenceSlice(old, ssizeMax, ssizeMax, data) && (data.clear(), true);
        }
        JSString* name = lastForTail ? ID(tail) : ID(text);
        JSValue previous = TRY(getAttr(element, name)), joined = TRY(join(emptyStr(), TRY_OR(return true, data.get())));
        return setAttr(element, name, isNone(previous) ? joined : TRY(add(previous, joined))) && (data.clear(), true);
    }
    bool addToCurrent(JSValue node) { return isExactly(current, TYPE(Element)) ? as<PyElement>(current)->append(node) : !!callMethod(current, ID(append), node); }
    bool reports(Event event) { return events && !isNone(events->at(event)); }
    JSValue report(Event event, JSValue node) { return !reports(event) || call(appendEvent, tupleOf(events->at(event), node)) ? node : JSValue(); }
    JSValue start(JSValue tag, JSValue attributes)
    {
        JSValue node = TRY(!flush() ? JSValue() : elementFactory ? call(elementFactory, tag, attributes ?: newDict()) : PyElement::create(tag, attributes));
        JSValue parent = noted(orNone(current));
        lastForTail.clear();
        TRY(current ? addToCurrent(node) : root ? raise(parseError(), "multiple elements on top level") : !!(root = node));
        depth < stack->size() ? stack->set(depth, parent) : stack->append(parent);
        ++depth;
        last = current = unlessNone(node);
        return report(Start, node);
    }
    JSValue addData(JSValue piece)
    {
        if (data && isExactList(data))
            return noneIf(asList(data)->append(piece));
        if (data && isExactBytes(data) && isExactBytes(piece) && asBytesObject(piece)->size() == 1)
            data = OWN(TRY(add(data, piece)));
        else if (last)
            data = data ? listOf(data, piece) : piece;
        return None;
    }
    JSValue end()
    {
        TRY(flush() && (depth || indexError("pop from empty stack")));
        JSValue node = orNone(current.exchange(unlessNone(stack->at(--depth))));
        last = unlessNone(node);
        lastForTail = node;
        return report(End, node);
    }
    JSValue addOther(Event event, const Args& args)
    {
        JSValue factory = !TRY(flush()) || event == PI ? piFactory.get() : commentFactory.get();
        JSValue node = factory ? TRY(apply(factory, args)) : event == PI ? newTuple(args.positional()) : args[0];
        TRY(!(event == PI ? insertsPIs : insertsComments) || !current || (addToCurrent(node) && (lastForTail = node)));
        return report(event, node);
    }
    ssize depth { 0 };
    bool insertsComments { false };
    bool insertsPIs { false };
};
PY_TYPE(TreeBuilder, "xml.etree.ElementTree.TreeBuilder", PyTreeBuilder, object)
NEW(TreeBuilder)(PyType* type, const Args&)
{
    auto* builder = make<PyTreeBuilder>(type);
    builder->stack = newList();
    return builder;
}
INIT(TreeBuilder, "(element_factory=None, *, comment_factory=None, pi_factory=None, insert_comments=False, insert_pis=False)")(PyTreeBuilder* self, JSValue element, JSValue comment, JSValue pi, bool insertsComments, bool insertsPIs)
{
    self->elementFactory = unlessNone(element);
    self->insertsComments = (self->commentFactory = unlessNone(comment) ?: defaultCommentFactory().get()) && insertsComments;
    self->insertsPIs = (self->piFactory = unlessNone(pi) ?: defaultPIFactory().get()) && insertsPIs;
    return true;
}
DEF(TreeBuilder, data)(PyTreeBuilder* self, JSValue data) { return self->addData(data); }
DEF(TreeBuilder, start)(PyTreeBuilder* self, JSValue tag, PyDict* attributes) { return self->start(tag, attributes); }
DEF(TreeBuilder, end)(PyTreeBuilder* self, JSValue) { return self->end(); }
DEF(TreeBuilder, comment)(PyTreeBuilder* self, JSValue text) { return self->addOther(Comment, { text }); }
DEF(TreeBuilder, pi)(PyTreeBuilder* self, JSValue target, JSValue text) { return self->addOther(PI, { target, text }); }
DEF(TreeBuilder, close)(PyTreeBuilder* self) { return orNone(self->root); }

static JSString* decoded(std::string_view text) { return decodeUTF8(bytesOf(text)); }
struct PyTreeParser : PyObject {
    PY_CELL(PyTreeParser, PyObject)
    PY_FIELDS(JSValue, onClose, JSValue, onPI, JSValue, onComment, JSValue, onEnd, JSValue, onData, JSValue, onStart, JSValue, onStartNamespace, JSValue, onEndNamespace, JSValue, onDoctype, JSValue, target,
        PyDict*, entities, PyDict*, names, ValueArray*, recentNames)
    ~PyTreeParser() { std::ranges::for_each(parsers, XML_ParserFree); }
    PyTreeBuilder* builder() { return isExactly(target, TYPE(TreeBuilder)) ? as<PyTreeBuilder>(target) : nullptr; }
    XML_Parser parser() { return parsers.last(); }
    bool check() { return target || valueError("XMLParser.__init__() wasn't called"); }
    JSValue universalName(const char* name)
    {
        std::string_view text = TRY_OR(return None, name);
        size_t slot = std::hash<std::string_view>()(text) % (recentNames->size / 2) * 2;
        if (JSValue recent = recentNames->data()[slot]; recent && textOf(asBytesObject(recent)->span()) == text)
            return recentNames->data()[slot + 1];
        PyBytes* key = TRY(newBytes(text));
        JSValue value = *names->find(key) ?: TRY(names->setDefault(key, TRY(decoded((text.contains('}') ? "{" : "") + std::string(text)))));
        recentNames->set(slot, key), recentNames->set(slot + 1, value);
        return value;
    }
    Failure raiseError(XML_Error code, std::string_view message)
    {
        JSValue line = pyInt(XML_GetErrorLineNumber(parser())), column = pyInt(XML_GetErrorColumnNumber(parser()));
        JSValue error = TRY(call(parseError(), format("%s: line %S, column %S", message, line, column)));
        TRY(setAttr(error, ID(code), pyInt(+code)) && setAttr(error, ID(position), tupleOf(line, column)));
        return raiseObject(parseError(), error);
    }
    bool parse(Bytes data, bool isFinal)
    {
        do {
            Bytes chunk = consumeSpan(data, std::min<size_t>(data.size(), 1 << 20));
            bool success = XML_Parse(parser(), textOf(chunk).data() ?: "", chunk.size(), isFinal);
            TRY(!hasError() && (success || raiseError(XML_GetErrorCode(parser()), XML_ErrorString(XML_GetErrorCode(parser())))));
        } while (!data.empty());
        return true;
    }
    static JSValue callIf(JSValue handler, const auto&... arguments) { return handler ? call(handler, arguments...) : None; }
    JSValue deliver(JSValue data) { return builder() ? builder()->addData(data) : callIf(onData, data); }

    JSValue handleDefault(const char* data, int size)
    {
        TRY(size >= 2 && *data == '&');
        JSValue value = TRY(entities->find(TRY(decoded({ data + 1, data + size - 1 }))));
        return value ? deliver(value) : raiseError(XML_ERROR_UNDEFINED_ENTITY, std::string("undefined entity ").append(data, std::min(size, 100)));
    }
    JSValue handleStart(const char* name, const char** pairs)
    {
        JSValue tag = TRY(universalName(name));
        PyDict* attributes = *pairs || !builder() ? newDict() : nullptr;
        for (; *pairs; pairs += 2)
            TRY(attributes->set(TRY(universalName(pairs[0])), TRY(decoded(pairs[1]))));
        return builder() ? builder()->start(tag, attributes) : callIf(onStart, tag, attributes);
    }
    JSValue handleData(const char* data, int size) { return deliver(TRY(decoded({ data, data + size }))); }
    JSValue handleEnd(const char* name) { return builder() ? builder()->end() : callIf(onEnd, TRY(universalName(name))); }
    JSValue handleStartNamespace(const char* prefix, const char* uri)
    {
        JSValue prefixText = TRY(decoded(prefix ?: "")), uriText = TRY(decoded(uri ?: ""));
        return builder() ? builder()->report(StartNamespace, tupleOf(prefixText, uriText)) : callIf(onStartNamespace, prefixText, uriText);
    }
    JSValue handleEndNamespace(const char* prefix) { return builder() ? builder()->report(EndNamespace, None) : callIf(onEndNamespace, TRY(decoded(prefix ?: ""))); }
    JSValue handleComment(const char* text) { return builder() ? builder()->addOther(Comment, { TRY(decoded(text)) }) : callIf(onComment, TRY(decoded(text))); }
    JSValue handlePI(const char* name, const char* text)
    {
        JSValue nameText = TRY(decoded(name)), data = TRY(decoded(text));
        return !builder() ? callIf(onPI, nameText, data) : builder()->reports(PI) || builder()->insertsPIs ? builder()->addOther(PI, { nameText, data }) : None;
    }
    JSValue handleDoctype(const char* name, const char* system, const char* publicID, int)
    {
        if (onDoctype)
            return call(onDoctype, TRY(universalName(name)), TRY(universalName(publicID)), TRY(universalName(system)));
        return noneIf(TRY(hasAttr(this, ID(doctype))) && warn(ty().RuntimeWarning, STR("The doctype() method of XMLParser is ignored.  Define doctype() method on the TreeBuilder target.")));
    }
    Vector<XML_Parser, 1> parsers; // A handler may initialize the object again.
};
#define HANDLER(name) [](void* self, auto... arguments) { PoolScope scope; hasError() || static_cast<PyTreeParser*>(self)->handle##name(arguments...); }

PY_TYPE(XMLParser, "xml.etree.ElementTree.XMLParser", PyTreeParser, object)
INIT(XMLParser, "(*, target=None, encoding=None)")(PyTreeParser* self, JSValue target, const CString& encoding)
{
    XML_Parser parser = TRY_OR(return memoryError(), XML_ParserCreate_MM(encoding, nullptr, "}"));
    self->parsers.append(parser);
    self->entities = newDict(), self->names = newDict(), self->recentNames = ValueArray::create(128);
    XML_SetHashSalt(parser, hashBytes(bytesOf("expat")));
    self->target = target = unlessNone(target) ?: TreeBuilder___new__(TYPE(TreeBuilder), { });
#define FIND(field, name) self->field = OWN(TRY(getOptionalAttr(target, ID(name))));
    FIND(onStartNamespace, start_ns) FIND(onEndNamespace, end_ns) FIND(onStart, start) FIND(onData, data) FIND(onEnd, end) FIND(onComment, comment) FIND(onPI, pi) FIND(onClose, close) FIND(onDoctype, doctype)
    XML_SetUserData(parser, self);
    XML_SetNamespaceDeclHandler(parser, HANDLER(StartNamespace), HANDLER(EndNamespace));
    XML_SetElementHandler(parser, HANDLER(Start), HANDLER(End));
    XML_SetDefaultHandlerExpand(parser, HANDLER(Default));
    XML_SetCharacterDataHandler(parser, HANDLER(Data));
    XML_SetCommentHandler(parser, HANDLER(Comment));
    XML_SetProcessingInstructionHandler(parser, HANDLER(PI));
    XML_SetStartDoctypeDeclHandler(parser, HANDLER(Doctype));
    XML_SetUnknownEncodingHandler(parser, onUnknownEncoding, nullptr);
    return true;
}
MEMBER(XMLParser, entity, entities)
MEMBER(XMLParser, target, target)
GETTER(XMLParser, version)(JSValue) { return format("Expat %d.%d.%d", XML_MAJOR_VERSION, XML_MINOR_VERSION, XML_MICRO_VERSION); }
DEF(XMLParser, close)(PyTreeParser* self) { return self->check() && self->parse({ }, true) ? self->callIf(self->onClose) : JSValue(); }
DEF(XMLParser, flush)(PyTreeParser* self)
{
    XML_SetReparseDeferralEnabled(TRY(self->check()) ? self->parser() : nullptr, false);
    bool success = self->parse({ }, false);
    XML_SetReparseDeferralEnabled(self->parser(), true);
    return noneIf(success);
}
DEF(XMLParser, feed)(PyTreeParser* self, JSValue data)
{
    Buffer buffer;
    TRY(self->check() && buffer.acquire(isStr(data) ? TRY(encodeUTF8(data)) : data));
    if (isStr(data))
        XML_SetEncoding(self->parser(), "utf-8");
    return noneIf(self->parse(buffer.span(), false));
}
DEF(XMLParser, _parse_whole)(PyTreeParser* self, JSValue file)
{
    JSValue read = TRY(self->check() ? getAttr(file, ID(read)) : JSValue());
    for (bool isFirst = true;; isFirst = false) {
        PoolScope scope;
        Buffer buffer;
        JSValue data = TRY(call(read, pyInt(64 * KB)));
        if (!(isExactStr(data) || isExactBytes(data)) || !*isTrue(data))
            return !self->parse({ }, true) ? JSValue() : self->builder() ? orNone(self->builder()->root) : None;
        if (isFirst && isStr(data))
            XML_SetEncoding(self->parser(), "utf-8");
        TRY(buffer.acquire(isStr(data) ? TRY(encodeUTF8(data, "surrogatepass")) : data) && self->parse(buffer.span(), false));
    }
}
DEF(XMLParser, _setevents)(PyTreeParser* self, JSValue queue, JSValue wanted)
{
    PyTreeBuilder* builder = TRY(TRY(self->check()) && self->builder() ? self->builder() : typeError("event handling only supported for ElementTree.TreeBuilder targets"));
    builder->appendEvent = OWN(TRY(getAttr(queue, ID(append))));
    builder->events = tupleOf(None, None, None, None, None, None);
    for (JSValue event : TRY(FastSequence::of(unlessNone(wanted) ?: tupleOf(ID(end)), "events must be a sequence")).span()) {
        static constexpr std::string_view names[] = { "start", "end", "start-ns", "end-ns", "comment", "pi" };
        CString name = TRY_OR(return valueError("invalid events sequence"), isStr(event) ? utf8WithoutNulls(event) : isBytes(event) ? std::optional<CString>(asBytesObject(event)->chars()) : std::nullopt);
        ssize index = std::ranges::find(names, name.view()) - names;
        TRY(index < EventCount || valueError("unknown event '%s'", name));
        builder->events->set(index, event);
    }
    return None;
}

DEF(elementtree, SubElement)(const Args& args)
{
    PyElement* parent;
    JSValue tag;
    PyDict* attributes = nullptr;
    TRY(parseTuple("SubElement", args.positional(), 2, parent, tag, attributes));
    PyElement* element = PyElement::create(tag, TRY(mergeAttributes(attributes, args)));
    return parent->append(element) ? element : nullptr;
}
DEF(elementtree, _set_factories)(JSValue comment, JSValue pi)
{
    for (auto [factory, name] : { std::pair { comment, "Comment" }, { pi, "PI" } })
        TRY(isNone(factory) || isCallable(factory) || typeError("%s factory must be callable, not %.100s", name, factory));
    return tupleOf(orNone(defaultCommentFactory().exchange(unlessNone(comment))), orNone(defaultPIFactory().exchange(unlessNone(pi))));
}
PY_MODULE(elementtree, "_elementtree")(PyModule* module)
{
    deepCopyFunction() = OWN(TRY(importAttr(ID(copy), ID(deepcopy))));
    elementPath() = OWN(TRY(importModule(STR("xml.etree.ElementPath"))));
    return importAttr(ID(pyexpat), ID(expat_CAPI)) && module->add(asType(parseError())) && module->add(TYPE(Element)) && module->add(TYPE(TreeBuilder)) && module->add(TYPE(XMLParser));
}

#include "ElementTree.inc"

} // namespace JSC::Py
