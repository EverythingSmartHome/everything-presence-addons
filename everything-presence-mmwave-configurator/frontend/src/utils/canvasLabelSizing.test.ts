// @ts-nocheck -- Node built-in test modules.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CANVAS_LABEL_FONT_PX,
  CANVAS_LABEL_MIN_WIDTH_PX,
  CANVAS_LABEL_PADDING_PX,
  WALL_LABEL_HEIGHT_PX,
  deviceMarkerPx,
  estimateLabelWidthPx,
  labelBoxPx,
  svgPointToElementPx,
} from './canvasLabelSizing.ts';
import { formatLengthLabel } from './lengthLabels.ts';
import { zoneHandleUnit } from './zoneHandleSettings.ts';

test('labels use 13px text', () => {
  assert.equal(CANVAS_LABEL_FONT_PX, 13);
  assert.equal(WALL_LABEL_HEIGHT_PX, 24);
});

test('label background grows with the text so long imperial labels fit', () => {
  const metric = labelBoxPx(formatLengthLabel(3000, 'metric'), WALL_LABEL_HEIGHT_PX);
  const imperial = labelBoxPx(formatLengthLabel(3937, 'imperial'), WALL_LABEL_HEIGHT_PX);
  assert.equal(formatLengthLabel(3937, 'imperial'), '12 ft 11 in');
  assert.ok(imperial.width > metric.width);
  for (const text of ['12 ft 11 in', '3.00 m', '99 ft 11 in', '10.25 m']) {
    const box = labelBoxPx(text, WALL_LABEL_HEIGHT_PX);
    assert.ok(box.width >= estimateLabelWidthPx(text) + CANVAS_LABEL_PADDING_PX * 2, `${text} has padding`);
    assert.equal(box.height, WALL_LABEL_HEIGHT_PX);
  }
});

test('short or empty labels keep a minimum width', () => {
  assert.equal(labelBoxPx('', 20).width, CANVAS_LABEL_MIN_WIDTH_PX);
  assert.equal(labelBoxPx('6', 20).width, CANVAS_LABEL_MIN_WIDTH_PX);
  assert.equal(labelBoxPx(undefined, 20).width, CANVAS_LABEL_MIN_WIDTH_PX);
  // Above the minimum, the box is the estimated text width plus padding.
  assert.equal(
    labelBoxPx('6 ft 6 in', 20).width,
    Math.ceil(estimateLabelWidthPx('6 ft 6 in') + CANVAS_LABEL_PADDING_PX * 2),
  );
});

test('label box stays the same on screen across zoom and viewports', () => {
  const box = labelBoxPx('12 ft 11 in', WALL_LABEL_HEIGHT_PX);
  for (const [width, height] of [[700, 700], [360, 520], [1900, 1880]]) {
    for (const zoom of [0.5, 1, 3, 5]) {
      const unit = zoneHandleUnit(zoom, width, height);
      const pixelsPerUnit = Math.min(width, height) / (700 / zoom);
      assert.ok(Math.abs(box.width * unit * pixelsPerUnit - box.width) < 1e-9);
      assert.ok(Math.abs(CANVAS_LABEL_FONT_PX * unit * pixelsPerUnit - CANVAS_LABEL_FONT_PX) < 1e-9);
    }
  }
});

test('device marker is 36px at the default scale and follows the bounded setting', () => {
  assert.equal(deviceMarkerPx(0.5), 36);
  assert.equal(deviceMarkerPx(1), 72);
  assert.equal(deviceMarkerPx(undefined), 36);
  assert.equal(deviceMarkerPx(NaN), 36);
  assert.equal(deviceMarkerPx(0.01), 18);
  assert.equal(deviceMarkerPx(100), 144);
});

test('SVG points map to element pixels for square and letterboxed canvases', () => {
  // 700x700 at zoom 1: user units are pixels.
  assert.deepEqual(svgPointToElementPx({ x: 350, y: 120 }, 0, 700, 700, 700), { left: 350, top: 120 });
  // Zoom 5 on a 1900x1880 canvas: view 140 units wide centred on 350.
  const zoomed = svgPointToElementPx({ x: 350, y: 350 }, 280, 140, 1900, 1880);
  assert.ok(Math.abs(zoomed.left - 950) < 1e-9);
  assert.ok(Math.abs(zoomed.top - 940) < 1e-9);
  // Wider than tall: the square view is centred horizontally.
  const wide = svgPointToElementPx({ x: 0, y: 0 }, 0, 700, 1000, 700);
  assert.deepEqual(wide, { left: 150, top: 0 });
});
