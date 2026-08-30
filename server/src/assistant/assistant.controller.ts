import { BadRequestException, Body, Controller, Get, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AssistantService, type ChatTurn } from './assistant.service';

interface AskBody {
  question?: unknown;
  history?: unknown;
}

const MAX_QUESTION_CHARS = 4000;

function parseHistory(raw: unknown): ChatTurn[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new BadRequestException('history must be an array');
  return raw.map((entry, i) => {
    const turn = entry as { role?: unknown; content?: unknown };
    if (turn?.role !== 'user' && turn?.role !== 'assistant') {
      throw new BadRequestException(`history[${i}].role must be "user" or "assistant"`);
    }
    if (typeof turn.content !== 'string' || !turn.content.trim()) {
      throw new BadRequestException(`history[${i}].content must be a non-empty string`);
    }
    return { role: turn.role, content: turn.content };
  });
}

@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Get('status')
  status() {
    return { enabled: this.assistant.enabled };
  }

  /**
   * Server-sent events. One `data:` line per event; the client renders `text`
   * deltas as they arrive and shows `tool` events as activity.
   */
  @Post('ask')
  async ask(@Body() body: AskBody, @Res() res: Response): Promise<void> {
    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    if (!question) throw new BadRequestException('question is required');
    if (question.length > MAX_QUESTION_CHARS) {
      throw new BadRequestException(`question is too long (max ${MAX_QUESTION_CHARS} characters)`);
    }
    const history = parseHistory(body?.history);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // Defeats proxy buffering, which otherwise holds the stream until it ends.
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const send = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);

    let closed = false;
    res.on('close', () => {
      closed = true;
    });

    try {
      for await (const event of this.assistant.ask(history, question)) {
        if (closed) break;
        send(event);
      }
    } catch (err) {
      if (!closed) send({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      if (!closed) res.end();
    }
  }
}
