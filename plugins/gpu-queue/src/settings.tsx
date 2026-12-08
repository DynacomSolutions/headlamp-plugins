import type { PluginSettingsDetailsProps } from '@kinvolk/headlamp-plugin/lib';
import Box from '@mui/material/Box';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import React from 'react';
import { DEFAULT_SETTINGS, Settings as SettingsShape } from './model';

export function Settings(props: PluginSettingsDetailsProps) {
  const { data, onDataChange } = props;
  const set = (key: keyof SettingsShape, value: string) =>
    onDataChange?.({ ...((data || {}) as Partial<SettingsShape>), [key]: value });

  return (
    <Box display="flex" flexDirection="column" gap={2} maxWidth={720}>
      <Typography variant="body2">
        Configure cluster-specific API settings here. Blank fields use the deployment default, then
        the built-in default.
      </Typography>
      <TextField
        label="AgentSession API group"
        helperText="CRD API group for AgentSession resources."
        value={(data as any)?.sessionGroup ?? ''}
        placeholder={DEFAULT_SETTINGS.sessionGroup}
        onChange={e => set('sessionGroup', e.target.value)}
        fullWidth
      />
      <TextField
        label="AgentSession API version"
        helperText="CRD API version for AgentSession resources."
        value={(data as any)?.sessionVersion ?? ''}
        placeholder={DEFAULT_SETTINGS.sessionVersion}
        onChange={e => set('sessionVersion', e.target.value)}
        fullWidth
      />
      <TextField
        label="AgentSession namespace"
        helperText="Namespace holding queued and running AgentSession objects."
        value={(data as any)?.sessionNamespace ?? ''}
        placeholder={DEFAULT_SETTINGS.sessionNamespace}
        onChange={e => set('sessionNamespace', e.target.value)}
        fullWidth
      />
      <TextField
        label="Label and annotation domain"
        helperText="Domain prefix used for gpu-yieldable, toolset, session and lease metadata."
        value={(data as any)?.labelDomain ?? ''}
        placeholder={DEFAULT_SETTINGS.labelDomain}
        onChange={e => set('labelDomain', e.target.value)}
        fullWidth
      />
      <TextField
        label="Refresh interval (seconds)"
        helperText="Auto-refresh period between 2 and 300 seconds."
        value={(data as any)?.refreshSeconds ?? ''}
        placeholder={String(DEFAULT_SETTINGS.refreshSeconds)}
        onChange={e => set('refreshSeconds', e.target.value)}
        fullWidth
      />
    </Box>
  );
}
