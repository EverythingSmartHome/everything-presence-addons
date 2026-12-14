import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, after, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let server, measurements, formatSnapPresetLabel, ZoneCanvas, RoomCanvas, ThemeProvider;
before(async (context) => {
  context.mock.method(console, 'warn', () => {});
  const error = console.error;
  context.mock.method(console, 'error', (...args) => {
    if (String(args[0]).startsWith('Warning: useLayoutEffect does nothing on the server')) return;
    error(...args);
  });
  server = await createServer({ logLevel: 'silent', server: { middlewareMode: true } });
  measurements = await server.ssrLoadModule('/src/utils/displayMeasurements.ts');
  ({ formatSnapPresetLabel } = await server.ssrLoadModule('/src/utils/snapLabels.ts'));
  ({ RoomCanvas } = await server.ssrLoadModule('/src/components/RoomCanvas.tsx'));
  ({ ZoneCanvas } = await server.ssrLoadModule('/src/components/ZoneCanvas.tsx'));
  ({ ThemeProvider } = await server.ssrLoadModule('/src/contexts/ThemeContext.tsx'));
});
after(async () => { await server?.close(); });

test('height uses feet or metres and preserves clearing and zero', () => {
  const { heightDisplayValue, heightInputMm } = measurements;
  assert.equal(heightDisplayValue(3048, 'imperial'), 10);
  assert.equal(heightDisplayValue(3048, 'metric'), 3.048);
  for (const units of ['metric', 'imperial']) {
    assert.equal(heightDisplayValue(undefined, units), '');
    assert.equal(heightDisplayValue(0, units), 0);
    assert.equal(heightInputMm('', units), undefined);
    assert.equal(heightInputMm('0', units), 0);
  }
  assert.equal(heightInputMm('8', 'imperial'), 2438);
  assert.equal(heightInputMm('2.438', 'metric'), 2438);
});

test('switching preference and re-entering heights preserves integer millimetres', () => {
  const { heightDisplayValue, heightInputMm } = measurements;
  for (let heightMm = 0; heightMm <= 10000; heightMm++) {
    let stored = heightMm;
    for (const units of ['imperial', 'metric', 'imperial', 'metric']) {
      stored = heightInputMm(String(heightDisplayValue(stored, units)), units);
      assert.equal(stored, heightMm);
    }
  }
});

test('snap labels describe the unchanged millimetre presets', () => {
  const presets = Object.freeze([0, 50, 100, 200]);
  assert.deepEqual(presets.map(v => formatSnapPresetLabel(v, 'metric')), ['Off', '50mm', '100mm', '200mm']);
  assert.deepEqual(presets.map(v => formatSnapPresetLabel(v, 'imperial')), ['Off', '2 in', '4 in', '8 in']);
  assert.deepEqual(presets, [0, 50, 100, 200]);
});

test('cursor readouts convert both axes, including negative and missing positions', () => {
  assert.equal(measurements.formatCursorPosition({ x: 3048, y: -1524 }, 'imperial'), 'Cursor: X 10.00 ft, Y -5.00 ft');
  assert.equal(measurements.formatCursorPosition({ x: 3048, y: -1524 }, 'metric'), 'Cursor: X 3.05 m, Y -1.52 m');
  assert.equal(measurements.formatCursorPosition(null, 'imperial'), 'Cursor: X -- ft, Y -- ft');
});

test('both dashboard layouts use shared labels and coordinates with original snap handlers', () => {
  const source = readFileSync(new URL('../src/pages/LiveTrackingPage.tsx', import.meta.url), 'utf8');
  assert.equal((source.match(/formatSnapPresetLabel\((?:v|value), displayUnits\)/g) || []).length, 2);
  assert.equal((source.match(/formatCursorPosition\(cursorPos, displayUnits\)/g) || []).length, 2);
  assert.equal((source.match(/\[0, 50, 100, 200\]\.map/g) || []).length, 2);
  assert.match(source, /onClick=\{\(\) => setSnapGridMm\(v\)\}/);
  assert.match(source, /onClick=\{\(\) => setSnapGridMm\(value\)\}/);
  assert.match(source, /units: displayUnits/);
  assert.match(source, /displayUnits=\{displayUnits\}/);
});

test('ZoneCanvas forwards units to wall labels without changing SVG geometry or room data', () => {
  const points = [{ x: 0, y: 0 }, { x: 3048, y: 0 }, { x: 3048, y: 3048 }, { x: 0, y: 3048 }];
  const props = { roomShell: { points }, zones: [], onZonesChange() {}, devicePlacement: { x: 0, y: 0, rotationDeg: 0 }, heightCoverage: { enabled: true, heightMm: 2438, pitchDeg: 20, horizontalFovDeg: 60, verticalFovDeg: 40 }, rangeMm: 6000, snapGridMm: 100 };
  const original = JSON.stringify(props);
  const render = displayUnits => renderToStaticMarkup(React.createElement(ThemeProvider, null,
    React.createElement(ZoneCanvas, { ...props, displayUnits })));
  const metric = render('metric');
  const imperial = render('imperial');
  const canvasSource = readFileSync(new URL('../src/components/ZoneCanvas.tsx', import.meta.url), 'utf8');
  assert.match(canvasSource, /displayUnits=\{displayUnits\}/);
  const labels = displayUnits => renderToStaticMarkup(React.createElement(ThemeProvider, null,
    React.createElement(RoomCanvas, { points, onChange() {}, displayUnits, showAllWallLengthLabels: true })));
  assert.match(labels('metric'), /3\.05 m/);
  assert.match(labels('imperial'), /10 ft/);
  const geometry = markup => markup.match(/<(?:path|polygon|circle|line)\b[^>]*>/g);
  assert.deepEqual(geometry(imperial), geometry(metric));
  assert.equal(JSON.stringify(props), original);
});
