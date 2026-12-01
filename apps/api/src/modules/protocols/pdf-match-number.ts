import { ProtocolPdf, ink } from './pdf-document.js';

/** Reserved inside the chart column so numbers never enter margins or adjacent rounds. */
export const matchNumberGutter = 24;

export function paintMatchNumber(
  pdf: ProtocolPdf,
  number: number,
  x: number,
  y: number,
  height: number,
) {
  const d = pdf.doc;
  const top = y + height / 2 - 12;
  d.roundedRect(x, top, matchNumberGutter - 3, 24, 3).fillAndStroke('#ffffff', ink.navy);
  d.font('Bold')
    .fontSize(6)
    .fillColor(ink.muted)
    .text('№', x, top + 2, {
      width: matchNumberGutter - 3,
      height: 8,
      align: 'center',
    });
  d.font('Bold')
    .fontSize(8)
    .fillColor('#c8102e')
    .text(String(number), x, top + 11, {
      width: matchNumberGutter - 3,
      height: 11,
      align: 'center',
    });
}
