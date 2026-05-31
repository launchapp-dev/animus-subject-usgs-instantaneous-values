import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-usgs-instantaneous-values";
const VERSION = "0.1.0";
const SUBJECT_KIND = "usgs.instantaneous_value";
const DEFAULT_API_URL = "https://waterservices.usgs.gov/nwis/iv/";
const DEFAULT_SITE = "01646500";
const DEFAULT_PARAMETER = "00060";
const DEFAULT_PERIOD = "PT2H";
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

interface Config {
  apiUrl: string;
  sites: string;
  parameterCd: string;
  period?: string;
  startDT?: string;
  endDT?: string;
  siteStatus: string;
  query?: string;
  limit: number;
}

interface UsgsResponse {
  value?: {
    timeSeries?: TimeSeries[];
  };
}

interface TimeSeries {
  sourceInfo?: {
    siteName?: string;
    siteCode?: Array<{ value?: string; network?: string; agencyCode?: string }>;
    geoLocation?: {
      geogLocation?: {
        latitude?: number;
        longitude?: number;
      };
    };
  };
  variable?: {
    variableCode?: Array<{ value?: string; network?: string; vocabulary?: string; variableID?: number; default?: boolean }>;
    variableName?: string;
    variableDescription?: string;
    unit?: { unitCode?: string };
    options?: { option?: Array<{ name?: string; optionCode?: string }> };
    noDataValue?: number;
  };
  values?: Array<{
    value?: Array<ObservationValue>;
    qualifier?: Array<{ qualifierCode?: string; qualifierDescription?: string; qualifierID?: number; network?: string; vocabulary?: string }>;
    method?: Array<{ methodID?: number; methodDescription?: string }>;
    source?: Array<{ sourceID?: number; organization?: string; sourceDescription?: string }>;
    censorCode?: Array<{ censorCode?: string; censorCodeDescription?: string }>;
  }>;
  name?: string;
}

interface ObservationValue {
  value?: string;
  qualifiers?: string[];
  dateTime?: string;
}

interface Observation {
  siteCode: string;
  siteName?: string;
  agencyCode?: string;
  network?: string;
  latitude?: number;
  longitude?: number;
  variableCode: string;
  variableName?: string;
  variableDescription?: string;
  unitCode?: string;
  value: string;
  numericValue?: number;
  qualifiers: string[];
  dateTime: string;
  raw: ObservationValue;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return raw ?? fallback;
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readConfig(): Config {
  return {
    apiUrl: normalizeBaseUrl(optionalEnv("USGS_IV_API_URL"), DEFAULT_API_URL),
    sites: optionalEnv("USGS_SITES") ?? DEFAULT_SITE,
    parameterCd: optionalEnv("USGS_PARAMETER_CD") ?? DEFAULT_PARAMETER,
    period: optionalEnv("USGS_PERIOD") ?? DEFAULT_PERIOD,
    startDT: optionalEnv("USGS_START_DT"),
    endDT: optionalEnv("USGS_END_DT"),
    siteStatus: optionalEnv("USGS_SITE_STATUS") ?? "all",
    query: optionalEnv("USGS_QUERY"),
    limit: readPositiveInt(optionalEnv("USGS_LIMIT"), DEFAULT_LIMIT, MAX_LIMIT),
  };
}

function normalized(value: string | number | undefined | null, maxLength = 80): string | undefined {
  const label = String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return label ? label.slice(0, maxLength).replace(/-+$/g, "") : undefined;
}

function cleanText(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&apos;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || undefined;
}

function toIso(value: string | null | undefined, fallback = "1970-01-01T00:00:00.000Z"): string {
  if (!value) return fallback;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : fallback;
}

function numericValue(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function encodePayload(observation: Observation): string {
  return Buffer.from(JSON.stringify(observation), "utf8").toString("base64url");
}

function decodePayload(payload: string): Observation {
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Observation;
}

function observationSubjectId(observation: Observation): string {
  if (!observation.siteCode || !observation.variableCode || !observation.dateTime) throw new Error("USGS observation is missing site, variable, or dateTime");
  return `${SUBJECT_KIND}:${observation.siteCode}:${observation.variableCode}:${encodeURIComponent(observation.dateTime)}:${encodePayload(observation)}`;
}

function parseObservationSubjectId(id: string): Observation {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const parts = raw.split(":");
  if (parts.length < 4) throw new Error(`expected id '${SUBJECT_KIND}:<site>:<parameter>:<datetime>:<payload>', got '${id}'`);
  const payload = parts.slice(3).join(":");
  if (!payload) throw new Error(`expected id '${SUBJECT_KIND}:<site>:<parameter>:<datetime>:<payload>', got '${id}'`);
  return decodePayload(payload);
}

function observationUrl(observation: Observation): string {
  const url = new URL("https://waterdata.usgs.gov/monitoring-location/");
  url.pathname = `/monitoring-location/${encodeURIComponent(observation.siteCode)}/`;
  url.searchParams.set("parameterCode", observation.variableCode);
  return url.toString();
}

function nativeStatus(observation: Observation): string {
  if (observation.qualifiers.includes("P")) return "provisional";
  if (observation.qualifiers.includes("A")) return "approved";
  if (observation.qualifiers.includes("e")) return "estimated";
  return "observed";
}

function statusFromObservation(_observation: Observation): SubjectStatus {
  return "done";
}

function priorityFromObservation(observation: Observation): number {
  if (observation.qualifiers.includes("P") || observation.qualifiers.includes("e")) return 2;
  return 1;
}

function labelsFromObservation(observation: Observation): string[] {
  const labels = new Set<string>(["usgs", "water", "instantaneous", `site:${normalized(observation.siteCode) ?? observation.siteCode}`, `parameter:${observation.variableCode}`, nativeStatus(observation)]);
  const unitLabel = normalized(observation.unitCode);
  if (unitLabel) labels.add(`unit:${unitLabel}`);
  const agencyLabel = normalized(observation.agencyCode);
  if (agencyLabel) labels.add(`agency:${agencyLabel}`);
  for (const qualifier of observation.qualifiers) labels.add(`qualifier:${normalized(qualifier) ?? qualifier}`);
  return [...labels];
}

function subjectFromObservation(observation: Observation): Subject {
  const observedAt = toIso(observation.dateTime);
  const variableName = cleanText(observation.variableName) ?? observation.variableCode;
  const siteName = cleanText(observation.siteName) ?? observation.siteCode;
  const unit = observation.unitCode ? ` ${observation.unitCode}` : "";
  return {
    id: observationSubjectId(observation),
    kind: SUBJECT_KIND,
    title: `${siteName}: ${variableName}`,
    description: `${observation.value}${unit} observed at ${observedAt}`,
    status: statusFromObservation(observation),
    created_at: observedAt,
    updated_at: observedAt,
    labels: labelsFromObservation(observation),
    assignee: undefined,
    url: observationUrl(observation),
    native_status: nativeStatus(observation),
    priority: priorityFromObservation(observation),
    custom: {
      site_code: observation.siteCode,
      site_name: observation.siteName,
      agency_code: observation.agencyCode,
      network: observation.network,
      latitude: observation.latitude,
      longitude: observation.longitude,
      variable_code: observation.variableCode,
      variable_name: observation.variableName,
      variable_description: observation.variableDescription,
      unit_code: observation.unitCode,
      value: observation.value,
      numeric_value: observation.numericValue,
      qualifiers: observation.qualifiers,
      date_time: observation.dateTime,
      observed_at: observedAt,
      raw: observation.raw,
    },
  };
}

function observationsFromSeries(series: TimeSeries): Observation[] {
  const siteCode = series.sourceInfo?.siteCode?.[0];
  const variableCode = series.variable?.variableCode?.[0];
  const values = series.values?.flatMap((group) => group.value ?? []) ?? [];
  return values.filter((value) => value.value !== undefined && value.dateTime).map((value) => ({
    siteCode: siteCode?.value ?? "unknown",
    siteName: series.sourceInfo?.siteName,
    agencyCode: siteCode?.agencyCode,
    network: siteCode?.network,
    latitude: series.sourceInfo?.geoLocation?.geogLocation?.latitude,
    longitude: series.sourceInfo?.geoLocation?.geogLocation?.longitude,
    variableCode: variableCode?.value ?? "unknown",
    variableName: cleanText(series.variable?.variableName),
    variableDescription: cleanText(series.variable?.variableDescription),
    unitCode: series.variable?.unit?.unitCode,
    value: value.value ?? "",
    numericValue: numericValue(value.value),
    qualifiers: value.qualifiers ?? [],
    dateTime: value.dateTime ?? "",
    raw: value,
  }));
}

function matchesConfiguredFilters(config: Config, observation: Observation): boolean {
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = [
      observation.siteCode,
      observation.siteName,
      observation.agencyCode,
      observation.variableCode,
      observation.variableName,
      observation.variableDescription,
      observation.unitCode,
      observation.value,
      observation.dateTime,
      ...observation.qualifiers,
    ].join(" ").toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

function matchesFilters(config: Config, observation: Observation, params: SubjectListParams): boolean {
  if (!matchesConfiguredFilters(config, observation)) return false;
  const subject = subjectFromObservation(observation);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function sortObservations(observations: Observation[]): Observation[] {
  return [...observations].sort((left, right) => toIso(right.dateTime).localeCompare(toIso(left.dateTime)));
}

function listWindow<T>(items: T[], params: SubjectListParams, fallbackLimit: number): { items: T[]; nextCursor: string | null } {
  const offset = params.cursor ? Math.max(0, Number.parseInt(params.cursor, 10) || 0) : 0;
  const requestedLimit = params.limit && Number.isFinite(params.limit) && params.limit > 0 ? Math.trunc(params.limit) : fallbackLimit;
  const limit = Math.min(requestedLimit, fallbackLimit);
  const page = items.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  return { items: page, nextCursor: nextOffset < items.length ? String(nextOffset) : null };
}

function valuesUrl(config: Config): URL {
  const url = new URL(config.apiUrl);
  url.searchParams.set("format", "json");
  url.searchParams.set("sites", config.sites);
  url.searchParams.set("parameterCd", config.parameterCd);
  url.searchParams.set("siteStatus", config.siteStatus);
  if (config.startDT || config.endDT) {
    if (config.startDT) url.searchParams.set("startDT", config.startDT);
    if (config.endDT) url.searchParams.set("endDT", config.endDT);
  } else if (config.period) {
    url.searchParams.set("period", config.period);
  }
  return url;
}

class UsgsInstantaneousValuesClient {
  constructor(private readonly config: Config) {}

  async requestJson(url: URL): Promise<UsgsResponse> {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`,
      },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`USGS WaterServices API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return JSON.parse(text) as UsgsResponse;
  }

  async list(): Promise<Observation[]> {
    const response = await this.requestJson(valuesUrl(this.config));
    const observations = (response.value?.timeSeries ?? []).flatMap(observationsFromSeries);
    return sortObservations(observations.filter((observation) => matchesConfiguredFilters(this.config, observation)));
  }

  async get(id: string): Promise<Observation> {
    return parseObservationSubjectId(id);
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: UsgsInstantaneousValuesClient; config: Config } | null = null;
  const runtime = (): { client: UsgsInstantaneousValuesClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new UsgsInstantaneousValuesClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const observations = (await client.list()).filter((observation) => matchesFilters(config, observation, params));
      const page = listWindow(observations, params, config.limit);
      return {
        subjects: page.items.map(subjectFromObservation),
        next_cursor: page.nextCursor,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client } = runtime();
      return subjectFromObservation(await client.get(params.id));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: true,
        native_status_values: ["provisional", "approved", "estimated", "observed"],
        status_dispatch_hints: [
          { native_status: "provisional", status: "done" },
          { native_status: "approved", status: "done" },
          { native_status: "estimated", status: "done" },
          { native_status: "observed", status: "done" },
        ],
        custom_fields: [
          "site_code",
          "site_name",
          "agency_code",
          "network",
          "latitude",
          "longitude",
          "variable_code",
          "variable_name",
          "variable_description",
          "unit_code",
          "value",
          "numeric_value",
          "qualifiers",
          "date_time",
          "observed_at",
          "raw",
        ],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export {
  UsgsInstantaneousValuesClient,
  cleanText,
  labelsFromObservation,
  listWindow,
  matchesConfiguredFilters,
  matchesFilters,
  nativeStatus,
  observationSubjectId,
  observationUrl,
  observationsFromSeries,
  parseObservationSubjectId,
  priorityFromObservation,
  sortObservations,
  statusFromObservation,
  subjectFromObservation,
  toIso,
  valuesUrl,
};

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "USGS instantaneous water values subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "USGS_IV_API_URL", description: `Optional USGS instantaneous values API URL. Defaults to ${DEFAULT_API_URL}.`, required: false },
    { name: "USGS_SITES", description: `Comma-separated USGS site ids. Defaults to ${DEFAULT_SITE}.`, required: false },
    { name: "USGS_PARAMETER_CD", description: `Comma-separated USGS parameter codes. Defaults to ${DEFAULT_PARAMETER}.`, required: false },
    { name: "USGS_PERIOD", description: `ISO-8601 period used when start/end are not set. Defaults to ${DEFAULT_PERIOD}.`, required: false },
    { name: "USGS_START_DT", description: "Optional start datetime for the service.", required: false },
    { name: "USGS_END_DT", description: "Optional end datetime for the service.", required: false },
    { name: "USGS_SITE_STATUS", description: "Optional site status filter. Defaults to all.", required: false },
    { name: "USGS_QUERY", description: "Optional local text query applied to observation metadata.", required: false },
    { name: "USGS_LIMIT", description: `Optional list page size from 1 to ${MAX_LIMIT}. Defaults to ${DEFAULT_LIMIT}.`, required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
