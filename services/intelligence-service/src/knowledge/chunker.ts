export interface Chunk {
  file: string;
  heading: string;
  text: string;
}

/** Splits markdown by headings (#..###), then packs paragraphs up to `maxChars`. */
export function chunkMarkdown(file: string, markdown: string, maxChars = 1200): Chunk[] {
  const chunks: Chunk[] = [];
  const lines = markdown.split(/\r?\n/);
  let heading = file;
  let buf: string[] = [];
  const flush = () => {
    const body = buf.join('\n').trim();
    buf = [];
    if (!body) return;
    const paragraphs = body.split(/\n{2,}/);
    let acc = '';
    for (const p of paragraphs) {
      if (acc && acc.length + p.length + 2 > maxChars) {
        chunks.push({ file, heading, text: acc.trim() });
        acc = '';
      }
      acc += (acc ? '\n\n' : '') + p;
    }
    if (acc.trim()) chunks.push({ file, heading, text: acc.trim() });
  };
  let inFence = false;
  for (const line of lines) {
    if (/^```/.test(line)) inFence = !inFence;
    const m = !inFence && /^(#{1,3})\s+(.*)$/.exec(line);
    if (m) {
      flush();
      heading = m[2].trim();
    } else buf.push(line);
  }
  flush();
  return chunks;
}
