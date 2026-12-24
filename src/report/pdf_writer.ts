// Minimal zero-dependency PDF 1.4 writer (Helvetica & Courier, A4 and 80mm roll).

export interface PdfTableColumn {
  label: string;
  width: number;
  align?: 'left' | 'right';
}

export interface PdfBarItem {
  label: string;
  value: number;
  colorHex?: string;
}

export class MinimalPdfWriter {
  private readonly pageWidth: number;
  private readonly pageHeight: number;
  private readonly margin: number;
  private readonly isReceipt: boolean;
  private pages: string[][] = [];
  private current: string[] = [];
  private y = 0;
  private title = 'CodeGraph Report';
  private orgName = '';

  constructor(options: { width?: number; height?: number; margin?: number; title?: string; orgName?: string; isReceipt?: boolean } = {}) {
    this.isReceipt = Boolean(options.isReceipt);
    this.pageWidth = options.width ?? (this.isReceipt ? 226.77 : 595.28); // 80mm or A4
    this.pageHeight = options.height ?? (this.isReceipt ? 640 : 841.89);
    this.margin = options.margin ?? (this.isReceipt ? 14 : 42);
    this.title = options.title ?? 'CodeGraph Report';
    this.orgName = options.orgName ?? '';
    this.addPage();
  }

  private safeText(input: string): string {
    return String(input ?? '')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');
  }

  private hexToRgb(hex: string): [number, number, number] {
    const clean = hex.replace('#', '');
    const n = Number.parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
    if (!Number.isFinite(n)) return [0.49, 0.23, 0.93];
    return [
      Number((((n >> 16) & 255) / 255).toFixed(3)),
      Number((((n >> 8) & 255) / 255).toFixed(3)),
      Number(((n & 255) / 255).toFixed(3)),
    ];
  }

  private contentWidth(): number {
    return this.pageWidth - this.margin * 2;
  }

  private ensureSpace(needed: number): void {
    if (this.isReceipt) return;
    const minBottom = this.margin + 28;
    if (this.y - needed < minBottom) {
      this.addPage();
    }
  }

  addPage(): void {
    this.current = [];
    this.pages.push(this.current);
    // Purple brand bar at top of each page.
    this.rect(0, this.pageHeight - (this.isReceipt ? 16 : 22), this.pageWidth, this.isReceipt ? 16 : 22, '#6d28d9');
    this.text(this.orgName ? `${this.orgName}  |  ${this.title}` : this.title, this.margin, this.pageHeight - (this.isReceipt ? 11 : 15), {
      size: this.isReceipt ? 7 : 8.5,
      color: '#ffffff',
      bold: true,
    });
    this.y = this.pageHeight - (this.isReceipt ? 30 : 48);
  }

  rect(x: number, y: number, w: number, h: number, fillHex: string, strokeHex?: string): void {
    const [r, g, b] = this.hexToRgb(fillHex);
    this.current.push(`${r} ${g} ${b} rg`);
    if (strokeHex) {
      const [sr, sg, sb] = this.hexToRgb(strokeHex);
      this.current.push(`${sr} ${sg} ${sb} RG 0.5 w ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B`);
    } else {
      this.current.push(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    }
  }

  line(x1: number, y1: number, x2: number, y2: number, colorHex = '#e2e8f0', width = 0.6): void {
    const [r, g, b] = this.hexToRgb(colorHex);
    this.current.push(`${r} ${g} ${b} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  }

  text(str: string, x: number, y: number, opts: { size?: number; color?: string; bold?: boolean; mono?: boolean } = {}): void {
    const size = opts.size ?? 9.5;
    const [r, g, b] = this.hexToRgb(opts.color ?? '#0f172a');
    const fontKey = opts.mono ? 'F3' : opts.bold ? 'F2' : 'F1';
    this.current.push(`BT /${fontKey} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${this.safeText(str)}) Tj ET`);
  }

  private wrapLine(str: string, maxChars: number): string[] {
    const clean = String(str ?? '').replace(/\s+/g, ' ').trim();
    if (clean.length <= maxChars) return [clean];
    const words = clean.split(' ');
    const lines: string[] = [];
    let buf = '';
    for (const w of words) {
      if (!buf) buf = w;
      else if (`${buf} ${w}`.length <= maxChars) buf += ` ${w}`;
      else { lines.push(buf); buf = w; }
    }
    if (buf) lines.push(buf);
    return lines;
  }

  heading(str: string, size = 14): void {
    this.ensureSpace(size + 18);
    this.y -= 6;
    this.text(str, this.margin, this.y, { size, bold: true, color: '#4c1d95' });
    this.y -= 5;
    this.line(this.margin, this.y, this.pageWidth - this.margin, this.y, '#ddd6fe', 1);
    this.y -= 13;
  }

  paragraph(str: string, opts: { size?: number; color?: string; bold?: boolean } = {}): void {
    const size = opts.size ?? (this.isReceipt ? 7.5 : 9.2);
    const maxChars = Math.max(20, Math.floor(this.contentWidth() / (size * 0.52)));
    const lines = this.wrapLine(str, maxChars);
    for (const line of lines) {
      this.ensureSpace(size + 6);
      this.text(line, this.margin, this.y, { size, color: opts.color ?? '#1e293b', bold: opts.bold });
      this.y -= size + 4;
    }
    this.y -= 3;
  }

  spacer(pt = 8): void {
    this.y -= pt;
  }

  gradeChip(grade: string, score: number): void {
    this.ensureSpace(34);
    const colorMap: Record<string, string> = { A: '#15803d', B: '#1d4ed8', C: '#b45309', D: '#dc2626', F: '#991b1b' };
    const bg = colorMap[grade] ?? '#6d28d9';
    this.rect(this.margin, this.y - 22, this.isReceipt ? this.contentWidth() : 150, 26, bg);
    this.text(`GRADE ${grade}   ${Number(score).toFixed(1)} / 100`, this.margin + 10, this.y - 12, { size: this.isReceipt ? 8.5 : 11, bold: true, color: '#ffffff' });
    this.y -= 34;
  }

  kpiRow(items: Array<{ label: string; value: string }>): void {
    if (items.length === 0) return;
    this.ensureSpace(44);
    const gap = 8;
    const w = (this.contentWidth() - gap * (items.length - 1)) / items.length;
    items.forEach((item, i) => {
      const x = this.margin + i * (w + gap);
      this.rect(x, this.y - 32, w, 34, '#f5f3ff', '#ddd6fe');
      this.text(item.label, x + 7, this.y - 11, { size: 7.2, color: '#64748b' });
      this.text(item.value, x + 7, this.y - 24, { size: 11, bold: true, color: '#0f172a' });
    });
    this.y -= 44;
  }

  barChart(items: PdfBarItem[], maxBars = 8): void {
    const slice = items.slice(0, maxBars);
    if (slice.length === 0) return;
    const maxVal = Math.max(1, ...slice.map((i) => i.value));
    const labelW = this.isReceipt ? 70 : 120;
    const barMaxW = this.contentWidth() - labelW - 44;

    for (const item of slice) {
      this.ensureSpace(16);
      const label = item.label.length > 20 ? `${item.label.slice(0, 19)}..` : item.label;
      this.text(label, this.margin, this.y, { size: this.isReceipt ? 6.8 : 8.2, color: '#334155' });
      const bw = Math.max(2, (item.value / maxVal) * barMaxW);
      this.rect(this.margin + labelW, this.y - 2, barMaxW, 8, '#ede9fe');
      this.rect(this.margin + labelW, this.y - 2, bw, 8, item.colorHex ?? '#7c3aed');
      this.text(String(item.value), this.margin + labelW + barMaxW + 6, this.y, { size: 7.8, bold: true, color: '#0f172a' });
      this.y -= 14;
    }
    this.y -= 6;
  }

  table(columns: PdfTableColumn[], rows: Array<Array<string>>): void {
    const rowH = this.isReceipt ? 13 : 16;
    const drawHeader = (): void => {
      this.rect(this.margin, this.y - 11, this.contentWidth(), rowH, '#ede9fe');
      let cx = this.margin + 4;
      for (const col of columns) {
        this.text(col.label, cx, this.y - 7, { size: this.isReceipt ? 6.5 : 8, bold: true, color: '#4c1d95' });
        cx += col.width;
      }
      this.y -= rowH;
    };

    this.ensureSpace(rowH * 2 + 8);
    drawHeader();

    for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
      if (!this.isReceipt && this.y - rowH < this.margin + 28) {
        this.addPage();
        drawHeader();
      }
      if (rIdx % 2 === 1) {
        this.rect(this.margin, this.y - 11, this.contentWidth(), rowH, '#fafafa');
      }
      let cx = this.margin + 4;
      rows[rIdx].forEach((cell, cIdx) => {
        const col = columns[cIdx];
        const maxChars = Math.max(6, Math.floor((col.width - 8) / 4.2));
        const str = String(cell ?? '');
        const clipped = str.length > maxChars ? `${str.slice(0, maxChars - 2)}..` : str;
        this.text(clipped, cx, this.y - 7, { size: this.isReceipt ? 6.5 : 7.8, color: '#1e293b' });
        cx += col.width;
      });
      this.line(this.margin, this.y - 11, this.pageWidth - this.margin, this.y - 11, '#f1f5f9', 0.4);
      this.y -= rowH;
    }
    this.y -= 8;
  }

  toBuffer(): Buffer {
    // Stamp footers with page numbers.
    const total = this.pages.length;
    this.pages.forEach((page, i) => {
      const footerText = `Page ${i + 1} of ${total}  |  Generated locally by CodeGraph`;
      const prev = this.current;
      this.current = page;
      this.line(this.margin, 24, this.pageWidth - this.margin, 24, '#e2e8f0', 0.5);
      this.text(footerText, this.margin, 13, { size: this.isReceipt ? 6 : 7.5, color: '#64748b' });
      this.current = prev;
    });

    // Objects: 1=Catalog, 2=Pages, 3=Helvetica, 4=Helvetica-Bold, 5=Courier, then pairs of Page+Content.
    const objects: string[] = [];
    const pageObjNums: number[] = [];
    let nextId = 6;
    for (let i = 0; i < this.pages.length; i += 1) {
      pageObjNums.push(nextId);
      nextId += 2;
    }

    objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`);
    objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
    objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');
    objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n');

    this.pages.forEach((ops, i) => {
      const pageNum = pageObjNums[i];
      const contentNum = pageNum + 1;
      const stream = ops.join('\n');
      const len = Buffer.byteLength(stream, 'utf8');
      objects.push(
        `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.pageWidth.toFixed(2)} ${this.pageHeight.toFixed(2)}] `
          + `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`,
      );
      objects.push(`${contentNum} 0 obj\n<< /Length ${len} >>\nstream\n${stream}\nendstream\nendobj\n`);
    });

    const parts: string[] = ['%PDF-1.4\n'];
    const offsets: number[] = [0];
    let bytePos = Buffer.byteLength(parts[0], 'utf8');

    for (const obj of objects) {
      offsets.push(bytePos);
      parts.push(obj);
      bytePos += Buffer.byteLength(obj, 'utf8');
    }

    const xrefStart = bytePos;
    parts.push(`xref\n0 ${offsets.length}\n`);
    parts.push('0000000000 65535 f \n');
    for (let i = 1; i < offsets.length; i += 1) {
      parts.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    }
    parts.push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
    return Buffer.from(parts.join(''), 'utf8');
  }
}

