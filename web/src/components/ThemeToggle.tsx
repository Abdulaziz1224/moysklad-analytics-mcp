import { Button, useTheme } from '@heroui/react';

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme('dark');
  const isDark = resolvedTheme === 'dark';

  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={isDark ? 'Светлая тема' : 'Тёмная тема'}
      onPress={() => setTheme(isDark ? 'light' : 'dark')}
    >
      {isDark ? '☀' : '☾'}
    </Button>
  );
}
