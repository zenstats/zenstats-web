import { useState, useEffect, useCallback, useMemo } from "react";
import { useTranslation } from 'react-i18next';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useNavigate, useParams } from "react-router-dom";
import type { DateRange } from "react-day-picker";
import { Calendar } from "@/components/ui/calendar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  RefreshCw,
  ChevronDown,
  Settings,
  Code2,
  Link,
  Globe,
  Monitor,
  Layout,
  MapPin,
  ArrowLeftRight,
  BarChart3,
  Laptop,
  Chrome,
  Tag,
  MapIcon,
  Target,
  Layers,
  Filter,
  Flame,
  GitMerge,
  Gauge,
} from "lucide-react";
import i18n from '@/i18n';
import axios, { type BaseResponse } from "@utils/axios";
import qs from "qs";
import dayjs from "dayjs";
import type {
  Site,
  StatsRequest,
  AggregateResponse,
  MainGraphPoint,
  CurrentVisitors as CurrentVisitorsType,
  BreakdownResponse,
  QueryV2Request,
  QueryV2Response,
  Segment,
  UserFlowsResponse,
} from "../types/interfaces";
import AggregateStats from "./components/aggregate-stats";
import MainGraph from "./components/main-graph";
import BreakdownTable from "./components/breakdown-table";
import StatsError from "./components/stats-error";
import CurrentVisitorsComponent from "./components/current-visitors";
import FilterBar from "./components/filter-bar";
import FilterMenu from "./components/filter-menu";
import CustomQuery from "./components/custom-query";
import PinnedPanels from "./components/pinned-panels";
import DimensionSettings from "./components/dimension-settings";
import { getDefaultDimensions, type DimensionConfig } from "./components/dimensions";
import GoalsPanel from "./components/goals-panel";
import PropertiesPanel from "./components/properties-panel";
import FunnelsPanel from "./components/funnels-panel";
import UserFlowsPanel from "./components/user-flows-panel";
import Forbidden from "@components/403";
import { cn } from "@/lib/utils";

const dateFormat = i18n.language === 'zh-CN' ? "YYYY年MM月DD日" : "YYYY-MM-DD";
const shortDateFormat = i18n.language === 'zh-CN' ? "MM月DD日" : "MM-DD";

// Map dimension keys to icons
const DIMENSION_ICONS: Record<string, React.ReactNode> = {
  source: <Globe className="h-4 w-4" />,
  referrer: <Link className="h-4 w-4" />,
  utm_source: <Link className="h-4 w-4" />,
  utm_medium: <Tag className="h-4 w-4" />,
  utm_campaign: <Target className="h-4 w-4" />,
  utm_content: <Layout className="h-4 w-4" />,
  utm_term: <Filter className="h-4 w-4" />,
  page: <Layout className="h-4 w-4" />,
  entry_page: <ArrowLeftRight className="h-4 w-4" />,
  exit_page: <ArrowLeftRight className="h-4 w-4" />,
  country: <Globe className="h-4 w-4" />,
  region: <MapPin className="h-4 w-4" />,
  city: <MapPin className="h-4 w-4" />,
  browser: <Chrome className="h-4 w-4" />,
  os: <Laptop className="h-4 w-4" />,
  device: <Monitor className="h-4 w-4" />,
  event_name: <BarChart3 className="h-4 w-4" />,
};

interface ParsedFilter {
  /** Display-friendly label, e.g. "country" or "plan" */
  label: string;
  /** Full dimension name, e.g. "visit:country", "event:props:plan" */
  dimension: string;
  /** Operator: is, is_not, contains, etc. */
  operator: string;
  /** Display value */
  value: string;
  /** Position info for precise removal from the nested filter structure */
  _groupIndex: number;   // index in outer array; -1 means top-level filter
  _subIndex: number;     // index in inner array; -1 means not nested
  /** The raw filter tuple ["is","visit:country",["US"]] */
  _raw: unknown[];
}

function parseFilters(filtersStr: string | undefined): ParsedFilter[] {
  if (!filtersStr) return [];
  try {
    const parsed = JSON.parse(filtersStr);
    const result: ParsedFilter[] = [];
    if (Array.isArray(parsed)) {
      for (let gi = 0; gi < parsed.length; gi++) {
        const item = parsed[gi];
        if (Array.isArray(item) && item.length >= 3 && item.length <= 4) {
          // Top-level flat filter: ["is","visit:country",["US"]]
          result.push(makeParsedFilter(item, gi, -1));
        } else if (Array.isArray(item) && item.length >= 2 && (item[0] === "and" || item[0] === "or")) {
          // Nested group: ["and", [["is",...], ["is",...]]]
          const subs = item[1] as unknown[];
          if (Array.isArray(subs)) {
            for (let si = 0; si < subs.length; si++) {
              const sub = subs[si];
              if (Array.isArray(sub) && sub.length >= 3) {
                result.push(makeParsedFilter(sub, gi, si));
              }
            }
          }
        }
      }
    }
    return result;
  } catch {
    return [];
  }
}

function makeParsedFilter(tuple: unknown[], groupIndex: number, subIndex: number): ParsedFilter {
  const operator = String(tuple[0] || "is");
  const dimension = String(tuple[1] || "");
  const values = tuple[2];
  const valueStr = Array.isArray(values) ? values.join(", ") : String(values ?? "");
  const raw = groupIndex >= 0 && subIndex >= 0
    ? [operator, dimension, Array.isArray(values) ? values : [valueStr]]
    : [operator, dimension, Array.isArray(values) ? values : [valueStr]];
  // Build display label: for event:goal show "Goal: value", others use dimension suffix
  const rawLabel = dimension.includes(":") ? dimension.split(":").pop() || dimension : dimension;
  const label = dimension === "event:goal" ? `Goal: ${valueStr}` : rawLabel;
  return {
    label,
    dimension,
    operator,
    value: valueStr,
    _groupIndex: groupIndex,
    _subIndex: subIndex,
    _raw: raw,
  };
}

export default function StatsPage() {
  const navigate = useNavigate();
  const { domain } = useParams();
  const { t } = useTranslation();

  const PERIOD_OPTIONS = useMemo(() => [
    { key: "day", label: t('stats.period.today') },
    { key: "yesterday", label: t('stats.period.yesterday') },
    { key: "realtime", label: t('stats.period.realtime') },
    { key: "p7", label: t('stats.period.last7Days'), separator: true },
    { key: "p14", label: t('stats.period.last14Days') },
    { key: "p30", label: t('stats.period.last30Days') },
    { key: "month", label: t('stats.period.thisMonth'), separator: true },
    { key: "6mo", label: t('stats.period.last6Months') },
    { key: "12mo", label: t('stats.period.last12Months') },
    { key: "year", label: t('stats.period.thisYear') },
  ], [t]);

  const CATEGORY_TABS = useMemo(() => [
    { key: "traffic", label: t('stats.categories.traffic'), icon: <Globe className="h-3.5 w-3.5" /> },
    { key: "page", label: t('stats.categories.page'), icon: <Layout className="h-3.5 w-3.5" /> },
    { key: "audience", label: t('stats.categories.audience'), icon: <MapIcon className="h-3.5 w-3.5" /> },
    { key: "technology", label: t('stats.categories.technology'), icon: <Monitor className="h-3.5 w-3.5" /> },
  ], [t]);

  const [selectedDateRange, setSelectedDateRange] = useState<DateRange>({
    from: undefined,
    to: undefined,
  });
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [selectdOptionName, setSelectdOptionName] = useState<string>(t('stats.period.today'));
  const [sites, setSites] = useState<Site[]>([]);
  const [hasAccess, setHasAccess] = useState<'loading' | 'failed' | 'granted' | 'no_access' | 'not_verified'>('loading');
  const [activeCategoryTab, setActiveCategoryTab] = useState<string>("traffic");
  const [activePanel, setActivePanel] = useState<"stats" | "goals" | "properties" | "funnels" | "user-flows" | "custom-query">("stats");

  // Local metric selection (separate from query to avoid triggering all panels)
  const [activeMetric, setActiveMetric] = useState("visitors");

  // Compare mode: toggle on → auto vs previous period; dropdown to pick another range
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareMode, setCompareMode] = useState<"auto" | "custom">("auto");
  const [compareLabel, setCompareLabel] = useState("");
  const [isCompareDropdownOpen, setIsCompareDropdownOpen] = useState(false);
  const [compareCustomDate, setCompareCustomDate] = useState<Date | undefined>(undefined);
  const [isCompareDatePickerOpen, setIsCompareDatePickerOpen] = useState(false);

  // Dimension settings with localStorage persistence
  const storageKey = `zenstats-dimensions-${domain}`;
  const [dimensions, setDimensions] = useState<DimensionConfig[]>(() => {
    const defaults = getDefaultDimensions(t);
    const defaultsByKey = new Map<string, DimensionConfig>(defaults.map((d) => [d.key, d]));
    const validKeys = new Set(defaults.map((d) => d.key));
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Filter out dimensions that no longer exist, update labels from defaults
          const valid = parsed
            .filter((d: DimensionConfig) => validKeys.has(d.key))
            .map((d: DimensionConfig) => ({
              ...d,
              label: defaultsByKey.get(d.key)?.label ?? d.label,
              property: defaultsByKey.get(d.key)?.property ?? d.property,
            }));
          // Add any new dimensions that weren't in the stored config
          const storedKeys = new Set(valid.map((d: DimensionConfig) => d.key));
          const newDims = defaults.filter((d) => !storedKeys.has(d.key));
          const merged = [...valid, ...newDims];
          if (merged.length > 0) {
            localStorage.setItem(storageKey, JSON.stringify(merged));
            return merged;
          }
        }
      }
    } catch {
      // ignore
    }
    return defaults;
  });

  const handleDimensionsChange = (newDims: DimensionConfig[]) => {
    setDimensions(newDims);
    localStorage.setItem(storageKey, JSON.stringify(newDims));
  };

  // Re-translate dimension labels when language changes
  useEffect(() => {
    const defaults = getDefaultDimensions(t);
    const labelByKey = new Map(defaults.map((d) => [d.key, d.label]));
    setDimensions((prev) =>
      prev.map((d) => ({
        ...d,
        label: labelByKey.get(d.key) ?? d.label,
      }))
    );
  }, [t]);

  const [query, setQuery] = useState<StatsRequest>({
    period: "day",
  });

  // Parse current filters
  const activeFilters = useMemo(() => parseFilters(query.filters), [query.filters]);

  // 存在事件专属过滤器（event:name/goal/props）时，会话指标（bounce_rate/visit_duration/views_per_visit）
  // 无法按事件维度计算、会被后端剔除。若当前高亮的正是这类指标，回退到 visitors，
  // 使图表与卡片一致，避免主图因指标被剔除而空白。
  useEffect(() => {
    const hasEventOnlyFilter = activeFilters.some(
      (f) =>
        f.dimension === "event:name" ||
        f.dimension === "event:goal" ||
        f.dimension.startsWith("event:props:"),
    );
    const isSessionMetric =
      activeMetric === "bounce_rate" ||
      activeMetric === "visit_duration" ||
      activeMetric === "views_per_visit";
    if (hasEventOnlyFilter && isSessionMetric) {
      setActiveMetric("visitors");
    }
  }, [activeFilters, activeMetric]);

  // Get enabled dimensions grouped by category
  const enabledDimensions = useMemo(() => {
    return dimensions.filter((d: DimensionConfig) => d.enabled);
  }, [dimensions]);

  const currentCategoryDimensions = useMemo(() => {
    return enabledDimensions.filter((d: DimensionConfig) => d.category === activeCategoryTab);
  }, [enabledDimensions, activeCategoryTab]);

  // Check which categories have enabled dimensions
  const activeCategories = useMemo(() => {
    const cats = new Set<string>(enabledDimensions.map((d: DimensionConfig) => d.category));
    return CATEGORY_TABS.filter((tab) => cats.has(tab.key));
  }, [enabledDimensions, CATEGORY_TABS]);

  const api = useMemo(
    () => ({
      // New aggregate API (replaces /top_stats)
      getAggregate: async (dateRange: StatsRequest, signal?: AbortSignal) => {
        const params = { ...dateRange, metrics: undefined };
        const response = await axios.get<BaseResponse<AggregateResponse>>(
          "/stats/" + domain + "/aggregate",
          { params, signal, timeout: 30000 },
        );
        return response.data;
      },
      // New main-graph API (replaces /curve)
      getMainGraph: async (dateRange: StatsRequest, signal?: AbortSignal) => {
        const response = await axios.get<BaseResponse<MainGraphPoint[]>>(
          "/stats/" + domain + "/main-graph",
          { params: dateRange, signal, timeout: 30000 },
        );
        return response.data;
      },
      getCurrentVisitors: async (dateRange: StatsRequest, signal?: AbortSignal) => {
        const response = await axios.get<BaseResponse<CurrentVisitorsType>>(
          "/stats/" + domain + "/current-visitors",
          { params: dateRange, signal, timeout: 30000 },
        );
        return response.data;
      },
      // Breakdown API (unified for all dimensions)
      getBreakdown: async (dateRange: StatsRequest, signal?: AbortSignal) => {
        const response = await axios.get<BaseResponse<BreakdownResponse>>(
          "/stats/" + domain + "/breakdown",
          { params: dateRange, signal, timeout: 30000 },
        );
        return response.data;
      },
      // Export breakdown as CSV file
      exportBreakdown: async (dateRange: StatsRequest) => {
        const response = await axios.get("/stats/" + domain + "/export", {
          params: dateRange,
          responseType: "blob",
          timeout: 60000,
        });
        if (!response.data.type?.startsWith("text/csv")) throw new Error("Invalid CSV response");
        return response.data;
      },
      // Suggestions for filter autocomplete (prop keys and values)
      getSuggestions: async (filterName: string, searchQuery?: string, period?: string, date?: string) => {
        const params: Record<string, string> = {
          filter_name: filterName,
          period: period || "p30",
        };
        if (searchQuery) params.q = searchQuery;
        if (date) params.date = date;
        const response = await axios.get<BaseResponse<{ value: string; label: string }[]>>(
          "/stats/" + domain + "/suggestions",
          { params },
        );
        return response.data;
      },
      // V2 unified query API (POST)
      queryV2: async (req: QueryV2Request, signal?: AbortSignal) => {
        const response = await axios.post<BaseResponse<QueryV2Response>>(
          "/v2/query/" + domain,
          req,
          { signal, timeout: 30000 },
        );
        return response.data;
      },
      // User flows (Sankey graph)
      getUserFlows: async (
        dateRange: StatsRequest,
        extra?: { entry_path?: string; steps?: number; limit?: number },
        signal?: AbortSignal,
      ) => {
        const params: Record<string, unknown> = { ...dateRange, ...extra };
        const response = await axios.get<BaseResponse<UserFlowsResponse>>(
          "/stats/" + domain + "/user-flows",
          { params, signal, timeout: 30000 },
        );
        return response.data.data;
      },
      getSiteList: async (signal: AbortSignal) => {
        const response = await axios.get<BaseResponse<Site[]>>("/sites", { signal, timeout: 30000 });
        return response.data;
      },
    }),
    [domain],
  );

  const syncUrlParams = useCallback((nextQuery: StatsRequest) => {
    const params: Record<string, string> = {
      period: nextQuery.period || "day",
    };
    if (nextQuery.date) params.date = nextQuery.date;
    if (nextQuery.from) params.from = nextQuery.from;
    if (nextQuery.to) params.to = nextQuery.to;
    if (nextQuery.filters) params.filters = nextQuery.filters;
    if (nextQuery.compare) params.compare = nextQuery.compare;
    if (nextQuery.compare_from) params.compare_from = nextQuery.compare_from;
    if (nextQuery.compare_to) params.compare_to = nextQuery.compare_to;

    const queryString = qs.stringify(params, { skipNulls: true });
    const newUrl = `${window.location.pathname}${queryString ? `?${queryString}` : ""}`;
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (newUrl !== currentUrl) {
      window.history.pushState({}, "", newUrl);
    }
  }, []);

  const fetchAllData = useCallback(() => {
    const q = qs.parse(window.location.search, { ignoreQueryPrefix: true });
    const period = [
      "realtime", "day", "yesterday", "custom", "p7", "p14", "p30",
      "month", "6mo", "12mo", "year",
    ].includes(q.period as string)
      ? (q.period as string)
      : "day";
    const date = q.date as string;
    const from = q.from as string;
    const to = q.to as string;

    const request: StatsRequest = { period };
    if (date) request.date = dayjs(date).format("YYYY-MM-DD");
    if (from) request.from = dayjs(from).format("YYYY-MM-DD");
    if (to) request.to = dayjs(to).format("YYYY-MM-DD");

    // 正确从 URL 恢复筛选条件
    if (q.filters && typeof q.filters === "string") {
      try {
        const parsed = JSON.parse(q.filters);
        if (Array.isArray(parsed) && parsed.length > 0) {
          request.filters = q.filters;
        }
      } catch {
        // ignore invalid json
      }
    }

    if (q.compare === "1") {
      request.compare = "1";
      setCompareEnabled(true);
      if (q.compare_from && q.compare_to) {
        request.compare_from = q.compare_from as string;
        request.compare_to = q.compare_to as string;
        setCompareMode("custom");
        setCompareLabel(
          `${dayjs(q.compare_from as string).format(shortDateFormat)} - ${dayjs(q.compare_to as string).format(shortDateFormat)}`
        );
      } else {
        setCompareMode("auto");
        setCompareLabel("");
      }
    } else {
      setCompareEnabled(false);
      setCompareMode("auto");
      setCompareLabel("");
    }

    request.refresh = dayjs().toDate();
    setQuery(request);
  }, []);

  const handleDayClick = (day: Date) => {
    const { from, to } = selectedDateRange;
    const newRange = { ...selectedDateRange };

    if (!from && !to) {
      newRange.from = day;
    } else if (!from && to) {
      newRange.from = day;
      if (day > to) newRange.to = day;
    } else if (from && !to) {
      newRange.to = day;
      if (day < from) newRange.from = day;
    } else if (from && to) {
      if (day < from) newRange.from = day;
      if (day > to) newRange.to = day;
    }

    setSelectedDateRange(newRange);
  };

  const handleChangeOption = useCallback(
    (option: string) => {
      const now = dayjs().toDate();
      const yesterday = dayjs().subtract(1, "day").toDate();
      let date: Date | undefined;

      if (option === "yesterday") {
        date = yesterday;
        option = "day";
      } else {
        date = now;
      }

      if (option !== "custom") {
        setSelectedDateRange({ from: undefined, to: undefined });
      } else {
        if (dayjs(selectedDateRange.from).isSame(selectedDateRange.to, "day")) {
          date = selectedDateRange.from;
          option = "day";
        }
      }
      const params: StatsRequest = { period: option };
      if (option === "custom") {
        params.from = dayjs(selectedDateRange.from).format("YYYY-MM-DD");
        params.to = dayjs(selectedDateRange.to).format("YYYY-MM-DD");
      } else {
        params.date = dayjs(date).format("YYYY-MM-DD");
      }

      // Preserve current filters when changing date
      setQuery((prev) => {
        const nextQuery: StatsRequest = {
          ...prev,
          ...params,
          refresh: new Date(),
        };
        syncUrlParams(nextQuery);
        return nextQuery;
      });

      setIsDropdownOpen(false);
    },
    [selectedDateRange, setQuery, syncUrlParams],
  );

  // Compute primary period length in days (for matching compare range)
  const primaryPeriodDays = useMemo(() => {
    const period = query.period;
    if (period === "day" || period === "yesterday") return 1;
    if (period === "p7") return 7;
    if (period === "p14") return 14;
    if (period === "p30") return 30;
    if (period === "month") return dayjs().daysInMonth();
    if (period === "6mo") return 180;
    if (period === "12mo") return 365;
    if (period === "year") return 365;
    if (period === "custom" && query.from && query.to) {
      return dayjs(query.to).diff(dayjs(query.from), "day") + 1;
    }
    return 1;
  }, [query.period, query.from, query.to]);

  // Change compare mode: "auto" = previous period, or pick a specific range
  const handleCompareMode = useCallback((mode: "auto" | "custom" | string) => {
    if (mode === "auto") {
      setCompareMode("auto");
      setCompareLabel("");
      setQuery((q) => {
        const nextQuery = {
          ...q,
          compare: "1",
          compare_from: undefined,
          compare_to: undefined,
          refresh: new Date(),
        };
        syncUrlParams(nextQuery);
        return nextQuery;
      });
    } else if (mode === "custom") {
      // Open picker — no pre-selection, user picks freely
      setCompareCustomDate(undefined);
      setIsCompareDatePickerOpen(true);
    }
    setIsCompareDropdownOpen(false);
  }, [setQuery, syncUrlParams]);

  // Handle compare custom date: compute full range matching primary period length
  useEffect(() => {
    if (compareCustomDate) {
      const endDate = dayjs(compareCustomDate);
      const startDate = endDate.subtract(primaryPeriodDays - 1, "day");
      const fromStr = startDate.format("YYYY-MM-DD");
      const toStr = endDate.format("YYYY-MM-DD");
      setCompareMode("custom");
      setCompareLabel(`${startDate.format(shortDateFormat)} - ${endDate.format(shortDateFormat)}`);
      setQuery((q) => {
        const nextQuery = {
          ...q,
          compare: "1",
          compare_from: fromStr,
          compare_to: toStr,
          refresh: new Date(),
        };
        syncUrlParams(nextQuery);
        return nextQuery;
      });
      setIsCompareDatePickerOpen(false);
    }
  }, [compareCustomDate, setQuery, primaryPeriodDays, syncUrlParams]);

  useEffect(() => {
    if (selectedDateRange.from && selectedDateRange.to) {
      if (selectedDateRange.from == selectedDateRange.to) {
        handleChangeOption("day");
      } else {
        handleChangeOption("custom");
      }
      setIsDatePickerOpen(false);
    }
  }, [handleChangeOption, selectedDateRange]);

  const [siteAttempt, setSiteAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setHasAccess("loading");
    const fetchSiteList = async () => {
      try {
        const response = await api.getSiteList(controller.signal);
        if (controller.signal.aborted) return;
        if (response.data) {
          setSites(response.data);
          const found = response.data.some((site) => site.domain === domain);
          if (!found) {
            setHasAccess('no_access');
          } else {
            const verified = response.data.some((site) => site.domain === domain && site.is_verified);
            setHasAccess(verified ? 'granted' : 'not_verified');
          }
        } else {
          setHasAccess("failed");
        }
      } catch {
        if (!controller.signal.aborted) setHasAccess("failed");
      }
    };
    fetchSiteList();
    return () => controller.abort();
  }, [domain, api, siteAttempt]);

  const handleSelectdOptionName = () => {
    const q = qs.parse(window.location.search, { ignoreQueryPrefix: true });
    const period = q.period as string;
    const date = q.date as string;
    const from = q.from as string;
    const to = q.to as string;

    switch (period) {
      case "day":
        if (dayjs(date).isSame(dayjs(), "day")) {
          setSelectdOptionName(t('stats.period.today'));
        } else {
          setSelectdOptionName(dayjs(date).format(dateFormat));
        }
        break;
      case "yesterday":
        setSelectdOptionName(t('stats.period.yesterday'));
        break;
      case "realtime":
        setSelectdOptionName(t('stats.period.realtime'));
        break;
      case "p7":
        setSelectdOptionName(t('stats.period.last7Days'));
        break;
      case "p14":
        setSelectdOptionName(t('stats.period.last14Days'));
        break;
      case "p30":
        setSelectdOptionName(t('stats.period.last30Days'));
        break;
      case "custom":
        setSelectdOptionName(
          `${dayjs(from).format(shortDateFormat)} - ${dayjs(to).format(shortDateFormat)}`,
        );
        break;
      default:
        setSelectdOptionName(t('stats.period.today'));
    }
  };

  const refreshData = () => {
    setQuery((prev) => ({ ...prev, refresh: new Date() }));
  };

  // Initial data load & popstate listener for back/forward navigation
  useEffect(() => {
    fetchAllData();

    const handlePopState = () => {
      fetchAllData();
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [fetchAllData]);

  // Update selected option name when query date changes
  useEffect(() => {
    handleSelectdOptionName();
  }, [query.period, query.date, query.from, query.to]); // eslint-disable-line react-hooks/exhaustive-deps

  // Filter management
  const handleRemoveFilter = (index: number) => {
    setQuery((prev) => {
      const parsed = parseFilters(prev.filters);
      if (index < 0 || index >= parsed.length) return prev;
      const target = parsed[index];
      let original: unknown[];
      try {
        original = JSON.parse(prev.filters || "[]");
      } catch {
        const nextQuery = { ...prev, filters: undefined, refresh: new Date() };
        syncUrlParams(nextQuery);
        return nextQuery;
      }
      if (!Array.isArray(original) || original.length === 0) return prev;

      if (target._groupIndex >= 0 && target._subIndex >= 0) {
        // Nested group filter: remove from ["and"/"or", [subs]]
        const group = original[target._groupIndex];
        if (Array.isArray(group) && Array.isArray(group[1])) {
          const subs = [...(group[1] as unknown[])];
          subs.splice(target._subIndex, 1);
          if (subs.length <= 1) {
            // Degrade: only one sub left, promote it to top level
            original.splice(target._groupIndex, 1, subs[0] as unknown[]);
          } else {
            group[1] = subs;
          }
        }
      } else {
        // Top-level flat filter
        original.splice(target._groupIndex, 1);
      }

      const nextQuery = {
        ...prev,
        filters: original.length > 0 ? JSON.stringify(original) : undefined,
        refresh: new Date(),
      };
      syncUrlParams(nextQuery);
      return nextQuery;
    });
  };

  const handleClearAllFilters = () => {
    setQuery((prev) => {
      const nextQuery = { ...prev, filters: undefined, refresh: new Date() };
      syncUrlParams(nextQuery);
      return nextQuery;
    });
  };

  const handleAddFilter = (dimension: string, operator: string, _label: string, values: string[]) => {
    setQuery((prev) => {
      const existing = (() => {
        try { return JSON.parse(prev.filters || "[]"); } catch { return []; }
      })();
      if (!Array.isArray(existing)) return prev;

      const newFilter = [operator, dimension, values.length === 1 ? [values[0]] : values];
      const next = [...existing, newFilter];
      const nextQuery = { ...prev, filters: JSON.stringify(next), refresh: new Date() };
      syncUrlParams(nextQuery);
      return nextQuery;
    });
  };

  // Segment state
  const [segments, setSegments] = useState<Segment[]>([]);
  const [activeSegment, setActiveSegment] = useState<Segment | null>(null);

  useEffect(() => {
    if (!domain) return;
    axios.get<BaseResponse<Segment[]>>(`/sites/${domain}/segments`)
      .then((res) => setSegments(res.data.data || []))
      .catch(() => {});
  }, [domain]);

  const handleApplySegment = (seg: Segment) => {
    setActiveSegment(seg);
    setQuery((prev) => {
      const nextQuery = { ...prev, filters: seg.filters, refresh: new Date() };
      syncUrlParams(nextQuery);
      return nextQuery;
    });
  };

  const handleClearSegment = () => {
    setActiveSegment(null);
    setQuery((prev) => {
      const nextQuery = { ...prev, filters: undefined, refresh: new Date() };
      syncUrlParams(nextQuery);
      return nextQuery;
    });
  };

  // Save current filters as a new segment
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveDescription, setSaveDescription] = useState("");
  const [savingSegment, setSavingSegment] = useState(false);

  const openSaveSegment = () => {
    if (activeFilters.length === 0) {
      toast.error(t("stats.segment.noFilters"));
      return;
    }
    setSaveName("");
    setSaveDescription("");
    setSaveDialogOpen(true);
  };

  const handleSaveSegment = async () => {
    if (!domain || !saveName.trim() || !query.filters) return;
    setSavingSegment(true);
    try {
      const res = await axios.post<BaseResponse<Segment>>(`/sites/${domain}/segments`, {
        name: saveName.trim(),
        description: saveDescription.trim() || undefined,
        filters: query.filters,
      });
      const created = res.data.data;
      toast.success(t("stats.segment.saveSuccess"));
      setSaveDialogOpen(false);
      if (created) {
        setSegments((prev) => [created, ...prev]);
        setActiveSegment(created);
      } else {
        // Fallback: refetch list
        axios
          .get<BaseResponse<Segment[]>>(`/sites/${domain}/segments`)
          .then((r) => setSegments(r.data.data || []))
          .catch(() => {});
      }
    } catch {
      toast.error(t("common.saveFailed"));
    } finally {
      setSavingSegment(false);
    }
  };

  // Ensure activeCategoryTab is valid
  useEffect(() => {
    if (activeCategories.length > 0 && !activeCategories.some((t) => t.key === activeCategoryTab)) {
      setActiveCategoryTab(activeCategories[0].key);
    }
  }, [activeCategories, activeCategoryTab]);

  if (hasAccess === 'failed') return <StatsError retry={() => setSiteAttempt((n) => n + 1)} />;
  if (hasAccess === 'no_access') return <Forbidden />;

  if (hasAccess === 'not_verified') {
    return (
      <div className="flex flex-col items-center justify-center h-screen">
        <h1 className="text-6xl font-bold text-foreground mb-4">{t('error.403')}</h1>
        <p className="text-2xl text-muted-foreground mb-4">{t('error.siteNotVerified')}</p>
        <p className="text-muted-foreground mb-8">{t('error.siteNotVerifiedHint')}</p>
        <Button variant="default" onClick={() => navigate(`/sites/${domain}/verify`)}>
          {t('error.goToVerify')}
        </Button>
      </div>
    );
  }

  if (hasAccess === 'loading') {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
          <div className="flex items-center justify-center h-64">
            <div className="text-sm text-gray-500">{t('stats.loading')}</div>
          </div>
        </div>
      </div>
    );
  }

  const currentSite = sites.find((site) => site.domain === domain);

  return (
    <div className="w-full">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        {/* Header bar：窄屏下允许控件换行到第二行，避免整页横向滚动 */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 mb-4">
          {/* Domain selector */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-2.5 px-2.5 py-1.5 -ml-2.5 rounded-xl text-base sm:text-lg font-semibold text-foreground hover:bg-muted/70 transition-colors"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 dark:bg-primary/20 border border-primary/15 text-primary text-xs font-bold uppercase shrink-0">
                  {domain?.charAt(0) || <Link className="h-3.5 w-3.5" />}
                </span>
                <span className="tracking-tight">{domain}</span>
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56 rounded-xl shadow-lg border-border/80" align="start">
              {(currentSite?.role === "admin" || currentSite?.role === "owner") && (
                <>
                  <DropdownMenuItem
                    onClick={() => navigate(`/sites/${domain}/settings`)}
                    className="flex items-center gap-2"
                  >
                    <Settings className="h-4 w-4" />
                    {t('stats.siteSettings')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => navigate(`/sites/${domain}/install`)}
                    className="flex items-center gap-2"
                  >
                    <Code2 className="h-4 w-4" />
                    {t('stats.installTrackingCode')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => navigate(`/sites/${domain}/heatmap`)}
                    className="flex items-center gap-2"
                  >
                    <Flame className="h-4 w-4 text-orange-500" />
                    {t('heatmap.title', '热力图分析')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => navigate(`/sites/${domain}/performance`)}
                    className="flex items-center gap-2"
                  >
                    <Gauge className="h-4 w-4 text-emerald-500" />
                    {t('performance.title', 'Core Web Vitals')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              {sites.map((site) => (
                <DropdownMenuItem
                  key={site.domain}
                  onClick={() => navigate(`/sites/${site.domain}/stats`)}
                  className={cn(
                    "flex items-center gap-2",
                    site.domain === domain && "bg-gray-50 dark:bg-gray-800"
                  )}
                >
                  <span className="text-sm">{site.domain}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => navigate("/sites")}>
                {t('stats.viewAllSites')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

        {/* Right side controls */}
        <div className="flex flex-wrap items-center gap-2">
            {/* Current visitors */}
            <CurrentVisitorsComponent
              domain={domain!}
              api={api.getCurrentVisitors}
            />

            {/* Date picker dialog */}
            <Dialog open={isDatePickerOpen} onOpenChange={setIsDatePickerOpen}>
              <DialogContent className="sm:max-w-auto w-auto p-0" showCloseButton={false}>
                <DialogHeader className="sr-only">
                  <DialogTitle>{t('stats.selectDateRange')}</DialogTitle>
                </DialogHeader>
                <Calendar
                  mode="range"
                  showOutsideDays={false}
                  numberOfMonths={2}
                  onDayClick={handleDayClick}
                  selected={selectedDateRange}
                  disabled={(date) =>
                    date > new Date() || date < new Date("1900-01-01")
                  }
                />
                <div className="flex items-center justify-end gap-2 p-3 border-t">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setIsDatePickerOpen(false);
                      setSelectedDateRange({ from: undefined, to: undefined });
                    }}
                  >
                    {t('stats.cancel')}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      if (selectedDateRange.from && selectedDateRange.to) {
                        handleChangeOption("custom");
                      }
                      setIsDatePickerOpen(false);
                    }}
                  >
                    {t('stats.confirm')}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>

            {/* Compare toggle + mode selector */}
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => {
                  setCompareEnabled((prev) => {
                    const next = !prev;
                    if (next) {
                      setCompareMode("auto");
                      setCompareLabel("");
                      setQuery((q) => ({
                        ...q,
                        compare: "1",
                        compare_from: undefined,
                        compare_to: undefined,
                        refresh: new Date(),
                      }));
                    } else {
                      setQuery((q) => {
                        return { ...q, compare: undefined, compare_from: undefined, compare_to: undefined, refresh: new Date() };
                      });
                    }
                    return next;
                  });
                }}
                className={cn(
                  "flex items-center gap-1.5 h-8 px-3 text-xs font-medium border shadow-2xs transition-colors",
                  compareEnabled
                    ? "bg-primary/10 text-primary border-primary/30 rounded-l-lg"
                    : "bg-card border-border/80 text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-lg"
                )}
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('stats.compare.toggle')}</span>
              </button>
              {compareEnabled && (
                <DropdownMenu open={isCompareDropdownOpen} onOpenChange={setIsCompareDropdownOpen}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className={cn(
                        "flex items-center gap-1 h-8 px-2.5 text-xs font-medium border border-l-0 shadow-2xs transition-colors rounded-r-lg",
                        "bg-card border-primary/30 text-primary hover:bg-primary/5"
                      )}
                    >
                      <span className="text-xs truncate max-w-[120px]">
                        {compareMode === "auto" ? t('stats.compare.previousPeriod') : compareLabel}
                      </span>
                      <ChevronDown className="h-3 w-3 shrink-0" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="w-48 rounded-xl" align="end">
                    <DropdownMenuItem
                      onClick={() => handleCompareMode("auto")}
                      className={cn("text-xs", compareMode === "auto" && "bg-accent text-accent-foreground font-medium")}
                    >
                      {t('stats.compare.previousPeriod')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => handleCompareMode("custom")}
                      className={cn("text-xs", compareMode === "custom" && "bg-accent text-accent-foreground font-medium")}
                    >
                      {t('stats.compare.customRange')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>

            {/* Compare custom date picker dialog — single date, range auto-matches primary period */}
            <Dialog open={isCompareDatePickerOpen} onOpenChange={setIsCompareDatePickerOpen}>
              <DialogContent className="sm:max-w-auto w-auto p-0" showCloseButton={false}>
                <DialogHeader className="sr-only">
                  <DialogTitle>{t('stats.compare.selectCompareRange')}</DialogTitle>
                </DialogHeader>
                <div className="px-3 pt-3 text-sm text-muted-foreground">
                  {t('stats.compare.pickDateHint', { days: primaryPeriodDays })}
                </div>
                <Calendar
                  mode="single"
                  showOutsideDays={false}
                  onSelect={(day: Date | undefined) => {
                    if (day) setCompareCustomDate(day);
                  }}
                  selected={compareCustomDate}
                  disabled={(date: Date) =>
                    date > new Date() || date < new Date("1900-01-01")
                  }
                />
                <div className="flex items-center justify-end gap-2 p-3 border-t">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setIsCompareDatePickerOpen(false);
                      setCompareCustomDate(undefined);
                    }}
                  >
                    {t('stats.cancel')}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>

            {/* Period selector */}
            <DropdownMenu open={isDropdownOpen} onOpenChange={setIsDropdownOpen}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-lg border border-border/80 bg-card shadow-2xs hover:bg-muted/50 text-foreground transition-colors"
                >
                  <span>{selectdOptionName}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-48 rounded-xl" align="end">
                {PERIOD_OPTIONS.map((opt) => (
                  <div key={opt.key}>
                    {opt.separator && <DropdownMenuSeparator />}
                    <DropdownMenuItem
                      onClick={() => handleChangeOption(opt.key)}
                      className={cn(
                        "text-xs",
                        query.period === opt.key && "bg-accent text-accent-foreground font-medium"
                      )}
                    >
                      {opt.label}
                    </DropdownMenuItem>
                  </div>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => {
                    setIsDatePickerOpen(true);
                    setSelectedDateRange({ from: undefined, to: undefined });
                    setIsDropdownOpen(false);
                  }}
                  className="text-xs text-primary font-medium"
                >
                  {t('stats.period.customRange')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Segment selector */}
            {(segments.length > 0 || activeFilters.length > 0) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      "flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-lg border shadow-2xs transition-colors",
                      activeSegment
                        ? "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/30"
                        : "bg-card border-border/80 text-muted-foreground hover:text-foreground hover:bg-muted/50"
                    )}
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline max-w-[100px] truncate">
                      {activeSegment ? activeSegment.name : t("stats.segment.label")}
                    </span>
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52 rounded-xl">
                  {activeFilters.length > 0 && (
                    <>
                      <DropdownMenuItem onClick={openSaveSegment} className="text-xs text-violet-600 dark:text-violet-400 font-medium">
                        <Layers className="h-3.5 w-3.5 mr-1.5" />
                        {t("stats.segment.save")}
                      </DropdownMenuItem>
                      {segments.length > 0 && <DropdownMenuSeparator />}
                    </>
                  )}
                  {segments.map((seg) => (
                    <DropdownMenuItem
                      key={seg.id}
                      onClick={() => handleApplySegment(seg)}
                      className={cn(
                        "flex flex-col items-start gap-0.5",
                        activeSegment?.id === seg.id && "bg-violet-500/10 text-violet-700 dark:text-violet-300"
                      )}
                    >
                      <span className="text-xs font-medium">{seg.name}</span>
                      {seg.description && (
                        <span className="text-[11px] text-muted-foreground">{seg.description}</span>
                      )}
                    </DropdownMenuItem>
                  ))}
                  {activeSegment && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={handleClearSegment} className="text-xs text-muted-foreground">
                        {t("stats.segment.clear")}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {/* Filter Menu button */}
            <FilterMenu
              domain={domain!}
              query={query}
              onAddFilter={handleAddFilter}
            />

            {/* Refresh */}
            <Button
              variant="outline"
              size="icon"
              onClick={refreshData}
              className="h-8 w-8 rounded-lg bg-card border-border/80 shadow-2xs text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* Active segment badge */}
        {activeSegment && (
          <div className="flex items-center gap-2 mb-1">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-100 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 text-xs font-medium">
              <Layers className="h-3 w-3" />
              <span>{activeSegment.name}</span>
              <button
                onClick={handleClearSegment}
                className="ml-0.5 hover:text-violet-900 dark:hover:text-violet-100 transition-colors"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {/* Save current filters as segment dialog */}
        <Dialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("stats.segment.saveTitle")}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label>{t("stats.segment.name")}</Label>
                <Input
                  placeholder={t("stats.segment.namePlaceholder")}
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="space-y-1.5">
                <Label>
                  {t("stats.segment.description")}{" "}
                  <span className="text-muted-foreground text-xs">({t("common.optional")})</span>
                </Label>
                <Input
                  placeholder={t("stats.segment.descPlaceholder")}
                  value={saveDescription}
                  onChange={(e) => setSaveDescription(e.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setSaveDialogOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button onClick={handleSaveSegment} disabled={savingSegment || !saveName.trim()}>
                {savingSegment ? t("common.saving") : t("common.save")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Filter bar */}
        <FilterBar
          filters={activeFilters}
          onRemove={handleRemoveFilter}
          onClearAll={handleClearAllFilters}
        />

        {/* Section tabs + Dimension settings aligned on one sleek toolbar row */}
        <div className="flex flex-wrap items-center justify-between gap-3 mt-3 mb-4">
          <div className="inline-flex items-center gap-0.5 p-1 rounded-xl bg-muted/60 dark:bg-muted/35 border border-border/50 overflow-x-auto max-w-full">
            {([
              { key: "stats", label: t("stats.sidebar.stats"), icon: <BarChart3 className="h-3.5 w-3.5" /> },
              { key: "goals", label: t("stats.sidebar.goals"), icon: <Target className="h-3.5 w-3.5" /> },
              { key: "properties", label: t("stats.sidebar.properties"), icon: <Layers className="h-3.5 w-3.5" /> },
              { key: "funnels", label: t("stats.sidebar.funnels"), icon: <Filter className="h-3.5 w-3.5" /> },
              { key: "user-flows", label: t("stats.sidebar.flows"), icon: <GitMerge className="h-3.5 w-3.5" /> },
              { key: "custom-query", label: t("stats.sidebar.customQuery"), icon: <Code2 className="h-3.5 w-3.5" /> },
            ] as const).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActivePanel(tab.key)}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-all",
                  activePanel === tab.key
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          {activePanel === "stats" && (
            <DimensionSettings dimensions={dimensions} onChange={handleDimensionsChange} />
          )}
        </div>

        {/* Panel content */}
        <div>
          {/* Stats panel */}
          {activePanel === "stats" && (
            <>
              {/* Unified Aggregate KPIs + Main Time-Series Graph Card */}
              <div className="mb-5 rounded-2xl border border-border/80 bg-card shadow-2xs overflow-hidden">
                <AggregateStats
                  query={query}
                  activeMetric={activeMetric}
                  onMetricChange={setActiveMetric}
                  api={api.getAggregate}
                />
                <MainGraph
                  query={query}
                  activeMetric={activeMetric}
                  onMetricChange={setActiveMetric}
                  api={api.getMainGraph}
                />
              </div>

              {/* Breakdown section */}
              <div className="mb-5">
                {/* Category tab bar */}
                <div className="flex items-center justify-between mb-4">
                  <div className="inline-flex items-center gap-0.5 p-1 rounded-xl bg-muted/60 dark:bg-muted/35 border border-border/50 overflow-x-auto max-w-full">
                    {activeCategories.map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setActiveCategoryTab(tab.key)}
                        className={cn(
                          "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-all",
                          activeCategoryTab === tab.key
                            ? "bg-card text-foreground shadow-2xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {tab.icon}
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Breakdown tables for current category */}
                {currentCategoryDimensions.length === 0 ? (
                  <div className="text-center py-12 text-xs text-muted-foreground bg-card rounded-2xl border border-border/80">
                    {t('stats.emptyDimensions')}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {currentCategoryDimensions.map((dim: DimensionConfig) => (
                      <BreakdownTable
                        key={dim.key}
                        title={dim.label}
                        keyName={dim.label}
                        limit={50}
                        query={query}
                        property={dim.property}
                        setQuery={setQuery}
                        onAddFilter={handleAddFilter}
                        api={api.getBreakdown}
                        exportApi={api.exportBreakdown}
                        icon={DIMENSION_ICONS[dim.key] || <BarChart3 className="h-3.5 w-3.5" />}
                      />
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

            {/* Goals panel */}
            {activePanel === "goals" && (
              <GoalsPanel
                query={query}
                domain={domain!}
                aggregateApi={api.getAggregate}
                onAddFilter={handleAddFilter}
              />
            )}

            {/* Properties panel */}
            {activePanel === "properties" && (
              <PropertiesPanel
                query={query}
                domain={domain!}
                breakdownApi={api.getBreakdown}
                exportApi={api.exportBreakdown}
              />
            )}

            {/* Funnels panel */}
            {activePanel === "funnels" && (
              <FunnelsPanel
                query={query}
                domain={domain!}
              />
            )}

            {/* User Flows (Sankey) panel */}
            {activePanel === "user-flows" && (
              <UserFlowsPanel
                query={query}
                domain={domain!}
                api={api.getUserFlows}
              />
            )}

            {/* Custom Query panel */}
            {activePanel === "custom-query" && (
              <CustomQuery
                query={query}
                domain={domain!}
                queryV2Api={api.queryV2}
              />
            )}
        </div>

        {/* 自定义看板：固定面板墙（可拖拽/缩放），置于页面底部 */}
        <PinnedPanels domain={domain!} query={query} queryV2Api={api.queryV2} />

        {/* 网站体验与行为深度分析快捷入口条 */}
        <div className="mt-4 rounded-2xl border border-border/80 bg-gradient-to-r from-card via-card to-primary/[0.04] p-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary border border-primary/15 shrink-0">
                <Gauge className="h-4.5 w-4.5" />
              </span>
              <div>
                <h4 className="text-sm font-semibold text-foreground">
                  {t("stats.experienceBanner.title", "用户体验与交互行为深度洞察")}
                </h4>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t("stats.experienceBanner.desc", "结合 Core Web Vitals 性能分析与点击/滚动热力图，全景诊断网站真实运行态势")}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs bg-card border-border/80 shadow-2xs"
                onClick={() => navigate(`/sites/${domain}/performance`)}
              >
                <Gauge className="h-3.5 w-3.5 text-emerald-500" />
                <span>{t("performance.title", "Core Web Vitals")}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs bg-card border-border/80 shadow-2xs"
                onClick={() => navigate(`/sites/${domain}/heatmap`)}
              >
                <Flame className="h-3.5 w-3.5 text-orange-500" />
                <span>{t("heatmap.title", "热力图分析")}</span>
              </Button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="text-center py-6">
          <span className="text-xs text-muted-foreground/70">
            {t('stats.footer')}
          </span>
        </div>
      </div>
    </div>
  );
}
