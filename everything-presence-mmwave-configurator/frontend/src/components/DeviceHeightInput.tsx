import React, { useEffect, useRef, useState } from 'react';
import { displayLengthUnit, heightDisplayValue, heightInputMm } from '../utils/displayMeasurements';
import { HelpTooltip } from './HelpTooltip';

interface DeviceHeightInputProps {
  roomId: string;
  heightMm: number | undefined;
  units: 'metric' | 'imperial';
  onCommit: (heightMm: number | undefined) => void;
}

const HeightDraft: React.FC<DeviceHeightInputProps> = ({ heightMm, units, onCommit }) => {
  const formattedHeight = String(heightDisplayValue(heightMm, units));
  const [draft, setDraft] = useState(formattedHeight);
  const dirty = useRef(false);

  useEffect(() => {
    if (!dirty.current) setDraft(formattedHeight);
  }, [formattedHeight]);

  const commit = () => {
    if (!dirty.current) return;
    dirty.current = false;
    const value = heightInputMm(draft, units);
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
      setDraft(formattedHeight);
      return;
    }
    setDraft(String(heightDisplayValue(value, units)));
    if (value !== heightMm) onCommit(value);
  };

  return (
    <label className="flex items-center gap-2">
      <span className="inline-flex w-14 items-center gap-1">Height<HelpTooltip id="room-device-height-help">Sets the sensor height above the floor in {units === 'imperial' ? 'feet' : 'metres'} for coverage projection.</HelpTooltip></span>
      <input
        aria-describedby="room-device-height-help"
        type="number"
        min={0}
        step="any"
        className="w-full rounded-md border border-slate-700 bg-slate-800/70 px-2 py-1 text-slate-100 focus:border-aqua-500 focus:ring-1 focus:ring-aqua-500/50 focus:outline-none"
        value={draft}
        onChange={(event) => {
          dirty.current = true;
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          }
        }}
        placeholder={displayLengthUnit(units)}
      />
      <span className="text-xs text-slate-400">{displayLengthUnit(units)}</span>
    </label>
  );
};

export const DeviceHeightInput: React.FC<DeviceHeightInputProps> = (props) => (
  // Changing rooms or units discards an uncommitted draft instead of reinterpreting it.
  <HeightDraft key={`${props.roomId}:${props.units}`} {...props} />
);
