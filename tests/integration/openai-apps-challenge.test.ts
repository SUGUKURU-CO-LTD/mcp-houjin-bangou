import { describe, it, expect } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { createApp } from '../../src/server.js';

const silentLogger = pino({ level: 'silent' });

async function startTestServer(options: Parameters<typeof createApp>[0]): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = createApp({ ...options, logger: silentLogger });
  const server: Server = await new Promise((resolveServer) => {
    const s = app.listen(0, '127.0.0.1', () => resolveServer(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      }),
  };
}

describe('GET /.well-known/openai-apps-challenge (Linear SLA2-329)', () => {
  it('OPENAI_APPS_CHALLENGE_TOKEN が設定されている場合、200 text/plain で完全一致の値を返す', async () => {
    const token = 'openai-apps-challenge-token-secret-value-12345';
    const { baseUrl, close } = await startTestServer({
      openaiAppsChallengeToken: token,
      allowedOrigins: 'https://chatgpt.com',
    });

    try {
      const res = await fetch(`${baseUrl}/.well-known/openai-apps-challenge`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toMatch(/^text\/plain/);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
      const text = await res.text();
      expect(text).toBe(token);
    } finally {
      await close();
    }
  });

  it('OPENAI_APPS_CHALLENGE_TOKEN に前後空白や改行が含まれていても trim して返す', async () => {
    const { baseUrl, close } = await startTestServer({
      openaiAppsChallengeToken: '  challenge-token-trimmed\n',
    });

    try {
      const res = await fetch(`${baseUrl}/.well-known/openai-apps-challenge`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('challenge-token-trimmed');
    } finally {
      await close();
    }
  });

  it('Origin ヘッダーが未許可ドメインであっても Origin 検証の対象外となり 200 で返す', async () => {
    const token = 'challenge-token-with-unauthorized-origin';
    const { baseUrl, close } = await startTestServer({
      openaiAppsChallengeToken: token,
      allowedOrigins: 'https://chatgpt.com',
    });

    try {
      const res = await fetch(`${baseUrl}/.well-known/openai-apps-challenge`, {
        headers: {
          Origin: 'https://unauthorized.evil.example.com',
        },
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toBe(token);
    } finally {
      await close();
    }
  });

  it('OPENAI_APPS_CHALLENGE_TOKEN が未設定（空文字）の場合、404 を返す', async () => {
    const { baseUrl, close } = await startTestServer({
      openaiAppsChallengeToken: '',
    });

    try {
      const res = await fetch(`${baseUrl}/.well-known/openai-apps-challenge`);
      expect(res.status).toBe(404);
    } finally {
      await close();
    }
  });

  it('OPENAI_APPS_CHALLENGE_TOKEN が空白のみの場合も 404 を返す', async () => {
    const { baseUrl, close } = await startTestServer({
      openaiAppsChallengeToken: '   ',
    });

    try {
      const res = await fetch(`${baseUrl}/.well-known/openai-apps-challenge`);
      expect(res.status).toBe(404);
    } finally {
      await close();
    }
  });

  it('OPTIONS /.well-known/openai-apps-challenge が CORS プリフライトに 204 + Access-Control-Allow-Origin: * を返す', async () => {
    const { baseUrl, close } = await startTestServer({
      openaiAppsChallengeToken: 'challenge-token-cors-preflight',
      allowedOrigins: 'https://chatgpt.com',
    });

    try {
      const res = await fetch(`${baseUrl}/.well-known/openai-apps-challenge`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://platform.openai.com',
          'Access-Control-Request-Method': 'GET',
        },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      const allowMethods = res.headers.get('access-control-allow-methods') ?? '';
      expect(allowMethods).toContain('GET');
      expect(allowMethods).toContain('HEAD');
      expect(allowMethods).toContain('OPTIONS');
    } finally {
      await close();
    }
  });
});
