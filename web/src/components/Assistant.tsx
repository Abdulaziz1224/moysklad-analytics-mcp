import { useEffect, useRef, useState } from 'react';
import { Button, Card, Spinner } from '@heroui/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

/** Tool names the server may report, in the user's language. */
const TOOL_LABELS: Record<string, string> = {
  get_account_info: 'смотрю склады и валюту',
  get_overview: 'считаю показатели за период',
  search_products: 'ищу товар',
  get_products: 'смотрю продажи по товарам',
  get_stock: 'проверяю остатки',
  get_customers: 'смотрю клиентов',
  get_trends: 'строю динамику',
};

const SUGGESTIONS = [
  'Что нужно закупить в первую очередь?',
  'Какие товары приносят больше всего прибыли?',
  'Сколько беговых дорожек на складе и как они продаются?',
  'Кто наши крупнейшие клиенты и какая у них маржа?',
];

/**
 * The model answers in markdown and puts most figures in tables, so the chat
 * renders it rather than showing raw pipes. Tables scroll inside their own
 * container so a wide one never widens the whole panel.
 */
function Answer({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
        ul: ({ children }) => <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>,
        ol: ({ children }) => <ol className="mb-2 list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>,
        h1: ({ children }) => <h3 className="mt-3 mb-1 font-semibold first:mt-0">{children}</h3>,
        h2: ({ children }) => <h3 className="mt-3 mb-1 font-semibold first:mt-0">{children}</h3>,
        h3: ({ children }) => <h3 className="mt-3 mb-1 font-semibold first:mt-0">{children}</h3>,
        strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
        code: ({ children }) => (
          <code className="rounded bg-surface px-1 py-0.5 text-[0.85em]">{children}</code>
        ),
        table: ({ children }) => (
          <div className="my-2 overflow-x-auto">
            <table className="w-full border-collapse text-xs">{children}</table>
          </div>
        ),
        th: ({ children }) => (
          <th className="border-b border-default px-2 py-1.5 text-left font-medium text-foreground-secondary whitespace-nowrap">
            {children}
          </th>
        ),
        td: ({ children }) => (
          <td className="tnum border-b border-default/50 px-2 py-1.5 align-top">{children}</td>
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

export function Assistant() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [activity, setActivity] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch('/api/assistant/status')
      .then((r) => r.json())
      .then((d: { enabled: boolean }) => setEnabled(d.enabled))
      .catch(() => setEnabled(false));
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, activity]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || streaming) return;

    const history = turns;
    setTurns([...history, { role: 'user', content: trimmed }, { role: 'assistant', content: '' }]);
    setInput('');
    setStreaming(true);
    setError(null);
    setActivity(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch('/api/assistant/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed, history }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const body = await res.text().catch(() => '');
        let message = `Ошибка ${res.status}`;
        try {
          const parsed = JSON.parse(body) as { message?: string };
          if (parsed.message) message = parsed.message;
        } catch {
          /* keep the status message */
        }
        throw new Error(message);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        // SSE frames are separated by a blank line; keep the trailing partial.
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const line = frame.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          let event: StreamEvent;
          try {
            event = JSON.parse(line.slice(5).trim()) as StreamEvent;
          } catch {
            continue;
          }

          if (event.type === 'text') {
            setActivity(null);
            setTurns((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              if (last?.role === 'assistant') next[next.length - 1] = { ...last, content: last.content + event.text };
              return next;
            });
          } else if (event.type === 'tool') {
            setActivity(TOOL_LABELS[event.name] ?? event.name);
          } else if (event.type === 'error') {
            setError(event.message);
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setError((err as Error).message);
    } finally {
      setStreaming(false);
      setActivity(null);
      abortRef.current = null;
      // Drop the placeholder if the model produced nothing.
      setTurns((prev) => {
        const last = prev[prev.length - 1];
        return last?.role === 'assistant' && !last.content ? prev.slice(0, -1) : prev;
      });
    }
  };

  if (enabled === false) {
    return (
      <Card>
        <Card.Header>
          <Card.Title>Ассистент</Card.Title>
        </Card.Header>
        <Card.Content>
          <div className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
            Ассистент выключен: на сервере не задан DEEPSEEK_API_KEY.
          </div>
        </Card.Content>
      </Card>
    );
  }

  return (
    <Card className="flex h-[calc(100vh-190px)] min-h-[420px] flex-col">
      <Card.Header className="flex flex-row items-center justify-between gap-3">
        <div>
          <Card.Title>Ассистент</Card.Title>
          <Card.Description>Вопросы по данным МоегоСклада — остатки, продажи, клиенты</Card.Description>
        </div>
        {turns.length > 0 ? (
          <Button size="sm" variant="ghost" onPress={() => setTurns([])} isDisabled={streaming}>
            Очистить
          </Button>
        ) : null}
      </Card.Header>

      <Card.Content className="flex min-h-0 flex-1 flex-col gap-3">
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto pr-1">
          {turns.length === 0 ? (
            <div className="flex flex-col gap-3 py-6">
              <p className="text-sm text-foreground-secondary">
                Спросите что угодно о товарах, остатках, клиентах и продажах. Например:
              </p>
              <div className="flex flex-col items-start gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void send(s)}
                    className="rounded-lg border border-default px-3 py-2 text-left text-sm text-foreground hover:bg-surface"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {turns.map((turn, i) => (
                <div
                  key={i}
                  className={turn.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
                >
                  {turn.role === 'user' ? (
                    <div className="max-w-[80%] rounded-2xl bg-accent px-4 py-2 text-sm whitespace-pre-wrap text-accent-foreground">
                      {turn.content}
                    </div>
                  ) : (
                    <div className="max-w-[92%] min-w-0 text-sm leading-relaxed text-foreground">
                      {turn.content ? (
                        <Answer content={turn.content} />
                      ) : streaming && i === turns.length - 1 ? (
                        '…'
                      ) : null}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {activity ? (
            <div className="mt-3 flex items-center gap-2 text-xs text-foreground-secondary">
              <Spinner size="sm" />
              {activity}…
            </div>
          ) : null}

          {error ? (
            <div className="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
              {error}
            </div>
          ) : null}
        </div>

        <form
          className="flex items-end gap-2 border-t border-default pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(input);
              }
            }}
            rows={2}
            placeholder="Спросите о товарах, остатках или клиентах…"
            className="min-h-[44px] flex-1 resize-none rounded-lg border border-default bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
            disabled={streaming}
          />
          {streaming ? (
            <Button size="sm" variant="secondary" onPress={() => abortRef.current?.abort()}>
              Стоп
            </Button>
          ) : (
            <Button size="sm" variant="primary" type="submit" isDisabled={!input.trim()}>
              Спросить
            </Button>
          )}
        </form>
      </Card.Content>
    </Card>
  );
}
