import { zoneHandleUnit } from '../utils/zoneHandleSettings';
import {
  CANVAS_LABEL_FONT_PX,
  HOVER_LABEL_HEIGHT_PX,
  PLANNED_LABEL_FONT_PX,
  WALL_LABEL_HEIGHT_PX,
  deviceMarkerPx,
  labelBoxPx,
  svgPointToElementPx,
} from '../utils/canvasLabelSizing';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FurnitureInstance, Door } from '../api/types';
import { getFurnitureIcon } from '../furniture/icons';
import { CustomFurniturePreview, getCustomFurnitureType } from '../furniture/customVisual';
import { FloorMaterialDefs, getFloorFill } from './FloorMaterials';
import { useThemeContext } from '../contexts/ThemeContext';
import { useCustomAssets } from '../hooks/useCustomAssets';
import { formatLengthLabel } from '../utils/lengthLabels';
import { getDoorGeometry } from '../utils/doorGeometry';
import { canvasLayerProps } from '../utils/canvasLayers';
import { canPlaceDoorOnSegment } from '../utils/lockState';

export interface Point {
  x: number;
  y: number;
}

export interface DevicePlacement {
  x: number;
  y: number;
  rotationDeg?: number;
  mountType?: 'wall' | 'ceiling';
  heightMm?: number;
  pitchDeg?: number;
  coveragePresetId?: string;
  horizontalFovDeg?: number;
  verticalFovDeg?: number;
  /** Position-only lock: the icon cannot be dragged, but rotation still applies. */
  locked?: boolean;
}

interface RoomCanvasProps {
  points: Point[];
  onChange: (points: Point[]) => void;
  onAddPoint?: (point: Point) => void;
  onCanvasClick?: (point: Point) => void;
  onCanvasMove?: (point: Point) => void;
  onCanvasRelease?: () => void;
  rangeMm?: number;
  gridSpacingMm?: number;
  height?: number | string;
  snapGridMm?: number;
  displayUnits?: 'metric' | 'imperial';
  zoom?: number;
  devicePlacement?: DevicePlacement;
  onDeviceChange?: (placement: DevicePlacement) => void;
  /** Fired on a click that did not turn into a drag - opens the device settings. */
  onDeviceClick?: () => void;
  fieldOfViewDeg?: number;
  maxRangeMeters?: number;
  deviceIconUrl?: string;
  clipRadarToWalls?: boolean;
  showRadar?: boolean;
  heightCoverage?: {
    enabled: boolean;
    heightMm: number;
    pitchDeg: number;
    horizontalFovDeg: number;
    verticalFovDeg: number;
    maxRangeMeters?: number;
  };
  panOffsetMm?: { x: number; y: number };
  onPanChange?: (offset: { x: number; y: number }) => void;
  onZoomChange?: (zoom: number) => void;
  touchPanEnabled?: boolean;
  onDragStateChange?: (isDragging: boolean) => void;
  previewFrom?: Point | null;
  previewTo?: Point | null;
  onSegmentHover?: (index: number | null) => void;
  onSegmentSelect?: (index: number | null) => void;
  hoveredSegment?: number | null;
  selectedSegment?: number | null;
  onSegmentDragStart?: (index: number, start: Point) => void;
  onEndpointDragStart?: (segment: number, endpoint: 'start' | 'end', start: Point) => void;
  onSegmentInsert?: (segmentIndex: number, point: Point) => void;
  renderOverlay?: (ctx: {
    screenPixelUnit: number;
    toCanvas: (p: Point) => { x: number; y: number };
    fromCanvas: (x: number, y: number) => Point;
    toWorldFromEvent: (e: { clientX: number; clientY: number }) => Point | null;
    svgRef: React.RefObject<SVGSVGElement>;
    rangeMm: number;
    roomShellPoints: Point[];
    devicePlacement: DevicePlacement | undefined;
    fieldOfViewDeg: number;
    onCanvasPointerMove: (e: React.PointerEvent<SVGElement>) => void;
    onCanvasPointerRelease: (e: React.PointerEvent<SVGElement>) => void;
    /** Device element to render (when deviceInteractive is false) - render at desired z-order */
    deviceElement?: React.ReactNode;
  }) => React.ReactNode;
  lockShell?: boolean;
  /**
   * Individually locked wall segments. A locked wall is removed from hit-testing
   * entirely, so a click near it falls through to the next unlocked object
   * instead of selecting it.
   */
  lockedSegments?: number[];
  /**
   * Draw padlocks and amber outlines on locked objects. Off by default: a lock
   * is an editing affordance, so it belongs to the Room Builder and must not
   * bleed into read-only views like the Live Dashboard or the Zone Editor.
   */
  showLockIndicators?: boolean;
  showAllWallLengthLabels?: boolean;
  onWallLengthChange?: (segmentIndex: number, lengthMm: number) => void;
  furniture?: FurnitureInstance[];
  selectedFurnitureId?: string | null;
  onFurnitureSelect?: (id: string | null) => void;
  onFurnitureChange?: (furniture: FurnitureInstance) => void;
  doors?: Door[];
  selectedDoorId?: string | null;
  onDoorSelect?: (id: string | null) => void;
  onDoorChange?: (door: Door) => void;
  isDoorPlacementMode?: boolean;
  onWallSegmentClick?: (segmentIndex: number, positionOnSegment: number) => void;
  onDoorDragStart?: (doorId: string, x: number, y: number) => void;
  onDoorDragMove?: (x: number, y: number) => void;
  onDoorDragEnd?: () => void;
  roomShellFillMode?: 'overlay' | 'material';
  floorMaterial?: string;
  // Visibility toggles
  showWalls?: boolean;
  showFurniture?: boolean;
  showDoors?: boolean;
  showDevice?: boolean;
  deviceMarkerStyle?: 'icon' | 'node';
  deviceMarkerScale?: number;
  deviceMarkerOpacity?: number;
  // When false, device icon won't capture mouse events (allows interacting with zones behind it)
  deviceInteractive?: boolean;
  /** The marker is a planned device (a model with no real device linked): draw it as a ghost. */
  devicePlanned?: boolean;
}

const CANVAS_SIZE = 700;
const HALF = CANVAS_SIZE / 2;
const toCanvas = (v: number, range: number) => (v / range) * CANVAS_SIZE;
const fromCanvas = (v: number, range: number) => (v / CANVAS_SIZE) * range;

const degToRad = (deg: number) => (deg * Math.PI) / 180;

const getSignedPolygonArea = (points: Point[]) => {
  if (points.length < 3) return 0;

  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    area += points[i].x * points[j].y;
    area -= points[j].x * points[i].y;
  }

  return area / 2;
};

const getClosestWallIntersectionDistance = (
  origin: Point,
  rayEnd: Point,
  walls: Point[],
  minClipDistance: number
): number | null => {
  let minDist = Infinity;
  for (let i = 0; i < walls.length; i++) {
    const wallStart = walls[i];
    const wallEnd = walls[(i + 1) % walls.length];
    const intersection = lineIntersection(origin, rayEnd, wallStart, wallEnd);
    if (!intersection) continue;
    const dist = Math.hypot(intersection.x - origin.x, intersection.y - origin.y);
    if (dist > minClipDistance && dist < minDist) {
      minDist = dist;
    }
  }
  return minDist === Infinity ? null : minDist;
};

const buildHeightCoveragePolygon = (params: {
  deviceWorld: Point;
  rotationRad: number;
  mountRotationDeg: number;
  pitchDeg: number;
  horizontalFovDeg: number;
  maxRangeCapMm: number;
  clipToWalls: boolean;
  wallPoints: Point[];
  heightMm: number;
  verticalFovDeg: number;
}): Point[] | null => {
  const {
    deviceWorld,
    rotationRad,
    mountRotationDeg,
    pitchDeg,
    horizontalFovDeg,
    maxRangeCapMm,
    clipToWalls,
    wallPoints,
    heightMm,
    verticalFovDeg,
  } = params;

  if (!Number.isFinite(horizontalFovDeg) || horizontalFovDeg <= 0) return null;
  if (!Number.isFinite(verticalFovDeg) || verticalFovDeg <= 0) return null;
  if (!Number.isFinite(heightMm) || heightMm <= 0) return null;

  const halfHFov = horizontalFovDeg / 2;
  const halfVFov = verticalFovDeg / 2;
  const verticalSteps = 16;
  const horizontalSteps = 32;
  const minClipDistance = 10;
  const pitchRad = degToRad(pitchDeg);
  const ceilingRotationRad = degToRad(mountRotationDeg);
  const rotationCos = Math.cos(ceilingRotationRad);
  const rotationSin = Math.sin(ceilingRotationRad);

  if (Math.abs(pitchDeg - 90) < 0.5) {
    const halfWidthMm = Math.min(heightMm * Math.tan(degToRad(halfHFov)), maxRangeCapMm);
    const halfDepthMm = Math.min(heightMm * Math.tan(degToRad(halfVFov)), maxRangeCapMm);
    if (!Number.isFinite(halfWidthMm) || !Number.isFinite(halfDepthMm) || halfWidthMm <= 0 || halfDepthMm <= 0) {
      return null;
    }

    const ellipseSteps = 72;
    const ellipsePoints: Point[] = [];

    for (let i = 0; i < ellipseSteps; i++) {
      const t = (i / ellipseSteps) * Math.PI * 2;
      const localX = Math.cos(t) * halfWidthMm;
      const localY = Math.sin(t) * halfDepthMm;
      const worldDx = (localX * rotationCos) - (localY * rotationSin);
      const worldDy = (localX * rotationSin) + (localY * rotationCos);

      let point = {
        x: deviceWorld.x + worldDx,
        y: deviceWorld.y + worldDy,
      };

      if (clipToWalls && wallPoints.length >= 3) {
        const wallDistance = getClosestWallIntersectionDistance(deviceWorld, point, wallPoints, minClipDistance);
        if (wallDistance !== null) {
          const targetDistance = Math.hypot(worldDx, worldDy);
          if (targetDistance > minClipDistance) {
            const clippedScale = wallDistance / targetDistance;
            point = {
              x: deviceWorld.x + worldDx * clippedScale,
              y: deviceWorld.y + worldDy * clippedScale,
            };
          }
        }
      }

      ellipsePoints.push(point);
    }

    return ellipsePoints.length >= 3 ? ellipsePoints : null;
  }

  const projectBoundaryRay = (horizontalDeg: number, verticalDeg: number): Point | null => {
    const horizontalRad = degToRad(horizontalDeg);
    const verticalRad = degToRad(verticalDeg);

    const localX = 1;
    const localY = Math.tan(horizontalRad);
    const localZ = -Math.tan(verticalRad);

    const rotatedX = Math.cos(pitchRad) * localX + Math.sin(pitchRad) * localZ;
    const rotatedY = localY;
    const rotatedZ = -Math.sin(pitchRad) * localX + Math.cos(pitchRad) * localZ;

    if (!Number.isFinite(rotatedX) || !Number.isFinite(rotatedY) || !Number.isFinite(rotatedZ)) return null;
    if (rotatedZ >= -1e-6) return null;

    const scaleToFloor = heightMm / -rotatedZ;
    const localFloorX = rotatedX * scaleToFloor;
    const localFloorY = rotatedY * scaleToFloor;
    const groundDistance = Math.hypot(localFloorX, localFloorY);
    if (!Number.isFinite(groundDistance) || groundDistance < minClipDistance) return null;

    const limitedDistance = Math.min(groundDistance, maxRangeCapMm);
    const distanceScale = limitedDistance / groundDistance;

    const worldDx = (localFloorX * distanceScale * rotationCos) - (localFloorY * distanceScale * rotationSin);
    const worldDy = (localFloorX * distanceScale * rotationSin) + (localFloorY * distanceScale * rotationCos);

    const unclippedPoint = {
      x: deviceWorld.x + worldDx,
      y: deviceWorld.y + worldDy,
    };

    if (!clipToWalls || wallPoints.length < 3) return unclippedPoint;

    const wallDistance = getClosestWallIntersectionDistance(deviceWorld, unclippedPoint, wallPoints, minClipDistance);
    if (wallDistance === null) return unclippedPoint;

    const clippedScale = wallDistance / limitedDistance;
    return {
      x: deviceWorld.x + worldDx * clippedScale,
      y: deviceWorld.y + worldDy * clippedScale,
    };
  };

  const boundaryPoints: Point[] = [];

  for (let i = 0; i <= horizontalSteps; i++) {
    const horizontalDeg = -halfHFov + (horizontalFovDeg * i) / horizontalSteps;
    const point = projectBoundaryRay(horizontalDeg, -halfVFov);
    if (point) boundaryPoints.push(point);
  }
  for (let i = 1; i <= verticalSteps; i++) {
    const verticalDeg = -halfVFov + (verticalFovDeg * i) / verticalSteps;
    const point = projectBoundaryRay(halfHFov, verticalDeg);
    if (point) boundaryPoints.push(point);
  }
  for (let i = horizontalSteps - 1; i >= 0; i--) {
    const horizontalDeg = -halfHFov + (horizontalFovDeg * i) / horizontalSteps;
    const point = projectBoundaryRay(horizontalDeg, halfVFov);
    if (point) boundaryPoints.push(point);
  }
  for (let i = verticalSteps - 1; i > 0; i--) {
    const verticalDeg = -halfVFov + (verticalFovDeg * i) / verticalSteps;
    const point = projectBoundaryRay(-halfHFov, verticalDeg);
    if (point) boundaryPoints.push(point);
  }

  return boundaryPoints.length >= 3 ? boundaryPoints : null;
};

const getSvgPoint = (
  e: { clientX: number; clientY: number },
  svgEl: SVGSVGElement | null,
): { x: number; y: number } | null => {
  if (!svgEl) return null;
  const pt = svgEl.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const ctm = svgEl.getScreenCTM();
  if (!ctm) return null;
  const transformed = pt.matrixTransform(ctm.inverse());
  return { x: transformed.x, y: transformed.y };
};

// Point-in-polygon test using ray casting algorithm
const isPointInPolygon = (point: Point, polygon: Point[]): boolean => {
  if (polygon.length < 3) return true; // No polygon yet, allow placement anywhere

  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect = ((yi > point.y) !== (yj > point.y)) &&
      (point.x < (xj - xi) * (point.y - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
};

// Find the closest point on a line segment to a given point
const closestPointOnSegment = (point: Point, segStart: Point, segEnd: Point): Point => {
  const dx = segEnd.x - segStart.x;
  const dy = segEnd.y - segStart.y;
  const lengthSq = dx * dx + dy * dy;

  if (lengthSq === 0) return segStart; // Segment is a point

  // Project point onto the line, clamping to segment bounds
  const t = Math.max(0, Math.min(1, ((point.x - segStart.x) * dx + (point.y - segStart.y) * dy) / lengthSq));

  return {
    x: segStart.x + t * dx,
    y: segStart.y + t * dy,
  };
};

// Get the four corners of a rotated rectangle (furniture)
const getFurnitureCorners = (
  center: Point,
  width: number,
  depth: number,
  rotationDeg: number
): Point[] => {
  const halfW = width / 2;
  const halfD = depth / 2;
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Local corner offsets (before rotation)
  const localCorners = [
    { x: -halfW, y: -halfD }, // top-left
    { x: halfW, y: -halfD },  // top-right
    { x: halfW, y: halfD },   // bottom-right
    { x: -halfW, y: halfD },  // bottom-left
  ];

  // Rotate and translate to world coordinates
  return localCorners.map((corner) => ({
    x: center.x + corner.x * cos - corner.y * sin,
    y: center.y + corner.x * sin + corner.y * cos,
  }));
};

// Find the closest point on the polygon boundary
const findClosestPointOnPolygon = (point: Point, polygon: Point[]): Point => {
  let closestPoint = polygon[0];
  let minDistSq = Infinity;

  for (let i = 0; i < polygon.length; i++) {
    const segStart = polygon[i];
    const segEnd = polygon[(i + 1) % polygon.length];
    const closest = closestPointOnSegment(point, segStart, segEnd);

    const distSq = (closest.x - point.x) ** 2 + (closest.y - point.y) ** 2;
    if (distSq < minDistSq) {
      minDistSq = distSq;
      closestPoint = closest;
    }
  }

  return closestPoint;
};

// Constrain furniture to stay entirely inside a polygon
// Accounts for furniture width, depth, and rotation
const constrainFurnitureToPolygon = (
  center: Point,
  width: number,
  depth: number,
  rotationDeg: number,
  polygon: Point[]
): Point => {
  if (polygon.length < 3) return center; // No valid polygon, allow anywhere

  // Iteratively push the furniture inside until all corners are valid
  let constrainedCenter = { ...center };
  const maxIterations = 10;
  const margin = 5; // Small margin to keep furniture slightly inside walls

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const corners = getFurnitureCorners(constrainedCenter, width, depth, rotationDeg);

    // Find the corner that's most outside the polygon
    let maxPushX = 0;
    let maxPushY = 0;
    let anyOutside = false;

    for (const corner of corners) {
      if (!isPointInPolygon(corner, polygon)) {
        anyOutside = true;
        const closestOnBoundary = findClosestPointOnPolygon(corner, polygon);

        // Calculate the push vector (from corner to closest valid point, plus margin toward center)
        const polygonCenterX = polygon.reduce((sum, p) => sum + p.x, 0) / polygon.length;
        const polygonCenterY = polygon.reduce((sum, p) => sum + p.y, 0) / polygon.length;

        // Vector from corner to closest boundary point
        let pushX = closestOnBoundary.x - corner.x;
        let pushY = closestOnBoundary.y - corner.y;

        // Add a small push toward polygon center for margin
        const toCenterX = polygonCenterX - closestOnBoundary.x;
        const toCenterY = polygonCenterY - closestOnBoundary.y;
        const toCenterLen = Math.sqrt(toCenterX ** 2 + toCenterY ** 2);

        if (toCenterLen > 0) {
          pushX += (toCenterX / toCenterLen) * margin;
          pushY += (toCenterY / toCenterLen) * margin;
        }

        // Use the push that moves us the most (to handle multiple corners outside)
        if (Math.abs(pushX) > Math.abs(maxPushX)) maxPushX = pushX;
        if (Math.abs(pushY) > Math.abs(maxPushY)) maxPushY = pushY;
      }
    }

    if (!anyOutside) {
      break; // All corners are inside, we're done
    }

    // Apply the push to the center
    constrainedCenter = {
      x: constrainedCenter.x + maxPushX,
      y: constrainedCenter.y + maxPushY,
    };
  }

  return constrainedCenter;
};

// Simple point constraint (for backwards compatibility and cases without furniture dimensions)
const constrainPointToPolygon = (point: Point, polygon: Point[]): Point => {
  if (polygon.length < 3) return point;

  if (isPointInPolygon(point, polygon)) {
    return point;
  }

  const closest = findClosestPointOnPolygon(point, polygon);

  // Move slightly inside
  const centerX = polygon.reduce((sum, p) => sum + p.x, 0) / polygon.length;
  const centerY = polygon.reduce((sum, p) => sum + p.y, 0) / polygon.length;
  const toCenter = { x: centerX - closest.x, y: centerY - closest.y };
  const len = Math.sqrt(toCenter.x ** 2 + toCenter.y ** 2);

  if (len > 0) {
    return {
      x: closest.x + (toCenter.x / len) * 10,
      y: closest.y + (toCenter.y / len) * 10,
    };
  }

  return closest;
};

// Line segment intersection helper
const lineIntersection = (
  p1: Point, p2: Point, p3: Point, p4: Point
): Point | null => {
  const x1 = p1.x, y1 = p1.y;
  const x2 = p2.x, y2 = p2.y;
  const x3 = p3.x, y3 = p3.y;
  const x4 = p4.x, y4 = p4.y;

  const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(denom) < 1e-10) return null; // Parallel or coincident

  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom;
  const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom;

  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return {
      x: x1 + t * (x2 - x1),
      y: y1 + t * (y2 - y1),
    };
  }
  return null;
};

/**
 * Padlock drawn on a locked object. Purely an indicator: it never takes a
 * click, so it can never swallow the click that selects the object. Unlocking
 * happens in the editor panel that selecting it opens.
 */
const LockBadge: React.FC<{
  x: number;
  y: number;
  label: string;
  /** SVG units per screen pixel, so the badge keeps a constant on-screen size. */
  unit?: number;
}> = ({ x, y, label, unit = 1 }) => (
  <g transform={`translate(${x}, ${y}) scale(${unit})`} style={{ pointerEvents: 'none' }}>
    <title>{label}</title>
    <circle r={9} fill="#0f172acc" stroke="#fbbf24" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    <path
      d="M -3 -1 A 3 3 0 0 1 3 -1"
      fill="none"
      stroke="#fbbf24"
      strokeWidth={1.5}
      vectorEffect="non-scaling-stroke"
    />
    <rect x={-4} y={-1} width={8} height={6} rx={1.5} fill="#fbbf24" />
  </g>
);

function RadarFan({ points, screenPx }: { points: Point[]; screenPx: number }) {
  // The device precedes an odd number of arc samples, including both edges.
  const origin = points[0];
  const centre = points[points.length / 2];
  const dx = origin.x - centre.x;
  const dy = origin.y - centre.y;
  const distance = Math.hypot(dx, dy);
  const fraction = distance > 0 ? Math.min(1, (12 * screenPx) / distance) : 0;
  const pathData = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') + ' Z';

  return (
    <>
      <path
        d={pathData}
        fill="#22c55e22"
        stroke="#22c55e"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
        style={{ pointerEvents: 'none' }}
      />
      {fraction > 0 && (
        <line
          x1={centre.x}
          y1={centre.y}
          x2={centre.x + dx * fraction}
          y2={centre.y + dy * fraction}
          stroke="#22c55e"
          strokeWidth={3}
          vectorEffect="non-scaling-stroke"
          style={{ pointerEvents: 'none' }}
        />
      )}
    </>
  );
}

export const RoomCanvas: React.FC<RoomCanvasProps> = ({
  points,
  onChange,
  onAddPoint,
  onCanvasClick,
  onCanvasMove,
  onCanvasRelease,
  rangeMm = 6000,
  gridSpacingMm = 1000,
  height = 520,
  snapGridMm = 0,
  displayUnits = 'metric',
  zoom = 1,
  devicePlacement,
  onDeviceChange,
  onDeviceClick,
  fieldOfViewDeg = 120,
  maxRangeMeters = 6,
  deviceIconUrl,
  clipRadarToWalls = false,
  showRadar = true,
  heightCoverage,
  panOffsetMm = { x: 0, y: 0 },
  onPanChange,
  onZoomChange,
  touchPanEnabled = false,
  onDragStateChange,
  previewFrom = null,
  previewTo = null,
  onSegmentHover,
  onSegmentSelect,
  hoveredSegment,
  selectedSegment,
  onSegmentDragStart,
  onEndpointDragStart,
  onSegmentInsert,
  renderOverlay,
  lockShell = false,
  lockedSegments,
  showLockIndicators = false,
  showAllWallLengthLabels = false,
  onWallLengthChange,
  furniture = [],
  selectedFurnitureId,
  onFurnitureSelect,
  onFurnitureChange,
  doors = [],
  selectedDoorId,
  onDoorSelect,
  onDoorChange,
  isDoorPlacementMode,
  onWallSegmentClick,
  onDoorDragStart,
  onDoorDragMove,
  onDoorDragEnd,
  roomShellFillMode = 'overlay',
  floorMaterial = 'none',
  showWalls = true,
  showFurniture = true,
  showDoors = true,
  showDevice = true,
  deviceMarkerStyle = 'icon',
  deviceMarkerScale = 0.5,
  deviceMarkerOpacity = 1,
  deviceInteractive = true,
  devicePlanned = false,
}) => {
  // Device marker size in screen pixels; multiplied by screenPx where drawn.
  const markerPx = deviceMarkerPx(deviceMarkerScale);
  const baseMarkerOpacity = Math.min(1, Math.max(0.1, Number.isFinite(deviceMarkerOpacity) ? deviceMarkerOpacity : 1));
  // A planned device is a ghost: faded, with a dashed ring and a "Planned" tag.
  const markerOpacity = devicePlanned ? Math.max(0.1, baseMarkerOpacity * 0.55) : baseMarkerOpacity;
  // `size` is the screen-sized icon in SVG units; the ring and tag offsets are
  // screen pixels times screenPx, so the whole marker keeps its on-screen size.
  const renderPlannedMarker = (px: number, py: number, size: number) => (devicePlanned ? (
    <g style={{ pointerEvents: 'none' }} data-testid="planned-device-marker">
      <circle
        cx={px}
        cy={py}
        r={Math.max(10 * screenPx, size / 2 + 4 * screenPx)}
        fill="none"
        stroke="#7dd3fc"
        strokeWidth={1.5}
        strokeDasharray="4 3"
        vectorEffect="non-scaling-stroke"
      />
      <text
        x={px}
        y={py + Math.max(10 * screenPx, size / 2 + 4 * screenPx) + 13 * screenPx}
        textAnchor="middle"
        fontSize={PLANNED_LABEL_FONT_PX * screenPx}
        fontWeight={600}
        fill="#bae6fd"
        stroke="#0f172a"
        strokeWidth={3 * screenPx}
        paintOrder="stroke"
      >
        Planned
      </text>
    </g>
  ) : null);
  const safePoints = Array.isArray(points) ? points : [];
  // Locked walls are dropped from every hit-test below, so a click near one
  // falls through to whatever is behind it rather than grabbing the locked wall.
  const lockedSegmentSet = useMemo(
    () => new Set(Array.isArray(lockedSegments) ? lockedSegments : []),
    [lockedSegments],
  );
  const isSegmentPinned = (index: number) => lockShell || lockedSegmentSet.has(index);
  // A corner belongs to two walls; dragging it would move both.
  const isVertexPinned = (index: number) =>
    lockShell ||
    (safePoints.length > 0 &&
      (lockedSegmentSet.has(index) || lockedSegmentSet.has((index - 1 + safePoints.length) % safePoints.length)));
  const safePlacement: DevicePlacement = {
    x: Number.isFinite(devicePlacement?.x) ? (devicePlacement as DevicePlacement).x : 0,
    y: Number.isFinite(devicePlacement?.y) ? (devicePlacement as DevicePlacement).y : 0,
    rotationDeg: Number.isFinite(devicePlacement?.rotationDeg) ? devicePlacement?.rotationDeg : 0,
    mountType: devicePlacement?.mountType,
    heightMm: Number.isFinite(devicePlacement?.heightMm) ? devicePlacement?.heightMm : undefined,
    pitchDeg: Number.isFinite(devicePlacement?.pitchDeg) ? devicePlacement?.pitchDeg : undefined,
    horizontalFovDeg: Number.isFinite(devicePlacement?.horizontalFovDeg) ? devicePlacement?.horizontalFovDeg : undefined,
    verticalFovDeg: Number.isFinite(devicePlacement?.verticalFovDeg) ? devicePlacement?.verticalFovDeg : undefined,
    locked: devicePlacement?.locked ? true : undefined,
  };
  // Position-only: the icon stops being draggable, but rotation is untouched.
  const devicePositionLocked = !!devicePlacement?.locked;

  // Theme-aware colors for canvas
  const { isDark } = useThemeContext();
  const { customFurniture } = useCustomAssets();
  const canvasColors = useMemo(() => ({
    background: isDark ? '#0f172a' : '#f8fafc',
    gridAxis: isDark ? '#334155' : '#94a3b8',
    gridLine: isDark ? '#1e293b' : '#cbd5e1',
    outsideRoom: isDark ? '#0f172acc' : '#e2e8f0cc',
  }), [isDark]);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [viewport, setViewport] = useState({ width: 700, height: 700 });
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const measure = () => {
      const rect = svg.getBoundingClientRect();
      setViewport({ width: rect.width, height: rect.height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [editingWallLength, setEditingWallLength] = useState<number | null>(null);
  const [wallLengthDraft, setWallLengthDraft] = useState('');
  const [dragDevice, setDragDevice] = useState<boolean>(false);
  // A press on the device that never really travels is a click, not a drag, so
  // it opens the device settings instead of nudging the sensor by a pixel.
  const devicePressRef = useRef<{ x: number; y: number } | null>(null);
  const deviceMovedRef = useRef(false);
  const [panDrag, setPanDrag] = useState<{ start: Point; base: { x: number; y: number } } | null>(null);
  const [furnitureDrag, setFurnitureDrag] = useState<{ id: string; start: Point; basePos: Point; currentPos?: Point } | null>(null);
  const [furnitureResize, setFurnitureResize] = useState<{
    id: string;
    corner: 'nw' | 'ne' | 'sw' | 'se';
    start: Point;
    baseSize: { width: number; depth: number };
    basePos: Point;
    currentSize?: { width: number; depth: number };
    currentPos?: Point;
  } | null>(null);
  const [furnitureRotate, setFurnitureRotate] = useState<{
    id: string;
    start: Point;
    centerPos: Point;
    baseRotation: number;
    currentRotation?: number;
  } | null>(null);
  const suppressClickRef = useRef<boolean>(false);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ distance: number; zoom: number } | null>(null);

  const effectiveRangeMm = Number.isFinite(rangeMm) && rangeMm > 0 ? rangeMm : 6000;
  const effectiveGrid = Number.isFinite(gridSpacingMm) && gridSpacingMm > 0 ? gridSpacingMm : 1000;
  const effectiveFov = Number.isFinite(fieldOfViewDeg) ? fieldOfViewDeg : 120;
  const effectiveMaxRange = Number.isFinite(maxRangeMeters) ? maxRangeMeters : 6;
  const effectiveSnap = Number.isFinite(snapGridMm) && snapGridMm > 0 ? snapGridMm : 0;
  const effectiveZoom = Math.min(5, Math.max(0.1, Number.isFinite(zoom) ? zoom : 1));
  // SVG units per screen pixel. Labels, badges and wall handles are sized in
  // screen pixels times this, so they look the same at every zoom level and
  // viewport size instead of growing with the zoomed-in viewBox.
  const screenPx = zoneHandleUnit(effectiveZoom, viewport.width, viewport.height);
  const coarsePointer =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const vertexHandleRadius = 6 * screenPx;
  const endpointHandleSize = 12 * screenPx;
  const endpointHandleRadius = 2 * screenPx;
  // Transparent grab area around each wall handle, larger for touch.
  const handleHitRadius = (coarsePointer ? 20 : 12) * screenPx;
  // Non-scaling stroke, so this is already in screen pixels.
  const handleStrokeWidth = 1.5;
  const viewSize = CANVAS_SIZE / effectiveZoom;
  const viewMin = (CANVAS_SIZE - viewSize) / 2;
  const roomSignedArea = getSignedPolygonArea(safePoints);
  const inwardNormalSign = roomSignedArea >= 0 ? 1 : -1;

  const toCanvasCoord = (p: Point) => ({
    x: HALF + toCanvas(p.x - panOffsetMm.x, effectiveRangeMm),
    y: HALF + toCanvas(p.y - panOffsetMm.y, effectiveRangeMm),
  });
  const fromCanvasCoord = (cx: number, cy: number) => ({
    x: fromCanvas(cx, effectiveRangeMm) + panOffsetMm.x,
    y: fromCanvas(cy, effectiveRangeMm) + panOffsetMm.y,
  });
  const fromCanvasWithOffset = (cx: number, cy: number, offset: { x: number; y: number }) => ({
    x: fromCanvas(cx, effectiveRangeMm) + offset.x,
    y: fromCanvas(cy, effectiveRangeMm) + offset.y,
  });

  const getHeightCoveragePathData = (deviceWorld: Point, rotationRad: number): string | null => {
    if (!heightCoverage?.enabled) return null;

    const polygon = buildHeightCoveragePolygon({
      deviceWorld,
      rotationRad,
      mountRotationDeg: safePlacement.rotationDeg ?? 0,
      pitchDeg: heightCoverage.pitchDeg,
      horizontalFovDeg: heightCoverage.horizontalFovDeg,
      maxRangeCapMm: (Number.isFinite(heightCoverage.maxRangeMeters) ? Number(heightCoverage.maxRangeMeters) : effectiveMaxRange) * 1000,
      clipToWalls: safePoints.length >= 3,
      wallPoints: safePoints,
      heightMm: heightCoverage.heightMm,
      verticalFovDeg: heightCoverage.verticalFovDeg,
    });

    if (!polygon || polygon.length < 2) return null;
    const pathPoints = polygon.map(toCanvasCoord);
    return pathPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') + ' Z';
  };

  const toWorldFromEvent = (e: { clientX: number; clientY: number }) => {
    const svgPoint = getSvgPoint(e as any, svgRef.current);
    if (!svgPoint) return null;
    const cx = svgPoint.x - HALF;
    const cy = svgPoint.y - HALF;
    return fromCanvasCoord(cx, cy);
  };

  const snapPoint = (pt: Point) => {
    if (!effectiveSnap) return pt;
    const step = effectiveSnap;
    return {
      x: Math.round(pt.x / step) * step,
      y: Math.round(pt.y / step) * step,
    };
  };

  const formatLength = (mm: number) => {
    return formatLengthLabel(mm, displayUnits);
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement, MouseEvent>) => {
    if (e.button !== 0) return;
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const svgPoint = getSvgPoint(e, svgRef.current);
    if (!svgPoint) return;
    const cx = svgPoint.x - HALF;
    const cy = svgPoint.y - HALF;
    const point = fromCanvasCoord(cx, cy);
    onAddPoint?.(point);
    onCanvasClick?.(point);
  };

  const capturePointer = (e: React.PointerEvent<SVGElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Some SVG elements in older webviews can reject capture; dragging still works through bubbling.
    }
  };

  const updatePointer = (e: React.PointerEvent<SVGElement>) => {
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };

  const getPinchDistance = () => {
    const pointers = Array.from(activePointersRef.current.values());
    if (pointers.length < 2) return null;
    return Math.hypot(pointers[0].x - pointers[1].x, pointers[0].y - pointers[1].y);
  };

  const beginPan = (e: React.PointerEvent<SVGElement>) => {
    const svgPoint = getSvgPoint(e as any, svgRef.current);
    if (!svgPoint || !onPanChange) return false;
    e.preventDefault();
    capturePointer(e);
    const world = fromCanvasWithOffset(svgPoint.x - HALF, svgPoint.y - HALF, panOffsetMm);
    setPanDrag({ start: world, base: panOffsetMm });
    onDragStateChange?.(true);
    suppressClickRef.current = true;
    return true;
  };

  const handleDragStart = (idx: number) => (e: React.PointerEvent<SVGCircleElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    capturePointer(e);
    suppressClickRef.current = true;
    setDragIdx(idx);
    onDragStateChange?.(true);
  };
  const handlePointerUp = (e?: React.PointerEvent<SVGElement>) => {
    if (e) {
      activePointersRef.current.delete(e.pointerId);
      if (activePointersRef.current.size < 2) {
        pinchRef.current = null;
      }
    } else {
      activePointersRef.current.clear();
      pinchRef.current = null;
    }

    // Finalize furniture drag
    if (furnitureDrag && onFurnitureChange) {
      const furnitureItem = furniture.find((f) => f.id === furnitureDrag.id);
      if (furnitureItem) {
        // Use currentPos if it exists (was dragged), otherwise use basePos (just clicked)
        const finalPos = furnitureDrag.currentPos || furnitureDrag.basePos;
        onFurnitureChange({
          ...furnitureItem,
          x: finalPos.x,
          y: finalPos.y,
        });
      }
      setFurnitureDrag(null);
    }

    // Finalize furniture resize
    if (furnitureResize && onFurnitureChange) {
      const furnitureItem = furniture.find((f) => f.id === furnitureResize.id);
      if (furnitureItem) {
        const finalSize = furnitureResize.currentSize || furnitureResize.baseSize;
        const finalPos = furnitureResize.currentPos || furnitureResize.basePos;
        onFurnitureChange({
          ...furnitureItem,
          width: finalSize.width,
          depth: finalSize.depth,
          x: finalPos.x,
          y: finalPos.y,
        });
      }
      setFurnitureResize(null);
    }

    // Finalize furniture rotation
    if (furnitureRotate && onFurnitureChange) {
      const furnitureItem = furniture.find((f) => f.id === furnitureRotate.id);
      if (furnitureItem) {
        const finalRotation = furnitureRotate.currentRotation !== undefined ? furnitureRotate.currentRotation : furnitureRotate.baseRotation;

        // After rotation, check if furniture corners go outside and adjust position if needed
        const constrainedPos = constrainFurnitureToPolygon(
          { x: furnitureItem.x, y: furnitureItem.y },
          furnitureItem.width,
          furnitureItem.depth,
          finalRotation,
          safePoints
        );

        onFurnitureChange({
          ...furnitureItem,
          rotationDeg: finalRotation,
          x: constrainedPos.x,
          y: constrainedPos.y,
        });
      }
      setFurnitureRotate(null);
    }

    setDragIdx(null);
    setDragDevice(false);
    setPanDrag(null);
    onDragStateChange?.(false);
    onCanvasRelease?.();
  };

  const handlePointerMove = (e: React.PointerEvent<SVGElement>) => {
    updatePointer(e);
    if (pinchRef.current && onZoomChange) {
      const distance = getPinchDistance();
      if (distance && pinchRef.current.distance > 0) {
        e.preventDefault();
        const nextZoom = Math.min(5, Math.max(0.1, pinchRef.current.zoom * (distance / pinchRef.current.distance)));
        onZoomChange(nextZoom);
      }
      return;
    }

    const svgPoint = getSvgPoint(e, svgRef.current);
        if (!svgPoint) return;
        const cx = svgPoint.x - HALF;
        const cy = svgPoint.y - HALF;
        const pt = fromCanvasCoord(cx, cy);
        onCanvasMove?.(pt);

    if (panDrag && onPanChange) {
      // use the base offset captured at drag start to avoid feedback/judder
      const world = fromCanvasWithOffset(cx, cy, panDrag.base);
      const dx = world.x - panDrag.start.x;
      const dy = world.y - panDrag.start.y;
      onPanChange({ x: panDrag.base.x - dx, y: panDrag.base.y - dy });
      return;
    }

    // Handle furniture dragging
    if (furnitureDrag && onFurnitureChange) {
      suppressClickRef.current = true;
      const furnitureItem = furniture.find((f) => f.id === furnitureDrag.id);
      if (!furnitureItem) return;

      const dx = pt.x - furnitureDrag.start.x;
      const dy = pt.y - furnitureDrag.start.y;
      const newPos = {
        x: furnitureDrag.basePos.x + dx,
        y: furnitureDrag.basePos.y + dy,
      };
      const snapped = snapPoint(newPos);

      // Constrain furniture to stay entirely within room walls (accounting for size and rotation)
      const constrained = constrainFurnitureToPolygon(
        snapped,
        furnitureItem.width,
        furnitureItem.depth,
        furnitureItem.rotationDeg,
        safePoints
      );

      // Update the drag state with new position (keep basePos constant!)
      setFurnitureDrag({ ...furnitureDrag, currentPos: constrained });
      return;
    }

    // Handle furniture resizing
    if (furnitureResize && onFurnitureChange) {
      suppressClickRef.current = true;
      const furnitureItem = furniture.find((f) => f.id === furnitureResize.id);
      if (!furnitureItem) return;

      const dx = pt.x - furnitureResize.start.x;
      const dy = pt.y - furnitureResize.start.y;

      let newWidth = furnitureResize.baseSize.width;
      let newDepth = furnitureResize.baseSize.depth;
      let newX = furnitureResize.basePos.x;
      let newY = furnitureResize.basePos.y;

      // Calculate new size based on corner being dragged
      switch (furnitureResize.corner) {
        case 'se': // Bottom-right: increase width/depth with positive dx/dy
          newWidth = Math.max(100, furnitureResize.baseSize.width + dx);
          newDepth = Math.max(100, furnitureResize.baseSize.depth + dy);
          break;
        case 'sw': // Bottom-left: decrease width with positive dx, increase depth with positive dy
          newWidth = Math.max(100, furnitureResize.baseSize.width - dx);
          newDepth = Math.max(100, furnitureResize.baseSize.depth + dy);
          newX = furnitureResize.basePos.x + dx / 2;
          break;
        case 'ne': // Top-right: increase width, decrease depth
          newWidth = Math.max(100, furnitureResize.baseSize.width + dx);
          newDepth = Math.max(100, furnitureResize.baseSize.depth - dy);
          newY = furnitureResize.basePos.y + dy / 2;
          break;
        case 'nw': // Top-left: decrease both
          newWidth = Math.max(100, furnitureResize.baseSize.width - dx);
          newDepth = Math.max(100, furnitureResize.baseSize.depth - dy);
          newX = furnitureResize.basePos.x + dx / 2;
          newY = furnitureResize.basePos.y + dy / 2;
          break;
      }

      // Apply aspect ratio lock if enabled
      if (furnitureItem.aspectRatioLocked && furnitureResize.baseSize.depth > 0) {
        const aspectRatio = furnitureResize.baseSize.width / furnitureResize.baseSize.depth;
        newDepth = newWidth / aspectRatio;

        // Adjust position based on corner to keep opposite corner fixed
        if (furnitureResize.corner === 'sw' || furnitureResize.corner === 'nw') {
          const widthChange = newWidth - furnitureResize.baseSize.width;
          newX = furnitureResize.basePos.x - widthChange / 2;
        }
        if (furnitureResize.corner === 'ne' || furnitureResize.corner === 'nw') {
          const depthChange = newDepth - furnitureResize.baseSize.depth;
          newY = furnitureResize.basePos.y - depthChange / 2;
        }
      }

      // Constrain the furniture to stay entirely within room walls (using new dimensions)
      const constrainedPos = constrainFurnitureToPolygon(
        { x: newX, y: newY },
        newWidth,
        newDepth,
        furnitureItem.rotationDeg,
        safePoints
      );

      setFurnitureResize({
        ...furnitureResize,
        currentSize: { width: newWidth, depth: newDepth },
        currentPos: constrainedPos,
      });
      return;
    }

    // Handle furniture rotation
    if (furnitureRotate) {
      suppressClickRef.current = true;
      // Calculate angle from center to current mouse position
      const dx = pt.x - furnitureRotate.centerPos.x;
      const dy = pt.y - furnitureRotate.centerPos.y;
      const angleRad = Math.atan2(dx, -dy); // -dy because canvas Y increases downward
      let angleDeg = (angleRad * 180) / Math.PI;

      // Normalize to 0-360
      if (angleDeg < 0) angleDeg += 360;

      // Snap to 15 degree increments if shift key is held (we don't have access to shift key here, so always snap to 15)
      angleDeg = Math.round(angleDeg / 15) * 15;

      setFurnitureRotate({
        ...furnitureRotate,
        currentRotation: angleDeg,
      });
      return;
    }

    if (dragIdx === null && !dragDevice) return;
    if (dragIdx !== null) {
      const next = [...safePoints];
      next[dragIdx] = snapPoint(pt);
      onChange(next);
    } else if (dragDevice && onDeviceChange && !devicePositionLocked) {
      const snapped = snapPoint(pt);
      // Only allow device placement inside the room outline
      if (isPointInPolygon(snapped, safePoints)) {
        deviceMovedRef.current = true;
        onDeviceChange({
          ...safePlacement,
          ...snapped,
        });
      }
    }
  };

  /**
   * Shared by both device icon variants. A locked device still swallows the
   * gesture (so nothing behind it reacts) but never begins a move; either way
   * the press is remembered so pointer-up can tell a click from a drag.
   */
  const handleDevicePointerDown = (e: React.PointerEvent<SVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    devicePressRef.current = { x: e.clientX, y: e.clientY };
    deviceMovedRef.current = false;
    // Never let the canvas treat this as a click on empty space.
    suppressClickRef.current = true;
    if (devicePositionLocked) return;
    capturePointer(e);
    setDragDevice(true);
    onDragStateChange?.(true);
  };

  /**
   * Deliberately does not stop propagation: the canvas-level pointer-up still
   * has to run to clear the drag state.
   */
  const handleDevicePointerUp = (e: React.PointerEvent<SVGElement>) => {
    const press = devicePressRef.current;
    devicePressRef.current = null;
    if (!press || !onDeviceClick) return;
    if (deviceMovedRef.current) return;
    // A few pixels of travel is still a click, not a reposition.
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) return;
    onDeviceClick();
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    updatePointer(e);

    if (activePointersRef.current.size === 2 && onZoomChange) {
      const distance = getPinchDistance();
      if (distance) {
        e.preventDefault();
        capturePointer(e);
        pinchRef.current = { distance, zoom: effectiveZoom };
        setPanDrag(null);
        onDragStateChange?.(true);
      }
      return;
    }

    if (e.button === 2) {
      beginPan(e);
      return;
    }

    if (e.pointerType !== 'mouse' && touchPanEnabled && onPanChange) {
      beginPan(e);
      return;
    }

    if (e.button !== 0 || !safePoints.length) return;
    if (lockShell) return;
    const svgPoint = getSvgPoint(e as any, svgRef.current);
    if (!svgPoint) return;
    const cx = svgPoint.x - HALF;
    const cy = svgPoint.y - HALF;
    const world = fromCanvasCoord(cx, cy);
    // Unlocked walls are scored separately from locked ones so an unlocked
    // neighbour always wins: editing the wall next to a locked one still works.
    // A click that only lands on a locked wall still selects it, so the click
    // visibly does something and the wall panel can explain the lock.
    let best: number | null = null;
    let bestDist = 250;
    let bestProj: Point | null = null;
    let lockedBest: number | null = null;
    let lockedBestDist = 250;
    safePoints.forEach((p, idx) => {
      const next = safePoints[(idx + 1) % safePoints.length];
      const dx = next.x - p.x;
      const dy = next.y - p.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((world.x - p.x) * dx + (world.y - p.y) * dy) / len2));
      const projX = p.x + t * dx;
      const projY = p.y + t * dy;
      const dist = Math.hypot(world.x - projX, world.y - projY);
      if (isSegmentPinned(idx)) {
        if (dist < lockedBestDist) {
          lockedBestDist = dist;
          lockedBest = idx;
        }
        return;
      }
      if (dist < bestDist) {
        bestDist = dist;
        best = idx;
        bestProj = { x: projX, y: projY };
      }
    });
    const picked = best ?? lockedBest;
    // Splitting and dragging stay off limits for a locked wall; only selection
    // falls through to it.
    if (!isDoorPlacementMode && e.shiftKey && onSegmentInsert && best !== null && bestProj) {
      e.preventDefault();
      e.stopPropagation();
      onSegmentInsert(best, bestProj);
      suppressClickRef.current = true;
      return;
    }
    onSegmentSelect?.(picked);
    if (best !== null && onSegmentDragStart) {
      onSegmentDragStart(best, world);
      suppressClickRef.current = true;
      onDragStateChange?.(true);
    } else if (picked !== null) {
      // Selecting a locked wall starts no drag, so without this the click that
      // follows reaches the canvas as a "clicked empty space" deselect and the
      // panel vanishes the moment the button comes back up.
      suppressClickRef.current = true;
    }
  };

  // Furniture display geometry is derived once, because an item's body and its
  // resize/rotate handles are drawn in different layers: bodies with the rest
  // of the furniture, handles in the topmost layer so one item can never bury
  // the controls of the item beside it.
  const furnitureRenderList = (showFurniture ? furniture : []).map((item) => {
    // Use dragging/resizing/rotating state if this furniture is being edited
    const isDragging = furnitureDrag?.id === item.id;
    const isResizing = furnitureResize?.id === item.id;
    const isRotating = furnitureRotate?.id === item.id;

    // Determine display position, size, and rotation
    let displayPos = { x: item.x, y: item.y };
    let displayWidth = item.width;
    let displayDepth = item.depth;
    let displayRotation = item.rotationDeg;

    if (isDragging && furnitureDrag) {
      displayPos = furnitureDrag.currentPos || furnitureDrag.basePos;
    } else if (isResizing && furnitureResize) {
      displayPos = furnitureResize.currentPos || furnitureResize.basePos;
      const size = furnitureResize.currentSize || furnitureResize.baseSize;
      displayWidth = size.width;
      displayDepth = size.depth;
    } else if (isRotating && furnitureRotate) {
      displayRotation = furnitureRotate.currentRotation !== undefined ? furnitureRotate.currentRotation : furnitureRotate.baseRotation;
    }

    const isLockedItem = !!item.locked;
    const isSelected = selectedFurnitureId === item.id;

    return {
      item,
      isDragging,
      displayRotation,
      canvasPos: toCanvasCoord({ x: displayPos.x, y: displayPos.y }),
      canvasWidth: toCanvas(displayWidth, effectiveRangeMm),
      canvasHeight: toCanvas(displayDepth, effectiveRangeMm),
      isLockedItem,
      // A locked item still selects, so a left click always visibly does
      // something and the editor panel can explain the lock. It just never
      // starts a move.
      isSelected,
      showItemLock: isLockedItem && showLockIndicators,
      // Handles only make sense on an unlocked selection that has settled.
      showHandles: isSelected && !isLockedItem && !isDragging && !isResizing && !isRotating,
    };
  });

  // The wall-length editor is plain HTML over the SVG, in screen pixels:
  // inside a foreignObject its CSS sizes would be scaled by the viewBox.
  const wallLengthEditor = (() => {
    if (!showAllWallLengthLabels || editingWallLength === null) return null;
    const index = editingWallLength;
    const point = safePoints[index];
    const next = safePoints[(index + 1) % safePoints.length];
    if (!point || !next) return null;
    const start = toCanvasCoord(point);
    const end = toCanvasCoord(next);
    const { left, top } = svgPointToElementPx(
      { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
      viewMin,
      viewSize,
      viewport.width,
      viewport.height,
    );
    const commit = () => {
      const scale = displayUnits === 'imperial' ? 304.8 : 1000;
      const nextLength = Number(wallLengthDraft) * scale;
      if (Number.isFinite(nextLength) && nextLength > 0) onWallLengthChange?.(index, nextLength);
      setEditingWallLength(null);
    };
    return (
      <input
        autoFocus
        aria-label={`Wall ${index + 1} length in ${displayUnits === 'imperial' ? 'feet' : 'meters'}`}
        type="number"
        min="0"
        step={displayUnits === 'imperial' ? 0.25 : 0.1}
        value={wallLengthDraft}
        onChange={(event) => setWallLengthDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') setEditingWallLength(null);
        }}
        onPointerDown={(event) => event.stopPropagation()}
        style={{ left, top }}
        className="absolute z-10 h-8 w-[76px] -translate-x-1/2 -translate-y-1/2 rounded-md border border-aqua-400 bg-slate-950 px-1 text-center text-sm font-semibold text-white outline-none"
      />
    );
  })();

  return (
    <div className="relative w-full h-full">
      <svg
        ref={svgRef}
        width="100%"
        viewBox={`${viewMin} ${viewMin} ${viewSize} ${viewSize}`}
        height={height}
        className="bg-slate-900"
        style={{ touchAction: 'none' }}
        onClick={handleSvgClick}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') handlePointerUp(e);
        }}
        onPointerOver={(e) => {
        if (!safePoints.length || lockShell) return;
        const svgPoint = getSvgPoint(e as any, svgRef.current);
        if (!svgPoint) return;
          const cx = svgPoint.x - HALF;
          const cy = svgPoint.y - HALF;
          const world = { x: fromCanvas(cx, effectiveRangeMm), y: fromCanvas(cy, effectiveRangeMm) };
          let best: number | null = null;
          let bestDist = 250; // mm
          safePoints.forEach((p, idx) => {
            if (isSegmentPinned(idx)) return;
            const next = safePoints[(idx + 1) % safePoints.length];
            const dx = next.x - p.x;
            const dy = next.y - p.y;
            const len2 = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((world.x - p.x) * dx + (world.y - p.y) * dy) / len2));
            const projX = p.x + t * dx;
            const projY = p.y + t * dy;
            const dist = Math.hypot(world.x - projX, world.y - projY);
            if (dist < bestDist) {
              bestDist = dist;
              best = idx;
            }
          });
          onSegmentHover?.(best);
        }}
        onPointerOut={() => onSegmentHover?.(null)}
        onPointerDown={handlePointerDown}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          <FloorMaterialDefs />
        </defs>
        <rect x={0} y={0} width={CANVAS_SIZE} height={CANVAS_SIZE} fill={canvasColors.background} />
        {(() => {
          const lines = [];
          // Adjust grid span based on zoom level to ensure grid lines are visible when zooming out
          // When zooming out (effectiveZoom < 1), we need MORE grid coverage, not less
          // Multiply by 4 to ensure adequate coverage even at very low zoom levels
          const span = (effectiveRangeMm * 4) / Math.min(effectiveZoom, 1);
          for (let mm = -span; mm <= span; mm += effectiveGrid) {
            const posX = HALF + toCanvas(mm - panOffsetMm.x, effectiveRangeMm);
            const posY = HALF + toCanvas(mm - panOffsetMm.y, effectiveRangeMm);
            const isAxis = mm === 0;
            // Extend grid lines beyond canvas to fill viewport when zoomed out
            // Scale extension based on zoom level - more extension when zoomed out
            const lineExtend = CANVAS_SIZE * 10 / Math.min(effectiveZoom, 1);
            lines.push(
              <line
                key={`v-${mm}`}
                x1={posX}
                y1={-lineExtend}
                x2={posX}
                y2={CANVAS_SIZE + lineExtend}
                stroke={isAxis ? canvasColors.gridAxis : canvasColors.gridLine}
                strokeWidth={isAxis ? 2 : 1}
                opacity={isAxis ? 0.8 : 0.4}
                vectorEffect="non-scaling-stroke"
              />,
            );
            lines.push(
              <line
                key={`h-${mm}`}
                x1={-lineExtend}
                y1={posY}
                x2={CANVAS_SIZE + lineExtend}
                y2={posY}
                stroke={isAxis ? canvasColors.gridAxis : canvasColors.gridLine}
                strokeWidth={isAxis ? 2 : 1}
                opacity={isAxis ? 0.8 : 0.4}
                vectorEffect="non-scaling-stroke"
              />,
            );
          }
          return <g {...canvasLayerProps('floor')}>{lines}</g>;
        })()}
        {safePoints.length > 0 && (
          <g {...canvasLayerProps('shell')}>
            {showWalls && (() => {
              const path = safePoints
                .map(
                  (p, idx) =>
                    `${idx === 0 ? 'M' : 'L'} ${toCanvasCoord(p).x} ${toCanvasCoord(p).y}`,
                )
                .join(' ');
              const closedPath = `${path} Z`;
              const { fill, opacity } = getFloorFill(roomShellFillMode, floorMaterial);
              return <path d={closedPath} fill={fill} fillOpacity={opacity} stroke="#22d3ee" strokeWidth={2} vectorEffect="non-scaling-stroke" />;
            })()}
            {/* Corner handles are not drawn here - they belong to the handles
                layer at the end of the canvas, above furniture and doors. */}
            {/* Locked walls: drawn amber so the pin is visible while editing. */}
            {showWalls && showLockIndicators &&
              safePoints.map((p, idx) => {
                if (!lockedSegmentSet.has(idx)) return null;
                const next = safePoints[(idx + 1) % safePoints.length];
                if (!next) return null;
                const { x: x1, y: y1 } = toCanvasCoord(p);
                const { x: x2, y: y2 } = toCanvasCoord(next);
                return (
                  <g key={`locked-seg-${idx}`}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke="#fbbf24"
                      strokeWidth={selectedSegment === idx ? 5 : 3}
                      strokeOpacity={selectedSegment === idx ? 1 : 0.75}
                      vectorEffect="non-scaling-stroke"
                      style={{ pointerEvents: 'none' }}
                    />
                    <LockBadge
                      x={(x1 + x2) / 2}
                      y={(y1 + y2) / 2}
                      label={`Wall ${idx + 1} is locked - select it to unlock`}
                      unit={screenPx}
                    />
                  </g>
                );
              })}
            {showAllWallLengthLabels &&
              safePoints.map((point, index) => {
                const next = safePoints[(index + 1) % safePoints.length];
                const start = toCanvasCoord(point);
                const end = toCanvasCoord(next);
                const midX = (start.x + end.x) / 2;
                const midY = (start.y + end.y) / 2;
                const lengthMm = Math.hypot(next.x - point.x, next.y - point.y);
                const label = formatLength(lengthMm);
                // While editing, the HTML input drawn over the SVG (after
                // </svg>) takes the label's place.
                if (editingWallLength === index) return null;
                return (
                  <g
                    key={`locked-length-${index}`}
                    role={onWallLengthChange ? 'button' : undefined}
                    aria-label={onWallLengthChange ? `Edit wall ${index + 1} length, currently ${label}` : undefined}
                    className={onWallLengthChange ? 'cursor-pointer' : undefined}
                    onClick={(event) => {
                      if (!onWallLengthChange) return;
                      event.stopPropagation();
                      const scale = displayUnits === 'imperial' ? 304.8 : 1000;
                      setWallLengthDraft(String(Number((lengthMm / scale).toFixed(2))));
                      setEditingWallLength(index);
                    }}
                  >
                    {(() => {
                      const box = labelBoxPx(label, WALL_LABEL_HEIGHT_PX);
                      return (
                        <>
                          <rect
                            x={midX - (box.width / 2) * screenPx}
                            y={midY - (box.height / 2) * screenPx}
                            width={box.width * screenPx}
                            height={box.height * screenPx}
                            rx={6 * screenPx}
                            fill={canvasColors.outsideRoom}
                            stroke="#22d3ee99"
                            vectorEffect="non-scaling-stroke"
                          />
                          <text
                            x={midX}
                            y={midY + 4.5 * screenPx}
                            fill={isDark ? '#e2e8f0' : '#1e293b'}
                            fontSize={CANVAS_LABEL_FONT_PX * screenPx}
                            fontWeight="600"
                            textAnchor="middle"
                          >
                            {label}
                          </text>
                        </>
                      );
                    })()}
                  </g>
                );
              })}
            {!lockShell &&
              safePoints.map((p, idx) => {
                const next = safePoints[(idx + 1) % safePoints.length];
                const { x: x1, y: y1 } = toCanvasCoord(p);
                const { x: x2, y: y2 } = toCanvasCoord(next);
                const isHovered = hoveredSegment === idx;
                const isSelected = selectedSegment === idx;
                if (!isHovered && !isSelected) return null;
                // A stale hover/selection must not survive the wall being locked.
                if (isSegmentPinned(idx)) return null;
                const midX = (x1 + x2) / 2;
                const midY = (y1 + y2) / 2;
                const lenLabel = formatLength(Math.hypot(next.x - p.x, next.y - p.y));
                const lenBox = labelBoxPx(lenLabel, HOVER_LABEL_HEIGHT_PX);
                return (
                  <g key={`seg-${idx}`}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={isSelected ? '#f97316' : '#a855f7'}
                      strokeWidth={isSelected ? 4 : 3}
                      strokeOpacity={0.7}
                      vectorEffect="non-scaling-stroke"
                    />
                    <rect
                      x={midX - (lenBox.width / 2) * screenPx}
                      y={midY - lenBox.height * screenPx}
                      width={lenBox.width * screenPx}
                      height={lenBox.height * screenPx}
                      rx={5 * screenPx}
                      fill={canvasColors.outsideRoom}
                      stroke={isDark ? '#94a3b877' : '#64748b77'}
                      vectorEffect="non-scaling-stroke"
                    />
                    <text
                      x={midX}
                      y={midY - (HOVER_LABEL_HEIGHT_PX / 2 - 4.5) * screenPx}
                      fill={isDark ? '#e2e8f0' : '#1e293b'}
                      fontSize={CANVAS_LABEL_FONT_PX * screenPx}
                      textAnchor="middle"
                    >
                      {lenLabel}
                    </text>
                  </g>
                );
              })}
            {/* Clickable wall segments for door placement */}
            {isDoorPlacementMode &&
              safePoints.map((p, idx) => {
                // No new doors on a wall the user has locked. `lockShell` is
                // deliberately ignored here: it only makes the outline geometry
                // read-only (the wizard's Add Doors step always sets it), and
                // adding a door never moves a wall. Gating on it hid every hit
                // target, so wall clicks fell through and nothing was placed.
                if (!canPlaceDoorOnSegment(lockedSegmentSet, idx)) return null;
                const next = safePoints[(idx + 1) % safePoints.length];
                const { x: x1, y: y1 } = toCanvasCoord(p);
                const { x: x2, y: y2 } = toCanvasCoord(next);
                return (
                  <line
                    key={`door-placement-${idx}`}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="transparent"
                    strokeWidth={20}
                    style={{ cursor: 'crosshair', pointerEvents: 'stroke' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      const svgPoint = getSvgPoint(e as any, svgRef.current);
                      if (!svgPoint) return;
                      const cx = svgPoint.x - HALF;
                      const cy = svgPoint.y - HALF;
                      const clickWorld = fromCanvasCoord(cx, cy);

                      // Calculate position along segment (0-1)
                      const dx = next.x - p.x;
                      const dy = next.y - p.y;
                      const segmentLength = Math.hypot(dx, dy);
                      if (segmentLength < 1) return;

                      const toClickX = clickWorld.x - p.x;
                      const toClickY = clickWorld.y - p.y;
                      const projection = (toClickX * dx + toClickY * dy) / (segmentLength * segmentLength);
                      const positionOnSegment = Math.max(0, Math.min(1, projection));

                      onWallSegmentClick?.(idx, positionOnSegment);
                    }}
                  />
                );
              })}
            {/* Endpoint handles for the selected wall are drawn in the handles
                layer at the end of the canvas, for the same reason. */}
          </g>
        )}
        {previewFrom && (
          (() => {
            const { x: fx, y: fy } = toCanvasCoord(previewFrom);
            if (!previewTo) {
              return <circle cx={fx} cy={fy} r={5} fill="#a855f7" stroke="#c084fc" strokeWidth={2} />;
            }
            const { x: tx, y: ty } = toCanvasCoord(previewTo);
            const midX = (fx + tx) / 2;
            const midY = (fy + ty) / 2;
            const lenMm = Math.hypot(previewTo.x - previewFrom.x, previewTo.y - previewFrom.y);
            const lenLabel = formatLength(lenMm);
            return (
              <g>
                <line
                  x1={fx}
                  y1={fy}
                  x2={tx}
                  y2={ty}
                  stroke="#a855f7"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  vectorEffect="non-scaling-stroke"
                />
                <circle cx={fx} cy={fy} r={4} fill="#a855f7" />
                <circle cx={tx} cy={ty} r={4} fill="#a855f7" />
                <text
                  x={midX + 6 * screenPx}
                  y={midY - 6 * screenPx}
                  fill="#c084fc"
                  fontSize={CANVAS_LABEL_FONT_PX * screenPx}
                  pointerEvents="none"
                >
                  {lenLabel}
                </text>
              </g>
            );
          })()
        )}

        {/* Render doors */}
        {showDoors && doors.map((door) => {
          // Get the wall segment this door is on
          if (door.segmentIndex < 0 || door.segmentIndex >= safePoints.length) return null;

          const segmentStart = safePoints[door.segmentIndex];
          const segmentEnd = safePoints[(door.segmentIndex + 1) % safePoints.length];
          if (!segmentStart || !segmentEnd) return null;

          // Calculate door position along the segment
          const doorX = segmentStart.x + (segmentEnd.x - segmentStart.x) * door.positionOnSegment;
          const doorY = segmentStart.y + (segmentEnd.y - segmentStart.y) * door.positionOnSegment;

          // Calculate segment angle
          const dx = segmentEnd.x - segmentStart.x;
          const dy = segmentEnd.y - segmentStart.y;
          const segmentAngle = Math.atan2(dy, dx) * (180 / Math.PI);

          // Convert to canvas coordinates
          const canvasDoorPos = toCanvasCoord({ x: doorX, y: doorY });
          const canvasDoorWidth = toCanvas(door.widthMm, effectiveRangeMm);
          const doorStyle = door.style ?? 'single';
          // Make swing radius same as door width in world coordinates (so it's proportional)
          const swingRadius = canvasDoorWidth;

          // The lock still blocks dragging everywhere; only its decoration is
          // limited to the builder, so read-only views look untouched.
          const isLockedDoor = !!door.locked;
          const showDoorLock = isLockedDoor && showLockIndicators;
          // Same as furniture: a locked door still selects, it just never moves.
          const isSelected = selectedDoorId === door.id;

          // Calculate hinge position and swing direction
          const hingeOffset = door.swingSide === 'right' ? canvasDoorWidth / 2 : -canvasDoorWidth / 2;

          // Calculate arc for a 90-degree door swing
          // The arc traces the path of the door's free end (opposite from hinge)

          // Room interior lies on different sides of the wall depending on polygon winding.
          const arcDirection = door.swingDirection === 'in' ? inwardNormalSign : -inwardNormalSign;

          // The arc goes from closed position (along wall) to open position (perpendicular)
          // Start: FREE end of door when closed (opposite from hinge, along x-axis)
          const arcStartX = door.swingSide === 'left' ? canvasDoorWidth / 2 : -canvasDoorWidth / 2;
          const arcStartY = 0;

          // End: FREE end of door when fully open (perpendicular to wall)
          // The free end moves in the arc direction by the door width distance
          const arcEndX = hingeOffset;
          const arcEndY = arcDirection * canvasDoorWidth;

          // Determine which arc to draw (0 = short 90° arc, 1 = long arc)
          const largeArcFlag = 0;

          const startVector = { x: arcStartX - hingeOffset, y: arcStartY };
          const endVector = { x: arcEndX - hingeOffset, y: arcEndY };
          const crossProduct = (startVector.x * endVector.y) - (startVector.y * endVector.x);
          const sweepFlag = crossProduct > 0 ? 1 : 0;
          const geometry = getDoorGeometry(
            { ...door, style: doorStyle, widthMm: canvasDoorWidth },
            inwardNormalSign,
            { padding: 8, shallowDepth: 14 },
          );
          const hit = geometry.hitBounds;

          return (
            <g key={door.id} {...canvasLayerProps('doors')}>
              {/* Door group with transform */}
              <g transform={`translate(${canvasDoorPos.x}, ${canvasDoorPos.y}) rotate(${segmentAngle})`}>
                {/* Selection highlight (when selected) */}
                {isSelected && (
                  <rect
                    x={hit.x}
                    y={hit.y}
                    width={hit.width}
                    height={hit.height}
                    fill={showDoorLock ? 'rgba(251, 191, 36, 0.1)' : 'rgba(6, 182, 212, 0.1)'}
                    stroke={showDoorLock ? '#fbbf24' : '#06b6d4'}
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    rx={4}
                    style={{ pointerEvents: 'none' }}
                  />
                )}

                {/* Invisible clickable area for easier selection */}
                <rect
                  x={hit.x}
                  y={hit.y}
                  width={hit.width}
                  height={hit.height}
                  fill="transparent"
                  style={{
                    cursor: isLockedDoor ? 'not-allowed' : isSelected ? 'grab' : 'pointer',
                    pointerEvents: 'all',
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    if (e.cancelable) e.preventDefault();
                    suppressClickRef.current = true;

                    // Locked: select it so the panel opens and says why, but do
                    // not capture the pointer or begin a drag.
                    if (isLockedDoor) {
                      onDoorSelect?.(door.id);
                      return;
                    }

                    capturePointer(e);

                    // Select the door
                    onDoorSelect?.(door.id);

                    // Start dragging if selected
                    if (isSelected) {
                      onDoorDragStart?.(door.id, doorX, doorY);
                      onDragStateChange?.(true);
                    }
                  }}
                />

                {/* Door frame/opening (perpendicular to wall) - white/light color to stand out */}
                <line
                  x1={-canvasDoorWidth / 2}
                  y1={0}
                  x2={canvasDoorWidth / 2}
                  y2={0}
                  stroke={isSelected ? '#06b6d4' : '#ffffff'}
                  strokeWidth={isSelected ? 4 : 3}
                  vectorEffect="non-scaling-stroke"
                  style={{ cursor: 'pointer', pointerEvents: 'none' }}
                />

                {/* Single hinged leaf and swing clearance. */}
                {doorStyle === 'single' && door.swingDirection && (
                  <path
                    d={`M ${arcStartX} ${arcStartY} A ${swingRadius} ${swingRadius} 0 ${largeArcFlag} ${sweepFlag} ${arcEndX} ${arcEndY}`}
                    stroke={isSelected ? '#06b6d4' : '#000000'}
                    strokeWidth={2}
                    fill="none"
                    strokeDasharray="6 4"
                    vectorEffect="non-scaling-stroke"
                    style={{ pointerEvents: 'none' }}
                  />
                )}

                {doorStyle === 'single' && <line
                  x1={hingeOffset}
                  y1={0}
                  x2={hingeOffset}
                  y2={arcEndY}
                  stroke={isSelected ? '#06b6d4' : '#8b5a3c'}
                  strokeWidth={4}
                  vectorEffect="non-scaling-stroke"
                  style={{ pointerEvents: 'none' }}
                />}

                {/* Hinge indicator - metallic look */}
                {doorStyle === 'single' && <circle
                  cx={hingeOffset}
                  cy={0}
                  r={4}
                  fill={isSelected ? '#06b6d4' : '#71717a'}
                  stroke={isSelected ? '#0891b2' : '#52525b'}
                  strokeWidth={1}
                  style={{ pointerEvents: 'none' }}
                />}

                {/* Sliding leaf drawn slid open beside the opening, with a dashed path
                    across the gap showing its travel and grey stops at the track ends -
                    the same language as the hinged leaf, its swing arc and hinge dot. */}
                {doorStyle === 'sliding' && geometry.slidingPanel && (() => {
                  const panel = geometry.slidingPanel;
                  const leadingEdgeX = panel.direction > 0 ? panel.startX : panel.endX;
                  const farJambX = panel.direction > 0 ? -canvasDoorWidth / 2 : canvasDoorWidth / 2;
                  const stowedEndX = panel.direction > 0 ? panel.endX : panel.startX;
                  const stopFill = isSelected ? '#06b6d4' : '#71717a';
                  const stopStroke = isSelected ? '#0891b2' : '#52525b';
                  return <g style={{ pointerEvents: 'none' }}>
                    <line x1={leadingEdgeX} y1={panel.y} x2={farJambX} y2={panel.y} stroke={isSelected ? '#06b6d4' : '#000000'} strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
                    <line x1={panel.startX} y1={panel.y} x2={panel.endX} y2={panel.y} stroke={isSelected ? '#06b6d4' : '#8b5a3c'} strokeWidth={4} vectorEffect="non-scaling-stroke" />
                    <circle cx={farJambX} cy={panel.y} r={3} fill={stopFill} stroke={stopStroke} strokeWidth={1} />
                    <circle cx={stowedEndX} cy={panel.y} r={3} fill={stopFill} stroke={stopStroke} strokeWidth={1} />
                  </g>;
                })()}

                {/* Cased opening: solid jamb blocks either side and the dashed header
                    line floor plans use for an opening with no leaf. */}
                {doorStyle === 'opening' && (() => {
                  const jambWidth = 5;
                  const jambHeight = 16;
                  const jambFill = isSelected ? '#06b6d4' : '#94a3b8';
                  const jambStroke = isSelected ? '#0891b2' : '#475569';
                  return <g style={{ pointerEvents: 'none' }}>
                    <line x1={-canvasDoorWidth / 2} y1={0} x2={canvasDoorWidth / 2} y2={0} stroke={isSelected ? '#0891b2' : '#64748b'} strokeWidth={1.5} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
                    <rect x={-canvasDoorWidth / 2 - jambWidth / 2} y={-jambHeight / 2} width={jambWidth} height={jambHeight} rx={1} fill={jambFill} stroke={jambStroke} strokeWidth={1} />
                    <rect x={canvasDoorWidth / 2 - jambWidth / 2} y={-jambHeight / 2} width={jambWidth} height={jambHeight} rx={1} fill={jambFill} stroke={jambStroke} strokeWidth={1} />
                  </g>;
                })()}

                {/* Opposing half-width leaves with mirrored clearance arcs. */}
                {doorStyle === 'double' && geometry.leaves?.map((leaf) => {
                  const closedX = leaf.hingeX < 0 ? 0 : 0;
                  return <g key={leaf.hingeX}>
                    <path d={`M ${closedX} 0 A ${canvasDoorWidth / 2} ${canvasDoorWidth / 2} 0 0 ${leaf.sweep} ${leaf.endX} ${leaf.endY}`} stroke={isSelected ? '#06b6d4' : '#000000'} strokeWidth={2} fill="none" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
                    <line x1={leaf.hingeX} y1={0} x2={leaf.endX} y2={leaf.endY} stroke={isSelected ? '#06b6d4' : '#8b5a3c'} strokeWidth={4} vectorEffect="non-scaling-stroke" />
                    <circle cx={leaf.hingeX} cy={0} r={4} fill={isSelected ? '#06b6d4' : '#71717a'} />
                  </g>;
                })}
              </g>
              {showDoorLock && (
                <LockBadge
                  x={canvasDoorPos.x}
                  y={canvasDoorPos.y}
                  label="Door is locked - select it to unlock"
                  unit={screenPx}
                />
              )}
            </g>
          );
        })}

        {/* Render furniture bodies. Their resize/rotate handles live in the
            handles layer at the end of the canvas. */}
        {furnitureRenderList.map(({
          item,
          isDragging,
          displayRotation,
          canvasPos,
          canvasWidth,
          canvasHeight,
          isLockedItem,
          isSelected,
          showItemLock,
        }) => {
          const Icon = getFurnitureIcon(item.typeId);
          const customType = getCustomFurnitureType(customFurniture, item.typeId);

          return (
            <g key={item.id} {...canvasLayerProps('furniture')}>
              {/* Main furniture group with transform */}
              <g transform={`translate(${canvasPos.x}, ${canvasPos.y}) rotate(${displayRotation})`}>
                {/* Furniture icon - render directly as SVG to fill bounds */}
                {Icon && (
                  <svg
                    x={-canvasWidth / 2}
                    y={-canvasHeight / 2}
                    width={canvasWidth}
                    height={canvasHeight}
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    style={{ overflow: 'visible', pointerEvents: 'none' }}
                  >
                    <Icon />
                  </svg>
                )}
                {!Icon && customType && (
                  <svg
                    x={-canvasWidth / 2}
                    y={-canvasHeight / 2}
                    width={canvasWidth}
                    height={canvasHeight}
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    style={{ overflow: 'visible', pointerEvents: 'none' }}
                  >
                    <CustomFurniturePreview furniture={customType} />
                  </svg>
                )}
                {/* Clickable interaction rectangle - positioned over furniture */}
                <rect
                  x={-canvasWidth / 2}
                  y={-canvasHeight / 2}
                  width={canvasWidth}
                  height={canvasHeight}
                  fill="transparent"
                  stroke={showItemLock ? '#fbbf24' : isSelected ? '#0ea5e9' : 'transparent'}
                  strokeWidth={showItemLock ? (isSelected ? 2.5 : 2) : isSelected ? 2 : 0}
                  strokeDasharray={isSelected || showItemLock ? '4 2' : undefined}
                  rx={3}
                  style={{
                    cursor: isLockedItem ? 'not-allowed' : isDragging ? 'grabbing' : 'grab',
                    pointerEvents: 'all',
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (e.cancelable) e.preventDefault();
                    suppressClickRef.current = true;
                    // Locked: select it so the panel opens and says why, but do
                    // not capture the pointer or begin a drag.
                    if (isLockedItem) {
                      onFurnitureSelect?.(item.id);
                      return;
                    }
                    capturePointer(e);
                    const worldPos = toWorldFromEvent(e as any);
                    if (!worldPos) return;
                    setFurnitureDrag({ id: item.id, start: worldPos, basePos: { x: item.x, y: item.y } });
                    onDragStateChange?.(true);
                    onFurnitureSelect?.(item.id);
                  }}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                />
              </g>

              {showItemLock && (
                <LockBadge
                  x={canvasPos.x}
                  y={canvasPos.y}
                  label="Furniture is locked - select it to unlock"
                  unit={screenPx}
                />
              )}
            </g>
          );
        })}

        {/* Build device element for non-interactive mode (Zone Editor) - passed to renderOverlay for z-order control */}
        {renderOverlay?.({
          screenPixelUnit: zoneHandleUnit(effectiveZoom, viewport.width, viewport.height),
          toCanvas: toCanvasCoord,
          fromCanvas: fromCanvasCoord,
          toWorldFromEvent,
          svgRef,
          rangeMm: effectiveRangeMm,
          roomShellPoints: safePoints,
          devicePlacement: safePlacement,
          fieldOfViewDeg: effectiveFov,
          onCanvasPointerMove: handlePointerMove,
          onCanvasPointerRelease: handlePointerUp,
          deviceElement: (!deviceInteractive && (showDevice || showRadar) && devicePlacement && safePlacement) ? (() => {
            const { x: px, y: py } = toCanvasCoord(safePlacement);
            // Add 90 degrees so that 0 degrees points down (Y+) instead of right (X+)
            const rotationRad = (((safePlacement.rotationDeg ?? 0) + 90) * Math.PI) / 180;
            const halfFov = (effectiveFov * Math.PI) / 360;
            const range = effectiveMaxRange * 1000;

            // Calculate radar coverage points
            const deviceWorld = { x: safePlacement.x, y: safePlacement.y };
            const a1 = rotationRad - halfFov;
            const a2 = rotationRad + halfFov;
            const heightCoveragePath = getHeightCoveragePathData(deviceWorld, rotationRad);

            // World coordinates for radar edges
            const edge1World = {
              x: deviceWorld.x + Math.cos(a1) * range,
              y: deviceWorld.y + Math.sin(a1) * range,
            };
            const edge2World = {
              x: deviceWorld.x + Math.cos(a2) * range,
              y: deviceWorld.y + Math.sin(a2) * range,
            };

            // Build radar polygon with wall clipping
            let radarPoints: Point[] = [deviceWorld];

            if (clipRadarToWalls && safePoints.length >= 3) {
              const minClipDistance = 10; // Minimum 10mm to avoid clipping at device position

              // Clip radar edge 1 against walls
              let clippedEdge1 = edge1World;
              let minDist1 = Infinity;

              for (let i = 0; i < safePoints.length; i++) {
                const wallStart = safePoints[i];
                const wallEnd = safePoints[(i + 1) % safePoints.length];
                const intersection = lineIntersection(deviceWorld, edge1World, wallStart, wallEnd);

                if (intersection) {
                  const dist = Math.hypot(intersection.x - deviceWorld.x, intersection.y - deviceWorld.y);
                  // Only clip if the intersection is beyond minimum distance from device
                  if (dist > minClipDistance && dist < minDist1) {
                    minDist1 = dist;
                    clippedEdge1 = intersection;
                  }
                }
              }

              // Clip radar edge 2 against walls
              let clippedEdge2 = edge2World;
              let minDist2 = Infinity;

              for (let i = 0; i < safePoints.length; i++) {
                const wallStart = safePoints[i];
                const wallEnd = safePoints[(i + 1) % safePoints.length];
                const intersection = lineIntersection(deviceWorld, edge2World, wallStart, wallEnd);

                if (intersection) {
                  const dist = Math.hypot(intersection.x - deviceWorld.x, intersection.y - deviceWorld.y);
                  // Only clip if the intersection is beyond minimum distance from device
                  if (dist > minClipDistance && dist < minDist2) {
                    minDist2 = dist;
                    clippedEdge2 = intersection;
                  }
                }
              }

              // Sample points along the arc to check for wall intersections
              const arcSteps = 32;
              const angleStep = (effectiveFov * Math.PI / 180) / arcSteps;

              for (let i = 0; i <= arcSteps; i++) {
                const angle = a1 + i * angleStep;
                const rayEnd = {
                  x: deviceWorld.x + Math.cos(angle) * range,
                  y: deviceWorld.y + Math.sin(angle) * range,
                };

                let clippedPoint = rayEnd;
                let minDist = Infinity;

                for (let j = 0; j < safePoints.length; j++) {
                  const wallStart = safePoints[j];
                  const wallEnd = safePoints[(j + 1) % safePoints.length];
                  const intersection = lineIntersection(deviceWorld, rayEnd, wallStart, wallEnd);

                  if (intersection) {
                    const dist = Math.hypot(intersection.x - deviceWorld.x, intersection.y - deviceWorld.y);
                    // Only clip if the intersection is beyond minimum distance from device
                    if (dist > minClipDistance && dist < minDist) {
                      minDist = dist;
                      clippedPoint = intersection;
                    }
                  }
                }

                radarPoints.push(clippedPoint);
              }
            } else {
              // No wall clipping - draw proper arc
              const arcSteps = 32;
              const angleStep = (effectiveFov * Math.PI / 180) / arcSteps;

              for (let i = 0; i <= arcSteps; i++) {
                const angle = a1 + i * angleStep;
                const arcPoint = {
                  x: deviceWorld.x + Math.cos(angle) * range,
                  y: deviceWorld.y + Math.sin(angle) * range,
                };
                radarPoints.push(arcPoint);
              }
            }

            // Convert to canvas coordinates
            const radarPath = radarPoints.map(toCanvasCoord);

            // Screen-sized marker: constant on screen at every zoom level.
            const iconSize = markerPx * screenPx;
            const iconRotationDeg = safePlacement.mountType === 'ceiling' ? (safePlacement.rotationDeg ?? 0) : 0;

            return (
              <g style={{ pointerEvents: 'none' }} {...canvasLayerProps('device')}>
                {heightCoveragePath && (
                  <path
                    d={heightCoveragePath}
                    fill="#22c55e22"
                    stroke="#22c55e"
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                    style={{ pointerEvents: 'none' }}
                  />
                )}
                {/* Radar coverage overlay - visible but non-blocking with pointerEvents: 'none' */}
                {showRadar && <RadarFan points={radarPath} screenPx={screenPx} />}

                {/* Device marker is independent from coverage. */}
                {showDevice && (deviceMarkerStyle === 'node' ? (
                  <circle cx={px} cy={py} r={Math.max(4 * screenPx, iconSize / 3)} fill="#38bdf880" stroke="#e0f2fe" strokeWidth={1.5 * screenPx} opacity={markerOpacity} />
                ) : deviceIconUrl ? (
                  <g transform={`translate(${px}, ${py}) rotate(${iconRotationDeg})`} opacity={markerOpacity}>
                    <image
                      href={deviceIconUrl}
                      x={-iconSize / 2}
                      y={-iconSize / 2}
                      width={iconSize}
                      height={iconSize}
                      style={{ cursor: 'default', pointerEvents: 'none' }}
                    />
                  </g>
                ) : (
                  <g opacity={markerOpacity}>
                    {/* Fallback: circle with direction indicator */}
                    <circle
                      cx={px}
                      cy={py}
                      r={iconSize / 3}
                      fill="#3b82f6"
                      stroke="#1d4ed8"
                      strokeWidth={2 * screenPx}
                      style={{ cursor: 'default', pointerEvents: 'none' }}
                    />
                    <line
                      x1={px}
                      y1={py}
                      x2={px + Math.cos(rotationRad) * iconSize / 2}
                      y2={py + Math.sin(rotationRad) * iconSize / 2}
                      stroke="#ffffff"
                      strokeWidth={3 * screenPx}
                      strokeLinecap="round"
                      style={{ pointerEvents: 'none' }}
                    />
                  </g>
                ))}
                {showDevice && renderPlannedMarker(px, py, iconSize)}
              </g>
            );
          })() : undefined,
        })}

        {/* Device rendering - when interactive (Room Builder), render AFTER overlay so device can be dragged */}
        {deviceInteractive && (showDevice || showRadar) && devicePlacement && safePlacement && (
          (() => {
            const { x: px, y: py } = toCanvasCoord(safePlacement);
            // Add 90 degrees so that 0 degrees points down (Y+) instead of right (X+)
            const rotationRad = (((safePlacement.rotationDeg ?? 0) + 90) * Math.PI) / 180;
            const halfFov = (effectiveFov * Math.PI) / 360;
            const range = effectiveMaxRange * 1000;

            // Calculate radar coverage points
            const deviceWorld = { x: safePlacement.x, y: safePlacement.y };
            const a1 = rotationRad - halfFov;
            const a2 = rotationRad + halfFov;
            const heightCoveragePath = getHeightCoveragePathData(deviceWorld, rotationRad);

            // World coordinates for radar edges
            const edge1World = {
              x: deviceWorld.x + Math.cos(a1) * range,
              y: deviceWorld.y + Math.sin(a1) * range,
            };
            const edge2World = {
              x: deviceWorld.x + Math.cos(a2) * range,
              y: deviceWorld.y + Math.sin(a2) * range,
            };

            // Build radar polygon with wall clipping
            let radarPoints: Point[] = [deviceWorld];

            if (clipRadarToWalls && safePoints.length >= 3) {
              const minClipDistance = 10;

              let clippedEdge1 = edge1World;
              let minDist1 = Infinity;

              for (let i = 0; i < safePoints.length; i++) {
                const wallStart = safePoints[i];
                const wallEnd = safePoints[(i + 1) % safePoints.length];
                const intersection = lineIntersection(deviceWorld, edge1World, wallStart, wallEnd);

                if (intersection) {
                  const dist = Math.hypot(intersection.x - deviceWorld.x, intersection.y - deviceWorld.y);
                  if (dist > minClipDistance && dist < minDist1) {
                    minDist1 = dist;
                    clippedEdge1 = intersection;
                  }
                }
              }

              let clippedEdge2 = edge2World;
              let minDist2 = Infinity;

              for (let i = 0; i < safePoints.length; i++) {
                const wallStart = safePoints[i];
                const wallEnd = safePoints[(i + 1) % safePoints.length];
                const intersection = lineIntersection(deviceWorld, edge2World, wallStart, wallEnd);

                if (intersection) {
                  const dist = Math.hypot(intersection.x - deviceWorld.x, intersection.y - deviceWorld.y);
                  if (dist > minClipDistance && dist < minDist2) {
                    minDist2 = dist;
                    clippedEdge2 = intersection;
                  }
                }
              }

              const arcSteps = 32;
              const angleStep = (effectiveFov * Math.PI / 180) / arcSteps;

              for (let i = 0; i <= arcSteps; i++) {
                const angle = a1 + i * angleStep;
                const rayEnd = {
                  x: deviceWorld.x + Math.cos(angle) * range,
                  y: deviceWorld.y + Math.sin(angle) * range,
                };

                let clippedPoint = rayEnd;
                let minDist = Infinity;

                for (let j = 0; j < safePoints.length; j++) {
                  const wallStart = safePoints[j];
                  const wallEnd = safePoints[(j + 1) % safePoints.length];
                  const intersection = lineIntersection(deviceWorld, rayEnd, wallStart, wallEnd);

                  if (intersection) {
                    const dist = Math.hypot(intersection.x - deviceWorld.x, intersection.y - deviceWorld.y);
                    if (dist > minClipDistance && dist < minDist) {
                      minDist = dist;
                      clippedPoint = intersection;
                    }
                  }
                }

                radarPoints.push(clippedPoint);
              }
            } else {
              const arcSteps = 32;
              for (let i = 0; i <= arcSteps; i++) {
                const angle = a1 + (i / arcSteps) * (a2 - a1);
                const arcPoint = {
                  x: deviceWorld.x + Math.cos(angle) * range,
                  y: deviceWorld.y + Math.sin(angle) * range,
                };
                radarPoints.push(arcPoint);
              }
            }

            const radarPath = radarPoints.map(toCanvasCoord);

            // Screen-sized marker: constant on screen at every zoom level.
            const iconSize = markerPx * screenPx;
            const iconRotationDeg = safePlacement.mountType === 'ceiling' ? (safePlacement.rotationDeg ?? 0) : 0;

            return (
              <g {...canvasLayerProps('device')}>
                {heightCoveragePath && (
                  <path
                    d={heightCoveragePath}
                    fill="#22c55e22"
                    stroke="#22c55e"
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                    style={{ pointerEvents: 'none' }}
                  />
                )}
                {showRadar && <RadarFan points={radarPath} screenPx={screenPx} />}

                {showDevice && <g opacity={markerOpacity} style={{ pointerEvents: 'none' }}>
                {deviceMarkerStyle === 'node' ? (
                  <circle cx={px} cy={py} r={Math.max(4 * screenPx, iconSize / 3)} fill="#38bdf880" stroke="#e0f2fe" strokeWidth={1.5 * screenPx} />
                ) : deviceIconUrl ? (
                  <g transform={`translate(${px}, ${py}) rotate(${iconRotationDeg})`}>
                    <image
                      href={deviceIconUrl}
                      x={-iconSize / 2}
                      y={-iconSize / 2}
                      width={iconSize}
                      height={iconSize}
                      style={{
                        cursor: devicePositionLocked ? (onDeviceClick ? 'pointer' : 'not-allowed') : 'grab',
                        pointerEvents: 'none',
                      }}
                    />
                  </g>
                ) : (
                  <>
                    <circle
                      cx={px}
                      cy={py}
                      r={iconSize / 3}
                      fill="#3b82f6"
                      stroke="#1d4ed8"
                      strokeWidth={2 * screenPx}
                      style={{
                        cursor: devicePositionLocked ? (onDeviceClick ? 'pointer' : 'not-allowed') : 'grab',
                      }}
                    />
                    <line
                      x1={px}
                      y1={py}
                      x2={px + Math.cos(rotationRad) * iconSize / 2}
                      y2={py + Math.sin(rotationRad) * iconSize / 2}
                      stroke="#ffffff"
                      strokeWidth={3 * screenPx}
                      strokeLinecap="round"
                      // Drawn over the icon, so it must not steal its clicks.
                      style={{ pointerEvents: 'none' }}
                    />
                  </>
                )}
                </g>}
                {showDevice && renderPlannedMarker(px, py, iconSize)}
                {showDevice && (
                  <circle cx={px} cy={py} r={Math.max(22 * screenPx, iconSize / 2)} fill="transparent" onPointerDown={handleDevicePointerDown} onPointerUp={handleDevicePointerUp} style={{ cursor: devicePositionLocked ? (onDeviceClick ? 'pointer' : 'not-allowed') : 'grab' }} aria-label="Device marker" />
                )}
                {showDevice && devicePositionLocked && showLockIndicators && (
                  <LockBadge
                    x={px + iconSize / 2}
                    y={py - iconSize / 2}
                    label="Device position is locked - rotation is still adjustable"
                    unit={screenPx}
                  />
                )}
              </g>
            );
          })()
        )}

        {/* Editing handles - always the last layer of the canvas.
            SVG has no z-index, so a later sibling both paints over an earlier
            one and wins its clicks. Drawn any earlier, a corner node sitting
            behind a sofa would be invisible *and* dead: the furniture's
            transparent hit rect would swallow the press that should have
            grabbed the corner. Keeping every handle here also means one
            furniture item can never bury the grips of the item beside it. */}
        <g
          {...canvasLayerProps('handles')}
          // In door placement mode a click belongs to the wall under the
          // pointer, so the handles stay visible but let it through.
          style={isDoorPlacementMode ? { pointerEvents: 'none' } : undefined}
        >
          {/* Wall corner handles */}
          {!lockShell &&
            safePoints.map((p, idx) => {
              // A corner shared with a locked wall would drag that wall too.
              if (isVertexPinned(idx)) return null;
              const { x: cx, y: cy } = toCanvasCoord(p);
              return (
                <g key={`pt-${idx}`}>
                  {/* Compact visible dot; the transparent circle is the grab area.
                      It inherits pointer-events: none in door placement mode. */}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={vertexHandleRadius}
                    fill="#0ea5e9"
                    stroke="#e0f2fe"
                    strokeWidth={handleStrokeWidth}
                    vectorEffect="non-scaling-stroke"
                    style={{ pointerEvents: 'none' }}
                  />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={handleHitRadius}
                    fill="transparent"
                    onPointerDown={handleDragStart(idx)}
                  />
                </g>
              );
            })}

          {/* Endpoint handles for the selected wall */}
          {!lockShell &&
            safePoints.length > 0 &&
            selectedSegment !== null &&
            selectedSegment !== undefined &&
            !isSegmentPinned(selectedSegment) &&
            (() => {
              const p = safePoints[selectedSegment];
              const next = safePoints[(selectedSegment + 1) % safePoints.length];
              if (!p || !next) return null;
              const { x: x1, y: y1 } = toCanvasCoord(p);
              const { x: x2, y: y2 } = toCanvasCoord(next);
              return (
                <>
                  {/* Compact visible squares; the transparent circles are the grab areas. */}
                  {([
                    { end: 'start' as const, point: p, x: x1, y: y1 },
                    { end: 'end' as const, point: next, x: x2, y: y2 },
                  ]).map(({ end, point, x, y }) => (
                    <g key={`endpoint-${end}`}>
                      <rect
                        x={x - endpointHandleSize / 2}
                        y={y - endpointHandleSize / 2}
                        width={endpointHandleSize}
                        height={endpointHandleSize}
                        fill="#0ea5e9"
                        stroke="#e0f2fe"
                        strokeWidth={handleStrokeWidth}
                        rx={endpointHandleRadius}
                        vectorEffect="non-scaling-stroke"
                        style={{ pointerEvents: 'none' }}
                      />
                      <circle
                        cx={x}
                        cy={y}
                        r={handleHitRadius}
                        fill="transparent"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          if (e.cancelable) e.preventDefault();
                          capturePointer(e);
                          if (onEndpointDragStart) {
                            const world = toWorldFromEvent(e as any) ?? { x: point.x, y: point.y };
                            onEndpointDragStart(selectedSegment, end, world);
                            suppressClickRef.current = true;
                            onDragStateChange?.(true);
                          }
                        }}
                      />
                    </g>
                  ))}
                </>
              );
            })()}

          {/* Furniture resize and rotation handles (only for a selected,
              unlocked item that is not mid-drag) */}
          {furnitureRenderList.map(({ item, canvasPos, canvasWidth, canvasHeight, displayRotation, showHandles }) => {
            if (!showHandles) return null;
            const handleSize = 14;
            const handles: Array<{ corner: 'nw' | 'ne' | 'sw' | 'se'; x: number; y: number; cursor: string }> = [
              { corner: 'nw', x: -canvasWidth / 2, y: -canvasHeight / 2, cursor: 'nwse-resize' },
              { corner: 'ne', x: canvasWidth / 2, y: -canvasHeight / 2, cursor: 'nesw-resize' },
              { corner: 'sw', x: -canvasWidth / 2, y: canvasHeight / 2, cursor: 'nesw-resize' },
              { corner: 'se', x: canvasWidth / 2, y: canvasHeight / 2, cursor: 'nwse-resize' },
            ];

            return (
              <g key={`furniture-handles-${item.id}`}>
                {handles.map((handle) => (
                  <rect
                    key={handle.corner}
                    x={handle.x - handleSize / 2}
                    y={handle.y - handleSize / 2}
                    width={handleSize}
                    height={handleSize}
                    fill="#0ea5e9"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                    rx={1}
                    transform={`translate(${canvasPos.x}, ${canvasPos.y}) rotate(${displayRotation})`}
                    style={{ transformOrigin: '0 0', cursor: handle.cursor }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      if (e.cancelable) e.preventDefault();
                      capturePointer(e);
                      const worldPos = toWorldFromEvent(e as any);
                      if (!worldPos) return;
                      suppressClickRef.current = true;
                      setFurnitureResize({
                        id: item.id,
                        corner: handle.corner,
                        start: worldPos,
                        baseSize: { width: item.width, depth: item.depth },
                        basePos: { x: item.x, y: item.y },
                      });
                      onDragStateChange?.(true);
                    }}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                  />
                ))}
                {/* Rotation handle (at top center) */}
                <g transform={`translate(${canvasPos.x}, ${canvasPos.y}) rotate(${displayRotation})`}>
                  {/* Line connecting to rotation handle */}
                  <line
                    x1={0}
                    y1={-canvasHeight / 2}
                    x2={0}
                    y2={-canvasHeight / 2 - 20}
                    stroke="#a855f7"
                    strokeWidth={2}
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={0}
                    cy={-canvasHeight / 2 - 20}
                    r={24}
                    fill="transparent"
                    style={{ cursor: 'grab', pointerEvents: 'all' }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      if (e.cancelable) e.preventDefault();
                      capturePointer(e);
                      const worldPos = toWorldFromEvent(e as any);
                      if (!worldPos) return;
                      suppressClickRef.current = true;
                      setFurnitureRotate({
                        id: item.id,
                        start: worldPos,
                        centerPos: { x: item.x, y: item.y },
                        baseRotation: item.rotationDeg,
                      });
                      onDragStateChange?.(true);
                    }}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                  />
                  {/* Rotation handle circle */}
                  <circle
                    cx={0}
                    cy={-canvasHeight / 2 - 20}
                    r={10}
                    fill="#a855f7"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                    style={{ cursor: 'grab', pointerEvents: 'all' }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      if (e.cancelable) e.preventDefault();
                      capturePointer(e);
                      const worldPos = toWorldFromEvent(e as any);
                      if (!worldPos) return;
                      suppressClickRef.current = true;
                      setFurnitureRotate({
                        id: item.id,
                        start: worldPos,
                        centerPos: { x: item.x, y: item.y },
                        baseRotation: item.rotationDeg,
                      });
                      onDragStateChange?.(true);
                    }}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                  />
                </g>
              </g>
            );
          })}
        </g>
      </svg>
      {wallLengthEditor}
    </div>
  );
};
