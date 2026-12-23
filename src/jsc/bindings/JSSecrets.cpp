#include "ErrorCode.h"
#include "root.h"
#include "Secrets.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/JSCJSValue.h>
#include <JavaScriptCore/JSObject.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/Identifier.h>
#include <wtf/text/WTFString.h>
#include <wtf/text/CString.h>
#include <mutex>
#include "ObjectBindings.h"

namespace Bun {

using namespace JSC;
using namespace WTF;

namespace Secrets {

JSValue Error::toJS(VM& vm, JSGlobalObject* globalObject) const
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    // Map error type to appropriate error code
    ErrorCode errorCode = ErrorCode::ERR_SECRETS_PLATFORM_ERROR;
    String message = platformMessage;
    switch (type) {
    case ErrorType::NotFound:
        errorCode = ErrorCode::ERR_SECRETS_NOT_FOUND;
        break;
    case ErrorType::AccessDenied:
        // Map specific macOS error codes to more specific error codes
        if (code == -25308) {
            errorCode = ErrorCode::ERR_SECRETS_INTERACTION_NOT_ALLOWED;
        } else if (code == -25293) {
            errorCode = ErrorCode::ERR_SECRETS_AUTH_FAILED;
        } else if (code == -25315) {
            errorCode = ErrorCode::ERR_SECRETS_INTERACTION_REQUIRED;
        } else if (code == -128) {
            errorCode = ErrorCode::ERR_SECRETS_USER_CANCELED;
        } else {
            errorCode = ErrorCode::ERR_SECRETS_ACCESS_DENIED;
        }
        break;
    case ErrorType::None:
    case ErrorType::PlatformError:
        break;
    case ErrorType::Unavailable:
#if OS(DARWIN)
        message = "Security framework not available"_s;
#elif OS(WINDOWS)
        message = "Credential Manager not available"_s;
#else
        message = "libsecret not available"_s;
#endif
        break;
    case ErrorType::KeychainDenied:
        errorCode = ErrorCode::ERR_SECRETS_ACCESS_DENIED;
        message = "Keychain access denied. In CI environments, use {allowUnrestrictedAccess: true} option."_s;
        break;
    case ErrorType::CreateQueryFailed:
        message = "Failed to create query"_s;
        break;
    case ErrorType::CreatePasswordFailed:
        message = "Failed to create query or password data"_s;
        break;
    case ErrorType::CreateUpdateFailed:
        message = "Failed to create update dictionary"_s;
        break;
    case ErrorType::StoreFailed:
        message = "Failed to store password"_s;
        break;
    }

    // Include platform error code if available
    if (code != 0) {
        auto messageWithCode = makeString(message, " (code: "_s, String::number(code), ")"_s);
        RELEASE_AND_RETURN(scope, createError(globalObject, errorCode, messageWithCode));
    } else {
        RELEASE_AND_RETURN(scope, createError(globalObject, errorCode, message));
    }
}

}

// Options struct that will be passed through the threadpool
struct SecretsJobOptions {
    WTF_MAKE_STRUCT_TZONE_ALLOCATED(SecretsJobOptions);

    enum Operation {
        GET = 0,
        SET = 1,
        DELETE_OP = 2 // Named DELETE_OP to avoid conflict with Windows DELETE macro
    };

    Operation op;
    UTF8CString service; // thread-safe
    UTF8CString name; // thread-safe
    UTF8CString password; // thread-safe (only for SET)
    bool allowUnrestrictedAccess = false; // Controls security vs headless access (only for SET)
    Secrets::Persist persist; // Windows only (only for SET)

    // Results (filled in by threadpool)
    Secrets::Error error;
    std::optional<WTF::Vector<uint8_t>> resultPassword;
    bool deleted = false;

    SecretsJobOptions(Operation op, UTF8CString&& service, UTF8CString&& name, UTF8CString&& password, bool allowUnrestrictedAccess, Secrets::Persist persist)
        : op(op)
        , service(service)
        , name(name)
        , password(password)
        , allowUnrestrictedAccess(allowUnrestrictedAccess)
        , persist(persist)
    {
    }

    ~SecretsJobOptions()
    {
        if (password.length() > 0) {
            memsetSpan(password.mutableSpan(), 0);
        }

        if (resultPassword.has_value()) {
            memsetSpan(resultPassword.value().mutableSpan(), 0);
        }

        if (name.length() > 0) {
            memsetSpan(name.mutableSpan(), 0);
        }

        if (service.length() > 0) {
            memsetSpan(service.mutableSpan(), 0);
        }
    }

    static std::unique_ptr<SecretsJobOptions> fromJS(JSGlobalObject* globalObject, ArgList args, Operation operation)
    {
        auto& vm = globalObject->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);

        String service;
        String name;
        String password;
        bool allowUnrestrictedAccess = false;
        Secrets::Persist persist = Secrets::Persist::Enterprise;

        const auto fromOptionsObject = [&]() -> bool {
            if (args.size() < 1) {
                Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "Expected options to be an object"_s);
                return false;
            }

            JSObject* options = args.at(0).getObject();
            if (!options) {
                Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "Expected options to be an object"_s);
                return false;
            }

            JSValue serviceValue = getIfPropertyExistsPrototypePollutionMitigation(globalObject, options, Identifier::fromString(vm, "service"_s));
            RETURN_IF_EXCEPTION(scope, false);

            JSValue nameValue = getIfPropertyExistsPrototypePollutionMitigation(globalObject, options, vm.propertyNames->name);
            RETURN_IF_EXCEPTION(scope, false);

            if (!serviceValue.isString() || !nameValue.isString()) {
                Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "Expected service and name to be strings"_s);
                return false;
            }

            if (operation == SET) {
                JSValue passwordValue = getIfPropertyExistsPrototypePollutionMitigation(globalObject, options, vm.propertyNames->value);
                RETURN_IF_EXCEPTION(scope, false);

                if (passwordValue.isString()) {
                    password = passwordValue.toWTFString(globalObject);
                    RETURN_IF_EXCEPTION(scope, false);
                } else if (passwordValue.isUndefined() || passwordValue.isNull()) {
                    Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "Expected 'value' to be a string. To delete the secret, call secrets.delete instead."_s);
                    return false;
                } else {
                    Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "Expected 'value' to be a string"_s);
                    return false;
                }

                // Extract allowUnrestrictedAccess parameter (optional, defaults to false)
                JSValue allowUnrestrictedAccessValue = getIfPropertyExistsPrototypePollutionMitigation(globalObject, options, Identifier::fromString(vm, "allowUnrestrictedAccess"_s));
                RETURN_IF_EXCEPTION(scope, false);

                if (!allowUnrestrictedAccessValue.isUndefined()) {
                    allowUnrestrictedAccess = allowUnrestrictedAccessValue.toBoolean(globalObject);
                    RETURN_IF_EXCEPTION(scope, false);
                }

                // Validated on every platform so a typo does not pass on macOS and Linux, which ignore the option.
                JSValue persistValue = getIfPropertyExistsPrototypePollutionMitigation(globalObject, options, Identifier::fromString(vm, "persist"_s));
                RETURN_IF_EXCEPTION(scope, false);

                if (!persistValue.isUndefined()) {
                    std::optional<Secrets::Persist> parsedPersist;
                    if (persistValue.isString()) {
                        String persistString = persistValue.toWTFString(globalObject);
                        RETURN_IF_EXCEPTION(scope, false);
                        if (persistString == "local"_s) {
                            parsedPersist = Secrets::Persist::Local;
                        } else if (persistString == "enterprise"_s) {
                            parsedPersist = Secrets::Persist::Enterprise;
                        }
                    }
                    if (!parsedPersist) {
                        static constexpr ASCIILiteral oneOf[] = { "local"_s, "enterprise"_s };
                        Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, "options.persist"_s, "must be one of: "_s, persistValue, oneOf);
                        return false;
                    }
                    persist = *parsedPersist;
                }
            }

            service = serviceValue.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, false);
            name = nameValue.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, false);

            return true;
        };

        switch (operation) {
        case DELETE_OP:
        case SET: {
            if (args.size() > 2 && args.at(0).isString() && args.at(1).isString() && args.at(2).isString()) {
                service = args.at(0).toWTFString(globalObject);
                RETURN_IF_EXCEPTION(scope, nullptr);

                name = args.at(1).toWTFString(globalObject);
                RETURN_IF_EXCEPTION(scope, nullptr);

                password = args.at(2).toWTFString(globalObject);
                RETURN_IF_EXCEPTION(scope, nullptr);

                break;
            }

            if (!fromOptionsObject()) {
                RELEASE_AND_RETURN(scope, nullptr);
            }
            break;
        }

        case GET: {
            if (args.size() > 1 && args.at(0).isString() && args.at(1).isString()) {
                service = args.at(0).toWTFString(globalObject);
                RETURN_IF_EXCEPTION(scope, nullptr);

                name = args.at(1).toWTFString(globalObject);
                RETURN_IF_EXCEPTION(scope, nullptr);
                break;
            }

            if (!fromOptionsObject()) {
                RELEASE_AND_RETURN(scope, nullptr);
            }
            break;
        }

        default: {
            ASSERT_NOT_REACHED();
            break;
        }
        }

        RETURN_IF_EXCEPTION(scope, nullptr);

        if (service.isEmpty() || name.isEmpty()) {
            Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "Expected service and name to not be empty"_s);
            RELEASE_AND_RETURN(scope, nullptr);
        }

        if (service.contains(static_cast<char16_t>(0)) || name.contains(static_cast<char16_t>(0)) || password.contains(static_cast<char16_t>(0))) {
            Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_VALUE, "Expected service, name, and value to be strings without null bytes"_s);
            RELEASE_AND_RETURN(scope, nullptr);
        }

        RELEASE_AND_RETURN(scope, makeUnique<SecretsJobOptions>(operation, makeUTF8CString(service), makeUTF8CString(name), makeUTF8CString(password), allowUnrestrictedAccess, persist));
    }
};

// C interface implementation for the native binding
extern "C" {

// Runs on the threadpool - does the actual platform API work
void Bun__SecretsJobOptions__runTask(SecretsJobOptions* opts)
{
    // Already have CString fields, pass them directly to platform APIs
    switch (opts->op) {
    case SecretsJobOptions::GET: {
        auto result = Secrets::getPassword(opts->service, opts->name, opts->error);
        if (result.has_value()) {
            // Store as String for main thread (String is thread-safe to construct from CString)
            opts->resultPassword = WTF::move(result.value());
        }
        break;
    }

    case SecretsJobOptions::SET:
        opts->error = Secrets::setPassword(opts->service, opts->name, WTF::move(opts->password), opts->allowUnrestrictedAccess, opts->persist);
        break;

    case SecretsJobOptions::DELETE_OP:
        opts->deleted = Secrets::deletePassword(opts->service, opts->name, opts->error);
        break;
    }
}

// Runs on the main thread after threadpool completes - resolves the promise
void Bun__SecretsJobOptions__runFromJS(SecretsJobOptions* opts, JSGlobalObject* global, EncodedJSValue promiseValue)
{
    auto& vm = global->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSPromise* promise = uncheckedDowncast<JSPromise>(JSValue::decode(promiseValue));

    if (opts->error.isError()) {
        if (opts->error.type == Secrets::ErrorType::NotFound) {
            if (opts->op == SecretsJobOptions::GET) {
                // For GET operations, NotFound resolves with null
                RELEASE_AND_RETURN(scope, promise->resolve(global, vm, jsNull()));
            } else if (opts->op == SecretsJobOptions::DELETE_OP) {
                // For DELETE_OP operations, NotFound means we return false
                RELEASE_AND_RETURN(scope, promise->resolve(global, vm, jsBoolean(false)));
            }
        }
        JSValue error = opts->error.toJS(vm, global);
        RETURN_IF_EXCEPTION(scope, );
        RELEASE_AND_RETURN(scope, promise->reject(vm, error));
    } else {
        // Success cases
        JSValue result;
        switch (opts->op) {
        case SecretsJobOptions::GET:
            if (opts->resultPassword.has_value()) {
                auto resultPassword = WTF::move(opts->resultPassword.value());
                result = jsString(vm, String::fromUTF8(resultPassword.span()));
                memsetSpan(resultPassword.mutableSpan(), 0);
            } else {
                result = jsNull();
            }
            break;

        case SecretsJobOptions::SET:
            result = jsUndefined();
            break;

        case SecretsJobOptions::DELETE_OP:
            result = jsBoolean(opts->deleted);
            break;
        }
        RELEASE_AND_RETURN(scope, promise->resolve(global, vm, result));
    }
}

void Bun__SecretsJobOptions__deinit(SecretsJobOptions* opts)
{
    delete opts;
}

// Native binding exports
void Bun__Secrets__scheduleJob(JSGlobalObject* global, SecretsJobOptions* opts, EncodedJSValue promise);

} // extern "C"

JSC_DEFINE_HOST_FUNCTION(secretsGet, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(Secrets, secretsGet);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (callFrame->argumentCount() < 1) {
        Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "secrets.get requires an options object"_s);
        return JSValue::encode(jsUndefined());
    }

    auto options = SecretsJobOptions::fromJS(globalObject, ArgList(callFrame), SecretsJobOptions::GET);
    RETURN_IF_EXCEPTION(scope, {});
    ASSERT(options);

    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    Bun__Secrets__scheduleJob(globalObject, options.release(), JSValue::encode(promise));

    return JSValue::encode(promise);
}

JSC_DEFINE_HOST_FUNCTION(secretsSet, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(Secrets, secretsSet);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto options = SecretsJobOptions::fromJS(globalObject, ArgList(callFrame), SecretsJobOptions::SET);
    RETURN_IF_EXCEPTION(scope, {});
    ASSERT(options);

    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    Bun__Secrets__scheduleJob(globalObject, options.release(), JSValue::encode(promise));

    return JSValue::encode(promise);
}

JSC_DEFINE_HOST_FUNCTION(secretsDelete, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(Secrets, secretsDelete);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (callFrame->argumentCount() < 1) {
        Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "secrets.delete requires an options object"_s);
        return JSValue::encode(jsUndefined());
    }

    auto options = SecretsJobOptions::fromJS(globalObject, ArgList(callFrame), SecretsJobOptions::DELETE_OP);
    RETURN_IF_EXCEPTION(scope, {});
    ASSERT(options);

    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    Bun__Secrets__scheduleJob(globalObject, options.release(), JSValue::encode(promise));

    return JSValue::encode(promise);
}

JSObject* createSecretsObject(VM& vm, JSGlobalObject* globalObject)
{
    JSObject* object = constructEmptyObject(globalObject);

    object->putDirect(vm, vm.propertyNames->get,
        JSFunction::create(vm, globalObject, 1, "get"_s, secretsGet, ImplementationVisibility::Public),
        PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);

    object->putDirect(vm, vm.propertyNames->set,
        JSFunction::create(vm, globalObject, 2, "set"_s, secretsSet, ImplementationVisibility::Public),
        PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);

    object->putDirect(vm, vm.propertyNames->deleteKeyword,
        JSFunction::create(vm, globalObject, 1, "delete"_s, secretsDelete, ImplementationVisibility::Public),
        PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);

    return object;
}

} // namespace Bun
