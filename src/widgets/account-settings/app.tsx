import React, {memo, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import Button from '@jetbrains/ring-ui-built/components/button/button';
import Input, {Size as InputSize} from '@jetbrains/ring-ui-built/components/input/input';
import Select from '@jetbrains/ring-ui-built/components/select/select';
import Toggle from '@jetbrains/ring-ui-built/components/toggle/toggle';
import Banner from '@jetbrains/ring-ui-built/components/banner/banner';
import LoaderInline from '@jetbrains/ring-ui-built/components/loader-inline/loader-inline';
import newWindowIcon from '@jetbrains/icons/new-window';
import copyIcon from '@jetbrains/icons/copy';
import {createApi} from '../common/api';
import type {Api} from '../common/api';
import {submitOnEnter} from '../common/keyboard';
import {callbackUrl, isOAuthAvailable} from '../common/oauth';
import {useOAuthConnect} from '../common/oauth-connect';
import type {OAuthFlow} from '../common/oauth-connect';
import {runQueue} from '../common/resync';
import {Row} from '../common/row';
import type {Account, AccountStatus, CalendarInfo, Preferences, ProviderInfo, ResolvedMode} from '../common/types';
import {t} from '../common/i18n';
import type {MessageKey} from '../common/i18n';

const host = await YTApp.register();
const isOwnProfile = !YTApp.entity || !YTApp.me || YTApp.entity.id === YTApp.me.id;


interface Item<T extends string = string> {
  key: T;
  label: string;
}

interface Progress {
  done: number;
  total: number;
}

const RESOLVED_LABELS: Record<ResolvedMode, MessageKey> = {
  keep: 'resolvedKeep',
  mark: 'resolvedMark',
  remove: 'resolvedRemove'
};

const RESOLVED_ITEMS: Item<ResolvedMode>[] = (Object.keys(RESOLVED_LABELS) as ResolvedMode[])
  .map(key => ({key, label: t(RESOLVED_LABELS[key])}));

function message(e: unknown, fallback: MessageKey): string {
  return e instanceof Error && e.message ? e.message : t(fallback);
}

function calendarItem(calendar: CalendarInfo): Item {
  return {key: calendar.id, label: calendar.primary ? t('calendarPrimary', {name: calendar.name}) : calendar.name};
}

function copyWithSelection(text: string): boolean {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

const AdminSetup: React.FC<{providerName: string}> = ({providerName}) => {
  const uri = useMemo(() => callbackUrl(), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(uri);
      host.alert(t('copied'));
    } catch {
      host.alert(t(copyWithSelection(uri) ? 'copied' : 'copyManually'));
    }
  };

  return (
    <section className="settings-section">
      <h3 className="settings-section-title">{t('adminTitle')}</h3>
      <p className="settings-section-text">{t('adminIntro', {provider: providerName})}</p>
      <div className="settings-copy">
        <code className="settings-code">{uri}</code>
        <Button inline icon={copyIcon} onClick={copy}>{t('copy')}</Button>
      </div>
    </section>
  );
};

const OAuthWaiting: React.FC<{providerName: string; flow: OAuthFlow}> = ({providerName, flow}) => (
  <>
    <Row help={t('oauthWaiting', {provider: providerName})}>
      <div className="settings-actions">
        <Button onClick={flow.reopen} disabled={flow.busy} icon={newWindowIcon}>{t('oauthOpen')}</Button>
        <Button onClick={flow.cancel} disabled={flow.busy}>{t('cancel')}</Button>
      </div>
    </Row>
    <Row label={t('oauthCode')} htmlFor="oauth-code" help={t('oauthCodeHelp')}>
      <Input
        id="oauth-code"
        autoComplete="off"
        value={flow.code}
        size={InputSize.M}
        onKeyDown={event => submitOnEnter(event, flow.submitCode)}
        onChange={e => flow.setCode(e.target.value)}
      />
      <div className="settings-actions">
        <Button onClick={flow.submitCode} disabled={!flow.code.trim() || flow.busy} loader={flow.busy}>
          {t('connect')}
        </Button>
      </div>
    </Row>
  </>
);

const ConnectForm: React.FC<{
  api: Api;
  providers: ProviderInfo[];
  onConnected: (status: AccountStatus) => void;
}> = ({api, providers, onConnected}) => {
  const items = useMemo(() => providers.map(provider => ({key: provider.id, label: provider.name})), [providers]);
  const [selected, setSelected] = useState<Item | null>(items[0] ?? null);
  const provider = providers.find(candidate => candidate.id === selected?.key) ?? null;
  const flow = useOAuthConnect(api, provider?.id ?? '', onConnected);
  const available = isOAuthAvailable();

  return (
    <>
      {provider && !provider.configured && (
        <Banner mode="info" withIcon inline>{t('notConfigured', {provider: provider.name})}</Banner>
      )}
      {provider?.configured && !available && (
        <Banner mode="info" withIcon inline>{t('oauthUnavailable', {provider: provider.name})}</Banner>
      )}
      {flow.error && <Banner mode="error" withIcon inline>{flow.error}</Banner>}

      <div className="settings-grid">
        <Row label={t('provider')} help={provider?.description}>
          {items.length > 1 ? (
            <Select<Item>
              data={items}
              selected={selected}
              label={t('provider')}
              disabled={flow.waiting || flow.busy}
              onSelect={setSelected}
              size={Select.Size.M}
            />
          ) : (
            <span className="settings-value">{provider?.name}</span>
          )}
        </Row>

        {provider?.configured && available && !flow.waiting && (
          <Row help={t('oauthHelp', {provider: provider.name})}>
            <div className="settings-actions">
              <Button primary onClick={flow.start} disabled={flow.busy} loader={flow.busy}>
                {t('oauthConnect', {provider: provider.name})}
              </Button>
            </div>
          </Row>
        )}

        {provider && flow.waiting && <OAuthWaiting providerName={provider.name} flow={flow}/>}
      </div>

      {provider && !provider.configured && <AdminSetup providerName={provider.name}/>}
    </>
  );
};

const ConnectedAccount: React.FC<{
  api: Api;
  account: Account;
  onConnected: (status: AccountStatus) => void;
  onDisconnected: (status: AccountStatus) => void;
}> = ({api, account, onConnected, onDisconnected}) => {
  const flow = useOAuthConnect(api, account.provider, onConnected);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const disconnect = async () => {
    setDisconnecting(true);
    setError(null);
    try {
      onDisconnected(await api.disconnect());
    } catch (e) {
      setError(message(e, 'disconnectFailed'));
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="settings-grid">
      <Row label={t('provider')}>
        <span className="settings-value">{account.providerName}</span>
      </Row>
      {account.name && (
        <Row label={t('account')}>
          <span className="settings-value">{account.name}</span>
        </Row>
      )}

      {account.needsReconnect && (
        <Row>
          <Banner mode="warning" withIcon inline>{t('reconnectNeeded', {provider: account.providerName})}</Banner>
        </Row>
      )}
      {(flow.error || error) && (
        <Row>
          <Banner mode="error" withIcon inline>{flow.error ?? error}</Banner>
        </Row>
      )}
      {flow.waiting && <OAuthWaiting providerName={account.providerName} flow={flow}/>}

      <Row help={t('disconnectHint')}>
        <div className="settings-actions">
          {!flow.waiting && isOAuthAvailable() && (
            <Button onClick={flow.start} disabled={flow.busy || disconnecting} loader={flow.busy}>
              {t('reconnect')}
            </Button>
          )}
          <Button danger onClick={disconnect} disabled={disconnecting} loader={disconnecting}>
            {t('disconnect')}
          </Button>
          {account.links.map(link => (
            <Button key={link.url} href={link.url} target="_blank" rel="noopener noreferrer" icon={newWindowIcon}>
              {link.label}
            </Button>
          ))}
        </div>
      </Row>
    </div>
  );
};

const CalendarPicker: React.FC<{
  api: Api;
  calendars: CalendarInfo[];
  loading: boolean;
  selectedId: string | null;
  canCreate: boolean;
  disabled: boolean;
  onOpen: () => void;
  onSelect: (id: string | null) => void;
  onCreated: (calendar: CalendarInfo) => void;
}> = ({api, calendars, loading, selectedId, canCreate, disabled, onOpen, onSelect, onCreated}) => {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState(t('calendarDefaultName'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = useMemo(() => calendars.map(calendarItem), [calendars]);
  const selected = items.find(item => item.key === selectedId) ?? null;

  const create = async () => {
    if (!name.trim() || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const {calendar} = await api.createCalendar(name.trim());
      onCreated(calendar);
      setCreating(false);
      host.alert(t('calendarCreated', {name: calendar.name}));
    } catch (e) {
      setError(message(e, 'requestFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Row label={t('calendar')} help={t('calendarHelp')}>
        <div className="settings-actions">
          <Select<Item>
            data={items}
            selected={selected}
            label={t('calendarSelect')}
            loading={loading}
            disabled={disabled}
            filter
            onOpen={onOpen}
            onSelect={item => onSelect(item ? item.key : null)}
            size={Select.Size.M}
          />
          {canCreate && !creating && (
            <Button onClick={() => setCreating(true)} disabled={disabled}>{t('calendarCreate')}</Button>
          )}
        </div>
      </Row>
      {creating && (
        <Row label={t('calendarName')} htmlFor="calendar-name">
          <Input
            id="calendar-name"
            autoComplete="off"
            value={name}
            size={InputSize.M}
            onKeyDown={event => submitOnEnter(event, create)}
            onChange={e => setName(e.target.value)}
          />
          <div className="settings-actions">
            <Button onClick={create} disabled={!name.trim() || busy} loader={busy}>{t('calendarCreateSubmit')}</Button>
            <Button onClick={() => setCreating(false)} disabled={busy}>{t('cancel')}</Button>
          </div>
          {error && <Banner mode="error" withIcon inline>{error}</Banner>}
        </Row>
      )}
    </>
  );
};

function useResync(api: Api) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) {
      return;
    }
    running.current = true;
    setProgress({done: 0, total: 0});
    try {
      const {issues, leaders, current} = await api.planResync();
      let done = 0;
      setProgress({done, total: issues.length});
      const advance = () => setProgress({done: ++done, total: issues.length});
      const first = await runQueue(leaders, id => api.runResync([id]), advance);
      const rest = await runQueue(issues.filter(id => leaders.indexOf(id) === -1), id => api.runResync([id]), advance);
      const synced = first.synced + rest.synced;
      const failed = first.failed + rest.failed;
      if (issues.length === 0) {
        host.alert(current > 0 ? t('syncUpToDate', {count: current}) : t('syncNothing'));
      } else if (failed > 0) {
        host.alert(t('syncDoneWithErrors', {count: synced, failed}));
      } else {
        host.alert(current > 0 ? t('syncDoneWithCurrent', {count: synced, current}) : t('syncDone', {count: synced}));
      }
    } catch (e) {
      host.alert(message(e, 'syncFailed'));
    } finally {
      running.current = false;
      setProgress(null);
    }
  }, [api]);

  return {progress, run};
}

const SyncSettings: React.FC<{
  api: Api;
  preferences: Preferences;
  initialCalendars: CalendarInfo[] | null;
  canCreate: boolean;
  onSaved: (status: AccountStatus) => void;
}> = ({api, preferences, initialCalendars, canCreate, onSaved}) => {
  const [draft, setDraft] = useState<Preferences>(preferences);
  const [calendars, setCalendars] = useState<CalendarInfo[] | null>(initialCalendars);
  const [created, setCreated] = useState<CalendarInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resync = useResync(api);

  useEffect(() => {
    setDraft(preferences);
  }, [preferences]);

  const loadCalendars = useCallback(() => {
    if (calendars || loading) {
      return;
    }
    setLoading(true);
    api.getCalendars()
      .then(result => setCalendars(result.calendars))
      .catch(e => setError(message(e, 'calendarsLoadFailed')))
      .finally(() => setLoading(false));
  }, [api, calendars, loading]);

  const shown = useMemo(() => {
    const stored = preferences.calendarId
      ? [{id: preferences.calendarId, name: preferences.calendarName ?? preferences.calendarId, primary: false}]
      : [];
    const listed = calendars ?? stored;
    return listed.concat(created.filter(calendar => !listed.some(item => item.id === calendar.id)));
  }, [calendars, created, preferences.calendarId, preferences.calendarName]);

  const busy = saving || !!resync.progress;
  const changed = draft.enabled !== preferences.enabled || draft.calendarId !== preferences.calendarId ||
    draft.timeBlocks !== preferences.timeBlocks || draft.resolved !== preferences.resolved;
  const valid = !draft.enabled || !!draft.calendarId;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const next = await api.savePreferences(draft);
      onSaved(next);
      host.alert(t('saved'));
      if (next.preferences.enabled) {
        resync.run();
      }
    } catch (e) {
      setError(message(e, 'saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-section">
      <h3 className="settings-section-title">{t('syncTitle')}</h3>
      {error && <Banner mode="error" withIcon inline>{error}</Banner>}

      <div className="settings-grid">
        <CalendarPicker
          api={api}
          calendars={shown}
          loading={loading}
          selectedId={draft.calendarId}
          canCreate={canCreate}
          disabled={busy}
          onOpen={loadCalendars}
          onSelect={calendarId => setDraft(current => ({...current, calendarId}))}
          onCreated={calendar => {
            setCreated(current => [...current, calendar]);
            setDraft(current => ({...current, calendarId: calendar.id}));
          }}
        />

        <Row help={t('syncEnabledHelp')}>
          <Toggle
            checked={draft.enabled}
            disabled={busy}
            onChange={e => {
              const enabled = e.target.checked;
              setDraft(current => ({...current, enabled}));
            }}
          >
            {t('syncEnabled')}
          </Toggle>
        </Row>

        <Row help={t('timeBlocksHelp')}>
          <Toggle
            checked={draft.timeBlocks}
            disabled={busy}
            onChange={e => {
              const timeBlocks = e.target.checked;
              setDraft(current => ({...current, timeBlocks}));
            }}
          >
            {t('timeBlocks')}
          </Toggle>
        </Row>

        <Row label={t('resolved')}>
          <Select<Item<ResolvedMode>>
            data={RESOLVED_ITEMS}
            selected={RESOLVED_ITEMS.find(item => item.key === draft.resolved) ?? null}
            disabled={busy}
            onSelect={item => {
              if (item) {
                setDraft(current => ({...current, resolved: item.key}));
              }
            }}
            size={Select.Size.M}
          />
        </Row>

        <Row help={t('syncNowHelp')}>
          <div className="settings-actions settings-actions-spaced">
            <Button primary onClick={save} disabled={busy || !changed || !valid} loader={saving}>{t('save')}</Button>
            <Button
              onClick={resync.run}
              disabled={busy || changed || !preferences.enabled}
              loader={!!resync.progress}
            >
              {t('syncNow')}
            </Button>
            {resync.progress && resync.progress.total > 0 && (
              <span className="settings-progress">
                {t('syncProgress', {done: resync.progress.done, total: resync.progress.total})}
              </span>
            )}
          </div>
        </Row>
      </div>
    </div>
  );
};

const AppComponent: React.FunctionComponent = () => {
  const api = useMemo(() => createApi(host), []);
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [calendars, setCalendars] = useState<CalendarInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOwnProfile) {
      return;
    }
    api.getAccount()
      .then(setStatus)
      .catch(e => setError(message(e, 'statusLoadFailed')));
  }, [api]);

  const handleConnected = useCallback((next: AccountStatus) => {
    setCalendars(next.calendars ?? null);
    setStatus(next);
    host.alert(t('connectedTo', {provider: next.account?.providerName ?? ''}));
  }, []);

  const handleDisconnected = useCallback((next: AccountStatus) => {
    setCalendars(null);
    setStatus(next);
    host.alert(next.revocationUnconfirmed ? t('disconnectedUnconfirmed', {provider: next.revocationUnconfirmed}) : t('disconnected'));
  }, []);

  const provider = status?.providers.find(candidate => candidate.id === status.account?.provider) ?? null;

  return (
    <div className="settings">
      <p className="settings-intro">{t('settingsIntro')}</p>

      {!isOwnProfile && <Banner mode="info" withIcon inline>{t('ownProfileOnly')}</Banner>}
      {error && <Banner mode="error" withIcon inline>{error}</Banner>}
      {isOwnProfile && !status && !error && <LoaderInline/>}

      {status && !status.account && (
        <ConnectForm api={api} providers={status.providers} onConnected={handleConnected}/>
      )}

      {status?.account && (
        <>
          <ConnectedAccount
            api={api}
            account={status.account}
            onConnected={handleConnected}
            onDisconnected={handleDisconnected}
          />
          <SyncSettings
            key={`${status.account.provider}:${status.account.name ?? ''}`}
            api={api}
            preferences={status.preferences}
            initialCalendars={calendars}
            canCreate={!!provider?.supportsCalendarCreation}
            onSaved={setStatus}
          />
        </>
      )}
    </div>
  );
};

export const App = memo(AppComponent);
