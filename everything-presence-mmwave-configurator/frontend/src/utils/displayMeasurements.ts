type Units = 'metric' | 'imperial';

export const displayLengthScale = (units: Units): number => units === 'imperial' ? 304.8 : 1000;
export const displayLengthUnit = (units: Units): string => units === 'imperial' ? 'ft' : 'm';

// Four decimals preserve integer millimetres when the displayed height is re-entered.
export const heightDisplayValue = (heightMm: number | undefined, units: Units): number | '' =>
  Number.isFinite(heightMm) ? Number((heightMm! / displayLengthScale(units)).toFixed(4)) : '';

export const heightInputMm = (raw: string, units: Units): number | undefined =>
  raw === '' ? undefined : Math.round(Number(raw) * displayLengthScale(units));

export const formatCursorPosition = (position: { x: number; y: number } | null, units: Units): string => {
  const coordinate = (value: number | undefined) => value === undefined ? '--' : (value / displayLengthScale(units)).toFixed(2);
  const unit = displayLengthUnit(units);
  return `Cursor: X ${coordinate(position?.x)} ${unit}, Y ${coordinate(position?.y)} ${unit}`;
};

// Furniture positions and sizes: metres or decimal feet, stored as integer millimetres.
export const lengthDisplayValue = (mm: number, units: Units, decimals = 2): string =>
  (mm / displayLengthScale(units)).toFixed(decimals);

export const lengthInputMm = (raw: string, units: Units): number | null => {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? Math.round(value * displayLengthScale(units)) : null;
};

/** Same as lengthInputMm, but rejects zero and negative sizes. */
export const positiveLengthInputMm = (raw: string, units: Units): number | null => {
  const mm = lengthInputMm(raw, units);
  return mm !== null && mm > 0 ? mm : null;
};

/** Spinner step for furniture fields: 0.1 m, or 0.25 ft (3 in). */
export const furnitureSizeStep = (units: Units): string => units === 'imperial' ? '0.25' : '0.1';

/** Furniture footprint label, e.g. "2.0m x 1.5m" or "6.6 ft x 4.9 ft". */
export const formatFurnitureSize = (widthMm: number, depthMm: number, units: Units): string => {
  const size = (mm: number) => units === 'imperial'
    ? `${lengthDisplayValue(mm, units, 1)} ft`
    : `${lengthDisplayValue(mm, units, 1)}m`;
  return `${size(widthMm)} x ${size(depthMm)}`;
};

// Door widths: millimetres or inches, stored as integer millimetres.
const MM_PER_INCH = 25.4;
const DOOR_MIN_MM = 600;
const DOOR_MAX_MM = 1200;
const DOOR_WIDE_MAX_MM = 3000;

export const doorWidthUnit = (units: Units): string => units === 'imperial' ? 'in' : 'mm';

export const doorWidthDisplayValue = (widthMm: number, units: Units): string =>
  units === 'imperial' ? String(Number((widthMm / MM_PER_INCH).toFixed(1))) : String(widthMm);

export const doorWidthInputMm = (raw: string, units: Units): number | null => {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(units === 'imperial' ? value * MM_PER_INCH : value);
};

/** Door width field limits; imperial limits are rounded inward so they stay inside the millimetre range. */
export const doorWidthLimits = (wide: boolean, units: Units): { min: number; max: number; step: number } => {
  const maxMm = wide ? DOOR_WIDE_MAX_MM : DOOR_MAX_MM;
  if (units === 'imperial') {
    return { min: Math.ceil(DOOR_MIN_MM / MM_PER_INCH), max: Math.floor(maxMm / MM_PER_INCH), step: 1 };
  }
  return { min: DOOR_MIN_MM, max: maxMm, step: 10 };
};

export const doorWidthHint = (wide: boolean, units: Units): string => {
  if (wide) {
    return units === 'imperial'
      ? `Wide openings may be up to ${doorWidthLimits(true, units).max} in`
      : `Wide openings may be up to ${DOOR_WIDE_MAX_MM}mm`;
  }
  return units === 'imperial' ? 'Standard door: 32-36 in' : 'Standard door: 800-900mm';
};
