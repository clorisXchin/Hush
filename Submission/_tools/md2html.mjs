// Usage: node md2html.mjs <in.md> <out.html>
// Turns one Markdown file into a self-contained HTML page for printing to PDF.
import { readFileSync, writeFileSync } from 'node:fs';
import { marked } from 'marked';

const [, , input, output] = process.argv;
const md = readFileSync(input, 'utf8');
const body = marked.parse(md, { gfm: true, breaks: true });

const css = `
@page { size: A4; margin: 14mm 12mm; }
body { font-family: "Segoe UI", Arial, sans-serif; font-size: 10.5pt; line-height: 1.45; color: #111; }
h1 { font-size: 18pt; border-bottom: 2px solid #ff9900; padding-bottom: 4px; }
h2 { font-size: 14pt; margin-top: 18px; border-bottom: 1px solid #ddd; }
h3 { font-size: 12pt; margin-top: 14px; }
table { border-collapse: collapse; width: 100%; margin: 8px 0; font-size: 9.5pt; page-break-inside: auto; }
tr { page-break-inside: avoid; }
th, td { border: 1px solid #bbb; padding: 4px 6px; text-align: left; vertical-align: top; }
th { background: #f3f3f3; }
code { font-family: Consolas, monospace; font-size: 9pt; background: #f4f4f4; padding: 0 2px; word-break: break-all; }
pre { background: #f4f4f4; padding: 8px; white-space: pre-wrap; font-size: 9pt; }
blockquote { border-left: 4px solid #ff9900; margin: 8px 0; padding: 4px 10px; background: #fff8ec; }
hr { border: 0; border-top: 1px solid #ddd; margin: 14px 0; }
`;

writeFileSync(output, `<!doctype html><html><head><meta charset="utf-8"><title>${input}</title><style>${css}</style></head><body>${body}</body></html>`);
