'use client';
import { useLanguage } from '../../shared/i18n/provider';
import type { InformationContent } from '../tournaments/tournament-information';
import './information.css';

export function InformationView({ content }: { content: InformationContent }) {
  const { text } = useLanguage();
  let mapUrl = '';
  try {
    const url = new URL(content.mapUrl);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password)
      mapUrl = url.href;
  } catch {
    /* An incomplete draft link has no clickable preview. */
  }
  const sections = content.description
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean);
  return (
    <div className="tournament-information">
      {(content.weighing || content.address || mapUrl) && (
        <div className="information-facts">
          {content.weighing && (
            <section className="information-fact">
              <h2>{text('Взвешивание', 'Салмақ өлшеу')}</h2>
              <p className="information-text">{content.weighing}</p>
            </section>
          )}
          {(content.address || mapUrl) && (
            <section className="information-fact">
              <h2>{text('Место проведения', 'Өтетін орны')}</h2>
              {content.address && <p className="information-text">{content.address}</p>}
              {mapUrl && (
                <a
                  className="information-link"
                  href={mapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {text('Открыть на карте ↗', 'Картадан ашу ↗')}
                </a>
              )}
            </section>
          )}
        </div>
      )}
      <div
        className={
          content.imageData && sections.length
            ? 'information-layout information-layout-poster'
            : 'information-layout'
        }
      >
        {sections.length > 0 && (
          <article className="information-program">
            <h2>{text('Описание соревнования', 'Жарыс сипаттамасы')}</h2>
            {sections.map((section, index) => {
              const [first, ...body] = section.split('\n');
              return /^\d+[.)]\s/.test(first!) ? (
                <section className="information-program-section" key={index}>
                  <h3>{first}</h3>
                  {body.length > 0 && <p className="information-text">{body.join('\n')}</p>}
                </section>
              ) : (
                <p className="information-text" key={index}>
                  {section}
                </p>
              );
            })}
          </article>
        )}
        {content.imageData && (
          <aside className="information-poster">
            <h2>{text('Положение соревнования', 'Жарыс ережесі')}</h2>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="information-image"
              src={content.imageData}
              alt={text(
                'Афиша турнира с положением о соревновании',
                'Жарыс ережесі бар турнир афишасы',
              )}
            />
            <a className="information-link" href={content.imageData} download="regulation.jpg">
              {text('Скачать положение', 'Ережені жүктеу')}
            </a>
          </aside>
        )}
      </div>
      {!Object.values(content).some(Boolean) && (
        <p>{text('Информация пока не добавлена.', 'Ақпарат әлі қосылмаған.')}</p>
      )}
    </div>
  );
}
