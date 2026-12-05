/**
 * 轻量 Markdown 渲染（用于 EULA 等长文本）
 * 支持：标题、粗体、斜体、行内代码、链接、无序列表、引用、分隔线、段落。
 * 先转义 HTML 再渲染，避免注入。
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inline(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}

export function renderMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];

  let inList = false;
  let inQuote = false;

  const closeList = (): void => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };
  const closeQuote = (): void => {
    if (inQuote) {
      out.push('</blockquote>');
      inQuote = false;
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();

    if (!line.trim()) {
      closeList();
      closeQuote();
      continue;
    }

    // 分隔线
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) {
      closeList();
      closeQuote();
      out.push('<hr>');
      continue;
    }

    // 标题
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      closeQuote();
      const level = heading[1]?.length ?? 1;
      out.push(`<h${level}>${inline(escapeHtml(heading[2] ?? ''))}</h${level}>`);
      continue;
    }

    // 引用
    if (/^>\s?/.test(line)) {
      closeList();
      if (!inQuote) {
        out.push('<blockquote>');
        inQuote = true;
      }
      out.push(`<p>${inline(escapeHtml(line.replace(/^>\s?/, '')))}</p>`);
      continue;
    }

    // 无序列表
    const listItem = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (listItem) {
      closeQuote();
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${inline(escapeHtml(listItem[1] ?? ''))}</li>`);
      continue;
    }

    closeList();
    closeQuote();
    out.push(`<p>${inline(escapeHtml(line))}</p>`);
  }

  closeList();
  closeQuote();
  return out.join('\n');
}
