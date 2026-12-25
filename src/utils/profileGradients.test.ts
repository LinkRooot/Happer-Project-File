import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSmoothCssGradient,
  deserializeGradientStopsSpec,
  GRADIENT_DIRECTIONS,
  normalizeHexColor,
  PROFILE_GRADIENT_PRESETS,
  resolveProfileGradientContrast,
  resolveUserGradientState,
  serializeGradientStopsSpec,
} from './profileGradients';

test('all 16 curated presets and all 5 gradient directions exist and produce valid smooth CSS', () => {
  assert.ok(PROFILE_GRADIENT_PRESETS.length >= 15);
  const labels = PROFILE_GRADIENT_PRESETS.map((p) => p.label);
  const expectedLabels = [
    'Happer Yellow',
    'Blue → White',
    'Purple → Pink',
    'Gold → Yellow',
    'Black → Dark Grey',
    'Red → Orange',
    'Cyan → Blue',
    'Pink → Purple',
    'Green → Turquoise',
    'Sunset Gradient',
    'Ocean Gradient',
    'Midnight Gradient',
    'Aurora Gradient',
    'Pastel Gradient',
    'Royal Gradient',
  ];
  for (const reqLabel of expectedLabels) {
    assert.ok(labels.includes(reqLabel), `Missing preset: ${reqLabel}`);
  }

  assert.equal(GRADIENT_DIRECTIONS.length, 5);
  for (const preset of PROFILE_GRADIENT_PRESETS) {
    for (const dir of GRADIENT_DIRECTIONS) {
      const css = buildSmoothCssGradient(dir.value, preset.stops);
      assert.ok(css.startsWith(`linear-gradient(${dir.value}, `));
      assert.ok(css.length <= 512, `CSS exceeded 512 chars for ${preset.id}`);
    }
  }
});

test('normalizeHexColor validates and normalizes 3-digit and 6-digit hex inputs', () => {
  assert.equal(normalizeHexColor('#1d4ed8'), '#1D4ED8');
  assert.equal(normalizeHexColor('f97316'), '#F97316');
  assert.equal(normalizeHexColor('#fff'), '#FFFFFF');
  assert.equal(normalizeHexColor('#09a'), '#0099AA');
  assert.equal(normalizeHexColor('invalid'), null);
  assert.equal(normalizeHexColor('#12345'), null);
});

test('buildSmoothCssGradient sorts stops and inserts OKLab anti-banding midpoint stops', () => {
  const css = buildSmoothCssGradient('to right', [
    { color: '#FFFFFF', position: 100 },
    { color: '#1D4ED8', position: 0 },
  ]);
  assert.ok(css.startsWith('linear-gradient(to right, #1D4ED8 0%, '));
  assert.ok(css.includes('50%'), 'Expected interpolated midpoint stop at 50%');
  assert.ok(css.endsWith('#FFFFFF 100%)'));
});

test('Firestore stop spec serialization round-trips and matches firestore.rules regex', () => {
  const firestoreRegex = /^(#[0-9A-Fa-f]{6}@[0-9]{1,3}(\|#[0-9A-Fa-f]{6}@[0-9]{1,3}){1,7})?$/;
  const stops = [
    { color: '#0F172A', position: 0 },
    { color: '#7C3AED', position: 46 },
    { color: '#F472B6', position: 100 },
  ];
  const encoded = serializeGradientStopsSpec(stops);
  assert.equal(encoded, '#0F172A@0|#7C3AED@46|#F472B6@100');
  assert.ok(firestoreRegex.test(encoded));
  assert.ok(firestoreRegex.test(''));
  assert.equal(firestoreRegex.test('{"json":true}'), false);

  const decoded = deserializeGradientStopsSpec(encoded);
  assert.deepEqual(decoded, stops);
});

test('resolveProfileGradientContrast selects dark-ink on luminous lower stops and light-ink on dark stops', () => {
  const blueWhite = PROFILE_GRADIENT_PRESETS.find((p) => p.id === 'blue-white')!;
  const bwBottom = resolveProfileGradientContrast(blueWhite.stops, 'to bottom');
  assert.equal(bwBottom.isLight, true);
  assert.equal(bwBottom.primaryTextColor, '#0F172A');

  const pastel = PROFILE_GRADIENT_PRESETS.find((p) => p.id === 'pastel')!;
  const pastelContrast = resolveProfileGradientContrast(pastel.stops, '135deg');
  assert.equal(pastelContrast.isLight, true);
  assert.equal(pastelContrast.primaryTextColor, '#0F172A');

  const midnight = PROFILE_GRADIENT_PRESETS.find((p) => p.id === 'midnight')!;
  const midContrast = resolveProfileGradientContrast(midnight.stops, 'to bottom');
  assert.equal(midContrast.isLight, false);
  assert.equal(midContrast.primaryTextColor, '#FFFFFF');

  const blackGrey = PROFILE_GRADIENT_PRESETS.find((p) => p.id === 'black-dark-grey')!;
  const bgContrast = resolveProfileGradientContrast(blackGrey.stops, 'to bottom');
  assert.equal(bgContrast.isLight, false);
  assert.equal(bgContrast.primaryTextColor, '#FFFFFF');
});

test('resolveUserGradientState preserves custom multi-stop configuration accurately', () => {
  const customStops = [
    { color: '#020617', position: 0 },
    { color: '#06B6D4', position: 55 },
    { color: '#FDE047', position: 100 },
  ];
  const css = buildSmoothCssGradient('to left', customStops);
  const resolved = resolveUserGradientState({
    profileGradient: css,
    gradientDirection: 'to left',
    gradientIsCustom: true,
    gradientStops: customStops,
  });
  assert.equal(resolved.isCustom, true);
  assert.equal(resolved.presetId, null);
  assert.equal(resolved.direction, 'to left');
  assert.deepEqual(resolved.stops, customStops);
});
