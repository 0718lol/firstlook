/** Heuristics that turn paths, authors and commit subjects into signals. */

const NOISE = [
  // lockfiles
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|Gemfile\.lock|poetry\.lock|uv\.lock|pdm\.lock|Pipfile\.lock|composer\.lock|go\.sum|go\.work\.sum|flake\.lock|pubspec\.lock|Podfile\.lock|mix\.lock|packages\.lock\.json|gradle\.lockfile|deno\.lock|Package\.resolved|[\w.-]+\.lock)$/i,
  // changelogs, release bookkeeping
  /(?:^|\/)(?:CHANGELOG|CHANGES|HISTORY|NEWS|RELEASES?|RELEASE[-_]NOTES|CONTRIBUTORS|AUTHORS|MAINTAINERS)(?:\.\w+)?$/i,
  /(?:^|\/)(?:CHANGES|changelog\.d|changes|newsfragments|\.changeset|\.changes|release-notes)\//,
  /(?:^|\/)(?:VERSION|version\.(?:txt|ts|js|py|go|rb)|_version\.py|package\.json|\.release-please-manifest\.json|\.all-contributorsrc)$/i,
  // generated, vendored, build output
  /(?:^|\/)(?:dist|build|out|vendor|node_modules|third_party|third-party|coverage|__snapshots__|\.yarn|generated|__generated__|gen)\//i,
  /\.(?:min\.js|min\.css|map|snap|pb\.go|pb\.ts|pb\.cc|pb\.h|g\.dart|freezed\.dart|designer\.cs|generated\.\w+|lock)$|_pb2(?:_grpc)?\.pyi?$/i,
  // bulk-edited translation catalogs
  /(?:^|\/)(?:locales?|i18n|translations|lang)\/.+\.(?:json|po|pot|ya?ml|xliff|xlf|strings|arb)$/i,
];

export function isNoise(file: string): boolean {
  return NOISE.some((re) => re.test(file));
}

const TEST = /(?:^|\/)(?:tests?|__tests__|testing|spec|specs|e2e|integration[-_]tests?|testdata|fixtures)\/|[._-](?:test|spec|tests)\.[\w]+$|_test\.(?:go|py|rb|exs?)$|(?:^|\/)test_[^/]+\.py$|Tests?\.(?:cs|java|kt|swift|scala)$/i;
export const isTest = (file: string) => TEST.test(file);

const DOC = /\.(?:md|mdx|rst|txt|adoc|asciidoc|org)$|(?:^|\/)(?:docs?|documentation|website|site)\//i;
export const isDoc = (file: string) => DOC.test(file);

const BOT = /\[bot\]|^(?:dependabot|renovate|github-actions|greenkeeper|snyk-bot|semantic-release-bot|allcontributors|mergify|imgbot|pre-commit-ci|copilot|codecov|deepsource|restyled|transifex|weblate|crowdin)\b|^actions-user$|^bors\b|noreply@github\.com$|@anthropic\.com$|[-_ ]bot$|^claude\b|^(?:cursor|devin|codex|aider|gemini)(?:\b|-)|^(?:bot|ci|automation|release)@/i;
export const isBot = (author: string, email: string) => BOT.test(author) || BOT.test(email.replace(/^\d+\+/, ""));

const FIX = /\b(?:fix(?:e[sd]|ing)?|bug(?:s|fix(?:es)?)?|broken|crash(?:es|ed|ing)?|regression|hotfix(?:es)?|fault|defect|panic|leak|deadlock|race condition|npe|segfault)\b/i;
const NOT_FIX = /\b(?:typos?|lint(?:ing)?|format(?:ting)?|whitespace|prefix|suffix|spelling|grammar|links?|docstrings?|comments?)\b|^(?:chore|docs|style|ci|build|test|refactor|perf)(?:\(.+?\))?!?:/i;
export const isFix = (subject: string) => FIX.test(subject) && !NOT_FIX.test(subject);

// a revert leads the subject (after an optional "[area]" or "scope:" prefix) or names what it reverts;
// "revert" in the middle of a sentence ("entangle the revert commit with…") is not one
const REVERT = /^(?:\[[^\]]*\]\s*|[\w-]+(?:\([^)]*\))?!?:\s*)?(?:revert(?:s|ed|ing)?|roll(?:ed)?[ -]?back)\b|\b(?:reverts|reverted|reverting)\s+(?:commit|change|pr\b|#\d|"|'|`|[0-9a-f]{7,40}\b)/i;
// rollbacks only count when they lead the subject (REVERT): "state was rolled back" describes a bug
const HOT = /\b(?:hot-?fix(?:es)?|emergency|urgent|incident)\b/i;
export const isRevert = (subject: string) => REVERT.test(subject);
export const isFirefight = (subject: string) => REVERT.test(subject) || HOT.test(subject);

const CONVENTIONAL = /^(?:feat|fix|chore|docs|style|refactor|perf|test|build|ci|revert)(?:\([^)]*\))?!?: \S/;
export const isConventional = (subject: string) => CONVENTIONAL.test(subject);

/** "update", "wip", "fix", "." — messages that carry no information */
export const isVague = (subject: string) =>
  subject.trim().length < 8 || /^(?:update[sd]?|wip|fix(?:es|ed)?|changes?|misc|stuff|minor|cleanup|tmp|temp|save|commit|work|edits?|more|test(?:ing)?|asdf|\.+|-+)(?:\s+\S+){0,2}$/i.test(subject.trim());

const LANG: [RegExp, string][] = [
  [/\.(?:ts|tsx|mts|cts)$/i, "TypeScript"],
  [/\.(?:js|jsx|mjs|cjs)$/i, "JavaScript"],
  [/\.py$|\.pyi$/i, "Python"],
  [/\.go$/i, "Go"],
  [/\.rs$/i, "Rust"],
  [/\.(?:java)$/i, "Java"],
  [/\.(?:kt|kts)$/i, "Kotlin"],
  [/\.(?:scala|sc)$/i, "Scala"],
  [/\.swift$/i, "Swift"],
  [/\.(?:m|mm)$/i, "Objective-C"],
  [/\.(?:c|h)$/i, "C"],
  [/\.(?:cc|cpp|cxx|hpp|hh|hxx|c\+\+|ipp|tpp)$/i, "C++"],
  [/\.cs$/i, "C#"],
  [/\.(?:fs|fsx)$/i, "F#"],
  [/\.(?:rb|rake)$|(?:^|\/)(?:Rakefile|Gemfile)$/i, "Ruby"],
  [/\.php$/i, "PHP"],
  [/\.(?:ex|exs)$/i, "Elixir"],
  [/\.erl$|\.hrl$/i, "Erlang"],
  [/\.(?:hs|lhs)$/i, "Haskell"],
  [/\.(?:ml|mli)$/i, "OCaml"],
  [/\.(?:clj|cljs|cljc|edn)$/i, "Clojure"],
  [/\.dart$/i, "Dart"],
  [/\.lua$/i, "Lua"],
  [/\.(?:r|R)$/, "R"],
  [/\.jl$/i, "Julia"],
  [/\.zig$/i, "Zig"],
  [/\.nim$/i, "Nim"],
  [/\.(?:sh|bash|zsh|fish)$/i, "Shell"],
  [/\.ps1$|\.psm1$/i, "PowerShell"],
  [/\.vue$/i, "Vue"],
  [/\.svelte$/i, "Svelte"],
  [/\.astro$/i, "Astro"],
  [/\.(?:css|scss|sass|less|styl)$/i, "CSS"],
  [/\.(?:html|htm)$/i, "HTML"],
  [/\.sql$/i, "SQL"],
  [/\.(?:tf|hcl)$/i, "HCL"],
  [/\.(?:proto)$/i, "Protobuf"],
  [/\.(?:graphql|gql)$/i, "GraphQL"],
  [/\.(?:sol)$/i, "Solidity"],
  [/(?:^|\/)(?:Dockerfile|Containerfile)(?:\.[\w-]+)?$/i, "Dockerfile"],
  [/(?:^|\/)(?:Makefile|GNUmakefile)$|\.mk$/i, "Makefile"],
  [/(?:^|\/)CMakeLists\.txt$|\.cmake$/i, "CMake"],
  [/\.nix$/i, "Nix"],
  [/\.(?:md|mdx|rst|adoc)$/i, "Markdown"],
  [/\.(?:ya?ml)$/i, "YAML"],
  [/\.(?:json|jsonc|json5)$/i, "JSON"],
  [/\.(?:toml)$/i, "TOML"],
  [/\.(?:xml|xsd|xsl)$/i, "XML"],
];

export function language(file: string): string | undefined {
  for (const [re, name] of LANG) if (re.test(file)) return name;
  return undefined;
}

/** Data / config / docs languages don't count as "code" for hotspot and test metrics. */
const NOT_CODE = new Set(["Markdown", "YAML", "JSON", "TOML", "XML", "HTML", "CSS"]);
export const isCode = (file: string) => {
  const l = language(file);
  return !!l && !NOT_CODE.has(l) && !isNoise(file);
};

const BINARY = /\.(?:png|jpe?g|gif|webp|ico|icns|bmp|tiff?|psd|ai|sketch|fig|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|ear|class|o|a|so|dylib|dll|exe|bin|wasm|woff2?|ttf|otf|eot|mp[34]|m4a|wav|ogg|flac|mov|avi|mkv|webm|sqlite|db|pyc|pkl|npy|npz|onnx|pt|h5|parquet|avro)$/i;
export const isBinaryPath = (file: string) => BINARY.test(file);
