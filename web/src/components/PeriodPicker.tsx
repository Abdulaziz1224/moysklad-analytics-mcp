import { Button } from '@heroui/react';
import { iso } from '../lib/format';
import type { Period } from '../lib/types';

interface PeriodPickerProps {
  value: Period;
  onChange: (p: Period) => void;
}

const presets: Array<{ label: string; days: number }> = [
  { label: '7 дней', days: 7 },
  { label: '30 дней', days: 30 },
  { label: '90 дней', days: 90 },
  { label: 'Год', days: 365 },
];

export function PeriodPicker({ value, onChange }: PeriodPickerProps) {
  const applyPreset = (days: number) => {
    const to = new Date();
    onChange({ from: iso(new Date(to.getTime() - (days - 1) * 864e5)), to: iso(to) });
  };

  const activeDays = Math.round(
    (new Date(`${value.to}T00:00:00Z`).getTime() - new Date(`${value.from}T00:00:00Z`).getTime()) / 864e5,
  ) + 1;

  const inputClass =
    'rounded-lg border border-default bg-surface px-2.5 py-1.5 text-sm text-foreground ' +
    '[color-scheme:light] dark:[color-scheme:dark]';

  return (
    <div className="flex flex-wrap items-center gap-2">
      {presets.map((p) => (
        <Button
          key={p.days}
          size="sm"
          variant={activeDays === p.days ? 'primary' : 'secondary'}
          onPress={() => applyPreset(p.days)}
        >
          {p.label}
        </Button>
      ))}

      <span className="mx-1 h-5 w-px bg-default" aria-hidden />

      <input
        type="date"
        aria-label="Начало периода"
        className={inputClass}
        value={value.from}
        max={value.to}
        onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })}
      />
      <span className="text-foreground-secondary">—</span>
      <input
        type="date"
        aria-label="Конец периода"
        className={inputClass}
        value={value.to}
        min={value.from}
        max={iso(new Date())}
        onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })}
      />
    </div>
  );
}
