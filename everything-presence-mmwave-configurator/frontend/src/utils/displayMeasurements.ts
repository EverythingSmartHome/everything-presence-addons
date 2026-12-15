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
