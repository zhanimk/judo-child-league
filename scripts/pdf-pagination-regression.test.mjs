import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProtocolPdf } from '../apps/api/dist/modules/protocols/pdf-document.js';

const tournament = {
  name: 'ОБРАЗЕЦ QA · Әлихан',
  city: 'Алматы',
  venue: 'Вымышленные данные',
  timezone: 'Asia/Almaty',
  startDate: '2026-10-10',
  endDate: '2026-10-10',
  categories: [],
};

function observedPdf(lang, landscape = false) {
  const text = (ru, kk) => (lang === 'kk' ? kk : ru);
  const pdf = new ProtocolPdf(tournament, text, 'Pagination QA', lang);
  const calls = [],
    pages = [];
  let depth = 0,
    automaticPages = 0;
  const original = pdf.doc.text;
  pdf.doc.text = function (value, x, y, options) {
    calls.push({
      value,
      x,
      y,
      options,
      page: this.bufferedPageRange().count,
      fontSize: this._fontSize,
    });
    depth++;
    try {
      return original.call(this, value, x, y, options);
    } finally {
      depth--;
    }
  };
  pdf.doc.on('pageAdded', () => {
    if (depth) automaticPages++;
    pages.push({ ...pdf.doc.page.margins });
  });
  pdf.section(text('Сетка · QA7', 'Тор · QA7'), 'QA · 7 участников · 21 встреча', landscape);
  return { pdf, text, calls, pages, automaticPages: () => automaticPages };
}

test('RU/KK tables keep their final two participants together instead of a lone last page', async () => {
  for (const lang of ['ru', 'kk']) {
    const { pdf, calls, automaticPages } = observedPdf(lang);
    // Enough room for the heading and 15 ordinary rows, but not the sixteenth.
    pdf.doc.y = pdf.doc.page.height - 55 - 16 * 34;
    const rows = Array.from({ length: 16 }, (_, i) => [String(i + 1), `QA-${i + 1} Әлихан`]);
    pdf.table(['№', 'Спортшы'], rows, [0.15, 0.85]);
    const firstCells = rows.map(([id]) => calls.find((call) => call.value === id));
    assert.ok(firstCells.every(Boolean));
    assert.equal(firstCells[14].page, firstCells[15].page);
    assert.notEqual(firstCells[13].page, firstCells[14].page);
    assert.equal(automaticPages(), 0);
    await pdf.end();
  }
});

test('a two-participant table moves its heading with both rows at a section boundary', async () => {
  const { pdf, calls } = observedPdf('kk');
  pdf.doc.y = pdf.doc.page.height - 55 - 2 * 34;
  pdf.table(
    ['№', 'Спортшы'],
    [
      ['1', 'Әлихан'],
      ['2', 'Аслан'],
    ],
    [0.15, 0.85],
  );
  const cells = calls.filter((call) => ['Спортшы', 'Әлихан', 'Аслан'].includes(call.value));
  assert.equal(cells.length, 3);
  assert.equal(new Set(cells.map((cell) => cell.page)).size, 1);
  await pdf.end();
});

test('RU/KK multiline tables move whole rows, preserve page margins and repeat their heading', async () => {
  for (const lang of ['ru', 'kk']) {
    const { pdf, text, calls, pages, automaticPages } = observedPdf(lang);
    const headers = [
      text('Тур / схватка', 'Айналым / белдесу'),
      text('Белый', 'Ақ'),
      text('Синий', 'Көк'),
      text('Победитель', 'Жеңімпаз'),
    ];
    const rows = Array.from({ length: 42 }, (_, i) => [
      `${text('Тур', 'Айналым')} ${Math.floor(i / 3) + 1} · № ${i + 1}`,
      `QA${i} Әлихан\nКлуб${i % 3}`,
      `QA${i + 1} Әлихан\nКлуб${(i + 1) % 3}`,
      `QA${i} Әлихан\nКлуб${i % 3}`,
    ]);
    pdf.table(headers, rows, [0.14, 0.3, 0.3, 0.26], { compact: true });
    assert.equal(automaticPages(), 0, `${lang}: a table cell must never trigger PDFKit page flow`);
    assert.ok(pages.length >= 3, 'fixture crosses multiple table pages');
    for (const margins of pages)
      assert.deepEqual(margins, { top: 32, bottom: 44, left: 36, right: 36 });
    assert.equal(calls.filter((call) => call.value === headers[0]).length, pages.length);
    for (const row of rows) {
      const cells = calls.filter((call) => row.includes(call.value));
      // Names intentionally appear in other rows too; the first cell identifies this exact row.
      const anchor = calls.findIndex((call) => call.value === row[0]);
      const actual = calls.slice(anchor, anchor + row.length);
      assert.deepEqual(
        actual.map((call) => call.value),
        row,
      );
      assert.ok(
        actual.every((call) => call.page === actual[0].page),
        `${lang}: row ${row[0]} stays together`,
      );
      assert.ok(cells.length >= 4);
      assert.ok(
        actual.every((call) => call.options.height > 0),
        'table owns its cell text boxes',
      );
    }
    const output = await pdf.end();
    assert.equal(output.subarray(0, 5).toString(), '%PDF-');
  }
});

test('a table heading near the footer moves with the first row instead of being orphaned', async () => {
  const { pdf, calls, automaticPages } = observedPdf('ru');
  pdf.line('Предыдущая часть отчёта');
  pdf.doc.y = pdf.doc.page.height - 120;
  pdf.table(['Участник', 'Клуб'], [['QA Әлихан\nСерікұлы', 'Алматы Judo\nКоманда QA']], [0.5, 0.5]);
  const head = calls.find((call) => call.value === 'Участник');
  const body = calls.find((call) => call.value.startsWith('QA Әлихан'));
  assert.equal(head.page, 2);
  assert.equal(body.page, head.page);
  assert.equal(automaticPages(), 0);
  await pdf.end();
});

test('landscape medal cells are measured using their printed numeric font', async () => {
  const { pdf, calls, automaticPages, pages } = observedPdf('kk', true);
  pdf.table(
    ['Орын', 'Команда', 'Алтын', 'Күміс', 'Қола', 'Барлығы'],
    Array.from({ length: 25 }, (_, i) => [
      String(i + 1),
      `QA ${i} · Қарағанды командасы`,
      '12345678901234567890',
      '0',
      '0',
      '12345678901234567890',
    ]),
    [0.09, 0.39, 0.13, 0.13, 0.13, 0.13],
    { medals: true },
  );
  assert.equal(automaticPages(), 0);
  assert.ok(pages.length > 1);
  const digits = calls.filter((call) => call.value === '12345678901234567890');
  assert.equal(digits.length, 50);
  assert.ok(digits.every((call) => call.fontSize === 13 && call.options.height >= 2 * 13));
  await pdf.end();
});

test('landscape A4 draw pages retain every main, repechage and bronze bout, scores and complete names', async () => {
  const { renderDraw } = await import('../apps/api/dist/modules/protocols/render-draw.js');
  const { portraitCategory, portraitTournament } = await import('./fixtures/portrait-protocol.mjs');
  for (const lang of ['ru', 'kk']) {
    for (const count of [1, 5, 6, 7, 16, 128]) {
      for (const finished of [false, true]) {
        const category = portraitCategory(
          count,
          finished,
          count <= 5 ? 'KNOCKOUT_FROM_FIVE' : 'TWO_FORMATS',
        );
        const text = (ru, kk) => (lang === 'kk' ? kk : ru);
        const pdf = new ProtocolPdf(portraitTournament([category]), text, 'DRAW', lang);
        const pages = [],
          calls = [],
          violations = [];
        pdf.doc.on('pageAdded', () =>
          pages.push({ width: pdf.doc.page.width, height: pdf.doc.page.height }),
        );
        const original = pdf.doc.text;
        pdf.doc.text = function (value, x, y, options) {
          calls.push(String(value));
          const height = options?.width
            ? this.heightOfString(String(value), { width: options.width })
            : 0;
          if (
            String(value).includes('ТестовыйСпортсмен') ||
            String(value).startsWith('Тестовый клуб')
          ) {
            if (
              height > options.height + 0.1 ||
              x < 36 ||
              x + options.width > this.page.width - 35 ||
              y + height > this.page.height - 55
            )
              violations.push({ value, x, y, height, options });
          }
          return original.call(this, value, x, y, options);
        };
        renderDraw(pdf, category, 'QA');
        await pdf.end();
        assert.ok(
          pages.every(
            (p) =>
              p.width > p.height &&
              Math.abs(p.width - 841.89) < 1 &&
              Math.abs(p.height - 595.28) < 1,
          ),
          `${count}/${lang}: landscape A4 only`,
        );
        assert.deepEqual(violations, [], `${count}/${lang}: no clipped names or clubs`);
        if (count <= 8)
          assert.ok(
            pages.length <= 3,
            'readable small categories use bounded sheets without clipping',
          );
        else if (count === 128) assert.ok(pages.length > 1);
        if (count === 128)
          assert.ok(
            pages.length <= 24,
            'large brackets paginate readable names and headers with a bounded sheet count',
          );
        for (const [i] of category.draw.snapshot.matches.entries())
          assert.ok(
            calls.some((label) => label === String(i + 1)),
            `missing bout ${i + 1}/${count}`,
          );
        if (finished) {
          assert.ok(
            calls.filter((label) => /^I \d+\s+W \d+\s+Y \d+\s+S \d+$/.test(label)).length >=
              category.draw.snapshot.matches.length * 2,
          );
          for (const entry of category.entries)
            assert.ok(
              calls.some((label) =>
                label.split('\n').includes(`${entry.lastName} ${entry.firstName}`),
              ),
            );
        }
      }
    }
  }
});

test('round-robin PDF uses the website opponent matrix and withholds unfinished places', async () => {
  const { portraitCategory, portraitTournament } = await import('./fixtures/portrait-protocol.mjs');
  const { paintRoundMatrix } =
    await import('../apps/api/dist/modules/protocols/pdf-round-matrix.js');
  for (const lang of ['ru', 'kk'])
    for (const finished of [false, true]) {
      const category = portraitCategory(2, finished);
      const text = (ru, kk) => (lang === 'kk' ? kk : ru);
      const pdf = new ProtocolPdf(portraitTournament([category]), text, 'QA', lang);
      pdf.section('QA');
      const tables = [];
      const original = pdf.table.bind(pdf);
      pdf.table = (head, rows, widths, options) => {
        tables.push({ head, rows });
        return original(head, rows, widths, options);
      };
      paintRoundMatrix(pdf, category);
      assert.equal(tables.length, 1);
      const { head, rows } = tables[0];
      assert.deepEqual(head.slice(3, 5), ['1', '2']);
      assert.equal(rows.length, 2);
      for (const row of rows) {
        assert.ok(row[2].includes('ТестовыйСпортсмен'));
        assert.ok(row[2].includes('Тестовый клуб'));
        const number = Number(row[0]);
        assert.equal(row[2 + number], '×');
        if (!finished) {
          assert.equal(row[1], '—');
          assert.equal(row[number === 1 ? 4 : 3], '—');
        }
      }
      if (finished) {
        assert.deepEqual(
          rows.map((r) => r[1]),
          ['1', '2'],
        );
        assert.equal(rows[0][Number(rows[1][0]) + 2], '1');
        assert.equal(rows[1][Number(rows[0][0]) + 2], '0');
        assert.equal(rows[0].at(-2), '1');
        assert.equal(rows[1].at(-1), '1');
      }
      await pdf.end();
    }
});

test('sixteen-person category keeps its full tree, repechage and medals on bounded readable sheets', async () => {
  const { portraitCategory, portraitTournament } = await import('./fixtures/portrait-protocol.mjs');
  const { renderDraw } = await import('../apps/api/dist/modules/protocols/render-draw.js');
  for (const lang of ['ru', 'kk'])
    for (const finished of [false, true]) {
      const c = portraitCategory(16, finished);
      c.entries.forEach((entry, i) => {
        entry.lastName = `Иванов${i}`;
        entry.firstName = 'Иван';
        entry.club = `Клуб ${i % 3}`;
      });
      const pdf = new ProtocolPdf(
        portraitTournament([c]),
        (ru, kk) => (lang === 'kk' ? kk : ru),
        'QA',
        lang,
      );
      let pages = 0;
      const calls = [];
      pdf.doc.on('pageAdded', () => pages++);
      const original = pdf.doc.text;
      pdf.doc.text = function (value, x, y, options) {
        calls.push(String(value));
        return original.call(this, value, x, y, options);
      };
      renderDraw(pdf, c, 'QA');
      await pdf.end();
      assert.ok(pages <= 5);
      for (const [i] of c.draw.snapshot.matches.entries()) assert.ok(calls.includes(String(i + 1)));
      for (const entry of c.entries)
        assert.ok(calls.includes(`${entry.lastName} ${entry.firstName}`));
      assert.ok(calls.includes(lang === 'kk' ? 'Қорытынды орындар' : 'Итоговые места'));
    }
});

test('participant continuation repeats column headings without the large tournament/category header', async () => {
  const { portraitCategory, portraitTournament } = await import('./fixtures/portrait-protocol.mjs');
  for (const lang of ['ru', 'kk']) {
    const first = portraitCategory(128, false);
    const second = { ...first, id: 'second-category' };
    const tournament = portraitTournament([first, second]);
    const pdf = new ProtocolPdf(
      tournament,
      (ru, kk) => (lang === 'kk' ? kk : ru),
      'PARTICIPANTS',
      lang,
    );
    const calls = [],
      pages = [];
    pdf.doc.on('pageAdded', () =>
      pages.push({ width: pdf.doc.page.width, height: pdf.doc.page.height }),
    );
    const original = pdf.doc.text;
    pdf.doc.text = function (value, x, y, options) {
      calls.push({ value: String(value), page: this.bufferedPageRange().count, x, y });
      return original.call(this, value, x, y, options);
    };
    const title = 'Participants · Same category name';
    pdf.setCategoryMetadata(first);
    pdf.section(title, '', true, true);
    const rows = Array.from({ length: 128 }, (_, index) => [
      String(index + 1),
      `Participant-${index + 1}`,
      '2012',
      'Club',
    ]);
    pdf.table(['№', 'Name', 'Year', 'Club'], rows, [0.06, 0.43, 0.14, 0.37], { grid: true });
    const firstPageCount = pages.length;
    assert.ok(firstPageCount > 1);
    assert.equal(calls.filter((row) => row.value === tournament.name).length, 1);
    assert.equal(
      calls.filter((row) => row.value === (lang === 'kk' ? 'Жалғасы' : 'Продолжение')).length,
      firstPageCount - 1,
    );
    assert.equal(calls.filter((row) => row.value === 'Name').length, firstPageCount);
    for (const row of rows) assert.equal(calls.filter((call) => call.value === row[1]).length, 1);
    pdf.setCategoryMetadata(second);
    pdf.section(title, '', true, true);
    pdf.table(['№', 'Name'], [['1', 'Next participant']], [0.1, 0.9]);
    assert.equal(
      calls.filter((row) => row.value === tournament.name).length,
      2,
      'new category gets its full header even when names match',
    );
    assert.ok(pages.every((page) => page.width > page.height));
    await pdf.end();
  }
});

test('3/15/30 category PDFs fit one/one/three sheets with every bout and full labels in RU/KK', async () => {
  const { portraitCategory, portraitTournament } = await import('./fixtures/portrait-protocol.mjs');
  const { renderDraw } = await import('../apps/api/dist/modules/protocols/render-draw.js');
  for (const lang of ['ru', 'kk'])
    for (const finished of [false, true])
      for (const [count, expectedPages] of [
        [3, 1],
        [15, 1],
        [30, 3],
      ]) {
        const category = portraitCategory(count, finished, 'KNOCKOUT_FROM_FIVE');
        category.entries.forEach((entry, i) => {
          entry.lastName = `QA${count}Спортсмен${i}`;
          entry.firstName = 'Әлихан';
          entry.club = `ТЕСТ клуб ${i % 5}`;
        });
        const pdf = new ProtocolPdf(
          portraitTournament([category]),
          (ru, kk) => (lang === 'kk' ? kk : ru),
          'DRAW',
          lang,
        );
        let pages = 0;
        const labels = [];
        const boxes = [];
        pdf.doc.on('pageAdded', () => pages++);
        const original = pdf.doc.text;
        pdf.doc.text = function (value, x, y, options) {
          const text = String(value);
          labels.push(text);
          if (/^QA\d+Спортсмен/.test(text) && !text.includes('\n')) {
            const measured = this.heightOfString(text, { width: options.width });
            assert.ok(measured <= options.height + 0.1, `${count}/${lang}: complete name fits`);
            assert.ok(
              y + measured <= this.page.height - 55,
              `${count}/${lang}: name stays above footer`,
            );
          }
          return original.call(this, value, x, y, options);
        };
        const rect = pdf.doc.rect;
        pdf.doc.rect = function (x, y, w, h) {
          if (h > 35 && h < 45 && w > 100) boxes.push({ x, y, w, h, page: pages });
          return rect.call(this, x, y, w, h);
        };
        renderDraw(pdf, category, 'QA');
        await pdf.end();
        assert.equal(pages, expectedPages, `${count}/${lang}/${finished}: bounded category pages`);
        for (const [i] of category.draw.snapshot.matches.entries())
          assert.ok(labels.includes(String(i + 1)), `bout ${i + 1} retained`);
        for (const entry of category.entries)
          assert.ok(
            labels.some((label) =>
              label.split('\n').includes(`${entry.lastName} ${entry.firstName}`),
            ),
          );
        if (count === 30) {
          assert.ok(
            labels.some((label) => label.includes(lang === 'ru' ? 'Лист 2/3' : 'Парақ 2/3')),
          );
          assert.ok(
            labels.some((label) => label.includes(lang === 'ru' ? 'Лист 3/3' : 'Парақ 3/3')),
          );
        }
        if (count > 4) {
          const firstColumn = boxes.filter((b) => b.page === 1 && b.x < 70).slice(0, 16);
          assert.ok(firstColumn.length >= 8, 'complete opening column including BYE');
          assert.ok(
            firstColumn.every(
              (b) =>
                Math.abs(b.x - firstColumn[0].x) < 0.01 && Math.abs(b.w - firstColumn[0].w) < 0.01,
            ),
            'BYE and physical cards share the same edges',
          );
        }
      }
});
