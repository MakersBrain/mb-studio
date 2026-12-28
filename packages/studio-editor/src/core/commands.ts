// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  Bounds,
  ElementBase,
  GroupElement,
  Id,
  LabelDocument,
  LabelElement,
  PathCommand,
  Point,
  Story,
  Transform,
} from '../model/model.js';
import {
  activePage,
  documentsEqual,
  indexDocument,
  invalidateDocumentIndex,
  isEffectivelyLocked,
  parentGroup,
  storyOf,
  uuid,
} from '../model/model.js';
import {
  fromMicrometres,
  fromMillidegrees,
  toMicrometres,
  transformFromMm,
  transformInMm,
  type TransformMm,
} from '../model/units.js';
import type { Font, Resource, ResourceFile } from '../model/model.js';
import { adoptResource } from './resource-data.js';
import { fontHash } from './resources.js';
import { elementRootBounds, elementRootOffset } from './geometry/zones.js';
import {
  breakPathAt,
  closePathSubpaths,
  joinPathSubpaths,
  offsetPath,
  openPathSubpaths,
  rebasePathCommands,
  reversePath,
  setPathNodeKind,
  setPathSegmentKind,
  simplifyPath,
} from './geometry/path-operations.js';
import { withRuns, withText } from './text/text-runs.js';
import { missingFonts, withoutUnusedBuiltins } from './text/faces.js';
import { generatedPathCommands } from './geometry/canvas-geometry.js';

export interface Command {
  readonly label: string;
  /** Consecutive commands with the same key form one user-visible undo step. */
  readonly coalesceKey?: string;
  apply(document: LabelDocument): LabelDocument;
  /**
   * The elements the last `apply` copied: each new id with the id of the element it copies, so the values kept beside
   * the document by element id (the v5 carry, `core/v5-carry.ts`) follow the copy. Read after `apply`.
   */
  readonly copied?: ReadonlyMap<Id, Id>;
}
export interface CreatedElementCommand extends Command {
  /** Stable identity allocated when the command is created, for post-command selection. */
  readonly createdId: Id;
}
/**
 * Applies a mutation to a copy of the document. The active page, with its elements, and the output profiles are
 * cloned (story E3-14);
 * stories, resources, fonts, template and extensions are shared by reference and must
 * be replaced wholesale by the commands that change them, so undo entries do
 * not duplicate embedded images and fonts, and moving text does not copy its text. Returns the original document when
 * nothing changed so history can skip the command.
 *
 * Transforms are whole micrometres and millidegrees (story E3-10); a command computes in millimetres and degrees, the
 * units of its arguments, and rounds each value it writes once (`transformFromMm`, `moveBy`).
 *
 * A story goes with its frame (story E3-12): after the mutation, the stories no text frame shows any more go, and with
 * them the fonts of the built-in face that no story names (`withoutUnusedBuiltins`), so that deleting or converting a
 * frame deletes its story, and undo brings both back.
 */
export const changed = (document: LabelDocument, mutate: (copy: LabelDocument) => void): LabelDocument => {
  const page = activePage(document);
  const copy: LabelDocument = {
    ...document,
    pages: document.pages.map((item) => (item === page ? structuredClone(item) : item)),
    outputs: structuredClone(document.outputs),
  };
  mutate(copy);
  invalidateDocumentIndex(copy);
  fitGroupsToChildren(copy);
  keepStoriesWithFrames(copy, document);
  if (documentsEqual(document, copy)) return document;
  copy.modifiedAt = new Date().toISOString();
  return copy;
};
/**
 * Drops the stories no frame of `document` shows and, when its stories changed from `before`'s, the fonts of the
 * built-in face no story names any more.
 */
function keepStoriesWithFrames(document: LabelDocument, before: LabelDocument): void {
  const stories = document.stories;
  if (stories.length) {
    const shown = new Set<Id>();
    for (const element of activePage(document).elements) if (element.type === 'text') shown.add(element.story);
    if (stories.some((story) => !shown.has(story.id)))
      document.stories = stories.filter((story) => shown.has(story.id));
  }
  if (document.stories !== before.stories) document.fonts = withoutUnusedBuiltins(document.fonts, document.stories);
}
/**
 * What new text frames bring: their stories, and the fonts these name that the document may lack (story E3-12). A
 * font is added once by id.
 */
export interface TextContent {
  stories?: readonly Story[];
  fonts?: readonly LabelDocument['fonts'][number][];
}
/** Adds the stories and the fonts the document lacks of `content`. */
function addContent(document: LabelDocument, content: TextContent | undefined): void {
  if (content?.stories?.length) document.stories = [...document.stories, ...structuredClone(content.stories)];
  const fonts = missingFonts(document, content?.fonts ?? []);
  if (fonts.length) document.fonts = [...document.fonts, ...structuredClone(fonts)];
}
/** Group bounds are derived state: refit every group to its children after each command, innermost groups first. */
function fitGroupsToChildren(document: LabelDocument): void {
  const { byId, parent } = indexDocument(document);
  const depth = (element: LabelElement): number => {
    let level = 0;
    const seen = new Set<Id>([element.id]);
    for (let current = parent.get(element.id); current && !seen.has(current.id); current = parent.get(current.id)) {
      seen.add(current.id);
      level++;
    }
    return level;
  };
  const groups = activePage(document)
    .elements.filter((element) => element.type === 'group')
    .map((group) => ({ group, depth: depth(group) }))
    .sort((a, b) => b.depth - a.depth);
  for (const { group } of groups) {
    const children = group.children.flatMap((id) => {
      const child = byId.get(id);
      return child ? [child] : [];
    });
    if (!children.length) {
      group.transform = { ...group.transform, width: 0, height: 0 };
      continue;
    }
    const bounds = children.map((item) => elementRootBounds(document, item));
    const x = Math.min(...bounds.map((item) => item.x));
    const y = Math.min(...bounds.map((item) => item.y));
    const right = Math.max(...bounds.map((item) => item.x + item.width));
    const bottom = Math.max(...bounds.map((item) => item.y + item.height));
    const offset = elementRootOffset(document, group);
    group.transform = {
      ...group.transform,
      x: toMicrometres(x - offset.x),
      y: toMicrometres(y - offset.y),
      width: toMicrometres(right - x),
      height: toMicrometres(bottom - y),
    };
  }
}
/** Moves the transform by `delta`, in millimetres, rounding the new place once. */
function moveBy(transform: Transform, delta: Point): void {
  transform.x = toMicrometres(fromMicrometres(transform.x) + delta.x);
  transform.y = toMicrometres(fromMicrometres(transform.y) + delta.y);
}
const elementById = (doc: LabelDocument, id: Id): LabelElement => {
  const item = indexDocument(doc).byId.get(id);
  if (!item) throw new Error(`Unknown element ${id}`);
  return item;
};

/**
 * Checks the group rules the editor commands rely on (decision W2, rules 2 and 3 of `studio-v6.md`): each group's
 * `children` name elements of the document, none twice and not the group itself, no element is listed by two groups,
 * and groups form no cycle.
 */
export function assertGroupInvariants(document: LabelDocument): void {
  const elements = new Map(activePage(document).elements.map((element) => [element.id, element]));
  const groups = new Map(
    activePage(document)
      .elements.filter((element) => element.type === 'group')
      .map((group) => [group.id, group]),
  );
  const owner = new Map<Id, Id>();
  for (const group of groups.values()) {
    const children = new Set<Id>();
    for (const childId of group.children) {
      if (childId === group.id) throw new Error(`Group ${group.id} cannot contain itself`);
      if (children.has(childId)) throw new Error(`Group ${group.id} contains duplicate child ${childId}`);
      children.add(childId);
      if (!elements.has(childId)) throw new Error(`Group ${group.id} references missing child ${childId}`);
      const other = owner.get(childId);
      if (other) throw new Error(`Element ${childId} belongs to groups ${other} and ${group.id}`);
      owner.set(childId, group.id);
    }
  }
  const visiting = new Set<Id>();
  const visited = new Set<Id>();
  const visit = (group: GroupElement) => {
    if (visiting.has(group.id)) throw new Error(`Group cycle includes ${group.id}`);
    if (visited.has(group.id)) return;
    visiting.add(group.id);
    for (const childId of group.children) {
      const child = groups.get(childId);
      if (child) visit(child);
    }
    visiting.delete(group.id);
    visited.add(group.id);
  };
  for (const group of groups.values()) visit(group);
}

/**
 * Adds the element on top of the paint order, as the last of the list; a text frame comes with its story and the fonts
 * the story names (`content`).
 */
export const addElement = (element: LabelElement, content?: TextContent): Command => ({
  label: `Add ${element.type}`,
  apply: (doc) =>
    changed(doc, (copy) => {
      activePage(copy).elements.push(structuredClone(element));
      addContent(copy, content);
    }),
});
/**
 * Adds the elements on top of the paint order in one step, in their order, as a paste does: a pasted group and its
 * children come and go together, so one undo never leaves a group naming a child that is gone. Text frames come with
 * their stories and the fonts these name (`content`).
 */
export const addElements = (elements: readonly LabelElement[], content?: TextContent): Command => ({
  label: elements.length === 1 ? `Add ${elements[0].type}` : 'Add elements',
  apply: (doc) =>
    changed(doc, (copy) => {
      activePage(copy).elements.push(...structuredClone(elements));
      addContent(copy, content);
      assertGroupInvariants(copy);
    }),
});
/**
 * Takes the elements of `ids` out of the list and out of the groups that hold them. The children of a removed group
 * stay, at the root (story E3-09: no group lists them any more).
 */
function dropElements(document: LabelDocument, ids: ReadonlySet<Id>): void {
  activePage(document).elements = activePage(document).elements.filter((element) => !ids.has(element.id));
  for (const element of activePage(document).elements)
    if (element.type === 'group' && element.children.some((id) => ids.has(id)))
      element.children = element.children.filter((id) => !ids.has(id));
  invalidateDocumentIndex(document);
}
/** Puts each group's `children` in paint order, the order the editor keeps them in. */
function sortChildren(document: LabelDocument, groups: Iterable<GroupElement>): void {
  const order = new Map(activePage(document).elements.map((element, index) => [element.id, index]));
  const place = (id: Id) => order.get(id) ?? Number.POSITIVE_INFINITY;
  for (const group of groups) group.children.sort((a, b) => place(a) - place(b));
  invalidateDocumentIndex(document);
}
export const removeElements = (ids: Iterable<Id>): Command => {
  const selected = new Set(ids);
  return {
    label: 'Delete elements',
    apply: (doc) =>
      changed(doc, (copy) => {
        const placements = rootPlacements(copy);
        dropElements(copy, selected);
        restoreRootPlacements(copy, placements);
        assertGroupInvariants(copy);
      }),
  };
};
/**
 * Fields only dedicated commands change: identity, the group's children, a frame's story, and the v4 paint order and
 * group fields.
 */
const linkFields = ['id', 'type', 'children', 'story', 'zIndex', 'groupId', 'childIds'];
/** Sets fields of an element. A text frame's text and its settings are its story's: `editStory` changes them. */
export const patchElement = (id: Id, patch: Partial<LabelElement>): Command => ({
  label: 'Edit element',
  coalesceKey: `edit:${id}:${Object.keys(patch).sort().join(',')}`,
  apply: (doc) =>
    changed(doc, (copy) => {
      if (linkFields.some((key) => Object.hasOwn(patch, key)))
        throw new Error('Element identity, paint order and group links require a dedicated command');
      Object.assign(elementById(copy, id), structuredClone(patch));
    }),
});
/**
 * Replaces the story of the text frame `id` with what `edit` makes of it (story E3-12), adding the fonts of `fonts` the
 * document lacks, which the new story may name. `edit` returns a new story and leaves the one it is given as it is;
 * returning that one changes nothing. Consecutive commands with the same `coalesceKey` form one undo step.
 */
export const editStory = (
  id: Id,
  edit: (story: Story) => Story,
  options: { fonts?: readonly LabelDocument['fonts'][number][]; label?: string; coalesceKey?: string } = {},
): Command => ({
  label: options.label ?? 'Edit text',
  coalesceKey: options.coalesceKey,
  apply: (doc) =>
    changed(doc, (copy) => {
      const frame = elementById(copy, id);
      if (frame.type !== 'text') return;
      const index = copy.stories.findIndex((story) => story.id === frame.story);
      if (index < 0) return;
      const next = edit(copy.stories[index]);
      if (next === copy.stories[index]) return;
      copy.stories = copy.stories.map((story, at) =>
        at === index ? { ...structuredClone(next), id: story.id } : story,
      );
      const fonts = missingFonts(copy, options.fonts ?? []);
      if (fonts.length) copy.fonts = [...copy.fonts, ...structuredClone(fonts)];
    }),
});
/** Sets the text of the frame `id`, keeping the styles of what did not change (`withText`), as typing in the Inspector does. */
export const setStoryText = (id: Id, text: string): Command =>
  editStory(
    id,
    (story) => {
      if (story.text === text) return story;
      const next = withText(story, text);
      return withRuns(story, next.text, next.runs);
    },
    { coalesceKey: `edit:${id}:text` },
  );
export const joinLineElements = (ids: Iterable<Id>): Command => {
  const selected = [...new Set(ids)];
  return {
    label: 'Join lines into path',
    coalesceKey: `join-lines:${selected.sort().join(',')}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        const lines = activePage(copy).elements.filter(
          (element): element is LabelElement & { type: 'line' } =>
            selected.includes(element.id) && element.type === 'line',
        );
        if (lines.length < 2) return;
        const first = lines[0];
        const segments = lines.map((line) => {
          const root = elementRootBounds(copy, line);
          const { width, rotation } = transformInMm(line.transform);
          const radians = (rotation * Math.PI) / 180;
          const center = { x: root.x + root.width / 2, y: root.y + root.height / 2 };
          return [
            { x: center.x - (Math.cos(radians) * width) / 2, y: center.y - (Math.sin(radians) * width) / 2 },
            { x: center.x + (Math.cos(radians) * width) / 2, y: center.y + (Math.sin(radians) * width) / 2 },
          ] as [Point, Point];
        });
        const ordered: [Point, Point][] = [segments.shift()!];
        while (segments.length) {
          const tail = ordered[ordered.length - 1][1];
          let best = 0;
          let reverse = false;
          let distance = Number.POSITIVE_INFINITY;
          segments.forEach((segment, index) => {
            const startDistance = Math.hypot(segment[0].x - tail.x, segment[0].y - tail.y);
            const endDistance = Math.hypot(segment[1].x - tail.x, segment[1].y - tail.y);
            if (startDistance < distance) {
              best = index;
              reverse = false;
              distance = startDistance;
            }
            if (endDistance < distance) {
              best = index;
              reverse = true;
              distance = endDistance;
            }
          });
          const next = segments.splice(best, 1)[0];
          ordered.push(reverse ? [next[1], next[0]] : next);
        }
        const points = ordered.flat();
        const x = Math.min(...points.map((point) => point.x));
        const y = Math.min(...points.map((point) => point.y));
        const right = Math.max(...points.map((point) => point.x));
        const bottom = Math.max(...points.map((point) => point.y));
        const normalized = (point: Point): [number, number] => [
          (point.x - x) / Math.max(0.1, right - x),
          (point.y - y) / Math.max(0.1, bottom - y),
        ];
        const { fill: _fill, ...line } = first;
        const path = {
          ...line,
          type: 'path' as const,
          transform: transformFromMm({
            x,
            y,
            width: Math.max(0.1, right - x),
            height: Math.max(0.1, bottom - y),
            rotation: 0,
          }),
          commands: ordered.flatMap((segment, index) => [
            { kind: index === 0 ? ('M' as const) : ('L' as const), values: normalized(segment[0]) },
            { kind: 'L' as const, values: normalized(segment[1]) },
          ]),
          ...(first.stroke ? { stroke: { ...first.stroke, join: first.stroke.join ?? ('round' as const) } } : {}),
        };
        // The path takes the first line's place in the paint order and in its group.
        dropElements(copy, new Set(selected.filter((id) => id !== first.id)));
        activePage(copy).elements[activePage(copy).elements.findIndex((element) => element.id === first.id)] = path;
      }),
  };
};

/** Joins compatible path elements into the first path, retaining one identity and connecting subpaths. */
export const joinPathElements = (ids: Iterable<Id>): Command => {
  const selected = [...new Set(ids)];
  return {
    label: 'Join paths',
    coalesceKey: `join-paths:${selected.sort().join(',')}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        const paths = activePage(copy).elements.filter(
          (item): item is Extract<LabelElement, { type: 'path' }> => selected.includes(item.id) && item.type === 'path',
        );
        if (paths.length < 2 || paths.some((path) => path.transform.rotation !== paths[0].transform.rotation)) return;
        const first = paths[0];
        const radians = (fromMillidegrees(first.transform.rotation) * Math.PI) / 180;
        const worldPoint = (path: Extract<LabelElement, { type: 'path' }>, x: number, y: number): Point => {
          const box = transformInMm(path.transform);
          const local = { x: x * box.width, y: y * box.height };
          const center = { x: box.width / 2, y: box.height / 2 };
          const rotated = {
            x: center.x + Math.cos(radians) * (local.x - center.x) - Math.sin(radians) * (local.y - center.y),
            y: center.y + Math.sin(radians) * (local.x - center.x) + Math.cos(radians) * (local.y - center.y),
          };
          const offset = elementRootOffset(copy, path);
          return { x: box.x + offset.x + rotated.x, y: box.y + offset.y + rotated.y };
        };
        const parts = paths.map((path) =>
          path.commands.map((command) => {
            if (command.kind === 'Z') return { kind: 'Z' as const, values: [] as [] };
            const values: number[] = [];
            for (let index = 0; index < command.values.length; index += 2) {
              const point = worldPoint(path, command.values[index]!, command.values[index + 1]!);
              values.push(point.x, point.y);
            }
            return { kind: command.kind, values } as PathCommand;
          }),
        );
        const points = parts.flatMap((commands) =>
          commands.flatMap((command) => {
            const values = command.values;
            return Array.from({ length: values.length / 2 }, (_, index) => ({
              x: values[index * 2]!,
              y: values[index * 2 + 1]!,
            }));
          }),
        );
        if (!points.length) return;
        const left = Math.min(...points.map((point) => point.x)),
          top = Math.min(...points.map((point) => point.y));
        const width = Math.max(0.1, Math.max(...points.map((point) => point.x)) - left),
          height = Math.max(0.1, Math.max(...points.map((point) => point.y)) - top);
        const normalized = (value: number, minimum: number, extent: number) => (value - minimum) / extent;
        const commands: PathCommand[] = [];
        parts.forEach((part, partIndex) => {
          const transformed = part.map((command) => {
            if (command.kind === 'Z') return command;
            const values = command.values.map((value, index) =>
              normalized(value, index % 2 ? top : left, index % 2 ? height : width),
            );
            return { kind: command.kind, values } as PathCommand;
          });
          if (partIndex && commands.at(-1)?.kind !== 'Z') {
            const start = transformed.find((command) => command.kind === 'M');
            const previous = [...commands].reverse().find((command) => command.kind !== 'Z');
            if (start && previous) {
              const end =
                previous.kind === 'M' || previous.kind === 'L'
                  ? previous.values
                  : previous.kind === 'C'
                    ? previous.values.slice(-2)
                    : previous.values.slice(-2);
              commands.push({ kind: 'L', values: [start.values[0]!, start.values[1]!] });
              if (Math.hypot((end[0]! - start.values[0]!) * width, (end[1]! - start.values[1]!) * height) < 0.001)
                commands.pop();
            }
          }
          commands.push(...transformed);
        });
        first.commands = commands;
        first.transform = transformFromMm({
          x: left - elementRootOffset(copy, first).x,
          y: top - elementRootOffset(copy, first).y,
          width,
          height,
          rotation: 0,
        });
        dropElements(copy, new Set(selected.filter((id) => id !== first.id)));
      }),
  };
};
export const pathOperation = (
  id: Id,
  operation:
    | { kind: 'simplify'; toleranceMm: number }
    | { kind: 'offset' | 'inset'; distanceMm: number }
    | { kind: 'reverse' | 'join' | 'close' | 'open' }
    | { kind: 'corner' | 'smooth' | 'symmetric'; commandIndex: number }
    | { kind: 'line' | 'curve'; commandIndex: number }
    | { kind: 'break'; commandIndex: number },
): Command => ({
  label:
    operation.kind === 'simplify'
      ? 'Simplify path'
      : operation.kind === 'offset'
        ? 'Offset path'
        : operation.kind === 'inset'
          ? 'Inset path'
          : operation.kind === 'reverse'
            ? 'Reverse path'
            : operation.kind === 'join'
              ? 'Join path subpaths'
              : operation.kind === 'break'
                ? 'Break path'
                : `${operation.kind[0].toUpperCase()}${operation.kind.slice(1)} path node`,
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path') throw new Error('Path operations require a path element.');
      if (isEffectivelyLocked(copy, element)) return;
      const box = transformInMm(element.transform);
      const result =
        operation.kind === 'reverse'
          ? { commands: reversePath(element.commands) }
          : operation.kind === 'join'
            ? { commands: joinPathSubpaths(element.commands) }
            : operation.kind === 'close'
              ? { commands: closePathSubpaths(element.commands) }
              : operation.kind === 'open'
                ? { commands: openPathSubpaths(element.commands) }
                : operation.kind === 'break'
                  ? { commands: breakPathAt(element.commands, operation.commandIndex) }
                  : operation.kind === 'line' || operation.kind === 'curve'
                    ? { commands: setPathSegmentKind(element.commands, operation.commandIndex, operation.kind) }
                    : operation.kind === 'corner' || operation.kind === 'smooth' || operation.kind === 'symmetric'
                      ? { commands: setPathNodeKind(element.commands, operation.commandIndex, operation.kind) }
                      : operation.kind === 'simplify'
                        ? simplifyPath(element.commands, box.width, box.height, operation.toleranceMm)
                        : offsetPath(
                            element.commands,
                            box,
                            (operation.kind === 'inset' ? -1 : 1) *
                              ('distanceMm' in operation ? operation.distanceMm : 0),
                          );
      element.commands = result.commands;
      if (result.bounds) element.transform = transformFromMm({ ...box, ...result.bounds });
    }),
});
export const insertPathNode = (id: Id, afterCommandIndex: number, point: Point): Command => ({
  label: 'Add path node',
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path') throw new Error('Path nodes require a path element.');
      if (isEffectivelyLocked(copy, element)) return;
      const index = Math.max(0, Math.min(element.commands.length - 1, Math.round(afterCommandIndex)));
      const command = element.commands[index];
      if (!command || (command.kind !== 'M' && command.kind !== 'L' && command.kind !== 'C'))
        throw new Error('Add nodes requires a drawable segment.');
      if (command.kind === 'C') {
        const previous = [...element.commands]
          .slice(0, index)
          .reverse()
          .find((item) => item.kind === 'M' || item.kind === 'L' || item.kind === 'C');
        const p0 =
          previous?.kind === 'C'
            ? [previous.values[4], previous.values[5]]
            : previous?.kind === 'M' || previous?.kind === 'L'
              ? previous.values
              : [0, 0];
        const [x1, y1, x2, y2, x3, y3] = command.values;
        const q0 = [(p0[0] + x1) / 2, (p0[1] + y1) / 2];
        const q1 = [(x1 + x2) / 2, (y1 + y2) / 2];
        const q2 = [(x2 + x3) / 2, (y2 + y3) / 2];
        const r0 = [(q0[0] + q1[0]) / 2, (q0[1] + q1[1]) / 2];
        const r1 = [(q1[0] + q2[0]) / 2, (q1[1] + q2[1]) / 2];
        const mid = [(r0[0] + r1[0]) / 2, (r0[1] + r1[1]) / 2] as [number, number];
        element.commands.splice(
          index,
          1,
          { kind: 'C', values: [q0[0], q0[1], r0[0], r0[1], mid[0], mid[1]] },
          { kind: 'C', values: [r1[0], r1[1], q2[0], q2[1], x3, y3] },
        );
      } else {
        element.commands.splice(index + 1, 0, { kind: 'L', values: [point.x, point.y] });
      }
    }),
});
export const deletePathNode = (id: Id, commandIndex: number): Command => ({
  label: 'Delete path node',
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path') throw new Error('Path nodes require a path element.');
      if (isEffectivelyLocked(copy, element)) return;
      const index = Math.round(commandIndex);
      const command = element.commands[index];
      if (!command || command.kind === 'M' || command.kind === 'Z')
        throw new Error('The start of a subpath cannot be deleted.');
      element.commands.splice(index, 1);
    }),
});
export const movePathNodes = (
  id: Id,
  nodes: { commandIndex: number; valueOffset: number }[],
  delta: Point,
): Command => ({
  label: 'Move path nodes',
  coalesceKey: `move-path-nodes:${id}`,
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path' || isEffectivelyLocked(copy, element)) return;
      const box = transformInMm(element.transform);
      for (const node of nodes) {
        const command = element.commands[node.commandIndex];
        if (!command || command.kind === 'Z') continue;
        command.values[node.valueOffset] = (command.values[node.valueOffset] ?? 0) + delta.x / Math.max(0.1, box.width);
        command.values[node.valueOffset + 1] =
          (command.values[node.valueOffset + 1] ?? 0) + delta.y / Math.max(0.1, box.height);
      }
      const rebased = rebasePathCommands(element.commands, element.transform);
      element.commands = rebased.commands;
      element.transform = rebased.transform;
    }),
});
/** Puts `replacement` in the place of the element `id`, as converting text to outlines does; a frame's story goes with it. */
export const replaceElement = (id: Id, replacement: LabelElement): Command => ({
  label: 'Convert element',
  apply: (doc) =>
    changed(doc, (copy) => {
      const index = activePage(copy).elements.findIndex((element) => element.id === id);
      if (index < 0) throw new Error(`Unknown element ${id}`);
      activePage(copy).elements[index] = structuredClone(replacement);
    }),
});
export const regenerateGeneratedPath = (id: Id): Command => ({
  label: 'Regenerate generated path',
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path' || !element.generator || isEffectivelyLocked(copy, element)) return;
      element.commands = generatedPathCommands(element.generator);
    }),
});
export const updateGeneratedPath = (
  id: Id,
  generator: NonNullable<Extract<LabelElement, { type: 'path' }>['generator']>,
): Command => ({
  label: 'Update generated path settings',
  coalesceKey: `update-generated-path:${id}`,
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path' || isEffectivelyLocked(copy, element)) return;
      element.generator = structuredClone(generator);
      element.commands = generatedPathCommands(generator);
    }),
});
export const convertGeneratedPath = (id: Id): Command => ({
  label: 'Convert generated path',
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type === 'path' && element.generator && !isEffectivelyLocked(copy, element)) delete element.generator;
    }),
});
/** Replaces the transform of each element of `ids`; `transform` reads and returns it in millimetres and degrees. */
export const transformElements = (
  ids: Iterable<Id>,
  transform: (current: TransformMm, element: LabelElement) => TransformMm,
  operation = 'transform',
): Command => {
  const selected = new Set(ids);
  const coalesceKey = `${operation}:${[...selected].sort().join(',')}`;
  return {
    label: 'Transform elements',
    coalesceKey,
    apply: (doc) =>
      changed(doc, (copy) =>
        activePage(copy).elements.forEach((element) => {
          if (selected.has(element.id) && !isEffectivelyLocked(copy, element))
            element.transform = transformFromMm(transform(transformInMm(element.transform), element));
        }),
      ),
  };
};
export const moveElements = (ids: Iterable<Id>, delta: Point): Command => {
  const selected = [...new Set(ids)];
  const coalesceKey = `move:${[...selected].sort().join(',')}`;
  return {
    label: 'Move elements',
    coalesceKey,
    apply: (doc) =>
      changed(doc, (copy) => {
        const moving = new Set<Id>();
        const include = (id: Id) => {
          if (moving.has(id)) return;
          const element = elementById(copy, id);
          moving.add(id);
          if (element.type === 'group') element.children.forEach(include);
        };
        selected.forEach(include);
        activePage(copy).elements.forEach((element) => {
          if (moving.has(element.id) && !isEffectivelyLocked(copy, element)) moveBy(element.transform, delta);
        });
      }),
  };
};
/**
 * Gives `id` the size `size`, its top-left corner at `origin` when given. A line is the segment across the middle of
 * its box (story E3-52): it takes only the width, its length, and keeps its height, which is none for a line the editor
 * made, so it stays on its row whatever height it is given; one whose box has a height, as a drawn line of an older file
 * has, does not jump to the middle of a box of another height.
 */
export const resizeElement = (id: Id, size: { width: number; height: number }, origin?: Point): Command =>
  transformElements(
    [id],
    (current, element) => {
      const at = { ...current, ...(origin ?? {}) };
      if (element.type === 'line') return { ...at, width: Math.max(0.1, size.width) };
      return { ...at, width: Math.max(0.1, size.width), height: Math.max(0.1, size.height) };
    },
    'resize',
  );
export const resizeElements = (ids: Iterable<Id>, bounds: Bounds): Command => {
  const selected = [...new Set(ids)];
  return {
    label: 'Resize elements',
    coalesceKey: `resize:${[...selected].sort().join(',')}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        const roots = topLevelSelection(copy, selected);
        const items = roots.map((id) => elementById(copy, id)).filter((item) => !isEffectivelyLocked(copy, item));
        if (!items.length) return;
        const source = unionBounds(items.map((item) => elementRootBounds(copy, item)));
        const scaleX = bounds.width / Math.max(0.1, source.width);
        const scaleY = bounds.height / Math.max(0.1, source.height);
        const resizing = descendantIds(
          copy,
          items.map((item) => item.id),
        );
        activePage(copy).elements.forEach((element) => {
          if (!resizing.has(element.id) || isEffectivelyLocked(copy, element)) return;
          const transform = transformInMm(element.transform);
          const offset = elementRootOffset(copy, element);
          transform.x = bounds.x + (transform.x + offset.x - source.x) * scaleX - offset.x;
          transform.width = Math.max(0.1, transform.width * scaleX);
          if (element.type === 'line') {
            // A line keeps its height, which is none (story E3-52), about its middle scaled from the selection's, so a
            // line resized alone stays on its row.
            const middle = transform.y + transform.height / 2 + offset.y - (source.y + source.height / 2);
            transform.y = bounds.y + bounds.height / 2 + middle * scaleY - offset.y - transform.height / 2;
          } else {
            transform.y = bounds.y + (transform.y + offset.y - source.y) * scaleY - offset.y;
            transform.height = Math.max(0.1, transform.height * scaleY);
          }
          element.transform = transformFromMm(transform);
        });
      }),
  };
};
export const rotateElements = (ids: Iterable<Id>, degrees: number): Command =>
  transformElements(ids, (current) => ({ ...current, rotation: ((degrees % 360) + 360) % 360 }), 'rotate');
export const rotateSelection = (ids: Iterable<Id>, center: Point, degrees: number): Command => {
  const selected = new Set(ids);
  return {
    label: 'Rotate selection',
    coalesceKey: `rotate:${[...selected].sort().join(',')}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        activePage(copy).elements.forEach((element) => {
          if (!selected.has(element.id) || element.type === 'group' || isEffectivelyLocked(copy, element)) return;
          const root = elementRootBounds(copy, element);
          const radians = (degrees * Math.PI) / 180;
          const itemCenter = { x: root.x + root.width / 2, y: root.y + root.height / 2 };
          const rotated = {
            x: center.x + Math.cos(radians) * (itemCenter.x - center.x) - Math.sin(radians) * (itemCenter.y - center.y),
            y: center.y + Math.sin(radians) * (itemCenter.x - center.x) + Math.cos(radians) * (itemCenter.y - center.y),
          };
          const offset = elementRootOffset(copy, element);
          const transform = transformInMm(element.transform);
          transform.x = rotated.x - transform.width / 2 - offset.x;
          transform.y = rotated.y - transform.height / 2 - offset.y;
          transform.rotation = (((transform.rotation + degrees) % 360) + 360) % 360;
          element.transform = transformFromMm(transform);
        });
      }),
  };
};
/**
 * Copies the elements of `ids`, with everything inside a copied group, above their sources in the paint order (story
 * E3-09). Each copied tree goes in one block just above the topmost element of its source, in the order of its source,
 * so a copied group paints above the whole of the original, as a duplicate does in Figma, Illustrator and Affinity. A
 * copied group holds the copies of its children; the copy of an element whose group is not copied joins that group.
 */
export const duplicateElements = (ids: Iterable<Id>, offset: Point = { x: 1, y: 1 }): Command => {
  const selected = new Set(ids);
  const copied = new Map<Id, Id>();
  return {
    label: 'Duplicate elements',
    copied,
    apply: (doc) =>
      changed(doc, (copy) => {
        copied.clear();
        const sources = descendantIds(copy, selected);
        const replacements = new Map([...sources].map((id) => [id, uuid()]));
        const parents = new Map([...sources].map((id) => [id, parentGroup(copy, id)]));
        // The root of each copied tree: the source the walk up meets last before leaving what is copied.
        const roots = new Map<Id, Id>();
        const rootOf = (id: Id): Id => {
          let root = roots.get(id);
          if (root === undefined) {
            const parent = parents.get(id);
            root = parent && sources.has(parent.id) ? rootOf(parent.id) : id;
            roots.set(id, root);
          }
          return root;
        };
        // One pass in paint order: each tree's copies in the order of their sources, and the topmost of its sources.
        const trees = new Map<Id, LabelElement[]>();
        const tops = new Map<Id, Id>();
        // A copied frame shows a copy of its story, with the frame's new id (story E3-12). The copy shares the source's
        // defaults and runs: commands replace a story whole and never change one in place, as for the fonts.
        const stories: Story[] = [];
        for (const item of activePage(copy).elements) {
          if (!sources.has(item.id)) continue;
          const duplicate = structuredClone(item);
          duplicate.id = replacements.get(item.id)!;
          copied.set(duplicate.id, item.id);
          duplicate.name = `${item.name} copy`;
          moveBy(duplicate.transform, offset);
          if (duplicate.type === 'group') duplicate.children = duplicate.children.map((id) => replacements.get(id)!);
          if (duplicate.type === 'text') {
            const story = storyOf(copy, duplicate);
            duplicate.story = duplicate.id;
            if (story) stories.push({ ...story, id: duplicate.id });
          }
          const root = rootOf(item.id);
          const tree = trees.get(root);
          if (tree) tree.push(duplicate);
          else trees.set(root, [duplicate]);
          tops.set(root, item.id);
        }
        if (stories.length) copy.stories = [...copy.stories, ...stories];
        // Each copied tree goes just above the topmost element of its source.
        const blocks = new Map([...trees].map(([root, tree]) => [tops.get(root)!, tree]));
        activePage(copy).elements = activePage(copy).elements.flatMap((item) => [item, ...(blocks.get(item.id) ?? [])]);
        invalidateDocumentIndex(copy);
        const joined = new Set<GroupElement>();
        for (const [id, parent] of parents)
          if (parent && !sources.has(parent.id)) {
            parent.children.push(replacements.get(id)!);
            joined.add(parent);
          }
        sortChildren(copy, joined);
        assertGroupInvariants(copy);
      }),
  };
};
export const setVisibility = (ids: Iterable<Id>, visible: boolean): Command => bulkPatch(ids, { visible });
export const setLocked = (ids: Iterable<Id>, locked: boolean): Command => bulkPatch(ids, { locked });
export const bulkPatch = (ids: Iterable<Id>, patch: Partial<Pick<ElementBase, 'visible' | 'locked'>>): Command => {
  const selected = new Set(ids);
  return {
    label: 'Edit elements',
    apply: (doc) =>
      changed(doc, (copy) =>
        activePage(copy).elements.forEach((item) => {
          if (selected.has(item.id)) Object.assign(item, structuredClone(patch));
        }),
      ),
  };
};
export type Alignment = 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom';
export const alignElements = (ids: Iterable<Id>, alignment: Alignment): Command => {
  const selected = new Set(ids);
  return {
    label: `Align ${alignment}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        const items = activePage(copy).elements.filter(
          (item) => selected.has(item.id) && !isEffectivelyLocked(copy, item),
        );
        if (items.length < 2) return;
        const boxes = items.map((item) => transformInMm(item.transform));
        const left = Math.min(...boxes.map((box) => box.x));
        const right = Math.max(...boxes.map((box) => box.x + box.width));
        const top = Math.min(...boxes.map((box) => box.y));
        const bottom = Math.max(...boxes.map((box) => box.y + box.height));
        items.forEach((item, index) => {
          const t = boxes[index];
          if (alignment === 'left') t.x = left;
          if (alignment === 'right') t.x = right - t.width;
          if (alignment === 'center-x') t.x = (left + right - t.width) / 2;
          if (alignment === 'top') t.y = top;
          if (alignment === 'bottom') t.y = bottom - t.height;
          if (alignment === 'center-y') t.y = (top + bottom - t.height) / 2;
          item.transform = transformFromMm(t);
        });
      }),
  };
};
/** Aligns each selected top-level element (or group subtree) inside an explicit label/zone boundary. */
export const alignElementsToBounds = (ids: Iterable<Id>, alignment: Alignment, bounds: Bounds): Command => {
  const selected = [...new Set(ids)];
  return {
    label: `Align ${alignment} to boundary`,
    apply: (doc) =>
      changed(doc, (copy) => {
        for (const id of topLevelSelection(copy, selected)) {
          const item = elementById(copy, id);
          if (isEffectivelyLocked(copy, item)) continue;
          const root = elementRootBounds(copy, item);
          const delta = { x: 0, y: 0 };
          if (alignment === 'left') delta.x = bounds.x - root.x;
          if (alignment === 'right') delta.x = bounds.x + bounds.width - root.x - root.width;
          if (alignment === 'center-x') delta.x = bounds.x + (bounds.width - root.width) / 2 - root.x;
          if (alignment === 'top') delta.y = bounds.y - root.y;
          if (alignment === 'bottom') delta.y = bounds.y + bounds.height - root.y - root.height;
          if (alignment === 'center-y') delta.y = bounds.y + (bounds.height - root.height) / 2 - root.y;
          const moving = descendantIds(copy, [id]);
          activePage(copy).elements.forEach((element) => {
            if (!moving.has(element.id) || isEffectivelyLocked(copy, element)) return;
            moveBy(element.transform, delta);
          });
        }
      }),
  };
};
export const distributeElements = (ids: Iterable<Id>, axis: 'horizontal' | 'vertical'): Command => {
  const selected = new Set(ids);
  return {
    label: `Distribute ${axis}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        const items = activePage(copy)
          .elements.filter((item) => selected.has(item.id) && !isEffectivelyLocked(copy, item))
          .sort((a, b) => (axis === 'horizontal' ? a.transform.x - b.transform.x : a.transform.y - b.transform.y));
        if (items.length < 3) return;
        const boxes = new Map(items.map((item) => [item, transformInMm(item.transform)]));
        const position = (item: LabelElement) => (axis === 'horizontal' ? boxes.get(item)!.x : boxes.get(item)!.y);
        const extent = (item: LabelElement) =>
          axis === 'horizontal' ? boxes.get(item)!.width : boxes.get(item)!.height;
        const space =
          (position(items.at(-1)!) +
            extent(items.at(-1)!) -
            position(items[0]) -
            items.reduce((sum, item) => sum + extent(item), 0)) /
          (items.length - 1);
        let cursor = position(items[0]) + extent(items[0]) + space;
        for (const item of items.slice(1, -1)) {
          if (axis === 'horizontal') item.transform.x = toMicrometres(cursor);
          else item.transform.y = toMicrometres(cursor);
          cursor += extent(item) + space;
        }
      }),
  };
};
/**
 * Moves the element to `index` in the paint order (0 is the bottom), clamped to the list, and keeps its group's
 * `children` in paint order. The element moves alone: a group's children keep their places (story E3-09).
 */
function moveInPaintOrder(document: LabelDocument, id: Id, index: number): void {
  const item = elementById(document, id);
  const current = activePage(document).elements.indexOf(item);
  const next = Math.max(0, Math.min(activePage(document).elements.length - 1, Math.round(index)));
  if (next === current) return;
  const elements = activePage(document).elements.filter((element) => element !== item);
  elements.splice(next, 0, item);
  activePage(document).elements = elements;
  invalidateDocumentIndex(document);
  const parent = parentGroup(document, id);
  if (parent) sortChildren(document, [parent]);
}
/** Moves the element through the paint order: one step up or down, or to the top or the bottom of the list. */
export const reorderElement = (id: Id, target: 'front' | 'back' | 'forward' | 'backward'): Command => ({
  label: `Move ${target}`,
  apply: (doc) =>
    changed(doc, (copy) => {
      const current = activePage(copy).elements.indexOf(elementById(copy, id));
      const next =
        target === 'front'
          ? activePage(copy).elements.length - 1
          : target === 'back'
            ? 0
            : target === 'forward'
              ? current + 1
              : current - 1;
      moveInPaintOrder(copy, id, next);
    }),
});
/**
 * Moves the element to `position` in the paint order, counted from 1 at the bottom, as the inspector's Layer field
 * shows it (story E3-09). A position outside the list moves it to the nearest end.
 */
export const moveToPaintPosition = (id: Id, position: number): Command => ({
  label: 'Move to layer',
  coalesceKey: `paint-position:${id}`,
  apply: (doc) => changed(doc, (copy) => moveInPaintOrder(copy, id, position - 1)),
});
export const groupElements = (ids: Iterable<Id>): CreatedElementCommand => {
  const selected = [...new Set(ids)];
  const createdId = uuid();
  return {
    label: 'Group elements',
    createdId,
    apply: (doc) =>
      changed(doc, (copy) => {
        if (selected.length < 2) return;
        const children = selected.map((id) => elementById(copy, id));
        if (children.some((item) => parentGroup(copy, item.id)))
          throw new Error('Ungroup nested elements before grouping them again');
        const bounds = children.map((item) => elementRootBounds(copy, item));
        const x = Math.min(...bounds.map((item) => item.x));
        const y = Math.min(...bounds.map((item) => item.y));
        const right = Math.max(...bounds.map((item) => item.x + item.width));
        const bottom = Math.max(...bounds.map((item) => item.y + item.height));
        // The group goes just above its topmost child; the children keep their places in the paint order.
        const top = Math.max(...children.map((item) => activePage(copy).elements.indexOf(item)));
        const group: GroupElement = {
          id: createdId,
          type: 'group',
          name: 'Group',
          children: [...selected],
          transform: transformFromMm({ x, y, width: right - x, height: bottom - y, rotation: 0 }),
          visible: true,
          locked: false,
        };
        activePage(copy).elements.splice(top + 1, 0, group);
        sortChildren(copy, [group]);
        assertGroupInvariants(copy);
      }),
  };
};
const isInside = (document: LabelDocument, id: Id, ancestorId: Id): boolean => {
  const seen = new Set<Id>([id]);
  for (
    let parent = parentGroup(document, id);
    parent && !seen.has(parent.id);
    parent = parentGroup(document, parent.id)
  ) {
    if (parent.id === ancestorId) return true;
    seen.add(parent.id);
  }
  return false;
};
/** Group changes can change inherited zone origins for an entire subtree. */
function rootPlacements(document: LabelDocument): Map<Id, Point> {
  return new Map(activePage(document).elements.map((element) => [element.id, elementRootBounds(document, element)]));
}
function restoreRootPlacements(document: LabelDocument, placements: Map<Id, Point>): void {
  invalidateDocumentIndex(document);
  for (const element of activePage(document).elements) {
    const previous = placements.get(element.id);
    if (!previous) continue;
    const offset = elementRootOffset(document, element);
    element.transform.x = toMicrometres(previous.x - offset.x);
    element.transform.y = toMicrometres(previous.y - offset.y);
  }
}
/** Adds an empty group on top of the paint order, so elements can be dropped into it from the layer list. */
export const createGroup = (name = 'Group'): CreatedElementCommand => {
  const createdId = uuid();
  return {
    label: 'Add group',
    createdId,
    apply: (doc) =>
      changed(doc, (copy) => {
        activePage(copy).elements.push({
          id: createdId,
          type: 'group',
          name,
          children: [],
          transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
          visible: true,
          locked: false,
        });
        assertGroupInvariants(copy);
      }),
  };
};
/**
 * Moves elements into a group, or to the root when `groupId` is undefined, keeping their placement on the label and
 * their places in the paint order; the target's `children` stay in paint order.
 */
export const moveToGroup = (ids: Iterable<Id>, groupId: Id | undefined): Command => {
  const moved = [...new Set(ids)];
  return {
    label: groupId ? 'Move into group' : 'Move out of group',
    apply: (doc) =>
      changed(doc, (copy) => {
        const placements = rootPlacements(copy);
        const target = groupId ? elementById(copy, groupId) : undefined;
        if (target && target.type !== 'group') throw new Error(`Target ${target.id} is not a group`);
        // Moving elements into the target never changes the target's own groups, so every check reads one index.
        const moving = new Set<Id>();
        for (const id of moved) {
          elementById(copy, id);
          if (target && (id === target.id || isInside(copy, target.id, id)))
            throw new Error('A group cannot be moved into itself');
          if (parentGroup(copy, id)?.id !== groupId) moving.add(id);
        }
        if (!moving.size) return;
        for (const element of activePage(copy).elements)
          if (element.type === 'group' && element.children.some((child) => moving.has(child)))
            element.children = element.children.filter((child) => !moving.has(child));
        if (target?.type === 'group') {
          target.children.push(...moving);
          sortChildren(copy, [target]);
        } else invalidateDocumentIndex(copy);
        restoreRootPlacements(copy, placements);
        assertGroupInvariants(copy);
      }),
  };
};
/**
 * Removes the group and gives its children to the group around it, or to the root; every element keeps its place on
 * the label and in the paint order.
 */
export const ungroup = (groupId: Id): Command => ({
  label: 'Ungroup elements',
  apply: (doc) =>
    changed(doc, (copy) => {
      const group = elementById(copy, groupId);
      if (group.type !== 'group') return;
      const placements = rootPlacements(copy);
      const parent = parentGroup(copy, groupId);
      if (parent) parent.children = parent.children.flatMap((id) => (id === groupId ? group.children : [id]));
      activePage(copy).elements = activePage(copy).elements.filter((item) => item.id !== groupId);
      invalidateDocumentIndex(copy);
      if (parent) sortChildren(copy, [parent]);
      restoreRootPlacements(copy, placements);
      assertGroupInvariants(copy);
    }),
});
export const updateDocument = (
  patch: Partial<Omit<LabelDocument, 'version' | 'pages' | 'stories' | 'resources' | 'fonts'>>,
  coalesceKey?: string,
): Command => ({
  label: 'Edit document',
  coalesceKey,
  apply: (doc) => changed(doc, (copy) => Object.assign(copy, structuredClone(patch))),
});

function topLevelSelection(document: LabelDocument, ids: Iterable<Id>): Id[] {
  const selected = new Set(ids);
  return [...selected].filter((id) => {
    elementById(document, id);
    const seen = new Set<Id>([id]);
    for (
      let parent = parentGroup(document, id);
      parent && !seen.has(parent.id);
      parent = parentGroup(document, parent.id)
    ) {
      if (selected.has(parent.id)) return false;
      seen.add(parent.id);
    }
    return true;
  });
}

function descendantIds(document: LabelDocument, ids: Iterable<Id>): Set<Id> {
  const result = new Set<Id>();
  const include = (id: Id) => {
    if (result.has(id)) return;
    const item = elementById(document, id);
    result.add(id);
    if (item.type === 'group') item.children.forEach(include);
  };
  for (const id of ids) include(id);
  return result;
}

/** The box around `boxes`, in their unit. */
function unionBounds(boxes: Bounds[]): Bounds {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x, y, width: right - x, height: bottom - y };
}
/**
 * Resources are keyed by their SHA-256 (W6, story E3-13): the same bytes inserted twice are one resource, with the name
 * and origin of the first insert, and each element that shows them keeps its own name. A resource given with its bytes
 * (a `ResourceFile`) puts them into the index of `core/resource-data.ts` when the command is made, and the document
 * keeps the resource without them (story E3-20).
 */
export const addResource = (file: Resource | ResourceFile): Command => {
  const resource = adoptResource(file);
  return {
    label: 'Import asset',
    apply: (doc) =>
      changed(doc, (copy) => {
        if (!copy.resources.some((item) => item.sha256 === resource.sha256))
          copy.resources = [...copy.resources, structuredClone(resource)];
      }),
  };
};
/**
 * Embeds `font` with the resource that holds its bytes (`font.source`), both once by hash: a font whose bytes the
 * document already has as a font is not added, and an element names that font instead, as `addFont` did before E3-13.
 * Bytes given with the resource go into the index, as for `addResource`.
 */
export const addFont = (font: Font, file: Resource | ResourceFile): Command => {
  const resource = adoptResource(file);
  return {
    label: 'Import font',
    apply: (doc) =>
      changed(doc, (copy) => {
        if (copy.fonts.some((item) => fontHash(item) === fontHash(font))) return;
        if (!copy.resources.some((item) => item.sha256 === resource.sha256))
          copy.resources = [...copy.resources, structuredClone(resource)];
        copy.fonts = [...copy.fonts, structuredClone(font)];
      }),
  };
};
