import { Card, Spinner } from '@heroui/react';
import type { ReactNode } from 'react';

interface PanelProps {
  title: string;
  description?: string;
  action?: ReactNode;
  loading?: boolean;
  error?: string | null;
  empty?: boolean;
  emptyText?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Every data panel goes through the same four states so a failed or empty
 * report reads as such instead of silently rendering an empty table.
 */
export function Panel({
  title,
  description,
  action,
  loading,
  error,
  empty,
  emptyText = 'Нет данных за выбранный период',
  children,
  className = '',
}: PanelProps) {
  return (
    <Card className={className}>
      <Card.Header className="flex flex-row items-start justify-between gap-4">
        <div className="min-w-0">
          <Card.Title>{title}</Card.Title>
          {description ? <Card.Description>{description}</Card.Description> : null}
        </div>
        {action}
      </Card.Header>
      <Card.Content>
        {loading ? (
          <div className="flex items-center justify-center gap-3 py-12 text-sm text-foreground-secondary">
            <Spinner size="sm" />
            Загрузка…
          </div>
        ) : error ? (
          <div className="rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error}
          </div>
        ) : empty ? (
          <div className="py-10 text-center text-sm text-foreground-secondary">{emptyText}</div>
        ) : (
          children
        )}
      </Card.Content>
    </Card>
  );
}
