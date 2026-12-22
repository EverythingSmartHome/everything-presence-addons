import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let server, RoomCanvas, ZoneCanvas, ThemeProvider;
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
  ({ RoomCanvas } = await server.ssrLoadModule('/src/components/RoomCanvas.tsx'));
  ({ ZoneCanvas } = await server.ssrLoadModule('/src/components/ZoneCanvas.tsx'));
  ({ ThemeProvider } = await server.ssrLoadModule('/src/contexts/ThemeContext.tsx'));
});
after(async () => { await server?.close(); });

function render(Canvas, props) {
  const points = [{ x: -1000, y: -1000 }, { x: 1000, y: -1000 },
    { x: 1000, y: 1000 }, { x: -1000, y: 1000 }];
  return renderToStaticMarkup(React.createElement(ThemeProvider, null,
    React.createElement(Canvas, {
      points, onChange() {}, roomShell: { points }, zones: [], onZonesChange() {},
      rangeMm: 7000, maxRangeMeters: 2, fieldOfViewDeg: 83,
      devicePlacement: { x: 0, y: 0 }, ...props,
    })));
}

const tick = /<line [^>]*stroke="#22c55e"[^>]*>/g;

function checkTick(svg, x, y, length) {
  const lines = svg.match(tick) ?? [];
  assert.equal(lines.length, 1);
  assert.match(lines[0], /pointer-events:none/);
  assert.match(lines[0], /vector-effect="non-scaling-stroke"/);
  const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map(key =>
    Number(lines[0].match(new RegExp(key + '="([^"]+)"'))[1]));
  // At 7000 mm across, the device is at (350, 350) with 10 mm per SVG unit.
  const scale = 1 - length / Math.hypot(x, y);
  assert.ok(Math.hypot(x1 - 350 - x, y1 - 350 - y) < 1e-7);
  assert.ok(Math.hypot(x2 - 350 - x * scale, y2 - 350 - y * scale) < 1e-7);
}

for (const [name, getCanvas] of [['RoomCanvas', () => RoomCanvas], ['ZoneCanvas', () => ZoneCanvas]]) {
  test(name + ' centres the tick on the facing ray at different zooms', () => {
    const Canvas = getCanvas();
    for (const rotationDeg of [0, 90, 180, 270, 37]) {
      const angle = rotationDeg * Math.PI / 180;
      for (const zoom of [0.5, 2]) {
        const svg = render(Canvas, { zoom, devicePlacement: { x: 0, y: 0, rotationDeg } });
        checkTick(svg, -200 * Math.sin(angle), 200 * Math.cos(angle), 12 / zoom);
      }
    }
  });

  test(name + ' respects clipping, short range and overlay visibility', () => {
    const Canvas = getCanvas();
    checkTick(render(Canvas, { clipRadarToWalls: true, devicePlacement: { x: 0, y: 0, rotationDeg: 30 } }), -100 / Math.sqrt(3), 100, 12);
    checkTick(render(Canvas, { maxRangeMeters: 0.04 }), 0, 4, 4);
    assert.doesNotMatch(render(Canvas, { maxRangeMeters: 0 }), tick);
    assert.doesNotMatch(render(Canvas, { showRadar: false }), tick);
    const ceiling = render(Canvas, {
      showRadar: false, devicePlacement: { x: 0, y: 0, mountType: 'ceiling' },
      heightCoverage: { enabled: true, heightMm: 2500, pitchDeg: 90, horizontalFovDeg: 90, verticalFovDeg: 60 },
    });
    assert.match(ceiling, /<path [^>]*stroke="#22c55e"/);
    assert.doesNotMatch(ceiling, tick);
  });
}

test('planned device retains its label and alignment tick', () => {
  const svg = render(RoomCanvas, { devicePlanned: true });
  assert.match(svg, />Planned</);
  checkTick(svg, 0, 200, 12);
});
