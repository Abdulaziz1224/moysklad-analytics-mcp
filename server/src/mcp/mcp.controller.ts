import { Controller, Delete, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { McpService } from './mcp.service';

/**
 * Streamable HTTP endpoint at /api/mcp, stateless: every POST carries a full
 * JSON-RPC message, gets a fresh Server + transport pair, and holds nothing
 * after the response ends. Stateless because every consumer here is a
 * tool-calling client; there are no server-initiated notifications to push,
 * so sessions would add resumability bookkeeping with nothing to resume.
 *
 * Auth happens before Nest routing — see createMcpAuth in main.ts — so this
 * controller only ever sees requests that already presented the MCP token.
 */
@Controller('mcp')
export class McpController {
  constructor(private readonly mcp: McpService) {}

  @Post()
  async handle(@Req() req: Request, @Res() res: Response): Promise<void> {
    const server = this.mcp.createServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      // Plain JSON responses instead of SSE: tool calls are request/response,
      // and JSON keeps curl / simple clients debuggable.
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  // The spec's GET (server-initiated SSE stream) and DELETE (session teardown)
  // have no meaning without sessions.
  @Get()
  refuseGet(@Res() res: Response): void {
    this.methodNotAllowed(res);
  }

  @Delete()
  refuseDelete(@Res() res: Response): void {
    this.methodNotAllowed(res);
  }

  private methodNotAllowed(res: Response): void {
    res
      .status(405)
      .set('Allow', 'POST')
      .json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed. This MCP endpoint is stateless: POST only.' },
        id: null,
      });
  }
}
