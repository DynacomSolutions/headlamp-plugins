import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import React from 'react';

export type PendingOperatorAction =
  | {
      kind: 'cancel-session';
      sessionName: string;
      namespace: string;
      runningPodName?: string;
    }
  | {
      kind: 'yield-pod';
      podName: string;
      namespace: string;
      nodeName: string;
    };

export interface ActionDialogProps {
  action: PendingOperatorAction | null;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

export function ActionDialog({
  action,
  submitting,
  error,
  onClose,
  onConfirm,
}: ActionDialogProps) {
  const isCancel = action?.kind === 'cancel-session';
  const title = isCancel ? 'Cancel AgentSession' : 'Yield GPU pod';

  let description = '';
  if (action?.kind === 'cancel-session') {
    description = action.runningPodName
      ? `Delete AgentSession ${action.namespace}/${action.sessionName}. This stops pod ${action.runningPodName} and frees its GPU.`
      : `Delete queued AgentSession ${action.namespace}/${action.sessionName}. This removes the job from the GPU queue.`;
  } else if (action?.kind === 'yield-pod') {
    description = `Delete yieldable pod ${action.namespace}/${action.podName} on ${action.nodeName || 'its node'}. Kubernetes can recreate the pod after higher-priority GPU work finishes.`;
  }

  return (
    <Dialog open={action !== null} onClose={submitting ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <DialogContentText>{description}</DialogContentText>
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={submitting}>
          Keep running
        </Button>
        <Button
          onClick={onConfirm}
          color={isCancel ? 'error' : 'warning'}
          variant="contained"
          disabled={submitting}
          startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : undefined}
        >
          {isCancel ? 'Cancel session' : 'Yield pod'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
