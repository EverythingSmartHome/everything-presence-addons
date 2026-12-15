import { MARKER_SCALE_MAX, MARKER_SCALE_MIN } from './deviceMarkerSettings.ts';

// Room canvas overlays (wall length labels, the Planned tag, the device
// marker) are sized in screen pixels and converted to SVG units with
// zoneHandleUnit, so they keep the same on-screen size at every zoom level
// and viewport size.

export const CANVAS_LABEL_FONT_PX = 13;
export const PLANNED_LABEL_FONT_PX = 12;
// Background heights for the always-on wall labels and the hover label.
export const WALL_LABEL_HEIGHT_PX = 24;
export const HOVER_LABEL_HEIGHT_PX = 20;
// Generous average advance for a semibold UI sans-serif. Digits are about
// 0.56em; overestimating keeps "12 ft 11 in" inside its background.
export const CANVAS_LABEL_CHAR_EM = 0.62;
export const CANVAS_LABEL_PADDING_PX = 8;
export const CANVAS_LABEL_MIN_WIDTH_PX = 40;

export const estimateLabelWidthPx = (text: string, fontPx: number = CANVAS_LABEL_FONT_PX): number =>
  String(text ?? '').length * fontPx * CANVAS_LABEL_CHAR_EM;

// Background box for a label, in screen pixels.
export const labelBoxPx = (
  text: string,
  height: number,
  fontPx: number = CANVAS_LABEL_FONT_PX,
): { width: number; height: number } => ({
  width: Math.max(CANVAS_LABEL_MIN_WIDTH_PX, Math.ceil(estimateLabelWidthPx(text, fontPx) + CANVAS_LABEL_PADDING_PX * 2)),
  height,
});

// Maps an SVG user-space point to CSS pixels from the SVG element's top-left
// corner, for a square viewBox (viewMin, viewMin, viewSize, viewSize) drawn
// with the default xMidYMid meet into a width x height element.
export const svgPointToElementPx = (
  point: { x: number; y: number },
  viewMin: number,
  viewSize: number,
  width: number,
  height: number,
): { left: number; top: number } => {
  const side = Math.min(width, height);
  const scale = side > 0 && viewSize > 0 ? side / viewSize : 1;
  return {
    left: (width - viewSize * scale) / 2 + (point.x - viewMin) * scale,
    top: (height - viewSize * scale) / 2 + (point.y - viewMin) * scale,
  };
};

// On-screen size of the device marker: 36px at the default marker scale
// (0.5), following the user's marker-scale setting within its bounds.
export const DEVICE_MARKER_BASE_PX = 72;
export const deviceMarkerPx = (scale: unknown): number =>
  DEVICE_MARKER_BASE_PX *
  Math.min(MARKER_SCALE_MAX, Math.max(MARKER_SCALE_MIN, typeof scale === 'number' && Number.isFinite(scale) ? scale : 0.5));
