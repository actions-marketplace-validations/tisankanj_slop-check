// Which comment style a file uses, decided by its extension or name.

export const STYLE_BY_EXTENSION = {
  slash: [
    'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'java', 'kt', 'kts', 'scala',
    'go', 'rs', 'swift', 'dart', 'c', 'h', 'cc', 'cpp', 'cxx', 'hh', 'hpp', 'hxx', 'cs',
    'php', 'groovy', 'gradle', 'zig', 'sol', 'scss', 'less', 'm', 'mm',
    'fs', 'fsx', 'fsi', 'glsl', 'hlsl', 'wgsl', 'metal',
    'proto', 'prisma', 'bicep',
  ],
  css: ['css'],
  html: ['html', 'htm'],
  sfc: ['vue', 'svelte', 'astro'],
  hash: [
    'py', 'rb', 'sh', 'bash', 'zsh', 'ps1', 'psm1', 'yml', 'yaml', 'toml', 'tf', 'tfvars', 'r',
    'pl', 'pm', 'ex', 'exs', 'jl', 'dockerfile', 'containerfile', 'mk',
    'nim', 'cr', 'gd', 'fish',
    'graphql', 'gql', 'hcl', 'cmake', 'star',
  ],
  dash: ['sql', 'lua', 'hs'],
  text: ['md', 'mdx', 'txt'],
};

const RUBY_FILES = [
  'Rakefile', 'Gemfile', 'Vagrantfile', 'Podfile', 'Fastfile', 'Appfile', 'Brewfile', 'Guardfile',
];

const SHEBANG_EXTENSIONS = {
  sh: 'sh',
  bash: 'sh',
  zsh: 'sh',
  node: 'js',
  python: 'py',
  python3: 'py',
  ruby: 'rb',
  perl: 'pl',
  fish: 'fish',
  pwsh: 'ps1',
};

export function shebangExtension(firstLine = '') {
  if (typeof firstLine !== 'string') return '';
  const line = firstLine.replace(/\r$/, '');
  if (!line.startsWith('#!')) return '';
  const tokens = line.slice(2).trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return '';
  let cmd = baseName(tokens[0]);
  if (cmd === 'env') {
    let i = 1;
    while (i < tokens.length && (tokens[i].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]))) {
      i += 1;
    }
    if (i >= tokens.length) return '';
    cmd = baseName(tokens[i]);
  }
  const lower = cmd.toLowerCase();
  if (Object.hasOwn(SHEBANG_EXTENSIONS, lower)) {
    return SHEBANG_EXTENSIONS[lower];
  }
  if (/^python3\.\d+$/.test(lower)) {
    return 'py';
  }
  return '';
}

export function isExtensionlessPath(path) {
  return getExtension(path) === '' && getLanguage(path) === null;
}

function baseName(path) {
  return path.split('/').pop();
}

export function getExtension(path) {
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

export function getRuleExtension(path, firstLine = '') {
  const name = baseName(path);
  const extension = getExtension(path);
  if (name === 'GNUmakefile' || name === 'Makefile' || name === 'makefile') {
    return 'mk';
  }
  if (name === 'Jenkinsfile') {
    return 'groovy';
  }
  if (name === 'CMakeLists.txt') {
    return 'cmake';
  }
  if (name === 'BUILD' || name === 'WORKSPACE' || extension === 'bazel' || extension === 'bzl') {
    return 'star';
  }
  if (RUBY_FILES.includes(name) || ['rake', 'gemspec', 'ru'].includes(extension)) {
    return 'rb';
  }
  if (extension === 'pyw' || extension === 'pyi') {
    return 'py';
  }
  if (['ipp', 'tpp', 'inl', 'cppm', 'ixx', 'c++', 'h++', 'ino'].includes(extension)) {
    return 'cpp';
  }
  if (extension === 'csx') {
    return 'cs';
  }
  if (extension === 'psd1') {
    return 'ps1';
  }
  if (extension === 'markdown') {
    return 'md';
  }
  if (['ksh', 'bashrc', 'zshrc', 'zshenv'].includes(extension)) {
    return 'sh';
  }
  if (extension === 'phtml') {
    return 'php';
  }
  return extension || shebangExtension(firstLine);
}

export function isBladeFile(path) {
  return baseName(path).toLowerCase().endsWith('.blade.php');
}

export function getLanguage(path, firstLine = '') {
  const name = baseName(path);
  if (/^(?:Dockerfile|Containerfile)(?:\.|$)/.test(name)) {
    return { style: 'hash' };
  }
  const extension = getRuleExtension(path, firstLine);
  for (const style of Object.keys(STYLE_BY_EXTENSION)) {
    if (STYLE_BY_EXTENSION[style].includes(extension)) {
      return { style };
    }
  }
  return null;
}

const KOTLIN_TEST_SOURCE_SETS = ['androidtest', 'androidunittest', 'commontest', 'jvmtest', 'iostest', 'jstest', 'nativetest'];

export function isTestFile(path) {
  const name = baseName(path);
  if (name.includes('.test.') || name.includes('.spec.') || name.includes('.test-d.') || name.includes('.spec-d.')) {
    return true;
  }
  if (/_test\.(?:go|py|dart|c|cc|cpp|ts|js|exs)$/.test(name) || /^test_.*\.py$/.test(name) || /_spec\.rb$/.test(name)) {
    return true;
  }
  if (/_unittest\.(?:c|cc|cpp)$/.test(name) || /\.Tests\.ps1$/i.test(name)) {
    return true;
  }
  // pytest keeps `tests.py`, `conftest.py` and `order_tests.py` beside the code, and Cypress keeps
  // `.cy.ts` files anywhere. Jest and Vitest keep manual mocks in `__mocks__/`.
  if (/(?:^|_)tests\.py$/.test(name) || /^conftest\.py$/.test(name) || /\.cy\.[jt]sx?$/.test(name)) {
    return true;
  }
  // Rust keeps a unit test module in its own `tests.rs` or `test.rs` file beside the code (#148).
  if (/^tests?\.rs$/.test(name)) {
    return true;
  }
  // Kotlin and C# keep a test beside its class as CartTest.kt or CartTests.cs (a capital T,
  // so Contest.cs and Latest.kt are not tests).
  if (/[\w.]Tests?\.(?:kt|kts|cs|java|swift)$/.test(name)) {
    return true;
  }
  // .NET names a test project Cart.Tests, Cart.UnitTests or Cart.IntegrationTests.
  const originalFolders = path.split('/').slice(0, -1);
  if (originalFolders.some((folder) => /\.\w*Tests?$/.test(folder) || /\.tests?$/i.test(folder))) {
    return true;
  }
  // Swift packages and Xcode keep tests in CartTests/ and CartUITests/. In other languages a
  // folder such as LoadTests/ or ABTests/ can hold the product itself.
  if (name.endsWith('.swift') && originalFolders.some((folder) => /[A-Za-z0-9]Tests$/.test(folder))) {
    return true;
  }
  // PHP projects that follow the Symfony layout keep their tests in Tests/. Kotlin names its
  // test source sets androidTest, commonTest and jvmTest.
  const folders = path.toLowerCase().split('/').slice(0, -1);
  if (folders.some((folder) => KOTLIN_TEST_SOURCE_SETS.includes(folder))) {
    return true;
  }
  return ['__tests__', '__mocks__', '__fixtures__', 'testdata', 'cypress', 'e2e', 'test', 'tests', 'spec'].some((folder) => folders.includes(folder));
}

const FIXTURE_FOLDERS = ['fixtures', '__fixtures__', 'testdata'];
const EXAMPLE_FOLDERS = ['example', 'examples', 'sample', 'samples', 'demo', 'demos', 'fixtures'];
const JVM_SOURCE_FOLDERS = ['java', 'kotlin', 'scala', 'groovy'];

export function isFixtureFile(path) {
  const folders = path.toLowerCase().split('/').slice(0, -1);
  return FIXTURE_FOLDERS.some((folder) => folders.includes(folder));
}

export function isExampleFile(path) {
  const parts = baseName(path).toLowerCase().split('.');
  const suffixParts = parts.slice(1);
  if (suffixParts.includes('example') || suffixParts.includes('sample')) {
    return true;
  }
  // Runnable samples live in a folder as often as in a named file: `examples/basic/index.js`,
  // `demo/app.js`, `fixtures/config.js`. They hold `YOUR_API_KEY` and print on purpose, so every
  // edit to one used to add findings (#73).
  const folders = path.toLowerCase().split('/').slice(0, -1);
  // Under `java/`, `kotlin/`, `scala/` or `groovy/` the folders are a package name.
  // `com/example/demo` is the default package of a new Spring Boot or Android app, not a sample.
  const packageStart = folders.findIndex((folder) => JVM_SOURCE_FOLDERS.includes(folder));
  const outsidePackage = packageStart === -1 ? folders : folders.slice(0, packageStart);
  return EXAMPLE_FOLDERS.some((folder) => outsidePackage.includes(folder));
}
