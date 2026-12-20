export type MicrositeSourceFormat = 'html' | 'react' | 'markdown';

export const RESERVED_SUBDOMAINS = new Set<string>([
  'admin',
  'api',
  'www',
  'app',
  'mail',
  'smtp',
  'imap',
  'pop',
  'ftp',
  'cdn',
  'auth',
  'pay',
  'billing',
  'kiosk',
  'locker',
  'lockers',
  'member',
  'members',
  'portal',
  'static',
  'assets',
  'db',
  'vbt',
  'mitrixo',
  'ns1',
  'ns2',
  'dns',
  'status',
  'blog',
  'shop',
  'store',
  'staging',
  'dev',
  'test',
  'crm',
  'ops',
  'gym',
]);

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/;

export function normalizeSlug(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function validateSubdomainSlug(raw: string): {
  valid: boolean;
  slug: string;
  reason?: string;
} {
  const slug = String(raw || '').trim().toLowerCase();
  if (!slug) {
    return { valid: false, slug, reason: 'Subdomain slug is required.' };
  }
  if (!SLUG_REGEX.test(slug)) {
    return {
      valid: false,
      slug,
      reason: 'Use 2–48 lowercase letters, numbers, or hyphens (start and end with letter/number).',
    };
  }
  if (RESERVED_SUBDOMAINS.has(slug)) {
    return {
      valid: false,
      slug,
      reason: `"${slug}" is reserved for core INZAN infrastructure.`,
    };
  }
  return { valid: true, slug };
}

export function detectSourceFormat(content: string, filename = ''): MicrositeSourceFormat {
  const ext = filename.trim().toLowerCase().split('.').pop() || '';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'jsx' || ext === 'tsx') return 'react';
  if (ext === 'md' || ext === 'markdown' || ext === 'txt') return 'markdown';

  const trimmed = String(content || '').trim();
  if (
    /^<!doctype\s+html/i.test(trimmed) ||
    /^<html[\s>]/i.test(trimmed) ||
    (/<(div|section|main|header|body|style|script)\b/i.test(trimmed) && !/import\s+React\b|from\s+['"]react['"]/.test(trimmed))
  ) {
    return 'html';
  }

  if (
    /from\s+['"]react['"]/.test(trimmed) ||
    /from\s+['"]lucide-react['"]/.test(trimmed) ||
    /from\s+['"]recharts['"]/.test(trimmed) ||
    /export\s+default\s+(function|const|class)\b/.test(trimmed) ||
    /\buseState\s*\(|\buseEffect\s*\(|\buseMemo\s*\(/.test(trimmed)
  ) {
    return 'react';
  }

  return 'markdown';
}

export function validateRedirectUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl?: string;
  isClaudeArtifact?: boolean;
  reason?: string;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Paste a destination URL starting with https://.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid URL format. Include https:// at the beginning.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Destination URL must start with https://.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isClaudeArtifact =
    (host === 'claude.ai' && (parsed.pathname.startsWith('/artifact') || parsed.pathname.startsWith('/public/artifacts'))) ||
    host === 'claude.site' ||
    host.endsWith('.claudeusercontent.com');

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    isClaudeArtifact,
  };
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHref(href: string): string {
  const raw = String(href || '').trim();
  if (/^(https?:|mailto:|tel:|#|\/)/i.test(raw)) {
    return escapeHtml(raw);
  }
  return '#';
}

function formatInlineMarkdown(raw: string): string {
  const codeTokens: string[] = [];
  let text = String(raw || '').replace(/`([^`]+)`/g, (_m, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE_${idx}\u0000`;
  });

  text = escapeHtml(text);

  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, url) => {
    const safeUrl = sanitizeHref(url);
    const isExternal = /^https?:/i.test(url.trim());
    const attrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${safeUrl}"${attrs}>${label}</a>`;
  });
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  text = text.replace(/_([^_]+)_/g, '<em>$1</em>');
  text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  text = text.replace(/\u0000CODE_(\d+)\u0000/g, (_m, idxStr) => codeTokens[Number(idxStr)] || '');
  return text;
}

function slugifyHeading(text: string, usedIds: Set<string>): string {
  const base =
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 48) || 'section';
  let candidate = base;
  let n = 2;
  while (usedIds.has(candidate)) {
    candidate = `${base}-${n++}`;
  }
  usedIds.add(candidate);
  return candidate;
}

function renderMarkdownBody(markdown: string): {
  html: string;
  toc: Array<{ id: string; level: number; text: string }>;
} {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const toc: Array<{ id: string; level: number; text: string }> = [];
  const usedIds = new Set<string>();

  let i = 0;
  let inList: 'ul' | 'ol' | null = null;
  const closeList = () => {
    if (inList) {
      out.push(`</${inList}>`);
      inList = null;
    }
  };

  while (i < lines.length) {
    const line = lines[i] ?? '';

    // Fenced code blocks
    const fenceMatch = /^```([a-zA-Z0-9_-]*)\s*$/.exec(line);
    if (fenceMatch) {
      closeList();
      const lang = fenceMatch[1] || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? '')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      out.push(
        `<pre><code data-lang="${escapeHtml(lang)}">${escapeHtml(codeLines.join('\n'))}</code></pre>`
      );
      i += 1;
      continue;
    }

    // Blank line
    if (!line.trim()) {
      closeList();
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
      closeList();
      out.push('<hr />');
      i += 1;
      continue;
    }

    // Headings (# to ####)
    const hMatch = /^(#{1,4})\s+(.+?)\s*#*$/.exec(line);
    if (hMatch) {
      closeList();
      const level = (hMatch[1] ?? '#').length;
      const rawText = (hMatch[2] ?? '').trim();
      const id = slugifyHeading(rawText, usedIds);
      if (level <= 3) {
        toc.push({ id, level, text: rawText });
      }
      out.push(`<h${level} id="${id}">${formatInlineMarkdown(rawText)}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      closeList();
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i] ?? '')) {
        quoteLines.push((lines[i] ?? '').replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${quoteLines.map((q) => formatInlineMarkdown(q)).join('<br />')}</blockquote>`);
      continue;
    }

    // Markdown table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-*:?\s*\|?\s*$/.test(lines[i + 1] ?? '')
    ) {
      closeList();
      const splitRow = (rowLine: string) =>
        rowLine
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = splitRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim()) {
        bodyRows.push(splitRow(lines[i] ?? ''));
        i += 1;
      }
      out.push(
        `<div class="table-wrap"><table><thead><tr>${headers
          .map((h) => `<th>${formatInlineMarkdown(h)}</th>`)
          .join('')}</tr></thead><tbody>${bodyRows
          .map(
            (r) =>
              `<tr>${headers
                .map((_h, idx) => `<td>${formatInlineMarkdown(r[idx] || '')}</td>`)
                .join('')}</tr>`
          )
          .join('')}</tbody></table></div>`
      );
      continue;
    }

    // Unordered list
    const ulMatch = /^\s*[-*+]\s+(.+)$/.exec(line);
    if (ulMatch) {
      if (inList !== 'ul') {
        closeList();
        inList = 'ul';
        out.push('<ul>');
      }
      out.push(`<li>${formatInlineMarkdown(ulMatch[1] ?? '')}</li>`);
      i += 1;
      continue;
    }

    // Ordered list
    const olMatch = /^\s*\d+\.\s+(.+)$/.exec(line);
    if (olMatch) {
      if (inList !== 'ol') {
        closeList();
        inList = 'ol';
        out.push('<ol>');
      }
      out.push(`<li>${formatInlineMarkdown(olMatch[1] ?? '')}</li>`);
      i += 1;
      continue;
    }

    // Paragraph (gather consecutive prose lines)
    closeList();
    const paraLines: string[] = [line.trim()];
    i += 1;
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() &&
      !/^(#{1,4}\s+|```|\s*[-*+]\s+|\s*\d+\.\s+|\s*>\s?|\s*(?:---|\*\*\*|___)\s*$)/.test(lines[i] ?? '')
    ) {
      paraLines.push((lines[i] ?? '').trim());
      i += 1;
    }
    out.push(`<p>${formatInlineMarkdown(paraLines.join(' '))}</p>`);
  }

  closeList();
  return { html: out.join('\n'), toc };
}

function compileMarkdownHandbookHtml(title: string, markdown: string): string {
  const { html: bodyHtml, toc } = renderMarkdownBody(markdown);
  const safeTitle = escapeHtml(title || 'INZAN Athletics Guide');
  const tocHtml =
    toc.length > 0
      ? toc
          .map(
            (item) =>
              `<a class="toc-link lvl-${item.level}" href="#${item.id}">${escapeHtml(item.text)}</a>`
          )
          .join('\n')
      : '<span class="toc-empty">No headings detected</span>';

  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeTitle} — INZAN Athletics</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Michroma&family=Mulish:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg:#0a0a0a; --surface:#121212; --surface-2:#1a1a1a; --border:#262626;
      --text:#f5f5f5; --muted:#a3a3a3; --gold:#d4af37; --emerald:#10b981;
    }
    html[data-theme="light"] {
      --bg:#fafafa; --surface:#ffffff; --surface-2:#f4f4f5; --border:#e4e4e7;
      --text:#18181b; --muted:#52525b; --gold:#9a7b1c; --emerald:#047857;
    }
    *{box-sizing:border-box}
    body{margin:0;background:var(--bg);color:var(--text);font-family:'Mulish',system-ui,sans-serif;line-height:1.7}
    .topbar{position:sticky;top:0;z-index:30;background:color-mix(in srgb,var(--surface) 90%,transparent);backdrop-filter:blur(12px);border-bottom:1px solid var(--border);padding:12px 24px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
    .brand{display:flex;align-items:center;gap:10px}
    .brand-tag{font-family:'Michroma',sans-serif;font-size:11px;letter-spacing:0.22em;color:var(--gold);text-transform:uppercase}
    .brand-title{font-family:'Michroma',sans-serif;font-size:15px}
    .controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .search{padding:8px 12px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);font-size:13px;min-width:210px}
    .btn{padding:8px 12px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);color:var(--text);font-size:12px;font-weight:700;cursor:pointer}
    .btn:hover{border-color:var(--gold)}
    .layout{max-width:1240px;margin:0 auto;display:grid;grid-template-columns:270px minmax(0,1fr);gap:28px;padding:28px 24px 64px}
    @media(max-width:900px){.layout{grid-template-columns:1fr}.sidebar{position:static;max-height:none}}
    .sidebar{position:sticky;top:74px;align-self:start;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:18px;max-height:calc(100vh - 100px);overflow:auto}
    .sidebar h2{font-family:'Michroma',sans-serif;font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:var(--gold);margin:0 0 12px}
    .toc-link{display:block;color:var(--muted);text-decoration:none;font-size:13px;padding:5px 8px;border-radius:6px;margin-bottom:2px}
    .toc-link:hover{background:var(--surface-2);color:var(--text)}
    .toc-link.lvl-1{font-weight:700;color:var(--text)}
    .toc-link.lvl-2{padding-left:16px}
    .toc-link.lvl-3{padding-left:26px;font-size:12px}
    .toc-empty{color:var(--muted);font-size:12px}
    .doc{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:34px 38px;min-width:0}
    @media(max-width:640px){.doc{padding:22px 18px}}
    .doc h1,.doc h2,.doc h3,.doc h4{font-family:'Michroma',sans-serif;letter-spacing:0.02em;scroll-margin-top:86px;margin-top:1.7em;margin-bottom:0.6em}
    .doc h1:first-child{margin-top:0;font-size:26px}
    .doc h2{font-size:19px;border-bottom:1px solid var(--border);padding-bottom:8px;color:var(--gold)}
    .doc h3{font-size:15px}
    .doc p{margin:0.8em 0}
    .doc ul,.doc ol{padding-left:22px;margin:0.8em 0}
    .doc li{margin:0.35em 0}
    .doc blockquote{margin:1.1em 0;padding:12px 16px;border-left:3px solid var(--gold);background:var(--surface-2);border-radius:0 8px 8px 0;color:var(--muted)}
    .doc pre{background:#050505;color:#e5e5e5;border:1px solid var(--border);border-radius:10px;padding:14px 16px;overflow:auto;font-size:13px}
    .doc code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--surface-2);padding:2px 6px;border-radius:5px;font-size:0.88em}
    .doc pre code{background:transparent;padding:0}
    .doc a{color:var(--emerald);text-decoration:underline}
    .table-wrap{overflow:auto;margin:1.2em 0}
    .doc table{width:100%;border-collapse:collapse;font-size:14px}
    .doc th,.doc td{border:1px solid var(--border);padding:9px 12px;text-align:left}
    .doc th{background:var(--surface-2);font-weight:700}
    .doc hr{border:0;border-top:1px solid var(--border);margin:24px 0}
    .search-hit{outline:2px solid var(--gold);border-radius:4px;background:rgba(212,175,55,0.12)}
    @media print{.topbar,.sidebar{display:none!important}.layout{display:block;padding:0}.doc{border:0;box-shadow:none}}
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <span class="brand-tag">INZAN ATHLETICS</span>
      <span class="brand-title">${safeTitle}</span>
    </div>
    <div class="controls">
      <input id="docSearch" class="search" type="search" placeholder="Search sections..." />
      <button id="themeBtn" class="btn" type="button">Light / Dark</button>
      <button id="printBtn" class="btn" type="button">Print / PDF</button>
    </div>
  </header>
  <div class="layout">
    <aside class="sidebar">
      <h2>Contents</h2>
      <nav>${tocHtml}</nav>
    </aside>
    <main id="docBody" class="doc">${bodyHtml}</main>
  </div>
  <script>
    const root = document.documentElement;
    document.getElementById('themeBtn').addEventListener('click', () => {
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    });
    document.getElementById('printBtn').addEventListener('click', () => window.print());
    const searchInput = document.getElementById('docSearch');
    const blocks = Array.from(document.querySelectorAll('#docBody > *'));
    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      let firstHit = null;
      blocks.forEach((el) => {
        el.classList.remove('search-hit');
        if (!q) {
          el.style.opacity = '';
          return;
        }
        const matched = (el.textContent || '').toLowerCase().includes(q);
        el.style.opacity = matched ? '1' : '0.28';
        if (matched) {
          el.classList.add('search-hit');
          if (!firstHit) firstHit = el;
        }
      });
      if (firstHit) firstHit.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  </script>
</body>
</html>`;
}

function compileReactArtifactHtml(title: string, sourceCode: string): string {
  const safeTitle = escapeHtml(title || 'INZAN Interactive App');
  let transformed = String(sourceCode || '').trim();

  // Preserve named lucide-react icon bindings before stripping ES imports
  const lucideIconNames = new Set<string>();
  transformed = transformed.replace(
    /^\s*import\s*\{([^}]+)\}\s*from\s*['"]lucide-react['"];?\s*$/gm,
    (_m, specifiers) => {
      for (const rawSpec of String(specifiers).split(',')) {
        const cleaned = rawSpec.trim();
        if (!cleaned) continue;
        const asMatch = /^([A-Za-z0-9_$]+)\s+as\s+([A-Za-z0-9_$]+)$/.exec(cleaned);
        lucideIconNames.add(asMatch?.[2] ?? cleaned);
      }
      return '';
    }
  );

  // Strip remaining import statements cleanly while tracking default/named React export
  transformed = transformed.replace(
    /^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm,
    ''
  );
  transformed = transformed.replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, '');

  const lucideDestructure =
    lucideIconNames.size > 0
      ? `const { ${Array.from(lucideIconNames).join(', ')} } = IconFallbackProxy;\n`
      : '';

  let rootExpr = 'typeof App !== "undefined" ? App : typeof Main !== "undefined" ? Main : null';

  // Convert `export default function Name` or anonymous `export default function`
  if (/export\s+default\s+function\s+([A-Za-z0-9_$]+)/.test(transformed)) {
    const m = /export\s+default\s+function\s+([A-Za-z0-9_$]+)/.exec(transformed);
    const compName = m?.[1] || 'InzanArtifactRoot';
    transformed = transformed.replace(
      /export\s+default\s+function\s+([A-Za-z0-9_$]+)/,
      'function $1'
    );
    rootExpr = compName;
  } else if (/export\s+default\s+function\s*\(/.test(transformed)) {
    transformed = transformed.replace(
      /export\s+default\s+function\s*\(/,
      'function InzanArtifactRoot('
    );
    rootExpr = 'InzanArtifactRoot';
  } else if (/export\s+default\s+([A-Za-z0-9_$]+)\s*;?/.test(transformed)) {
    const m = /export\s+default\s+([A-Za-z0-9_$]+)\s*;?/.exec(transformed);
    const compName = m?.[1] || 'InzanArtifactRoot';
    transformed = transformed.replace(/export\s+default\s+([A-Za-z0-9_$]+)\s*;?/, '');
    rootExpr = compName;
  } else if (/export\s+default\s+/.test(transformed)) {
    transformed = transformed.replace(/export\s+default\s+/, 'const InzanArtifactRoot = ');
    rootExpr = 'InzanArtifactRoot';
  }

  // Strip stray `export ` keywords on named declarations
  transformed = transformed.replace(/^\s*export\s+(?=(const|let|var|function|class|type|interface)\b)/gm, '');

  // Escape </script> inside pasted user JS/JSX so HTML script tag never terminates early
  const safeScriptSource = transformed.replace(/<\/script/gi, '<\\/script');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeTitle} — INZAN Athletics</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/recharts@2.12.7/umd/Recharts.js"></script>
  <script crossorigin src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Michroma&family=Mulish:wght@400;600;700;800&display=swap" rel="stylesheet" />
  <style>
    body { margin: 0; font-family: 'Mulish', system-ui, sans-serif; background: #0a0a0a; color: #fafafa; }
    #inzan-artifact-error { display: none; margin: 24px auto; max-width: 720px; padding: 18px 20px; border-radius: 12px; background: #261010; border: 1px solid #ef4444; color: #fecaca; font-family: ui-monospace, monospace; white-space: pre-wrap; font-size: 13px; }
  </style>
</head>
<body>
  <div id="root"></div>
  <pre id="inzan-artifact-error"></pre>
  <script type="text/babel" data-presets="react,typescript">
    const {
      useState, useEffect, useMemo, useRef, useCallback, useReducer, useContext, createContext, Fragment
    } = React;

    // Lightweight inline SVG proxy fallback for Lucide icons used inside Claude React Artifacts
    const createFallbackIcon = (name) => (props = {}) =>
      React.createElement(
        'svg',
        {
          xmlns: 'http://www.w3.org/2000/svg',
          width: props.size || 18,
          height: props.size || 18,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: props.strokeWidth || 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          className: props.className || '',
          'aria-label': name,
        },
        React.createElement('circle', { cx: 12, cy: 12, r: 9 }),
        React.createElement('path', { d: 'M12 8v4l2 2' })
      );

    const IconFallbackProxy = new Proxy(
      {},
      {
        get(_target, prop) {
          return createFallbackIcon(String(prop));
        },
      }
    );
    ${lucideDestructure}

    const RechartsGlobal = window.Recharts || {};
    const {
      ResponsiveContainer, LineChart, Line, BarChart, Bar, AreaChart, Area,
      PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, Legend
    } = RechartsGlobal;

    try {
${safeScriptSource}

      const ResolvedRoot = ${rootExpr};
      if (!ResolvedRoot) {
        throw new Error('Could not find default exported React component (export default function ...).');
      }
      const rootEl = document.getElementById('root');
      ReactDOM.createRoot(rootEl).render(React.createElement(ResolvedRoot));
    } catch (err) {
      const errBox = document.getElementById('inzan-artifact-error');
      errBox.style.display = 'block';
      errBox.textContent = 'Render Error: ' + (err && err.message ? err.message : String(err));
    }
  </script>
</body>
</html>`;
}

function compileRawHtml(title: string, sourceCode: string): string {
  const raw = String(sourceCode || '').trim();
  const safeTitle = escapeHtml(title || 'INZAN Athletics Page');
  if (/<!doctype\s+html/i.test(raw) || /<html[\s>]/i.test(raw)) {
    if (/<title>/i.test(raw)) return raw;
    if (/<head>/i.test(raw)) {
      return raw.replace(/<head>/i, `<head>\n  <meta name="viewport" content="width=device-width,initial-scale=1" />\n  <title>${safeTitle}</title>`);
    }
    return raw;
  }
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeTitle} — INZAN Athletics</title>
</head>
<body>
${raw}
</body>
</html>`;
}

export function compileMicrositeHtml(input: {
  title: string;
  format: MicrositeSourceFormat;
  sourceCode: string;
}): string {
  const { title, format, sourceCode } = input;
  if (format === 'react') {
    return compileReactArtifactHtml(title, sourceCode);
  }
  if (format === 'markdown') {
    return compileMarkdownHandbookHtml(title, sourceCode);
  }
  return compileRawHtml(title, sourceCode);
}
