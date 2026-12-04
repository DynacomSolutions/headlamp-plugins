/* The "Refreshed 12 s ago" text, the Refresh button and the interval select of the header. */
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import React from 'react';
import { useNow } from '../hooks';
import { clockTime, lastRefreshedAt, RefreshStore, relativeTime } from '../refreshStore';
import { REFRESH_OPTIONS } from '../spec/model';
import { HeaderIconButton } from './HeaderIconButton';

/** Subscribes to the store itself, so a widget report rerenders only this text. */
export function LastRefreshed({ store }: { store: RefreshStore }): JSX.Element {
  const state = React.useSyncExternalStore(store.subscribe, store.getState);
  const now = useNow(1000);
  const at = lastRefreshedAt(state);
  return (
    <Tooltip title={`Last refreshed ${clockTime(at)}`}>
      <Typography
        variant="caption"
        color="text.secondary"
        data-last-refreshed
        sx={{ whiteSpace: 'nowrap' }}
      >
        Refreshed {relativeTime(at, now)}
      </Typography>
    </Tooltip>
  );
}

/** A label for any interval: "45 s", "2 min", "1 h 30 min". */
export function refreshLabel(seconds: number): string {
  const preset = REFRESH_OPTIONS.find(o => o.seconds === seconds);
  if (preset) return preset.label;
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600 && seconds % 60 === 0) return `${seconds / 60} min`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** The presets, plus the current value when a URL override is not one of them. */
export function refreshChoices(seconds: number): Array<{ seconds: number; label: string }> {
  if (REFRESH_OPTIONS.some(o => o.seconds === seconds)) return [...REFRESH_OPTIONS];
  return [...REFRESH_OPTIONS, { seconds, label: refreshLabel(seconds) }].sort(
    (a, b) => a.seconds - b.seconds
  );
}

export function RefreshControls(props: {
  store: RefreshStore;
  seconds: number;
  onSecondsChange: (s: number) => void;
  /** Show the "Refreshed 12 s ago" text. A narrow title bar leaves it out. */
  showText?: boolean;
  /** Show the auto refresh select. The kiosk has none. */
  showAuto?: boolean;
  /** A narrow bar: a smaller auto refresh select. */
  narrow?: boolean;
  /** Size of the refresh icon, in px. */
  iconSize?: number;
  /** The wall screen is a touch screen: a larger hit area. */
  touch?: boolean;
}): JSX.Element {
  const {
    store,
    seconds,
    onSecondsChange,
    showText = true,
    showAuto = true,
    narrow,
    iconSize = 22,
    touch,
  } = props;
  // The order is the select, the small text and the icon: the icon is the last control, next to
  // the full screen button.
  return (
    <>
      {showAuto && (
        <TextField
          select
          size="small"
          label="Auto refresh"
          value={seconds}
          onChange={e => onSecondsChange(Number(e.target.value))}
          sx={{ minWidth: narrow ? 96 : 120, flex: 'none' }}
        >
          {refreshChoices(seconds).map(o => (
            <MenuItem key={o.seconds} value={o.seconds}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
      )}
      {showText && <LastRefreshed store={store} />}
      <HeaderIconButton
        label="Refresh now"
        icon="mdi:refresh"
        iconSize={iconSize}
        touch={touch}
        onClick={() => store.trigger()}
      />
    </>
  );
}
