// The fork's basemaps are flat map tiles: the HUD telemetry names them so,
// as it names OSM, not as 3D tiles.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatChannelCode,
  formatPassiveBasemapCode,
} from '../hudTelemetry.js';
import { FORK_MAP_STACK_IDS } from './mapStacks.js';

test('the fork basemaps read as map tiles in the HUD telemetry', () => {
  for (const id of FORK_MAP_STACK_IDS) {
    assert.equal(
      formatChannelCode('normal', id),
      formatChannelCode('normal', 'osm'),
      id,
    );
    assert.equal(
      formatPassiveBasemapCode('normal', id),
      formatPassiveBasemapCode('normal', 'osm'),
      id,
    );
  }
  assert.equal(formatChannelCode('normal', 'osm'), 'EO-MAP');
  assert.equal(formatChannelCode('normal', 'photoreal'), 'EO-3D');
});
