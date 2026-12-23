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

export type ResolvedMode = 'keep' | 'mark' | 'remove';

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
}

export type FieldType = 'date' | 'dateTime' | 'period' | 'user';

export interface ProjectField {
  name: string;
  type: FieldType;
}

export interface FieldMapping {
  start: string | null;
  end: string | null;
  estimation: string | null;
  assignee: string | null;
}

export interface ProjectConfig {
  fields: ProjectField[];
  mapping: FieldMapping;
  detected: FieldMapping;
  saved: boolean;
  confidential: boolean;
}
