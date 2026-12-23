import React, {memo, useCallback, useEffect, useMemo, useState} from 'react';
import Button from '@jetbrains/ring-ui-built/components/button/button';
import Select from '@jetbrains/ring-ui-built/components/select/select';
import Toggle from '@jetbrains/ring-ui-built/components/toggle/toggle';
import Banner from '@jetbrains/ring-ui-built/components/banner/banner';
import LoaderInline from '@jetbrains/ring-ui-built/components/loader-inline/loader-inline';
import {createApi} from '../common/api';
import {Row} from '../common/row';
import type {FieldMapping, FieldType, ProjectConfig, ProjectField} from '../common/types';
import {t} from '../common/i18n';
import type {MessageKey} from '../common/i18n';

const host = await YTApp.register();

type MappingKey = keyof FieldMapping;

interface FieldItem {
  key: string;
  label: string;
  description?: string;
}

interface Slot {
  key: MappingKey;
  label: MessageKey;
  help: MessageKey;
  types: FieldType[];
  optional: boolean;
}

const SLOTS: Slot[] = [
  {key: 'start', label: 'fieldStart', help: 'fieldStartHelp', types: ['dateTime', 'date'], optional: false},
  {key: 'end', label: 'fieldEnd', help: 'fieldEndHelp', types: ['date', 'dateTime'], optional: true},
  {key: 'estimation', label: 'fieldEstimation', help: 'fieldEstimationHelp', types: ['period'], optional: true},
  {key: 'assignee', label: 'fieldAssignee', help: 'fieldAssigneeHelp', types: ['user'], optional: false}
];

const TYPE_LABELS: Record<FieldType, MessageKey> = {
  date: 'fieldTypeDate',
  dateTime: 'fieldTypeDateTime',
  period: 'fieldTypePeriod',
  user: 'fieldTypeUser'
};

const NONE: FieldItem = {key: '', label: t('fieldNone')};

function toItem(field: ProjectField): FieldItem {
  return {key: field.name, label: field.name, description: t(TYPE_LABELS[field.type])};
}

const FieldSelect: React.FC<{
  slot: Slot;
  fields: ProjectField[];
  value: string | null;
  disabled: boolean;
  onChange: (value: string | null) => void;
}> = ({slot, fields, value, disabled, onChange}) => {
  const items = useMemo(() => {
    const options = fields.filter(field => slot.types.includes(field.type)).map(toItem);
    return slot.optional ? [NONE, ...options] : options;
  }, [fields, slot]);
  const selected = items.find(item => item.key === (value ?? '')) ?? null;

  return (
    <Row label={t(slot.label)} help={t(slot.help)}>
      <Select<FieldItem>
        data={items}
        selected={selected}
        label={t('fieldNone')}
        disabled={disabled}
        onSelect={item => onChange(item && item.key ? item.key : null)}
        size={Select.Size.M}
      />
    </Row>
  );
};

const AppComponent: React.FunctionComponent = () => {
  const api = useMemo(() => createApi(host), []);
  const [config, setConfig] = useState<ProjectConfig | null>(null);
  const [mapping, setMapping] = useState<FieldMapping | null>(null);
  const [confidential, setConfidential] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const apply = useCallback((next: ProjectConfig) => {
    setConfig(next);
    setMapping(next.mapping);
    setConfidential(next.confidential);
  }, []);

  useEffect(() => {
    api.getProjectConfig()
      .then(apply)
      .catch(e => setError(e instanceof Error ? e.message : t('projectLoadFailed')));
  }, [api, apply]);

  const save = useCallback(async () => {
    if (!mapping) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      apply(await api.saveProjectConfig(mapping, confidential));
      host.alert(t('projectSaved'));
    } catch (e) {
      setError(e instanceof Error ? e.message : t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }, [api, apply, mapping, confidential]);

  const hasDateField = !!config && config.fields.some(field => field.type === 'date' || field.type === 'dateTime');
  const changed = !!config && !!mapping &&
    (config.confidential !== confidential || SLOTS.some(slot => config.mapping[slot.key] !== mapping[slot.key]));
  const complete = !!mapping && !!mapping.start && !!mapping.assignee;

  return (
    <div className="settings">
      <p className="settings-intro">{t('projectIntro')}</p>

      {error && <Banner mode="error" withIcon inline>{error}</Banner>}
      {!config && !error && <LoaderInline/>}

      {config && !hasDateField && <Banner mode="warning" withIcon inline>{t('projectNoFields')}</Banner>}
      {config && hasDateField && !config.saved && <Banner mode="info" withIcon inline>{t('projectDetected')}</Banner>}

      {config && mapping && hasDateField && (
        <div className="settings-grid">
          {SLOTS.map(slot => (
            <FieldSelect
              key={slot.key}
              slot={slot}
              fields={config.fields}
              value={mapping[slot.key]}
              disabled={saving}
              onChange={value => setMapping(current => (current ? {...current, [slot.key]: value} : current))}
            />
          ))}
          <Row help={t('confidentialHelp')}>
            <Toggle checked={confidential} disabled={saving} onChange={e => setConfidential(e.target.checked)}>
              {t('confidential')}
            </Toggle>
          </Row>
          <Row>
            <div className="settings-actions settings-actions-spaced">
              <Button
                primary
                onClick={save}
                loader={saving}
                disabled={saving || !complete || (config.saved && !changed)}
              >
                {t('save')}
              </Button>
            </div>
          </Row>
        </div>
      )}
    </div>
  );
};

export const App = memo(AppComponent);
