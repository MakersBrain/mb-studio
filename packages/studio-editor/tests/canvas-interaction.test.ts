// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it, vi } from 'vitest';
import { createCanvasInteractions, type CanvasPointer } from '../src/ui/canvas/interaction.svelte.js';
import { CANVAS_PX_PER_MM } from '../src/core/geometry/canvas-geometry.js';
import { pageSizeMm, activePage, addElement, createEditorStore, defaultDocument } from '../src/index.js';
import { fromMillidegrees, transformFromMm } from '../src/model/units.js';

/** What the v5 writer before story E3-10 saved for a length in millimetres (`mm()` in sdk-document.ts). */
const savedBefore = (value: number) => Math.sign(value) * Math.floor(Math.abs(value) * 1000 + 0.5);

const pointer = (x: number, y = 0, pointerId = 1): CanvasPointer => ({
  pointerId,
  clientX: x * CANVAS_PX_PER_MM,
  clientY: y * CANVAS_PX_PER_MM,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
});
function fixture() {
  const editor = createEditorStore(defaultDocument());
  editor.setView({ zoom: 1, snapping: false });
  editor.execute(
    addElement({
      id: 'box',
      name: 'Box',
      type: 'rectangle',
      transform: transformFromMm({ x: 1, y: 2, width: 10, height: 5, rotation: 0 }),
      visible: true,
      locked: false,
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
    }),
  );
  editor.select(['box']);
  const execute = vi.spyOn(editor, 'execute');
  const frames = new Map<number, FrameRequestCallback>();
  let next = 0;
  const requestFrame = vi.fn((callback: FrameRequestCallback) => {
    frames.set(++next, callback);
    return next;
  });
  const cancelFrame = vi.fn((id: number) => {
    frames.delete(id);
  });
  const controller = createCanvasInteractions({
    editor,
    displayHeight: pageSizeMm(editor.document).height,
    viewportPoint: (event) => ({ x: event.clientX, y: event.clientY }),
    mediaOrigin: () => ({ x: 0, y: 0 }),
    requestFrame,
    cancelFrame,
  });
  const flush = () => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach((callback) => callback(0));
  };
  return { editor, execute, frames, requestFrame, cancelFrame, controller, flush };
}

it('coalesces pointer moves into one transient frame and commits once on release', () => {
  const f = fixture();
  const before = f.editor.document;
  f.controller.beginMove(pointer(0), ['box']);
  f.controller.move(pointer(2));
  f.controller.move(pointer(3));
  expect(f.requestFrame).toHaveBeenCalledOnce();
  expect(f.editor.document).toBe(before);
  f.flush();
  expect(f.controller.dragPreviewDelta.x).toBeCloseTo(3);
  expect(f.execute).not.toHaveBeenCalled();
  f.controller.finishDrag(pointer(4));
  expect(f.execute).toHaveBeenCalledOnce();
  expect(activePage(f.editor.document).elements[0].transform.x).toBe(5_000);
  expect(f.controller.drag).toBeUndefined();
  expect(f.controller.dragPreviewDelta).toEqual({ x: 0, y: 0 });
});

it('does not move an item when a click has only minor pointer jitter', () => {
  const f = fixture();
  const before = f.editor.document;
  f.controller.beginMove(pointer(0), ['box']);
  f.controller.finishDrag(pointer(0.5));
  expect(f.editor.document).toBe(before);
  expect(f.execute).not.toHaveBeenCalled();
});

it('cancels queued drag work when a second finger takes over', () => {
  const f = fixture();
  const before = f.editor.document;
  f.controller.beginMove(pointer(0), ['box']);
  f.controller.move(pointer(2));
  f.controller.gestureStart(pointer(10, 0, 2));
  f.controller.move(pointer(11, 0, 2));
  expect(f.frames.size).toBe(0);
  expect(f.controller.drag).toBeUndefined();
  f.controller.finishDrag(pointer(2));
  expect(f.editor.document).toBe(before);
  expect(f.execute).not.toHaveBeenCalled();
});

it('pointer cancellation and disposal never commit queued previews', () => {
  for (const dispose of [false, true]) {
    const f = fixture();
    f.controller.beginMove(pointer(0), ['box']);
    f.controller.move(pointer(2));
    if (dispose) f.controller.dispose();
    else f.controller.cancel(pointer(2));
    f.flush();
    expect(f.frames.size).toBe(0);
    expect(f.execute).not.toHaveBeenCalled();
    expect(activePage(f.editor.document).elements[0].transform.x).toBe(1_000);
  }
});

it('keeps resize and rotation previews transient until release', () => {
  const f = fixture();
  const original = f.editor.document;
  f.controller.beginResize(pointer(0), { x: 1, y: 2, width: 10, height: 5 }, 'se');
  f.controller.move(pointer(2, 1));
  f.flush();
  expect(activePage(f.controller.dragPreview!).elements[0].transform).toMatchObject({ width: 12_000, height: 6_000 });
  expect(f.editor.document).toBe(original);
  f.controller.finishDrag(pointer(2, 1));
  expect(activePage(f.editor.document).elements[0].transform).toMatchObject({ width: 12_000, height: 6_000 });
  f.controller.beginRotate(pointer(0), activePage(f.editor.document).elements[0]);
  f.controller.move(pointer(17, 5));
  f.flush();
  expect(fromMillidegrees(activePage(f.controller.dragPreview!).elements[0].transform.rotation)).toBeCloseTo(90);
  expect(activePage(f.editor.document).elements[0].transform.rotation).toBe(0);
  f.controller.finishDrag(pointer(17, 5));
  const { rotation } = activePage(f.editor.document).elements[0].transform;
  expect(Number.isInteger(rotation)).toBe(true);
  expect(fromMillidegrees(rotation)).toBeCloseTo(90);
  expect(f.execute).toHaveBeenCalledTimes(2);
});

it('lands a drag on whole micrometres, the value saved before story E3-10, in one command', () => {
  const f = fixture();
  // A pointer between micrometres, half-way values included, and a move past the label's left edge.
  for (const [to, expected] of [
    [3.33337, savedBefore(1 + 3.33337)],
    [-4.2004999, savedBefore(1 - 4.2004999)],
  ] as const) {
    const before = activePage(f.editor.document).elements[0].transform.x;
    f.controller.beginMove(pointer(0), ['box']);
    f.controller.move(pointer(to / 2));
    f.controller.move(pointer(to));
    f.flush();
    f.controller.finishDrag(pointer(to));
    const { x, y } = activePage(f.editor.document).elements[0].transform;
    expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true);
    expect(x).toBe(expected);
    // Back to the start in one more drag.
    f.controller.beginMove(pointer(0), ['box']);
    f.controller.move(pointer(-to));
    f.flush();
    f.controller.finishDrag(pointer(-to));
    expect(activePage(f.editor.document).elements[0].transform.x).toBe(before);
  }
  expect(f.execute).toHaveBeenCalledTimes(4);
  f.controller.beginResize(pointer(0), { x: 1, y: 2, width: 10, height: 5 }, 'se');
  f.controller.move(pointer(1.23456, 0.98765));
  f.flush();
  f.controller.finishDrag(pointer(1.23456, 0.98765));
  const transform = activePage(f.editor.document).elements[0].transform;
  expect(Object.values(transform).every(Number.isInteger)).toBe(true);
  expect(transform).toMatchObject({ x: 1_000, y: 2_000 });
});

it('drawing commits once, retains the inserted selection, and consumes only the ending click', () => {
  const f = fixture();
  f.editor.setTool('rectangle');
  f.controller.gestureStart(pointer(2, 2), true);
  f.controller.move(pointer(5, 4));
  expect(f.controller.draw).toBeDefined();
  expect(f.controller.drag).toBeUndefined();
  expect(activePage(f.editor.document).elements).toHaveLength(1);
  f.controller.gestureEnd(pointer(5, 4));
  expect(activePage(f.editor.document).elements).toHaveLength(2);
  expect(f.execute).toHaveBeenCalledOnce();
  expect(f.editor.selectedElements[0].id).toBe(activePage(f.editor.document).elements[1].id);
  expect(f.editor.tool).toBe('rectangle');
  expect(f.controller.consumeDrawClick()).toBe(true);
  expect(f.controller.consumeDrawClick()).toBe(false);
});

it('cancelling a drawing discards the band without inserting an element', () => {
  const f = fixture();
  f.editor.setTool('rectangle');
  f.controller.gestureStart(pointer(2, 2), true);
  f.controller.move(pointer(5, 4));
  f.controller.cancel(pointer(5, 4));
  f.controller.gestureEnd(pointer(5, 4));
  expect(f.controller.draw).toBeUndefined();
  expect(f.execute).not.toHaveBeenCalled();
  expect(f.controller.consumeDrawClick()).toBe(false);
});

it('keeps successive pen clicks and emits a cubic segment after a dragged node', () => {
  const f = fixture();
  f.editor.setTool('pen');
  f.controller.gestureStart(pointer(2, 2), true);
  f.controller.move(pointer(3, 3));
  f.controller.gestureEnd(pointer(3, 3));
  f.controller.gestureStart(pointer(5, 4), true);
  f.controller.gestureEnd(pointer(5, 4));
  f.controller.finishPen();
  const path = f.editor.selectedElements.at(-1);
  expect(path?.type).toBe('path');
  expect(path?.type === 'path' && path.commands.map((command) => command.kind)).toEqual(['M', 'C', 'L']);
});

it('closes a pen draft when the first node is clicked again', () => {
  const f = fixture();
  f.editor.setTool('pen');
  f.controller.gestureStart(pointer(2, 2), true);
  f.controller.gestureEnd(pointer(2, 2));
  f.controller.gestureStart(pointer(5, 4), true);
  f.controller.move(pointer(5.5, 4.5));
  f.controller.gestureEnd(pointer(5, 4));
  f.controller.gestureStart(pointer(2, 2), true);
  const path = f.editor.selectedElements.at(-1);
  expect(path?.type).toBe('path');
  expect(path?.type === 'path' && path.commands.at(-1)?.kind).toBe('Z');
});

it('keeps pen draft undo and redo outside document history', () => {
  const f = fixture();
  f.editor.setTool('pen');
  f.controller.gestureStart(pointer(1, 1), true);
  f.controller.gestureStart(pointer(2, 2), true);
  expect(f.execute).not.toHaveBeenCalled();
  expect(f.controller.undoDraft()).toBe(true);
  expect(f.controller.pen?.points).toHaveLength(1);
  expect(f.controller.redoDraft()).toBe(true);
  expect(f.controller.pen?.current?.x).toBe(2 * CANVAS_PX_PER_MM);
  expect(f.execute).not.toHaveBeenCalled();
});
