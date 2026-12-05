import React, { useMemo } from 'react';
import { GitFork, ArrowUpRight } from 'lucide-react';
import type { GenealogyEdge, PersonNode } from '../types/book';

interface InlineStemmaPreviewProps {
  title: string;
  persons: PersonNode[];
  edges: GenealogyEdge[];
  onOpenInStudio: (focusPersonId?: string) => void;
}

export const InlineStemmaPreview: React.FC<InlineStemmaPreviewProps> = ({
  title,
  persons,
  edges,
  onOpenInStudio,
}) => {
  const { viewBox, scaledNodes, nodeMap } = useMemo(() => {
    if (persons.length === 0) {
      return {
        viewBox: '0 0 800 300',
        scaledNodes: [] as PersonNode[],
        nodeMap: new Map<string, PersonNode>(),
      };
    }

    const xs = persons.map((p) => p.x);
    const ys = persons.map((p) => p.y);
    const minX = Math.min(...xs) - 120;
    const maxX = Math.max(...xs) + 140;
    const minY = Math.min(...ys) - 60;
    const maxY = Math.max(...ys) + 80;

    const map = new Map<string, PersonNode>();
    persons.forEach((p) => map.set(p.id, p));

    return {
      viewBox: `${minX} ${minY} ${Math.max(400, maxX - minX)} ${Math.max(240, maxY - minY)}`,
      scaledNodes: persons,
      nodeMap: map,
    };
  }, [persons]);

  return (
    <figure className="my-8 border border-stone-200 bg-[#F7F4EE] rounded-lg overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-stone-200 bg-[#F2EDE3]">
        <div className="flex items-center gap-2 min-w-0">
          <GitFork className="w-4 h-4 text-[#8C2D19] shrink-0" />
          <figcaption className="text-sm font-medium text-stone-800 truncate">
            {title}
          </figcaption>
          <span className="text-xs text-stone-500 font-mono tabular-nums whitespace-nowrap shrink-0">
            · {persons.length} individus
          </span>
        </div>
        <button
          type="button"
          onClick={() => onOpenInStudio(persons[0]?.id)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#8C2D19] bg-white border border-stone-200 rounded-md hover:border-[#8C2D19]/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span>Ouvrir dans l’atelier</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {persons.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-stone-500">
          Aucun nœud généalogique associé pour l’instant. Ouvrez l’atelier ou lancez la transcription IA.
        </div>
      ) : (
        <div className="w-full overflow-x-auto p-3">
          <svg
            viewBox={viewBox}
            className="w-full h-auto max-h-[420px] select-none"
            role="img"
            aria-label={title}
          >
            <defs>
              <marker
                id="inline-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#8C2D19" />
              </marker>
            </defs>

            {edges.map((edge) => {
              const s = nodeMap.get(edge.sourceId);
              const t = nodeMap.get(edge.targetId);
              if (!s || !t) return null;

              const isMarriage = edge.type === 'marriage';
              const isUncertain = edge.type === 'parent_child_uncertain';
              const isIndirect = edge.type === 'descent_indirect';

              const sx = s.x + 85;
              const sy = s.y + 24;
              const tx = t.x + 85;
              const ty = t.y + 24;

              if (isMarriage) {
                const mx = (sx + tx) / 2;
                const my = (sy + ty) / 2;
                return (
                  <g key={edge.id}>
                    <line
                      x1={sx}
                      y1={sy}
                      x2={tx}
                      y2={ty}
                      stroke="#78716C"
                      strokeWidth={1.3}
                    />
                    <rect
                      x={mx - 10}
                      y={my - 9}
                      width={20}
                      height={18}
                      rx={3}
                      fill="#F7F4EE"
                    />
                    <text
                      x={mx}
                      y={my + 4}
                      textAnchor="middle"
                      fontSize="13"
                      fill="#8C2D19"
                      fontFamily="Cormorant Garamond, serif"
                      fontWeight="700"
                    >
                      ∞
                    </text>
                  </g>
                );
              }

              const midY = (sy + ty) / 2;
              const pathD = isIndirect
                ? `M ${sx} ${sy + 18} L ${tx} ${ty - 20}`
                : `M ${sx} ${sy + 18} L ${sx} ${midY} L ${tx} ${midY} L ${tx} ${ty - 18}`;

              return (
                <path
                  key={edge.id}
                  d={pathD}
                  fill="none"
                  stroke={isIndirect ? '#8C2D19' : isUncertain ? '#78716C' : '#292524'}
                  strokeWidth={isIndirect ? 1.6 : 1.4}
                  strokeDasharray={isIndirect ? '3 4' : isUncertain ? '6 4' : undefined}
                  markerEnd={isIndirect ? 'url(#inline-arrow)' : undefined}
                />
              );
            })}

            {scaledNodes.map((node) => (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                onClick={() => onOpenInStudio(node.id)}
                className="cursor-pointer group"
              >
                <rect
                  x={0}
                  y={0}
                  width={170}
                  height={48}
                  rx={5}
                  fill="#FFFFFF"
                  stroke={node.isUncertain ? '#A8A29E' : '#D6CEBE'}
                  strokeDasharray={node.isUncertain ? '4 3' : undefined}
                  strokeWidth={1.2}
                />
                <text
                  x={85}
                  y={18}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="600"
                  fill="#1C1917"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                >
                  {node.canonicalName.length > 26
                    ? `${node.canonicalName.slice(0, 24)}…`
                    : node.canonicalName}
                </text>
                <text
                  x={85}
                  y={34}
                  textAnchor="middle"
                  fontSize="8.5"
                  fill="#57534E"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {(node.titles || node.dates || node.notes || node.gens || '').slice(0, 28)}
                </text>
              </g>
            ))}
          </svg>
        </div>
      )}
    </figure>
  );
};
