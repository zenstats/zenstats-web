export interface DimensionConfig {
  key: string;
  label: string;
  property: string;
  category: "traffic" | "page" | "audience" | "technology";
  enabled: boolean;
  order: number;
}

const DEFAULT_ENABLED = ["source", "channel", "utm_source", "utm_campaign", "page", "entry_page", "country", "browser", "os", "device"];

const DIMENSION_TRANSLATION_KEYS: Record<string, string> = {
  source: "stats.dimensionSettings.dimensions.source",
  channel: "stats.dimensionSettings.dimensions.channel",
  utm_source: "stats.dimensionSettings.dimensions.utmSource",
  utm_campaign: "stats.dimensionSettings.dimensions.utmCampaign",
  utm_medium: "stats.dimensionSettings.dimensions.utmMedium",
  utm_content: "stats.dimensionSettings.dimensions.utmContent",
  utm_term: "stats.dimensionSettings.dimensions.utmTerm",
  page: "stats.dimensionSettings.dimensions.page",
  entry_page: "stats.dimensionSettings.dimensions.entryPage",
  exit_page: "stats.dimensionSettings.dimensions.exitPage",
  country: "stats.dimensionSettings.dimensions.country",
  region: "stats.dimensionSettings.dimensions.region",
  city: "stats.dimensionSettings.dimensions.city",
  browser: "stats.dimensionSettings.dimensions.browser",
  os: "stats.dimensionSettings.dimensions.os",
  device: "stats.dimensionSettings.dimensions.device",
  event_name: "stats.dimensionSettings.dimensions.eventName",
};

const DIMENSION_DATA: Omit<DimensionConfig, "enabled" | "order" | "label">[] = [
  { key: "source", property: "visit:source", category: "traffic" },
  { key: "channel", property: "visit:channel", category: "traffic" },
  { key: "utm_source", property: "event:utm_source", category: "traffic" },
  { key: "utm_medium", property: "event:utm_medium", category: "traffic" },
  { key: "utm_campaign", property: "event:utm_campaign", category: "traffic" },
  { key: "utm_content", property: "event:utm_content", category: "traffic" },
  { key: "utm_term", property: "event:utm_term", category: "traffic" },
  { key: "page", property: "event:page", category: "page" },
  { key: "entry_page", property: "visit:entry_page", category: "page" },
  { key: "exit_page", property: "visit:exit_page", category: "page" },
  { key: "country", property: "visit:country", category: "audience" },
  { key: "region", property: "visit:region", category: "audience" },
  { key: "city", property: "visit:city", category: "audience" },
  { key: "browser", property: "visit:browser", category: "technology" },
  { key: "os", property: "visit:os", category: "technology" },
  { key: "device", property: "visit:device", category: "technology" },
  { key: "event_name", property: "event:name", category: "page" },
];

export function getDefaultDimensions(t?: (key: string) => string): DimensionConfig[] {
  return DIMENSION_DATA.map((dim, index) => ({
    ...dim,
    label: t ? t(DIMENSION_TRANSLATION_KEYS[dim.key]) : dim.key,
    enabled: DEFAULT_ENABLED.includes(dim.key),
    order: index,
  }));
}
