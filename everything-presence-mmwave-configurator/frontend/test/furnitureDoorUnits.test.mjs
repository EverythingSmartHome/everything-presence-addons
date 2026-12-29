import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
// React's interaction helpers require the development build, including in production CI.
process.env.NODE_ENV = 'development';
const { default: React } = await import('react');
const { act, create } = await import('react-test-renderer');
import { createServer } from 'vite';

let server, measurements, FurnitureEditor, DoorEditor;
before(async () => {
  server = await createServer({ logLevel: 'silent', server: { middlewareMode: true } });
  measurements = await server.ssrLoadModule('/src/utils/displayMeasurements.ts');
  ({ FurnitureEditor } = await server.ssrLoadModule('/src/components/FurnitureEditor.tsx'));
  ({ DoorEditor } = await server.ssrLoadModule('/src/components/DoorEditor.tsx'));
});
after(async () => { await server?.close(); });

test('furniture lengths display in metres or feet and parse back to integer millimetres', () => {
  const { lengthDisplayValue, lengthInputMm, positiveLengthInputMm, furnitureSizeStep } = measurements;
  assert.equal(lengthDisplayValue(2000, 'metric'), '2.00');
  assert.equal(lengthDisplayValue(3048, 'imperial'), '10.00');
  assert.equal(lengthInputMm('6.5', 'imperial'), 1981);
  assert.equal(lengthInputMm('1.23', 'metric'), 1230);
  assert.equal(lengthInputMm('-2', 'imperial'), -610);
  assert.equal(lengthInputMm('', 'metric'), null);
  assert.equal(lengthInputMm('abc', 'imperial'), null);
  assert.equal(positiveLengthInputMm('0', 'imperial'), null);
  assert.equal(positiveLengthInputMm('-1', 'metric'), null);
  assert.equal(positiveLengthInputMm('3', 'imperial'), 914);
  assert.equal(furnitureSizeStep('metric'), '0.1');
  assert.equal(furnitureSizeStep('imperial'), '0.25');
});

test('furniture library sizes follow the units setting', () => {
  assert.equal(measurements.formatFurnitureSize(2000, 1500, 'metric'), '2.0m x 1.5m');
  assert.equal(measurements.formatFurnitureSize(2000, 1500, 'imperial'), '6.6 ft x 4.9 ft');
});

test('door widths use millimetres or inches with limits inside the stored range', () => {
  const { doorWidthUnit, doorWidthDisplayValue, doorWidthInputMm, doorWidthLimits, doorWidthHint } = measurements;
  assert.equal(doorWidthUnit('metric'), 'mm');
  assert.equal(doorWidthUnit('imperial'), 'in');
  assert.equal(doorWidthDisplayValue(900, 'metric'), '900');
  assert.equal(doorWidthDisplayValue(914, 'imperial'), '36');
  assert.equal(doorWidthDisplayValue(900, 'imperial'), '35.4');
  assert.equal(doorWidthInputMm('36', 'imperial'), 914);
  assert.equal(doorWidthInputMm('850', 'metric'), 850);
  for (const units of ['metric', 'imperial']) {
    assert.equal(doorWidthInputMm('', units), null);
    assert.equal(doorWidthInputMm('0', units), null);
    assert.equal(doorWidthInputMm('x', units), null);
  }
  assert.deepEqual(doorWidthLimits(false, 'metric'), { min: 600, max: 1200, step: 10 });
  assert.deepEqual(doorWidthLimits(true, 'metric'), { min: 600, max: 3000, step: 10 });
  assert.deepEqual(doorWidthLimits(false, 'imperial'), { min: 24, max: 47, step: 1 });
  assert.deepEqual(doorWidthLimits(true, 'imperial'), { min: 24, max: 118, step: 1 });
  assert.equal(doorWidthHint(false, 'metric'), 'Standard door: 800-900mm');
  assert.equal(doorWidthHint(true, 'metric'), 'Wide openings may be up to 3000mm');
  assert.equal(doorWidthHint(false, 'imperial'), 'Standard door: 32-36 in');
  assert.equal(doorWidthHint(true, 'imperial'), 'Wide openings may be up to 118 in');
});

const text = (renderer) => renderer.root.findAll(n => typeof n.type === 'string')
  .map(n => n.children.filter(c => typeof c === 'string').join('')).join(' | ');

function mount(context, Component, props) {
  let renderer;
  act(() => { renderer = create(React.createElement(Component, props)); });
  context.after(() => act(() => renderer.unmount()));
  return renderer;
}

const furniture = {
  id: 'f1', typeId: 'bed-double', x: 3048, y: 1524, width: 1524, depth: 2032, height: 600,
  rotationDeg: 0, aspectRatioLocked: false,
};

test('furniture editor shows and commits feet in imperial', context => {
  const changes = [];
  const renderer = mount(context, FurnitureEditor, {
    furniture, units: 'imperial', onChange: f => changes.push(f), onDelete() {},
  });
  const labels = text(renderer);
  for (const label of ['X (ft)', 'Y (ft)', 'Width (ft)', 'Depth (ft)', 'Height (ft)']) assert.match(labels, new RegExp(label.replace(/[()]/g, '\\$&')));
  assert.doesNotMatch(labels, /\(m\)/);
  const inputs = renderer.root.findAll(n => n.type === 'input' && n.props.type === 'number');
  assert.deepEqual(inputs.map(i => i.props.value), ['10.00', '5.00', '5.00', '6.67', '1.97']);

  const width = () => renderer.root.findAll(n => n.type === 'input' && n.props.type === 'number')[2];
  act(() => width().props.onChange({ target: { value: '6' } }));
  assert.equal(changes.length, 0, 'typing does not commit');
  assert.equal(width().props.value, '6');
  act(() => width().props.onBlur());
  assert.equal(changes.length, 1);
  assert.equal(changes[0].width, 1829);
  assert.equal(changes[0].depth, 2032);
});

test('furniture editor keeps metric display and rejects non-positive sizes', context => {
  const changes = [];
  const renderer = mount(context, FurnitureEditor, {
    furniture, units: 'metric', onChange: f => changes.push(f), onDelete() {},
  });
  assert.match(text(renderer), /Width \(m\)/);
  const width = () => renderer.root.findAll(n => n.type === 'input' && n.props.type === 'number')[2];
  assert.equal(width().props.value, '1.52');
  act(() => width().props.onChange({ target: { value: '0' } }));
  act(() => width().props.onKeyDown({ key: 'Enter', preventDefault() {} }));
  assert.equal(changes.length, 0);
  assert.equal(width().props.value, '1.52');
});

test('door editor shows inches and stores millimetres in imperial', context => {
  const changes = [];
  const door = { id: 'd1', style: 'single', segmentIndex: 0, positionOnSegment: 0.5, widthMm: 914, swingDirection: 'in', swingSide: 'left' };
  const renderer = mount(context, DoorEditor, {
    door, units: 'imperial', maxSegmentIndex: 3, onChange: d => changes.push(d), onDelete() {},
  });
  const labels = text(renderer);
  assert.match(labels, /Width \(in\)/);
  assert.match(labels, /Standard door: 32-36 in/);
  assert.doesNotMatch(labels, /mm/);
  const input = () => renderer.root.find(n => n.type === 'input' && n.props.type === 'number');
  assert.equal(input().props.value, '36');
  assert.equal(input().props.min, 24);
  assert.equal(input().props.max, 47);
  act(() => input().props.onChange({ target: { value: '32' } }));
  act(() => input().props.onBlur());
  assert.equal(changes.at(-1).widthMm, 813);
});
