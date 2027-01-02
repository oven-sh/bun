// clang-format off
// For packages/bun-static/src/engines.ts, which copies an executable of AOT and gives its only file the name of the program's entry.

namespace StaticEngines {
namespace AOT = JSC::AOT;

// A path is a listed string of one word, which has its length and no hash.
static bool replaceEnd(const AOT::Image& image, u32 string, StringView from, StringView to) {
  auto word = image.text().wordOf(AOT::StringID(string));
  StringView text = image.text().view(word);
  if (word.hasHeader() || word.isCoded() || word.hasListedHash() || word.isAtom() || word.is16Bit()) return false;
  if (text.length() > AOT::ImageString::lengthMask || !text.endsWith(from) || to.length() > from.length()) return false;
  memcpySpan(spanConstCast<Latin1Character>(text.span8().last(from.length())), to.span8());
  const_cast<u32&>(image.section<u32>(AOT::ImageSection::LongStrings)[word.number()]) -= from.length() - to.length();
  return true;
}

static String pathOf(const AOT::Image& image, const AOT::ModuleData& module) {
  auto directories = image.programTables().moduleDirectories();
  String path = image.text().view(AOT::StringID(module.publicPathOrName)).toString();
  for (auto n = AOT::optionalIDInImage<u32>(module.directory); n; n = directories[*n].parentDirectory())
    path = makeString(image.text().view(AOT::StringID(directories[*n].name)), path);
  return path;
}

// As AOTModuleTables.cpp makes these two tables.
static void rehashPaths(const AOT::Image& image) {
  auto& tables = image.programTables();
  auto modules = tables.modules();
  auto entries = spanConstCast<u32>(tables.modulesByHashOfPath());
  auto starts = spanConstCast<u16>(tables.firstModulesByHashOfPath());
  auto moduleOf = [&](u32 entry) { return entry & ((1u << std::bit_width(modules.size())) - 1); };
  auto hashOf = [&](u32 entry) { return AOT::ModuleByHashOfPath(modules.size(), pathOf(image, modules[moduleOf(entry)]).hash()); };
  size_t buckets = AOT::ModuleByHashOfPath::numberOfBuckets(entries.size());
  RELEASE_ASSERT(starts.size() == buckets + 1);
  for (u32& entry : entries) entry = hashOf(entry).entryFor(moduleOf(entry));
  std::ranges::sort(entries, {}, [&](u32 entry) { return std::pair(hashOf(entry).hash(), entry); });
  for (size_t bucket = 0; bucket <= buckets; bucket++)
    starts[bucket] = std::ranges::lower_bound(entries, bucket, {}, [&](u32 entry) { return hashOf(entry).bucket(buckets); }) - entries.begin();
}

// Takes the executable, where AOT's image is in it, two names in ASCII, and whether Bun.main is "constant" or "variable".
static bool renameEntry(const char* path, const char* place, const char* oldName, const char* newName, const char* main) {
  auto from = StringView::fromLatin1(oldName), to = StringView::fromLatin1(newName);
  int fd = open(path, O_RDWR | O_CLOEXEC);
  off_t offset = parseInteger<u32>(StringView::fromLatin1(place)).value_or(0), size = lseek(fd, 0, SEEK_END) - offset;
  auto* header = (AOT::ImageHeader*)mmap(nullptr, size, PROT_READ | PROT_WRITE, MAP_SHARED, fd, offset);
  close(fd);
  if (header == MAP_FAILED || header->magic != AOT::imageMagic || header->size > (u64)size) return false;
  if (!strcmp(main, "constant")) header->flags &= ~(u32)AOT::ImageFlag::SetsMainModulePath;
  auto image = AOT::Image::create({ (const u8*)header, header->size }, nullptr);
  for (auto& shown : image->programTables().moduleDisplayPaths()) {
    if (!replaceEnd(*image, shown.path, from, to)) continue;
    if (!replaceEnd(*image, image->programTables().modules()[shown.module].publicPathOrName, from, to)) return false;
    return rehashPaths(*image), true;
  }
  return false;
}
}
