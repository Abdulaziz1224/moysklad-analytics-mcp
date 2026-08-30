import { Table } from '@heroui/react';
import { useMemo, useState, type ReactNode } from 'react';

export interface Column<T> {
  key: string;
  header: string;
  /** Right-align and use tabular figures. */
  numeric?: boolean;
  render: (row: T) => ReactNode;
  /** Value used for sorting; defaults to no sorting on this column. */
  sortValue?: (row: T) => number | string;
  width?: string;
}

interface DataTableProps<T> {
  rows: T[];
  columns: Array<Column<T>>;
  ariaLabel: string;
  rowKey: (row: T, index: number) => string;
  /** Cap rendered rows; the rest are reachable via the "show all" toggle. */
  initialRows?: number;
}

export function DataTable<T>({
  rows,
  columns,
  ariaLabel,
  rowKey,
  initialRows = 15,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const [expanded, setExpanded] = useState(false);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = col.sortValue!(a);
      const bv = col.sortValue!(b);
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av).localeCompare(String(bv), 'ru') * dir;
    });
  }, [rows, sort, columns]);

  const visible = expanded ? sorted : sorted.slice(0, initialRows);

  const toggleSort = (key: string) => {
    setSort((s) =>
      s?.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: 'desc' },
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <Table>
        <Table.ScrollContainer>
          <Table.Content aria-label={ariaLabel}>
            <Table.Header>
              {columns.map((c, i) => (
                <Table.Column
                  key={c.key}
                  isRowHeader={i === 0}
                  className={c.numeric ? 'text-right' : undefined}
                  style={c.width ? { width: c.width } : undefined}
                >
                  {c.sortValue ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(c.key)}
                      className="cursor-pointer select-none hover:text-foreground"
                    >
                      {c.header}
                      {sort?.key === c.key ? (sort.dir === 'desc' ? ' ↓' : ' ↑') : ''}
                    </button>
                  ) : (
                    c.header
                  )}
                </Table.Column>
              ))}
            </Table.Header>
            <Table.Body>
              {visible.map((row, i) => (
                <Table.Row key={rowKey(row, i)}>
                  {columns.map((c) => (
                    <Table.Cell
                      key={c.key}
                      className={c.numeric ? 'tnum text-right whitespace-nowrap' : undefined}
                    >
                      {c.render(row)}
                    </Table.Cell>
                  ))}
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>

      {sorted.length > initialRows ? (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="self-start text-sm text-accent hover:underline"
        >
          {expanded ? 'Свернуть' : `Показать все (${sorted.length})`}
        </button>
      ) : null}
    </div>
  );
}
