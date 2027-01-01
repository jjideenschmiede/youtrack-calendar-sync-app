export const RESOLVED_MODES = ['keep', 'mark', 'remove'] as const;
export const DEFAULT_RESOLVED_MODE = 'mark';
export const MAPPING_KEYS = ['start', 'end', 'estimation', 'assignee'] as const;

export type ResolvedMode = (typeof RESOLVED_MODES)[number];
export type MappingKey = (typeof MAPPING_KEYS)[number];
export type FieldType = 'date' | 'dateTime' | 'period' | 'user';
export type FieldMapping = Record<MappingKey, string | null>;
export type JsonRecord = Record<string, unknown>;

export interface Settings {
  googleClientId?: string;
  googleClientSecret?: string;
  aiProvider?: string;
  aiModel?: string;
  aiApiKey?: string;
  aiSummaryLength?: string;
  aiInstructions?: string;
}

export interface ProviderInfo {
  id: string;
  name: string;
  description: string;
  configured: boolean;
  supportsCalendarCreation: boolean;
}

export interface AccountLink {
  label: string;
  url: string;
}

export interface Account {
  provider: string;
  providerName: string;
  name: string | null;
  needsReconnect: boolean;
  links: AccountLink[];
}

export interface Preferences {
  enabled: boolean;
  calendarId: string | null;
  calendarName: string | null;
  timeBlocks: boolean;
  resolved: ResolvedMode;
}

export interface CalendarInfo {
  id: string;
  name: string;
  primary: boolean;
}

export interface AccountStatus {
  providers: ProviderInfo[];
  account: Account | null;
  preferences: Preferences;
  calendars?: CalendarInfo[];
  revocationUnconfirmed?: string;
}

export interface OAuthAuthorization {
  authorizeUrl: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  params: Record<string, string>;
}

export interface OAuthGrant {
  code: string;
  verifier: string;
  redirectUri: string;
}

export interface SyncResult {
  synced: number;
  failed: number;
  limited: number;
}

export interface ResyncPlan {
  issues: string[];
  projects: string[];
  current: number;
}

export interface ProjectPlan {
  issues: string[];
  current: number;
}

export interface ProjectField {
  name: string;
  type: FieldType;
}

export interface ProjectConfig {
  fields: ProjectField[];
  mapping: FieldMapping;
  detected: FieldMapping;
  saved: boolean;
  confidential: boolean;
}

export function resolvedMode(value: unknown): ResolvedMode {
  return RESOLVED_MODES.find((mode) => mode === value) || DEFAULT_RESOLVED_MODE;
}

export function parseJson<T>(value: unknown): T | null {
  if (typeof value !== 'string' || !value) {
    return null;
  }
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function record<T = JsonRecord>(value: unknown): Partial<T> {
  return typeof value === 'object' && value !== null ? value : {};
}
