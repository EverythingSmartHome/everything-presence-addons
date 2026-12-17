import { createLShapePoints, createRectanglePoints, type RoomShapePoint } from './roomShapes.ts';

export type BasicRoomShapeKind = 'rectangle' | 'l-shape';

/** Parametric Basic Shapes selection. All lengths are in millimetres. */
export interface BasicRoomShapeSelection {
  kind: BasicRoomShapeKind;
  width: number;
  length: number;
  cutoutWidth: number;
  cutoutLength: number;
}

export type BasicRoomShapeUnits = 'metric' | 'imperial';

const MM_PER_FOOT = 304.8;

/**
 * Default preset sizes, in millimetres, for each display unit system.
 * Metric: 4 m x 4 m with a 1.5 m cut-out.
 * Imperial: 13 ft x 13 ft with a 5 ft cut-out (whole feet, comparable to 4 m / 1.5 m).
 */
const DEFAULT_DIMENSIONS_MM: Record<BasicRoomShapeUnits, Omit<BasicRoomShapeSelection, 'kind'>> = {
  metric: { width: 4000, length: 4000, cutoutWidth: 1500, cutoutLength: 1500 },
  imperial: {
    width: 13 * MM_PER_FOOT,
    length: 13 * MM_PER_FOOT,
    cutoutWidth: 5 * MM_PER_FOOT,
    cutoutLength: 5 * MM_PER_FOOT,
  },
};

export const basicRoomShapeDefaults = (
  kind: BasicRoomShapeKind,
  units: BasicRoomShapeUnits,
): BasicRoomShapeSelection => ({ kind, ...DEFAULT_DIMENSIONS_MM[units] });

export const pointsForBasicRoomShape = (selection: BasicRoomShapeSelection): RoomShapePoint[] => selection.kind === 'rectangle'
  ? createRectanglePoints(selection)
  : createLShapePoints(selection);

/** Resize one wall of a basic shape. `length` is in millimetres. */
export const resizeBasicRoomShapeWall = (
  selection: BasicRoomShapeSelection,
  segmentIndex: number,
  length: number,
): { points: RoomShapePoint[]; selection: BasicRoomShapeSelection } => {
  const next = { ...selection };
  if (selection.kind === 'rectangle') {
    if (segmentIndex === 0 || segmentIndex === 2) next.width = length;
    else next.length = length;
  } else {
    if (segmentIndex === 0) next.width = length;
    else if (segmentIndex === 1) next.length = length + selection.cutoutLength;
    else if (segmentIndex === 2) next.cutoutWidth = length;
    else if (segmentIndex === 3) next.cutoutLength = length;
    else if (segmentIndex === 4) next.width = length + selection.cutoutWidth;
    else next.length = length;
  }
  return { selection: next, points: pointsForBasicRoomShape(next) };
};
