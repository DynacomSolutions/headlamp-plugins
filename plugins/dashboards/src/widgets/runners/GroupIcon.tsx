/*
 * The small icon tile in front of an org, a repo or a row that names them. Without an icon the slot
 * stays empty at the same size while another row has one, so the names stay aligned.
 */
import Box from '@mui/material/Box';
import React from 'react';
import { useTokens } from '../panels/tokens';
import { useRepoIconUrl } from './icons';

export const GROUP_ICON_TILE = 22;
export const GROUP_ICON_SIZE = 16;

export function GroupIcon(props: {
  src: string | undefined;
  name: string;
  onError?: () => void;
}): JSX.Element {
  const tk = useTokens();
  return (
    <Box
      data-group-icon-slot
      sx={{
        width: GROUP_ICON_TILE,
        height: GROUP_ICON_TILE,
        flex: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: '6px',
        bgcolor: props.src ? tk.hover : undefined,
        boxShadow: props.src ? `inset 0 0 0 1px ${tk.line}` : undefined,
      }}
    >
      {props.src && (
        <Box
          component="img"
          data-group-icon
          src={props.src}
          alt=""
          title={props.name}
          onError={props.onError}
          sx={{
            width: GROUP_ICON_SIZE,
            height: GROUP_ICON_SIZE,
            objectFit: 'contain',
            borderRadius: '3px',
            display: 'block',
          }}
        />
      )}
    </Box>
  );
}

/**
 * Like `GroupIcon`, but prefers the live repository favicon from `headlamp-agent`
 * and falls back to `fallbackSrc` while loading, when unavailable, or if decoding fails.
 */
export function RepoGroupIcon(props: {
  org: string;
  repo: string;
  fallbackSrc: string | undefined;
  name: string;
  slot: boolean;
  onLiveChange?: (loaded: boolean) => void;
}): JSX.Element | null {
  const liveSrc = useRepoIconUrl(props.org, props.repo);
  const [failedSrc, setFailedSrc] = React.useState<string | undefined>(undefined);
  const activeLive = liveSrc !== undefined && liveSrc !== failedSrc ? liveSrc : undefined;
  const src = activeLive ?? props.fallbackSrc;
  const onLiveChangeRef = React.useRef(props.onLiveChange);
  onLiveChangeRef.current = props.onLiveChange;
  const hasActiveLive = activeLive !== undefined;
  React.useEffect(() => {
    if (!hasActiveLive) {
      onLiveChangeRef.current?.(false);
      return undefined;
    }
    onLiveChangeRef.current?.(true);
    return () => {
      onLiveChangeRef.current?.(false);
    };
  }, [hasActiveLive]);
  const handleError = React.useCallback(() => {
    if (activeLive !== undefined) setFailedSrc(activeLive);
  }, [activeLive]);
  if (!props.slot && src === undefined) return null;
  return (
    <GroupIcon
      src={src}
      name={props.name}
      onError={activeLive !== undefined ? handleError : undefined}
    />
  );
}
