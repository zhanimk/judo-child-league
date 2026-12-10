import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';
import type { ProtocolTournament, ProtocolCategory, Translate } from './protocol-model.js';
export const ink = {
  navy: '#173054',
  muted: '#405671',
  gold: '#d6b366',
  goldLight: '#fcf8ed',
  blue: '#476d98',
  blueLight: '#e8eef5',
  line: '#365171',
  pale: '#f7f9fc',
};
export type TableStyle = {
  printGrid?: boolean;
  grid?: boolean;
  medals?: boolean;
  places?: boolean;
  strongColumn?: number;
  compact?: boolean;
  horizontalPadding?: number;
};
/** Shared print design: embedded RU/KK fonts, repeated headers and explicit result hierarchy. */
export class ProtocolPdf {
  readonly doc: PDFKit.PDFDocument;
  readonly finished: Promise<Buffer>;
  private sectionTitle = '';
  private sectionPage = 0;
  isContinuation(title: string) {
    return this.sectionTitle === this.safe(title) && this.doc.bufferedPageRange().count > 0;
  }
  private subtitle = '';
  private facts: { label: string; value: string }[] = [];
  private landscape = false;
  private compactHeader = false;
  private drawCategory: Pick<
    ProtocolCategory,
    'entries' | 'maxWeightGrams' | 'minWeightGrams'
  > | null = null;
  private categoryId: string | null = null;
  setCategoryMetadata(category: ProtocolCategory) {
    if (this.categoryId !== category.id) {
      this.sectionTitle = '';
      this.sectionPage = 0;
      this.categoryId = category.id;
    }
    this.drawCategory = category;
  }
  private headerBottom = 0;
  private readonly generated: string;
  private readonly margins = { top: 32, bottom: 44, left: 36, right: 36 };
  constructor(
    private readonly tournament: ProtocolTournament,
    readonly text: Translate,
    title: string,
    lang: 'ru' | 'kk',
  ) {
    this.generated = new Date().toLocaleString(lang === 'kk' ? 'kk-KZ' : 'ru-RU', {
      timeZone: tournament.timezone,
    });
    this.doc = new PDFDocument({
      autoFirstPage: false,
      bufferPages: true,
      margins: this.margins,
      info: { Title: `${tournament.name} · ${title}`, Author: 'Judo Child League' },
    });
    const chunks: Buffer[] = [];
    this.finished = new Promise((resolve, reject) => {
      this.doc.on('data', (c) => chunks.push(c));
      this.doc.on('end', () => resolve(Buffer.concat(chunks)));
      this.doc.on('error', reject);
    });
    for (const [name, file] of [
      ['Regular', 'NotoSans-Regular.ttf'],
      ['Bold', 'NotoSans-Bold.ttf'],
    ])
      this.doc.registerFont(
        name,
        fileURLToPath(new URL(`../../../assets/fonts/${file}`, import.meta.url)),
      );
    this.doc.font('Regular');
    this.doc.on('pageAdded', () => this.header());
  }
  safe(value: string) {
    return value.replace(/[−‑]/g, '-').replace(/→/g, '->');
  }
  get width() {
    return this.doc.page.width - 72;
  }
  section(
    title: string,
    subtitle = '',
    landscape = false,
    compactHeader = false,
    facts: { label: string; value: string }[] = [],
  ) {
    if (!this.isContinuation(title)) this.sectionPage = 0;
    this.sectionTitle = this.safe(title);
    this.subtitle = this.safe(subtitle);
    this.facts = facts;
    this.landscape = landscape;
    this.compactHeader = compactHeader;
    this.page();
    this.doc.outline.addItem(this.sectionTitle);
  }
  page() {
    // PDFKit uses addPage's options instead of inheriting document options. Omitting
    // margins silently restores its 72 pt default and splits a manually fitted row.
    this.doc.addPage({
      size: 'A4',
      layout: this.landscape ? 'landscape' : 'portrait',
      margins: this.margins,
    });
  }
  private header() {
    const d = this.doc,
      compact = this.landscape;
    this.sectionPage++;
    if (this.sectionPage > 1) {
      const sheet = this.subtitle.match(/(?:Лист(?: сетки)?|Парақ|Тор парағы) \d+\/\d+$/)?.[0];
      d.font('Bold')
        .fontSize(10)
        .fillColor(ink.navy)
        .text(this.text('Продолжение', 'Жалғасы'), 36, 24, { width: this.width });
      d.font('Regular')
        .fontSize(8)
        .fillColor(ink.muted)
        .text(this.sectionTitle + (sheet ? ' · ' + sheet : ''), 36, 40, {
          width: this.width,
          height: 12,
          ellipsis: true,
        });
      d.moveTo(36, 56)
        .lineTo(d.page.width - 36, 56)
        .lineWidth(0.6)
        .strokeColor(ink.line)
        .stroke();
      d.y = 68;
      d.x = 36;
      this.headerBottom = d.y;
      return;
    }
    if (this.compactHeader) {
      const split = this.width * 0.48;
      d.image(
        fileURLToPath(new URL('../../../assets/brand/jcl-logo.jpg', import.meta.url)),
        36,
        18,
        { width: 34, height: 34 },
      );
      d.font('Bold')
        .fontSize(8)
        .fillColor(ink.navy)
        .text('JUDO CHILD LEAGUE', 78, 18, { width: split - 50 });
      d.fontSize(10).text(this.safe(this.tournament.name), 78, 31, {
        width: split - 50,
        height: 34,
        ellipsis: true,
      });
      const right = 36 + split + 12;
      const boxWidth = this.width - split - 12;
      d.rect(right, 16, boxWidth, 54).fillAndStroke(ink.blueLight, ink.navy);
      d.font('Bold')
        .fontSize(10)
        .fillColor(ink.navy)
        .text(
          this.sectionTitle.split(' · ').slice(1).join(' · ') || this.sectionTitle,
          right + 10,
          24,
          { width: boxWidth - (this.drawCategory ? 86 : 20), height: 24, ellipsis: true },
        );
      if (this.drawCategory) {
        const category = this.drawCategory;
        const weight =
          category.maxWeightGrams === null
            ? `+${(category.minWeightGrams ?? 0) / 1000}`
            : `-${category.maxWeightGrams / 1000}`;
        d.rect(right + boxWidth - 70, 22, 62, 22).fill('#c8102e');
        d.font('Bold')
          .fontSize(11)
          .fillColor('#ffffff')
          .text(`${weight} кг`, right + boxWidth - 67, 27, {
            width: 56,
            height: 15,
            align: 'center',
          });
      }
      d.font('Regular')
        .fontSize(7)
        .fillColor(ink.navy)
        .text(
          (this.drawCategory
            ? `${this.text('Участников', 'Қатысушылар')}: ${this.drawCategory.entries.length}     `
            : '') + this.text('Татами: ______', 'Татами: ______'),
          right + 10,
          55,
          {
            width: boxWidth - 20,
          },
        );
      d.moveTo(36, 78)
        .lineTo(d.page.width - 36, 78)
        .strokeColor(ink.navy)
        .lineWidth(0.7)
        .stroke();
      d.rect(36, 88, this.width, 18).fill(ink.navy);
      d.font('Bold')
        .fontSize(10)
        .fillColor('#ffffff')
        .text(this.sectionTitle.split(' · ')[0], 43, 91, { width: this.width - 14, height: 13 });
      d.font('Regular')
        .fontSize(7)
        .fillColor(ink.muted)
        .text(this.safe(this.subtitle), 36, 110, { width: this.width });
      d.y += 12;
      this.headerBottom = d.y;
      return;
    }
    d.rect(24, 22, d.page.width - 48, compact ? 50 : 64).fill('#ffffff');
    d.moveTo(36, compact ? 73 : 87)
      .lineTo(d.page.width - 36, compact ? 73 : 87)
      .lineWidth(0.6)
      .strokeColor(ink.line)
      .stroke();
    d.image(
      fileURLToPath(new URL('../../../assets/brand/jcl-logo.jpg', import.meta.url)),
      36,
      compact ? 29 : 32,
      { width: compact ? 35 : 42, height: compact ? 35 : 42 },
    );
    d.font('Bold')
      .fontSize(8)
      .fillColor(ink.blue)
      .text('JUDO CHILD LEAGUE', 90, compact ? 27 : 31, {
        width: this.width - 68,
        characterSpacing: 1.3,
      });
    d.fontSize(compact ? 11 : 12)
      .fillColor(ink.navy)
      .text(this.safe(this.tournament.name), 90, compact ? 40 : 45, {
        width: this.width - 68,
        height: compact ? 27 : 33,
        ellipsis: true,
      });
    const [heading, ...category] = this.sectionTitle.split(' · ');
    d.font('Bold')
      .fontSize(compact ? 16 : 20)
      .fillColor(ink.navy)
      .text(compact ? this.sectionTitle : heading, 36, compact ? 85 : 100, {
        width: this.width,
      });
    if (!compact && category.length)
      d.fontSize(12).text(category.join(' · '), 36, d.y + 4, { width: this.width });
    if (compact) {
      d.font('Regular')
        .fontSize(7.5)
        .fillColor(ink.muted)
        .text(this.safe(`${this.tournament.city} · ${this.subtitle}`), 36, d.y + 5, {
          width: this.width,
        });
      d.y += 10;
    } else {
      this.factBlocks([
        {
          label: this.text('Место проведения', 'Өтетін орын'),
          value: `${this.tournament.city} · ${this.tournament.venue}`,
        },
        {
          label: this.text('Дата', 'Күні'),
          value:
            this.tournament.startDate === this.tournament.endDate
              ? this.tournament.startDate
              : `${this.tournament.startDate} — ${this.tournament.endDate}`,
        },
        ...this.facts,
        ...(this.subtitle
          ? [{ label: this.text('Сведения', 'Мәліметтер'), value: this.subtitle }]
          : []),
      ]);
    }
    this.headerBottom = d.y;
  }

  private factBlocks(facts: { label: string; value: string }[]) {
    const d = this.doc;
    const columns = facts.length <= 2 ? 2 : 3;
    const gap = 8;
    const width = (this.width - gap * (columns - 1)) / columns;
    let top = d.y + 12;
    for (let start = 0; start < facts.length; start += columns) {
      const group = facts.slice(start, start + columns);
      d.font('Regular').fontSize(8.5);
      const height = Math.max(
        43,
        ...group.map((item) => d.heightOfString(this.safe(item.value), { width: width - 20 }) + 29),
      );
      group.forEach((item, index) => {
        const x = 36 + index * (width + gap);
        d.roundedRect(x, top, width, height, 5).fill(ink.pale);
        d.font('Regular')
          .fontSize(7)
          .fillColor(ink.muted)
          .text(this.safe(item.label), x + 10, top + 8, { width: width - 20 });
        d.font('Regular')
          .fontSize(8.5)
          .fillColor(ink.navy)
          .text(this.safe(item.value), x + 10, top + 21, { width: width - 20 });
      });
      top += height + gap;
    }
    d.y = top + 8;
    d.x = 36;
  }

  ensure(height: number) {
    if (this.doc.y + height > this.doc.page.height - 55) this.page();
  }
  line(value: string, size = 10, color: string = ink.navy) {
    const d = this.doc;
    value = this.safe(value);
    if (size >= 12) {
      d.font('Bold').fontSize(size);
      const height = d.heightOfString(value, { width: this.width - 16 }) + 12;
      this.ensure(height + 8);
      const top = d.y;
      d.rect(36, top, this.width, height).fill(ink.navy);
      d.fillColor('#ffffff').text(value, 44, top + 6, { width: this.width - 16 });
      d.y = top + height + 8;
      d.x = 36;
      return;
    }
    d.font(size >= 12 ? 'Bold' : 'Regular').fontSize(size);
    this.ensure(d.heightOfString(value, { width: this.width }) + 8);
    d.font(size >= 12 ? 'Bold' : 'Regular')
      .fontSize(size)
      .fillColor(color)
      .text(value, 36, d.y, { width: this.width })
      .moveDown(0.6);
  }
  notice(value: string, complete = false) {
    const d = this.doc;
    value = this.safe(value);
    d.font('Regular').fontSize(9.5);
    const h = d.heightOfString(value, { width: this.width - 28 }) + 22;
    this.ensure(h + 12);
    const y = d.y;
    d.roundedRect(36, y, this.width, h, 6).fill(complete ? '#eaf5ef' : ink.goldLight);
    d.rect(36, y, 3, h).fill(complete ? '#198161' : ink.gold);
    d.fillColor(ink.navy).text(value, 50, y + 11, { width: this.width - 28 });
    d.y = y + h + 14;
  }
  metrics(items: { label: string; value: string | number }[]) {
    this.ensure(64);
    const d = this.doc,
      y = d.y,
      w = (this.width - (items.length - 1) * 10) / items.length;
    items.forEach((item, i) => {
      const x = 36 + i * (w + 10);
      d.roundedRect(x, y, w, 52, 6).fill(ink.pale);
      d.font('Bold')
        .fontSize(18)
        .fillColor(ink.navy)
        .text(String(item.value), x + 12, y + 6, { width: w - 24 });
      d.font('Regular')
        .fontSize(8)
        .fillColor(ink.muted)
        .text(this.safe(item.label), x + 12, y + 31, { width: w - 24, height: 15, ellipsis: true });
    });
    d.y = y + 66;
  }
  podium(rows: { place: number; name: string }[]) {
    const podium = rows.filter((r) => r.place <= 3);
    if (!podium.length) return;
    this.ensure(130);
    const d = this.doc,
      y = d.y,
      w = (this.width - (podium.length - 1) * 10) / podium.length;
    podium.forEach((p, i) => {
      const x = 36 + i * (w + 10),
        color = p.place === 1 ? ink.gold : p.place === 2 ? '#a7b5c6' : '#bc7d48';
      d.roundedRect(x, y, w, 110, 6).fillAndStroke(
        p.place === 1 ? ink.goldLight : ink.pale,
        ink.line,
      );
      d.circle(x + 20, y + 20, 11).fill(color);
      d.font('Bold')
        .fontSize(12)
        .fillColor(p.place === 1 ? ink.navy : '#ffffff')
        .text(String(p.place), x + 10, y + 12, { width: 20, align: 'center' });
      d.fontSize(8)
        .fillColor(ink.muted)
        .text(this.text('МЕСТО', 'ОРЫН'), x + 37, y + 15, { width: w - 45 });
      const [name, ...club] = this.safe(p.name).split('\n');
      d.fontSize(10)
        .fillColor(ink.navy)
        .text(name, x + 12, y + 41, { width: w - 24, height: 37, ellipsis: true });
      d.font('Regular')
        .fontSize(8)
        .fillColor(ink.muted)
        .text(club.join(' '), x + 12, y + 82, { width: w - 24, height: 21, ellipsis: true });
    });
    d.y = y + 126;
  }
  table(headers: string[], rows: string[][], weights: number[], style: TableStyle = {}) {
    headers = headers.map((c) => this.safe(c));
    rows = rows.map((r) => r.map((c) => this.safe(c)));
    const d = this.doc,
      widths = weights.map((w) => this.width * w);
    const bodySize = style.printGrid ? 8 : style.compact ? 9 : 9.5;
    const padding = style.printGrid ? 4 : style.compact ? 6 : 9;
    const horizontalPadding = style.horizontalPadding ?? 8;
    const cellStyle = (index: number, head: boolean) => {
      const numeric = !head && style.medals && index >= 2;
      return {
        font: head || numeric || index === (style.strongColumn ?? 1) ? 'Bold' : 'Regular',
        size: numeric ? 13 : head ? (style.printGrid ? 7 : 8.5) : bodySize,
        align: numeric ? ('center' as const) : ('left' as const),
      };
    };
    const rowHeight = (cells: string[], head: boolean) =>
      Math.max(
        style.printGrid ? 22 : style.compact ? 30 : 34,
        ...cells.map((cell, index) => {
          const { font, size } = cellStyle(index, head);
          d.font(font).fontSize(size);
          return (
            d.heightOfString(cell, { width: widths[index] - horizontalPadding * 2 }) + padding * 2
          );
        }),
      );
    const row = (cells: string[], head = false, index = 0) => {
      const h = rowHeight(cells, head);
      if (d.y + h > d.page.height - 55) {
        this.page();
        if (!head) row(headers, true);
      }
      const y = d.y;
      let x = 36;
      d.rect(x, y, this.width, h).fill(
        head ? ink.blueLight : index % 2 === 0 ? '#ffffff' : ink.pale,
      );
      cells.forEach((c, i) => {
        if (!head && style.medals && i >= 2 && i <= 4)
          d.rect(x, y, widths[i], h).fill(i === 2 ? '#fff6dc' : i === 3 ? '#edf1f6' : '#f7eee6');
        if (!head && i === 0 && (style.places || style.medals) && /^[123]$/.test(c)) {
          const color = c === '1' ? ink.gold : c === '2' ? '#a7b5c6' : '#bc7d48';
          d.circle(x + widths[i] / 2, y + h / 2, 11).fill(color);
          d.font('Bold')
            .fontSize(11)
            .fillColor(c === '1' ? ink.navy : '#ffffff')
            .text(c, x, y + h / 2 - 8, { width: widths[i], align: 'center' });
        } else {
          const { font, size, align } = cellStyle(i, head);
          d.font(font)
            .fontSize(size)
            .fillColor(ink.navy)
            .text(c, x + horizontalPadding, y + padding, {
              width: widths[i] - horizontalPadding * 2,
              height: h - padding * 2,
              align,
            });
        }
        x += widths[i];
      });
      if (style.printGrid || style.grid) {
        let edge = 36;
        d.strokeColor(ink.line).lineWidth(0.45);
        for (const width of widths) {
          d.moveTo(edge, y)
            .lineTo(edge, y + h)
            .stroke();
          edge += width;
        }
        d.moveTo(edge, y)
          .lineTo(edge, y + h)
          .stroke();
      }
      d.strokeColor(ink.line)
        .lineWidth(0.5)
        .moveTo(36, y + h)
        .lineTo(36 + this.width, y + h)
        .stroke();
      d.y = y + h;
    };
    // Keep a table heading with its first two rows when they fit a fresh page.
    const headingHeight = rowHeight(headers, true);
    const openingHeight = rows.slice(0, 2).reduce((sum, r) => sum + rowHeight(r, false), 0);
    this.ensure(
      headingHeight +
        (this.headerBottom + headingHeight + openingHeight <= d.page.height - 55
          ? openingHeight
          : rows[0]
            ? rowHeight(rows[0], false)
            : 0),
    );
    row(headers, true);
    rows.forEach((r, i) => {
      // Keep the last two rows together when a lone final row would spill.
      if (
        i === rows.length - 2 &&
        d.y + rowHeight(r, false) <= d.page.height - 55 &&
        d.y + rowHeight(r, false) + rowHeight(rows[i + 1], false) > d.page.height - 55 &&
        this.headerBottom +
          rowHeight(headers, true) +
          rowHeight(r, false) +
          rowHeight(rows[i + 1], false) <=
          d.page.height - 55
      ) {
        this.page();
        row(headers, true);
      }
      row(r, false, i);
    });
    d.y += 16;
  }
  end() {
    const d = this.doc,
      range = d.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      d.switchToPage(i);
      d.strokeColor(ink.line)
        .lineWidth(0.6)
        .moveTo(36, d.page.height - 38)
        .lineTo(d.page.width - 36, d.page.height - 38)
        .stroke();
      d.font('Regular')
        .fontSize(7)
        .fillColor(ink.muted)
        .text(`${this.generated} (${this.tournament.timezone})`, 36, d.page.height - 27, {
          lineBreak: false,
        });
      const pageLabel = `${this.text('СТР.', 'БЕТ')} ${i + 1} / ${range.count}`;
      d.font('Bold')
        .fontSize(8)
        .fillColor(ink.navy)
        .text(pageLabel, d.page.width - 36 - d.widthOfString(pageLabel), d.page.height - 27, {
          lineBreak: false,
        });
    }
    d.end();
    return this.finished;
  }
}
