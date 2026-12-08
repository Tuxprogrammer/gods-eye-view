// Keeps this fork's own modules listed in scripts/package-boundaries.local.json,
// the fork's additions to upstream's scripts/package-boundaries.json (which
// stays upstream's, byte for byte). `npm run check:boundaries -- --local`
// reads both.
//
//   node scripts/fork-boundaries.mjs           add any missing entries
//   node scripts/fork-boundaries.mjs --check   exit 1 if any are missing
//
// Upstream modules import the fork's through one-line hooks, so every package
// that owns an upstream importer must also own the fork module it imports. A
// package upstream adds later (say, one more that uses src/i18n/index.js)
// fails the boundary check until the fork module is listed there too; this
// script lists it in the local file.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIN_FILE = path.join(ROOT, 'scripts/package-boundaries.json');
const LOCAL_FILE = path.join(ROOT, 'scripts/package-boundaries.local.json');

/** Fork module → the upstream (or fork) modules that import it. */
export const FORK_IMPORTERS = Object.freeze({
  'src/ui/forkRowControls.js': ['src/ui/layerPanel.js'],
  'src/ui/forkKit.js': [
    'src/ui/mobile/chrome.js',
    'src/ui/mobile/modals-keys.js',
    'src/ui/mobile/cockpit-drawer.js',
    'src/ui/mobile/sheet.js',
    'src/layers/propagation/stationInteraction.js',
  ],
  'src/ui/layerPanel/ForkRowControls.vue': ['src/ui/layerPanel/LayerRows.vue'],
  // ForkRowControls.vue's own upstream imports, so a package that gains it
  // owns them too.
  ...Object.fromEntries(
    [
      'src/ui/kit/UiCheckbox.vue',
      'src/ui/kit/UiSelect.js',
      'src/ui/kit/UiSlider.js',
      'src/ui/kit/UiSwitch.vue',
      'src/ui/rail/fieldValue.js',
    ].map((module) => [module, ['src/ui/layerPanel/ForkRowControls.vue']]),
  ),
  // The fork's OpenAI-compatible gateway base URL.
  'server/providers/openai/base-url.js': [
    'server/providers/openai/realtime.js',
    'server/providers/openai/hud-summary.js',
    'server/providers/openai/chat.js',
  ],
  'src/fork/manifest.js': [
    'src/app/sourceComposition.js',
    'src/ui/layerNames.js',
    'src/voice/layerManifest.js',
    'src/data/dataCredits.js',
  ],
  'src/fork/mapStacks.js': [
    'src/voice/actionSchemas.js',
    'src/voice/gevActions.js',
    'src/mapStackChips.js',
    'src/hudTelemetry.js',
    'src/view/index.js',
  ],
  'src/app/layers/fork.js': ['src/app/constructCatalog.js'],
  'src/standalone/forkLayerSources.js': ['src/standalone/layerSources.js'],
  'src/i18n/fork/catalogs.json': ['src/i18n/index.js'],
  'src/ui/forkMobileShell.js': ['src/ui/applicationShell.js'],
  'src/ui/mobileMode.js': ['src/ui/forkMobileShell.js'],
  'src/app/mobileViewerTuning.js': ['src/app/scene.js'],
  'src/fork/startupFlight.js': ['src/app/controls.js'],
  'src/maps/openFreeMapRaster.js': ['src/maps/globeEngine.js'],
  // The manifest's only import.
  'src/i18n/marker.js': ['src/fork/manifest.js'],
});

/** Every [package, anchor, module] entry the boundaries file lacks. */
export function missingForkEntries(groups) {
  const missing = [];
  for (const [name, group] of Object.entries(groups)) {
    const modules = group.modules || [];
    for (const [module, importers] of Object.entries(FORK_IMPORTERS)) {
      const anchor = importers.find((importer) => modules.includes(importer));
      if (anchor && !modules.includes(module))
        missing.push([name, anchor, module]);
    }
  }
  return missing;
}

/**
 * Upstream's groups with the fork's local additions appended, as
 * `check-package-boundaries.mjs --local` reads them.
 * @param {Record<string, {modules?: string[], external?: string[]}>} main
 * @param {Record<string, {modules?: string[], external?: string[]}>} local
 */
export function withLocalBoundaries(main, local) {
  const groups = structuredClone(main);
  for (const [name, additions] of Object.entries(local)) {
    if (!Object.hasOwn(groups, name))
      throw new Error(
        `scripts/package-boundaries.local.json names group "${name}", which upstream's scripts/package-boundaries.json no longer has: move its entries to the group that replaced it`,
      );
    for (const [key, values] of Object.entries(additions))
      groups[name][key] = [...(groups[name][key] || []), ...values];
  }
  return groups;
}

/** Print a string list as Prettier does: one line when it fits in 80 columns. */
function printList(indent, key, values) {
  const items = values.map((value) => JSON.stringify(value));
  const oneLine = `${indent}"${key}": [${items.join(', ')}]`;
  if (oneLine.length + 1 <= 80) return [oneLine];
  return [
    `${indent}"${key}": [`,
    ...items.map(
      (item, i) => `${indent}  ${item}${i < items.length - 1 ? ',' : ''}`,
    ),
    `${indent}]`,
  ];
}

/** The local file's text, formatted as Prettier formats it. */
export function printLocalBoundaries(local) {
  const groups = Object.entries(local).map(([name, additions]) => {
    const keys = Object.entries(additions).map(([key, values], i, all) => {
      const lines = printList('    ', key, values);
      if (i < all.length - 1) lines[lines.length - 1] += ',';
      return lines.join('\n');
    });
    return `  ${JSON.stringify(name)}: {\n${keys.join('\n')}\n  }`;
  });
  return `{\n${groups.join(',\n')}\n}\n`;
}

function main(args) {
  const upstream = JSON.parse(readFileSync(MAIN_FILE, 'utf8'));
  const local = JSON.parse(readFileSync(LOCAL_FILE, 'utf8'));
  const changed = [];
  // Repeat: an added module's own imports may need owning in turn.
  for (;;) {
    const missing = missingForkEntries(withLocalBoundaries(upstream, local));
    if (!missing.length) break;
    for (const [name, , module] of missing) {
      local[name] ??= {};
      local[name].modules = [...(local[name].modules || []), module];
      changed.push(`added ${name}: ${module}`);
    }
  }
  if (!changed.length) {
    console.log('Fork modules are listed in every package that imports them.');
    return 0;
  }
  if (args.includes('--check')) {
    console.log(
      'Fork boundary entries need fixing (node scripts/fork-boundaries.mjs):',
    );
    for (const entry of changed) console.log(`  ${entry}`);
    return 1;
  }
  writeFileSync(LOCAL_FILE, printLocalBoundaries(local));
  for (const entry of changed) console.log(entry);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
