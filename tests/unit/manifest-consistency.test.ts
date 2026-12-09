import { describe, it, expect } from 'vitest';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { VERSION, SERVER_NAME } from '../../src/version.js';
import {
  INLINE_SERVER_ICON_DATA_URI,
  MCP_SERVER_ID,
  PRODUCT_NAME_EN,
  PRODUCT_WEBSITE_URL,
  PUBLIC_BASE_URL,
  REPOSITORY_URL,
  RUNTIME_SERVER_ICONS,
  SERVER_ICONS,
  SERVER_ICON_URL,
  SUPPORT_EMAIL,
} from '../../src/config/product.js';
import { buildServerCard, buildAiCatalog, buildGlamaVerification } from '../../src/server.js';

function readJson<T = Record<string, unknown>>(relativePath: string): T {
  const fullPath = resolve(process.cwd(), relativePath);
  return JSON.parse(readFileSync(fullPath, 'utf8')) as T;
}

describe('Manifest & Metadata Consistency', () => {
  const pkg = readJson<{
    name: string;
    mcpName: string;
    version: string;
    files: string[];
  }>('package.json');
  const serverJson = readJson<{
    $schema: string;
    name: string;
    title: string;
    version: string;
    websiteUrl: string;
    icons: Array<{ src: string; mimeType?: string; sizes?: string[] }>;
    repository: { url: string };
    remotes: Array<{ type: string; url: string }>;
    packages: Array<{
      identifier: string;
      version: string;
      transport: { type: string; url?: string };
      packageArguments?: Array<{ type: string; value?: string }>;
      environmentVariables: Array<{ name: string; description: string }>;
    }>;
  }>('server.json');
  const serverCardFile = readJson<Record<string, unknown>>('.well-known/mcp.json');
  const pluginJson = readJson<Record<string, unknown>>('plugin.json');
  const cursorPluginJson = readJson<Record<string, unknown>>('.cursor-plugin/plugin.json');
  const mcpJson = readJson<{ mcpServers: Record<string, { type?: string; url: string }> }>(
    'mcp.json',
  );
  const dotMcpJson = readJson<{ mcpServers: Record<string, { type?: string; url: string }> }>(
    '.mcp.json',
  );
  const cursorMcpJson = readJson<{ mcpServers: Record<string, { type?: string; url: string }> }>(
    '.cursor/mcp.json',
  );
  const agyMcpConfig = readJson<{
    mcpServers: Record<
      string,
      { url?: string; serverUrl?: string; tools?: Record<string, unknown> }
    >;
  }>('mcp_config.json');
  const claudeMarketplace = readJson<{
    $schema?: string;
    name: string;
    version: string;
    description: string;
    owner: { name: string; email?: string; url?: string };
    plugins: Array<Record<string, unknown>>;
  }>('.claude-plugin/marketplace.json');
  const claudeBundleManifest = readJson<Record<string, unknown>>(
    'plugins/houjin-bangou/.claude-plugin/plugin.json',
  );
  const claudeBundleMcp = readJson<{
    mcpServers: Record<string, { type?: string; url: string }>;
  }>('plugins/houjin-bangou/.mcp.json');
  const geminiExtension = readJson<{
    name: string;
    version: string;
    description: string;
    contextFileName: string;
    mcpServers: Record<string, { httpUrl: string }>;
  }>('gemini-extension.json');
  const glamaJson = readJson<{
    $schema: string;
    maintainers: string[];
  }>('glama.json');

  it('keeps semantic version synchronized across all manifests and src/version.ts', () => {
    expect(pkg.version).toBe(VERSION);
    expect(serverJson.version).toBe(VERSION);
    for (const p of serverJson.packages) {
      expect(p.version).toBe(VERSION);
    }
    expect(serverCardFile.version).toBe(VERSION);
    expect(pluginJson.version).toBe(VERSION);
    expect(cursorPluginJson.version).toBe(VERSION);
    expect(claudeMarketplace.version).toBe(VERSION);
    expect(claudeBundleManifest['version']).toBe(VERSION);
    expect(geminiExtension.version).toBe(VERSION);
  });

  it('validates Official MCP Registry server.json schema (2025-12-11), identifiers, and env vars', () => {
    expect(serverJson.$schema).toBe(
      'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
    );
    expect(serverJson.name).toBe(MCP_SERVER_ID);
    expect(pkg.mcpName).toBe(MCP_SERVER_ID);
    expect(serverJson.title).toBe(PRODUCT_NAME_EN);
    expect(serverJson.websiteUrl).toBe(PRODUCT_WEBSITE_URL);
    expect(serverJson.repository.url).toBe(REPOSITORY_URL);
    expect(serverJson.remotes[0]?.url).toBe(`${PUBLIC_BASE_URL}/mcp`);
    expect(serverJson.packages[0]?.identifier).toBe(SERVER_NAME);
    expect(pkg.name).toBe(SERVER_NAME);

    const envVars = serverJson.packages[0]?.environmentVariables ?? [];
    const envNames = envVars.map((e) => e.name);
    expect(envNames).toContain('DATA_SOURCE');
    expect(envNames).toContain('NTA_APPLICATION_ID');
    expect(envNames).toContain('DATABASE_URL');

    const envDescriptions = JSON.stringify(envVars);
    expect(envDescriptions).not.toContain('nta_api');
    expect(envDescriptions).toContain('web-api');

    expect(serverJson.icons).toEqual(SERVER_ICONS);
    expect(serverJson.icons[0]?.src).toBe(SERVER_ICON_URL);
    expect(pkg.files).toContain('drizzle/*.sql');
    expect(pkg.files).toContain('drizzle/meta/_journal.json');
  });

  it('ensures .well-known/mcp.json matches buildServerCard() and SEP-2127 fields + AI Catalog', () => {
    const builtCard = buildServerCard();
    expect(serverCardFile).toEqual(builtCard);
    expect(serverCardFile.$schema).toBe(
      'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
    );
    expect(serverCardFile.name).toBe(MCP_SERVER_ID);
    expect(serverCardFile.title).toBe(PRODUCT_NAME_EN);
    expect(serverCardFile.websiteUrl).toBe(PRODUCT_WEBSITE_URL);
    expect(serverCardFile.icons).toEqual(SERVER_ICONS);

    const maintainer = serverCardFile.maintainer as { email: string };
    expect(maintainer.email).toBe(SUPPORT_EMAIL);

    const catalog = buildAiCatalog() as {
      entries: Array<{ type: string; name: string; url: string }>;
    };
    expect(catalog.entries).toHaveLength(1);
    expect(catalog.entries[0]?.type).toBe('application/mcp-server-card+json');
    expect(catalog.entries[0]?.name).toBe(MCP_SERVER_ID);
    expect(catalog.entries[0]?.url).toBe(`${PUBLIC_BASE_URL}/.well-known/mcp.json`);
  });

  it('ensures Google Antigravity plugin.json and mcp_config.json use canonical supported keys', () => {
    const allowedTopLevelKeys = new Set([
      'name',
      'displayName',
      'version',
      'description',
      'logo',
      'suggestedPrompts',
      'author',
      'homepage',
      'repository',
      'disabled',
    ]);
    for (const key of Object.keys(pluginJson)) {
      expect(allowedTopLevelKeys.has(key)).toBe(true);
    }
    const author = pluginJson.author as Record<string, unknown>;
    expect(author.email).toBeUndefined();
    expect(String(pluginJson.description ?? '')).not.toContain('公式');

    const suggestedPrompts = pluginJson.suggestedPrompts as string[];
    expect(Array.isArray(suggestedPrompts)).toBe(true);
    expect(suggestedPrompts.length).toBeGreaterThanOrEqual(1);
    expect(suggestedPrompts.length).toBeLessThanOrEqual(3);

    const rulesDirFiles = readdirSync(resolve(process.cwd(), 'rules')).sort();
    expect(rulesDirFiles).toEqual(['AGENTS.md']);

    const agyEntry = agyMcpConfig.mcpServers['houjin-bangou'];
    expect(agyEntry?.url).toBe(`${PUBLIC_BASE_URL}/mcp`);
    expect(agyEntry?.serverUrl).toBeUndefined();
    expect(Object.keys(agyEntry?.tools ?? {}).sort()).toEqual([
      'enrich_corporate_batch',
      'lookup_corporate_by_number',
      'lookup_invoice_issuer',
      'normalize_company_name',
      'search_corporate_by_name',
      'validate_corporate_number',
      'verify_counterparty',
    ]);
  });

  it('ensures Claude Code (.mcp.json -> http) and Cursor (mcp.json / .cursor/mcp.json -> streamable-http) point to the hosted /mcp endpoint', () => {
    const expectedUrl = `${PUBLIC_BASE_URL}/mcp`;
    expect(mcpJson.mcpServers['houjin-bangou']?.url).toBe(expectedUrl);
    expect(mcpJson.mcpServers['houjin-bangou']?.type).toBe('streamable-http');
    expect(dotMcpJson.mcpServers['houjin-bangou']?.url).toBe(expectedUrl);
    expect(dotMcpJson.mcpServers['houjin-bangou']?.type).toBe('http');
    expect(cursorMcpJson.mcpServers['houjin-bangou']?.url).toBe(expectedUrl);
    expect(cursorMcpJson.mcpServers['houjin-bangou']?.type).toBe('streamable-http');
  });

  it('provides bilingual JA+EN discovery metadata within registry limits and without official-agency claims', () => {
    const serverDesc = String((serverJson as Record<string, unknown>).description ?? '');
    expect(serverDesc.length).toBeGreaterThan(0);
    expect(serverDesc.length).toBeLessThanOrEqual(100);
    expect(serverDesc).toContain('Japan');
    expect(serverDesc).toContain('KYB');
    expect(serverDesc).toContain('法人番号');
    expect(serverDesc).toContain('インボイス');

    for (const desc of [
      serverDesc,
      String(serverCardFile.description ?? ''),
      String(pluginJson.description ?? ''),
      String(cursorPluginJson.description ?? ''),
      String((pkg as Record<string, unknown>).description ?? ''),
    ]) {
      expect(desc).toContain('法人番号');
      expect(desc).toContain('インボイス');
      expect(desc).toContain('KYB');
      expect(desc).not.toContain('公式');
    }
  });

  it('validates server.json against Official MCP Registry 2025-12-11 JSON Schema (both streamable-http and stdio packages)', () => {
    const schema = readJson<Record<string, unknown>>(
      'tests/fixtures/mcp-registry-server-2025-12-11.schema.json',
    );
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    const valid = validate(serverJson);
    expect(validate.errors).toBeNull();
    expect(valid).toBe(true);

    const transports = serverJson.packages.map((p) => p.transport.type);
    expect(transports).toEqual(['streamable-http', 'stdio']);

    const stdioPkg = serverJson.packages[1];
    expect(stdioPkg?.packageArguments).toEqual([{ type: 'positional', value: '--stdio' }]);
  });

  it('validates Claude Code Marketplace & Anthropic Directory Plugin Bundle pre-submission rules with zero Blocks/Holds/Warnings', () => {
    // 1. Marketplace rules (code.claude.com/docs/en/plugins/marketplace-reference.md)
    const reservedMarketplaceNames = new Set([
      'claude-code-marketplace',
      'claude-code-plugins',
      'claude-plugins-official',
      'anthropic-marketplace',
      'anthropic-plugins',
      'agent-skills',
      'anthropic-agent-skills',
      'claude-community',
      'claude-plugins-community',
      'anthropic-plugin-directory',
      'claude-plugin-directory',
      'inline',
      'builtin',
      'skills-dir',
      'synced',
      'claude-plugin-test',
      'org',
      'org-provisioned',
      'unknown',
    ]);
    expect(reservedMarketplaceNames.has(claudeMarketplace.name)).toBe(false);
    expect(claudeMarketplace.name).toMatch(/^[a-z0-9][a-z0-9._-]{0,127}$/);
    expect(claudeMarketplace.name.startsWith('claudeai-')).toBe(false);
    expect(claudeMarketplace.description.length).toBeGreaterThan(20);
    expect(claudeMarketplace.owner.name).toBe('SUGUKURU CO., LTD.');
    expect(claudeMarketplace.plugins).toHaveLength(1);

    const entry = claudeMarketplace.plugins[0] ?? {};
    const allowedMarketplaceEntryKeys = new Set([
      'name',
      'displayName',
      'source',
      'description',
      'category',
      'tags',
    ]);
    for (const k of Object.keys(entry)) {
      expect(allowedMarketplaceEntryKeys.has(k)).toBe(true);
    }
    // Omit version on entry when plugin.json declares version (avoids claude plugin validate warning)
    expect(entry['version']).toBeUndefined();
    expect(entry['name']).toBe(claudeBundleManifest['name']);
    expect(entry['source']).toBe('./plugins/houjin-bangou');

    // 2. Plugin bundle manifest rules (claude.com/docs/plugins/pre-submission-checklist.md)
    // Note: Community (non-Verified) organizations on claude.ai/directory/manage reject "network" (LOCAL_CODE_UNKNOWN_KEY)
    // and treat documentationUrl/supportUrl/privacyPolicyUrl/termsOfServiceUrl/icon as unrecognized keys, while auto-detecting
    // .claude-plugin/icon.png and extracting Privacy Policy URL from README.md.
    const allowedClaudePluginKeys = new Set([
      'name',
      'displayName',
      'version',
      'description',
      'author',
      'homepage',
      'repository',
      'license',
      'keywords',
    ]);
    for (const k of Object.keys(claudeBundleManifest)) {
      expect(allowedClaudePluginKeys.has(k)).toBe(true);
    }

    const bundleName = String(claudeBundleManifest['name'] ?? '');
    expect(bundleName).toBe('houjin-bangou');
    expect(bundleName).toMatch(/^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/);

    // Single writing system requirement (Latin/ASCII only — mixed CJK+Latin in displayName/author.name BLOCKS in portal!)
    const bundleDisplayName = String(claudeBundleManifest['displayName'] ?? '');
    const bundleAuthor = claudeBundleManifest['author'] as {
      name: string;
      email?: string;
      url?: string;
    };
    expect(bundleDisplayName).toBe(PRODUCT_NAME_EN);
    expect(bundleDisplayName).toMatch(/^[\x20-\x7E]+$/);
    expect(bundleAuthor.name).toBe('SUGUKURU CO., LTD.');
    expect(bundleAuthor.name).toMatch(/^[\x20-\x7E]+$/);
    expect(String(claudeBundleManifest['description'] ?? '')).not.toContain('公式');

    for (const urlKey of ['homepage', 'repository']) {
      const val = String(claudeBundleManifest[urlKey] ?? '');
      expect(val.startsWith('https://')).toBe(true);
      expect(() => new URL(val)).not.toThrow();
    }

    // Bundled icon exists at canonical .claude-plugin/icon.png (plus ./assets/logo.png for README) and is valid PNG
    const pluginDir = resolve(process.cwd(), 'plugins/houjin-bangou');
    for (const iconRel of ['.claude-plugin/icon.png', './assets/logo.png']) {
      const iconBuf = readFileSync(resolve(pluginDir, iconRel));
      expect(iconBuf.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
    }

    // 3. Bundled .mcp.json matches hosted endpoint (pairs with MCP Connector listing)
    expect(claudeBundleMcp.mcpServers['houjin-bangou']).toEqual({
      type: 'http',
      url: `${PUBLIC_BASE_URL}/mcp`,
    });

    // 4. Recursive plugin folder scan checks (<= 512 files, non-images < 256 KiB, no symlinks/lockfiles/system files)
    const walkFiles = (dir: string): string[] => {
      const acc: string[] = [];
      for (const dirent of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, dirent.name);
        expect(lstatSync(full).isSymbolicLink()).toBe(false);
        expect(['.DS_Store', 'Thumbs.db', 'desktop.ini', '__MACOSX']).not.toContain(dirent.name);
        expect([
          'package.json',
          'package-lock.json',
          'pnpm-lock.yaml',
          'bun.lock',
          'bun.lockb',
          '.npmrc',
          'CLAUDE.md',
        ]).not.toContain(dirent.name);
        if (dirent.isDirectory()) {
          acc.push(...walkFiles(full));
        } else {
          acc.push(full);
        }
      }
      return acc;
    };

    const allPluginFiles = walkFiles(pluginDir);
    expect(allPluginFiles.length).toBeLessThanOrEqual(512);
    for (const f of allPluginFiles) {
      if (!f.endsWith('.png') && !f.endsWith('.svg')) {
        expect(statSync(f).size).toBeLessThan(256 * 1024);
      }
    }

    // 5. README (>= 40 non-code words, no unpinned npx, no image paths in backticks/code blocks) & LICENSE
    expect(existsSync(resolve(pluginDir, 'LICENSE'))).toBe(true);
    const pluginReadme = readFileSync(resolve(pluginDir, 'README.md'), 'utf8');
    const withoutCodeBlocks = pluginReadme.replace(/```[\s\S]*?```/g, ' ');
    const wordCount = withoutCodeBlocks
      .replace(/[#*_\-[\]()`]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    expect(wordCount).toBeGreaterThanOrEqual(40);
    expect(pluginReadme).not.toMatch(/\b(npx|bunx|uvx)\b/);
    expect(pluginReadme).not.toMatch(/`[^`]*\.(png|svg|jpg|jpeg|gif|webp)`/i);
    expect(pluginReadme).toContain(
      '/plugin install houjin-bangou --marketplace SUGUKURU-CO-LTD/mcp-houjin-bangou',
    );

    // 6. Skills & Agents YAML frontmatter and compliance checks
    const skillDirs = readdirSync(resolve(pluginDir, 'skills')).sort();
    expect(skillDirs).toEqual([
      'check-invoice',
      'enrich-companies',
      'lookup-japan-corporate',
      'verify-counterparty',
    ]);
    for (const sDir of skillDirs) {
      const skillContent = readFileSync(resolve(pluginDir, 'skills', sDir, 'SKILL.md'), 'utf8');
      const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(skillContent);
      expect(fmMatch).not.toBeNull();
      const fm = fmMatch?.[1] ?? '';
      expect(fm).toContain(`name: ${sDir}`);
      expect(fm).toMatch(/^description:\s+\S+/m);
      expect(fm).toMatch(/^argument-hint:\s+"\S+/m);
      for (const banned of ['国税庁公式', '公的証明', '公定証明', '商業登記簿']) {
        expect(skillContent).not.toContain(banned);
      }
    }

    const agentContent = readFileSync(resolve(pluginDir, 'agents/kyb-auditor.md'), 'utf8');
    expect(agentContent).toMatch(/^---\r?\nname: kyb-auditor\r?\ndescription:\s+"/);
    expect(agentContent).toMatch(/^disallowedTools:\s*Write,\s*Edit,\s*NotebookEdit,\s*Bash\s*$/m);
  });

  it('validates Claude MCP Apps inline icon, Gemini CLI extension, and Glama ownership manifest', () => {
    expect(INLINE_SERVER_ICON_DATA_URI.startsWith('data:image/png;base64,')).toBe(true);
    const b64 = INLINE_SERVER_ICON_DATA_URI.slice('data:image/png;base64,'.length);
    const pngBytes = Buffer.from(b64, 'base64');
    expect(pngBytes.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect(pngBytes.length).toBeLessThan(10 * 1024);
    expect(RUNTIME_SERVER_ICONS[0]?.src).toBe(INLINE_SERVER_ICON_DATA_URI);
    expect(RUNTIME_SERVER_ICONS[1]?.src).toBe(SERVER_ICON_URL);
    expect(JSON.stringify(RUNTIME_SERVER_ICONS).length).toBeLessThan(16_000);

    expect(geminiExtension.name).toBe('houjin-bangou');
    expect(existsSync(resolve(process.cwd(), geminiExtension.contextFileName))).toBe(true);
    expect(geminiExtension.mcpServers['houjin-bangou']?.httpUrl).toBe(`${PUBLIC_BASE_URL}/mcp`);

    expect(glamaJson).toEqual(buildGlamaVerification());
    expect(buildGlamaVerification('tok_123')).toEqual({
      ...glamaJson,
      challengeToken: 'tok_123',
    });

    const tfvarsExample = readFileSync(
      resolve(process.cwd(), 'infra/terraform/terraform.tfvars.example'),
      'utf8',
    );
    expect(tfvarsExample).toContain('https://*.claudemcpcontent.com');
    expect(tfvarsExample).toMatch(/^min_instances\s*=\s*1\b/m);

    const envExample = readFileSync(resolve(process.cwd(), '.env.example'), 'utf8');
    expect(envExample).toContain('https://*.claudemcpcontent.com');

    const smitheryYaml = readFileSync(resolve(process.cwd(), 'smithery.yaml'), 'utf8');
    expect(smitheryYaml).toContain('type: stdio');
    expect(smitheryYaml).toContain('required: []');
    expect(smitheryYaml).toContain("args: ['dist/server.js', '--stdio']");
  });
});
