import React from 'react';

export function splitSuperscriptTokens(text: string): Array<{ text: string; sup: boolean }> {
  if (!text) return [];
  const regex = /(\^[^^\n\s]{1,14}\^)/g;
  const parts = text.split(regex);
  const out: Array<{ text: string; sup: boolean }> = [];
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('^') && part.endsWith('^') && part.length > 2) {
      out.push({ text: part.slice(1, -1), sup: true });
    } else {
      out.push({ text: part, sup: false });
    }
  }
  return out;
}

export const SuperscriptText: React.FC<{ text: string }> = ({ text }) => {
  const tokens = splitSuperscriptTokens(text);
  return (
    <>
      {tokens.map((tok, idx) =>
        tok.sup ? (
          <sup key={idx} className="text-[0.74em] leading-none align-super font-normal">
            {tok.text}
          </sup>
        ) : (
          <React.Fragment key={idx}>{tok.text}</React.Fragment>
        )
      )}
    </>
  );
};

export const SvgSuperscriptTspans: React.FC<{
  text: string;
  supSize?: string;
  dyUp?: number;
}> = ({ text, supSize = '0.72em', dyUp = 3 }) => {
  const tokens = splitSuperscriptTokens(text);
  let prevWasSup = false;

  return (
    <>
      {tokens.map((tok, idx) => {
        if (tok.sup) {
          const dy = prevWasSup ? 0 : -dyUp;
          prevWasSup = true;
          return (
            <tspan key={idx} dy={dy} fontSize={supSize}>
              {tok.text}
            </tspan>
          );
        }
        const dy = prevWasSup ? dyUp : 0;
        prevWasSup = false;
        return (
          <tspan key={idx} dy={dy}>
            {tok.text}
          </tspan>
        );
      })}
    </>
  );
};

export function renderSvgSuperscriptMarkup(rawText: string, dyUp = 3): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const tokens = splitSuperscriptTokens(rawText);
  let prevWasSup = false;
  return tokens
    .map((tok) => {
      if (tok.sup) {
        const dyAttr = prevWasSup ? '' : ` dy="-${dyUp}"`;
        prevWasSup = true;
        return `<tspan${dyAttr} font-size="72%">${esc(tok.text)}</tspan>`;
      }
      const dyAttr = prevWasSup ? ` dy="${dyUp}"` : '';
      prevWasSup = false;
      return dyAttr ? `<tspan${dyAttr}>${esc(tok.text)}</tspan>` : esc(tok.text);
    })
    .join('');
}
