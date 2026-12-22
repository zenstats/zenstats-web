import HeatmapQuality from "./heatmap-quality"
import GeoIPQuality, { type GeoIPStatus } from "./geoip-quality"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Activity, RefreshCw } from "lucide-react"
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import axios, { type BaseResponse } from "@utils/axios"

type Counters = Record<string, number>
interface Recovery {
  status?: "enabled" | "disabled" | "unavailable"
  stock?: Counters
  since_start?: Counters
}
interface WriterStats {
  queued_rows: number
  inflight_rows: number
  written_rows: number
  failed_rows: number
  retry_attempts: number
  failed_attempts: number
  succeeded_batches: number
  failed_batches: number
  last_success_at: string | null
  last_failure_at: string | null
  last_duration_ms: number
}
interface QualitySnapshot {
  spool_health?: Record<string, {
    used_bytes: number
    limit_bytes: number
    oldest_pending_seconds: number
    alerts?: Record<string, "warning" | "critical"> | null
  }>
  geoip?: GeoIPStatus
  instance_id: string
  started_at: string
  timestamp: string
  counters: Counters
  pending: { events: number; oldest_age_seconds: number; stages: Record<string, number> }
  reasons: { stage: string; outcome: string; reason: string; count: number }[]
  writers: Record<string, WriterStats>
  recovery?: Record<string, Recovery>
  history: { timestamp: string; counters: Counters }[]
}

const counterKeys = ["received", "accepted", "persisted", "filtered", "rejected", "failed"] as const
const colors: Record<string, string> = { received: "#2563eb", persisted: "#16a34a", events_spool_recovered: "#0e7490", failed: "#dc2626", filtered: "#d97706" }

export default function IngestionQuality() {
  const { t, i18n } = useTranslation()
  const [snapshot, setSnapshot] = useState<QualitySnapshot | null>(null)
  const [error, setError] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [revision, setRevision] = useState(0)
  const [instanceChanged, setInstanceChanged] = useState(false)
  const previousInstance = useRef<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const load = async () => {
      if (document.visibilityState === "hidden") {
        timer = setTimeout(load, 5000)
        return
      }
      setRefreshing(true)
      try {
        const { data } = await axios.get<BaseResponse<QualitySnapshot>>("/admin/ingestion-quality", { signal: controller.signal, timeout: 10000 })
        if (controller.signal.aborted) return
        if (data.code !== 200) throw new Error("Collection quality request failed")
        const next = data.data
        if (previousInstance.current && previousInstance.current !== next.instance_id) setInstanceChanged(true)
        previousInstance.current = next.instance_id
        setSnapshot(next)
        setError(false)
      } catch {
        if (!controller.signal.aborted) setError(true)
      } finally {
        if (!controller.signal.aborted) {
          setRefreshing(false)
          timer = setTimeout(load, 5000)
        }
      }
    }
    void load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [revision])

  const number = (value?: number) => value?.toLocaleString(i18n.language) ?? "—"
  const bytes = (value: number) => {
    const unit = Math.min(6, Math.floor(Math.log(Math.max(1, value)) / Math.log(1024)))
    return `${(value / 1024 ** unit).toLocaleString(i18n.language, { maximumFractionDigits: 2 })} ${["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"][unit]}`
  }
  const duration = (value: number) => {
    const seconds = Math.floor(value)
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, "0")).join(":")
  }
  const stock = (recovery?: Recovery) => recovery?.status === "enabled" ? recovery.stock : undefined
  const storage = (recovery?: Recovery) => recovery?.status ? t(`admin.ingestion.recovery.${recovery.status}`) : "—"
  const batches = (data: Counters | undefined, key: "pending" | "isolated" | "recovered") => {
    if (data?.[`${key}_batches`] == null) return "—"
    const unreadable = data[`unreadable_${key}_batches`]
    const rows = data[`${key}_rows`]
    return <span className="inline-flex flex-col">
      <span>{t("admin.ingestion.recovery.batches", { value: number(data[`${key}_batches`]) })}</span>
      {(!unreadable || rows > 0) && <span className="text-xs text-muted-foreground">{t(unreadable ? "admin.ingestion.recovery.parseable" : "admin.ingestion.recovery.rows", { value: number(rows) })}</span>}
      {unreadable > 0 && <span className="text-xs text-amber-700 dark:text-amber-400">{t("admin.ingestion.recovery.unreadable", { value: number(unreadable) })}</span>}
    </span>
  }
  const events = snapshot?.recovery?.events
  const outcomes = ["recovered_rows", "unknown_unretained_rows", "confirmed_dropped_rows"] as const
  const dateTime = (value: string | null) => value ? new Date(value).toLocaleString(i18n.language) : "—"
  const time = (value: string) => new Date(value).toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" })
  const points = snapshot?.history.map(point => ({ timestamp: point.timestamp, ...point.counters })) ?? []
  const recentFailed = snapshot?.history.slice(-5).reduce((sum, point) => sum + point.counters.failed, 0) ?? 0
  const delayed = (snapshot?.pending.oldest_age_seconds ?? 0) > 60
  const writerFailed = Object.values(snapshot?.writers ?? {}).some(writer => writer.last_failure_at && (!writer.last_success_at || Date.parse(writer.last_failure_at) > Date.parse(writer.last_success_at)))

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-medium"><Activity className="h-5 w-5" />{t("admin.ingestion.title")}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{t("admin.ingestion.description")}</p>
        </div>
        <Button variant="outline" size="sm" disabled={refreshing} onClick={() => setRevision(value => value + 1)}>
          <RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />{t("admin.ingestion.refresh")}
        </Button>
      </div>
      <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">{t("admin.ingestion.scope")}</p>
      {instanceChanged && <p role="status" className="rounded-md border border-amber-400 p-3 text-sm">{t("admin.ingestion.instanceChanged")}</p>}
      {error && <p role="alert" className="rounded-md border border-red-400 p-3 text-sm text-red-600">{t("admin.ingestion.loadFailed")}</p>}
      {!snapshot && !error && <p className="py-12 text-center text-muted-foreground">{t("common.loading")}</p>}
      {snapshot && <>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
          <span>{t("admin.ingestion.instance")}: {snapshot.instance_id.slice(0, 8)}</span>
          <span>{t("admin.ingestion.started")}: {dateTime(snapshot.started_at)}</span>
          <span>{t("admin.ingestion.updated")}: {dateTime(snapshot.timestamp)}</span>
        </div>
        {!snapshot.spool_health && (recentFailed > 0 || delayed || writerFailed) && <p role="alert" className="rounded-md border border-amber-400 bg-amber-50/50 p-3 text-sm dark:bg-amber-950/20">{t("admin.ingestion.attention")}</p>}
        {snapshot.spool_health && <section className="space-y-2 text-sm">
          <h4 className="font-medium">{t("admin.ingestion.health.title")}</h4>
          {delayed && <p role="alert" className="text-amber-700 dark:text-amber-400">{t("admin.ingestion.health.delayed")}</p>}
          {Object.entries(snapshot.spool_health).map(([table, health]) => {
            const recovery = snapshot.recovery?.[table]
            const enabled = recovery?.status === "enabled" && health.limit_bytes > 0
            const alerts = Object.entries(health.alerts ?? {}).sort((a, b) => a[1].localeCompare(b[1]))
            return <div key={table} className="border-b py-2">
              <div className="grid items-baseline gap-x-6 gap-y-1 tabular-nums sm:grid-cols-[9rem_1fr] lg:grid-cols-[9rem_1fr_auto]">
                <span className="font-medium">{t(`admin.ingestion.tables.${table}`)}</span>
                {enabled ? <>
                  <span title={`${number(health.used_bytes)} / ${number(health.limit_bytes)} B`}>
                    <span className="text-muted-foreground">{t("admin.ingestion.health.usage")}: </span>
                    {bytes(health.used_bytes)} / {bytes(health.limit_bytes)} ({(health.used_bytes / health.limit_bytes).toLocaleString(i18n.language, { style: "percent", maximumFractionDigits: 1 })})
                  </span>
                  <span><span className="text-muted-foreground">{t("admin.ingestion.health.wait")}: </span>{duration(health.oldest_pending_seconds)}</span>
                </> : <span className="text-muted-foreground">{storage(recovery)}</span>}
              </div>
              {alerts.length > 0 && <ul role="alert" className="mt-2 space-y-1">
                {alerts.map(([code, severity]) => <li key={code} className={severity === "critical" ? "text-red-700 dark:text-red-400" : "text-amber-700 dark:text-amber-400"}>
                  <strong>{t(`admin.ingestion.health.${severity}`)}</strong> · {t(`admin.ingestion.health.${code === "capacity" ? severity === "critical" ? "full" : "nearFull" : code}`)}
                </li>)}
              </ul>}
            </div>
          })}
        </section>}
        <section className="space-y-3 tabular-nums">
          <h4 className="text-sm font-medium">{t("admin.ingestion.tables.events")} · {t("admin.ingestion.recovery.totals")}</h4>
          <dl className="grid grid-cols-2 gap-4 border-y py-4 sm:grid-cols-3 xl:grid-cols-5">
            {counterKeys.map(key => <div key={key}>
              <dt className="text-xs text-muted-foreground">{t(`admin.ingestion.counters.${key}`)}</dt>
              <dd className="mt-1 text-xl font-semibold">{number(snapshot.counters[key])}</dd>
            </div>)}
            {outcomes.map(key => <div key={key}>
              <dt className="text-xs text-muted-foreground">{t(`admin.ingestion.recovery.${key}`)}</dt>
              <dd className="mt-1 text-xl font-semibold">{number(events?.since_start?.[key])}</dd>
            </div>)}
          </dl>
          <div role="status" className="flex flex-wrap items-start gap-x-10 gap-y-3 text-sm">
            <span className="font-medium">{t("admin.ingestion.recovery.current")} · {storage(events)}</span>
            {(["pending", "isolated"] as const).map(key => <div key={key} className="flex items-start gap-2">
              <span className="text-muted-foreground">{t(`admin.ingestion.recovery.${key}`)}</span>{batches(stock(events), key)}
            </div>)}
          </div>
        </section>
        <p className="text-xs text-muted-foreground">{t("admin.ingestion.counterNote")}</p>
        <Card>
          <CardHeader><CardTitle className="text-base">{t("admin.ingestion.pending")}</CardTitle></CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-6">
              <div><p className="text-sm text-muted-foreground">{t("admin.ingestion.pendingCount")}</p><p className="text-2xl font-semibold">{number(snapshot.pending.events)}</p></div>
              <div><p className="text-sm text-muted-foreground">{t("admin.ingestion.oldest")}</p><p className="text-2xl font-semibold">{number(Math.floor(snapshot.pending.oldest_age_seconds))} s</p></div>
            </div>
            <div className="mt-3 flex flex-wrap gap-4 text-sm text-muted-foreground">
              {["queued", "processing", "buffered", "writing"].map(stage => <span key={stage}>{t(`admin.ingestion.stages.${stage}`)}: {number(snapshot.pending.stages[stage] ?? 0)}</span>)}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">{t("admin.ingestion.trend")}</CardTitle></CardHeader>
          <CardContent>
            <div className="h-64" role="img" aria-label={t("admin.ingestion.trend")}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points} margin={{ left: 0, right: 12, top: 5, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="timestamp" tickFormatter={time} minTickGap={40} tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} width={45} tick={{ fontSize: 11 }} />
                  <Tooltip labelFormatter={value => time(String(value))} />
                  <Legend />
                  {Object.entries(colors).map(([key, color]) => <Line key={key} dataKey={key} name={t(`admin.ingestion.counters.${key}`)} stroke={color} dot={false} strokeWidth={2} isAnimationActive={false} />)}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">{t("admin.ingestion.writers")}</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-5 tabular-nums">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>{t("admin.ingestion.recovery.current")}</TableHead>
                  {["queued_rows", "inflight_rows"].map(key => <TableHead key={key}>{t(`admin.ingestion.writer.${key}`)}</TableHead>)}
                  {["storage", "pending", "isolated"].map(key => <TableHead key={key}>{t(`admin.ingestion.recovery.${key}`)}</TableHead>)}
                </TableRow></TableHeader>
                <TableBody>{Object.entries(snapshot.writers).map(([name, writer]) => {
                  const recovery = snapshot.recovery?.[name]
                  return <TableRow key={name}>
                    <TableCell>{t(`admin.ingestion.tables.${name}`)}</TableCell>
                    <TableCell>{number(writer.queued_rows)}</TableCell>
                    <TableCell>{number(writer.inflight_rows)}</TableCell>
                    <TableCell>{storage(recovery)}
                      {!snapshot.spool_health && (stock(recovery)?.cleanup_pending_batches ?? 0) > 0 && <p role="status" className="whitespace-normal text-xs text-amber-700 dark:text-amber-400">{t("admin.ingestion.recovery.cleanup")}</p>}
                    </TableCell>
                    <TableCell>{batches(stock(recovery), "pending")}</TableCell>
                    <TableCell>{batches(stock(recovery), "isolated")}</TableCell>
                  </TableRow>
                })}</TableBody>
              </Table>
              <Table>
                <TableHeader><TableRow>
                  <TableHead>{t("admin.ingestion.recovery.totals")}</TableHead>
                  <TableHead>{t("admin.ingestion.writer.written_rows")}</TableHead>
                  {["recovered_rows", "newIsolated", "unknown_unretained_rows", "confirmed_dropped_rows"].map(key => <TableHead className="whitespace-normal" key={key}>{t(`admin.ingestion.recovery.${key}`)}</TableHead>)}
                  {["failed_rows", "retry_attempts"].map(key => <TableHead key={key}>{t(`admin.ingestion.writer.${key}`)}</TableHead>)}
                </TableRow></TableHeader>
                <TableBody>{Object.entries(snapshot.writers).map(([name, writer]) => {
                  const totals = snapshot.recovery?.[name]?.since_start
                  return <TableRow key={name}>
                    <TableCell>{t(`admin.ingestion.tables.${name}`)}</TableCell>
                    <TableCell>{number(writer.written_rows)}</TableCell>
                    <TableCell>{batches(totals, "recovered")}</TableCell>
                    <TableCell>{batches(totals, "isolated")}</TableCell>
                    <TableCell>{number(totals?.unknown_unretained_rows)}</TableCell>
                    <TableCell>{number(totals?.confirmed_dropped_rows)}</TableCell>
                    <TableCell>{number(writer.failed_rows)}</TableCell>
                    <TableCell>{number(writer.retry_attempts)}</TableCell>
                  </TableRow>
                })}</TableBody>
              </Table>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{t("admin.ingestion.writerNote")}</p>
            <div className="mt-3 space-y-1 text-xs text-muted-foreground">{Object.entries(snapshot.writers).map(([name, writer]) => <p key={name}>{t(`admin.ingestion.tables.${name}`)} · {t("admin.ingestion.lastSuccess")}: {dateTime(writer.last_success_at)} · {t("admin.ingestion.lastFailure")}: {dateTime(writer.last_failure_at)}</p>)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">{t("admin.ingestion.reasons")}</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow>{["stage", "outcome", "reason", "count"].map(key => <TableHead key={key}>{t(`admin.ingestion.${key}`)}</TableHead>)}</TableRow></TableHeader>
              <TableBody>{snapshot.reasons.map(row => <TableRow key={`${row.stage}-${row.outcome}-${row.reason}`}><TableCell>{t(`admin.ingestion.stages.${row.stage}`, row.stage)}</TableCell><TableCell>{t(`admin.ingestion.counters.${row.outcome}`, row.outcome)}</TableCell><TableCell>{t(`admin.ingestion.reasonLabels.${row.reason}`, row.reason)}</TableCell><TableCell>{number(row.count)}</TableCell></TableRow>)}</TableBody>
            </Table>
            {snapshot.reasons.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t("admin.ingestion.emptyReasons")}</p>}
            <p className="mt-3 text-xs text-muted-foreground">{t("admin.ingestion.requests", { total: number(snapshot.counters.requests), invalid: number(snapshot.counters.invalid_requests) })}</p>
          </CardContent>
        </Card>
      </>}
      <GeoIPQuality status={snapshot?.geoip} />
      <HeatmapQuality />
      <HeatmapQuality scroll />
      <HeatmapQuality performance />
    </div>
  )
}
