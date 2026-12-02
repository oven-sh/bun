# TEMPORARY, not for merge. What CacheDelete of macOS says it can give back on the Data volume: in all, and for each
# service alone. The calls only ask. They are private, so each answer is printed as it comes.
import ctypes, os, plistlib, re, sys

cf = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
cd = ctypes.CDLL("/System/Library/PrivateFrameworks/CacheDelete.framework/CacheDelete")
utf8 = 0x08000100
cf.CFStringCreateWithCString.restype = ctypes.c_void_p
cf.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]
cf.CFNumberCreate.restype = ctypes.c_void_p
cf.CFNumberCreate.argtypes = [ctypes.c_void_p, ctypes.c_long, ctypes.c_void_p]
cf.CFDictionaryCreate.restype = ctypes.c_void_p
cf.CFDictionaryCreate.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_long, ctypes.c_void_p, ctypes.c_void_p]
cf.CFArrayCreate.restype = ctypes.c_void_p
cf.CFArrayCreate.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_long, ctypes.c_void_p]
cf.CFCopyDescription.restype = ctypes.c_void_p
cf.CFCopyDescription.argtypes = [ctypes.c_void_p]
cf.CFStringGetCString.restype = ctypes.c_bool
cf.CFStringGetCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_long, ctypes.c_uint32]


def address(name):
    return ctypes.addressof(ctypes.c_char.in_dll(cf, name))


def string(text):
    return cf.CFStringCreateWithCString(None, text.encode(), utf8)


def number(value):
    held = ctypes.c_int32(value)
    return cf.CFNumberCreate(None, 3, ctypes.byref(held))


def array(items):
    held = (ctypes.c_void_p * len(items))(*items)
    return cf.CFArrayCreate(None, held, len(items), address("kCFTypeArrayCallBacks"))


call = cd.CacheDeleteCopyPurgeableSpaceWithInfo
call.restype = ctypes.c_void_p
call.argtypes = [ctypes.c_void_p]


def ask(volume, key, urgency, services=None):
    pairs = [(string("CACHE_DELETE_VOLUME"), string(volume)), (string(key), number(urgency))]
    if services:
        pairs.append((string("CACHE_DELETE_SERVICES"), array([string(service) for service in services])))
    keys = (ctypes.c_void_p * len(pairs))(*[pair[0] for pair in pairs])
    values = (ctypes.c_void_p * len(pairs))(*[pair[1] for pair in pairs])
    info = cf.CFDictionaryCreate(
        None, keys, values, len(pairs), address("kCFTypeDictionaryKeyCallBacks"), address("kCFTypeDictionaryValueCallBacks")
    )
    result = call(info)
    if not result:
        return "no result"
    text = ctypes.create_string_buffer(1 << 20)
    cf.CFStringGetCString(cf.CFCopyDescription(result), text, len(text), utf8)
    return text.value.decode("utf-8", "replace")


def amount(text):
    at = text.find("CACHE_DELETE_AMOUNT")
    if at < 0:
        return None
    tail = text[at : at + 200]
    found = re.search(r"value = \+?(\d+)", tail) or re.search(r'= "?(\d+)', tail)
    return int(found.group(1)) if found else None


def flat(text):
    return re.sub(r"\s+", " ", text)[:1500]


def main():
    for volume in ("/System/Volumes/Data", "/"):
        for key in ("CACHE_DELETE_URGENCY", "CACHE_DELETE_URGENCY_LIMIT"):
            for urgency in (1, 2, 3, 4):
                print("==", volume, key, urgency, ":", flat(ask(volume, key, urgency)))
                sys.stdout.flush()
    services = {}
    folder = "/System/Library/CacheDelete"
    for name in sorted(os.listdir(folder)):
        try:
            with open(os.path.join(folder, name), "rb") as file:
                services[plistlib.load(file).get("CACHE_DELETE_ID") or name[:-6]] = name
        except Exception as error:
            print("cannot read", name, error)
    print("== services with a definition:", len(services))
    symbol = [service for service in services if "symbol" in service.lower()] or ["com.apple.coresymbolicationd.cache-delete"]
    for service in symbol:
        for key in ("CACHE_DELETE_URGENCY", "CACHE_DELETE_URGENCY_LIMIT"):
            for urgency in (1, 2, 3, 4):
                print("==", service, key, urgency, ":", flat(ask("/System/Volumes/Data", key, urgency, [service])))
                sys.stdout.flush()
    print("== each service alone, CACHE_DELETE_URGENCY_LIMIT 3 and 4: the amounts that are not zero")
    for service in sorted(services):
        amounts = [amount(ask("/System/Volumes/Data", "CACHE_DELETE_URGENCY_LIMIT", urgency, [service])) for urgency in (3, 4)]
        if any(amounts):
            print("%16s %16s  %s" % (amounts[0], amounts[1], service))
            sys.stdout.flush()


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--check":
        samples = [
            '{ "CACHE_DELETE_AMOUNT" = 33906466816; "CACHE_DELETE_VOLUME" = "/"; }',
            '0 : <CFString 0x1>{contents = "CACHE_DELETE_AMOUNT"} = <CFNumber 0x2 [0x3]>{value = +123456, type = kCFNumberSInt64Type}',
            '{ CACHE_DELETE_AMOUNT = 0; }',
            '{ "CACHE_DELETE_NONPURGEABLE_AMOUNT" = 5; }',
        ]
        print([amount(sample) for sample in samples])
    else:
        main()
