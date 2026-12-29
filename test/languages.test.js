import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLanguage, getRuleExtension, isTestFile, isExampleFile } from '../src/languages.js';

test('getLanguage knows slash-comment languages', () => {
  for (const path of ['a.ts', 'src/a.go', 'lib/a.dart', 'A.Java', 'widget.cxx', 'widget.hh', 'widget.hxx', 'build.gradle', 'view.phtml', 'main.zig', 'Cart.sol', 'src/Program.fs', 'src/Library.fsx', 'src/Signature.fsi', 'shaders/a.glsl', 'shaders/a.hlsl', 'api/a.proto', 'prisma/schema.prisma', 'infra/main.bicep']) {
    assert.deepEqual(getLanguage(path), { style: 'slash' }, path);
  }
});

test('getLanguage knows hash-comment languages and Dockerfiles', () => {
  for (const path of ['a.py', '.github/ci.yml', 'Dockerfile', 'Dockerfile.dev', 'Dockerfile.prod', 'deploy/api.dockerfile', 'Foo.pm', 'tasks.rake', 'Rakefile', 'Gemfile', 'prod.tfvars', 'Cart.ps1', 'module.psm1', 'cart.jl', 'src/a.nim', 'src/a.cr', 'src/a.gd', 'scripts/a.fish', 'api/schema.graphql', 'api/schema.gql', 'infra/main.hcl', 'cmake/helpers.cmake']) {
    assert.deepEqual(getLanguage(path), { style: 'hash' }, path);
  }
});

test('recognizes extensionless Ruby and Groovy build files by exact name', () => {
  for (const path of ['Vagrantfile', 'ios/Podfile', 'fastlane/Fastfile', 'Appfile', 'Brewfile', 'Guardfile']) {
    assert.equal(getRuleExtension(path), 'rb', path);
    assert.deepEqual(getLanguage(path), { style: 'hash' }, path);
  }
  assert.equal(getRuleExtension('ci/Jenkinsfile'), 'groovy');
  assert.deepEqual(getLanguage('ci/Jenkinsfile'), { style: 'slash' });
  assert.equal(getRuleExtension('CMakeLists.txt'), 'cmake');
  assert.deepEqual(getLanguage('CMakeLists.txt'), { style: 'hash' });
  for (const path of ['Podfile.lock', 'Jenkinsfile.bak', 'MyBrewfile']) {
    assert.equal(getLanguage(path), null, path);
  }
});

test('recognizes Make, Containerfile and Objective-C sources', () => {
  for (const path of ['Makefile', 'project/GNUmakefile', 'makefile', 'rules.mk', 'Containerfile', 'deploy/Containerfile.dev', 'deploy/image.containerfile']) {
    assert.deepEqual(getLanguage(path), { style: 'hash' }, path);
  }
  for (const path of ['AppDelegate.m', 'src/Bridge.mm']) {
    assert.deepEqual(getLanguage(path), { style: 'slash' }, path);
  }
});

test('getLanguage knows dash-comment and text files', () => {
  assert.deepEqual(getLanguage('db/q.sql'), { style: 'dash' });
  assert.deepEqual(getLanguage('README.md'), { style: 'text' });
});

test('recognizes gem specifications and Rack configuration as hash-comment files', () => {
  for (const path of ['pkg/example.gemspec', 'config.ru']) {
    assert.deepEqual(getLanguage(path), { style: 'hash' });
  }
});

test('getLanguage returns null for unknown files', () => {
  assert.equal(getLanguage('a.xyz'), null);
});

test('isTestFile', () => {
  for (const path of ['a.test.js', 'src/a.spec.ts', '__tests__/a.js', 'test/a.js', 'pkg/tests/a.py']) {
    assert.equal(isTestFile(path), true, path);
  }
  assert.equal(isTestFile('src/latest.js'), false);
  assert.equal(isTestFile('src/contest/a.js'), false);
});

test('isTestFile matches test folders in any case', () => {
  for (const path of ['Tests/FooTest.php', 'src/Tests/Unit/BarTest.php', 'Spec/a.rb']) {
    assert.equal(isTestFile(path), true, path);
  }
  assert.equal(isTestFile('src/Latest/a.js'), false);
  assert.equal(isTestFile('src/Contest/a.js'), false);
  assert.equal(isTestFile('Tests.php'), false);
});

test('isTestFile knows the pytest, Cypress and manual-mock layouts', () => {
  for (const path of ['shop/tests.py', 'shop/conftest.py', 'shop/order_tests.py', 'src/login.cy.ts', 'src/login.cy.jsx', 'src/api/__mocks__/client.ts', 'cypress/e2e/login.ts', 'cypress/support/commands.ts', 'e2e/app/flow.ts']) {
    assert.equal(isTestFile(path), true, path);
  }
  for (const path of ['src/contest.py', 'src/latest.py', 'src/cycle.ts', 'src/mocks/client.ts', 'src/tests-helper.py', 'werkzeug/test.py', 'Tests.php']) {
    assert.equal(isTestFile(path), false, path);
  }
});

test('isTestFile knows Kotlin and C# test names and source sets (#188)', () => {
  for (const path of ['src/CartTest.kt', 'src/CartTests.cs', 'Cart.Tests.cs', 'Cart.Tests/Support/Fake.cs',
    'Cart.UnitTests/Fake.cs', 'Cart.IntegrationTests/Fake.cs', 'cart.tests/Fake.cs',
    'src/androidTest/kotlin/Fake.kt', 'src/commonTest/kotlin/Fake.kt', 'src/jvmTest/kotlin/Fake.kt']) {
    assert.equal(isTestFile(path), true, path);
  }
  for (const path of ['src/Contest.cs', 'src/Latest.kt', 'src/Test.cs', 'src/Cart.cs', 'src/latest/Cart.kt',
    'src/Cart.Testing/Mock.cs', 'src/Cart.Contest/Mock.cs']) {
    assert.equal(isTestFile(path), false, path);
  }
});

test('isTestFile knows Rust unit test module files (#148)', () => {
  for (const path of ['src/parser/tests.rs', 'src/test.rs']) {
    assert.equal(isTestFile(path), true, path);
  }
  for (const path of ['src/latest.rs', 'src/contest.rs', 'src/tests_helper.rs', 'src/lib.rs']) {
    assert.equal(isTestFile(path), false, path);
  }
});

test('isExampleFile', () => {
  assert.equal(isExampleFile('.env.example'), true);
  assert.equal(isExampleFile('config/app.sample.json'), true);
  assert.equal(isExampleFile('config.sample.json'), true);
  assert.equal(isExampleFile('src/user.example.js'), true);
  assert.equal(isExampleFile('src/example.js'), false);
  assert.equal(isExampleFile('src/sample.js'), false);
  assert.equal(isExampleFile('src/examples.js'), false);
  // A runnable sample lives in a folder as often as in a named file (#73).
  for (const path of ['examples/basic/index.js', 'demo/app.js', 'fixtures/config.js', 'samples/a.js', 'demos/a.js', 'example/a.js', 'app/Example/Thing.ts']) {
    assert.equal(isExampleFile(path), true, path);
  }
  assert.equal(isExampleFile('src/examples-list.js'), false);
  assert.equal(isExampleFile('src/exampleThing.js'), false);
  // Under java/ or kotlin/ the folders are a package name, and com.example is a real app's package.
  assert.equal(isExampleFile('src/main/java/com/example/demo/DemoApplication.java'), false);
  assert.equal(isExampleFile('app/src/main/kotlin/com/example/myapp/MainActivity.kt'), false);
  assert.equal(isExampleFile('examples/java/com/acme/Main.java'), true);
});

test('isTestFile knows Go, Python and Ruby test layouts', () => {
  for (const path of ['pkg/user_test.go', 'tests_x/test_user.py', 'app/user_test.py', 'spec/user_spec.rb', 'lib/user_spec.rb']) {
    assert.equal(isTestFile(path), true, path);
  }
  assert.equal(isTestFile('src/contest.py'), false);
});


test('only Swift files are tests because of a folder that ends in Tests (#399)', () => {
  assert.equal(isTestFile('CartTests/CartTotals.swift'), true);
  assert.equal(isTestFile('App/CartUITests/Flow.swift'), true);
  for (const path of ['src/LoadTest/run.ts', 'src/ABTests/assign.ts', 'lib/SpeedTest/main.go', 'App/SpeedTest/Main.swift']) {
    assert.equal(isTestFile(path), false, path);
  }
});

test('isTestFile knows testdata, __fixtures__ and type test files', () => {
  for (const path of ['testdata/main.go', '__fixtures__/bad.js', 'src/types.test-d.ts', 'src/types.spec-d.ts']) {
    assert.equal(isTestFile(path), true, path);
  }
  for (const path of ['testdata-tools/main.go', 'src/real.ts', 'src/contest-d.ts']) {
    assert.equal(isTestFile(path), false, path);
  }
});
