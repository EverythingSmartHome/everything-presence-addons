// @ts-nocheck -- Node's built-in runner supplies these modules; frontend production types stay dependency-free.
import assert from 'node:assert/strict';
import test from 'node:test';
import { basicRoomShapeDefaults, pointsForBasicRoomShape, resizeBasicRoomShapeWall } from './basicRoomShapes.ts';
import { createLShapePoints, createRectanglePoints } from './roomShapes.ts';

const MM_PER_FOOT = 304.8;
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} !== ${expected}`);

const bounds = (points) => ({
  minX: Math.min(...points.map((point) => point.x)),
  maxX: Math.max(...points.map((point) => point.x)),
  minY: Math.min(...points.map((point) => point.y)),
  maxY: Math.max(...points.map((point) => point.y)),
});

const assertDims = (selection, outer, cutout) => {
  close(selection.width, outer, 'width');
  close(selection.length, outer, 'length');
  close(selection.cutoutWidth, cutout, 'cutoutWidth');
  close(selection.cutoutLength, cutout, 'cutoutLength');
};

test('metric rectangle and L-shape defaults are 4 m with a 1.5 m cut-out', () => {
  for (const kind of ['rectangle', 'l-shape']) {
    const selection = basicRoomShapeDefaults(kind, 'metric');
    assert.equal(selection.kind, kind);
    assert.deepEqual(selection, { kind, width: 4000, length: 4000, cutoutWidth: 1500, cutoutLength: 1500 });
  }
});

test('imperial rectangle and L-shape defaults are 13 ft with a 5 ft cut-out (in mm)', () => {
  for (const kind of ['rectangle', 'l-shape']) {
    const selection = basicRoomShapeDefaults(kind, 'imperial');
    assert.equal(selection.kind, kind);
    assertDims(selection, 3962.4, 1524);
    close(selection.width / MM_PER_FOOT, 13, 'whole feet');
    close(selection.cutoutWidth / MM_PER_FOOT, 5, 'whole feet cut-out');
  }
});

test('imperial defaults are physically comparable to metric (regression for 4 ft rooms)', () => {
  for (const kind of ['rectangle', 'l-shape']) {
    const metric = basicRoomShapeDefaults(kind, 'metric');
    const imperial = basicRoomShapeDefaults(kind, 'imperial');
    for (const key of ['width', 'length', 'cutoutWidth', 'cutoutLength']) {
      const ratio = imperial[key] / metric[key];
      assert.ok(ratio > 0.9 && ratio < 1.1, `${kind} ${key} ratio ${ratio}`);
    }
    assert.ok(imperial.width > 3000, 'imperial room must not be ~1.22 m across');
  }
});

test('default presets produce points with the expected bounds', () => {
  for (const units of ['metric', 'imperial']) {
    const outer = units === 'metric' ? 4000 : 3962.4;
    const half = outer / 2;

    const rect = basicRoomShapeDefaults('rectangle', units);
    const rectPoints = createRectanglePoints(rect);
    assert.equal(rectPoints.length, 4);
    assert.deepEqual(pointsForBasicRoomShape(rect), rectPoints);
    const rb = bounds(rectPoints);
    close(rb.minX, -half, `${units} rect minX`);
    close(rb.maxX, half, `${units} rect maxX`);
    close(rb.minY, -half, `${units} rect minY`);
    close(rb.maxY, half, `${units} rect maxY`);

    const lShape = basicRoomShapeDefaults('l-shape', units);
    const lPoints = createLShapePoints(lShape);
    assert.equal(lPoints.length, 6);
    assert.deepEqual(pointsForBasicRoomShape(lShape), lPoints);
    const lb = bounds(lPoints);
    close(lb.minX, -half, `${units} L minX`);
    close(lb.maxX, half, `${units} L maxX`);
    close(lb.minY, -half, `${units} L minY`);
    close(lb.maxY, half, `${units} L maxY`);
  }
});

test('explicit wall lengths in mm keep their physical size in both unit modes', () => {
  for (const units of ['metric', 'imperial']) {
    const rect = resizeBasicRoomShapeWall(basicRoomShapeDefaults('rectangle', units), 0, 5000);
    assert.equal(rect.selection.width, 5000);
    close(bounds(rect.points).maxX - bounds(rect.points).minX, 5000, `${units} rect width`);

    const rectSide = resizeBasicRoomShapeWall(basicRoomShapeDefaults('rectangle', units), 1, 3000);
    assert.equal(rectSide.selection.length, 3000);

    const lShape = resizeBasicRoomShapeWall(basicRoomShapeDefaults('l-shape', units), 2, 1200);
    assert.equal(lShape.selection.cutoutWidth, 1200);
    assert.equal(lShape.points.length, 6);

    const lTop = resizeBasicRoomShapeWall(basicRoomShapeDefaults('l-shape', units), 0, 6000);
    assert.equal(lTop.selection.width, 6000);
    close(bounds(lTop.points).maxX - bounds(lTop.points).minX, 6000, `${units} L width`);
  }
});
