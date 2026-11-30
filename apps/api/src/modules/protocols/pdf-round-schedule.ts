import type { Slot } from '@judo/engine/draw';
import { scoreboardScores, type MatchState } from '@judo/engine/match';
import { categoryResults, type ProtocolCategory } from './protocol-model.js';
import { drawPlaces } from './pdf-draw-places.js';
import { ProtocolPdf } from './pdf-document.js';

/** Uses the stored draw order and confirmed records; empty cells remain writable on paper. */
export function paintRoundSchedule(
  pdf: ProtocolPdf,
  category: ProtocolCategory,
  name: (slot: Slot | null) => string,
  resultLabel: (id: string) => string,
  poolId?: string,
) {
  const data = categoryResults(category);
  if (!data) return;
  const t = pdf.text;
  pdf.line(t('Порядок встреч', 'Кездесулердің тәртібі'), 12);
  pdf.table(
    [
      '№',
      t('Белое кимоно', 'Ақ кимоно'),
      t('Синее кимоно', 'Көк кимоно'),
      t('Счёт / исход', 'Есеп / нәтиже'),
      t('Победитель', 'Жеңімпаз'),
    ],
    data.draw.matches
      .filter((match) => !poolId || match.pool === poolId)
      .map((match) => {
        const record = category.draw!.contests.find((row) => row.key === match.id);
        const confirmed = record?.status === 'CONFIRMED';
        const winner = confirmed
          ? category.entries.find((entry) => entry.id === record.winnerEntryId)
          : undefined;
        let result = confirmed ? resultLabel(match.id) : '';
        if (confirmed && record.state) {
          const state = record.state as unknown as MatchState;
          const score = (side: 'WHITE' | 'BLUE') => {
            const values = scoreboardScores(state, side);
            return `${values.IPPON}/${values.WAZA_ARI}/${values.YUKO}/${values.SHIDO}`;
          };
          result = `${score('WHITE')} : ${score('BLUE')}\n${result}`;
        }
        return [
          String(data.draw.matches.findIndex((row) => row.id === match.id) + 1),
          name(match.white),
          name(match.blue),
          result,
          winner ? `${winner.lastName} ${winner.firstName}` : '',
        ];
      }),
    [0.05, 0.27, 0.27, 0.19, 0.22],
    { printGrid: true, horizontalPadding: 4, strongColumn: 1 },
  );
  pdf.line(
    t(
      'Оценки: I / W / Y / S. Пустая ячейка — результат не подтверждён.',
      'Бағалар: I / W / Y / S. Бос ұяшық — нәтиже расталмаған.',
    ),
    7,
  );
}

export function paintRoundPlaces(pdf: ProtocolPdf, category: ProtocolCategory) {
  const places = drawPlaces(category);
  pdf.line(pdf.text('Итоговые места', 'Қорытынды орындар'), 12);
  pdf.table(
    [pdf.text('Место', 'Орын'), pdf.text('Спортсмен / клуб', 'Спортшы / клуб')],
    places.rows.map((row) => [
      String(row.place),
      row.entry ? `${row.entry.lastName} ${row.entry.firstName}\n${row.entry.club}` : '',
    ]),
    [0.08, 0.92],
    { printGrid: true, horizontalPadding: 4 },
  );
  pdf.line(
    places.complete
      ? pdf.text('Результаты подтверждены', 'Нәтижелер расталған')
      : pdf.text(
          'Места заполняются после подтверждения категории',
          'Орындар санат расталғаннан кейін толтырылады',
        ),
    7,
  );
}
