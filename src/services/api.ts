import { INITIAL_BOOK_PROJECT } from '../../server/seedBook';
import type {
  BookPage,
  BookProject,
  EdgeType,
  GenealogyEdge,
  PageImage,
  PersonNode,
  RecomposedTree,
} from '../types/book';

const LOCAL_STORAGE_KEY = 'stemmacodex_book_v1';
let backendMode: 'unknown' | 'server' | 'static' = 'unknown';

function parseFolioKey(folio: string): number {
  const match = /(\d+)/.exec(folio);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function sortPages(pages: BookPage[]): BookPage[] {
  return [...pages].sort((a, b) => {
    const ka = parseFolioKey(a.folio);
    const kb = parseFolioKey(b.folio);
    if (ka !== kb) return ka - kb;
    return a.folio.localeCompare(b.folio, 'fr', { numeric: true });
  });
}

function loadLocalBook(): BookProject {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as BookProject;
      return {
        ...parsed,
        pages: sortPages(parsed.pages ?? []),
        persons: parsed.persons ?? [],
        edges: parsed.edges ?? [],
        recomposedTrees: parsed.recomposedTrees ?? [],
      };
    }
  } catch {
    // ignore storage errors
  }
  const initial = structuredClone(INITIAL_BOOK_PROJECT);
  initial.pages = sortPages(initial.pages);
  saveLocalBook(initial);
  return initial;
}

function saveLocalBook(book: BookProject): BookProject {
  book.pages = sortPages(book.pages);
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(book));
  } catch {
    // ignore quota errors
  }
  return book;
}

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

async function handleResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('STATIC_FALLBACK');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erreur serveur (${res.status})`);
  }
  return data as T;
}

export async function fetchBook(): Promise<BookProject> {
  if (backendMode === 'static') {
    return loadLocalBook();
  }
  try {
    const res = await fetch('/api/book');
    const data = await handleResponse<BookProject>(res);
    backendMode = 'server';
    return data;
  } catch {
    backendMode = 'static';
    return loadLocalBook();
  }
}

export async function updateBookMeta(payload: {
  title?: string;
  subtitle?: string;
  authorOrSubject?: string;
}): Promise<BookProject> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    if (payload.title?.trim()) book.title = payload.title.trim();
    if (payload.subtitle !== undefined) book.subtitle = payload.subtitle.trim();
    if (payload.authorOrSubject !== undefined) book.authorOrSubject = payload.authorOrSubject.trim();
    return saveLocalBook(book);
  }
  const res = await fetch('/api/book/meta', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<BookProject>(res);
}

export async function resetBookProject(): Promise<BookProject> {
  if (backendMode === 'static') {
    const initial = structuredClone(INITIAL_BOOK_PROJECT);
    return saveLocalBook(initial);
  }
  const res = await fetch('/api/book/reset', { method: 'POST' });
  return handleResponse<BookProject>(res);
}

export async function uploadPageScan(payload: {
  imagesDataUrls: string[];
  folio?: string;
  runningHeader?: string;
  targetPageId?: string;
  runAi?: boolean;
}): Promise<{ book: BookProject; page: BookPage }> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const savedImages: PageImage[] = payload.imagesDataUrls.map((url, idx) => ({
      id: uid('img'),
      url,
      label:
        payload.imagesDataUrls.length > 1
          ? `Cliché ${idx + 1}/${payload.imagesDataUrls.length}`
          : 'Page complète',
    }));

    let page: BookPage;
    if (payload.targetPageId) {
      const existing = book.pages.find((p) => p.id === payload.targetPageId);
      if (!existing) throw new Error('Page cible introuvable.');
      existing.images.push(...savedImages);
      page = existing;
    } else {
      const folio = payload.folio?.trim() || String(book.pages.length + 1);
      const header = payload.runningHeader?.trim() || 'Nouvelle page';
      page = {
        id: uid('page'),
        folio,
        runningHeader: header,
        chapter: `${header} (p. ${folio})`,
        images: savedImages,
        blocks: [
          {
            type: 'paragraph',
            text: payload.runAi
              ? 'Page importée en mode statique (GitHub Pages). Éditez le texte ci-dessous ou exécutez le serveur Node.js pour activer la transcription automatique par IA.'
              : 'Page importée. Saisissez le texte et les notes manuellement avec « Éditer / Folio ».',
          },
        ],
        footnotes: [],
        mentionedNames: [],
        status: 'draft',
        createdAt: new Date().toISOString(),
      };
      book.pages.push(page);
    }
    saveLocalBook(book);
    return { book, page };
  }

  const res = await fetch('/api/pages/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ book: BookProject; page: BookPage }>(res);
}

export async function addImagesToPage(
  pageId: string,
  imagesDataUrls: string[]
): Promise<{ book: BookProject; page: BookPage }> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const page = book.pages.find((p) => p.id === pageId);
    if (!page) throw new Error('Page introuvable.');
    const startIdx = page.images.length;
    page.images.push(
      ...imagesDataUrls.map((url, idx) => ({
        id: uid('img'),
        url,
        label: `Cliché ${startIdx + idx + 1}`,
      }))
    );
    saveLocalBook(book);
    return { book, page };
  }

  const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}/images`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imagesDataUrls }),
  });
  return handleResponse<{ book: BookProject; page: BookPage }>(res);
}

export async function deletePageImage(
  pageId: string,
  imageId: string
): Promise<{ book: BookProject; page: BookPage }> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const page = book.pages.find((p) => p.id === pageId);
    if (!page) throw new Error('Page introuvable.');
    if (page.images.length <= 1) {
      throw new Error('Une page doit conserver au moins une image source.');
    }
    page.images = page.images.filter((img) => img.id !== imageId);
    saveLocalBook(book);
    return { book, page };
  }

  const res = await fetch(
    `/api/pages/${encodeURIComponent(pageId)}/images/${encodeURIComponent(imageId)}`,
    { method: 'DELETE' }
  );
  return handleResponse<{ book: BookProject; page: BookPage }>(res);
}

export async function analyzePageWithAi(
  pageId: string,
  replaceStemma = false
): Promise<{ book: BookProject; page: BookPage }> {
  if (backendMode === 'static') {
    throw new Error(
      "L'analyse automatique par vision IA nécessite le serveur Node.js (npm run dev). Sur GitHub Pages, vous pouvez utiliser « Éditer / Folio » et l'atelier d'arbres directement dans le navigateur."
    );
  }
  const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ replaceStemma }),
  });
  return handleResponse<{ book: BookProject; page: BookPage }>(res);
}

export async function updatePage(
  pageId: string,
  payload: Partial<
    Pick<BookPage, 'folio' | 'runningHeader' | 'chapter' | 'blocks' | 'footnotes' | 'mentionedNames' | 'status'>
  >
): Promise<BookProject> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const page = book.pages.find((p) => p.id === pageId);
    if (!page) throw new Error('Page introuvable.');
    Object.assign(page, payload);
    return saveLocalBook(book);
  }
  const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<BookProject>(res);
}

export async function deletePage(pageId: string): Promise<BookProject> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    book.pages = book.pages.filter((p) => p.id !== pageId);
    const orphanIds = new Set(
      book.persons
        .filter((p) => p.pageRefs.length === 1 && p.pageRefs[0] === pageId)
        .map((p) => p.id)
    );
    book.persons = book.persons
      .filter((p) => !orphanIds.has(p.id))
      .map((p) => ({ ...p, pageRefs: p.pageRefs.filter((r) => r !== pageId) }));
    book.edges = book.edges.filter(
      (e) => e.pageId !== pageId && !orphanIds.has(e.sourceId) && !orphanIds.has(e.targetId)
    );
    return saveLocalBook(book);
  }
  const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}`, {
    method: 'DELETE',
  });
  return handleResponse<BookProject>(res);
}

export async function createPerson(
  payload: Omit<PersonNode, 'id'>
): Promise<{ book: BookProject; person: PersonNode }> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const person: PersonNode = { ...payload, id: uid('p') };
    book.persons.push(person);
    saveLocalBook(book);
    return { book, person };
  }
  const res = await fetch('/api/persons', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ book: BookProject; person: PersonNode }>(res);
}

export async function updatePerson(
  personId: string,
  payload: Partial<Omit<PersonNode, 'id'>>
): Promise<{ book: BookProject; person: PersonNode }> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const person = book.persons.find((p) => p.id === personId);
    if (!person) throw new Error('Personnage introuvable.');
    Object.assign(person, payload);
    saveLocalBook(book);
    return { book, person };
  }
  const res = await fetch(`/api/persons/${encodeURIComponent(personId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ book: BookProject; person: PersonNode }>(res);
}

export async function batchUpdatePersonPositions(
  positions: Array<{ id: string; x: number; y: number }>
): Promise<BookProject> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const map = new Map(positions.map((pos) => [pos.id, pos]));
    for (const p of book.persons) {
      const pos = map.get(p.id);
      if (pos) {
        p.x = Math.round(pos.x);
        p.y = Math.round(pos.y);
      }
    }
    return saveLocalBook(book);
  }
  const res = await fetch('/api/persons/positions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ positions }),
  });
  return handleResponse<BookProject>(res);
}

export async function mergePersons(keepId: string, mergeId: string): Promise<BookProject> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const keep = book.persons.find((p) => p.id === keepId);
    const target = book.persons.find((p) => p.id === mergeId);
    if (!keep || !target) throw new Error('Personnage introuvable.');
    keep.pageRefs = Array.from(new Set([...keep.pageRefs, ...target.pageRefs]));
    if (!keep.gens && target.gens) keep.gens = target.gens;
    if (!keep.titles && target.titles) keep.titles = target.titles;
    if (!keep.dates && target.dates) keep.dates = target.dates;
    if (target.notes && keep.notes !== target.notes) {
      keep.notes = keep.notes ? `${keep.notes} · ${target.notes}` : target.notes;
    }
    const seen = new Set<string>();
    const nextEdges: GenealogyEdge[] = [];
    for (const edge of book.edges) {
      const sourceId = edge.sourceId === mergeId ? keepId : edge.sourceId;
      const targetId = edge.targetId === mergeId ? keepId : edge.targetId;
      if (sourceId === targetId) continue;
      const k = `${sourceId}|${targetId}|${edge.type}`;
      if (!seen.has(k)) {
        seen.add(k);
        nextEdges.push({ ...edge, sourceId, targetId });
      }
    }
    book.edges = nextEdges;
    book.persons = book.persons.filter((p) => p.id !== mergeId);
    return saveLocalBook(book);
  }
  const res = await fetch('/api/persons/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keepId, mergeId }),
  });
  return handleResponse<BookProject>(res);
}

export async function deletePerson(personId: string): Promise<BookProject> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    book.persons = book.persons.filter((p) => p.id !== personId);
    book.edges = book.edges.filter((e) => e.sourceId !== personId && e.targetId !== personId);
    return saveLocalBook(book);
  }
  const res = await fetch(`/api/persons/${encodeURIComponent(personId)}`, {
    method: 'DELETE',
  });
  return handleResponse<BookProject>(res);
}

export async function createEdge(payload: {
  sourceId: string;
  targetId: string;
  type: EdgeType;
  label?: string;
  pageId?: string;
}): Promise<{ book: BookProject; edge: GenealogyEdge }> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const edge: GenealogyEdge = { ...payload, id: uid('e') };
    book.edges.push(edge);
    saveLocalBook(book);
    return { book, edge };
  }
  const res = await fetch('/api/edges', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ book: BookProject; edge: GenealogyEdge }>(res);
}

export async function updateEdge(
  edgeId: string,
  payload: { type?: EdgeType; label?: string; swap?: boolean }
): Promise<BookProject> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const edge = book.edges.find((e) => e.id === edgeId);
    if (!edge) throw new Error('Lien introuvable.');
    if (payload.type) edge.type = payload.type;
    if (payload.label !== undefined) edge.label = payload.label || undefined;
    if (payload.swap) {
      const tmp = edge.sourceId;
      edge.sourceId = edge.targetId;
      edge.targetId = tmp;
    }
    return saveLocalBook(book);
  }
  const res = await fetch(`/api/edges/${encodeURIComponent(edgeId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<BookProject>(res);
}

export async function deleteEdge(edgeId: string): Promise<BookProject> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    book.edges = book.edges.filter((e) => e.id !== edgeId);
    return saveLocalBook(book);
  }
  const res = await fetch(`/api/edges/${encodeURIComponent(edgeId)}`, {
    method: 'DELETE',
  });
  return handleResponse<BookProject>(res);
}

export async function createRecomposedTree(payload: {
  title: string;
  description?: string;
  nodeIds: string[];
}): Promise<{ book: BookProject; tree: RecomposedTree }> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    const tree: RecomposedTree = {
      id: uid('tree'),
      title: payload.title,
      description: payload.description,
      nodeIds: payload.nodeIds,
      createdAt: new Date().toISOString(),
    };
    book.recomposedTrees.push(tree);
    saveLocalBook(book);
    return { book, tree };
  }
  const res = await fetch('/api/trees', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ book: BookProject; tree: RecomposedTree }>(res);
}

export async function deleteRecomposedTree(treeId: string): Promise<BookProject> {
  if (backendMode === 'static') {
    const book = loadLocalBook();
    book.recomposedTrees = book.recomposedTrees.filter((t) => t.id !== treeId);
    return saveLocalBook(book);
  }
  const res = await fetch(`/api/trees/${encodeURIComponent(treeId)}`, {
    method: 'DELETE',
  });
  return handleResponse<BookProject>(res);
}
