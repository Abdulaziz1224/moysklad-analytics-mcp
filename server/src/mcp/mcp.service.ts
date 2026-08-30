import { Injectable, Logger } from '@nestjs/common';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { MoySkladService, MoySkladError } from '../moysklad/moysklad.service';
import { StatsService } from '../stats/stats.service';
import { buildTools, type ToolDef } from '../assistant/tools';
import { buildRawTool } from './raw-tool';
import { buildBusinessTools } from './business-tools';

/**
 * MCP server over the MoySklad data, for external AI clients (Claude, Cursor,
 * ChatGPT connectors, anything speaking Streamable HTTP).
 *
 * The tool surface is the assistant's — the same seven curated tools the
 * in-dashboard AI uses, built on StatsService, so an external model and the
 * dashboard cannot disagree on what "revenue" means — plus moysklad_api for
 * raw read-only access to any other collection.
 *
 * Declarations are already JSON Schema, so the low-level Server is used
 * directly and the schemas the assistant sees and the schemas MCP clients see
 * are the same objects.
 */

/**
 * Static guidance for connecting clients — the MCP counterpart of the
 * assistant's system prompt. Conventions only; live facts (currency,
 * warehouses) come from get_account_info.
 */
const INSTRUCTIONS = `Read-only analytics over a retail business that runs inventory and sales in MoySklad.

Conventions the curated tools already apply — report their numbers as returned, do not re-scale:
- Money is in the account currency, major units. (Exception: raw moysklad_api responses are in hundredths — divide by 100.)
- "margin" is profit/revenue; "markup" is profit/cost. Different numbers — say which you quote.
- "average cheque" is revenue per shipment, not per order.
- Default period when dates are omitted is the last 30 days, matching the dashboard.
- The catalogue is mostly Russian: search with Russian terms ("дорожка", "гантель"), one distinctive word.

Where to start:
- "how are we doing" / period totals → get_overview; trends over time → get_trends
- a named product → search_products; rankings → get_products; reorder/dead stock → get_stock; receipts vs issues per product → get_turnover
- customers/channels/employees → get_customers; a named counterparty → search_counterparties; who owes whom → get_debts
- money, expenses by category, cash/bank balances → get_money
- suppliers and buying → get_purchases; any document list (orders, shipments, cash, write-offs, transfers...) → get_documents; one document's line items → get_document
- anything else → moysklad_api (raw, minor units)

Nothing here can modify the MoySklad account.`;

@Injectable()
export class McpService {
  private readonly logger = new Logger(McpService.name);
  private readonly tools: Record<string, ToolDef>;

  constructor(stats: StatsService, ms: MoySkladService) {
    const extras = [...buildBusinessTools(ms), buildRawTool(ms)];
    this.tools = {
      ...buildTools(stats),
      ...Object.fromEntries(extras.map((t) => [t.declaration.name, t])),
    };
  }

  /**
   * One Server per request: the transport is stateless (no sessions), so
   * nothing is worth keeping between requests, and per-request instances mean
   * concurrent clients cannot interleave on shared protocol state.
   */
  createServer(): Server {
    const server = new Server(
      { name: 'moysklad-stats', version: '0.1.0' },
      { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
    );

    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: Object.values(this.tools).map((t) => ({
        name: t.declaration.name,
        description: t.declaration.description,
        inputSchema: t.declaration.parameters,
      })),
    }));

    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const name = req.params.name;
      const tool = this.tools[name];
      if (!tool) {
        return this.error(`Unknown tool "${name}". Available: ${Object.keys(this.tools).join(', ')}.`);
      }

      try {
        const result = await tool.run((req.params.arguments ?? {}) as Record<string, unknown>);
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (err) {
        const message = this.describe(err);
        this.logger.warn(`mcp tool ${name} failed: ${message}`);
        return this.error(message);
      }
    });

    return server;
  }

  /** Tool failures go back as results, not protocol errors — the model can adapt. */
  private error(message: string) {
    return { isError: true, content: [{ type: 'text' as const, text: message }] };
  }

  private describe(err: unknown): string {
    if (err instanceof MoySkladError) {
      return `MoySklad ${err.status} on ${err.path}: ${err.message}`;
    }
    return err instanceof Error ? err.message : String(err);
  }
}
