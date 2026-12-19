// A part of StaticNetwork.cpp. A certificate or a public key is passed as its DER, so none has state here.

static Value encoded(auto encode, auto* object)
{
    uint8_t* der = nullptr;
    int size = encode(object, &der);
    bssl::UniquePtr<uint8_t> owner(der);
    return size > 0 ? Value(copyOf(der, size)) : Value();
}
static Value contentsOf(ncrypto::BIOPointer bio)
{
    BUF_MEM* memory = bio ? static_cast<BUF_MEM*>(bio) : nullptr;
    return memory ? Value(decode({ memory->data, memory->length })) : Value();
}
// As in NodeTLS.cpp, a bundled one has longer lines and no break at its end.
static String pemOf(const uint8_t* der, size_t size, bool isBundled)
{
    size_t line = isBundled ? 72 : 64;
    std::string body(simdutf::base64_length_from_binary_with_lines(size, simdutf::base64_default, line), 0);
    simdutf::binary_to_base64_with_lines(reinterpret_cast<const char*>(der), size, body.data(), line, simdutf::base64_default);
    return decode("-----BEGIN CERTIFICATE-----\n" + body + "\n-----END CERTIFICATE-----" + (isBundled ? "" : "\n"));
}
static Value pemOf(X509* certificate)
{
    auto der = encoded(i2d_X509, certificate);
    auto* bytes = std::get_if<Buffer>(&der.held);
    RELEASE_ASSERT(bytes);
    return pemOf(bytes->span().data(), bytes->size(), false);
}

static List knownAuthorities(std::string kind)
{
    List out;
    STACK_OF(X509)* parsed = nullptr;
    if (kind.starts_with("bundled")) {
        const uint8_t* const* all;
        const size_t* sizes;
        for (size_t n = 0, count = us_bundled_root_certs_der(&all, &sizes); n < count; n++)
            out.push_back(pemOf(all[n], sizes[n], kind == "bundled"));
    } else if (kind == "system") {
        auto& system = us_get_root_system_certs();
        for (size_t n = 0; system.lazy && n < X509_LAZY_CERT_SET_num(system.lazy); n++) {
            auto* der = X509_LAZY_CERT_SET_get0_der(system.lazy, n);
            out.push_back(pemOf(CRYPTO_BUFFER_data(der), CRYPTO_BUFFER_len(der), false));
        }
        parsed = system.parsed;
    } else if (kind == "openssl") {
        for (X509* certificate : us_get_openssl_default_certs())
            out.push_back(pemOf(certificate));
    } else if (auto* extra = us_get_root_extra_cert_instances(); kind == "extra")
        parsed = extra;
    for (size_t n = 0; n < sk_X509_num(parsed); n++)
        out.push_back(pemOf(sk_X509_value(parsed, n)));
    return out;
}
static List authoritySources() { return { Bun__defaultCASources().bundled, Bun__defaultCASources().system }; }
// Undefined if one is malformed.
static Value parseAuthorities(std::string text)
{
    ncrypto::ClearErrorOnReturn clears;
    ERR_clear_error();
    bssl::UniquePtr<BIO> input(BIO_new_mem_buf(text.data(), text.size()));
    List out;
    while (bssl::UniquePtr<X509> certificate { PEM_read_bio_X509(input.get(), nullptr, [](char*, int, int, void*) { return 0; }, nullptr) })
        out.push_back(pemOf(certificate.get()));
    uint32_t error = ERR_peek_last_error();
    return !error || (ERR_GET_LIB(error) == ERR_LIB_PEM && ERR_GET_REASON(error) == PEM_R_NO_START_LINE) ? Value(std::move(out)) : Value();
}

template<typename T> static bssl::UniquePtr<T> parseDER(T* (*parse)(T**, const uint8_t**, long), Bytes der)
{
    const uint8_t* at = der.data();
    return bssl::UniquePtr<T>(parse(nullptr, &at, der.size()));
}
static String nameOfObject(const ASN1_OBJECT* object, bool isNumeric)
{
    char text[256] = "";
    if (int nid = OBJ_obj2nid(object); nid != NID_undef && !isNumeric && OBJ_nid2sn(nid))
        return decode(OBJ_nid2sn(nid));
    OBJ_obj2txt(text, sizeof text, object, 1);
    return decode(text);
}
static List entriesOf(X509_NAME* name)
{
    List out;
    for (int n = 0; n < X509_NAME_entry_count(name); n++) {
        auto* entry = X509_NAME_get_entry(name, n);
        uint8_t* text = nullptr;
        int size = ASN1_STRING_to_UTF8(&text, X509_NAME_ENTRY_get_data(entry));
        if (bssl::UniquePtr<uint8_t> owner(text); size >= 0)
            out.push_back(List { nameOfObject(X509_NAME_ENTRY_get_object(entry), false), decode({ reinterpret_cast<char*>(text), static_cast<size_t>(size) }) });
    }
    return out;
}
static ncrypto::EVPKeyPointer privateKeyOf(Bytes der)
{
    CBS input(der);
    return ncrypto::EVPKeyPointer(EVP_parse_private_key(&input));
}
static Value certificateAsk(Bytes der, std::string what, Bytes other)
{
    ncrypto::ClearErrorOnReturn clears;
    if (what == "raw") {
        auto parsed = ncrypto::X509Pointer::Parse({ der.data(), der.size() });
        return parsed ? encoded(i2d_X509, parsed.value.get()) : Value();
    }
    // Questions come in rows about one certificate.
    static NeverDestroyed<std::pair<Buffer, bssl::UniquePtr<X509>>> latest;
    if (!std::ranges::equal(latest->first, der))
        latest.get() = { copyOf(der.data(), der.size()), parseDER(d2i_X509, der) };
    using View = ncrypto::X509View;
    View view(latest->second.get());
    if (!view)
        return {};
    static constexpr std::pair<const char*, ncrypto::BIOPointer (View::*)() const> texts[] = { { "pem", &View::toPEM }, { "subject", &View::getSubject }, { "issuer", &View::getIssuer },
        { "subjectAltName", &View::getSubjectAltName }, { "infoAccess", &View::getInfoAccess }, { "validFrom", &View::getValidFrom }, { "validTo", &View::getValidTo } };
    for (auto [name, get] : texts) {
        if (what == name)
            return contentsOf((view.*get)());
    }
    if (what == "names")
        return List { entriesOf(X509_get_subject_name(view.get())), entriesOf(X509_get_issuer_name(view.get())) };
    if (what == "ca")
        return view.isCA();
    if (what == "serialNumber") {
        auto serial = view.getSerialNumber();
        return decode({ static_cast<const char*>(serial.get()), serial.size() }).convertToASCIIUppercase();
    }
    if (what == "key")
        return X509_get0_pubkey(view.get()) ? encoded(i2d_PUBKEY, X509_get0_pubkey(view.get())) : Value();
    if (what == "isIssuedBy")
        return view.isIssuedBy(View(parseDER(d2i_X509, other).get()));
    if (what == "hasPrivateKey")
        return view.checkPrivateKey(privateKeyOf(other));
    if (what == "isSignedBy")
        return view.checkPublicKey(ncrypto::EVPKeyPointer(parseDER(d2i_PUBKEY, other).release()));
    if (what.starts_with("sha") && EVP_get_digestbyname(what.c_str()))
        return view.getFingerprint(EVP_get_digestbyname(what.c_str())).value_or(String());
    auto usage = view.getKeyUsage();
    List out;
    for (size_t n = 0; n < sk_ASN1_OBJECT_num(usage.get()); n++)
        out.push_back(nameOfObject(sk_ASN1_OBJECT_value(usage.get(), n), true));
    return usage && what == "keyUsage" ? Value(std::move(out)) : Value();
}

static Buffer bytesOfNumber(const BIGNUM* number, size_t size)
{
    Buffer out(std::max<size_t>(size, BN_num_bytes(number)));
    BN_bn2bin_padded(out.mutableSpan().data(), out.size(), number);
    return out;
}
// The type and the bits. Then the modulus and the exponent, or both coordinates, both names of the curve and the point.
static Value publicKeyParts(Bytes der)
{
    ncrypto::ClearErrorOnReturn clears;
    auto key = parseDER(d2i_PUBKEY, der);
    int type = key ? EVP_PKEY_id(key.get()) : 0;
    if (type == EVP_PKEY_ED25519)
        return List { decode("ed25519"), 256 };
    if (auto* rsa = type == EVP_PKEY_RSA ? EVP_PKEY_get0_RSA(key.get()) : nullptr)
        return List { decode("rsa"), RSA_bits(rsa), bytesOfNumber(RSA_get0_n(rsa), 0), bytesOfNumber(RSA_get0_e(rsa), 0) };
    auto* ec = type == EVP_PKEY_EC ? EVP_PKEY_get0_EC_KEY(key.get()) : nullptr;
    bssl::UniquePtr<BIGNUM> x(BN_new()), y(BN_new());
    auto* group = ec ? EC_KEY_get0_group(ec) : nullptr;
    if (!group || !EC_POINT_get_affine_coordinates(group, EC_KEY_get0_public_key(ec), x.get(), y.get(), nullptr))
        return {};
    int size = (EC_GROUP_get_degree(group) + 7) / 8, curve = EC_GROUP_get_curve_name(group);
    return List { decode("ec"), EC_GROUP_order_bits(group), bytesOfNumber(x.get(), size), bytesOfNumber(y.get(), size),
        textOrNothing(OBJ_nid2sn(curve)), textOrNothing(EC_curve_nid2nist(curve)), encoded(i2o_ECPublicKey, ec) };
}
// The private key, if there is one, and the public key.
static Value encodedPair(EVP_PKEY* key, bool isPrivate)
{
    int type = key ? EVP_PKEY_id(key) : 0;
    bssl::ScopedCBB secret;
    if ((type != EVP_PKEY_RSA && type != EVP_PKEY_EC && type != EVP_PKEY_ED25519) || !CBB_init(secret.get(), 64) || (isPrivate && !EVP_marshal_private_key(secret.get(), key)))
        return {};
    return List { copyOf(CBB_data(secret.get()), CBB_len(secret.get())), encoded(i2d_PUBKEY, key) };
}
static Value keyParse(std::string text, bool isPEM, bool isPrivate, std::string passphrase)
{
    using Key = ncrypto::EVPKeyPointer;
    ncrypto::ClearErrorOnReturn clears;
    Key::PrivateKeyEncodingConfig config;
    config.format = isPEM ? Key::PKFormatType::PEM : Key::PKFormatType::DER;
    config.type = isPrivate ? Key::PKEncodingType::PKCS8 : Key::PKEncodingType::SPKI;
    if (!passphrase.empty())
        config.passphrase = ncrypto::DataPointer::Copy({ passphrase.data(), passphrase.size() });
    ncrypto::Buffer<const unsigned char> input { reinterpret_cast<const unsigned char*>(text.data()), text.size() };
    auto parsed = isPrivate ? Key::TryParsePrivateKey(config, input) : Key::TryParsePublicKey(config, input);
    OPENSSL_cleanse(text.data(), text.size());
    OPENSSL_cleanse(passphrase.data(), passphrase.size());
    if (!parsed && parsed.error == Key::PKParseError::NEED_PASSPHRASE)
        return false;
    return encodedPair(parsed ? parsed.value.get() : nullptr, isPrivate);
}
static Value keyGenerate()
{
    ncrypto::ClearErrorOnReturn clears;
    bssl::UniquePtr<EVP_PKEY_CTX> context(EVP_PKEY_CTX_new_id(EVP_PKEY_ED25519, nullptr));
    EVP_PKEY* key = nullptr;
    if (!context || !EVP_PKEY_keygen_init(context.get()) || !EVP_PKEY_keygen(context.get(), &key))
        return {};
    return encodedPair(bssl::UniquePtr<EVP_PKEY>(key).get(), true);
}
static bool beginSignature(auto begin, EVP_MD_CTX* context, EVP_PKEY* key, const std::string& digestName)
{
    auto* digest = EVP_get_digestbyname(digestName.c_str());
    int type = key ? EVP_PKEY_id(key) : 0;
    return (digestName.empty() ? type == EVP_PKEY_ED25519 : digest && (type == EVP_PKEY_RSA || type == EVP_PKEY_EC)) && begin(context, nullptr, digest, nullptr, key) == 1;
}
static std::vector<uint8_t> digestOf(const std::string& name, Bytes data)
{
    auto* kind = EVP_get_digestbyname(name.c_str());
    std::vector<uint8_t> out(kind ? EVP_MD_size(kind) : 0);
    RELEASE_ASSERT(kind && EVP_Digest(data.data(), data.size(), out.data(), nullptr, kind, nullptr));
    return out;
}
static Value keySign(Bytes der, std::string digest, Bytes data, bool isP1363)
{
    ncrypto::ClearErrorOnReturn clears;
    auto key = privateKeyOf(der);
    bssl::ScopedEVP_MD_CTX context;
    if (!beginSignature(EVP_DigestSignInit, context.get(), key.get(), digest))
        return {};
    size_t size = EVP_PKEY_size(key.get());
    std::vector<uint8_t> out(size);
    if (isP1363 && key.id() == EVP_PKEY_EC) {
        auto hash = digestOf(digest, data);
        return ECDSA_sign_p1363(hash.data(), hash.size(), out.data(), &size, out.size(), EVP_PKEY_get0_EC_KEY(key.get())) == 1 ? Value(copyOf(out.data(), size)) : Value();
    }
    return EVP_DigestSign(context.get(), out.data(), &size, data.data(), data.size()) == 1 ? Value(copyOf(out.data(), size)) : Value();
}
static bool keyVerify(Bytes der, std::string digest, Bytes data, Bytes signature, bool isP1363)
{
    ncrypto::ClearErrorOnReturn clears;
    ncrypto::EVPKeyPointer key(parseDER(d2i_PUBKEY, der).release());
    bssl::ScopedEVP_MD_CTX context;
    if (!beginSignature(EVP_DigestVerifyInit, context.get(), key.get(), digest) || key.hasSmallOrderEdDsaPoint({ signature.data(), signature.size() }))
        return false;
    if (isP1363 && key.id() == EVP_PKEY_EC) {
        auto hash = digestOf(digest, data);
        return ECDSA_verify_p1363(hash.data(), hash.size(), signature.data(), signature.size(), EVP_PKEY_get0_EC_KEY(key.get())) == 1;
    }
    return EVP_DigestVerify(context.get(), signature.data(), signature.size(), data.data(), data.size()) == 1;
}
static Value keyScrypt(Bytes password, Bytes salt, uint32_t length, uint32_t cost, uint32_t blockSize, uint32_t lanes, uint32_t maxMemory)
{
    ncrypto::ClearErrorOnReturn clears;
    Buffer out(length);
    bool isDone = EVP_PBE_scrypt(reinterpret_cast<const char*>(password.data()), password.size(), salt.data(), salt.size(), cost, blockSize, lanes, maxMemory, out.mutableSpan().data(), length);
    return isDone ? Value(std::move(out)) : Value();
}
static Value publicKeyOfParts(Bytes first, Bytes second, std::string curve)
{
    ncrypto::ClearErrorOnReturn clears;
    bssl::UniquePtr<BIGNUM> a(BN_bin2bn(first.data(), first.size(), nullptr)), b(BN_bin2bn(second.data(), second.size(), nullptr));
    if (!a || !b)
        return {};
    if (curve.empty()) {
        bssl::UniquePtr<RSA> rsa(RSA_new_public_key(a.get(), b.get()));
        return rsa ? encoded(i2d_RSA_PUBKEY, rsa.get()) : Value();
    }
    bssl::UniquePtr<EC_KEY> ec(EC_KEY_new_by_curve_name(EC_curve_nist2nid(curve.c_str())));
    return ec && EC_KEY_set_public_key_affine_coordinates(ec.get(), a.get(), b.get()) ? encoded(i2d_EC_PUBKEY, ec.get()) : Value();
}
