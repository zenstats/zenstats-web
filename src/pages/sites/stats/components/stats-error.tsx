import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";

export default function StatsError({ retry }: { retry: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
      {t("common.fetchFailed")}
      <button type="button" onClick={retry} className="inline-flex items-center gap-1 text-primary hover:underline">
        <RefreshCw className="h-3.5 w-3.5" />
        {t("common.retry")}
      </button>
    </div>
  );
}
