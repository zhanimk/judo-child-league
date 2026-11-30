import { ConflictException } from '@nestjs/common';
import { ProtocolPdf } from './pdf-document.js';
import { categoryResults, teamStandings, type ProtocolTournament } from './protocol-model.js';
import { requireTeamResults } from './protocol-readiness.js';

/** Final medalists and team medals share the same validated, immutable source snapshot. */
export function renderResults(
  tournament: ProtocolTournament,
  lang: 'ru' | 'kk',
  scope: 'ALL' | 'SELECTED',
) {
  if (!tournament.categories.length) throw new ConflictException('NO_ACTIVE_CATEGORIES');
  requireTeamResults(tournament.categories);
  const text = (ru: string, kk: string) => (lang === 'kk' ? kk : ru);
  const scopeLabel =
    scope === 'ALL'
      ? text('Все участвующие категории', 'Барлық қатысушы санаттар')
      : text('Выбранные категории', 'Таңдалған санаттар');
  const title = text('Результаты', 'Нәтижелер') + ' · ' + scopeLabel;
  const pdf = new ProtocolPdf(tournament, text, title, lang);
  const subtitle = `${tournament.startDate} — ${tournament.endDate} · ${scopeLabel}`;
  pdf.section(title, subtitle);
  pdf.notice(text('РЕЗУЛЬТАТЫ ПОДТВЕРЖДЕНЫ', 'НӘТИЖЕЛЕР РАСТАЛҒАН'), true);
  pdf.line(text('Призёры по категориям', 'Санаттар бойынша жүлдегерлер'), 12);
  const medalists = tournament.categories.flatMap((category) => {
    const places = categoryResults(category)!.places!.filter((place) => place.place <= 3);
    if (!places.length)
      return [[category.name, '—', text('Нет присуждённых мест', 'Орындар берілмеген'), '—']];
    return places.map((place) => {
      const entry = category.entries.find((entry) => entry.id === place.entryId)!;
      return [
        category.name,
        String(place.place),
        `${entry.lastName} ${entry.firstName}`,
        entry.club,
      ];
    });
  });
  pdf.table(
    [
      text('Категория', 'Санат'),
      text('Место', 'Орын'),
      text('Спортсмен', 'Спортшы'),
      text('Клуб', 'Клуб'),
    ],
    medalists,
    [0.26, 0.08, 0.38, 0.28],
    { compact: true, strongColumn: 2, horizontalPadding: 6 },
  );
  const summary = teamStandings(tournament.categories);
  pdf.section(text('Итоговый командный зачёт', 'Қорытынды командалық есеп'), subtitle);
  pdf.line(
    text(
      'Порядок: золото, серебро, бронза. Равные показатели — общее место. Баллы не применяются.',
      'Рет: алтын, күміс, қола. Көрсеткіштер тең болса — ортақ орын. Ұпайлар қолданылмайды.',
    ),
  );
  pdf.table(
    [
      text('Место', 'Орын'),
      text('Команда', 'Команда'),
      text('Золото', 'Алтын'),
      text('Серебро', 'Күміс'),
      text('Бронза', 'Қола'),
      text('Всего', 'Барлығы'),
    ],
    summary.teams.map((team) => [
      String(team.rank ?? '—'),
      team.club,
      String(team.gold),
      String(team.silver),
      String(team.bronze),
      String(team.gold + team.silver + team.bronze),
    ]),
    [0.09, 0.39, 0.13, 0.13, 0.13, 0.13],
    { medals: true },
  );
  pdf.line(text('Категории, включённые в документ', 'Құжатқа енгізілген санаттар'), 12);
  pdf.table(
    [text('Категория', 'Санат'), text('Версия сетки', 'Тор нұсқасы')],
    tournament.categories.map((category) => [category.name, String(category.draw!.version)]),
    [0.8, 0.2],
    { compact: true, strongColumn: 0 },
  );
  return pdf.end();
}
