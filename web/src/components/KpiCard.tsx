import { Card, Skeleton } from '@heroui/react';
import { signedPercent } from '../lib/format';

interface KpiCardProps {
  label: string;
  value: string;
  deltaPct?: number | null;
  hint?: string;
  /** Set when a rising number is bad (returns, cost, dead stock). */
  invertDelta?: boolean;
  loading?: boolean;
}

export function KpiCard({ label, value, deltaPct, hint, invertDelta, loading }: KpiCardProps) {
  const good = deltaPct === null || deltaPct === undefined ? null : invertDelta ? deltaPct < 0 : deltaPct > 0;

  const tone =
    deltaPct === null || deltaPct === undefined || deltaPct === 0
      ? 'text-foreground-secondary'
      : good
        ? 'text-success'
        : 'text-danger';

  return (
    <Card className="min-w-0">
      <Card.Content className="flex flex-col gap-1.5 py-4">
        <span className="truncate text-xs font-medium uppercase tracking-wide text-foreground-secondary">
          {label}
        </span>
        {loading ? (
          <Skeleton className="h-7 w-28" />
        ) : (
          <span className="tnum truncate text-2xl font-semibold">{value}</span>
        )}
        <div className="flex items-baseline gap-2">
          {deltaPct !== undefined ? (
            <span className={`tnum text-xs font-medium ${tone}`}>{signedPercent(deltaPct)}</span>
          ) : null}
          {hint ? <span className="truncate text-xs text-foreground-secondary">{hint}</span> : null}
        </div>
      </Card.Content>
    </Card>
  );
}
