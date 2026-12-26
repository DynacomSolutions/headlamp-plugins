/*
 * Widgets that the Incidents plugin adds to the Dashboards plugin, through the cross-plugin
 * `window.headlampDashboards` contract (see dashboardsContract.ts):
 *   incidents.list  The incident summary (counts by severity and status) stays at the top. The
 *                   diagnoses list below it scrolls on its own. A row selects the incident for the
 *                   chat widget when the dashboard has one. Otherwise it opens the incident page.
 *                   The button on a group header selects the whole group for the chat.
 *   incidents.chat  The incident agent chat. It talks about the incident or the group that the
 *                   list widget selected, or about the cluster in general when nothing is selected.
 * The selection is in the page URL (`.../incident/<id>` or `.../group/<alert name>` after the tab),
 * so a link shows the same view and Back undoes a selection. See groupChat.ts.
 * Both reuse the code of the Incidents pages (DiagnosesTable, ChatPage parts, chat-data). They
 * fetch when the dashboard refresh signal changes, never on a layout change. The chat also polls
 * its own chat once a second while the agent answers, as the chat page does.
 * No link in these widgets leaves the dashboard: a row selects or expands in place, and an address in a
 * chat answer is plain text (see chat-links.tsx and AGENTS.md, "Dashboard and kiosk links").
 */
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Typography from '@mui/material/Typography';
import React from 'react';
import { useLocation } from 'react-router-dom';
import {
  cancelChat,
  createChat,
  createGroupChat,
  sendMessage,
  useChat,
  useFavourites,
  useModels,
} from './chat-data';
import { ChatLinkContext, TextLink } from './chat-links';
import { cleanErrorText, EXAMPLE_PROMPTS } from './chat-model';
import { Composer, MessageView } from './ChatParts';
import {
  registerDashboardWidget,
  WidgetCache,
  WidgetDefinition,
  WidgetProps,
} from './dashboardsContract';
import { fetchAllDiagnoses, rerunDiagnosis, useSettings } from './data';
import {
  chatContextKey,
  GROUP_PROMPTS,
  groupChatRequest,
  groupFocus,
  incidentFocus,
  incidentWord,
  resolveSelection,
} from './groupChat';
import { IncidentHero } from './IncidentHero';
import { IncidentGroup, IncidentRows } from './IncidentRows';
import {
  backendUrl,
  DEFAULT_FILTER,
  DiagnosisSummary,
  filterDiagnoses,
  IncidentFilter,
  Settings,
  summariseDiagnoses,
} from './model';
import { ModelPicker } from './ModelPicker';
import { ScrollArea } from './ScrollArea';
import {
  registerChatWidget,
  setSelection,
  useFocus,
  useHasChatWidget,
  useSelection,
} from './selection';
import { SEVERITY_WORD } from './severity';
import { useStickToBottom } from './useStickToBottom';

/** A scroll area that scrolls by touch, with a thin scrollbar that always shows (also in the kiosk). */
const scrollSx = () => ({
  overflowY: 'auto' as const,
  overscrollBehavior: 'contain' as const,
  touchAction: 'pan-y' as const,
  scrollbarWidth: 'thin' as const,
  scrollbarColor: 'rgba(128,128,128,0.6) transparent',
  '&::-webkit-scrollbar': { width: 6 },
  '&::-webkit-scrollbar-thumb': { borderRadius: 3, background: 'rgba(128,128,128,0.6)' },
});

/* ---------- incidents.list ---------- */

export type IncidentListConfig = IncidentFilter;

interface Fetched {
  rows: DiagnosisSummary[] | null;
  error: string | null;
}

/** The cached diagnoses of this backend address, or null. A value of another shape is no value. */
export function diagnosesFromCache(
  cache: WidgetCache | undefined,
  key: string
): DiagnosisSummary[] | null {
  try {
    const v = cache?.read<{ key: string; rows: DiagnosisSummary[] }>()?.value;
    return v && v.key === key && Array.isArray(v.rows) ? v.rows : null;
  } catch {
    return null;
  }
}

/**
 * The diagnoses. Fetches when the settings or the refresh signal change, never on its own timer.
 * The last good data stays on screen when a refresh fails. With a `cache`, the first render shows
 * the last good rows at once, with no spinner, and the fetch runs in the background.
 */
export function useDiagnosesOnSignal(
  settings: Settings,
  refreshSignal: number,
  reportRefreshed: (at?: number) => void,
  /** A number that the widget raises to fetch again now (after a re-run). */
  reload = 0,
  cache?: WidgetCache
): Fetched & { loading: boolean } {
  // A string key, so a new but equal settings object does not fetch again.
  const key = backendUrl(settings, '/api/diagnoses');
  const [state, setState] = React.useState<Fetched>(() => ({
    rows: diagnosesFromCache(cache, key),
    error: null,
  }));
  React.useEffect(() => {
    let live = true;
    fetchAllDiagnoses(settings).then(
      rows => {
        if (!live) return;
        setState({ rows, error: null });
        cache?.write({ key, rows });
        reportRefreshed(Date.now());
      },
      (e: unknown) => live && setState(prev => ({ rows: prev.rows, error: cleanErrorText(e) }))
    );
    return () => {
      live = false;
    };
    // `key` covers every field of the settings that the request uses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refreshSignal, reportRefreshed, reload]);
  return { ...state, loading: state.rows === null && state.error === null };
}

/** The list area: it scrolls, or in the focus view it only holds the rows that fit. */
function Wrap(props: { focused: boolean; children: React.ReactNode }): JSX.Element {
  if (!props.focused) return <ScrollArea label="Incidents">{props.children}</ScrollArea>;
  return (
    <Box
      sx={{ flex: '1 1 0', minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }}
    >
      {props.children}
    </Box>
  );
}

function IncidentListWidget({
  config,
  refreshSignal,
  reportRefreshed,
  editing,
  kiosk,
  focused,
  cache,
  focus: urlFocus,
  setFocus: setUrlFocus,
}: WidgetProps<IncidentListConfig>): JSX.Element {
  const settings = useSettings();
  const [reload, setReload] = React.useState(0);
  const state = useDiagnosesOnSignal(settings, refreshSignal, reportRefreshed, reload, cache);
  const rerun = React.useCallback(
    async (d: DiagnosisSummary) => {
      await rerunDiagnosis(settings, d.id);
      // The agent has queued the run. Fetch the rows again, so this row shows it.
      setReload(n => n + 1);
    },
    [settings]
  );
  const selected = useSelection();
  const hasChat = useHasChatWidget();
  const { focus, setFocus } = useFocus({ focus: urlFocus, setFocus: setUrlFocus });
  // The selection belongs to the list on screen: clear it when the list goes away.
  React.useEffect(() => () => setSelection(null), []);
  const rows = React.useMemo(() => filterDiagnoses(state.rows ?? [], config), [state.rows, config]);
  const counts = React.useMemo(() => summariseDiagnoses(rows), [rows]);
  // What the URL selects, found in the rows. A group holds the rows of this view, so the "Hide
  // resolved" setting decides whether its resolved incidents are in it.
  const resolved = React.useMemo(
    () => resolveSelection(focus, state.rows ?? [], rows, config.openOnly !== false),
    [focus, state.rows, rows, config.openOnly]
  );
  // Publishes the selection to the chat widget, an external store.
  React.useEffect(() => setSelection(hasChat ? resolved : null), [resolved, hasChat]);
  const onSelect = React.useCallback(
    (d: DiagnosisSummary) =>
      setFocus(resolved?.kind === 'incident' && resolved.id === d.id ? null : incidentFocus(d.id)),
    [resolved, setFocus]
  );
  const onSelectGroup = React.useCallback(
    (g: IncidentGroup) =>
      setFocus(resolved?.kind === 'group' && resolved.name === g.name ? null : groupFocus(g.name)),
    [resolved, setFocus]
  );
  return (
    <Box
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        minHeight: 0,
      }}
    >
      <Box sx={{ flex: 'none' }}>
        <IncidentHero counts={counts} />
        {state.error && (
          <Alert severity={state.rows ? 'warning' : 'error'} sx={{ mt: 1 }}>
            {state.rows
              ? `Refresh failed, showing the last data: ${state.error}`
              : `Could not load diagnoses: ${state.error}`}
          </Alert>
        )}
      </Box>
      <Wrap focused={!!focused}>
        {state.loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 2 }}>
            <CircularProgress size={24} aria-label="Loading" />
          </Box>
        ) : state.rows && rows.length === 0 ? (
          <Typography sx={{ p: 2 }} color="text.secondary">
            {state.rows.length === 0
              ? 'No diagnoses yet.'
              : 'No diagnoses match the filters of this widget.'}
          </Typography>
        ) : (
          <IncidentRows
            rows={rows}
            touch={kiosk}
            selectedId={selected?.kind === 'incident' ? selected.id : null}
            selectedGroup={selected?.kind === 'group' ? selected.name : null}
            // The focus view is view only: no selection and no action buttons.
            onSelect={hasChat && !focused ? onSelect : undefined}
            onSelectGroup={hasChat && !focused ? onSelectGroup : undefined}
            onRerun={editing || focused ? undefined : rerun}
            fit={focused}
          />
        )}
      </Wrap>
    </Box>
  );
}

export const incidentListWidget: WidgetDefinition<IncidentListConfig> = {
  type: 'incidents.list',
  title: 'Incidents',
  description:
    'The incident diagnoses, with a summary by severity and status that stays at the top.',
  icon: 'mdi:alert-circle-outline',
  category: 'Monitoring',
  defaultSize: { w: 6, h: 14 },
  minSize: { w: 3, h: 6 },
  defaultConfig: { ...DEFAULT_FILTER },
  configSchema: [
    {
      key: 'status',
      label: 'Status',
      type: 'select',
      options: [
        { value: 'all', label: 'All' },
        { value: 'queued', label: 'Queued' },
        { value: 'running', label: 'Running' },
        { value: 'done', label: 'Done' },
        { value: 'failed', label: 'Failed' },
        { value: 'skipped', label: 'Not investigated' },
      ],
    },
    {
      key: 'severity',
      label: 'Severity',
      type: 'select',
      options: [
        { value: 'all', label: 'All' },
        { value: 'critical', label: 'Critical' },
        { value: 'warning', label: 'Warning' },
        { value: 'other', label: 'Info, none and unrated' },
      ],
    },
    {
      key: 'openOnly',
      label: 'Hide resolved',
      type: 'boolean',
      help: 'On by default: the list shows only the diagnoses whose alert is still firing or pending. Turn it off to see resolved ones too.',
    },
  ],
  Component: IncidentListWidget,
};

/* ---------- incidents.chat ---------- */

export type IncidentChatConfig = Record<string, never>;

const INCIDENT_PROMPTS = [
  'Why did this alert fire?',
  'What should I check first?',
  'Is this still happening?',
];

const MAX_PERSISTED_CHAT_ENTRIES = 64;

/** Preserves chat ids per cluster, agent base URL, dashboard, and widget instance across remounts. */
const persistedChatIds = new Map<string, Record<string, string>>();

function chatCacheKey(settings: Settings, pathname: string, instanceId: string): string {
  const match = /^((?:\/c\/[^/]+)?\/dashboards\/[^/]+)/.exec(pathname);
  const scope = match ? match[1] : pathname;
  return `${backendUrl(settings, '')}\u0000${scope}\u0000${instanceId}`;
}

function readPersistedChatIds(key: string): Record<string, string> {
  const existing = persistedChatIds.get(key);
  if (!existing) return {};
  // Refresh LRU order.
  persistedChatIds.delete(key);
  persistedChatIds.set(key, existing);
  return existing;
}

function writePersistedChatIds(key: string, value: Record<string, string>): void {
  persistedChatIds.delete(key);
  if (Object.keys(value).length === 0) return;
  persistedChatIds.set(key, value);
  while (persistedChatIds.size > MAX_PERSISTED_CHAT_ENTRIES) {
    const oldest = persistedChatIds.keys().next().value;
    if (oldest === undefined) break;
    persistedChatIds.delete(oldest);
  }
}

/** Clears cached chat ids (for tests). */
export function resetPersistedChatIds(): void {
  persistedChatIds.clear();
}

function IncidentChatWidget({
  instanceId,
  refreshSignal,
  reportRefreshed,
  kiosk,
  focus: urlFocus,
  setFocus: setUrlFocus,
}: WidgetProps<IncidentChatConfig>): JSX.Element {
  const settings = useSettings();
  const location = useLocation();
  const selected = useSelection();
  const { setFocus } = useFocus({ focus: urlFocus, setFocus: setUrlFocus });
  React.useEffect(() => registerChatWidget(), []);
  // One chat per context: the selected incident, the selected group (in its open or all view), or
  // '' for the cluster in general.
  const ctxKey = chatContextKey(selected);
  const cacheKey = chatCacheKey(settings, location.pathname, instanceId);
  const [seenCacheKey, setSeenCacheKey] = React.useState(cacheKey);
  const [chatIds, setChatIdsState] = React.useState<Record<string, string>>(() =>
    readPersistedChatIds(cacheKey)
  );
  if (seenCacheKey !== cacheKey) {
    setSeenCacheKey(cacheKey);
    setChatIdsState(readPersistedChatIds(cacheKey));
  }
  const setChatIds = React.useCallback(
    (update: (ids: Record<string, string>) => Record<string, string>) => {
      setChatIdsState(prev => {
        const next = update(prev);
        writePersistedChatIds(cacheKey, next);
        return next;
      });
    },
    [cacheKey]
  );
  const chatId: string | undefined = chatIds[ctxKey];
  const models = useModels(settings);
  const chat = useChat(settings, chatId);

  // Drop a stale persisted chat id if the server reports it was deleted (404).
  React.useEffect(() => {
    if (!chatId || !chat.error) return;
    if (chat.status === 404 || (chat.status === undefined && /\b404\b/.test(chat.error))) {
      setChatIds(ids => {
        if (!(ctxKey in ids)) return ids;
        const next = { ...ids };
        delete next[ctxKey];
        return next;
      });
    }
  }, [chatId, chat.error, chat.status, ctxKey, setChatIds]);
  const [favourites, toggleFavourite] = useFavourites();
  const [picked, setPicked] = React.useState<string | null>(null);
  const [sendError, setSendError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const messages = chat.data?.messages ?? [];
  const running = !!chat.data?.running;
  // Shown: the pick, else the model that answered, else the default. Only a pick is sent, so the default order applies otherwise.
  const model = picked ?? chat.data?.model ?? models.data?.default ?? '';
  const scroll = useStickToBottom(messages);

  // Fetch again when the dashboard asks for it, never on the first render.
  const lastSignal = React.useRef(refreshSignal);
  const refreshModels = models.refresh;
  const refreshChat = chat.refresh;
  React.useEffect(() => {
    if (lastSignal.current === refreshSignal) return;
    lastSignal.current = refreshSignal;
    refreshModels();
    refreshChat();
  }, [refreshSignal, refreshModels, refreshChat]);
  React.useEffect(() => {
    if (models.data) reportRefreshed(Date.now());
  }, [models.data, reportRefreshed]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setSendError(null);
    try {
      await work();
    } catch (e) {
      setSendError(cleanErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const onSend = (text: string) =>
    run(async () => {
      if (!chatId) {
        const key = ctxKey;
        const newId =
          selected?.kind === 'group'
            ? await createGroupChat(settings, groupChatRequest(selected), picked ?? undefined)
            : await createChat(settings, {
                ...(picked ? { model: picked } : {}),
                ...(selected ? { diagnosisId: selected.id } : {}),
              });
        try {
          await sendMessage(settings, newId, text);
        } finally {
          // Opened after the message was sent, so the first read already shows the running turn.
          setChatIds(ids => ({ ...ids, [key]: newId }));
        }
        return;
      }
      await sendMessage(
        settings,
        chatId,
        text,
        picked ?? undefined
      );
      setPicked(null);
      chat.refresh();
    });

  const onStop = () =>
    run(async () => {
      if (chatId) await cancelChat(settings, chatId);
      chat.refresh();
    });

  const prompts =
    selected?.kind === 'group' ? GROUP_PROMPTS : selected ? INCIDENT_PROMPTS : EXAMPLE_PROMPTS;
  const loadError = chat.error || models.error;
  return (
    // A link in an answer is plain text here: a dashboard link never leaves the dashboard.
    <ChatLinkContext.Provider value={TextLink}>
    <Box
      data-incident-chat
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        minHeight: 0,
      }}
    >
      <Box
        sx={theme => ({
          flex: 'none',
          pb: 1,
          minHeight: 28,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          borderBottom: `1px solid ${theme.palette.divider}`,
        })}
      >
        {selected ? (
          <Chip
            size="small"
            color="primary"
            variant="outlined"
            data-chat-context={selected.kind}
            label={
              selected.kind === 'group'
                ? `About group: ${selected.name} · ${incidentWord(
                    selected.ids.length
                  )} · worst ${SEVERITY_WORD[selected.worst].toLowerCase()}${
                    selected.view === 'open' ? ' · open only' : ''
                  }`
                : `About incident: ${selected.alertName}`
            }
            onDelete={() => setFocus(null)}
            sx={{ maxWidth: '100%' }}
          />
        ) : (
          <Typography variant="caption" color="text.secondary">
            No incident selected. Select one or a whole group in the list to ask about it, or ask
            about the cluster in general.
          </Typography>
        )}
      </Box>
      <Box
        ref={scroll.ref}
        onScroll={scroll.onScroll}
        sx={{
          flex: '1 1 0',
          minWidth: 0,
          minHeight: 0,
          ...scrollSx(),
          overflowX: 'hidden',
          WebkitOverflowScrolling: 'touch',
          pr: kiosk ? 0 : 0.5,
        }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, minHeight: '100%' }}>
          {chatId && chat.loading && !chat.data && <CircularProgress aria-label="Loading" />}
          {messages.length === 0 && !(chatId && chat.loading) && (
            <Box
              sx={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                justifyContent: 'flex-end',
                textAlign: 'left',
              }}
            >
              <Typography
                variant="subtitle1"
                component="h2"
                color="text.secondary"
                sx={{ fontSize: 13, mb: 1 }}
              >
                {selected?.kind === 'group'
                  ? `Ask the agent about the ${selected.name} group`
                  : selected
                  ? `Ask the agent about ${selected.alertName}`
                  : 'What do you want to know about the cluster?'}
              </Typography>
              <Box
                sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, justifyContent: 'flex-start' }}
              >
                {prompts.map(p => (
                  <Button
                    key={p}
                    size="small"
                    variant="outlined"
                    color="inherit"
                    disabled={busy}
                    onClick={() => onSend(p)}
                    sx={{ textTransform: 'none', borderRadius: 4, fontSize: 12.5, py: 0.25 }}
                  >
                    {p}
                  </Button>
                ))}
              </Box>
            </Box>
          )}
          {messages.map(m => (
            <MessageView key={m.id} m={m} />
          ))}
        </Box>
      </Box>
      <Box sx={{ flex: 'none', pt: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
        {loadError && <Alert severity="error">Could not load the chat: {loadError}</Alert>}
        {sendError && (
          <Alert severity="error" onClose={() => setSendError(null)}>
            {sendError}
          </Alert>
        )}
        <Composer
          running={running}
          disabled={busy}
          onSend={onSend}
          onStop={onStop}
          picker={
            <ModelPicker
              models={models.data?.models ?? []}
              value={model}
              onChange={setPicked}
              favourites={favourites}
              onToggleFavourite={toggleFavourite}
              disabled={running}
            />
          }
        />
      </Box>
    </Box>
    </ChatLinkContext.Provider>
  );
}

export const incidentChatWidget: WidgetDefinition<IncidentChatConfig> = {
  type: 'incidents.chat',
  title: 'Incident chat',
  description:
    'Chat with the incident agent. It talks about the incident or the group of incidents selected in an Incidents widget.',
  icon: 'mdi:chat-processing-outline',
  category: 'Monitoring',
  defaultSize: { w: 6, h: 14 },
  minSize: { w: 3, h: 8 },
  defaultConfig: {},
  Component: IncidentChatWidget,
};

export const INCIDENT_WIDGETS: Array<WidgetDefinition<any>> = [
  incidentListWidget,
  incidentChatWidget,
];

/** Registers the widgets. Safe in any plugin load order (see dashboardsContract.ts). */
export function registerIncidentWidgets(): void {
  for (const w of INCIDENT_WIDGETS) registerDashboardWidget(w);
}

registerIncidentWidgets();
