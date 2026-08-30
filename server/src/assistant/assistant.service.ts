import OpenAI from 'openai';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MoySkladService } from '../moysklad/moysklad.service';
import { StatsService } from '../stats/stats.service';
import { buildTools, type ToolDef } from './tools';
import { SYSTEM_STATIC, renderContext, type AccountFacts } from './prompt';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

/** DeepSeek speaks the OpenAI wire format, so the OpenAI SDK drives it directly. */
const BASE_URL = 'https://api.deepseek.com';

/**
 * Cheapest model of everything benchmarked here, and it scored 4/4 on tool
 * selection with correct dates and correct Russian search terms.
 *
 * Per 1M tokens: $0.14 in (cache miss) / $0.0028 (cache hit) / $0.28 out.
 * deepseek-v4-pro is $0.435 / $0.87 and was 2x slower for no accuracy gain here.
 */
const DEFAULT_MODEL = 'deepseek-v4-flash';

/** Ceiling on the tool-call loop, so a model that keeps calling cannot spin. */
const MAX_TOOL_ROUNDS = 8;

/** Keep the request bounded; older turns fall out of the window. */
const MAX_HISTORY_TURNS = 20;

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

/** Accumulator for streamed tool-call deltas, which arrive fragmented by index. */
interface PartialCall {
  id: string;
  name: string;
  args: string;
}

@Injectable()
export class AssistantService implements OnModuleInit {
  private readonly logger = new Logger(AssistantService.name);
  private readonly client: OpenAI | null;
  private readonly model: string;
  private readonly tools: Record<string, ToolDef>;

  constructor(
    config: ConfigService,
    private readonly stats: StatsService,
    private readonly ms: MoySkladService,
  ) {
    const apiKey = config.get<string>('DEEPSEEK_API_KEY')?.trim();
    this.client = apiKey
      ? new OpenAI({ apiKey, baseURL: config.get<string>('DEEPSEEK_BASE_URL')?.trim() || BASE_URL })
      : null;
    this.model = config.get<string>('ASSISTANT_MODEL')?.trim() || DEFAULT_MODEL;
    this.tools = buildTools(stats);
  }

  onModuleInit(): void {
    if (!this.client) {
      this.logger.warn('DEEPSEEK_API_KEY is not set — the assistant is disabled');
    } else {
      this.logger.log(`Assistant ready (${this.model})`);
    }
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  /** Account facts for the volatile prompt block. Everything here is cached upstream. */
  private async facts(): Promise<AccountFacts> {
    const meta = await this.stats.meta();
    const earliest = await this.ms
      .request<{ rows: Array<{ moment: string }> }>('/entity/demand', { limit: 1, order: 'moment,asc' })
      .then((r) => r?.rows?.[0]?.moment?.slice(0, 10) ?? null)
      .catch(() => null);

    return {
      currency: meta.currency,
      organizations: meta.organizations,
      stores: meta.stores.map((s) => s.name),
      today: new Date().toISOString().slice(0, 10),
      earliestSale: earliest,
    };
  }

  async *ask(history: ChatTurn[], question: string): AsyncGenerator<StreamEvent> {
    if (!this.client) {
      yield { type: 'error', message: 'Ассистент не настроен: не задан DEEPSEEK_API_KEY.' };
      return;
    }

    try {
      const context = renderContext(await this.facts());
      yield* this.run(history, question, context);
    } catch (err) {
      const message = this.describe(err);
      this.logger.error(`assistant turn failed: ${message}`);
      yield { type: 'error', message };
    }
  }

  /**
   * Tool-calling loop.
   *
   * Each round streams one completion. Text deltas go straight to the client;
   * tool-call deltas are accumulated by index (the API splits a single call's
   * JSON arguments across many chunks) and executed once the round ends.
   */
  private async *run(
    history: ChatTurn[],
    question: string,
    context: string,
  ): AsyncGenerator<StreamEvent> {
    const client = this.client!;

    const messages: ChatMessage[] = [
      // Static half first so the provider's prefix cache can hit it; the volatile
      // half (today's date, warehouses) follows as its own message.
      { role: 'system', content: SYSTEM_STATIC },
      { role: 'system', content: context },
      ...history.slice(-MAX_HISTORY_TURNS).map<ChatMessage>((t) => ({
        role: t.role,
        content: t.content,
      })),
      { role: 'user', content: question },
    ];

    const tools = Object.values(this.tools).map((t) => ({
      type: 'function' as const,
      function: t.declaration,
    }));

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const stream = await client.chat.completions.create({
        model: this.model,
        messages,
        tools,
        temperature: 0,
        stream: true,
      });

      const partials = new Map<number, PartialCall>();
      let text = '';
      let finish: string | null = null;

      for await (const chunk of stream) {
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finish = choice.finish_reason;

        const delta = choice.delta;
        if (delta?.content) {
          text += delta.content;
          yield { type: 'text', text: delta.content };
        }

        for (const tc of delta?.tool_calls ?? []) {
          const slot = partials.get(tc.index) ?? { id: '', name: '', args: '' };
          if (tc.id) slot.id = tc.id;
          if (tc.function?.name) {
            slot.name = tc.function.name;
            yield { type: 'tool', name: tc.function.name };
          }
          if (tc.function?.arguments) slot.args += tc.function.arguments;
          partials.set(tc.index, slot);
        }
      }

      const calls = [...partials.values()].filter((c) => c.name);

      if (calls.length === 0) {
        if (!text.trim()) {
          yield {
            type: 'error',
            message: 'Модель вернула пустой ответ. Попробуйте переформулировать вопрос.',
          };
        }
        if (finish === 'length') {
          yield { type: 'text', text: '\n\n[Ответ обрезан по лимиту токенов.]' };
        }
        yield { type: 'done' };
        return;
      }

      messages.push({
        role: 'assistant',
        content: text || null,
        tool_calls: calls.map((c) => ({
          id: c.id,
          type: 'function' as const,
          function: { name: c.name, arguments: c.args || '{}' },
        })),
      });

      // Every tool_call must be answered by a tool message with the matching
      // id — a missing one makes the next request invalid, not merely partial.
      for (const call of calls) {
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(await this.execute(call.name, call.args)),
        });
      }
    }

    yield {
      type: 'error',
      message: `Слишком много обращений к данным (${MAX_TOOL_ROUNDS}). Задайте более узкий вопрос.`,
    };
  }

  /** Run one tool. Failures are returned to the model, not thrown — it can adapt. */
  private async execute(name: string, rawArgs: string): Promise<unknown> {
    const tool = this.tools[name];
    if (!tool) {
      return { error: `Unknown tool "${name}". Available: ${Object.keys(this.tools).join(', ')}.` };
    }

    let args: Record<string, unknown>;
    try {
      args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
    } catch {
      return { error: `Arguments for "${name}" were not valid JSON. Retry with valid JSON.` };
    }

    try {
      return { result: await tool.run(args) };
    } catch (err) {
      const message = this.describe(err);
      this.logger.warn(`tool ${name} failed: ${message}`);
      return { error: message };
    }
  }

  private describe(err: unknown): string {
    const status = (err as { status?: number })?.status;
    const raw = err instanceof Error ? err.message : String(err);

    if (status === 402 || /insufficient balance/i.test(raw)) {
      return 'На балансе DeepSeek закончились средства. Пополните счёт в platform.deepseek.com.';
    }
    if (status === 401 || /authentication|invalid api key/i.test(raw)) {
      return 'DeepSeek отклонил ключ. Проверьте DEEPSEEK_API_KEY в .env.';
    }
    if (status === 429 || /rate limit/i.test(raw)) {
      return 'DeepSeek ограничил частоту запросов. Повторите через несколько секунд.';
    }
    if (status === 404 && raw.includes(this.model)) {
      return `Модель ${this.model} недоступна. Задайте другую в ASSISTANT_MODEL.`;
    }
    return raw;
  }
}
