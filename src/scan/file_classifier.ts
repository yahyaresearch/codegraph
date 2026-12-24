export type FileKind = 'source' | 'test' | 'config' | 'docs' | 'vendor' | 'generated' | 'binary';

const TEST_PATH_RE = /(^|\/)(test|tests|__tests__|spec|specs|e2e|integration)\//i;
const TEST_FILE_RE = /(\.test\.|\.spec\.|_test\.|test_|\.stories\.)/i;
const VENDOR_PATH_RE = /(^|\/)(vendor|third_party|third-party|node_modules|bower_components|external)\//i;
const GENERATED_RE = /(\.generated\.|\.gen\.|\.d\.ts$|\.min\.(js|css)$|\.bundle\.js$|\.pb\.(go|js|ts)$|_pb2\.py$)/i;
const DOC_EXT_RE = /\.(md|mdx|markdown|rst|txt|adoc|pdf|doc|docx)$/i;
const DOC_NAME_RE = /^(readme|license|changelog|contributing|security|code_of_conduct|notice|authors)(\.|$)/i;
const CONFIG_EXT_RE = /\.(json|jsonc|yaml|yml|toml|ini|cfg|conf|env|xml|properties|gradle|lock|editorconfig)$/i;
const CONFIG_NAME_RE = /^(dockerfile|containerfile|makefile|tsconfig|jsconfig|package|webpack|vite|eslint|prettier|babel|jest|vitest|rollup|postcss|tailwind|cargo|pyproject|setup|requirements|gemfile|go\.mod|\.gitignore|\.dockerignore|\.npmrc)/i;
const BINARY_EXT_RE = /\.(png|jpg|jpeg|gif|webp|ico|bmp|tiff|woff|woff2|ttf|eot|otf|mp3|mp4|wav|avi|mov|zip|tar|gz|bz2|7z|rar|exe|dll|so|dylib|bin|wasm|class|jar|pyc|sqlite|db)$/i;

export function classifyFileKind(relPath: string, languageId: string, isBinary: boolean, firstChunk = ''): FileKind {
  if (isBinary || BINARY_EXT_RE.test(relPath)) return 'binary';

  const normalized = relPath.replace(/\\/g, '/');
  const fileName = normalized.split('/').pop() ?? normalized;

  if (VENDOR_PATH_RE.test(normalized)) return 'vendor';
  if (GENERATED_RE.test(normalized)) return 'generated';

  if (firstChunk) {
    const head = firstChunk.slice(0, 400).toLowerCase();
    if (head.includes('@generated') || head.includes('do not edit') || head.includes('auto-generated')) {
      return 'generated';
    }
  }

  if (TEST_PATH_RE.test(normalized) || TEST_FILE_RE.test(fileName)) return 'test';
  if (DOC_EXT_RE.test(fileName) || DOC_NAME_RE.test(fileName)) return 'docs';
  if (CONFIG_EXT_RE.test(fileName) || CONFIG_NAME_RE.test(fileName)) return 'config';
  if (languageId === 'json' || languageId === 'yaml' || languageId === 'toml' || languageId === 'ini' || languageId === 'dockerfile' || languageId === 'makefile') {
    return 'config';
  }
  if (languageId === 'markdown' || languageId === 'rst' || languageId === 'text') {
    return 'docs';
  }

  return 'source';
}

