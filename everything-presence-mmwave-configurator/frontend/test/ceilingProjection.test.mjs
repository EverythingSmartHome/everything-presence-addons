import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let server, slices, ZoneCanvas, ThemeProvider;
before(async (context) => {
  const error = console.error;
  context.mock.method(console, 'error', (...args) => {
    // RoomCanvas uses layout effects in the browser; this test only reads its SVG.
    if (String(args[0]).startsWith('Warning: useLayoutEffect does nothing on the server')) return;
    error(...args);
  });
  context.mock.method(console, 'warn', (...args) => {
    if (String(args[0]).startsWith('Failed to load theme from localStorage:')) return;
    error(...args);
  });
  server = await createServer({ logLevel: 'silent', server: { middlewareMode: true } });
  slices = await server.ssrLoadModule('/src/utils/ceilingSlices.ts');
  ({ ZoneCanvas } = await server.ssrLoadModule('/src/components/ZoneCanvas.tsx'));
  ({ ThemeProvider } = await server.ssrLoadModule('/src/contexts/ThemeContext.tsx'));
});
after(async () => { await server?.close(); });

// Persisted Pro-style slices with a gap and an exclusion, before entry slices existed.
const savedConfig = {
  enabled: true, axis: 'x', mirrorLateralAxis: true, sliceCount: 2,
  lateralMinMm: -2000, lateralMaxMm: 2000,
  lateralRangesMm: [{ min: -2000, max: -500 }, { min: 500, max: 2000 }],
  exclusionRangesMm: [{ min: -400, max: 400 }], depthMinMm: -6000, depthMaxMm: 6000,
};

function renderSlices(axis, rotationDeg, installationAngle) {
  const config = slices.normalizeCeilingSliceConfig({ ...savedConfig, axis }, 6000, true);
  const polygons = [
    ...slices.buildCeilingSliceZones(config, {}, 'display'),
    ...slices.buildCeilingExclusionZones(config, {}, 'display'),
  ];
  const placement = { x: 125, y: -250, rotationDeg, mountType: 'ceiling' };
  // A target on Zone 1's lateral boundary must align with that rendered edge.
  const target = axis === 'x' ? { x: 2000, y: 1200 } : { x: 1200, y: 2000 };
  const lateral = slices.getCeilingSlicePosition(target, config);
  const depth = slices.getCeilingSliceLineDepth(lateral, config, null, 6000);
  const endpoints = axis === 'x'
    ? [[lateral, depth.min], [lateral, depth.max]]
    : [[depth.min, lateral], [depth.max, lateral]];
  const markup = renderToStaticMarkup(React.createElement(ThemeProvider, null,
    React.createElement(ZoneCanvas, {
      zones: [], onZonesChange() {}, rangeMm: 15000, polygonMode: true,
      polygonZones: polygons, polygonLateralOnlyAxis: axis, devicePlacement: placement,
      installationAngle, showRadar: false, showDevice: false,
      renderOverlay: ({ toCanvas }) => {
        const [start, end] = endpoints.map(([x, y]) =>
          toCanvas(slices.ceilingPointToRoom(x, y, placement, installationAngle)));
        return React.createElement('line', {
          id: 'target-edge', x1: start.x, y1: start.y, x2: end.x, y2: end.y,
        });
      },
    })));
  const polygonPoints = [...markup.matchAll(/<polygon points="([^"]+)"[^>]*pointer-events="all"/g)]
    .map(match => match[1].split(' ').map(point => point.split(',').map(Number)));
  assert.ok(polygonPoints.length >= 3, 'real ZoneCanvas polygons were rendered');
  const targetLine = markup.match(/<line id="target-edge" x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/);
  assert.ok(targetLine, 'the editor target projection was rendered');
  const targetPoints = [[Number(targetLine[1]), Number(targetLine[2])], [Number(targetLine[3]), Number(targetLine[4])]];
  const edge = [polygonPoints[0][0], polygonPoints[0][3]];
  const [dx, dy] = [edge[1][0] - edge[0][0], edge[1][1] - edge[0][1]];
  const length = Math.hypot(dx, dy);
  assert.ok(length > 0);
  for (const point of targetPoints) {
    const [px, py] = [point[0] - edge[0][0], point[1] - edge[0][1]];
    // The target line is coverage-clipped, so its endpoints lie along the slice edge.
    assert.ok(Math.abs(px * dy - py * dx) / length < 1e-8,
      `target edge aligns with existing slice: axis=${axis}, room=${rotationDeg}, installation=${installationAngle}`);
    const fraction = (px * dx + py * dy) / (length * length);
    assert.ok(fraction >= -1e-8 && fraction <= 1 + 1e-8);
  }
  return polygonPoints;
}

test('Pro ceiling target overlays align with existing polygons for zero and non-zero angles on both axes', () => {
  for (const axis of ['x', 'y']) {
    for (const [rotation, installation] of [[0, 0], [30, 0], [0, 30], [30, 15], [-30, -15], [45, -45]]) {
      renderSlices(axis, rotation, installation);
    }
    // Same effective rotation, same polygon placement: compensation is applied once.
    assert.deepEqual(renderSlices(axis, 45, 0), renderSlices(axis, 30, 15));
  }
});

test('existing Pro slice metadata produces the same native polygons without a coordinate migration', () => {
  const before = structuredClone(savedConfig);
  const config = slices.normalizeCeilingSliceConfig(savedConfig, 6000, true);
  const polygons = [...slices.buildCeilingSliceZones(config), ...slices.buildCeilingExclusionZones(config)];
  assert.deepEqual(polygons.map(zone => ({ id: zone.id, vertices: zone.vertices })), [
    { id: 'Zone 1', vertices: [{ x: 500, y: -6000 }, { x: 2000, y: -6000 }, { x: 2000, y: 6000 }, { x: 500, y: 6000 }] },
    { id: 'Zone 2', vertices: [{ x: -2000, y: -6000 }, { x: -500, y: -6000 }, { x: -500, y: 6000 }, { x: -2000, y: 6000 }] },
    { id: 'Exclusion 1', vertices: [{ x: -400, y: -6000 }, { x: 400, y: -6000 }, { x: 400, y: 6000 }, { x: -400, y: 6000 }] },
  ]);
  assert.deepEqual(savedConfig, before);
});
