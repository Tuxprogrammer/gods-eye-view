// scripts/fork-boundaries.mjs keeps the fork's hooked-in modules listed in
// every package that owns their upstream importer, in the fork's local
// additions (scripts/package-boundaries.local.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FORK_IMPORTERS,
  missingForkEntries,
  printLocalBoundaries,
  withLocalBoundaries,
} from '../../scripts/fork-boundaries.mjs';

const readJson = (file) =>
  JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'));

test('every package that owns an upstream hook owns the fork module it imports', () => {
  const groups = withLocalBoundaries(
    readJson('scripts/package-boundaries.json'),
    readJson('scripts/package-boundaries.local.json'),
  );
  assert.deepEqual(missingForkEntries(groups), []);
});

test('the local file only adds to upstream groups and lists nothing twice', () => {
  const upstream = readJson('scripts/package-boundaries.json');
  const local = readJson('scripts/package-boundaries.local.json');
  for (const [name, additions] of Object.entries(local)) {
    assert.ok(Object.hasOwn(upstream, name), `unknown group ${name}`);
    for (const [key, values] of Object.entries(additions)) {
      assert.ok(['modules', 'external'].includes(key), `${name}.${key}`);
      const listed = upstream[name][key] || [];
      for (const value of values)
        assert.ok(!listed.includes(value), `${name}: ${value} is upstream's`);
      assert.equal(new Set(values).size, values.length, `${name}.${key}`);
    }
  }
});

test('the script writes the local file as Prettier prints it', () => {
  const text = readFileSync(
    new URL('../../scripts/package-boundaries.local.json', import.meta.url),
    'utf8',
  );
  assert.equal(printLocalBoundaries(JSON.parse(text)), text);
});

test('local additions append to a copy of the upstream groups', () => {
  const upstream = { a: { modules: ['x.js'], external: ['vue'] } };
  const merged = withLocalBoundaries(upstream, {
    a: { modules: ['fork.js'], external: ['pinia'] },
  });
  assert.deepEqual(merged.a, {
    modules: ['x.js', 'fork.js'],
    external: ['vue', 'pinia'],
  });
  assert.deepEqual(upstream.a.modules, ['x.js']);
});

test('a new upstream package that owns a hook is reported with its anchor', () => {
  const groups = {
    'new-upstream-panel': {
      modules: ['src/ui/newPanel.js', 'src/i18n/index.js'],
    },
    unrelated: { modules: ['src/ui/other.js'] },
  };
  assert.deepEqual(missingForkEntries(groups), [
    ['new-upstream-panel', 'src/i18n/index.js', 'src/i18n/fork/catalogs.json'],
  ]);
});

test('every fork module and importer exists', () => {
  for (const [module, importers] of Object.entries(FORK_IMPORTERS))
    for (const file of [module, ...importers])
      assert.doesNotThrow(
        () => readFileSync(new URL(`../../${file}`, import.meta.url)),
        file,
      );
});

test('a local group upstream no longer has is named, not a TypeError', () => {
  assert.throws(
    () =>
      withLocalBoundaries(
        { a: { modules: [] } },
        { gone: { modules: ['x.js'] } },
      ),
    /names group "gone"/,
  );
});
