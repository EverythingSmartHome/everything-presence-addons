import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
// React's interaction helpers require the development build, including in production CI.
process.env.NODE_ENV = 'development';
const { default: React } = await import('react');
const { act, create } = await import('react-test-renderer');
import { createServer } from 'vite';

let server, DeviceHeightInput;
before(async () => {
  server = await createServer({
    logLevel: 'silent', server: { middlewareMode: true },
    // Tooltip portals require a DOM; retain their text while testing the real input.
    plugins: [{ name: 'height-test-tooltip', enforce: 'pre', load(id) {
      if (id.endsWith('/HelpTooltip.tsx')) return 'export const HelpTooltip = ({ children }) => children;';
    } }],
  });
  ({ DeviceHeightInput } = await server.ssrLoadModule('/src/components/DeviceHeightInput.tsx'));
});
after(async () => { await server?.close(); });

function editor(context, initial = {}) {
  let props = { roomId: 'a', units: 'imperial', heightMm: 2000, ...initial };
  const stored = { a: props.heightMm, b: 3048 };
  const commits = [];
  let renderer;
  const render = () => React.createElement(DeviceHeightInput, {
    ...props,
    onCommit(value) {
      commits.push({ roomId: props.roomId, units: props.units, heightMm: value });
      stored[props.roomId] = value;
      props = { ...props, heightMm: value };
      renderer.update(render());
    },
  });
  act(() => { renderer = create(render()); });
  context.after(() => act(() => renderer.unmount()));
  const input = () => renderer.root.findByType('input');
  return {
    commits, stored,
    value: () => input().props.value,
    type(value) { act(() => input().props.onChange({ target: { value } })); },
    blur() { act(() => input().props.onBlur()); },
    enter() { act(() => input().props.onKeyDown({ key: 'Enter', preventDefault() {} })); },
    switch(next) {
      act(() => {
        props = { ...props, ...next };
        if (next.roomId) props.heightMm = stored[next.roomId];
        renderer.update(render());
      });
    },
    remount() {
      act(() => { renderer.unmount(); renderer = create(render()); });
    },
  };
}

test('imperial sequential 1 → 10 remains literal until blur and persists integer mm', context => {
  const field = editor(context);
  for (const value of ['1', '10']) {
    field.type(value);
    assert.equal(field.value(), value);
    assert.deepEqual(field.commits, []);
  }
  field.blur();
  assert.deepEqual(field.commits, [{ roomId: 'a', units: 'imperial', heightMm: 3048 }]);
  field.remount();
  assert.equal(field.value(), '10');
  assert.equal(field.stored.a, 3048);
});

test('imperial 8 → 8. → 8.5 stays stable; Enter commits once before blur', context => {
  const field = editor(context);
  for (const value of ['8', '8.', '8.5']) {
    field.type(value);
    assert.equal(field.value(), value);
    assert.equal(field.commits.length, 0);
  }
  field.enter();
  field.blur();
  assert.equal(field.commits.length, 1);
  assert.equal(field.stored.a, 2591);
  field.remount();
  assert.equal(field.value(), '8.5007');
});

test('metric decimal entry 2.4 → 2.45 remains stable and commits metres', context => {
  const field = editor(context, { units: 'metric' });
  for (const value of ['2', '2.', '2.4', '2.45']) {
    field.type(value);
    assert.equal(field.value(), value);
    assert.equal(field.commits.length, 0);
  }
  field.blur();
  assert.equal(field.stored.a, 2450);
  field.remount();
  assert.equal(field.value(), '2.45');
});

test('clearing and zero commit distinctly and survive remount', context => {
  const field = editor(context);
  field.type('');
  field.blur();
  assert.equal(field.stored.a, undefined);
  field.remount();
  assert.equal(field.value(), '');
  field.type('0');
  assert.equal(field.value(), '0');
  field.enter();
  field.blur();
  assert.equal(field.stored.a, 0);
  field.remount();
  assert.equal(field.value(), '0');
  assert.equal(field.commits.length, 2);
});

test('untouched blur and preference changes never persist rounded display values', context => {
  const field = editor(context, { heightMm: 2438 });
  assert.equal(field.value(), '7.9987');
  field.blur();
  field.enter();
  field.switch({ units: 'metric' });
  assert.equal(field.value(), '2.438');
  field.blur();
  field.switch({ units: 'imperial' });
  assert.equal(field.value(), '7.9987');
  assert.deepEqual(field.commits, []);
  assert.equal(field.stored.a, 2438);
});

test('unit changes discard a pending draft instead of converting it in the new units', context => {
  const field = editor(context);
  field.type('8.5');
  field.switch({ units: 'metric' });
  assert.equal(field.value(), '2');
  field.blur();
  field.enter();
  assert.deepEqual(field.commits, []);
  field.type('2.45');
  field.enter();
  assert.equal(field.stored.a, 2450);
  field.switch({ units: 'imperial' });
  field.blur();
  assert.equal(field.commits.length, 1);
});

test('room changes discard pending text and commit subsequent edits only to the new room', context => {
  const field = editor(context);
  field.type('8.5');
  field.switch({ roomId: 'b' });
  assert.equal(field.value(), '10');
  field.blur();
  assert.deepEqual(field.commits, []);
  field.type('1');
  field.type('10.5');
  field.enter();
  assert.equal(field.stored.b, 3200);
  assert.equal(field.stored.a, 2000);
  field.switch({ roomId: 'a' });
  assert.equal(field.value(), '6.5617');
  field.blur();
  assert.equal(field.commits.length, 1);
});

test('unrelated rerenders preserve typing; untouched external height updates refresh display', context => {
  const field = editor(context);
  field.type('8.');
  field.switch({ heightMm: 2100 });
  assert.equal(field.value(), '8.');
  field.type('8.5');
  field.blur();
  assert.equal(field.stored.a, 2591);
  field.switch({ heightMm: 3048 });
  assert.equal(field.value(), '10');
  field.blur();
  assert.equal(field.commits.length, 1);
});

test('negative and nonfinite drafts do not persist', context => {
  const field = editor(context);
  for (const value of ['-1', 'Infinity', 'invalid']) {
    field.type(value);
    field.blur();
    assert.equal(field.value(), '6.5617');
  }
  assert.deepEqual(field.commits, []);
});
