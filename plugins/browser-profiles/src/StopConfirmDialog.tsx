import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import React from 'react';
import { BrowserProfile, formatCountdown } from './model';

export interface StopConfirmDialogProps {
  profile: BrowserProfile | null;
  nowMs: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (profile: BrowserProfile) => void;
}

export function StopConfirmDialog(props: StopConfirmDialogProps) {
  const { profile, nowMs, busy, onCancel, onConfirm } = props;
  if (!profile) return null;

  return (
    <Dialog open onClose={busy ? undefined : onCancel} maxWidth="sm" fullWidth>
      <DialogTitle>Force stop {profile.name}?</DialogTitle>
      <DialogContent>
        <DialogContentText>
          This profile has {profile.activeClients.length} active{' '}
          {profile.activeClients.length === 1 ? 'client lease' : 'client leases'}. Stopping it now
          will interrupt those sessions.
        </DialogContentText>
        <List dense sx={{ mt: 1 }}>
          {profile.activeClients.map(client => (
            <ListItem key={`${client.holder}-${client.acquiredAt}`} disableGutters>
              <ListItemText
                primary={
                  client.clientType ? `${client.holder} (${client.clientType})` : client.holder
                }
                secondary={`Expires in ${formatCountdown(client.expiresAt, nowMs)}${
                  client.reason ? ` (${client.reason})` : ''
                }`}
              />
            </ListItem>
          ))}
        </List>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="contained"
          color="error"
          disabled={busy}
          onClick={() => onConfirm(profile)}
        >
          Force Stop
        </Button>
      </DialogActions>
    </Dialog>
  );
}
