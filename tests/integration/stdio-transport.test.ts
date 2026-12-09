import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { isStdioMode } from '../../src/server.js';

const serverScript = path.resolve(process.cwd(), 'dist/server.js');

describe('Opt-in STDIO transport (--stdio / MCP_TRANSPORT=stdio)', () => {
  it('detects stdio mode from --stdio flag or MCP_TRANSPORT=stdio env var', () => {
    expect(isStdioMode(['node', 'dist/server.js'], {})).toBe(false);
    expect(isStdioMode(['node', 'dist/server.js', '--stdio'], {})).toBe(true);
    expect(isStdioMode(['node', 'dist/server.js'], { MCP_TRANSPORT: 'stdio' })).toBe(true);
    expect(isStdioMode(['node', 'dist/server.js'], { MCP_TRANSPORT: '  STDIO ' })).toBe(true);
    expect(isStdioMode(['node', 'dist/server.js'], { MCP_TRANSPORT: 'http' })).toBe(false);
  });

  describe.skipIf(!fs.existsSync(serverScript))('Real subprocess STDIO execution', () => {
    it('boots cleanly without NTA_APPLICATION_ID, lists all primitives, runs offline tools, and returns actionable DATA_UNAVAILABLE on online lookups without leaking inputs to stderr', async () => {
      const stderrChunks: string[] = [];
      const cleanEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (
          v !== undefined &&
          k !== 'NTA_APPLICATION_ID' &&
          k !== 'DATABASE_URL' &&
          k !== 'DATA_SOURCE' &&
          k !== 'MCP_TRANSPORT'
        ) {
          cleanEnv[k] = v;
        }
      }

      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [serverScript, '--stdio'],
        env: cleanEnv,
        stderr: 'pipe',
      });
      transport.stderr?.on('data', (chunk: Buffer | string) => {
        stderrChunks.push(String(chunk));
      });

      const client = new Client(
        { name: 'stdio-integration-tester', version: '1.0.0' },
        { capabilities: {} },
      );

      try {
        await client.connect(transport);

        const tools = await client.listTools();
        expect(tools.tools).toHaveLength(7);

        const prompts = await client.listPrompts();
        expect(prompts.prompts).toHaveLength(4);

        const resources = await client.listResources();
        expect(resources.resources).toHaveLength(2);

        // Offline tool 1: validate_corporate_number
        const validCheck = await client.callTool({
          name: 'validate_corporate_number',
          arguments: { corporate_number: '9340001026142' },
        });
        expect(validCheck.isError).toBeFalsy();
        expect(validCheck.structuredContent).toEqual({
          is_valid_format: true,
          is_valid_check_digit: true,
          error_reason: null,
        });

        // Offline tool 2: normalize_company_name
        const normRes = await client.callTool({
          name: 'normalize_company_name',
          arguments: { raw_name: '（株）髙橋商事' },
        });
        expect(normRes.isError).toBeFalsy();
        expect(normRes.structuredContent).toEqual({
          normalized_name: '株式会社高橋商事',
          legal_type: '株式会社',
          search_query_optimized: '高橋商事',
        });

        // Online tool without NTA_APPLICATION_ID returns actionable DATA_UNAVAILABLE
        const secretNumber = '9340001026142';
        const unconfLookup = await client.callTool({
          name: 'lookup_corporate_by_number',
          arguments: { corporate_number: secretNumber },
        });
        expect(unconfLookup.isError).toBe(true);
        const errText = JSON.stringify(unconfLookup.content);
        expect(errText).toContain('[DATA_UNAVAILABLE]');
        expect(errText).toContain('NTA_APPLICATION_ID');
        expect(errText).toContain('https://houjin.mcp.sugu-kuru.co.jp/mcp');

        // Non-corporate JCT T-number in unconfigured mode directs to DATA_SOURCE=db / Hosted Edition (not NTA_APPLICATION_ID)
        const nonCorpInvoice = await client.callTool({
          name: 'verify_counterparty',
          arguments: { registration_number: 'T1000000000001' },
        });
        expect(nonCorpInvoice.isError).toBe(true);
        const nonCorpText = JSON.stringify(nonCorpInvoice.content);
        expect(nonCorpText).toContain('[DATA_UNAVAILABLE]');
        expect(nonCorpText).toContain('DATA_SOURCE=db');
        expect(nonCorpText).not.toContain('NTA_APPLICATION_ID');

        const allStderr = stderrChunks.join('');
        expect(allStderr).toContain('stdio connected');
        expect(allStderr).not.toContain(secretNumber);
        expect(allStderr).not.toContain('髙橋商事');
      } finally {
        await client.close();
      }
    }, 15000);

    it('connects via MCP_TRANSPORT=stdio environment variable without --stdio CLI flag', async () => {
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (v !== undefined) env[k] = v;
      }
      env['MCP_TRANSPORT'] = 'stdio';
      delete env['NTA_APPLICATION_ID'];
      delete env['DATABASE_URL'];
      delete env['DATA_SOURCE'];

      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [serverScript],
        env,
        stderr: 'pipe',
      });
      const client = new Client(
        { name: 'stdio-env-tester', version: '1.0.0' },
        { capabilities: {} },
      );

      try {
        await client.connect(transport);
        const tools = await client.listTools();
        expect(tools.tools).toHaveLength(7);
      } finally {
        await client.close();
      }
    }, 15000);

    it('exits cleanly on stdin EOF without hanging when DATA_SOURCE=db has an open pg.Pool socket', async () => {
      const openSockets = new Set<net.Socket>();
      const mockPg = net.createServer((socket) => {
        openSockets.add(socket);
        socket.on('error', () => {
          openSockets.delete(socket);
        });
        socket.on('close', () => openSockets.delete(socket));
      });
      await new Promise<void>((resolveListen) => mockPg.listen(0, '127.0.0.1', resolveListen));
      const { port } = mockPg.address() as AddressInfo;

      const child = spawn(process.execPath, [serverScript, '--stdio'], {
        env: {
          ...process.env,
          DATA_SOURCE: 'db',
          DATABASE_URL: `postgresql://user:pass@127.0.0.1:${port}/dummy`,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      try {
        const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
          const timer = setTimeout(() => {
            rejectExit(new Error('STDIO process hung after stdin EOF with active pg.Pool socket'));
          }, 4000);

          child.on('exit', (code) => {
            clearTimeout(timer);
            resolveExit(code);
          });

          let initialized = false;
          child.stdout.on('data', (chunk: Buffer | string) => {
            if (initialized) return;
            for (const line of String(chunk).trim().split('\n')) {
              if (!line) continue;
              const msg = JSON.parse(line) as { id?: number };
              if (msg.id === 1) {
                initialized = true;
                child.stdin.write(
                  `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
                );
                // Trigger pg.Pool TCP socket open, then immediately close stdin (EOF)
                child.stdin.write(
                  `${JSON.stringify({
                    jsonrpc: '2.0',
                    id: 2,
                    method: 'tools/call',
                    params: {
                      name: 'lookup_corporate_by_number',
                      arguments: { corporate_number: '9340001026142' },
                    },
                  })}\n`,
                );
                setTimeout(() => {
                  child.stdin.end();
                }, 150);
              }
            }
          });

          child.stdin.write(
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'initialize',
              params: {
                protocolVersion: '2025-11-25',
                capabilities: {},
                clientInfo: { name: 'eof-db-pool-tester', version: '1.0.0' },
              },
            })}\n`,
          );
        });

        expect(exitCode).toBe(0);
      } finally {
        if (!child.killed && child.exitCode === null) {
          child.kill();
        }
        for (const s of openSockets) {
          s.destroy();
        }
        await new Promise<void>((resolveClose) => mockPg.close(() => resolveClose()));
      }
    }, 15000);
  });
});
