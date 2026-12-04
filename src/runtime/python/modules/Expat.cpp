#include "config.h"
#include "PyCode.h"

#define XML_STATIC
#define XML_DTD 1
#define XML_GE 1
#include "expat/expat.h"
#include "../Include/pyexpat.h"

namespace JSC::Py {

#define HANDLERS StartElement, EndElement, ProcessingInstruction, CharacterData, UnparsedEntityDecl, NotationDecl, StartNamespaceDecl, EndNamespaceDecl, Comment, StartCdataSection, EndCdataSection, Default, DefaultHandlerExpand, NotStandalone, ExternalEntityRef, StartDoctypeDecl, EndDoctypeDecl, EntityDecl, XmlDecl, ElementDecl, AttlistDecl, SkippedEntity
enum Handler { HANDLERS, HandlerCount };
#define STRINGIZE_ALL(...) STRINGIZE_EXPANDED(__VA_ARGS__)
#define STRINGIZE_EXPANDED(...) #__VA_ARGS__
static JSValue expatError() { return STATE(newExceptionType("xml.parsers.expat.ExpatError")); }
static JSValue text(const char* utf8, int size = -1) { return utf8 ? JSValue(decodeUTF8(bytesOf({ utf8, size < 0 ? strlen(utf8) : size }))) : None; }

struct PyXMLParser : PyObject {
    PY_CELL(PyXMLParser, PyObject)
    PY_FIELDS(Untraversed<JSValue>, names, PyList*, handlers)
    struct Owner { // Outlives the parsers of its entities.
        ~Owner() { XML_ParserFree(parser); }
        XML_Parser parser;
        std::shared_ptr<Owner> parent;
    };
    static PyXMLParser* create(XML_Parser, JSValue names, PyXMLParser* parent);
    void install(int handler, JSValue);
    JSValue name(const char* utf8)
    {
        JSValue result = TRY(text(utf8));
        return names ? as<PyDict>(names)->setDefault(result, result) : result;
    }
    int fail()
    {
        for (int i = 0; i < HandlerCount; ++i)
            install(i, None);
        XML_SetExternalEntityRefHandler(parser, [](XML_Parser, auto...) { return 0; });
        return XML_StopParser(parser, false), 0;
    }
    bool isReadyFor(Handler handler) { return !isNone(handlers->at(handler)) && !hasError() && flush(); }
    int invoke(Handler handler, std::initializer_list<JSValue> arguments)
    {
        TRY(hasError() || !isNone(handlers->at(handler)));
        SetForScope scope(isInCallback, true);
        JSValue result = TRY_OR(return fail(), hasError() ? JSValue() : apply(noted(handlers->at(handler)), Args(arguments)) ?: (addTraceback(currentError(), split(STR(STRINGIZE_ALL(HANDLERS)), STR(", "))->at(handler), STR("pyexpat.c"), 1), JSValue()));
        return handler == NotStandalone || handler == ExternalEntityRef ? TRY_OR(return (noteError("invalid '%s' event handler return value", handler == NotStandalone ? "NotStandalone" : "ExternalEntityRef"), -1), toInt64(result)) : 1;
    }
    bool deliver(const char* data, int size) { return isNone(handlers->at(CharacterData)) || TRY(invoke(CharacterData, { text(data, size) })); }
    bool flush()
    {
        auto pending = std::exchange(buffer, { });
        return pending.empty() || deliver(pending.data(), pending.size());
    }
    Failure raiseError(XML_Error code, const char* message = nullptr)
    {
        JSValue line = pyInt(XML_GetErrorLineNumber(parser)), column = pyInt(XML_GetErrorColumnNumber(parser));
        JSValue error = TRY(call(expatError(), message ? newStr(message) : format("%s: line %S, column %S", XML_ErrorString(code), line, column)));
        TRY(setAttr(error, ID(code), pyInt(code)) && setAttr(error, ID(lineno), line) && setAttr(error, ID(offset), column));
        return raiseObject(expatError(), error);
    }
    JSValue resultOf(int status) { return TRY(!hasError() && (status || raiseError(XML_GetErrorCode(parser))) && flush()), pyInt(status); }
    JSValue check(bool succeeded, float factor = 1) { return succeeded ? None : raiseError(XML_ERROR_INVALID_ARGUMENT, factor >= 1 ? "parser must be a root parser" : "'max_factor' must be at least 1.0"); }
    std::shared_ptr<Owner> owner;
    XML_Parser parser { nullptr };
    std::string buffer;
    int bufferSize { 8192 };
    bool buffersText { false }, hasOrderedAttributes { false }, onlySpecifiedAttributes { false }, hasPrefixes { false }, defersReparsing { true }, isInCallback { false };
};

static int onStartElement(PyXMLParser* self, const char* name, const char** attributes)
{
    TRY(self->isReadyFor(StartElement));
    JSValue container = self->hasOrderedAttributes ? JSValue(newList()) : newDict();
    for (int i = 0; attributes[i] && (!self->onlySpecifiedAttributes || i < XML_GetSpecifiedAttributeCount(self->parser)); i += 2) {
        JSValue key = TRY_OR(break, self->name(attributes[i])), value = TRY_OR(break, text(attributes[i + 1]));
        isList(container) ? as<PyList>(container)->append(key) && as<PyList>(container)->append(value) : setItem(container, key, value);
    }
    return self->invoke(StartElement, { self->name(name), container });
}
static void onCharacterData(PyXMLParser* self, const char* data, int size)
{
    TRY_VOID(!hasError() && (std::ssize(self->buffer) + size <= self->bufferSize || self->flush()) && !isNone(self->handlers->at(CharacterData)));
    self->buffersText && size <= self->bufferSize ? void(self->buffer.append(data, size)) : void(self->deliver(data, size));
}
static JSValue contentModel(XML_Content& model)
{
    PyList* children = TRY(checkStack(" in conv_content_model") ? newList() : nullptr);
    for (auto& child : std::span(model.children, model.numchildren))
        children->append(TRY(contentModel(child)));
    return tupleOf(pyInt(model.type), pyInt(model.quant), TRY(text(model.name)), newTuple(children->span()));
}
static void onElementDecl(PyXMLParser* self, const char* name, XML_Content* model)
{
    if (self->isReadyFor(ElementDecl))
        self->invoke(ElementDecl, { self->name(name), contentModel(*model) });
    XML_FreeContentModel(self->parser, model);
}
static int onEndElement(PyXMLParser* self, const char* a) { return self->isReadyFor(EndElement) ? self->invoke(EndElement, { self->name(a) }) : 0; }
static int onProcessingInstruction(PyXMLParser* self, const char* a, const char* b) { return self->isReadyFor(ProcessingInstruction) ? self->invoke(ProcessingInstruction, { self->name(a), text(b) }) : 0; }
static int onUnparsedEntityDecl(PyXMLParser* self, const char* a, const char* b, const char* c, const char* d, const char* e) { return self->isReadyFor(UnparsedEntityDecl) ? self->invoke(UnparsedEntityDecl, { self->name(a), self->name(b), self->name(c), self->name(d), self->name(e) }) : 0; }
static int onNotationDecl(PyXMLParser* self, const char* a, const char* b, const char* c, const char* d) { return self->isReadyFor(NotationDecl) ? self->invoke(NotationDecl, { self->name(a), self->name(b), self->name(c), self->name(d) }) : 0; }
static int onStartNamespaceDecl(PyXMLParser* self, const char* a, const char* b) { return self->isReadyFor(StartNamespaceDecl) ? self->invoke(StartNamespaceDecl, { self->name(a), self->name(b) }) : 0; }
static int onEndNamespaceDecl(PyXMLParser* self, const char* a) { return self->isReadyFor(EndNamespaceDecl) ? self->invoke(EndNamespaceDecl, { self->name(a) }) : 0; }
static int onComment(PyXMLParser* self, const char* a) { return self->isReadyFor(Comment) ? self->invoke(Comment, { text(a) }) : 0; }
static int onStartCdataSection(PyXMLParser* self) { return self->isReadyFor(StartCdataSection) ? self->invoke(StartCdataSection, { }) : 0; }
static int onEndCdataSection(PyXMLParser* self) { return self->isReadyFor(EndCdataSection) ? self->invoke(EndCdataSection, { }) : 0; }
static int onDefault(PyXMLParser* self, const char* a, int size) { return self->isReadyFor(Default) ? self->invoke(Default, { text(a, size) }) : 0; }
static int onDefaultHandlerExpand(PyXMLParser* self, const char* a, int size) { return self->isReadyFor(DefaultHandlerExpand) ? self->invoke(DefaultHandlerExpand, { text(a, size) }) : 0; }
static int onNotStandalone(PyXMLParser* self) { return self->isReadyFor(NotStandalone) ? self->invoke(NotStandalone, { }) : 0; }
static int onExternalEntityRef(PyXMLParser* self, const char* a, const char* b, const char* c, const char* d) { return self->isReadyFor(ExternalEntityRef) ? self->invoke(ExternalEntityRef, { text(a), self->name(b), self->name(c), self->name(d) }) : 0; }
static int onStartDoctypeDecl(PyXMLParser* self, const char* a, const char* b, const char* c, int d) { return self->isReadyFor(StartDoctypeDecl) ? self->invoke(StartDoctypeDecl, { self->name(a), self->name(b), self->name(c), pyInt(d) }) : 0; }
static int onEndDoctypeDecl(PyXMLParser* self) { return self->isReadyFor(EndDoctypeDecl) ? self->invoke(EndDoctypeDecl, { }) : 0; }
static int onEntityDecl(PyXMLParser* self, const char* a, int b, const char* c, int size, const char* d, const char* e, const char* f, const char* g) { return self->isReadyFor(EntityDecl) ? self->invoke(EntityDecl, { self->name(a), pyInt(b), text(c, size), self->name(d), self->name(e), self->name(f), self->name(g) }) : 0; }
static int onXmlDecl(PyXMLParser* self, const char* a, const char* b, int c) { return self->isReadyFor(XmlDecl) ? self->invoke(XmlDecl, { text(a), text(b), pyInt(c) }) : 0; }
static int onAttlistDecl(PyXMLParser* self, const char* a, const char* b, const char* c, const char* d, int e) { return self->isReadyFor(AttlistDecl) ? self->invoke(AttlistDecl, { self->name(a), self->name(b), text(c), text(d), pyInt(e) }) : 0; }
static int onSkippedEntity(PyXMLParser* self, const char* a, int b) { return self->isReadyFor(SkippedEntity) ? self->invoke(SkippedEntity, { self->name(a), pyInt(b) }) : 0; }
template<auto function, typename Result, typename Self, typename... Rest> static void setHandler(void (*setter)(XML_Parser, Result (*)(Self, Rest...)), XML_Parser parser, bool isOn)
{
    setter(parser, isOn ? +[](Self self, Rest... rest) { return PoolScope(), Result(function(std::bit_cast<PyXMLParser*>(self), rest...)); } : nullptr);
}
void PyXMLParser::install(int handler, JSValue value)
{
    bool isOn = !isNone(value) || (handler == CharacterData && isInCallback);
    setSequenceItem(handlers.get(), handler, value);
    switch (handler) {
#define CASE(name, suffix) case name: return setHandler<on##name>(XML_Set##name##suffix, parser, isOn);
    CASE(StartElement, Handler) CASE(EndElement, Handler) CASE(ProcessingInstruction, Handler) CASE(CharacterData, Handler) CASE(UnparsedEntityDecl, Handler) CASE(NotationDecl, Handler) CASE(StartNamespaceDecl, Handler) CASE(EndNamespaceDecl, Handler) CASE(Comment, Handler) CASE(StartCdataSection, Handler) CASE(EndCdataSection, Handler)
    CASE(Default, Handler) CASE(DefaultHandlerExpand, ) CASE(NotStandalone, Handler) CASE(ExternalEntityRef, Handler) CASE(StartDoctypeDecl, Handler) CASE(EndDoctypeDecl, Handler) CASE(EntityDecl, Handler) CASE(XmlDecl, Handler) CASE(ElementDecl, Handler) CASE(AttlistDecl, Handler) CASE(SkippedEntity, Handler)
    }
}
int onUnknownEncoding(void*, const char* name, XML_Encoding*);
int onUnknownEncoding(void*, const char* name, XML_Encoding* info)
{
    uint8_t bytes[256];
    std::iota(bytes, bytes + 256, 0);
    Str characters(TRY(hasError() ? nullptr : decode(bytes, name, "replace")));
    TRY(characters.size() == 256 || valueError("multi-byte encodings are not supported"));
    for (int i = 0; i < 256; ++i)
        info->map[i] = characters[i] == 0xfffd ? -1 : characters[i];
    return XML_STATUS_OK;
}

PY_TYPE(parser, "pyexpat.xmlparser", PyXMLParser, object)
PyXMLParser* PyXMLParser::create(XML_Parser parser, JSValue names, PyXMLParser* parent)
{
    auto* self = make<PyXMLParser>(TYPE(parser));
    self->owner.reset(new Owner { self->parser = TRY_OR(return memoryError(), parser), parent ? parent->owner : nullptr });
    self->names = names, self->handlers = as<PyList>(sequenceRepeat(newList(std::array { None }), HandlerCount));
    XML_SetUserData(parser, self), XML_SetExternalEntityRefHandlerArg(parser, self), XML_SetUnknownEncodingHandler(parser, onUnknownEncoding, nullptr);
    return self;
}
template<int handler> static JSValue getHandler(JSValue self) { return as<PyXMLParser>(self)->handlers->at(handler); }
static bool isPresent(JSValue value) { return value || runtimeError("Cannot delete attribute"); }
template<int handler> static bool putHandler(JSValue self, JSValue value) { return isPresent(value) && (handler != CharacterData || as<PyXMLParser>(self)->flush()) && (as<PyXMLParser>(self)->install(handler, value), true); }
template<auto function> static JSValue getNumber(JSValue self) { return pyInt(static_cast<int64_t>(function(as<PyXMLParser>(self)->parser))); }
template<auto field> static JSValue getFlag(JSValue self) { return pyBool(as<PyXMLParser>(self)->*field); }
template<auto field> static bool putFlag(JSValue object, JSValue value)
{
    auto* self = as<PyXMLParser>(object);
    self->*field = TRY(isPresent(value)) && TRY(isTrue(value));
    XML_SetReturnNSTriplet(self->parser, self->hasPrefixes);
    return self->buffersText || self->flush();
}
USE_GETSET(parser, ErrorCode, getNumber<XML_GetErrorCode>, nullptr)
USE_GETSET(parser, ErrorLineNumber, getNumber<XML_GetErrorLineNumber>, nullptr)
USE_GETSET(parser, ErrorColumnNumber, getNumber<XML_GetErrorColumnNumber>, nullptr)
USE_GETSET(parser, ErrorByteIndex, getNumber<XML_GetErrorByteIndex>, nullptr)
USE_GETSET(parser, CurrentLineNumber, getNumber<XML_GetCurrentLineNumber>, nullptr)
USE_GETSET(parser, CurrentColumnNumber, getNumber<XML_GetCurrentColumnNumber>, nullptr)
USE_GETSET(parser, CurrentByteIndex, getNumber<XML_GetCurrentByteIndex>, nullptr)
USE_GETSET(parser, buffer_text, getFlag<&PyXMLParser::buffersText>, putFlag<&PyXMLParser::buffersText>)
USE_GETSET(parser, namespace_prefixes, getFlag<&PyXMLParser::hasPrefixes>, putFlag<&PyXMLParser::hasPrefixes>)
USE_GETSET(parser, ordered_attributes, getFlag<&PyXMLParser::hasOrderedAttributes>, putFlag<&PyXMLParser::hasOrderedAttributes>)
USE_GETSET(parser, specified_attributes, getFlag<&PyXMLParser::onlySpecifiedAttributes>, putFlag<&PyXMLParser::onlySpecifiedAttributes>)
USE_GETSET(parser, StartElementHandler, getHandler<StartElement>, putHandler<StartElement>)
USE_GETSET(parser, EndElementHandler, getHandler<EndElement>, putHandler<EndElement>)
USE_GETSET(parser, ProcessingInstructionHandler, getHandler<ProcessingInstruction>, putHandler<ProcessingInstruction>)
USE_GETSET(parser, CharacterDataHandler, getHandler<CharacterData>, putHandler<CharacterData>)
USE_GETSET(parser, UnparsedEntityDeclHandler, getHandler<UnparsedEntityDecl>, putHandler<UnparsedEntityDecl>)
USE_GETSET(parser, NotationDeclHandler, getHandler<NotationDecl>, putHandler<NotationDecl>)
USE_GETSET(parser, StartNamespaceDeclHandler, getHandler<StartNamespaceDecl>, putHandler<StartNamespaceDecl>)
USE_GETSET(parser, EndNamespaceDeclHandler, getHandler<EndNamespaceDecl>, putHandler<EndNamespaceDecl>)
USE_GETSET(parser, CommentHandler, getHandler<Comment>, putHandler<Comment>)
USE_GETSET(parser, StartCdataSectionHandler, getHandler<StartCdataSection>, putHandler<StartCdataSection>)
USE_GETSET(parser, EndCdataSectionHandler, getHandler<EndCdataSection>, putHandler<EndCdataSection>)
USE_GETSET(parser, DefaultHandler, getHandler<Default>, putHandler<Default>)
USE_GETSET(parser, DefaultHandlerExpand, getHandler<DefaultHandlerExpand>, putHandler<DefaultHandlerExpand>)
USE_GETSET(parser, NotStandaloneHandler, getHandler<NotStandalone>, putHandler<NotStandalone>)
USE_GETSET(parser, ExternalEntityRefHandler, getHandler<ExternalEntityRef>, putHandler<ExternalEntityRef>)
USE_GETSET(parser, StartDoctypeDeclHandler, getHandler<StartDoctypeDecl>, putHandler<StartDoctypeDecl>)
USE_GETSET(parser, EndDoctypeDeclHandler, getHandler<EndDoctypeDecl>, putHandler<EndDoctypeDecl>)
USE_GETSET(parser, EntityDeclHandler, getHandler<EntityDecl>, putHandler<EntityDecl>)
USE_GETSET(parser, XmlDeclHandler, getHandler<XmlDecl>, putHandler<XmlDecl>)
USE_GETSET(parser, ElementDeclHandler, getHandler<ElementDecl>, putHandler<ElementDecl>)
USE_GETSET(parser, AttlistDeclHandler, getHandler<AttlistDecl>, putHandler<AttlistDecl>)
USE_GETSET(parser, SkippedEntityHandler, getHandler<SkippedEntity>, putHandler<SkippedEntity>)
MEMBER(parser, intern, names)
GETTER(parser, buffer_used)(PyXMLParser* self) { return pyInt(self->buffer.size()); }
GETTER(parser, buffer_size)(PyXMLParser* self) { return pyInt(self->bufferSize); }
SETTER(parser, buffer_size)(PyXMLParser* self, JSValue value)
{
    int64_t size = TRY(isPresent(value) && (isInt(value) || typeError("buffer_size must be an integer"))) ? TRY(toInt64(value)) : 0;
    if (size <= 0 || size > INT_MAX)
        return size <= 0 ? valueError("buffer_size must be greater than zero") : valueError("buffer_size must not be greater than %i", INT_MAX);
    return size == self->bufferSize || (self->flush() && (self->bufferSize = size, self->buffersText = true));
}
DEF(parser, Parse)(PyXMLParser* self, JSValue data, bool isFinal)
{
    Buffer buffer;
    TRY(!self->isInCallback || runtimeError("cannot call Parse() from within a handler"));
    TRY(buffer.acquire(isStr(data) ? TRY(encodeUTF8(data)) : data));
    if (isStr(data))
        XML_SetEncoding(self->parser, "utf-8");
    ssize position = 0, chunk = 1 << 20;
    for (; buffer.length - position > chunk; position += chunk)
        TRY_OR(return self->resultOf(0), XML_Parse(self->parser, buffer.chars() + position, chunk, false));
    return self->resultOf(XML_Parse(self->parser, buffer.chars() + position, buffer.length - position, isFinal));
}
DEF(parser, ParseFile)(PyXMLParser* self, JSValue file)
{
    TRY(!self->isInCallback || runtimeError("cannot call ParseFile() from within a handler"));
    for (JSValue read = TRY_OR(return typeError("argument must have 'read' attribute"), TRY(getOptionalAttr(file, ID(read))));;) {
        PoolScope scope;
        Buffer buffer;
        TRY_OR(return self->resultOf(0), XML_GetBuffer(self->parser, 2048));
        JSValue data = TRY(call(read, pyInt(2048)));
        TRY(isBytes(data) || isByteArray(data) ? buffer.acquire(data) : typeError("read() did not return a bytes object (type=%T)", data));
        if (buffer.length > 2048)
            return valueError("read() returned too much data: %i bytes requested, %zd returned", 2048, buffer.length);
        if (int status = XML_Parse(self->parser, buffer.chars(), buffer.length, !buffer.length); !status || !buffer.length || hasError())
            return self->resultOf(status);
    }
}
DEF(parser, SetBase)(PyXMLParser* self, CString& base) { return XML_SetBase(self->parser, base.data()) ? None : memoryError(); }
DEF(parser, GetBase)(PyXMLParser* self) { return text(XML_GetBase(self->parser)); }
DEF(parser, GetInputContext)(PyXMLParser* self)
{
    int offset, size;
    const char* data = TRY_OR(return None, self->isInCallback ? XML_GetInputContext(self->parser, &offset, &size) : nullptr);
    return newBytes(std::string_view(data + offset, size - offset));
}
DEF(parser, ExternalEntityParserCreate)(PyXMLParser* self, std::optional<CString>& context, CString& encoding)
{
    auto* child = TRY(PyXMLParser::create(XML_ExternalEntityParserCreate(self->parser, context ? context->data() : nullptr, encoding.data()), self->names, self));
    child->bufferSize = self->bufferSize, child->handlers = newList(self->handlers->span());
    memcpy(&child->buffersText, &self->buffersText, 5);
    return child;
}
DEF(parser, SetParamEntityParsing)(PyXMLParser* self, int flag) { return pyInt(XML_SetParamEntityParsing(self->parser, static_cast<XML_ParamEntityParsing>(flag))); }
DEF(parser, UseForeignDTD)(PyXMLParser* self, bool flag) { return self->raiseError(TRY_OR(return None, XML_UseForeignDTD(self->parser, flag))); }
DEF(parser, SetBillionLaughsAttackProtectionActivationThreshold)(PyXMLParser* self, uint64_t value) { return self->check(XML_SetBillionLaughsAttackProtectionActivationThreshold(self->parser, value)); }
DEF(parser, SetBillionLaughsAttackProtectionMaximumAmplification)(PyXMLParser* self, float value) { return self->check(XML_SetBillionLaughsAttackProtectionMaximumAmplification(self->parser, value), value); }
DEF(parser, SetAllocTrackerActivationThreshold)(PyXMLParser* self, uint64_t value) { return self->check(XML_SetAllocTrackerActivationThreshold(self->parser, value)); }
DEF(parser, SetAllocTrackerMaximumAmplification)(PyXMLParser* self, float value) { return self->check(XML_SetAllocTrackerMaximumAmplification(self->parser, value), value); }
DEF(parser, SetReparseDeferralEnabled)(PyXMLParser* self, bool value) { return XML_SetReparseDeferralEnabled(self->parser, self->defersReparsing = value), None; }
DEF(parser, GetReparseDeferralEnabled)(PyXMLParser* self) { return pyBool(self->defersReparsing); }

DEF(expat, ParserCreate)(CString& encoding, CString& separator, JSValue names)
{
    if (separator.length() > 1)
        return valueError("namespace_separator must be at most one character, omitted, or None");
    if (names && !isNone(names) && !isDict(names))
        return typeError("intern must be a dictionary");
    auto* self = TRY(PyXMLParser::create(XML_ParserCreate_MM(encoding.data(), nullptr, separator.data()), !names ? newDict() : isNone(names) ? JSValue() : names, nullptr));
    return XML_SetHashSalt(self->parser, hashBytes(bytesOf("expat"))), self;
}
DEF(expat, ErrorString)(long code) { return text(XML_ErrorString(static_cast<XML_Error>(code))); }
static PyModule* addSubmodule(PyModule* parent, const char* name, const char* doc)
{
    PyModule* module = newModule(format("pyexpat.%s", name));
    return TRY(setItem(TRY(sysAttr(ID(modules))), format("pyexpat.%s", name), module) && parent->add(name, module) && module->add("__doc__", newStr(doc))), module;
}
PY_MODULE(expat, "pyexpat")(PyModule* module)
{
    static PyExpat_CAPI api { const_cast<char*>(PyExpat_CAPI_MAGIC), sizeof(api), XML_MAJOR_VERSION, XML_MINOR_VERSION, XML_MICRO_VERSION, XML_ErrorString, XML_GetErrorCode, XML_GetErrorColumnNumber, XML_GetErrorLineNumber, XML_Parse,
        XML_ParserCreate_MM, XML_ParserFree, XML_SetCharacterDataHandler, XML_SetCommentHandler, XML_SetDefaultHandlerExpand, XML_SetElementHandler, XML_SetNamespaceDeclHandler, XML_SetProcessingInstructionHandler,
        XML_SetUnknownEncodingHandler, XML_SetUserData, XML_SetStartDoctypeDeclHandler, XML_SetEncoding, onUnknownEncoding, XML_SetHashSalt, XML_SetReparseDeferralEnabled, XML_SetAllocTrackerActivationThreshold,
        XML_SetAllocTrackerMaximumAmplification, XML_SetBillionLaughsAttackProtectionActivationThreshold, XML_SetBillionLaughsAttackProtectionMaximumAmplification, XML_SetHashSalt16Bytes };
    TRY(module->add("expat_CAPI", newCapsule(&api, PyExpat_CAPSULE_NAME)));
    PyModule* errors = TRY(addSubmodule(module, "errors", "Constants used to describe error conditions."));
    PyDict *codes = newDict(), *messages = newDict();
    for (int code = 0; JSValue name : split(newStr("NO_MEMORY SYNTAX NO_ELEMENTS INVALID_TOKEN UNCLOSED_TOKEN PARTIAL_CHAR TAG_MISMATCH DUPLICATE_ATTRIBUTE JUNK_AFTER_DOC_ELEMENT PARAM_ENTITY_REF UNDEFINED_ENTITY RECURSIVE_ENTITY_REF ASYNC_ENTITY BAD_CHAR_REF BINARY_ENTITY_REF ATTRIBUTE_EXTERNAL_ENTITY_REF MISPLACED_XML_PI UNKNOWN_ENCODING INCORRECT_ENCODING UNCLOSED_CDATA_SECTION EXTERNAL_ENTITY_HANDLING NOT_STANDALONE UNEXPECTED_STATE ENTITY_DECLARED_IN_PE FEATURE_REQUIRES_XML_DTD CANT_CHANGE_FEATURE_ONCE_PARSING UNBOUND_PREFIX UNDECLARING_PREFIX INCOMPLETE_PE XML_DECL TEXT_DECL PUBLICID SUSPENDED NOT_SUSPENDED ABORTED FINISHED SUSPEND_PE RESERVED_PREFIX_XML RESERVED_PREFIX_XMLNS RESERVED_NAMESPACE_URI INVALID_ARGUMENT NO_BUFFER AMPLIFICATION_LIMIT_BREACH NOT_STARTED"), nullptr)->span()) {
        JSString* message = newStr(XML_ErrorString(static_cast<XML_Error>(++code)));
        errors->dict->set(intern(format("XML_ERROR_%U", name)), message), codes->set(message, pyInt(code)), setItem(messages, pyInt(code), message);
    }
    PyList* features = newList();
    for (auto* feature = XML_GetFeatureList(); feature->feature; ++feature)
        features->append(tupleOf(newStr(feature->name), pyInt(feature->value)));
    return errors->add("codes", codes) && errors->add("messages", messages) && module->add("error", expatError()) && module->add("ExpatError", expatError()) && module->add("XMLParserType", TYPE(parser)) && module->add("features", features)
        && module->add("EXPAT_VERSION", newStr(XML_ExpatVersion())) && module->add("version_info", tupleOf(pyInt(XML_MAJOR_VERSION), pyInt(XML_MINOR_VERSION), pyInt(XML_MICRO_VERSION))) && module->add("native_encoding", STR("UTF-8"))
        && ADD_CONSTANTS(module, XML_PARAM_ENTITY_PARSING_NEVER, XML_PARAM_ENTITY_PARSING_UNLESS_STANDALONE, XML_PARAM_ENTITY_PARSING_ALWAYS) && ADD_CONSTANTS(TRY(addSubmodule(module, "model", "Constants used to interpret content model information.")),
            XML_CTYPE_EMPTY, XML_CTYPE_ANY, XML_CTYPE_MIXED, XML_CTYPE_NAME, XML_CTYPE_CHOICE, XML_CTYPE_SEQ, XML_CQUANT_NONE, XML_CQUANT_OPT, XML_CQUANT_REP, XML_CQUANT_PLUS);
}

#include "Expat.inc"

} // namespace JSC::Py
