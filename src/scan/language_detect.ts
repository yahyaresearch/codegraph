export interface LanguageSpec {
  id: string;
  name: string;
  extensions: string[];
  filenames?: string[];
  shebangs?: string[];
  lineComments: string[];
  blockComments: Array<[string, string]>;
  nestedBlocks?: boolean;
}

export const LANGUAGE_SPECS: LanguageSpec[] = [
  { id: 'typescript', name: 'TypeScript', extensions: ['.ts', '.mts', '.cts'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'tsx', name: 'TSX', extensions: ['.tsx'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'javascript', name: 'JavaScript', extensions: ['.js', '.mjs', '.cjs'], shebangs: ['node', 'deno', 'bun'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'jsx', name: 'JSX', extensions: ['.jsx'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'python', name: 'Python', extensions: ['.py', '.pyw', '.pyi'], shebangs: ['python', 'python3'], lineComments: ['#'], blockComments: [['"""', '"""'], ["'''", "'''"]] },
  { id: 'java', name: 'Java', extensions: ['.java'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'kotlin', name: 'Kotlin', extensions: ['.kt', '.kts'], lineComments: ['//'], blockComments: [['/*', '*/']], nestedBlocks: true },
  { id: 'scala', name: 'Scala', extensions: ['.scala', '.sc'], lineComments: ['//'], blockComments: [['/*', '*/']], nestedBlocks: true },
  { id: 'groovy', name: 'Groovy', extensions: ['.groovy', '.gradle'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'csharp', name: 'C#', extensions: ['.cs'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'fsharp', name: 'F#', extensions: ['.fs', '.fsx', '.fsi'], lineComments: ['//'], blockComments: [['(*', '*)']], nestedBlocks: true },
  { id: 'go', name: 'Go', extensions: ['.go'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'rust', name: 'Rust', extensions: ['.rs'], lineComments: ['//'], blockComments: [['/*', '*/']], nestedBlocks: true },
  { id: 'c', name: 'C', extensions: ['.c', '.h'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'cpp', name: 'C++', extensions: ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'objc', name: 'Objective-C', extensions: ['.m', '.mm'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'swift', name: 'Swift', extensions: ['.swift'], lineComments: ['//'], blockComments: [['/*', '*/']], nestedBlocks: true },
  { id: 'php', name: 'PHP', extensions: ['.php', '.phtml'], shebangs: ['php'], lineComments: ['//', '#'], blockComments: [['/*', '*/']] },
  { id: 'ruby', name: 'Ruby', extensions: ['.rb', '.rake', '.gemspec'], filenames: ['Rakefile', 'Gemfile'], shebangs: ['ruby'], lineComments: ['#'], blockComments: [['=begin', '=end']] },
  { id: 'perl', name: 'Perl', extensions: ['.pl', '.pm'], shebangs: ['perl'], lineComments: ['#'], blockComments: [['=pod', '=cut']] },
  { id: 'lua', name: 'Lua', extensions: ['.lua'], shebangs: ['lua'], lineComments: ['--'], blockComments: [['--[[', ']]']] },
  { id: 'r', name: 'R', extensions: ['.r', '.R'], lineComments: ['#'], blockComments: [] },
  { id: 'julia', name: 'Julia', extensions: ['.jl'], lineComments: ['#'], blockComments: [['#=', '=#']], nestedBlocks: true },
  { id: 'dart', name: 'Dart', extensions: ['.dart'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'elixir', name: 'Elixir', extensions: ['.ex', '.exs'], lineComments: ['#'], blockComments: [] },
  { id: 'erlang', name: 'Erlang', extensions: ['.erl', '.hrl'], lineComments: ['%'], blockComments: [] },
  { id: 'haskell', name: 'Haskell', extensions: ['.hs', '.lhs'], lineComments: ['--'], blockComments: [['{-', '-}']], nestedBlocks: true },
  { id: 'clojure', name: 'Clojure', extensions: ['.clj', '.cljs', '.cljc', '.edn'], lineComments: [';'], blockComments: [] },
  { id: 'lisp', name: 'Common Lisp', extensions: ['.lisp', '.lsp', '.el'], lineComments: [';'], blockComments: [['#|', '|#']] },
  { id: 'ocaml', name: 'OCaml', extensions: ['.ml', '.mli'], lineComments: [], blockComments: [['(*', '*)']], nestedBlocks: true },
  { id: 'zig', name: 'Zig', extensions: ['.zig'], lineComments: ['//'], blockComments: [] },
  { id: 'nim', name: 'Nim', extensions: ['.nim'], lineComments: ['#'], blockComments: [['#[', ']#']], nestedBlocks: true },
  { id: 'crystal', name: 'Crystal', extensions: ['.cr'], lineComments: ['#'], blockComments: [] },
  { id: 'solidity', name: 'Solidity', extensions: ['.sol'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'shell', name: 'Shell', extensions: ['.sh', '.bash', '.zsh'], shebangs: ['sh', 'bash', 'zsh'], lineComments: ['#'], blockComments: [] },
  { id: 'powershell', name: 'PowerShell', extensions: ['.ps1', '.psm1', '.psd1'], lineComments: ['#'], blockComments: [['<#', '#>']] },
  { id: 'batch', name: 'Batch', extensions: ['.bat', '.cmd'], lineComments: ['REM', '::'], blockComments: [] },
  { id: 'sql', name: 'SQL', extensions: ['.sql'], lineComments: ['--'], blockComments: [['/*', '*/']] },
  { id: 'graphql', name: 'GraphQL', extensions: ['.graphql', '.gql'], lineComments: ['#'], blockComments: [] },
  { id: 'proto', name: 'Protocol Buffers', extensions: ['.proto'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'html', name: 'HTML', extensions: ['.html', '.htm'], lineComments: [], blockComments: [['<!--', '-->']] },
  { id: 'xml', name: 'XML', extensions: ['.xml', '.svg', '.plist', '.csproj'], lineComments: [], blockComments: [['<!--', '-->']] },
  { id: 'vue', name: 'Vue', extensions: ['.vue'], lineComments: ['//'], blockComments: [['<!--', '-->'], ['/*', '*/']] },
  { id: 'svelte', name: 'Svelte', extensions: ['.svelte'], lineComments: ['//'], blockComments: [['<!--', '-->'], ['/*', '*/']] },
  { id: 'css', name: 'CSS', extensions: ['.css'], lineComments: [], blockComments: [['/*', '*/']] },
  { id: 'scss', name: 'SCSS', extensions: ['.scss', '.sass'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'less', name: 'Less', extensions: ['.less'], lineComments: ['//'], blockComments: [['/*', '*/']] },
  { id: 'json', name: 'JSON', extensions: ['.json', '.jsonc'], lineComments: [], blockComments: [] },
  { id: 'yaml', name: 'YAML', extensions: ['.yaml', '.yml'], lineComments: ['#'], blockComments: [] },
  { id: 'toml', name: 'TOML', extensions: ['.toml'], lineComments: ['#'], blockComments: [] },
  { id: 'ini', name: 'INI / Env', extensions: ['.ini', '.cfg', '.conf', '.env'], filenames: ['.env', '.gitignore', '.dockerignore', '.editorconfig'], lineComments: ['#', ';'], blockComments: [] },
  { id: 'markdown', name: 'Markdown', extensions: ['.md', '.mdx', '.markdown'], lineComments: [], blockComments: [['<!--', '-->']] },
  { id: 'rst', name: 'reStructuredText', extensions: ['.rst'], lineComments: [], blockComments: [] },
  { id: 'dockerfile', name: 'Dockerfile', extensions: ['.dockerfile'], filenames: ['Dockerfile', 'Containerfile'], lineComments: ['#'], blockComments: [] },
  { id: 'makefile', name: 'Makefile', extensions: ['.mk'], filenames: ['Makefile', 'GNUmakefile'], lineComments: ['#'], blockComments: [] },
  { id: 'terraform', name: 'Terraform / HCL', extensions: ['.tf', '.tfvars', '.hcl'], lineComments: ['#', '//'], blockComments: [['/*', '*/']] },
  { id: 'cmake', name: 'CMake', extensions: ['.cmake'], filenames: ['CMakeLists.txt'], lineComments: ['#'], blockComments: [['#[[', ']]']] },
  { id: 'matlab', name: 'MATLAB', extensions: ['.mat', '.mlx'], lineComments: ['%'], blockComments: [['%{', '%}']] },
  { id: 'vbnet', name: 'VB.NET', extensions: ['.vb'], lineComments: ["'"], blockComments: [] },
  { id: 'asm', name: 'Assembly', extensions: ['.asm', '.s'], lineComments: [';', '#'], blockComments: [['/*', '*/']] },
  { id: 'nginx', name: 'Nginx Config', extensions: ['.nginx'], filenames: ['nginx.conf'], lineComments: ['#'], blockComments: [] },
  { id: 'text', name: 'Plain Text', extensions: ['.txt', '.log'], lineComments: [], blockComments: [] },
];

const BY_EXT = new Map<string, LanguageSpec>();
const BY_NAME = new Map<string, LanguageSpec>();
const BY_SHEBANG = new Map<string, LanguageSpec>();
const BY_ID = new Map<string, LanguageSpec>();

for (const spec of LANGUAGE_SPECS) {
  BY_ID.set(spec.id, spec);
  for (const ext of spec.extensions) BY_EXT.set(ext.toLowerCase(), spec);
  for (const fn of spec.filenames ?? []) BY_NAME.set(fn.toLowerCase(), spec);
  for (const sb of spec.shebangs ?? []) BY_SHEBANG.set(sb.toLowerCase(), spec);
}

export function getLanguageSpec(languageId: string): LanguageSpec | undefined {
  return BY_ID.get(languageId);
}

export function detectLanguage(filePath: string, firstLine = ''): LanguageSpec {
  const clean = filePath.replace(/\\/g, '/');
  const fileName = clean.split('/').pop() ?? clean;
  const lowerName = fileName.toLowerCase();

  if (BY_NAME.has(lowerName)) return BY_NAME.get(lowerName)!;
  if (lowerName.startsWith('dockerfile.')) return BY_ID.get('dockerfile')!;
  if (lowerName.startsWith('.env')) return BY_ID.get('ini')!;

  const dotIdx = lowerName.lastIndexOf('.');
  if (dotIdx >= 0) {
    const ext = lowerName.slice(dotIdx);
    if (BY_EXT.has(ext)) return BY_EXT.get(ext)!;
  }

  if (firstLine.startsWith('#!')) {
    const match = /^#!(?:\/usr)?\/bin\/(?:env\s+)?([A-Za-z0-9._-]+)/.exec(firstLine.trim());
    if (match) {
      const bin = match[1].toLowerCase().replace(/\d+$/, '');
      if (BY_SHEBANG.has(bin)) return BY_SHEBANG.get(bin)!;
      if (BY_SHEBANG.has(match[1].toLowerCase())) return BY_SHEBANG.get(match[1].toLowerCase())!;
    }
  }

  return { id: 'other', name: 'Other', extensions: [], lineComments: [], blockComments: [] };
}

