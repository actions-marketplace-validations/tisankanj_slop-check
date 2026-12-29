import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { RULES } from '../src/rules.js';
import { checkFile } from '../src/check.js';
import { readStringBlocks } from '../src/string-blocks.js';

const DEFAULT_RULES = new Set(RULES.filter((rule) => rule.defaultOn).map((rule) => rule.id));

// Lines are given as [lineNumber, text] so tests can leave gaps between them.
function ruleIds(path, numberedLines) {
  const lines = numberedLines.map(([number, text]) => ({ number, text }));
  return checkFile({ path, lines }, DEFAULT_RULES).map((finding) => finding.rule);
}

function lines(...texts) {
  return texts.map((text, index) => [index + 1, text]);
}

describe('empty-catch', () => {
  test('checks Python windowed scripts and stubs with Python rules', () => {
    for (const path of ['app.pyw', 'api.pyi']) {
      assert.ok(ruleIds(path, lines('except Exception:', '    pass')).includes('empty-catch'), path);
      assert.ok(!ruleIds(path, lines('except ImportError:', '    pass')).includes('empty-catch'), path);
    }
  });

  test('flags swallowed errors', () => {
    assert.ok(ruleIds('a.js', lines('} catch (e) {}')).includes('empty-catch'));
    assert.ok(ruleIds('a.js', lines('} catch (err) {', '}')).includes('empty-catch'));
    assert.ok(ruleIds('a.py', lines('except: pass')).includes('empty-catch'));
    assert.ok(ruleIds('a.py', lines('except Exception:', '    pass')).includes('empty-catch'));
    assert.ok(ruleIds('a.go', lines('if err != nil {}')).includes('empty-catch'));
    assert.ok(ruleIds('a.go', lines('if err != nil { }')).includes('empty-catch'));
    assert.ok(ruleIds('a.go', lines('if err != nil {', '}')).includes('empty-catch'));
    assert.ok(ruleIds('a.go', lines('if err := write(); err != nil {', '}')).includes('empty-catch'));
    assert.ok(ruleIds('a.go', lines('if err := read(); err != nil {}')).includes('empty-catch'));
    for (const names of ['_, err :=', 'n, err =', 'a, b, err :=', '_,err:=', 's.conn, err =']) {
      const check = `if ${names} r.Read(buf); err != nil {`;
      assert.ok(ruleIds('a.go', lines(`${check}}`)).includes('empty-catch'), check);
      assert.ok(ruleIds('a.go', lines(check, '}')).includes('empty-catch'), check);
    }
    assert.ok(ruleIds('a.cs', lines('} catch (Exception e)', '{', '}')).includes('empty-catch'));
    assert.ok(ruleIds('a.java', lines('} catch (Exception e)', '{', '}')).includes('empty-catch'));
  });
  test('leaves deliberate ignores alone (calibration)', () => {
    assert.ok(!ruleIds('a.ts', lines('try { a() } catch {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.py', lines('except ImportError:', '    pass')).includes('empty-catch'));
    assert.ok(!ruleIds('a.py', lines('except StopIteration: pass')).includes('empty-catch'));
  });
  test('leaves a catch whose name says the error is dropped on purpose (#74)', () => {
    assert.ok(!ruleIds('a.js', lines('try { return JSON.parse(text); } catch (_) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.js', lines('try { return JSON.parse(text); } catch (_error) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.js', lines('try { return JSON.parse(text); } catch (ignored) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.java', lines('    try { stream.close(); } catch (IOException ignored) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.kt', lines('  try { stream.close() } catch (_: IOException) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.js', lines('try { return JSON.parse(text); } catch (ignore) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.java', lines('} catch (IOException ignored) {', '}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.dart', lines('  } catch (_, stack) {}')).includes('empty-catch'));
  });
  test('still flags a catch that names a real error (#74)', () => {
    assert.ok(ruleIds('a.js', lines('} catch (e) {}')).includes('empty-catch'));
    assert.ok(ruleIds('a.js', lines('} catch (error) {', '}')).includes('empty-catch'));
    assert.ok(ruleIds('a.java', lines('try { close(); } catch (IOException e) {}')).includes('empty-catch'));
    assert.ok(ruleIds('a.kt', lines('fun run() { try { close() } catch (e: IOException) {} }')).includes('empty-catch'));
    assert.ok(ruleIds('a.dart', lines('  } catch (e, _) {}')).includes('empty-catch'));
  });
  test('leaves deliberate PHP catch names alone (#135)', () => {
    for (const name of ['$ignore', '$ignored', '$_', '$_error']) {
      assert.ok(!ruleIds('a.php', lines(`} catch (Exception ${name}) {}`)).includes('empty-catch'), name);
      assert.ok(!ruleIds('a.php', lines(`} catch (Throwable ${name}) {`, '}')).includes('empty-catch'), name);
    }
  });
  test('leaves deliberate C++ catch names alone (#135)', () => {
    for (const params of [
      'const std::exception& ignored',
      'std::exception &ignored',
      'std::exception *ignored',
      'const std::exception& ignore',
      'const std::exception& _error',
    ]) {
      assert.ok(!ruleIds('a.cpp', lines(`} catch (${params}) {}`)).includes('empty-catch'), params);
      assert.ok(!ruleIds('a.cpp', lines(`} catch (${params}) {`, '}')).includes('empty-catch'), params);
    }
  });
  test('still flags real PHP and C++ catch names (#135)', () => {
    for (const [path, params] of [
      ['a.php', 'Exception $e'],
      ['a.cpp', 'const std::exception& e'],
      ['a.cpp', 'std::exception &error'],
      ['a.cpp', 'std::ignored& error'],
    ]) {
      assert.ok(ruleIds(path, lines(`} catch (${params}) {}`)).includes('empty-catch'), params);
      assert.ok(ruleIds(path, lines(`} catch (${params}) {`, '}')).includes('empty-catch'), params);
    }
  });
  test('leaves type-only catches alone in C++, C# and PHP (#137)', () => {
    for (const [path, params] of [
      ['a.cpp', '...'],
      ['a.cpp', 'const std::exception&'],
      ['a.cpp', 'std::exception'],
      ['a.cs', 'IOException'],
      ['a.php', 'Exception'],
    ]) {
      assert.ok(!ruleIds(path, lines(`} catch (${params}) {}`)).includes('empty-catch'), `${path}: ${params}`);
      assert.ok(!ruleIds(path, lines(`} catch (${params}) {`, '}')).includes('empty-catch'), `${path}: ${params}`);
    }
  });
  test('still flags named catches in C++, C#, PHP, JS and Dart (#137)', () => {
    for (const [path, params] of [
      ['a.cpp', 'const std::exception& e'],
      // A name written right after the & or * is still a name (#144).
      ['a.cpp', 'std::exception&e'],
      ['a.cpp', 'std::exception*e'],
      ['a.cs', 'IOException e'],
      ['a.php', 'Exception $e'],
      ['a.js', 'e'],
      ['a.dart', 'e'],
    ]) {
      assert.ok(ruleIds(path, lines(`} catch (${params}) {}`)).includes('empty-catch'), `${path}: ${params}`);
      assert.ok(ruleIds(path, lines(`} catch (${params}) {`, '}')).includes('empty-catch'), `${path}: ${params}`);
    }
  });
  test('reads a catch type with a comma inside its template arguments as one type (#141)', () => {
    const flagged = (path, params) => ruleIds(path, lines(`} catch (${params}) {}`)).includes('empty-catch');
    assert.ok(flagged('a.cpp', 'const std::pair<int, int>& e'));
    assert.ok(flagged('a.cs', 'MyEx<A, B> e'));
    assert.ok(!flagged('a.cpp', 'const std::pair<int, int>& ignored'));
    assert.ok(!flagged('a.cpp', 'const std::pair<int, int>&'));
    // Dart still reads the first of its two names.
    assert.ok(flagged('a.dart', 'e, _'));
    assert.ok(!flagged('a.dart', '_, stack'));
  });
  test('reads a generic catch type with a comma but no name as deliberate (#149)', () => {
    const flagged = (path, params) => ruleIds(path, lines(`} catch (${params}) {}`)).includes('empty-catch');
    assert.ok(!flagged('a.cpp', 'std::pair<int, int>'));
    assert.ok(!flagged('a.cs', 'MyEx<A, B>'));
    // The named forms are still flagged.
    assert.ok(flagged('a.cpp', 'std::pair<int, int>& e'));
    assert.ok(flagged('a.cs', 'MyEx<A, B> e'));
    // A name glued to the closing `>`, and a shift that leaves the brackets unbalanced.
    assert.ok(flagged('a.cpp', 'std::pair<int, int>e'));
    assert.ok(flagged('a.cs', 'MyEx<A,B>e'));
    assert.ok(flagged('a.cpp', 'Error<1 << 2> e'));
  });
  test('leaves handled errors alone', () => {
    assert.ok(!ruleIds('a.js', lines('} catch (e) { log(e) }')).includes('empty-catch'));
    assert.ok(!ruleIds('a.js', lines('} catch (e) {', '  log(e);')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if err != nil { return err }')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if err != nil {', '  return err')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if err := run(); err != nil {', '  return err')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if _, err := run(); err != nil {', '  return err')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if _, err := run(); err != nil {', '  // best effort', '}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if _, err := run(); err != nil { return err }')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if _, ok := cache[key]; !ok {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if err != nil {', '} else {', '  fallback()', '}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.cs', lines('} catch (Exception e)', '{', '  Log(e);', '}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.cs', lines('} catch (Exception e)', '{', '  // ignore: not found yet', '}')).includes('empty-catch'));
  });
  test('needs the closing line to be added right below', () => {
    assert.ok(!ruleIds('a.js', [[3, '} catch (err) {'], [9, '}']]).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', [[3, 'if err != nil {'], [9, '}']]).includes('empty-catch'));
  });

  test('flags a block with only blank lines in it (#472)', () => {
    const blocks = [
      ['a.js', '} catch (error) {', '', '}'],
      ['a.js', '} catch (error) {', '', '  ', '\t', '}'],
      ['a.js', '} catch (error) {', '', '} finally {'],
      ['A.java', '} catch (IOException e) {', '', '}'],
      ['a.cs', '} catch (Exception e)', '{', '', '}'],
      ['a.cs', '} catch (Exception e)', '{', '', '', '}'],
      ['a.cs', '} catch (Exception e)', '', '{', '}'],
      ['a.js', 'load().catch(() => {', '', '});'],
      ['a.go', 'if err != nil {', '', '}'],
      ['a.go', 'if err := write(); err != nil {', '', '', '}'],
      ['a.py', 'except Exception:', '', '    pass'],
    ];
    for (const [path, ...texts] of blocks) {
      assert.ok(ruleIds(path, lines(...texts)).includes('empty-catch'), `${path} ${JSON.stringify(texts)}`);
    }
  });
  test('leaves a block with a blank line and something else in it alone (#472)', () => {
    const blocks = [
      ['a.js', '} catch (error) {', '', '  // the cache is optional', '}'],
      ['a.js', '} catch (error) {', '  // the cache is optional', '', '}'],
      ['a.js', '} catch (error) {', '', '  /* the cache is optional */', '', '}'],
      ['a.js', '} catch (error) {', '', '  log(error);', '}'],
      ['a.js', '} catch (ignored) {', '', '}'],
      ['a.js', '} catch (_) {', '', '}'],
      ['a.js', '} catch {', '', '}'],
      ['a.cs', '} catch (Exception e)', '{', '', '  // not found yet', '}'],
      ['a.cs', '} catch (Exception e)', '{', '', '  Log(e);', '}'],
      ['a.js', 'load().catch(() => {', '', '  // the cache is optional', '});'],
      ['a.js', 'load().catch(() => {', '', '}); // the cache is optional'],
      ['a.go', 'if err != nil {', '', '  // the cache is optional', '}'],
      ['a.go', 'if err != nil {', '', '} else {', '  fallback()', '}'],
      ['a.py', 'except Exception:', '', '    # the cache is optional', '    pass'],
      ['a.py', 'except ImportError:', '', '    pass'],
    ];
    for (const [path, ...texts] of blocks) {
      assert.ok(!ruleIds(path, lines(...texts)).includes('empty-catch'), `${path} ${JSON.stringify(texts)}`);
    }
    assert.ok(!ruleIds('a.js', [[3, '} catch (error) {'], [4, ''], [9, '}']]).includes('empty-catch'));
  });
  test('flags empty promise handlers in JavaScript and TypeScript', () => {
    const handlers = [
      ['fetchUser(id).catch(() => {});'],
      ['save(user).catch((err) => {});'],
      ['load().catch(function () {});'],
      ['load().catch(err => {', '});'],
      ['await fetchUser(id).catch(() => {});'],
      ['}).catch(() => {', '});'],
    ];
    for (const path of ['a.js', 'a.jsx', 'a.ts', 'a.tsx']) {
      for (const handler of handlers) {
        assert.ok(ruleIds(path, lines(...handler)).includes('empty-catch'), `${path} ${handler[0]}`);
      }
    }
  });

  test('does not flag promise handlers with behavior or a comment', () => {
    const handlers = [
      ['fetchUser(id).catch(handleError);'],
      ["fetchUser(id).catch((err) => logger.warn('user.fetch_failed', { err }));"],
      ['fetchUser(id).catch(() => null);'],
      ['load().catch(() => ({}));'],
      ['load().catch(function () { return null; });'],
      ['// The next sync retries the save.', 'save(user).catch(() => {});'],
      ['save(user).catch(() => {', '  // The next sync retries the save.', '});'],
      ['save(user).catch(() => {}); // The next sync retries the save.'],
      ['save(user).catch(function () {}); // The next sync retries the save.'],
      ['save(user).catch(() => {', '}); // The next sync retries the save.'],
      ['save(user); /* Avoid .catch(() => {}) here. */'],
      ['save(user);// Avoid .catch(() => {}) here.'],
      ['const help = "Avoid .catch(() => {}) here.";'],
    ];
    for (const path of ['a.js', 'a.jsx', 'a.ts', 'a.tsx']) {
      for (const handler of handlers) {
        assert.ok(!ruleIds(path, lines(...handler)).includes('empty-catch'), `${path} ${handler[0]}`);
      }
    }
    assert.ok(!ruleIds('a.js', [[3, 'load().catch(() => {'], [9, '});']]).includes('empty-catch'));
    assert.ok(!ruleIds('a.kt', lines('load().catch(() => {});')).includes('empty-catch'));
  });

  test('leaves held promises and used promise results alone', () => {
    const handlers = [
      'this.promise.catch(() => {});',
      'lazyRoutePromise?.catch(() => {});',
      'this.$initialConnection.catch(() => {});',
      'options.catch == null || options.catch(() => {});',
      'promise = Promise.reject().catch(() => {});',
      'return this.capability.promise.catch(() => {});',
      'yield fetchUser(id).catch(() => {});',
      'const stats = await Promise.all(files.map((file) => fsp.stat(file).catch(() => {})));',
      'items.forEach((item) => save(item).catch(() => {}));',
      'Fake.catch(function () {});',
    ];
    for (const path of ['a.js', 'a.jsx', 'a.ts', 'a.tsx']) {
      for (const handler of handlers) {
        assert.ok(!ruleIds(path, lines(handler)).includes('empty-catch'), `${path} ${handler}`);
      }
    }
  });

  test('flags empty Ruby rescue blocks', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(flagged('rescue => e', 'end'));
    assert.ok(flagged('rescue', 'end'));
    assert.ok(flagged('rescue StandardError', 'end'));
    assert.ok(flagged('rescue StandardError => e', 'end'));
    assert.ok(flagged('rescue Exception => e', 'end'));
    assert.ok(flagged('rescue ::StandardError => e', 'end'));
    assert.ok(flagged('  rescue => e', '  end'));
  });

  test('checks rescues in files with alternate Ruby names', () => {
    for (const path of ['tasks/build.rake', 'pkg/Rakefile', 'Gemfile', 'fastlane/Fastfile', 'pkg.gemspec', 'config.ru']) {
      assert.ok(ruleIds(path, lines('rescue', 'end')).includes('empty-catch'), path);
      assert.ok(!ruleIds(path, lines('rescue', '  raise', 'end')).includes('empty-catch'), path);
    }
  });
  test('flags Ruby rescue blocks with only blank lines in them', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(flagged('rescue => e', '', 'end'));
    assert.ok(flagged('rescue => e', '', '', 'end'));
    assert.ok(flagged('rescue Exception', '', '', '', 'end'));
  });
  test('flags Ruby rescue and end on one line', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(flagged('begin; charge(card); rescue; end'));
    assert.ok(flagged('begin; charge(card); rescue => e; end'));
    assert.ok(flagged('begin; charge(card); rescue StandardError => e; end'));
  });
  test('leaves named Ruby error classes and commented rescues alone (calibration)', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(!flagged('rescue LoadError', 'end'));
    assert.ok(!flagged('rescue LoadError', '  # optional dependency', 'end'));
    assert.ok(!flagged('rescue Errno::ENOENT => e', '  # the file may not exist yet', 'end'));
    assert.ok(!flagged('rescue Errno::ENOENT, Errno::EACCES', 'end'));
    assert.ok(!flagged('rescue *RETRYABLE_ERRORS', 'end'));
    assert.ok(!flagged('begin; require "json"; rescue LoadError; end'));
    assert.ok(!flagged('rescue', '  # best effort, ignore network errors', 'end'));
    assert.ok(!flagged('rescue => e # expected when disconnected', 'end'));
    assert.ok(!flagged('rescue => @setup_exception', 'end'));
    assert.ok(!flagged('rescue StandardError', '  nil', 'end'));
  });
  test('leaves Ruby rescue blocks that do something alone', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(!flagged('rescue => e', '  logger.error(e)', 'end'));
    assert.ok(!flagged('rescue => e', '', '  raise', 'end'));
    assert.ok(!flagged('rescue StandardError => e', '  # report it', '  notify(e)', 'end'));
    assert.ok(!flagged('rescue => e', '  nil', '  retry_later', 'end'));
    assert.ok(!flagged('rescue => e', 'else', 'end'));
    assert.ok(!flagged('rescue => e', 'ensure', 'end'));
    assert.ok(!flagged('rescue => e', '  handle(e)', 'end'));
    assert.ok(!flagged('begin; charge(card); rescue => e; log(e); end'));
  });
  test('leaves inline Ruby rescue modifiers and lookalikes alone', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(!flagged('value = Integer(input) rescue nil'));
    assert.ok(!flagged('Integer(input) rescue nil', 'end'));
    assert.ok(!flagged('name = user.name rescue "unknown"', 'end'));
    assert.ok(!flagged('# rescue => e', 'end'));
    assert.ok(!flagged('puts "rescue => e"', 'end'));
    assert.ok(!flagged('rescue_from StandardError, with: :handle', 'end'));
    assert.ok(!flagged('rescue => e'));
  });
  test('needs the Ruby end to be added in an unbroken run below the rescue', () => {
    assert.ok(!ruleIds('a.rb', [[3, 'rescue => e'], [9, 'end']]).includes('empty-catch'));
    assert.ok(!ruleIds('a.rb', [[3, 'rescue => e'], [4, ''], [9, 'end']]).includes('empty-catch'));
    assert.ok(!ruleIds('a.rb', lines('rescue => e', '', '', '', '', 'end')).includes('empty-catch'));
  });
  test('only reads rescue in Ruby files', () => {
    for (const path of ['a.js', 'a.ts', 'a.py', 'a.go', 'a.sh', 'a.md']) {
      assert.ok(!ruleIds(path, lines('rescue => e', 'end')).includes('empty-catch'), path);
      assert.ok(!ruleIds(path, lines('rescue StandardError', '', 'end')).includes('empty-catch'), path);
    }
  });
  test('Ruby files do not read JavaScript catch blocks', () => {
    assert.ok(!ruleIds('a.rb', lines('catch(:done) {}')).includes('empty-catch'));
  });
});

describe('catch-rethrow', () => {
  test('flags catch blocks that only rethrow', () => {
    assert.ok(ruleIds('a.js', lines('} catch (e) { throw e; }')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.js', lines('} catch (error) {', '  throw error;')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.py', lines('except ValueError as e:', '    raise')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.py', lines('except ValueError as e:', '    raise e')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (Exception e)', '{', '  throw;', '}')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (Exception e)', '{', '  throw e;', '}')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (Exception e) { throw; }')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (e) { throw; }')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (e) {', '  throw;')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (Exception e) {', '  throw;')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.java', lines('} catch (IOException e) {', '  throw e;', '} finally {')).includes('catch-rethrow'));
  });

  test('flags Kotlin, typed TypeScript and PHP catches that only rethrow', () => {
    assert.ok(ruleIds('a.ts', lines('try {', '  run();', '} catch (error: unknown) {', '  throw error;', '}')).includes('catch-rethrow'));
    assert.ok(ruleIds('A.kt', lines('try {', '    run()', '} catch (e: IOException) {', '    throw e', '}')).includes('catch-rethrow'));
    assert.ok(ruleIds('A.kt', lines('} catch (e: Exception) { throw e }')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.php', lines('try {', '    run();', '} catch (Exception $e) {', '    throw $e;', '}')).includes('catch-rethrow'));
    assert.ok(ruleIds('b.php', lines('try { run(); } catch (Exception $e) { throw $e; }')).includes('catch-rethrow'));
    assert.ok(!ruleIds('A.kt', lines('} catch (e: IOException) {', '    throw Wrapped(e)', '}')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.php', lines("} catch (Exception $e) { throw new DomainException('x', 0, $e); }")).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.ts', lines('} catch (error: unknown) {', '  throw error;', '} catch (other) {')).includes('catch-rethrow'));
    assert.ok(!ruleIds('A.java', lines('} catch (IOException e) { throw e; }')).includes('catch-rethrow'));
  });
  test('preserves a rethrow before a sibling Python handler', () => {
    for (const statement of ['raise', 'raise e']) {
      const block = ['  except PermissionError as e:', '    ' + statement];
      for (const handler of ['  except OSError:', '  except:']) {
        assert.ok(!ruleIds('a.py', lines(...block, handler)).includes('catch-rethrow'));
      }
      for (const clause of ['  else:', '  finally:', 'except OSError:']) {
        assert.ok(ruleIds('a.py', lines(...block, clause)).includes('catch-rethrow'));
      }
    }
    assert.ok(!ruleIds('a.py', lines('  except PermissionError:', '    raise', '', '  # anything else', '  except OSError:')).includes('catch-rethrow'));
  });
  test('leaves wrapped errors alone', () => {
    assert.ok(!ruleIds('a.js', lines('} catch (e) { throw new AppError(e) }')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.py', lines('except KeyError as e:', '    raise ValueError("bad")')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.cs', lines('} catch (Exception e)', '{', '  throw new AppError(e);', '}')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.js', lines('} catch (e) {', '  throw other;')).includes('catch-rethrow'));
  });
  test('leaves a rethrow that lets one error type skip a later catch (calibration)', () => {
    assert.ok(!ruleIds('a.java', lines('} catch (RuntimeException e) {', '  throw e;', '} catch (Exception e) {')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.java', lines('catch (IOException e)', '{', '  throw e;', '}', 'catch (Exception e) {')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.cs', lines('catch (OperationCanceledException)', '{', '  throw;', '}', 'catch (Exception e)')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.cs', lines('} catch (OperationCanceledException) { throw; }', 'catch (Exception e)')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.cs', lines('} catch (OperationCanceledException) { throw; } catch (Exception e) { Log(e); }')).includes('catch-rethrow'));
  });
});

describe('restating-comment', () => {
  test('Protobuf field documentation is not a restating comment', () => {
    const file = lines('// The user name.', 'string user_name = 1;');
    assert.ok(!ruleIds('a.proto', file).includes('restating-comment'));
    assert.ok(ruleIds('a.proto', lines('// your code here')).includes('placeholder-code'));
    assert.ok(ruleIds('a.js', lines('// get user name', 'getUserName();')).includes('restating-comment'));
  });
  test('flags comments that repeat the next line', () => {
    assert.ok(ruleIds('a.js', lines('// increment the counter', 'counter++;')).includes('restating-comment'));
    assert.ok(ruleIds('a.js', lines('// get user by id', 'const user = getUserById(id);')).includes('restating-comment'));
    assert.ok(ruleIds('a.py', lines('# return the result', 'return result')).includes('restating-comment'));
  });
  test('leaves comments that explain why alone', () => {
    assert.ok(!ruleIds('a.js', lines('// retry because the gateway drops the first call', 'retry();')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// get the user record and the account record', 'const user = getUser(id);')).includes('restating-comment'));
  });
  test('leaves section labels and commented-out code alone (calibration)', () => {
    assert.ok(!ruleIds('a.js', lines('// view', 'if (!view) {')).includes('restating-comment'));
    assert.ok(!ruleIds('a.sh', lines('# \u2500\u2500\u2500 USER ROLES \u2500\u2500\u2500', 'user_roles) list_user_roles ;;')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// ===== user roles =====', 'const userRoles = listUserRoles();')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// -- User Roles --', 'userRoles: [')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// content-type', "if (!this.get('Content-Type')) {")).includes('restating-comment'));
    assert.ok(!ruleIds('a.py', lines("# source_suffix = ['.rst', '.md']", 'source_suffix = ".rst"')).includes('restating-comment'));
    assert.ok(!ruleIds('a.go', lines('// Test active help config for a flag', 'activeHelpCfg = "a config for a flag"')).includes('restating-comment'));
  });
  test('leaves Go doc comments and multi-line comments alone (calibration)', () => {
    assert.ok(!ruleIds('a.go', lines('// SetHelpCommand sets help command.', 'func (c *Command) SetHelpCommand(cmd *Command) {')).includes('restating-comment'));
    assert.ok(!ruleIds('a.go', lines('// flags is full set of flags.', 'flags *flag.FlagSet')).includes('restating-comment'));
    assert.ok(ruleIds('a.go', lines('// set TraverseChildren to true on the root cmd', 'rootCmd.TraverseChildren = true')).includes('restating-comment'));
    assert.ok(ruleIds('a.js', lines('// load the user', 'const user = loadUser(id);')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// The session expires after one hour, so', '// load the user', 'const user = loadUser(id);')).includes('restating-comment'));
  });
  test('leaves numbered spec-step comments alone (#251)', () => {
    assert.ok(!ruleIds('a.js', lines('// 4. Return headers.', 'return headers')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// 4.2. Let url be request\'s current URL.', 'const url = requestCurrentURL(request)')).includes('restating-comment'));
    assert.ok(!ruleIds('a.py', lines('# 3) Return response.', 'return response')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// Step 3: Return response headers.', 'return responseHeaders')).includes('restating-comment'));
    assert.ok(ruleIds('a.js', lines('// get user by id', 'const user = getUserById(id);')).includes('restating-comment'));
  });
  test('leaves doc comments alone (#451)', () => {
    assert.ok(!ruleIds('A.java', lines('/** The package name. */', 'private String packageName;')).includes('restating-comment'));
    assert.ok(!ruleIds('A.java', lines('/** Clear an extension. */', 'public void clearExtension() {}')).includes('restating-comment'));
    assert.ok(!ruleIds('a.dart', lines('/// The number of minutes per day.', 'static const int minutesPerDay = 60;')).includes('restating-comment'));
    assert.ok(!ruleIds('a.ts', lines('/*! The package name. */', 'const packageName = 1;')).includes('restating-comment'));
    assert.ok(!ruleIds('a.ts', lines('//! The package name.', 'const packageName = 1;')).includes('restating-comment'));
    assert.ok(ruleIds('a.js', lines('// get user name', 'getUserName();')).includes('restating-comment'));
    assert.ok(ruleIds('a.js', lines('/* get user name */', 'getUserName();')).includes('restating-comment'));
  });
  test('needs the code line to be added right below', () => {
    assert.ok(!ruleIds('a.js', [[1, '// return the result'], [5, 'return result;']]).includes('restating-comment'));
  });
});

describe('lines that start with * outside a block comment (#34)', () => {
  test('a continued expression after a code line is code', () => {
    assert.deepEqual(ruleIds('a.go', lines('total := price', '\t* quantity // TODO: implement')), ['placeholder-code']);
    assert.deepEqual(ruleIds('a.js', lines('const total = price', '  * console.debug(total);')), ['debug-leftover']);
  });

  test('doc comment lines are still comments', () => {
    assert.deepEqual(ruleIds('a.js', lines('/**', ' * console.debug(total);', ' */', 'function a() {}')), []);
    assert.deepEqual(ruleIds('a.c', lines('/*', '*out = console.debug(x);', '*/')), []);
    // With no line above to read, a * line may sit inside a block the change did not touch.
    assert.deepEqual(ruleIds('a.js', [[12, ' * console.debug(total);']]), []);
    assert.deepEqual(ruleIds('a.js', [[3, 'const a = 1; // set'], [12, ' * console.debug(total);']]), []);
  });
});

describe('Perl POD and __END__/__DATA__ documentation', () => {
  test('skips code rules inside POD blocks and after __END__ or __DATA__', () => {
    assert.deepEqual(
      ruleIds('tool.pl', lines(
        '#!/usr/bin/perl',
        'use strict;',
        'use warnings;',
        'print "done\\n";',
        '__END__',
        '=head1 SYNOPSIS',
        '    use My::Tool;',
        '    my $tool = My::Tool->new;',
        '    # your code here',
        '=cut',
      )),
      [],
    );
    assert.deepEqual(
      ruleIds('lib/Tool.pm', lines(
        'package Tool;',
        '__DATA__',
        '# ... rest of the class here',
      )),
      [],
    );
  });

  test('flags code outside POD, including code after =cut', () => {
    assert.deepEqual(
      ruleIds('lib/Tool.pm', lines(
        '=head1 SYNOPSIS',
        '    # your code here',
        '=cut',
        'sub run {',
        '    # your code here',
        '}',
      )),
      ['placeholder-code'],
    );
  });

  test('does not treat =head1 or __END__ as POD in non-Perl files', () => {
    assert.deepEqual(
      ruleIds('script.rb', lines('=head1 SYNOPSIS', '# your code here', '=cut')),
      ['placeholder-code'],
    );
  });
});

describe('comments inside multiline strings (#67)', () => {
  for (const [path, opener] of [
    ['prompt.js', 'const prompt = `'],
    ['prompt.ts', 'const prompt: string = `'],
    ['query.go', 'var query = `'],
  ]) {
    test(`ignores string content in ${path} but reads the comment after the closing backtick`, () => {
      const body = [opener, "// I'll write the answer here", '/* TODO: implement'];
      assert.deepEqual(ruleIds(path, lines(...body, '`')), []);
      assert.deepEqual(ruleIds(path, lines(...body, '` // Let me know the total')), ['narration-comment']);
    });
  }

  for (const quote of ['"""', "'''"]) {
    test(`ignores Python string content between ${quote} delimiters`, () => {
      const body = [
        `PROMPT = ${quote}`,
        '# I have a list of users',
        `Include a \\${quote} delimiter`,
        '# Let me know the total',
      ];
      assert.deepEqual(ruleIds('prompt.py', lines(...body, quote)), []);
      assert.deepEqual(ruleIds('prompt.py', lines(...body, `${quote} # Let me check`)), ['narration-comment']);
    });
  }

  test('an escaped backtick does not close a JavaScript template', () => {
    assert.deepEqual(ruleIds('prompt.js', lines(
      'const prompt = `',
      'Include a \\` character',
      '// Let me check',
      '`;',
    )), []);
  });

  test('reads real comments inside template interpolations, not comments in nested templates', () => {
    assert.deepEqual(ruleIds('prompt.ts', lines(
      'const prompt = `Outer ${wrap({ value: `Inner',
      '// TODO: implement',
      '` })',
      '// Let me check the interpolation',
      ')}',
      '// TODO: implement',
      '`;',
    )), ['narration-comment']);
  });

  test('a backslash before a Go raw string delimiter does not escape it', () => {
    assert.deepEqual(ruleIds('query.go', lines(
      'var query = `SELECT 1',
      '\\` // Let me check',
    )), ['narration-comment']);
  });

  test('delimiters in comments, ordinary strings and regexes do not open multiline strings', () => {
    assert.deepEqual(ruleIds('prompt.js', lines(
      '/*',
      ' * A backtick: `',
      ' */',
      'const tick = "`";',
      'const pattern = /[`]/;',
      'const x = 1; /* ` */ // `',
      'const y = 2; /*',
      'A backtick: `',
      '*/',
      '// Let me check',
    )), ['narration-comment']);
    assert.deepEqual(ruleIds('prompt.py', lines(
      'quote = \'"""\' # """',
      '# Let me check',
    )), ['narration-comment']);
  });
});

describe('comments inside Ruby and shell heredocs (#180)', () => {
  function findings(path, ...texts) {
    const numbered = lines(...texts).map(([number, text]) => ({ number, text }));
    return checkFile({ path, lines: numbered }, DEFAULT_RULES)
      .map((finding) => `${finding.rule}:${finding.line}`);
  }

  for (const path of ['notes.rb', 'run.sh', 'run.bash', 'run.zsh']) {
    test(`ignores heredoc content and reads later comments in ${path}`, () => {
      assert.deepEqual(findings(path,
        path.endsWith('.rb') ? 'text = <<~EOS' : 'cat <<EOF',
        '  # Let me check the total',
        path.endsWith('.rb') ? 'EOS' : 'EOF',
        '# Let me check the total',
      ), ['narration-comment:4']);
      for (const quote of ['', "'", '"']) {
        assert.deepEqual(findings(path,
          `cat <<${quote}END${quote} # Let me check`,
          '# Let me check', 'END', '# Let me check',
        ), ['narration-comment:1', 'narration-comment:4']);
      }
    });

    test(`does not open heredocs inside strings or comments in ${path}`, () => {
      // In shell, `items << item` opens a heredoc, so the shift there is arithmetic.
      assert.deepEqual(findings(path,
        path.endsWith('.rb') ? 'items << item' : 'echo $((a << b))',
        'echo "<<EOF"',
        "echo '<<EOF'",
        '# <<EOF',
        '# Let me check',
      ), ['narration-comment:5']);
      // Ruby strings are read one line at a time (see the regex test below).
      if (path !== 'notes.rb') {
        assert.deepEqual(findings(path,
          'echo "opening', '<<EOF', 'closing"', '# Let me check',
        ), ['narration-comment:4']);
      }
    });
  }

  test('a quote in a Ruby regex does not hide the comments below it', () => {
    assert.deepEqual(findings('notes.rb',
      'ok = str.match?(/["\\\\]/)', "rule %r/'/, Str", '# Let me check',
    ), ['narration-comment:3']);
  });

  test('a shift does not open a heredoc', () => {
    assert.deepEqual(findings('notes.rb', 'x = a<<b', 'y = 1', '# Let me check'), ['narration-comment:3']);
    assert.deepEqual(findings('run.sh', 'echo $((1<<n))', 'x=1', '# Let me check'), ['narration-comment:3']);
  });

  test('shell heredocs may put a space or a backslash before the word', () => {
    for (const opener of ['cat << EOF', 'cat <<\\EOF', "cat <<- 'EOF'"]) {
      assert.deepEqual(findings('run.sh', opener, '# Let me check', 'EOF', '# Let me check'), ['narration-comment:4'], opener);
    }
  });

  test('a backslash in shell single quotes does not escape the closing quote', () => {
    assert.deepEqual(findings('run.sh', "x='\\'", '# Let me check'), ['narration-comment:2']);
  });

  test('respects Ruby indentation and queues multiple heredocs', () => {
    assert.deepEqual(findings('notes.rb',
      'text = [<<-ONE, <<~TWO]', '# Let me check', '  ONE',
      '# Let me check', '\tTWO', '# Let me check',
    ), ['narration-comment:6']);
    assert.deepEqual(findings('notes.rb',
      'text = <<END', ' END', '# Let me check', 'END', '# Let me check',
    ), ['narration-comment:5']);
  });

  test('shell <<- accepts tabs but not spaces before the terminator', () => {
    assert.deepEqual(findings('run.sh',
      'cat <<-EOF', ' EOF', '# Let me check', '\tEOF', '# Let me check',
    ), ['narration-comment:5']);
    assert.deepEqual(findings('run.sh',
      'cat <<EOF', '\tEOF', '# Let me check', 'EOF', '# Let me check',
    ), ['narration-comment:5']);
  });

  test('shift operators, here strings and escaped delimiters do not open heredocs', () => {
    assert.deepEqual(findings('run.sh',
      'echo $((x << 2))', 'cat <<<EOF', 'echo \\<<EOF', '# Let me check',
    ), ['narration-comment:4']);
  });

  test('shell hash characters inside words do not hide later comments or heredocs', () => {
    assert.deepEqual(findings('run.sh',
      'echo $# # Let me check', 'echo name#part <<EOF', '# Let me check', 'EOF', '# Let me check',
    ), ['narration-comment:1', 'narration-comment:5']);
  });

  test('gaps reset heredoc state without source context', () => {
    assert.deepEqual(ruleIds('run.sh', [[1, 'cat <<EOF'], [3, '# Let me check']]), ['narration-comment']);
  });
});

describe('Python docstrings (#38)', () => {
  function findings(path, numberedLines) {
    const lines = numberedLines.map(([number, text]) => ({ number, text }));
    return checkFile({ path, lines }, DEFAULT_RULES).map((finding) => `${finding.rule}:${finding.line}`);
  }

  test('flags disclaimers, narration and placeholders in single-line and multi-line docstrings', () => {
    assert.deepEqual(
      findings('users.py', lines(
        'def get_user(user_id):',
        '    """In a real application you would cache this."""',
        '    return db.get(user_id)',
        '',
        'def get_team(',
        '    team_id: int,',
        ') -> Team:',
        "    '''Load a team.",
        '',
        "    Here is the updated function with the retry.",
        "    '''",
        '    return db.get(team_id)',
        '',
        'class Cache:',
        '    r"""',
        '    ... rest of the class remains the same',
        '    """',
      )),
      ['disclaimer-comment:2', 'narration-comment:10', 'placeholder-code:16'],
    );
  });

  test('reads a module docstring at the top of the file', () => {
    assert.deepEqual(
      findings('tool.py', lines(
        '#!/usr/bin/env python3',
        '"""Command line tool.',
        '',
        'Note: in production you would want to add proper error handling.',
        '"""',
        'import sys',
      )),
      ['disclaimer-comment:4'],
    );
  });

  test('does not read doctest lines as code', () => {
    assert.deepEqual(
      findings('greet.py', lines(
        'def greet(name):',
        '    """Greet someone.',
        '',
        '    >>> print("here")',
        '    ... ',
        '    here',
        '    """',
        '    return name',
      )),
      [],
    );
  });

  test('leaves short docstrings above the code they document alone', () => {
    assert.deepEqual(
      findings('text.py', lines(
        '    def spans(self, spans):',
        '        """Set spans."""',
        '        self._spans = spans[:]',
      )),
      [],
    );
  });

  test('keeps other triple-quoted strings as code', () => {
    assert.deepEqual(
      findings('queries.py', lines(
        'NOTE = """In a real application you would cache this."""',
        'def run():',
        '    x = 1',
        '    """In a real application you would cache this."""',
        'class A: pass',
        '"""In a real application you would cache this."""',
      )),
      [],
    );
  });

  test('reads a # comment below a docstring as a new comment', () => {
    assert.deepEqual(
      findings('settings.py', lines(
        'def load(path):',
        '    """Load the settings."""',
        '    # Parse the config file',
        '    config = parse_config_file(path)',
      )),
      ['restating-comment:3'],
    );
  });

  test('leaves version notes in a docstring alone', () => {
    assert.deepEqual(
      findings('client.py', lines(
        'class Client:',
        '    """An API client.',
        '',
        '    .. versionchanged:: 2.0',
        '',
        '        Added support for async transports.',
        '    """',
      )),
      [],
    );
  });

  test('does not read a header inside a code string as a docstring header', () => {
    assert.deepEqual(
      findings('gen.py', lines(
        'TEMPLATE = """',
        'class Foo:',
        '"""',
        'print("here")',
      )),
      ['debug-leftover:4'],
    );
  });

  test('does not follow a docstring across a gap in the diff', () => {
    assert.deepEqual(
      findings('users.py', [
        [1, 'def get_user(user_id):'],
        [2, '    """Load a user.'],
        [9, '    In a real application you would cache this.'],
      ]),
      [],
    );
  });
});

describe('Rust #[cfg(test)] items (#148)', () => {
  function debugLines(numberedLines) {
    const found = checkFile({ path: 'src/lib.rs', lines: numberedLines.map(([number, text]) => ({ number, text })) }, DEFAULT_RULES);
    return found.filter((finding) => finding.rule === 'debug-leftover').map((finding) => finding.line);
  }

  test('reads a cfg(test) module as test code and the code around it as code', () => {
    assert.deepEqual(debugLines(lines(
      'pub fn parse(input: &str) -> usize {',
      '    dbg!(input);',
      '    input.len()',
      '}',
      '',
      '#[cfg(test)]',
      'mod tests {',
      '    use super::*;',
      '',
      '    #[test]',
      '    fn parses() {',
      '        let size = parse("abc");',
      '        dbg!(size);',
      '        assert_eq!(size, 3);',
      '    }',
      '}',
      '',
      'pub fn after() {',
      '    dbg!(1);',
      '}',
    )), [2, 19]);
  });

  test('ends the item at its own closing brace, not at a brace in a string or char', () => {
    assert.deepEqual(debugLines(lines(
      '#[cfg(test)]',
      '#[allow(unused)]',
      'mod tests {',
      '    fn braces() {',
      '        let open = "{ not a block";',
      '        let close = \'}\';',
      '        dbg!(open, close); // }',
      '    }',
      '}',
      'fn real() { dbg!(2); }',
    )), [10]);
  });

  test('a cfg(test) item with no body covers only itself', () => {
    assert.deepEqual(debugLines(lines(
      '#[cfg(test)]',
      'mod tests;',
      'fn real() {',
      '    dbg!(3);',
      '}',
      '#[cfg(test)] fn helper() { dbg!(4); }',
      'fn other() { dbg!(5); }',
    )), [4, 7]);
  });

  test('stops at a gap in the added lines, where the item end is not known', () => {
    assert.deepEqual(debugLines([
      [5, '#[cfg(test)]'],
      [6, 'mod tests {'],
      [7, '    fn a() { dbg!(1); }'],
      [40, 'fn real() {'],
      [41, '    dbg!(2);'],
      [42, '}'],
    ]), [41]);
  });

  test('reads standalone #[test] and runner test functions as test code (#170)', () => {
    assert.deepEqual(debugLines(lines(
      '#[test]',
      'fn standalone_test() {',
      '    dbg!(1);',
      '}',
      '',
      '#[tokio::test]',
      'async fn async_test() {',
      '    dbg!(2);',
      '}',
      '',
      '#[tokio::test(flavor = "multi_thread")]',
      '#[ignore]',
      'async fn configured_test() {',
      '    dbg!(3);',
      '}',
      '',
      'pub fn prod() {',
      '    dbg!(4);',
      '}',
    )), [18]);
  });

  test('reads runner attributes with nested or multi-line arguments as test code (#172)', () => {
    assert.deepEqual(debugLines(lines(
      '#[sqlx::test(fixtures("users"))]',
      'async fn finds_user(pool: PgPool) {',
      '    dbg!(&pool);',
      '}',
      '#[tokio::test(',
      '    flavor = "multi_thread",',
      ')]',
      'async fn runs() {',
      '    dbg!(1);',
      '}',
      'fn real() { dbg!(2); }',
    )), [11]);
  });

  test('other cfg attributes and other languages are not test code', () => {
    assert.deepEqual(debugLines(lines('#[cfg(feature = "trace")]', 'fn trace() {', '    dbg!(1);', '}')), [3]);
    assert.deepEqual(debugLines(lines('#[test_helper]', 'fn helper() {', '    dbg!(1);', '}')), [3]);
    const js = checkFile({ path: 'a.js', lines: lines('// #[cfg(test)]', 'function a() {', '  console.debug(x);', '}').map(([number, text]) => ({ number, text })) }, DEFAULT_RULES);
    assert.ok(js.some((finding) => finding.rule === 'debug-leftover'));
  });
});

test('SQL checks block and line comments in the same migration (#463)', () => {
  const findings = checkFile({
    path: 'a.sql',
    lines: lines(
      '/*',
      '  Let me add the index for this query',
      '*/',
      'SELECT id FROM users; /* ... rest of the code ... */',
      '-- Let me check the join',
    ).map(([number, text]) => ({ number, text })),
  }, DEFAULT_RULES);
  assert.deepEqual(findings.map((f) => [f.rule, f.line]), [
    ['narration-comment', 2],
    ['placeholder-code', 4],
    ['narration-comment', 5],
  ]);
});

test('SQL resumes scanning after quoted markers, hints and block comments', () => {
  assert.deepEqual(ruleIds('a.sql', lines(
    "SELECT '/* Let me explain */';",
    "SELECT '/*';",
    'SELECT /*+ INDEX(users idx) */ id FROM users; /*',
    ' * Let me check the index',
    ' */ SELECT 1; /* ... existing code ... */ -- Let me check the join',
  )), ['narration-comment', 'placeholder-code', 'narration-comment']);
});

test('an apostrophe in SQL hides no comment on the lines below it (#463)', () => {
  for (const line of ["INSERT INTO t VALUES ('it\\'s');", "# don't touch", "{# don't touch #}", "PROMPT Don't stop", "\\echo don't", "SELECT [it's] FROM t"]) {
    assert.deepEqual(ruleIds('a.sql', lines(line, '-- Let me check the join')), ['narration-comment'], line);
  }
  assert.deepEqual(ruleIds('a.sql', lines('SELECT [a/*b] FROM t; -- Let me check the join')), ['narration-comment']);
  assert.deepEqual(ruleIds('a.sql', lines('\\i jobs/*.sql', '-- Let me check the join')), ['narration-comment']);
});

describe('Terraform comments (#473)', () => {
  const findingLines = (path, ...texts) => checkFile({ path, lines: texts.map((text, i) => ({ number: i + 1, text })) }, DEFAULT_RULES)
    .map((finding) => [finding.rule, finding.line]);

  test('flags all three comment forms', () => {
    for (const path of ['main.tf', 'prod.tfvars']) {
      assert.deepEqual(
        findingLines(path, '# Let me add the bucket', '// Let me add the policy', '/* Let me add the role */', 'resource "aws_s3_bucket" "b" {}'),
        [['narration-comment', 1], ['narration-comment', 2], ['narration-comment', 3]],
      );
    }
  });
  test('reads every line of a block and the code after it', () => {
    assert.deepEqual(
      findingLines('main.tf', '/*', ' * Let me add the policy', '# Let me add the role', 'api_key = "YOUR_API_KEY"', '*/ api_key = "YOUR_API_KEY"', '# Let me add the bucket'),
      [['narration-comment', 2], ['narration-comment', 3], ['placeholder-value', 5], ['narration-comment', 6]],
    );
  });
  test('reads every comment on a line', () => {
    assert.deepEqual(findingLines('main.tf', 'a = 1 /* Let me add the role */ // the default'), [['narration-comment', 1]]);
    assert.deepEqual(findingLines('main.tf', '/* the default */// Let me add the role'), [['narration-comment', 1]]);
  });
  test('a /* in a string or a line comment hides nothing below it', () => {
    for (const text of ['arn = "arn:aws:s3:::bucket/*"', 'arn = "${format("%s /*", var.arn)}"', '# files in /tmp /*', '// files in /tmp /*']) {
      assert.deepEqual(findingLines('main.tf', text, 'api_key = "YOUR_API_KEY"', '# Let me add the role'), [['placeholder-value', 2], ['narration-comment', 3]], text);
    }
  });
  test('a string whose ${...} runs over several lines is followed to its end', () => {
    for (const end of [' ])}/*"', ' ])}//Let me add the policy"', ' ])} /* # Let me add the policy"', ' { b = "}" }])}/*"']) {
      assert.deepEqual(
        findingLines('main.tf', 'a = "${join("", [', '  "/*", # Let me add the user', '', '  var.b,', end, 'api_key = "YOUR_API_KEY"', '// Let me add the role'),
        [['narration-comment', 2], ['placeholder-value', 6], ['narration-comment', 7]],
        end,
      );
    }
  });
  test('a string opened before a gap in the diff hides nothing after it', () => {
    const texts = [{ number: 1, text: 'a = "${join("", [' }, { number: 9, text: '} // Let me add the role' }];
    assert.deepEqual(checkFile({ path: 'main.tf', lines: texts }, DEFAULT_RULES).map((finding) => finding.line), [9]);
  });
  test('the text of a heredoc holds no comments and hides nothing below it', () => {
    const heredocs = [
      ['user_data = <<EOF', 'EOF'],
      ['user_data = <<-EOF', '  EOF'],
      ['user_data = <<EOF', '  EOF'],
      ['user_data = templatefile(<<-END-OF_FILE', 'END-OF_FILE'],
      ['user_data = <<EOF\r', 'EOF\r'],
    ];
    for (const [open, close] of heredocs) {
      assert.deepEqual(
        findingLines('main.tf', open, '# Let me clean up', 'rm -rf /tmp/* /*', 'echo "EOF', close, '// Let me add the role'),
        [['narration-comment', 6]],
        JSON.stringify(open),
      );
    }
  });
  test('a heredoc opens only outside strings and comments', () => {
    for (const text of ['a = "<<EOF"', '# run cat <<EOF', '// run cat <<EOF', '/* run cat <<EOF', 'a = "x <<EOF', 'a = 1//<<EOF', 'a = 1#<<EOF', 'a = 1/* <<EOF']) {
      const [close, ...rest] = text.startsWith('/*') ? ['*/'] : [''];
      assert.deepEqual(findingLines('main.tf', text, close, ...rest, '# Let me add the role'), [['narration-comment', 3]], text);
    }
  });
  test('a script whose heredoc opens above the diff opens no block', () => {
    for (const text of ['rm -rf /tmp/*', 'curl https://example.com/*', 'cp -r ${path.module}/* /srv', 'for f in $(pwd)/*; do', 'cp "$dir"/* /srv']) {
      assert.deepEqual(findingLines('main.tf', text, 'EOF', 'api_key = "YOUR_API_KEY"'), [['placeholder-value', 3]], text);
    }
  });
  test('reads a # or // after the star of a block line, and leaves a doc block alone', () => {
    assert.deepEqual(findingLines('main.tf', '/*', ' * # Let me add the role', ' * // Let me add the policy', ' */'), [['narration-comment', 2], ['narration-comment', 3]]);
    assert.deepEqual(findingLines('main.tf', '/**', ' * code omitted for brevity', ' */', '# code omitted for brevity'), [['placeholder-code', 4]]);
    assert.deepEqual(findingLines('main.tf', '/*', ' * code omitted for brevity', ' */'), [['placeholder-code', 2]]);
  });
});

describe('Zig, Solidity, PowerShell and Julia comments (#195)', () => {
  test('flags placeholder-code in Zig and Solidity files', () => {
    assert.deepEqual(
      ruleIds('main.zig', lines('// ... existing code ...', '/// ... existing code ...', '//! ... existing code ...')),
      ['placeholder-code', 'placeholder-code', 'placeholder-code'],
    );
    assert.deepEqual(
      ruleIds('Cart.sol', lines('/// ... existing code ...', '/* ... existing code ... */')),
      ['placeholder-code', 'placeholder-code'],
    );
  });

  test('PowerShell here-strings keep comment examples out of the findings', () => {
    const findings = checkFile({
      path: 'module.psm1',
      lines: lines(
        '<# example #> $template = @"',
        '# your code here',
        '  "@',
        '# your code here',
        '"@',
        '# your code here',
      ).map(([number, text]) => ({ number, text })),
    }, DEFAULT_RULES);
    assert.deepEqual(findings.map((f) => [f.rule, f.line]), [['placeholder-code', 6]]);
  });

  test('reads PowerShell <# ... #> blocks and code after them', () => {
    const psFindings = checkFile({
      path: 'Cart.ps1',
      lines: lines(
        '<#',
        '... existing code ...',
        '$apiKey = "YOUR_API_KEY"',
        '<# nested lookalike',
        '$ignored = "YOUR_API_KEY" #>',
        '$realKey = "YOUR_API_KEY"',
      ).map(([number, text]) => ({ number, text })),
    }, DEFAULT_RULES);
    assert.deepEqual(psFindings.map((f) => [f.rule, f.line]), [['placeholder-code', 2], ['placeholder-value', 6]]);

    const afterClose = checkFile({
      path: 'module.psm1',
      lines: lines(
        '<#',
        '$apiKey = "YOUR_API_KEY" #> $x = 1',
        '<#',
        '$apiKey = "YOUR_API_KEY" #>$realKey = "YOUR_API_KEY"',
      ).map(([number, text]) => ({ number, text })),
    }, DEFAULT_RULES);
    assert.deepEqual(afterClose.map((f) => [f.rule, f.line]), [['placeholder-value', 4]]);
  });

  test('reads nested Julia #= ... =# blocks and code after them', () => {
    const jlFindings = checkFile({
      path: 'cart.jl',
      lines: lines(
        '#=',
        '#= nested note =#',
        '... existing code ...',
        '#=',
        'inner = "YOUR_API_KEY"',
        '=#',
        'outer_after_inner = "YOUR_API_KEY"',
        'api_key = "YOUR_API_KEY" =#',
        'real_key = "YOUR_API_KEY"',
      ).map(([number, text]) => ({ number, text })),
    }, DEFAULT_RULES);
    assert.deepEqual(jlFindings.map((f) => [f.rule, f.line]), [['placeholder-code', 3], ['placeholder-value', 9]]);

    const afterClose = checkFile({
      path: 'cart.jl',
      lines: lines(
        '#=',
        'api_key = "YOUR_API_KEY" =# x = 1',
        '#=',
        'api_key = "YOUR_API_KEY" =#real_key = "YOUR_API_KEY"',
        '#=',
        '=# # ... existing code ...',
        '#=',
        '... existing code ... =# x = 1',
        '#=',
        'note =# # ... existing code ...',
        '#=',
        'note =# # YOUR_API_KEY',
      ).map(([number, text]) => ({ number, text })),
    }, DEFAULT_RULES);
    assert.deepEqual(
      afterClose.map((f) => [f.rule, f.line]),
      [['placeholder-value', 4], ['placeholder-code', 6], ['placeholder-code', 8], ['placeholder-code', 10]],
    );
  });

  test('reads inline blocks with trailing comments, strings and diff context', () => {
    assert.deepEqual(ruleIds('cart.jl', lines('x = 1 #= note =# # ... existing code ...')), ['placeholder-code']);
    assert.deepEqual(ruleIds('cart.jl', lines('x = 1 #= ... existing code ... =# # note')), ['placeholder-code']);
    assert.deepEqual(ruleIds('Cart.ps1', lines('$x = 1 <# note #> # ... existing code ...')), ['placeholder-code']);
    assert.deepEqual(ruleIds('Cart.ps1', lines('<# note #> <# ... existing code ... #>')), ['placeholder-code']);
    assert.deepEqual(ruleIds('cart.jl', lines('#= api_key = "YOUR_API_KEY" =# x = 1')), []);
    assert.deepEqual(ruleIds('Cart.ps1', lines('<# $apiKey = "YOUR_API_KEY" #> $x = 1')), []);
    assert.deepEqual(ruleIds('cart.jl', lines('#= note =# # YOUR_API_KEY')), []);
    assert.deepEqual(ruleIds('cart.jl', lines('#= note =# real_key = "YOUR_API_KEY"')), ['placeholder-value']);
    assert.deepEqual(ruleIds('cart.jl', lines('s = """', '#= ... existing code ... =#', '""" # ... existing code ...')), ['placeholder-code']);

    const diffFindings = checkFile({
      path: 'cart.jl',
      sourceLines: [
        { number: 1, text: '#=' },
        { number: 2, text: '... existing code ...' },
        { number: 3, text: '=# ' },
        { number: 4, text: 'real_key = "YOUR_API_KEY"' },
      ],
      lines: [
        { number: 2, text: '... existing code ...' },
        { number: 4, text: 'real_key = "YOUR_API_KEY"' },
      ],
    }, DEFAULT_RULES);
    assert.deepEqual(diffFindings.map((f) => [f.rule, f.line]), [['placeholder-code', 2], ['placeholder-value', 4]]);
  });
});

describe('Kotlin raw strings (#188)', () => {
  test('does not read a TODO() line inside a multi-line string as a stub', () => {
    assert.deepEqual(ruleIds('Cart.kt', lines('val help = """', 'TODO()', '""".trimIndent()')), []);
    assert.deepEqual(ruleIds('Cart.kt', lines('val help = """', 'TODO(\"x\")', '"""', 'val y = TODO()')).length, 1);
    assert.deepEqual(ruleIds('Cart.kt', lines('val a = """one"""', 'val b = TODO()')), ['placeholder-code']);
  });
  test('uses the lines around a change to know it sits inside a string', () => {
    const findings = checkFile({
      path: 'Cart.kt',
      sourceLines: [
        { number: 1, text: 'val help = """' },
        { number: 2, text: 'TODO()' },
        { number: 3, text: '""".trimIndent()' },
      ],
      lines: [{ number: 2, text: 'TODO()' }],
    }, DEFAULT_RULES);
    assert.deepEqual(findings, []);
  });
});

test('Java text block contents do not trigger comment rules in a diff', () => {
  const sourceLines = [
    'String example = """',
    '    // your code here',
    '    """;',
    '// your code here',
  ].map((text, index) => ({ number: index + 1, text }));
  const findings = checkFile({
    path: 'Example.java',
    sourceLines,
    lines: [sourceLines[1], sourceLines[3]],
  }, DEFAULT_RULES);
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]), [['placeholder-code', 4]]);
});

test('a PHP # comment on its own line is read like a // comment', () => {
  const rulesOf = (text) => checkFile({ path: 'user.php', lines: text.split('\n').map((line, i) => ({ number: i + 1, text: line })) },
    new Set(['restating-comment', 'debug-leftover', 'commented-out-code'])).map((f) => f.rule);
  assert.deepEqual(rulesOf('<?php\n# Get the user by id\n$user = getUserById($id);'), ['restating-comment']);
  assert.deepEqual(rulesOf('<?php\n# var_dump($user);'), rulesOf('<?php\n// var_dump($user);'));
  assert.deepEqual(rulesOf('<?php\n#[Get] // Get the user by id\n$user = getUserById($id);'), []);
});

describe('Rust strings and nested comments (#253)', () => {
  function placeholderLines(path, ...texts) {
    const fileLines = texts.map((text, index) => ({ number: index + 1, text }));
    return checkFile({ path, lines: fileLines }, new Set(['placeholder-code'])).map((finding) => finding.line);
  }

  test('a quote in a nested block comment does not open a string', () => {
    assert.deepEqual(placeholderLines('a.rs', '/* outer', '/* inner */', '5" wide', '*/', '// your code here'), [5]);
    assert.deepEqual(placeholderLines('a.rs', 'run(); /* outer /* inner */ 5" wide', '*/', '// your code here'), [3]);
    assert.deepEqual(placeholderLines('a.rs', 'run(); /* outer /* inner */ 5" wide */', '// your code here'), [2]);
  });

  test('a division at the start of a line is not a regex', () => {
    assert.deepEqual(placeholderLines('a.rs', 'let x = total', '    / parse("a/b");', '// your code here'), [3]);
  });

  test('reads a block comment on the line that opens a string', () => {
    assert.deepEqual(placeholderLines('a.rs', 'run(); /* your code here */ let s = "', 'x";', '// your code here'), [1, 3]);
    assert.deepEqual(placeholderLines('a.rs', 'let s = "/* your code here */', 'x";', '// your code here'), [3]);
  });

  test('other languages still close a block comment at the first marker', () => {
    assert.deepEqual(placeholderLines('a.go', '/* outer /* inner', '*/', 'text := `', '// your code here', '`'), []);
    assert.deepEqual(placeholderLines('a.js', 'run(); /* outer /* inner', '*/', '// your code here'), [3]);
  });
});

describe('block comments before multiline strings (#365)', () => {
  function placeholderLines(path, ...texts) {
    const fileLines = texts.map((text, index) => ({ number: index + 1, text }));
    return checkFile({ path, lines: fileLines }, new Set(['placeholder-code'])).map((finding) => finding.line);
  }

  test('tracks multiline strings opened after a closed block comment on the same line', () => {
    assert.deepEqual(placeholderLines('a.js', '/* sample */ const s = `', '// your code here', '`;', '// your code here'), [4]);
    assert.deepEqual(placeholderLines('a.go', '/* sample */ const s = `', '// your code here', '`', '// your code here'), [4]);
    assert.deepEqual(placeholderLines('a.kt', '/* sample */ val s = """', '// your code here', '"""', '// your code here'), [4]);
    assert.deepEqual(placeholderLines('a.rs', '/* sample */ let s = "', '// your code here', '";', '// your code here'), [4]);
  });

  test('reads a block comment before a multiline string opener on the same line', () => {
    assert.deepEqual(placeholderLines('a.js', 'run(); /* your code here */ const s = `', 'x`;', '// your code here'), [1, 3]);
    assert.deepEqual(placeholderLines('a.go', 'run(); /* your code here */ s := `', 'x`', '// your code here'), [1, 3]);
    assert.deepEqual(placeholderLines('a.js', 'const s = `/* your code here */', 'x`;', '// your code here'), [3]);
  });

  test('tracks a string or a block comment that opens where a longer block comment closes', () => {
    assert.deepEqual(placeholderLines('a.js', '/* sample', 'text */ const s = `', '// your code here', '`;', '// your code here'), [5]);
    assert.deepEqual(placeholderLines('a.rs', '/* sample', ' */ let s = "', '// your code here', '";', '// your code here'), [5]);
    assert.deepEqual(placeholderLines('a.js', '/* sample', ' */ run(); /* next', 'your code here', '*/', 'your code here'), [3]);
    assert.deepEqual(placeholderLines('a.js', 'const s = `${ /* sample', ' */ name}`;', '// your code here'), [3]);
  });

  test('ends a nested Kotlin or Scala comment at its own close marker', () => {
    assert.deepEqual(placeholderLines('a.kt', '/* outer /* inner */ use """ for raw */', '// your code here'), [2]);
    assert.deepEqual(placeholderLines('a.scala', '/* outer /* inner */', 'use """ for raw */', '// your code here'), [3]);
  });

  test('ends a nested Swift or Dart comment at its own close marker (#618)', () => {
    assert.deepEqual(placeholderLines('a.swift', '/* Old code /* with a note */', 'let page = """', '*/', '// your code here'), [4]);
    for (const path of ['a.swift', 'a.dart']) {
      assert.deepEqual(placeholderLines(path, '/* Old code /* with a note */', '// TODO: implement', '*/', '// your code here'), [4], path);
    }
  });

  test('does not read a backtick in the text after a JSX comment', () => {
    assert.deepEqual(placeholderLines('a.jsx', '<p>', '{/* a', 'b */} Press the ` key', '</p>', '// your code here'), [5]);
  });

  test('preserves findings for a closed block comment followed by a line comment', () => {
    assert.deepEqual(placeholderLines('a.js', '/* note */ load(); // your code here'), [1]);
  });
});

test('checks the body of broad PowerShell and Swift catches', () => {
  for (const [file, header, comment] of [
    ['a.ps1', '} catch', '# missing files are expected'],
    ['a.psm1', '} catch', '# missing files are expected'],
    ['a.swift', '} catch let error', '// already reported'],
  ]) {
    assert.ok(ruleIds(file, lines(header + ' {', '}')).includes('empty-catch'));
    assert.ok(ruleIds(file, lines(header, '{', '', '}')).includes('empty-catch'));
    assert.ok(!ruleIds(file, lines(header + ' {', comment, '}')).includes('empty-catch'));
    assert.ok(!ruleIds(file, lines(header + ' {', '  log(error)', '}')).includes('empty-catch'));
    assert.ok(!ruleIds(file, [[4, header + ' {'], [7, '}']]).includes('empty-catch'));
  }
});

test('ignores catch examples inside PowerShell and Swift multiline strings', () => {
  const fixtures = [
    ['a.ps1', "Set-Content -Path fixture -Value @'", "'@"],
    ['a.swift', 'let fixture = """', '"""'],
  ];
  for (const [file, open, close] of fixtures) {
    const fileLines = lines(open, 'catch {}', close, 'catch {}');
    const added = fileLines.map(([number, text]) => ({ number, text }));
    assert.deepEqual(checkFile({ path: file, lines: added }, new Set(['empty-catch'])).map((f) => f.line), [4]);
  }
});

describe('Markdown ignore examples (#461)', () => {
  const reply = 'Certainly! Here is the updated README:';

  test('a file or block marker in an example cannot hide later prose', () => {
    for (const path of ['README.md', 'page.mdx']) {
      for (const marker of ['file', 'start']) {
        const doc = lines('~~~html', `<!-- slop-check-ignore-${marker} -->`, '~~~', reply);
        assert.deepEqual(ruleIds(path, doc), ['chat-reply-markdown']);
      }
    }
  });

  test('an end marker in an example cannot close a real block', () => {
    const doc = lines(
      '<!-- slop-check-ignore-start -->', '```md', '<!-- slop-check-ignore-end -->', '```',
      reply, '<!-- slop-check-ignore-end -->', reply,
    );
    assert.deepEqual(ruleIds('README.md', doc), ['chat-reply-markdown']);
  });

  test('a fence mark that opens no fence leaves a real marker alone', () => {
    const block = ['<!-- slop-check-ignore-start -->', 'It is a game-changer.', '<!-- slop-check-ignore-end -->'];
    for (const before of [['> ```', '> a quote', ''], ['<!--', '```', '-->'], ['Write:', '', '    ```', ''], ['- <!--', '  ```', '  -->']]) {
      assert.deepEqual(ruleIds('README.md', lines(...before, ...block)), []);
    }
  });

  test('a fence in a list or a quote is still an example', () => {
    const marker = '<!-- slop-check-ignore-file -->';
    const list = ['- a step', '', '    ```', `    ${marker}`, '    ```', ''];
    const quote = ['> ```', `> ${marker}`, '> ```', ''];
    const tab = ['<Tab>', '    ```', `    ${marker}`, '    ```', '</Tab>'];
    for (const example of [list, quote, tab]) {
      assert.deepEqual(ruleIds('README.md', lines(...example, reply)), ['chat-reply-markdown']);
    }
  });

  test('line and next-line markers still apply inside examples', () => {
    const doc = lines('```', 'It is a game-changer.', '<!-- slop-check-ignore-next-line -->',
      'It is a game-changer.', 'It is a game-changer. <!-- slop-check-ignore -->', '```');
    assert.deepEqual(ruleIds('README.md', doc), ['buzzword']);
  });
});

describe('comments inside TOML strings and Terraform and Perl heredocs (#483)', () => {
  function findings(path, ...texts) {
    const numbered = lines(...texts).map(([number, text]) => ({ number, text }));
    return checkFile({ path, lines: numbered }, DEFAULT_RULES)
      .map((finding) => `${finding.rule}:${finding.line}`);
  }

  for (const quote of ['"""', "'''"]) {
    test(`TOML ${quote} strings`, () => {
      assert.deepEqual(findings('a.toml',
        `help = ${quote}`, '# Let me show you the options', quote, '# Let me show you the options',
      ), ['narration-comment:4']);
      assert.deepEqual(findings('a.toml',
        `help = ${quote}one line${quote} # Let me check`, '# Let me check',
      ), ['narration-comment:1', 'narration-comment:2']);
    });
  }

  test('a TOML string can end in extra quotes, and a literal string has no escapes', () => {
    assert.deepEqual(findings('a.toml', 'a = """say "hi"""" # Let me check', '# Let me check'),
      ['narration-comment:1', 'narration-comment:2']);
    assert.deepEqual(findings('a.toml', "path = '''", "C:\\''' # Let me check", '# Let me check'),
      ['narration-comment:2', 'narration-comment:3']);
    assert.deepEqual(findings('a.toml', "path = 'C:\\' # Let me check"), ['narration-comment:1']);
  });

  test('Terraform heredocs', () => {
    for (const path of ['a.tf', 'a.tfvars']) {
      assert.deepEqual(findings(path,
        'doc = <<EOT', '# Let me show you the options', 'EOT', '# Let me check',
      ), ['narration-comment:4']);
      // Terraform allows an indent before the end word, also without the `-`.
      assert.deepEqual(findings(path,
        'doc = trimspace(<<-END-DOC', '  # Let me check', '  END-DOC', ') # Let me check',
      ), ['narration-comment:4']);
      assert.deepEqual(findings(path, 'doc = <<EOT', '# Let me check', '  EOT', '# Let me check'), ['narration-comment:4']);
      assert.deepEqual(findings(path, 'a = "<<EOT"', '# Let me check'), ['narration-comment:2']);
      assert.deepEqual(findings(path, '// doc = <<EOT', '// EOT', '# Let me check'), ['narration-comment:3']);
      assert.deepEqual(findings(path, '/* doc = <<EOT */', '# Let me check'), ['narration-comment:2']);
      assert.deepEqual(findings(path, '/*', ' * doc = <<-EOT', ' */', '# Let me check'), ['narration-comment:4']);
      assert.deepEqual(findings(path, '/* why */ doc = <<EOT', '# Let me check', 'EOT', '# Let me check'), ['narration-comment:4']);
      assert.deepEqual(findings(path, 'a = f("https://example.com", <<EOT', '# Let me check', 'EOT', ')'), []);
    }
  });

  test('Perl heredocs', () => {
    for (const path of ['a.pl', 'a.pm']) {
      for (const opener of ['<<END;', '<<"END";', "<<'END';", '<< "END";']) {
        assert.deepEqual(findings(path,
          `my $s = ${opener}`, '# Let me show you the options', '  END', '# Let me check', 'END', '# Let me check',
        ), ['narration-comment:6'], opener);
      }
      assert.deepEqual(findings(path, 'print <<~END;', '  # Let me check', '  END', '# Let me check'), ['narration-comment:4']);
      assert.deepEqual(findings(path, 'print <<"THE END";', '# Let me check', 'THE END', '# Let me check'), ['narration-comment:4']);
      assert.deepEqual(findings(path, 'f(<<A, <<B);', '# Let me check', 'A', '# Let me check', 'B', '# Let me check'), ['narration-comment:6']);
    }
  });

  test('a Perl shift opens no heredoc, and a # inside code hides no later comment', () => {
    assert.deepEqual(findings('a.pl', 'my $y = $x << 2;', 'my $z = $x<<WIDTH;', '# Let me check'), ['narration-comment:3']);
    assert.deepEqual(findings('a.pl', 'my $n = $#list; # Let me check'), ['narration-comment:1']);
    assert.deepEqual(findings('a.pl', 'my $x = 1;# print <<EOT;', '# Let me check'), ['narration-comment:2']);
  });
});

test('catch-rethrow compares the whole name, with the `$` (#477)', () => {
  assert.deepEqual(ruleIds('a.js', lines('try { run(); } catch (err) { throw $err; }')), []);
  assert.deepEqual(ruleIds('a.js', lines('try { run(); } catch ($err) { throw $err; }')), ['catch-rethrow']);
  assert.deepEqual(ruleIds('a.php', lines('<?php', 'try { run(); } catch (Exception $e) { throw $e; }')), ['catch-rethrow']);
});

test('catch-rethrow leaves a catch with a comment alone, and an outer catch does not hide a rethrow (#447)', () => {
  assert.deepEqual(ruleIds('A.cs', lines('try { Run(); }', 'catch (IOException)', '{', '    // The caller retries.', '    throw;', '}')), []);
  assert.deepEqual(ruleIds('a.js', lines(
    'try {',
    '  try { run(); }',
    '  catch (e) { throw e; }',
    '} catch (err) {',
    '  report(err);',
    '}',
  )), ['catch-rethrow']);
});

describe('Groovy triple-quoted strings (#557)', () => {
  function findings(path, ...texts) {
    const numbered = lines(...texts).map(([number, text]) => ({ number, text }));
    return checkFile({ path, lines: numbered }, DEFAULT_RULES)
      .map((finding) => `${finding.rule}:${finding.line}`);
  }

  for (const path of ['build.gradle', 'page.groovy', 'Jenkinsfile']) {
    for (const quote of ['"""', "'''"]) {
      test(`ignores comment markers inside ${quote} strings in ${path}`, () => {
        assert.deepEqual(findings(path,
          `def help = ${quote}`, '// Let me add this for you', quote, 'println help',
        ), []);
        assert.deepEqual(findings(path,
          `def help = ${quote}`, '/* Let me add this for you', quote, '// Let me add this for you',
        ), ['narration-comment:4']);
      });
    }
  }

  test('a block marker inside a string does not hide later findings in a Jenkinsfile', () => {
    assert.deepEqual(findings('Jenkinsfile',
      'node {', "  writeFile file: '.gitignore', text: '''", '/*.log', '/build', "'''",
      '  // Let me add this for you', '  try { deploy() } catch (e) {}', '}',
    ), ['narration-comment:6', 'empty-catch:7']);
  });

  test('a backslash escapes the next character in both kinds of triple quotes', () => {
    for (const [quote, escaped] of [['"""', '\\"""'], ["'''", "\\'''"]]) {
      assert.deepEqual(findings('page.groovy',
        `def help = ${quote}`, `Include ${escaped}`, '// Let me add this for you', quote,
        '// Let me add this for you',
      ), ['narration-comment:5'], quote);
    }
  });

  test('an unchanged triple-quoted opener is tracked from sourceLines', () => {
    const sourceLines = [
      'node {', "  writeFile file: '.gitignore', text: '''", '/*.log', "'''",
      '  // Let me add this for you', '}',
    ].map((text, index) => ({ number: index + 1, text }));
    const onLine = (number) => checkFile({
      path: 'Jenkinsfile',
      sourceLines,
      lines: [sourceLines[number - 1]],
    }, DEFAULT_RULES).map(({ rule, line }) => `${rule}:${line}`);
    assert.deepEqual(onLine(3), []);
    assert.deepEqual(onLine(5), ['narration-comment:5']);
  });
});

describe('Lua long bracket strings (#617)', () => {
  const findingsAt = (path, texts) =>
    checkFile({ path, lines: texts.map((text, index) => ({ number: index + 1, text })) }, DEFAULT_RULES)
      .map(({ rule, line }) => `${rule}:${line}`);

  test('ignores -- lines inside [[ ... ]] and reports comments after closing brackets', () => {
    assert.deepEqual(
      findingsAt('help.lua', ['local help = [[', '-- Let me add this for you', ']]', 'print(help)']),
      []
    );
    assert.deepEqual(
      findingsAt('after.lua', ['local help = [[', '-- Let me add this for you', ']]', '-- Let me add this for you']),
      ['narration-comment:4']
    );
  });

  test('matches equal-sign count for [==[ ... ]==] and treats backslashes as plain text', () => {
    assert.deepEqual(
      findingsAt('page.lua', ['local page = [==[', 'path = "a\\]]', '-- Let me add this for you', ']==]']),
      []
    );
    assert.deepEqual(
      findingsAt('page-after.lua', ['local page = [==[', '-- Let me add this for you', ']==]', '-- Let me add this for you']),
      ['narration-comment:4']
    );
  });

  test('a [[ inside a --[==[ comment opens no string', () => {
    const comment = ['--[==[ a note', 'open it with [[', '-- Let me add this for you', ']==]'];
    const code = ['local s = [[', '-- Let me add this for you', ']]', '-- Let me add this for you'];
    assert.deepEqual(findingsAt('note.lua', [...comment, ...code]), ['narration-comment:3', 'narration-comment:8']);
    assert.deepEqual(
      findingsAt('same-line.lua', ['--[==[ a', '[[ ]==] local s = [[', '-- Let me add this for you', ']]', '-- Let me add this for you']),
      ['narration-comment:5']
    );
  });

  test('keeps --[[ as a comment opener and does not let inline [[text]] hide lines below', () => {
    assert.deepEqual(
      findingsAt('comment.lua', ['--[[ note', '-- Let me add this for you']),
      ['narration-comment:2']
    );
    assert.deepEqual(
      findingsAt('inline.lua', ['local s = [[text]]', '-- Let me add this for you']),
      ['narration-comment:2']
    );
  });
});

describe('commented-out-code (#24)', () => {
  const rows = (path, ...texts) => checkFile(
    { path, lines: texts.map((text, index) => ({ number: index + 1, text })) },
    new Set(['commented-out-code']),
  ).map((finding) => finding.line);

  test('flags the first line of a block of code in each language', () => {
    const blocks = {
      'a.js': ['// const user = await db.users.find(id);', '// if (!user) return null;'],
      'b.js': ['// if (options.force) {', '//   remove(path)', '// } else {', '//   keep(path)', '// }'],
      'c.js': ['/*', 'const total = sum(items);', 'report(total);', '*/'],
      'a.ts': ['// const seen: Set<string> = new Set();', '// seen.add(name);'],
      'a.py': ['# for name in names:', '#     setattr(self, name, getattr(func, name))'],
      'b.py': ['# data = reader.read()', '# result = json.loads(data)'],
      'a.go': ['// if verbose {', '// \tlog.Printf("%v", err)', '// }'],
      'a.rs': ['// let mut map = HashMap::new();', '// map.insert(key, value);'],
      'A.java': ['// List<String> names = new ArrayList<>();', '// names.add(name);'],
      'a.kt': ['// val user = repo.find(id)', '// user.save()'],
      'a.swift': ['// let view = makeView()', '// view.show()'],
      'a.dart': ['// final user = await load(id);', '// setState(user);'],
      'a.cpp': ['// std::vector<int>* items = &state->items;', '// items->push_back(1);'],
      'a.cs': ['// var user = await repo.Find(id);', '// user.Save();'],
      'a.php': ['// $user = $repo->find($id);', '// $user->save();'],
    };
    for (const [path, block] of Object.entries(blocks)) {
      const found = rows(path, 'start();', ...block, 'run();');
      assert.deepEqual(found, [2], path);
    }
  });

  test('counts a block with blank lines once', () => {
    assert.deepEqual(rows('a.js', '// test("a", () => {', '//   run(1);', '', '//   run(2);', '//   stop(2);', '// });'), [1]);
    assert.deepEqual(rows('a.js', '// run(1);', '// stop(1);', 'go();', '// run(2);', '// stop(2);'), [1, 4]);
    // The first block is one line, or prose, so it has no finding of its own.
    assert.deepEqual(rows('a.js', '// run(1);', '', '// run(2);', '// stop(2);'), [3]);
    assert.deepEqual(rows('a.js', '// The colors are red, green,', '', '// run(2);', '// stop(2);'), [3]);
  });

  test('leaves other comments alone', () => {
    const clean = {
      'one line': ['// const user = find(id);', 'const user = get(id);'],
      'an example with a sentence': ['// The caller can stop the timer:', '//   const stop = start();', '//   stop();'],
      'a sentence below the code': ['// const stop = start();', '// stop();', '// Both calls are safe to repeat.'],
      'a licence': ['// Copyright (c) 2026 The Authors (see AUTHORS).', '// Use of this source code is governed by a licence;', '// see the LICENSE file (MIT).'],
      'a doc comment': ['/**', ' * run(first);', ' * stop(first);', ' */'],
      'an example block': ['/**', ' * @example', ' * const a = run();', ' * a.stop();', ' */'],
      'argument names': ['  /*width=*/get(1),', '  /*height=*/get(2));'],
      'links to issues': ['// TODO(https://example.com/1)', '// TODO(https://example.com/2)'],
      'a signature': ['// add(name, ..., value)', '// add(option, option, ..., value)'],
      'math': ['// Division: q = sign(y) * floor(x / abs(y))', '// result = x - q * y    where  0 <= result < abs(y)'],
      'lint directives': ['// eslint-disable-next-line no-console', '// @ts-expect-error (old types)'],
      'a list': ['// - run the build', '// - copy the files (all of them)'],
      'a label': ['// for example:', '// run(first);', '// stop(first);'],
      'a sentence that ends in a comma': ['// To reset the cache after a deploy,', '// cache.clear();', '// cache.warm();'],
      'a question': ['// ? why does this need both', '// open();', '// close();'],
      'a sentence that ends in a semicolon': ['// return the cached value when fresh;', '// throw away the stale one;'],
      directives: ['//@check(first, second)', '//@check(first, third)'],
      'arrows between calls': ['// load(a) --> save(b)', '// save(b) --> done(c)'],
      'cost notes': ['// O(n) time (amortized)', '// O(1) space (worst case)'],
      'a sentence far below': [...Array(30).fill('// run(first);'), '// is what you would write in the old API'],
    };
    for (const [name, block] of Object.entries(clean)) {
      assert.deepEqual(rows('a.js', ...block), [], name);
    }
    assert.deepEqual(rows('settings.py', '# DEBUG = True', '# CACHE_SECONDS = 60', "# HOST = 'localhost'"), []);
    assert.deepEqual(rows('settings.py', '# CACHE_URL = env("CACHE_URL")', '# STATIC_ROOT = join(BASE, "static")'), []);
    assert.deepEqual(rows('a.py', '# f(x) = max(0, x)', '# g(x) = tanh(x)'), []);
    assert.deepEqual(rows('a.py', '# if you need a longer timeout:', '# client.connect(timeout=5)', '# client.run()'), []);
    assert.deepEqual(rows('a.cpp', '// except that no value is valid, we would:', '// assert(this == that);', '// stop();'), []);
    assert.deepEqual(rows('a.py', 'def run():', '    """', '    run(first)', '    stop(first)', '    """'), []);
    assert.deepEqual(rows('a.rs', '/// run(first);', '/// stop(first);'), []);
    assert.deepEqual(rows('a.php', '# fe_sq(t1, t0);', '# fe_mul(t1, z, t1);', '$t1 = self::sq($t0);'), []);
    assert.deepEqual(rows('a.yml', '# run(first);', '# stop(first);'), []);
    assert.deepEqual(rows('examples/a.js', '// run(first);', '// stop(first);'), []);
  });

  test('reads the unchanged lines around an added comment', () => {
    const rowsOfChange = (texts, added) => {
      const file = texts.map((text, index) => ({ number: index + 1, text }));
      const lines = file.filter((line) => added.includes(line.number));
      return checkFile({ path: 'a.js', lines, markerLines: file, sourceLines: file }, new Set(['commented-out-code'])).map((finding) => finding.line);
    };
    assert.deepEqual(rowsOfChange(['// The caller can stop the timer:', '// const stop = start();', '// stop();'], [2, 3]), []);
    const calls = ['// a();', '// b();', '// c();', '// d();', '// e();'];
    assert.deepEqual(rowsOfChange(calls, [3, 4]), [3]);
    assert.deepEqual(rowsOfChange(calls, [1, 2, 4, 5]), [1]);
    // Old dead code above a blank line has no finding, so the new block gets one.
    const blocks = ['// a();', '// b();', '', '// c();', '// d();'];
    assert.deepEqual(rowsOfChange(blocks, [4, 5]), [4]);
    assert.deepEqual(rowsOfChange(blocks, [1, 2, 4, 5]), [1]);
  });
});

describe('multi-line strings in Dart, C++, PHP, Elixir and Zig (#253)', () => {
  const S = '// Let me add this for you';
  const H = '# Let me add this for you';
  const numbered = (texts) => texts.map((text, index) => ({ number: index + 1, text }));
  const found = (path, texts) => checkFile({ path, lines: numbered(texts) }, DEFAULT_RULES)
    .map(({ rule, line }) => `${rule}:${line}`);
  const narration = (...numbers) => numbers.map((number) => `narration-comment:${number}`);

  test('Dart triple quotes, plain and raw', () => {
    for (const quote of ["'''", '"""']) {
      assert.deepEqual(found('a.dart', [`var s = ${quote}`, S, `\\${quote}`, S, `${quote};`, S]), narration(6), quote);
      assert.deepEqual(found('a.dart', [`var s = r${quote}`, S, `\\${quote}; ${S}`, S]), narration(3, 4), quote);
    }
  });

  test('a Dart delimiter in a comment or in another string opens nothing', () => {
    assert.deepEqual(found('a.dart', [
      "var a = '''x'''; // it's '''", S, "/* ''' /* nested */ ''' */", "var b = \"'''\" + '\\'';",
      "var c = r'\\'; var d = '${m[\"'''\"]}';", S, "var s = '''", S, "''';",
    ]), narration(2, 6));
  });

  test('a Dart string inside ${...} does not end the string around it', () => {
    assert.deepEqual(found('a.dart', [
      "var s = '''", S, "${a ? '''", S, "  // no side''' : '''", S, "'''}", S, "${f({'k': \"'''\"})}", S, "''';", S,
    ]), narration(12));
  });

  test('C++ raw strings, with and without a word or a prefix', () => {
    for (const prefix of ['R', 'u8R', 'uR', 'UR', 'LR']) {
      assert.deepEqual(found('a.cpp', [`auto s = ${prefix}"sql(`, S, ')"', S, `)sql"; ${S}`, S]), narration(5, 6), prefix);
    }
    assert.deepEqual(found('a.h', ['auto s = R"(', S, ')";', S]), narration(4));
  });

  test('C++ comments, strings, char literals and names ending in R open no raw string', () => {
    assert.deepEqual(found('a.cpp', [
      'auto a = R"(x)"; // R"(', S, '/* R"( */', 'auto b = "R\\"(" + FOOR"(";', "char c = '\"'; int n = 1'000'0;", S,
      'auto s = R"(', S, ')";',
    ]), narration(2, 6));
  });

  test('C has no raw strings', () => {
    assert.deepEqual(found('a.c', ['char *s = R"(', S]), narration(2));
    assert.deepEqual(found('a.cc', ['auto s = R"(', S]), []);
  });

  test('PHP heredocs and nowdocs, with an indented closing word', () => {
    for (const opener of ['<<<TEXT', '<<<"TEXT"', "<<<'TEXT'", '<<< TEXT']) {
      assert.deepEqual(found('a.php', ['<?php', `$s = ${opener}`, S, H, 'TEXT_2;', '    TEXT;', S]), narration(7), opener);
    }
    for (const closer of ['TEXT, 1);', 'TEXT);', 'TEXT . "a";']) {
      assert.deepEqual(found('a.php', ['<?php', 'f(<<<TEXT', S, `${closer} ${S}`]), narration(4), closer);
    }
  });

  test('a PHP opener in a comment, a string or the page opens nothing', () => {
    assert.deepEqual(found('a.php', [
      '<p>don\'t <<<TEXT', '<?php', '// <<<TEXT', '# <<<TEXT', '/* <<<TEXT', '*/', "$a = 'x", '<<<TEXT', "';",
      '<<<<<<< HEAD', S, '?>', '<<<TEXT', '<?php', S, '$s = <<<TEXT', S, 'TEXT;',
    ]).filter((finding) => finding.startsWith('narration')), narration(11, 15));
  });

  test('Elixir heredocs, also after a sigil and in @moduledoc', () => {
    for (const opener of ['s = """', "s = '''", 's = ~S"""', '@moduledoc """', '@doc ~H"""']) {
      const closer = opener.slice(-3);
      assert.deepEqual(found('a.ex', [opener, H, `  a ${closer} b`, H, `  ${closer}`, H]), narration(6), opener);
    }
  });

  test('an Elixir delimiter in a comment, a string, a sigil or a character opens nothing', () => {
    assert.deepEqual(found('a.exs', [
      '# """', 'a = "\\"""', 'b = ~r/"""/', 'c = ?"', 'd = [?\\", ~w(a #{x})]', 'e = """ <> "x"', H,
      'f = "#{g("y")} z"', 'h = """', '"', H, '"""', H,
    ]), narration(7, 13));
  });

  test('an Elixir quote in a sigil that runs over lines does not flip the heredocs below it', () => {
    assert.deepEqual(found('a.ex', ['@msg ~s(', "  don't", ')', '@doc """', "it's fine", H, '"""', H]), narration(8));
  });

  test('an Elixir sigil between braces ends at its brace', () => {
    assert.deepEqual(found('a.ex', ['f(~r{x}, """', H, '"""', H]), narration(4));
  });

  test('a delimiter or a comment sign in a comment or a string does not hide an opener', () => {
    const cases = [
      ['a.dart', 'var x = 1; // \'\'\'', 'var s = \'\'\'', S, '\'\'\';'],
      ['a.dart', 'var x = 1; /* \'\'\' */', 'var s = \'\'\'', S, '\'\'\';'],
      ['a.cpp', 'char c = \'"\'; auto s = R"(', S, ')";'],
      ['a.cpp', 'auto u = "http://x"; auto s = R"(', S, ')";'],
      ['a.ex', 'x = [?", """', H, '"""'],
      ['a.ex', 'f(~r/#/, """', H, '"""'],
    ];
    for (const [path, ...texts] of cases) {
      assert.deepEqual(found(path, texts), [], `${path}: ${texts[0]}`);
    }
  });

  test('a Zig line that starts with two backslashes is string text', () => {
    assert.deepEqual(found('a.zig', [
      'const s =', `    \\\\${S}`, `    \\\\ a "quote`, `    \\\\ ${S}`, ';', S,
      "const c = '\\\\'; const d = \"\\\\\\\\\"; " + S,
    ]).filter((finding) => finding.startsWith('narration')), narration(6, 7));
  });

  test('code rules skip the lines of a string', () => {
    const cases = [
      ['a.dart', "var s = '''", '// } catch (e) {}', "print('here');", "''';"],
      ['a.cpp', 'auto s = R"(', '// } catch (...) {}', 'std::cout << "here";', ')";'],
      ['a.php', '<?php', '$s = <<<T', '# var_dump($x);', '// } catch (Exception $e) {}', 'T;'],
      ['a.ex', 's = """', '# IO.inspect(x)', 'IO.puts("here")', '"""'],
      ['a.zig', 'const s =', '    \\\\// std.debug.print("here", .{});', '    \\\\} catch {};', ';'],
      ['b.dart', "var s = '''", '// } catch (e) { throw e; }', "''';"],
      ['b.cpp', 'auto s = R"(', '// } catch (e) { throw e; }', ')";'],
    ];
    for (const [path, ...texts] of cases) {
      assert.deepEqual(found(path, texts), [], path);
    }
  });

  test('a plain PHP or Elixir string that runs over lines hides nothing below it', () => {
    assert.deepEqual(found('a.php', [
      '<?php', "$a = 'x", '/*', "';", '$s = <<<T', S, 'T;',
    ]), []);
    assert.deepEqual(found('a.ex', ['a = "x', '""', 'y"', 's = """', H, '"""', H]), narration(7));
  });

  test('a string that never closes hides only the lines below it, up to a gap', () => {
    const lines = [[1, "var s = '''"], [2, S], [9, S]].map(([number, text]) => ({ number, text }));
    assert.deepEqual(checkFile({ path: 'a.dart', lines }, DEFAULT_RULES).map(({ line }) => line), [9]);
  });

  const whole = [
    ['a.dart', ["var s = '''", S, `'''; ${S}`, S]],
    ['a.cpp', ['auto s = R"(', S, `)"; ${S}`, S]],
    ['a.php', ['<?php', '$s = <<<T', S, `T; ${S}`, S]],
    ['a.ex', ['s = """', H, `""" ${H}`, H]],
  ];

  test('a hunk that starts inside a string reads the lines above it', () => {
    for (const [path, texts] of whole) {
      const sourceLines = numbered(texts);
      const result = checkFile({ path, sourceLines, lines: sourceLines.slice(-3) }, DEFAULT_RULES);
      const last = texts.length;
      assert.deepEqual(result.map(({ rule, line }) => `${rule}:${line}`), narration(last - 1, last), path);
    }
  });

  test('a long line with many openers stays fast', () => {
    const openers = {
      'a.dart': ["'''", "'${", "x ''' ''' "],
      'a.cpp': ['R"(', 'R"x()x" ', "'"],
      'a.php': ['<<<', "'x' ", '<<<A '],
      'a.ex': ['"""', '~r/', '"#{'],
      'a.zig': ['\\\\', '"a" ', "'"],
    };
    for (const [path, pieces] of Object.entries(openers)) {
      for (const piece of pieces) {
        const text = piece.repeat(Math.ceil(60000 / piece.length));
        const start = performance.now();
        readStringBlocks(numbered(path === 'a.php' ? ['<?php', text] : [text]), path.split('.')[1]);
        const time = performance.now() - start;
        assert.ok(time < 100, `${path} ${piece}: ${time} ms`);
      }
    }
  });
});

describe('type-escape multiline template literals', () => {
  test('ignores any in template text while still flagging real escapes inside interpolations (#639)', () => {
    assert.ok(!ruleIds('a.ts', lines(
      'const help = `',
      '  status: any',
      '`;',
    )).includes('type-escape'));

    assert.ok(ruleIds('a.ts', lines(
      'const msg = `',
      '  value: ${x as any}',
      '`;',
    )).includes('type-escape'));
  });
});

test('empty-catch recognizes broad names in Python exception tuples', () => {
  const flags = (...body) => ruleIds('a.py', lines(...body)).includes('empty-catch');
  assert.ok(flags('except (KeyError, Exception): pass'));
  assert.ok(flags('except (BaseException, pkg.Error) as err:', '    pass'));
  assert.ok(flags('except (Exception,): pass'));
  assert.ok(!flags('except (KeyError, ValueError): pass'));
  assert.ok(!flags('except (MyException, pkg.Exception): pass'));
  assert.ok(!flags('except (KeyError, Exception):', '    raise'));
});
