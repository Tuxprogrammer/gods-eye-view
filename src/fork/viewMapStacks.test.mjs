// The fork's basemaps are view maps too: a link, an embed or an MCP view tool
// may name one. The share codec's list stays upstream's (VIEW_MAPS).
import test from 'node:test';
import assert from 'node:assert/strict';
import { VIEW_MAPS, createView, viewFromParams } from '../view/index.js';
import { FORK_MAP_STACK_IDS } from './mapStacks.js';

test('a view accepts each fork basemap', () => {
  for (const id of FORK_MAP_STACK_IDS) {
    assert.equal(createView({ camera: { lat: 1, lon: 2 }, map: id }).map, id);
    const params = new URLSearchParams({ lat: '1', lon: '2', map: id });
    assert.equal(viewFromParams(params).map, id, id);
  }
});

test('views still reject unknown maps, and VIEW_MAPS stays upstream-only', () => {
  assert.throws(
    () => createView({ camera: { lat: 1, lon: 2 }, map: 'no-such-map' }),
    TypeError,
  );
  const params = new URLSearchParams({
    lat: '1',
    lon: '2',
    map: 'no-such-map',
  });
  assert.equal(viewFromParams(params).map, null);
  for (const id of FORK_MAP_STACK_IDS) assert.ok(!VIEW_MAPS.includes(id), id);
});
