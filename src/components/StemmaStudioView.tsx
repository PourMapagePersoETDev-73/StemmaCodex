import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookmarkPlus,
  Check,
  Download,
  GitFork,
  ImageDown,
  Layers,
  Link2,
  Maximize2,
  Merge,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { BookProject, EdgeType, GenealogyEdge, PersonNode, RecomposedTree } from '../types/book';
import { renderSvgSuperscriptMarkup, SuperscriptText } from './SuperscriptText';

interface StemmaStudioViewProps {
  book: BookProject;
  initialScope: string; // 'unified', pageId, or 'tree:<id>'
  focusPersonId?: string | null;
  onJumpToPage: (pageId: string) => void;
  onCreatePerson: (payload: Omit<PersonNode, 'id'>) => Promise<PersonNode>;
  onUpdatePerson: (personId: string, payload: Partial<Omit<PersonNode, 'id'>>) => Promise<void>;
  onBatchPositions: (positions: Array<{ id: string; x: number; y: number }>) => Promise<void>;
  onDeletePerson: (personId: string) => Promise<void>;
  onMergePersons: (keepId: string, mergeId: string) => Promise<void>;
  onCreateEdge: (payload: {
    sourceId: string;
    targetId: string;
    type: EdgeType;
    label?: string;
    pageId?: string;
  }) => Promise<void>;
  onUpdateEdge: (
    edgeId: string,
    payload: { type?: EdgeType; label?: string; swap?: boolean }
  ) => Promise<void>;
  onDeleteEdge: (edgeId: string) => Promise<void>;
  onSaveRecomposedTree: (payload: {
    title: string;
    description?: string;
    nodeIds: string[];
  }) => Promise<RecomposedTree>;
  onDeleteRecomposedTree: (treeId: string) => Promise<void>;
}

const NODE_W = 204;
const NODE_H = 74;

const EDGE_TYPE_LABELS: Record<EdgeType, string> = {
  parent_child_certain: 'Filiation attestée (trait plein)',
  parent_child_uncertain: 'Hypothèse / filiation probable (pointillés)',
  descent_indirect: 'Ascendance indirecte (pointillés rouges)',
  marriage: 'Alliance / Mariage (∞)',
  adoption: 'Adoption (trait d’adoption)',
  research_hypothesis: 'Hypothèse de recherche (pointillés verts)',
};

function computeHierarchicalLayout(
  nodes: PersonNode[],
  edges: GenealogyEdge[]
): Array<{ id: string; x: number; y: number }> {
  if (nodes.length === 0) return [];
  const nodeIds = new Set(nodes.map((n) => n.id));
  const parentMap = new Map<string, string[]>();
  const childMap = new Map<string, string[]>();
  const spousePairs = new Map<string, string[]>();

  nodes.forEach((n) => {
    parentMap.set(n.id, []);
    childMap.set(n.id, []);
    spousePairs.set(n.id, []);
  });

  for (const e of edges) {
    if (!nodeIds.has(e.sourceId) || !nodeIds.has(e.targetId)) continue;
    if (e.type === 'marriage') {
      spousePairs.get(e.sourceId)?.push(e.targetId);
      spousePairs.get(e.targetId)?.push(e.sourceId);
    } else {
      childMap.get(e.sourceId)?.push(e.targetId);
      parentMap.get(e.targetId)?.push(e.sourceId);
    }
  }

  const tier = new Map<string, number>();
  const roots = nodes.filter((n) => (parentMap.get(n.id)?.length ?? 0) === 0);
  const queue: string[] = roots.map((r) => r.id);
  roots.forEach((r) => tier.set(r.id, 0));

  let safety = 0;
  while (queue.length > 0 && safety < nodes.length * 10) {
    safety++;
    const curr = queue.shift()!;
    const currTier = tier.get(curr) ?? 0;

    for (const sp of spousePairs.get(curr) ?? []) {
      if (!tier.has(sp)) {
        tier.set(sp, currTier);
        queue.push(sp);
      }
    }

    for (const ch of childMap.get(curr) ?? []) {
      const nextTier = currTier + 1;
      if ((tier.get(ch) ?? -1) < nextTier) {
        tier.set(ch, nextTier);
        queue.push(ch);
      }
    }
  }

  nodes.forEach((n) => {
    if (!tier.has(n.id)) tier.set(n.id, 0);
  });

  for (let pass = 0; pass < 3; pass++) {
    for (const e of edges) {
      if (e.type === 'marriage' && nodeIds.has(e.sourceId) && nodeIds.has(e.targetId)) {
        const t = Math.max(tier.get(e.sourceId) ?? 0, tier.get(e.targetId) ?? 0);
        tier.set(e.sourceId, t);
        tier.set(e.targetId, t);
      }
    }
  }

  const byTier = new Map<number, PersonNode[]>();
  for (const n of nodes) {
    const t = tier.get(n.id) ?? 0;
    const list = byTier.get(t) ?? [];
    list.push(n);
    byTier.set(t, list);
  }

  const result: Array<{ id: string; x: number; y: number }> = [];
  const sortedTiers = Array.from(byTier.keys()).sort((a, b) => a - b);

  for (const t of sortedTiers) {
    const row = byTier.get(t) ?? [];
    row.sort((a, b) => a.x - b.x);
    row.forEach((n, idx) => {
      result.push({
        id: n.id,
        x: 60 + idx * (NODE_W + 38),
        y: 60 + t * (NODE_H + 64),
      });
    });
  }
  return result;
}

export const StemmaStudioView: React.FC<StemmaStudioViewProps> = ({
  book,
  initialScope,
  focusPersonId,
  onJumpToPage,
  onCreatePerson,
  onUpdatePerson,
  onBatchPositions,
  onDeletePerson,
  onMergePersons,
  onCreateEdge,
  onUpdateEdge,
  onDeleteEdge,
  onSaveRecomposedTree,
  onDeleteRecomposedTree,
}) => {
  const [scope, setScope] = useState<string>(initialScope || 'unified');
  const [composedPageIds, setComposedPageIds] = useState<string[]>(() =>
    book.pages.map((p) => p.id)
  );
  const [showComposerPicker, setShowComposerPicker] = useState(false);

  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(focusPersonId ?? null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [edgeLabelDraft, setEdgeLabelDraft] = useState('');
  const [canvasFilter, setCanvasFilter] = useState('');

  // Linking mode state
  const [linkMode, setLinkMode] = useState(false);
  const [linkType, setLinkType] = useState<EdgeType>('research_hypothesis');
  const [linkSourceId, setLinkSourceId] = useState<string | null>(null);

  // Bridge / Merge drawer
  const [showBridgePanel, setShowBridgePanel] = useState(false);
  const [bridgeKeepId, setBridgeKeepId] = useState<string>('');
  const [bridgeMergeId, setBridgeMergeId] = useState<string>('');
  const [bridgeEdgeType, setBridgeEdgeType] = useState<EdgeType>('research_hypothesis');
  const [bridgeEdgeLabel, setBridgeEdgeLabel] = useState('rapprochement proposé');

  // Save Recomposed Tree modal
  const [showSaveTreeModal, setShowSaveTreeModal] = useState(false);
  const [newTreeTitle, setNewTreeTitle] = useState('');
  const [newTreeDesc, setNewTreeDesc] = useState('');

  // Add person modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newGens, setNewGens] = useState('');
  const [newTitles, setNewTitles] = useState('');
  const [newDates, setNewDates] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [newUncertain, setNewUncertain] = useState(false);

  // Pan / Zoom & Drag state
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [pan, setPan] = useState({ x: 30, y: 20 });
  const [zoom, setZoom] = useState(0.85);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragPositions, setDragPositions] = useState<Record<string, { x: number; y: number }>>({});
  const dragOriginRef = useRef({ pointerX: 0, pointerY: 0, nodeX: 0, nodeY: 0 });

  const selectedPerson = useMemo(
    () => book.persons.find((p) => p.id === selectedPersonId) ?? null,
    [book.persons, selectedPersonId]
  );
  const selectedEdge = useMemo(
    () => book.edges.find((e) => e.id === selectedEdgeId) ?? null,
    [book.edges, selectedEdgeId]
  );

  useEffect(() => {
    setEdgeLabelDraft(selectedEdge?.label || '');
  }, [selectedEdge?.id, selectedEdge?.label]);

  const [editForm, setEditForm] = useState({
    canonicalName: '',
    gens: '',
    titles: '',
    dates: '',
    notes: '',
    isUncertain: false,
  });

  type PersonTextField = 'canonicalName' | 'gens' | 'titles' | 'dates' | 'notes';
  const [activeEditField, setActiveEditField] = useState<PersonTextField>('dates');
  const editFieldRefs = useRef<Partial<Record<PersonTextField, HTMLInputElement | HTMLTextAreaElement | null>>>({});
  const [activeAddField, setActiveAddField] = useState<PersonTextField>('dates');
  const addFieldRefs = useRef<Partial<Record<PersonTextField, HTMLInputElement | null>>>({});

  const insertInEditField = (
    snippet: string,
    options?: { preferredField?: PersonTextField; wrapPrefix?: string; wrapSuffix?: string; fallbackInner?: string }
  ) => {
    const field: PersonTextField = options?.preferredField ?? activeEditField ?? 'dates';
    const el = editFieldRefs.current[field];
    const current = editForm[field] || '';
    if (!el) {
      const nextVal = options?.wrapPrefix
        ? `${current}${options.wrapPrefix}${options.fallbackInner || 'e'}${options.wrapSuffix || ''}`
        : `${current}${snippet}`;
      setEditForm((f) => ({ ...f, [field]: nextVal }));
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const selected = current.slice(start, end);
    let inserted = snippet;
    let nextSelStart = start + snippet.length;
    let nextSelEnd = nextSelStart;

    if (options?.wrapPrefix) {
      const suffix = options.wrapSuffix ?? options.wrapPrefix;
      const inner = selected || options.fallbackInner || 'e';
      inserted = `${options.wrapPrefix}${inner}${suffix}`;
      nextSelStart = start + options.wrapPrefix.length;
      nextSelEnd = nextSelStart + inner.length;
    }

    const next = current.slice(0, start) + inserted + current.slice(end);
    setEditForm((f) => ({ ...f, [field]: next }));
    setActiveEditField(field);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextSelStart, nextSelEnd);
    });
  };

  const insertInAddField = (
    snippet: string,
    options?: { preferredField?: PersonTextField; wrapPrefix?: string; wrapSuffix?: string; fallbackInner?: string }
  ) => {
    const field: PersonTextField = options?.preferredField ?? activeAddField ?? 'dates';
    const setters: Record<PersonTextField, (val: string) => void> = {
      canonicalName: setNewName,
      gens: setNewGens,
      titles: setNewTitles,
      dates: setNewDates,
      notes: setNewNotes,
    };
    const values: Record<PersonTextField, string> = {
      canonicalName: newName,
      gens: newGens,
      titles: newTitles,
      dates: newDates,
      notes: newNotes,
    };
    const el = addFieldRefs.current[field];
    const current = values[field] || '';
    if (!el) {
      const nextVal = options?.wrapPrefix
        ? `${current}${options.wrapPrefix}${options.fallbackInner || 'e'}${options.wrapSuffix || ''}`
        : `${current}${snippet}`;
      setters[field](nextVal);
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const selected = current.slice(start, end);
    let inserted = snippet;
    let nextSelStart = start + snippet.length;
    let nextSelEnd = nextSelStart;

    if (options?.wrapPrefix) {
      const suffix = options.wrapSuffix ?? options.wrapPrefix;
      const inner = selected || options.fallbackInner || 'e';
      inserted = `${options.wrapPrefix}${inner}${suffix}`;
      nextSelStart = start + options.wrapPrefix.length;
      nextSelEnd = nextSelStart + inner.length;
    }

    const next = current.slice(0, start) + inserted + current.slice(end);
    setters[field](next);
    setActiveAddField(field);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextSelStart, nextSelEnd);
    });
  };

  useEffect(() => {
    if (selectedPerson) {
      setEditForm({
        canonicalName: selectedPerson.canonicalName,
        gens: selectedPerson.gens || '',
        titles: selectedPerson.titles || '',
        dates: selectedPerson.dates || '',
        notes: selectedPerson.notes || '',
        isUncertain: Boolean(selectedPerson.isUncertain),
      });
    }
  }, [selectedPerson]);

  useEffect(() => {
    setScope(initialScope || 'unified');
  }, [initialScope]);

  // Visible persons & edges based on scope ('unified', 'composed', 'tree:<id>', or pageId)
  const { visiblePersons, visibleEdges } = useMemo(() => {
    if (scope === 'unified') {
      return {
        visiblePersons: book.persons,
        visibleEdges: book.edges,
      };
    }
    if (scope === 'composed') {
      const selectedSet = new Set(composedPageIds);
      const persons = book.persons.filter((p) => p.pageRefs.some((r) => selectedSet.has(r)));
      const ids = new Set(persons.map((p) => p.id));
      const edges = book.edges.filter((e) => ids.has(e.sourceId) && ids.has(e.targetId));
      return { visiblePersons: persons, visibleEdges: edges };
    }
    if (scope.startsWith('tree:')) {
      const treeId = scope.slice(5);
      const tree = book.recomposedTrees.find((t) => t.id === treeId);
      if (tree) {
        const ids = new Set(tree.nodeIds);
        const persons = book.persons.filter((p) => ids.has(p.id));
        const edges = book.edges.filter((e) => ids.has(e.sourceId) && ids.has(e.targetId));
        return { visiblePersons: persons, visibleEdges: edges };
      }
    }
    const persons = book.persons.filter((p) => p.pageRefs.includes(scope));
    const ids = new Set(persons.map((p) => p.id));
    const edges = book.edges.filter(
      (e) => e.pageId === scope || (ids.has(e.sourceId) && ids.has(e.targetId))
    );
    return { visiblePersons: persons, visibleEdges: edges };
  }, [book.persons, book.edges, book.recomposedTrees, scope, composedPageIds]);

  const isMultiPageCanvas = scope === 'unified' || scope === 'composed' || scope.startsWith('tree:');

  const getNodePos = useCallback(
    (person: PersonNode) => {
      const override = dragPositions[person.id];
      if (override) return override;
      if (isMultiPageCanvas) {
        const isOnlyPage336 =
          person.pageRefs.length === 1 && person.pageRefs[0] === 'page-336';
        if (isOnlyPage336 && person.x < 1200) {
          return { x: person.x + 1520, y: person.y };
        }
      }
      return { x: person.x, y: person.y };
    },
    [dragPositions, isMultiPageCanvas]
  );

  const centerOnPerson = useCallback(
    (personId: string) => {
      const target = book.persons.find((p) => p.id === personId);
      const vp = viewportRef.current;
      if (!target || !vp) return;
      const pos = getNodePos(target);
      const rect = vp.getBoundingClientRect();
      setPan({
        x: Math.round(rect.width / 2 - (pos.x + NODE_W / 2) * zoom),
        y: Math.round(rect.height / 2 - (pos.y + NODE_H / 2) * zoom),
      });
    },
    [book.persons, getNodePos, zoom]
  );

  useEffect(() => {
    if (focusPersonId) {
      setSelectedPersonId(focusPersonId);
      setTimeout(() => centerOnPerson(focusPersonId), 60);
    }
  }, [focusPersonId, centerOnPerson]);

  const fitAll = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || visiblePersons.length === 0) {
      setPan({ x: 30, y: 20 });
      setZoom(0.85);
      return;
    }
    const coords = visiblePersons.map((p) => getNodePos(p));
    const minX = Math.min(...coords.map((c) => c.x));
    const maxX = Math.max(...coords.map((c) => c.x)) + NODE_W;
    const minY = Math.min(...coords.map((c) => c.y));
    const maxY = Math.max(...coords.map((c) => c.y)) + NODE_H;

    const rect = vp.getBoundingClientRect();
    const contentW = Math.max(300, maxX - minX + 100);
    const contentH = Math.max(250, maxY - minY + 100);
    const nextZoom = Math.min(
      1.1,
      Math.max(0.32, Math.min(rect.width / contentW, rect.height / contentH))
    );
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({
      x: Math.round((rect.width - (maxX - minX) * nextZoom) / 2 - minX * nextZoom),
      y: Math.round(Math.max(28, (rect.height - (maxY - minY) * nextZoom) / 2) - minY * nextZoom),
    });
  }, [visiblePersons, getNodePos]);

  useEffect(() => {
    fitAll();
  }, [scope]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-node-card="true"]')) return;
    if ((e.target as HTMLElement).closest('[data-edge-hit="true"]')) return;
    setSelectedEdgeId(null);
    setIsPanning(true);
    panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingId) {
      const dx = (e.clientX - dragOriginRef.current.pointerX) / zoom;
      const dy = (e.clientY - dragOriginRef.current.pointerY) / zoom;
      setDragPositions((prev) => ({
        ...prev,
        [draggingId]: {
          x: Math.round(dragOriginRef.current.nodeX + dx),
          y: Math.round(dragOriginRef.current.nodeY + dy),
        },
      }));
      return;
    }
    if (isPanning) {
      setPan({
        x: panStartRef.current.panX + (e.clientX - panStartRef.current.x),
        y: panStartRef.current.panY + (e.clientY - panStartRef.current.y),
      });
    }
  };

  const handleCanvasPointerUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingId) {
      const movedId = draggingId;
      const finalPos = dragPositions[movedId];
      setDraggingId(null);
      if (finalPos) {
        let persistX = finalPos.x;
        if (isMultiPageCanvas) {
          const person = book.persons.find((p) => p.id === movedId);
          if (
            person &&
            person.pageRefs.length === 1 &&
            person.pageRefs[0] === 'page-336' &&
            person.x < 1200
          ) {
            persistX = finalPos.x - 1520;
          }
        }
        await onUpdatePerson(movedId, { x: persistX, y: finalPos.y });
        setDragPositions((prev) => {
          const copy = { ...prev };
          delete copy[movedId];
          return copy;
        });
      }
    }
    if (isPanning) {
      setIsPanning(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handleNodePointerDown = async (e: React.PointerEvent<HTMLDivElement>, person: PersonNode) => {
    e.stopPropagation();

    if (linkMode) {
      if (!linkSourceId) {
        setLinkSourceId(person.id);
        setSelectedPersonId(person.id);
      } else if (linkSourceId !== person.id) {
        await onCreateEdge({
          sourceId: linkSourceId,
          targetId: person.id,
          type: linkType,
          label:
            linkType === 'marriage'
              ? '∞'
              : linkType === 'adoption'
                ? 'adopt.'
                : linkType === 'research_hypothesis'
                  ? 'hypothèse'
                  : undefined,
          pageId: isMultiPageCanvas ? 'unified' : scope,
        });
        setLinkSourceId(null);
        setLinkMode(false);
      }
      return;
    }

    setSelectedPersonId(person.id);
    setSelectedEdgeId(null);
    const pos = getNodePos(person);
    setDraggingId(person.id);
    dragOriginRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      nodeX: pos.x,
      nodeY: pos.y,
    };
  };

  const handleAutoLayout = async () => {
    const positions = computeHierarchicalLayout(visiblePersons, visibleEdges);
    await onBatchPositions(positions);
    setDragPositions({});
    setTimeout(fitAll, 50);
  };

  const handleCreatePersonSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const targetPageRefs =
      !isMultiPageCanvas ? [scope] : book.pages[0] ? [book.pages[0].id] : [];
    const created = await onCreatePerson({
      canonicalName: newName.trim(),
      gens: newGens.trim() || undefined,
      titles: newTitles.trim() || undefined,
      dates: newDates.trim() || undefined,
      notes: newNotes.trim() || undefined,
      isUncertain: newUncertain,
      pageRefs: targetPageRefs,
      x: Math.round((240 - pan.x) / zoom),
      y: Math.round((180 - pan.y) / zoom),
    });
    setShowAddModal(false);
    setNewName('');
    setNewGens('');
    setNewTitles('');
    setNewDates('');
    setNewNotes('');
    setNewUncertain(false);
    setSelectedPersonId(created.id);
  };

  const buildStemmaSvg = useCallback((): { svg: string; width: number; height: number } | null => {
    if (visiblePersons.length === 0) return null;
    const coords = visiblePersons.map((p) => ({ person: p, ...getNodePos(p) }));
    const minX = Math.min(...coords.map((c) => c.x)) - 50;
    const minY = Math.min(...coords.map((c) => c.y)) - 50;
    const maxX = Math.max(...coords.map((c) => c.x)) + NODE_W + 50;
    const maxY = Math.max(...coords.map((c) => c.y)) + NODE_H + 50;
    const width = Math.max(600, maxX - minX);
    const height = Math.max(400, maxY - minY);
    const posMap = new Map(coords.map((c) => [c.person.id, { x: c.x, y: c.y }]));

    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const edgeSvg = visibleEdges
      .map((edge) => {
        const s = posMap.get(edge.sourceId);
        const t = posMap.get(edge.targetId);
        if (!s || !t) return '';
        const sx = s.x + NODE_W / 2;
        const sy = s.y + NODE_H / 2;
        const tx = t.x + NODE_W / 2;
        const ty = t.y + NODE_H / 2;
        if (edge.type === 'marriage') {
          return `<line x1="${sx}" y1="${sy}" x2="${tx}" y2="${ty}" stroke="#57534E" stroke-width="1.5" />
                  <text x="${(sx + tx) / 2}" y="${(sy + ty) / 2 + 4}" text-anchor="middle" font-size="14" fill="#8C2D19">∞</text>`;
        }
        const isHypothesis = edge.type === 'research_hypothesis';
        const isIndirect = edge.type === 'descent_indirect';
        const isUncertain = edge.type === 'parent_child_uncertain';
        const isAdoption = edge.type === 'adoption';
        const stroke = isHypothesis
          ? '#14532D'
          : isAdoption
            ? '#1E3A8A'
            : isIndirect
              ? '#8C2D19'
              : isUncertain
                ? '#78716C'
                : '#292524';
        const dash = isHypothesis
          ? 'stroke-dasharray="5 4"'
          : isUncertain
            ? 'stroke-dasharray="5 4"'
            : isIndirect
              ? 'stroke-dasharray="2 4"'
              : isAdoption
                ? 'stroke-dasharray="9 3 2 3"'
                : '';
        const badgeText = edge.label || (isAdoption ? 'adopt.' : '');
        const labelSvg = badgeText
          ? `<text x="${(sx + tx) / 2}" y="${(s.y + NODE_H + t.y) / 2 - 4}" text-anchor="middle" font-family="sans-serif" font-size="9" font-weight="600" fill="${stroke}">${esc(badgeText)}</text>`
          : '';
        return `<line x1="${sx}" y1="${s.y + NODE_H}" x2="${tx}" y2="${t.y}" stroke="${stroke}" stroke-width="1.6" ${dash} />${labelSvg}`;
      })
      .join('\n');

    const nodeSvg = coords
      .map(
        ({ person, x, y }) => `
      <g transform="translate(${x}, ${y})">
        <rect width="${NODE_W}" height="${NODE_H}" rx="6" fill="#FFFFFF" stroke="${
          person.isUncertain ? '#A8A29E' : '#D6CEBE'
        }" ${person.isUncertain ? 'stroke-dasharray="4 3"' : ''} stroke-width="1.2" />
        <text x="12" y="24" font-family="sans-serif" font-size="11" font-weight="700" fill="#1C1917">${renderSvgSuperscriptMarkup(
          person.canonicalName.slice(0, 32),
          3
        )}</text>
        <text x="12" y="42" font-family="monospace" font-size="9.5" fill="#8C2D19">${renderSvgSuperscriptMarkup(
          (person.titles || '').slice(0, 36),
          2.5
        )}</text>
        <text x="12" y="58" font-family="sans-serif" font-size="9.5" fill="#78716C">${renderSvgSuperscriptMarkup(
          [person.dates, person.notes].filter(Boolean).join(' · ').slice(0, 38),
          2.5
        )}</text>
      </g>`
      )
      .join('\n');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}" style="background:#FBF9F5">${edgeSvg}${nodeSvg}</svg>`;
    return { svg, width, height };
  }, [visiblePersons, visibleEdges, getNodePos]);

  const handleExportSvg = () => {
    const built = buildStemmaSvg();
    if (!built) return;
    const blob = new Blob([built.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stemma-${scope.replace(':', '-')}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPng = () => {
    const built = buildStemmaSvg();
    if (!built) return;
    const svgBlob = new Blob([built.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(4800, built.width * scale);
      canvas.height = Math.min(4800, built.height * scale);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FBF9F5';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) return;
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = `stemma-${scope.replace(':', '-')}.png`;
          a.click();
          URL.revokeObjectURL(pngUrl);
        }, 'image/png');
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  // Potential cross-page matches
  const potentialCrossPagePairs = useMemo(() => {
    const pairs: Array<{ a: PersonNode; b: PersonNode; reason: string }> = [];
    for (let i = 0; i < book.persons.length; i++) {
      for (let j = i + 1; j < book.persons.length; j++) {
        const a = book.persons[i];
        const b = book.persons[j];
        const samePage = a.pageRefs.some((r) => b.pageRefs.includes(r));
        if (samePage) continue;

        const wordsA = a.canonicalName
          .toUpperCase()
          .replace(/[^A-Z]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 4);
        const wordsB = new Set(
          b.canonicalName
            .toUpperCase()
            .replace(/[^A-Z]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 4)
        );
        const sharedWords = wordsA.filter((w) => wordsB.has(w));
        if (sharedWords.length > 0) {
          pairs.push({
            a,
            b,
            reason: `Nom / cognomen commun : ${sharedWords.join(', ')}`,
          });
        }
      }
    }
    return pairs.slice(0, 12);
  }, [book.persons]);

  const filterLower = canvasFilter.trim().toLowerCase();
  const pageFolioMap = useMemo(() => {
    const m = new Map<string, string>();
    book.pages.forEach((p) => m.set(p.id, p.folio));
    return m;
  }, [book.pages]);

  const stemmaPages = book.pages.filter((p) =>
    book.persons.some((person) => person.pageRefs.includes(p.id))
  );

  const activeSavedTree = scope.startsWith('tree:')
    ? book.recomposedTrees.find((t) => t.id === scope.slice(5))
    : undefined;

  return (
    <div className="flex flex-col h-[calc(100vh-65px)]">
      {/* Studio Workspace Toolbar */}
      <div className="border-b border-stone-200 bg-[#F7F4EE] px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => {
              setScope('unified');
              setShowComposerPicker(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              scope === 'unified'
                ? 'bg-[#1C1917] text-[#FBF9F5]'
                : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-100'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Vue unifiée ({book.persons.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setScope('composed');
              setShowComposerPicker((v) => (scope === 'composed' ? !v : true));
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              scope === 'composed'
                ? 'bg-[#1E3A8A] text-white'
                : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-100'
            }`}
          >
            <GitFork className="w-3.5 h-3.5" />
            <span>Composer ({composedPageIds.length} pages)</span>
          </button>

          {stemmaPages.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setScope(p.id);
                setShowComposerPicker(false);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                scope === p.id
                  ? 'bg-[#1C1917] text-[#FBF9F5]'
                  : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-100'
              }`}
            >
              <span className="font-mono tabular-nums">p. {p.folio}</span>
              <span className="mx-1.5 opacity-40">·</span>
              <span>{p.runningHeader}</span>
            </button>
          ))}

          {book.recomposedTrees.map((tree) => (
            <button
              key={tree.id}
              type="button"
              onClick={() => {
                setScope(`tree:${tree.id}`);
                setShowComposerPicker(false);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                scope === `tree:${tree.id}`
                  ? 'bg-[#14532D] text-white'
                  : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-100'
              }`}
            >
              {tree.title}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={canvasFilter}
              onChange={(e) => setCanvasFilter(e.target.value)}
              placeholder="Surligner un nom…"
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md w-40 focus:outline-none focus:border-[#8C2D19]"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 text-stone-800 rounded-md hover:bg-stone-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Individu</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setLinkMode((v) => !v);
              setLinkSourceId(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              linkMode
                ? 'bg-[#8C2D19] border-[#8C2D19] text-white'
                : 'bg-white border-stone-300 text-stone-800 hover:bg-stone-50'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>{linkMode ? 'Annuler liaison' : 'Relier deux fiches'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBridgePanel((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showBridgePanel
                ? 'bg-[#1E3A8A] border-[#1E3A8A] text-white'
                : 'bg-white border-stone-300 text-stone-800 hover:bg-stone-50'
            }`}
          >
            <Merge className="w-3.5 h-3.5" />
            <span>Ponts inter-pages</span>
          </button>

          <button
            type="button"
            onClick={handleAutoLayout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 text-stone-800 rounded-md hover:bg-stone-50 whitespace-nowrap shrink-0 cursor-pointer"
            title="Réorganiser automatiquement par générations"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Réorganiser</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNewTreeTitle('');
              setNewTreeDesc('');
              setShowSaveTreeModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 text-stone-800 rounded-md hover:bg-stone-50 whitespace-nowrap shrink-0 cursor-pointer"
            title="Sauvegarder cet arbre reconstitué"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            <span>Sauver l’arbre</span>
          </button>

          <button
            type="button"
            onClick={handleExportSvg}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 text-stone-800 rounded-md hover:bg-stone-50 whitespace-nowrap shrink-0 cursor-pointer"
            title="Exporter le stemma en SVG vectoriel"
          >
            <Download className="w-3.5 h-3.5" />
            <span>SVG</span>
          </button>

          <button
            type="button"
            onClick={handleExportPng}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 text-stone-800 rounded-md hover:bg-stone-50 whitespace-nowrap shrink-0 cursor-pointer"
            title="Exporter le stemma en image PNG haute résolution"
          >
            <ImageDown className="w-3.5 h-3.5" />
            <span>PNG</span>
          </button>
        </div>
      </div>

      {/* Multi-Page Composer Selector Ribbon */}
      {scope === 'composed' && showComposerPicker && (
        <div className="bg-[#EEF2FF] border-b border-[#1E3A8A]/20 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[#1E3A8A]">
              Portions d’arbres à réunir :
            </span>
            {stemmaPages.map((p) => {
              const checked = composedPageIds.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    setComposedPageIds((prev) =>
                      prev.includes(p.id)
                        ? prev.filter((id) => id !== p.id)
                        : [...prev, p.id]
                    )
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border transition-colors cursor-pointer ${
                    checked
                      ? 'bg-[#1E3A8A] border-[#1E3A8A] text-white'
                      : 'bg-white border-stone-300 text-stone-700'
                  }`}
                >
                  {checked && <Check className="w-3 h-3" />}
                  <span>
                    p. {p.folio} ({p.runningHeader})
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setShowComposerPicker(false)}
            className="text-stone-500 hover:text-stone-800 cursor-pointer"
          >
            Masquer
          </button>
        </div>
      )}

      {/* Active Saved Tree Banner */}
      {activeSavedTree && (
        <div className="bg-[#14532D]/8 border-b border-[#14532D]/20 px-6 py-2 flex items-center justify-between gap-4 text-xs">
          <div className="min-w-0">
            <span className="font-semibold text-[#14532D]">{activeSavedTree.title}</span>
            {activeSavedTree.description && (
              <span className="text-stone-600 ml-2">· {activeSavedTree.description}</span>
            )}
          </div>
          <button
            type="button"
            onClick={async () => {
              await onDeleteRecomposedTree(activeSavedTree.id);
              setScope('unified');
            }}
            className="text-red-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Supprimer cet arbre enregistré
          </button>
        </div>
      )}

      {/* Link Mode Sub-Banner */}
      {linkMode && (
        <div className="bg-[#8C2D19]/10 border-b border-[#8C2D19]/25 px-6 py-2 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2 text-[#8C2D19] font-medium">
            <GitFork className="w-4 h-4" />
            <span>
              {!linkSourceId
                ? '1/2 : Cliquez sur l’individu parent ou premier conjoint.'
                : '2/2 : Cliquez maintenant sur l’enfant ou second conjoint pour créer le lien.'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-stone-700">Type de lien :</label>
            <select
              value={linkType}
              onChange={(e) => setLinkType(e.target.value as EdgeType)}
              className="px-2.5 py-1 bg-white border border-stone-300 rounded text-xs"
            >
              {(Object.keys(EDGE_TYPE_LABELS) as EdgeType[]).map((t) => (
                <option key={t} value={t}>
                  {EDGE_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Selected Edge Quick Editor */}
      {selectedEdge && (
        <div className="bg-[#F2EDE3] border-b border-stone-300 px-6 py-2 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium text-stone-800">Lien sélectionné :</span>
            <select
              value={selectedEdge.type}
              onChange={(e) =>
                onUpdateEdge(selectedEdge.id, { type: e.target.value as EdgeType })
              }
              className="px-2.5 py-1 bg-white border border-stone-300 rounded text-xs"
            >
              {(Object.keys(EDGE_TYPE_LABELS) as EdgeType[]).map((t) => (
                <option key={t} value={t}>
                  {EDGE_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={edgeLabelDraft}
              onChange={(e) => setEdgeLabelDraft(e.target.value)}
              onBlur={() =>
                onUpdateEdge(selectedEdge.id, { label: edgeLabelDraft })
              }
              placeholder="Annotation du lien…"
              className="px-2.5 py-1 bg-white border border-stone-300 rounded text-xs w-44"
            />
            <button
              type="button"
              onClick={() => onUpdateEdge(selectedEdge.id, { swap: true })}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Inverser le sens</span>
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await onDeleteEdge(selectedEdge.id);
                setSelectedEdgeId(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-red-200 text-red-700 rounded hover:bg-red-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Supprimer ce lien</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedEdgeId(null)}
              className="p-1 text-stone-500 hover:text-stone-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Split: Canvas + Optional Right Inspector / Bridge Panel */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <div
          ref={viewportRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
              const delta = e.deltaY > 0 ? -0.06 : 0.06;
              setZoom((z) => Number(Math.min(1.8, Math.max(0.25, z + delta)).toFixed(2)));
            }
          }}
          className={`flex-1 relative overflow-hidden stemma-grid-bg select-none ${
            isPanning ? 'cursor-grabbing' : linkMode ? 'cursor-crosshair' : 'cursor-grab'
          }`}
        >
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
            }}
            className="absolute top-0 left-0 w-[4000px] h-[3000px]"
          >
            {/* SVG Edges Layer */}
            <svg className="absolute inset-0 w-full h-full overflow-visible pointer-events-none">
              <defs>
                <marker
                  id="studio-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#8C2D19" />
                </marker>
                <marker
                  id="studio-arrow-hypothesis"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#14532D" />
                </marker>
                <marker
                  id="studio-arrow-selected"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#1E3A8A" />
                </marker>
                <marker
                  id="studio-arrow-adoption"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#1E3A8A" />
                </marker>
              </defs>

              {visibleEdges.map((edge) => {
                const sNode = visiblePersons.find((p) => p.id === edge.sourceId);
                const tNode = visiblePersons.find((p) => p.id === edge.targetId);
                if (!sNode || !tNode) return null;

                const s = getNodePos(sNode);
                const t = getNodePos(tNode);
                const isSelected = selectedEdgeId === edge.id;

                const isMarriage = edge.type === 'marriage';
                const isUncertain = edge.type === 'parent_child_uncertain';
                const isIndirect = edge.type === 'descent_indirect';
                const isAdoption = edge.type === 'adoption';
                const isHypothesis = edge.type === 'research_hypothesis';

                const sx = s.x + NODE_W / 2;
                const sy = s.y + NODE_H / 2;
                const tx = t.x + NODE_W / 2;
                const ty = t.y + NODE_H / 2;

                let pathD = '';
                let midX = (sx + tx) / 2;
                let midY = (sy + ty) / 2;

                if (isMarriage) {
                  const leftIsSource = s.x <= t.x;
                  const x1 = leftIsSource ? s.x + NODE_W : s.x;
                  const x2 = leftIsSource ? t.x : t.x + NODE_W;
                  pathD = `M ${x1} ${sy} L ${x2} ${ty}`;
                  midX = (x1 + x2) / 2;
                  midY = (sy + ty) / 2;
                } else if (isIndirect || isHypothesis || isAdoption) {
                  pathD = `M ${sx} ${s.y + NODE_H} L ${tx} ${t.y - 3}`;
                  midY = (s.y + NODE_H + t.y) / 2;
                } else {
                  const startY = s.y + NODE_H;
                  const endY = t.y;
                  const elbowY = startY + (endY - startY) * 0.5;
                  pathD = `M ${sx} ${startY} L ${sx} ${elbowY} L ${tx} ${elbowY} L ${tx} ${endY}`;
                  midY = elbowY;
                }

                const strokeColor = isSelected
                  ? '#1E3A8A'
                  : isHypothesis
                    ? '#14532D'
                    : isIndirect
                      ? '#8C2D19'
                      : isAdoption
                        ? '#1E3A8A'
                        : isUncertain
                          ? '#78716C'
                          : '#292524';

                return (
                  <g key={edge.id} className="pointer-events-auto">
                    <path
                      data-edge-hit="true"
                      d={pathD}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      className="cursor-pointer"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSelectedEdgeId(edge.id);
                        setSelectedPersonId(null);
                      }}
                    />
                    <path
                      d={pathD}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={isSelected ? 2.6 : isHypothesis || isAdoption ? 2 : 1.7}
                      strokeDasharray={
                        isHypothesis
                          ? '5 4'
                          : isIndirect
                            ? '3 5'
                            : isUncertain
                              ? '5 4'
                              : isAdoption
                                ? '9 3 2 3'
                                : undefined
                      }
                      markerEnd={
                        isSelected && (isIndirect || isHypothesis || isAdoption)
                          ? 'url(#studio-arrow-selected)'
                          : isHypothesis
                            ? 'url(#studio-arrow-hypothesis)'
                            : isAdoption
                              ? 'url(#studio-arrow-adoption)'
                              : isIndirect
                                ? 'url(#studio-arrow)'
                                : undefined
                      }
                      className="pointer-events-none"
                    />
                    {isMarriage && (
                      <g transform={`translate(${midX}, ${midY})`} className="pointer-events-none">
                        <rect
                          x={-11}
                          y={-10}
                          width={22}
                          height={20}
                          rx={4}
                          fill="#FBF9F5"
                          stroke="#E7E0D3"
                        />
                        <text
                          x={0}
                          y={4}
                          textAnchor="middle"
                          fontSize="14"
                          fontWeight="700"
                          fontFamily="Cormorant Garamond, serif"
                          fill="#8C2D19"
                        >
                          ∞
                        </text>
                      </g>
                    )}
                    {(isHypothesis || isAdoption || ((isUncertain || isIndirect) && edge.label)) &&
                      (edge.label || isAdoption) && (
                        <g transform={`translate(${midX}, ${midY})`} className="pointer-events-none">
                          <rect
                            x={isAdoption && !edge.label ? -28 : -58}
                            y={-10}
                            width={isAdoption && !edge.label ? 56 : 116}
                            height={18}
                            rx={3}
                            fill={isAdoption ? '#EFF6FF' : isHypothesis ? '#ECFDF5' : '#FBF9F5'}
                            stroke={isAdoption ? '#1E3A8A' : isHypothesis ? '#14532D' : '#78716C'}
                            strokeWidth={0.7}
                          />
                          <text
                            x={0}
                            y={3}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight="600"
                            fontFamily="Plus Jakarta Sans, sans-serif"
                            fill={isAdoption ? '#1E3A8A' : isHypothesis ? '#14532D' : '#57534E'}
                          >
                            {(edge.label || 'adopt.').slice(0, 22)}
                          </text>
                        </g>
                      )}
                  </g>
                );
              })}
            </svg>

            {/* HTML Person Cards Layer */}
            {visiblePersons.map((person) => {
              const pos = getNodePos(person);
              const isSelected = selectedPersonId === person.id;
              const isLinkSource = linkSourceId === person.id;
              const matchesFilter =
                filterLower.length > 0 &&
                (person.canonicalName.toLowerCase().includes(filterLower) ||
                  (person.titles || '').toLowerCase().includes(filterLower) ||
                  (person.gens || '').toLowerCase().includes(filterLower) ||
                  (person.notes || '').toLowerCase().includes(filterLower));
              const dimmed = filterLower.length > 0 && !matchesFilter;

              return (
                <div
                  key={person.id}
                  data-node-card="true"
                  onPointerDown={(e) => handleNodePointerDown(e, person)}
                  style={{
                    transform: `translate(${pos.x}px, ${pos.y}px)`,
                    width: `${NODE_W}px`,
                    minHeight: `${NODE_H}px`,
                  }}
                  className={`absolute top-0 left-0 rounded-md bg-white px-3 py-2 transition-shadow select-none cursor-grab active:cursor-grabbing ${
                    isLinkSource
                      ? 'ring-2 ring-[#8C2D19] border border-[#8C2D19] shadow-md'
                      : isSelected
                        ? 'ring-2 ring-[#1E3A8A] border border-[#1E3A8A] shadow-md'
                        : matchesFilter
                          ? 'ring-2 ring-[#8C2D19] border border-[#8C2D19] shadow-sm'
                          : person.isUncertain
                            ? 'border border-dashed border-stone-400 shadow-xs hover:border-stone-600'
                            : 'border border-stone-300 shadow-xs hover:border-stone-500'
                  } ${dimmed ? 'opacity-35' : 'opacity-100'}`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <p className="text-[11.5px] font-semibold leading-tight text-stone-900 line-clamp-2">
                      <SuperscriptText text={person.canonicalName} />
                    </p>
                    <span className="font-mono text-[9.5px] text-stone-400 tabular-nums shrink-0">
                      {person.pageRefs
                        .map((id) => `p.${pageFolioMap.get(id) ?? '?'}`)
                        .join('·')}
                    </span>
                  </div>
                  {person.titles && (
                    <p className="mt-1 text-[10px] font-mono text-[#8C2D19] truncate">
                      <SuperscriptText text={person.titles} />
                    </p>
                  )}
                  {(person.dates || person.notes) && (
                    <p className="mt-0.5 text-[10px] text-stone-500 truncate">
                      <SuperscriptText text={[person.dates, person.notes].filter(Boolean).join(' · ')} />
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Floating Legend & Zoom Controls */}
          <div className="absolute bottom-4 left-4 bg-white/95 backdrop-blur-xs border border-stone-200 rounded-md px-3.5 py-2 text-[11px] text-stone-600 flex flex-wrap items-center gap-3.5 shadow-xs">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-5 h-0.5 bg-stone-800 inline-block" />
              Filiation attestée
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-5 border-t-2 border-dashed border-stone-500 inline-block" />
              Hypothèse (pointillés)
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#1E3A8A] font-medium">
              <span className="w-5 border-t-2 border-dashed border-[#1E3A8A] inline-block" />
              Adoption
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-5 border-t-2 border-dotted border-[#8C2D19] inline-block" />
              Ascendance indirecte
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#14532D] font-medium">
              <span className="w-5 border-t-2 border-dotted border-[#14532D] inline-block" />
              Hypothèse chercheur
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="font-serif font-bold text-[#8C2D19]">∞</span>
              Alliance
            </span>
          </div>

          <div className="absolute bottom-4 right-4 bg-white/95 border border-stone-200 rounded-md p-1 flex items-center gap-1 shadow-xs">
            <button
              type="button"
              onClick={() => setZoom((z) => Number(Math.max(0.25, z - 0.12).toFixed(2)))}
              className="p-1.5 rounded hover:bg-stone-100 text-stone-700 cursor-pointer"
              title="Zoom arrière"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-mono tabular-nums text-stone-700">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Number(Math.min(1.8, z + 0.12).toFixed(2)))}
              className="p-1.5 rounded hover:bg-stone-100 text-stone-700 cursor-pointer"
              title="Zoom avant"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={fitAll}
              className="p-1.5 rounded hover:bg-stone-100 text-stone-700 cursor-pointer"
              title="Ajuster à l’écran"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Right Side Panel: Cross-Page Bridge & Merge */}
        {showBridgePanel && (
          <aside className="w-80 lg:w-96 border-l border-stone-200 bg-[#FBF9F5] overflow-y-auto p-5 shrink-0 space-y-6">
            <div className="flex items-center justify-between border-b border-stone-200 pb-3">
              <div>
                <h3 className="text-base font-semibold text-stone-900">
                  Ponts & rapprochements inter-pages
                </h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  Reliez des portions d’arbres que l’auteur n’a pas raccordées ou fusionnez les doublons.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBridgePanel(false)}
                className="p-1 text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-stone-700 mb-2">
                Correspondances détectées entre pages
              </h4>
              {potentialCrossPagePairs.length === 0 ? (
                <p className="text-xs text-stone-500 leading-relaxed">
                  Aucune homonymie directe détectée pour le moment. Sélectionnez ci-dessous deux individus issus de pages différentes pour proposer un rapprochement.
                </p>
              ) : (
                <div className="space-y-2">
                  {potentialCrossPagePairs.map(({ a, b, reason }, idx) => (
                    <div
                      key={`pair-${idx}`}
                      className="p-2.5 bg-white border border-stone-200 rounded-md space-y-1.5 text-xs"
                    >
                      <p className="text-[11px] text-[#8C2D19] font-medium">{reason}</p>
                      <div className="text-stone-800">
                        <span className="font-medium">{a.canonicalName}</span>{' '}
                        <span className="font-mono text-[10px] text-stone-500">
                          (p.{a.pageRefs.map((id) => pageFolioMap.get(id)).join(',')})
                        </span>
                      </div>
                      <div className="text-stone-800">
                        <span className="font-medium">{b.canonicalName}</span>{' '}
                        <span className="font-mono text-[10px] text-stone-500">
                          (p.{b.pageRefs.map((id) => pageFolioMap.get(id)).join(',')})
                        </span>
                      </div>
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setBridgeKeepId(a.id);
                            setBridgeMergeId(b.id);
                          }}
                          className="px-2 py-1 text-[11px] bg-stone-100 hover:bg-stone-200 rounded text-stone-800 cursor-pointer"
                        >
                          Sélectionner
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-stone-200 space-y-3">
              <h4 className="text-xs font-semibold text-stone-700">
                Rapprocher ou fusionner deux fiches
              </h4>
              <div>
                <label className="block text-[11px] text-stone-600 mb-1">
                  Fiche A (principale / ascendant)
                </label>
                <select
                  value={bridgeKeepId}
                  onChange={(e) => setBridgeKeepId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded"
                >
                  <option value="">Choisir un individu…</option>
                  {book.persons.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.canonicalName} (p. {p.pageRefs.map((id) => pageFolioMap.get(id)).join(', ')})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-stone-600 mb-1">
                  Fiche B (à fusionner ou relier)
                </label>
                <select
                  value={bridgeMergeId}
                  onChange={(e) => setBridgeMergeId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded"
                >
                  <option value="">Choisir un individu…</option>
                  {book.persons
                    .filter((p) => p.id !== bridgeKeepId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.canonicalName} (p. {p.pageRefs.map((id) => pageFolioMap.get(id)).join(', ')})
                      </option>
                    ))}
                </select>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={!bridgeKeepId || !bridgeMergeId || bridgeKeepId === bridgeMergeId}
                  onClick={async () => {
                    await onMergePersons(bridgeKeepId, bridgeMergeId);
                    setScope('unified');
                    setSelectedPersonId(bridgeKeepId);
                    setBridgeMergeId('');
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#1E3A8A] text-white rounded-md hover:bg-[#172D6B] disabled:opacity-40 cursor-pointer"
                >
                  <Merge className="w-3.5 h-3.5" />
                  <span>Fusionner (même individu)</span>
                </button>

                <div className="pt-2 border-t border-stone-200 space-y-2">
                  <select
                    value={bridgeEdgeType}
                    onChange={(e) => setBridgeEdgeType(e.target.value as EdgeType)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded"
                  >
                    {(Object.keys(EDGE_TYPE_LABELS) as EdgeType[]).map((t) => (
                      <option key={t} value={t}>
                        {EDGE_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={bridgeEdgeLabel}
                    onChange={(e) => setBridgeEdgeLabel(e.target.value)}
                    placeholder="Annotation du rapprochement…"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded"
                  />
                  <button
                    type="button"
                    disabled={!bridgeKeepId || !bridgeMergeId || bridgeKeepId === bridgeMergeId}
                    onClick={async () => {
                      await onCreateEdge({
                        sourceId: bridgeKeepId,
                        targetId: bridgeMergeId,
                        type: bridgeEdgeType,
                        label:
                          bridgeEdgeType === 'marriage'
                            ? '∞'
                            : bridgeEdgeLabel.trim() || undefined,
                        pageId: 'unified',
                      });
                      setScope('unified');
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#14532D] text-white rounded-md hover:bg-[#0F3F22] disabled:opacity-40 cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Relier A → B dans l’arbre unifié</span>
                  </button>
                </div>
              </div>
            </div>
          </aside>
        )}

        {/* Right Side Panel: Person Prosopography Inspector */}
        {selectedPerson && !showBridgePanel && (
          <aside className="w-80 lg:w-96 border-l border-stone-200 bg-[#FBF9F5] overflow-y-auto p-5 shrink-0 space-y-5">
            <div className="flex items-start justify-between gap-2 border-b border-stone-200 pb-3">
              <div className="min-w-0">
                <span className="text-[11px] font-mono text-stone-500">
                  Fiche prosopographique
                </span>
                <h3 className="text-base font-semibold text-stone-900 mt-0.5 leading-snug">
                  {selectedPerson.canonicalName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPersonId(null)}
                className="p-1 text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <span className="block text-[11px] font-medium text-stone-600 mb-1.5">
                Attestations dans l’ouvrage
              </span>
              <div className="flex flex-wrap gap-1.5">
                {selectedPerson.pageRefs.map((pageId) => {
                  const p = book.pages.find((pg) => pg.id === pageId);
                  if (!p) return null;
                  return (
                    <button
                      key={pageId}
                      type="button"
                      onClick={() => onJumpToPage(pageId)}
                      className="px-2.5 py-1 text-xs bg-white border border-stone-300 rounded hover:border-[#8C2D19] hover:text-[#8C2D19] transition-colors cursor-pointer"
                    >
                      p. {p.folio} · {p.runningHeader}
                    </button>
                  );
                })}
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await onUpdatePerson(selectedPerson.id, editForm);
              }}
              className="space-y-3"
            >
              <div className="p-2 bg-[#F2EDE3] border border-stone-200 rounded space-y-1.5">
                <span className="block text-[10.5px] font-medium text-stone-600">
                  Symboles & exposants (dans le champ actif) :
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertInEditField('† ', { preferredField: 'dates' })}
                    title="Insérer la croix de décès (†)"
                    className="px-2 py-0.5 text-xs font-mono bg-white border border-stone-300 rounded hover:bg-stone-100 text-stone-900 cursor-pointer"
                  >
                    † Mort
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertInEditField('°', { preferredField: 'dates' })}
                    title="Insérer le signe de naissance (°)"
                    className="px-2 py-0.5 text-xs font-mono bg-white border border-stone-300 rounded hover:bg-stone-100 text-stone-900 cursor-pointer"
                  >
                    ° Naiss.
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() =>
                      insertInEditField('', { wrapPrefix: '^', wrapSuffix: '^', fallbackInner: 'e' })
                    }
                    title="Mettre la sélection en exposant (^texte^)"
                    className="px-2 py-0.5 text-xs bg-white border border-stone-300 rounded hover:bg-stone-100 text-stone-900 cursor-pointer"
                  >
                    Exposant ^…^
                  </button>
                  {[
                    { label: 'ᵉ', value: '^e^' },
                    { label: 'ᵉʳ', value: '^er^' },
                    { label: '²', value: '^2^' },
                    { label: '³', value: '^3^' },
                    { label: '∞', value: '∞' },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertInEditField(item.value)}
                      className="px-1.5 py-0.5 text-xs font-serif bg-white border border-stone-300 rounded hover:bg-stone-100 text-stone-800 cursor-pointer"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-stone-600 mb-1">
                  Nom complet / Onomastique
                </label>
                <input
                  ref={(el) => {
                    editFieldRefs.current.canonicalName = el;
                  }}
                  type="text"
                  value={editForm.canonicalName}
                  onFocus={() => setActiveEditField('canonicalName')}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, canonicalName: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-stone-600 mb-1">
                    Gens / Famille
                  </label>
                  <input
                    ref={(el) => {
                      editFieldRefs.current.gens = el;
                    }}
                    type="text"
                    value={editForm.gens}
                    onFocus={() => setActiveEditField('gens')}
                    onChange={(e) => setEditForm((f) => ({ ...f, gens: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-stone-600 mb-1">
                    Dates (° / †)
                  </label>
                  <input
                    ref={(el) => {
                      editFieldRefs.current.dates = el;
                    }}
                    type="text"
                    value={editForm.dates}
                    onFocus={() => setActiveEditField('dates')}
                    onChange={(e) => setEditForm((f) => ({ ...f, dates: e.target.value }))}
                    placeholder="ex. °140, † ap. 88"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-stone-600 mb-1">
                  Magistratures & titres
                </label>
                <input
                  ref={(el) => {
                    editFieldRefs.current.titles = el;
                  }}
                  type="text"
                  value={editForm.titles}
                  onFocus={() => setActiveEditField('titles')}
                  onChange={(e) => setEditForm((f) => ({ ...f, titles: e.target.value }))}
                  placeholder="ex. cos. II, PIR^2^"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-stone-600 mb-1">
                  Notes biographiques / alliances
                </label>
                <textarea
                  ref={(el) => {
                    editFieldRefs.current.notes = el;
                  }}
                  rows={2}
                  value={editForm.notes}
                  onFocus={() => setActiveEditField('notes')}
                  onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editForm.isUncertain}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, isUncertain: e.target.checked }))
                  }
                />
                <span>Individu reconstitué / incertain (cadre pointillé)</span>
              </label>

              <button
                type="submit"
                className="w-full py-2 px-3 text-xs font-medium bg-[#1C1917] text-white rounded-md hover:bg-stone-800 cursor-pointer"
              >
                Mettre à jour la fiche
              </button>
            </form>

            <div className="pt-4 border-t border-stone-200 space-y-2">
              <span className="block text-[11px] font-medium text-stone-600">
                Relier à un autre individu dans l’arbre
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setLinkMode(true);
                    setLinkType('parent_child_certain');
                    setLinkSourceId(selectedPerson.id);
                  }}
                  className="px-2 py-1.5 text-[11px] bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                >
                  Filiation (trait plein)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLinkMode(true);
                    setLinkType('parent_child_uncertain');
                    setLinkSourceId(selectedPerson.id);
                  }}
                  className="px-2 py-1.5 text-[11px] bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                >
                  Hypothèse (pointillés)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLinkMode(true);
                    setLinkType('adoption');
                    setLinkSourceId(selectedPerson.id);
                  }}
                  className="px-2 py-1.5 text-[11px] bg-white border border-[#1E3A8A]/40 text-[#1E3A8A] rounded hover:bg-[#EFF6FF] cursor-pointer"
                >
                  Adoption
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLinkMode(true);
                    setLinkType('marriage');
                    setLinkSourceId(selectedPerson.id);
                  }}
                  className="px-2 py-1.5 text-[11px] bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                >
                  Conjoint (∞)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLinkMode(true);
                    setLinkType('descent_indirect');
                    setLinkSourceId(selectedPerson.id);
                  }}
                  className="px-2 py-1.5 text-[11px] bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                >
                  Ascendance indirecte
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLinkMode(true);
                    setLinkType('research_hypothesis');
                    setLinkSourceId(selectedPerson.id);
                  }}
                  className="px-2 py-1.5 text-[11px] bg-white border border-[#14532D]/40 text-[#14532D] rounded hover:bg-emerald-50 cursor-pointer"
                >
                  Hypothèse chercheur
                </button>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await onDeletePerson(selectedPerson.id);
                  setSelectedPersonId(null);
                }}
                className="w-full mt-2 py-1.5 text-xs text-red-700 border border-red-200 bg-white rounded hover:bg-red-50 cursor-pointer"
              >
                Supprimer cet individu
              </button>
            </div>
          </aside>
        )}
      </div>

      {/* Save Recomposed Tree Modal */}
      {showSaveTreeModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-[#FBF9F5] border border-stone-300 rounded-lg w-full max-w-md p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-serif font-semibold text-stone-900">
                Enregistrer cet arbre reconstitué
              </h3>
              <button
                type="button"
                onClick={() => setShowSaveTreeModal(false)}
                className="p-1 text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newTreeTitle.trim()) return;
                const created = await onSaveRecomposedTree({
                  title: newTreeTitle.trim(),
                  description: newTreeDesc.trim() || undefined,
                  nodeIds: visiblePersons.map((p) => p.id),
                });
                setShowSaveTreeModal(false);
                setScope(`tree:${created.id}`);
              }}
              className="space-y-3"
            >
              <p className="text-xs text-stone-600">
                Sauvegarde les {visiblePersons.length} individus et {visibleEdges.length} liens actuellement affichés comme un arbre nommé exportable.
              </p>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Titre de l’arbre reconstitué *
                </label>
                <input
                  type="text"
                  required
                  value={newTreeTitle}
                  onChange={(e) => setNewTreeTitle(e.target.value)}
                  placeholder="ex. Rapprochement Servilii – Caecilii – Praetextati"
                  className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Note de synthèse (optionnel)
                </label>
                <textarea
                  rows={2}
                  value={newTreeDesc}
                  onChange={(e) => setNewTreeDesc(e.target.value)}
                  placeholder="ex. Relie la branche républicaine (pp. 73-74) aux Praetextati (p. 336)."
                  className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSaveTreeModal(false)}
                  className="px-4 py-2 text-xs font-medium text-stone-600 hover:bg-stone-200/70 rounded cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium bg-[#14532D] text-white rounded hover:bg-[#0F3F22] cursor-pointer"
                >
                  Enregistrer l’arbre
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Person Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-[#FBF9F5] border border-stone-300 rounded-lg w-full max-w-md p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-serif font-semibold text-stone-900">
                Ajouter un individu au stemma
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreatePersonSubmit} className="space-y-3">
              <div className="p-2 bg-[#F2EDE3] border border-stone-200 rounded flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertInAddField('† ', { preferredField: 'dates' })}
                  className="px-2 py-0.5 text-xs font-mono bg-white border border-stone-300 rounded hover:bg-stone-100 cursor-pointer"
                >
                  † Mort
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertInAddField('°', { preferredField: 'dates' })}
                  className="px-2 py-0.5 text-xs font-mono bg-white border border-stone-300 rounded hover:bg-stone-100 cursor-pointer"
                >
                  ° Naiss.
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    insertInAddField('', { wrapPrefix: '^', wrapSuffix: '^', fallbackInner: 'e' })
                  }
                  className="px-2 py-0.5 text-xs bg-white border border-stone-300 rounded hover:bg-stone-100 cursor-pointer"
                >
                  Exposant ^…^
                </button>
                {[
                  { label: 'ᵉ', value: '^e^' },
                  { label: 'ᵉʳ', value: '^er^' },
                  { label: '²', value: '^2^' },
                  { label: '∞', value: '∞' },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertInAddField(item.value)}
                    className="px-1.5 py-0.5 text-xs font-serif bg-white border border-stone-300 rounded hover:bg-stone-100 cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Nom complet *
                </label>
                <input
                  ref={(el) => {
                    addFieldRefs.current.canonicalName = el;
                  }}
                  type="text"
                  required
                  value={newName}
                  onFocus={() => setActiveAddField('canonicalName')}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="ex. C. ASINIUS LEPIDUS PRAETEXTATUS"
                  className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Gens / Famille
                  </label>
                  <input
                    ref={(el) => {
                      addFieldRefs.current.gens = el;
                    }}
                    type="text"
                    value={newGens}
                    onFocus={() => setActiveAddField('gens')}
                    onChange={(e) => setNewGens(e.target.value)}
                    placeholder="ex. Asinii"
                    className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Dates (° / †)
                  </label>
                  <input
                    ref={(el) => {
                      addFieldRefs.current.dates = el;
                    }}
                    type="text"
                    value={newDates}
                    onFocus={() => setActiveAddField('dates')}
                    onChange={(e) => setNewDates(e.target.value)}
                    placeholder="ex. °290, † ap. 248"
                    className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Magistratures / Titres
                </label>
                <input
                  ref={(el) => {
                    addFieldRefs.current.titles = el;
                  }}
                  type="text"
                  value={newTitles}
                  onFocus={() => setActiveAddField('titles')}
                  onChange={(e) => setNewTitles(e.target.value)}
                  placeholder="ex. cos. II, PIR^2^"
                  className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Notes
                </label>
                <input
                  ref={(el) => {
                    addFieldRefs.current.notes = el;
                  }}
                  type="text"
                  value={newNotes}
                  onFocus={() => setActiveAddField('notes')}
                  onChange={(e) => setNewNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newUncertain}
                  onChange={(e) => setNewUncertain(e.target.checked)}
                />
                <span>Attestation hypothétique</span>
              </label>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-xs font-medium text-stone-600 hover:bg-stone-200/70 rounded cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium bg-[#8C2D19] text-white rounded hover:bg-[#742312] cursor-pointer"
                >
                  Ajouter à l’arbre
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
