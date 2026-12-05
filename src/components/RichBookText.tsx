import React from 'react';

interface RichBookTextProps {
  text: string;
  highlightQuery?: string;
  activeFootnote?: number | null;
  onFootnoteClick?: (fnNumber: number) => void;
}

function renderHighlightedSegment(segment: string, query?: string, keyPrefix = ''): React.ReactNode {
  if (!query || !query.trim()) {
    return segment;
  }
  const escaped = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = segment.split(regex);
  return parts.map((part, i) => {
    if (i % 2 === 1) {
      return (
        <mark
          key={`${keyPrefix}-m-${i}`}
          className="bg-[#8C2D19]/15 text-[#8C2D19] px-0.5 rounded-xs font-medium"
        >
          {part}
        </mark>
      );
    }
    return <React.Fragment key={`${keyPrefix}-t-${i}`}>{part}</React.Fragment>;
  });
}

export const RichBookText: React.FC<RichBookTextProps> = ({
  text,
  highlightQuery,
  activeFootnote,
  onFootnoteClick,
}) => {
  const parts = text.split(/(\[fn:\d+\])/g);

  return (
    <>
      {parts.map((part, idx) => {
        const fnMatch = /^\[fn:(\d+)\]$/.exec(part);
        if (fnMatch) {
          const fnNum = Number(fnMatch[1]);
          const isActive = activeFootnote === fnNum;
          return (
            <sup key={`fn-${idx}`} className="mx-0.5">
              <button
                type="button"
                onClick={() => onFootnoteClick?.(fnNum)}
                className={`inline-flex items-center justify-center min-w-[1.1rem] px-1 text-[11px] font-mono tabular-nums rounded transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#8C2D19] text-white'
                    : 'text-[#8C2D19] hover:bg-[#8C2D19]/12 font-semibold'
                }`}
                title={`Voir la note ${fnNum}`}
              >
                {fnNum}
              </button>
            </sup>
          );
        }
        return (
          <React.Fragment key={`seg-${idx}`}>
            {renderHighlightedSegment(part, highlightQuery, `s-${idx}`)}
          </React.Fragment>
        );
      })}
    </>
  );
};
