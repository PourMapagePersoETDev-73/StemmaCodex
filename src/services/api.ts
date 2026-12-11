import type {
  BookPage,
  BookProject,
  ContentBlock,
  EdgeType,
  Footnote,
  GenealogyEdge,
  PersonNode,
  RecomposedTree,
} from '../types/book';
import { compressScanDataUrl } from '../utils/imageCompression';
import {
  applyAiExtractionToFirestore,
  batchUpdateFirestorePositions,
  createFirestoreEdge,
  createFirestorePerson,
  createFirestoreRecomposedTree,
  deleteFirestoreEdge,
  deleteFirestorePage,
  deleteFirestorePerson,
  deleteFirestoreRecomposedTree,
  fetchFirestoreBook,
  mergeFirestorePersons,
  removeFirestorePageImage,
  replaceBookInFirestore,
  saveNewOrUpdatedFirestorePage,
  updateFirestoreBookMeta,
  updateFirestoreEdge,
  updateFirestorePageFields,
  updateFirestorePerson,
} from './firestoreEngine';
import {
  importStaticBook,
  loadStaticBook,
  proofreadFrenchLocal,
  resetStaticBook,
  runBrowserOcrAndStructure,
  saveStaticBook,
} from './staticBrowserEngine';
import { INITIAL_BOOK_PROJECT } from '../../server/seedBook';

let cloudUserId: string | null = null;
let serverCapability: 'unknown' | 'available' | 'unavailable' = 'unknown';

export function setCloudUserId(uid: string | null): void {
  cloudUserId = uid;
}

export function getCloudUserId(): string | null {
  return cloudUserId;
}

export function isStaticMode(): boolean {
  return serverCapability === 'unavailable';
}

export function isCloudMode(): boolean {
  return Boolean(cloudUserId);
}

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function detectServerCapability(forceRetry = false): Promise<boolean> {
  if (serverCapability === 'available' && !forceRetry) return true;
  try {
    const res = await fetch('/api/health');
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const data = (await res.json()) as { ok?: boolean; gemini?: boolean };
      if (data.ok && data.gemini !== false) {
        serverCapability = 'available';
        return true;
      }
    }
  } catch {
    // static host
  }
  serverCapability = 'unavailable';
  return false;
}

interface ExtractedPagePayload {
  folio?: string;
  runningHeader?: string;
  chapter?: string;
  blocks: ContentBlock[];
  footnotes: Footnote[];
  mentionedNames: string[];
  stemmaNodes?: Array<{
    localId: string;
    canonicalName: string;
    gens?: string;
    titles?: string;
    dates?: string;
    notes?: string;
    isUncertain?: boolean;
    xPercent: number;
    yPercent: number;
  }>;
  stemmaEdges?: Array<{
    sourceLocalId: string;
    targetLocalId: string;
    type: EdgeType;
    label?: string;
  }>;
}

async function analyzeImagesUnified(
  images: Array<{ url: string; label?: string }>,
  folioHint?: string,
  rotationDeg = 0
): Promise<ExtractedPagePayload> {
  const hasServer = await detectServerCapability(serverCapability !== 'available');
  if (hasServer) {
    try {
      const res = await fetch('/api/ai/analyze-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images, folioHint }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (!res.ok) {
          throw new Error((data as { error?: string }).error || `Erreur serveur (${res.status})`);
        }
        return data as ExtractedPagePayload;
      }
      serverCapability = 'unavailable';
    } catch (err) {
      if (serverCapability === 'available') {
        throw err;
      }
    }
  }

  return runBrowserOcrAndStructure(
    images.map((i) => i.url),
    folioHint,
    rotationDeg
  );
}

export async function proofreadPageDraft(
  blocks: ContentBlock[],
  footnotes: Footnote[]
): Promise<{ blocks: ContentBlock[]; footnotes: Footnote[]; correctionsCount: number; usedAi: boolean }> {
  const hasServer = await detectServerCapability(serverCapability !== 'available');
  if (hasServer) {
    try {
      const res = await fetch('/api/ai/proofread', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blocks, footnotes }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (!res.ok) {
          throw new Error((data as { error?: string }).error || `Erreur serveur (${res.status})`);
        }
        return { ...(data as { blocks: ContentBlock[]; footnotes: Footnote[]; correctionsCount: number }), usedAi: true };
      }
    } catch {
      // fall back to local cleaner below
    }
  }

  return { ...proofreadFrenchLocal(blocks, footnotes), usedAi: false };
}

function applyLocalAiExtraction(
  book: BookProject,
  page: BookPage,
  extracted: ExtractedPagePayload,
  replaceStemma: boolean,
  explicitFolio?: string,
  explicitHeader?: string
) {
  page.folio = explicitFolio?.trim() || extracted.folio || page.folio;
  page.runningHeader =
    explicitHeader?.trim() ||
    (page.runningHeader === 'Nouvelle page' ? extracted.runningHeader : undefined) ||
    extracted.runningHeader ||
    page.runningHeader;
  page.chapter = extracted.chapter || page.chapter;

  const existingPagePersonIds = book.persons
    .filter((p) => p.pageRefs.includes(page.id))
    .map((p) => p.id);
  let stemmaNodeIds = existingPagePersonIds;

  if ((replaceStemma || existingPagePersonIds.length === 0) && extracted.stemmaNodes?.length) {
    if (replaceStemma) {
      const removeSet = new Set(
        book.persons
          .filter((p) => p.pageRefs.length === 1 && p.pageRefs[0] === page.id)
          .map((p) => p.id)
      );
      book.persons = book.persons
        .filter((p) => !removeSet.has(p.id))
        .map((p) => ({ ...p, pageRefs: p.pageRefs.filter((r) => r !== page.id) }));
      book.edges = book.edges.filter(
        (e) => e.pageId !== page.id && !removeSet.has(e.sourceId) && !removeSet.has(e.targetId)
      );
    }

    const isDenseTree = extracted.stemmaNodes.length > 16;
    const spanX = isDenseTree ? 1550 : 1100;
    const spanY = isDenseTree ? 1320 : 700;

    const localToGlobalId = new Map<string, string>();
    const newPersons: PersonNode[] = extracted.stemmaNodes.map((node, idx) => {
      const id = uid('p');
      localToGlobalId.set(node.localId, id);
      return {
        id,
        canonicalName: node.canonicalName,
        gens: node.gens,
        titles: node.titles,
        dates: node.dates,
        notes: node.notes,
        isUncertain: Boolean(node.isUncertain),
        pageRefs: [page.id],
        x: Math.round(
          ((Number.isFinite(node.xPercent) ? node.xPercent : (idx % 4) * 25 + 12) / 100) * spanX +
            80
        ),
        y: Math.round(
          ((Number.isFinite(node.yPercent) ? node.yPercent : Math.floor(idx / 4) * 25 + 12) / 100) *
            spanY +
            60
        ),
      };
    });

    for (const edge of extracted.stemmaEdges ?? []) {
      const sourceId = localToGlobalId.get(edge.sourceLocalId);
      const targetId = localToGlobalId.get(edge.targetLocalId);
      if (sourceId && targetId && sourceId !== targetId) {
        book.edges.push({
          id: uid('e'),
          sourceId,
          targetId,
          type: edge.type,
          label: edge.label,
          pageId: page.id,
        });
      }
    }

    book.persons.push(...newPersons);
    stemmaNodeIds = newPersons.map((p) => p.id);
  }

  const existingStemmata = page.blocks.filter((b) => b.type === 'stemma');
  const nextBlocks: ContentBlock[] = extracted.blocks.map((block) =>
    block.type === 'stemma'
      ? {
          type: 'stemma' as const,
          stemmaTitle: block.stemmaTitle || `Stemma — p. ${page.folio}`,
          stemmaNodeIds,
        }
      : {
          type: block.type,
          text: block.text || '',
        }
  );
  if (stemmaNodeIds.length > 0 && !nextBlocks.some((b) => b.type === 'stemma')) {
    nextBlocks.push(
      ...existingStemmata,
      ...(existingStemmata.length === 0
        ? [{ type: 'stemma' as const, stemmaTitle: `Stemma — p. ${page.folio}`, stemmaNodeIds }]
        : [])
    );
  }
  page.blocks = nextBlocks;
  if (extracted.footnotes.length > 0) {
    page.footnotes = extracted.footnotes;
  }
  page.mentionedNames = Array.from(
    new Set([...(page.mentionedNames ?? []), ...extracted.mentionedNames])
  );
  page.status = 'ai_extracted';
}

export async function fetchBook(): Promise<BookProject> {
  void detectServerCapability();
  if (cloudUserId) {
    return fetchFirestoreBook(cloudUserId);
  }
  return loadStaticBook();
}

export async function updateBookMeta(payload: {
  title?: string;
  subtitle?: string;
  authorOrSubject?: string;
}): Promise<BookProject> {
  if (cloudUserId) {
    return updateFirestoreBookMeta(cloudUserId, payload);
  }
  const book = await loadStaticBook();
  if (payload.title?.trim()) book.title = payload.title.trim();
  if (payload.subtitle !== undefined) book.subtitle = payload.subtitle.trim();
  if (payload.authorOrSubject !== undefined) book.authorOrSubject = payload.authorOrSubject.trim();
  return saveStaticBook(book);
}

export async function resetBookProject(): Promise<BookProject> {
  if (cloudUserId) {
    return replaceBookInFirestore(cloudUserId, structuredClone(INITIAL_BOOK_PROJECT));
  }
  return resetStaticBook();
}

export async function importBookArchive(rawBook: BookProject): Promise<BookProject> {
  const normalized: BookProject = {
    title: rawBook.title || INITIAL_BOOK_PROJECT.title,
    subtitle: rawBook.subtitle || '',
    authorOrSubject: rawBook.authorOrSubject || '',
    pages: Array.isArray(rawBook.pages) ? rawBook.pages : [],
    persons: Array.isArray(rawBook.persons) ? rawBook.persons : [],
    edges: Array.isArray(rawBook.edges) ? rawBook.edges : [],
    recomposedTrees: Array.isArray(rawBook.recomposedTrees) ? rawBook.recomposedTrees : [],
  };
  if (cloudUserId) {
    return replaceBookInFirestore(cloudUserId, normalized);
  }
  return importStaticBook(normalized);
}

export async function uploadPageScan(payload: {
  imagesDataUrls: string[];
  folio?: string;
  runningHeader?: string;
  targetPageId?: string;
  runAi?: boolean;
}): Promise<{ book: BookProject; page: BookPage }> {
  const compressedUrls = await Promise.all(
    payload.imagesDataUrls.map((u) => compressScanDataUrl(u))
  );

  if (cloudUserId) {
    const book = await fetchFirestoreBook(cloudUserId);
    const preparedImages = compressedUrls.map((dataUrl, idx) => ({
      id: uid('img'),
      dataUrl,
      label:
        compressedUrls.length > 1
          ? `Cliché ${idx + 1}/${compressedUrls.length}`
          : 'Page complète',
    }));

    let page: BookPage;
    let isNew = false;

    if (payload.targetPageId) {
      const existing = book.pages.find((p) => p.id === payload.targetPageId);
      if (!existing) throw new Error('Page cible introuvable.');
      existing.images.push(
        ...preparedImages.map((img) => ({ id: img.id, url: img.dataUrl, label: img.label }))
      );
      if (payload.folio?.trim()) existing.folio = payload.folio.trim();
      if (payload.runningHeader?.trim()) existing.runningHeader = payload.runningHeader.trim();
      page = existing;
    } else {
      isNew = true;
      const folio = payload.folio?.trim() || String(book.pages.length + 1);
      const header = payload.runningHeader?.trim() || 'Nouvelle page';
      page = {
        id: uid('page'),
        folio,
        runningHeader: header,
        chapter: payload.runningHeader?.trim() || `Page ${folio}`,
        images: preparedImages.map((img) => ({ id: img.id, url: img.dataUrl, label: img.label })),
        blocks: [
          {
            type: 'paragraph',
            text: 'Page importée. Saisissez le texte manuellement ou lancez la transcription.',
          },
        ],
        footnotes: [],
        mentionedNames: [],
        status: 'draft',
        createdAt: new Date().toISOString(),
      };
    }

    await saveNewOrUpdatedFirestorePage(cloudUserId, page, isNew, preparedImages);

    if (payload.runAi) {
      const priorCount = payload.targetPageId ? page.images.length - preparedImages.length : 0;
      const ocrInputs = page.images.map((img, idx) => ({
        url: idx >= priorCount ? payload.imagesDataUrls[idx - priorCount] || img.url : img.url,
        label: img.label,
      }));
      const extracted = await analyzeImagesUnified(
        ocrInputs,
        payload.folio?.trim() || page.folio
      );
      await applyAiExtractionToFirestore(
        cloudUserId,
        book,
        page,
        extracted,
        Boolean(payload.targetPageId),
        payload.folio?.trim()
      );
    }

    const updatedBook = await fetchFirestoreBook(cloudUserId);
    const updatedPage = updatedBook.pages.find((p) => p.id === page.id) || page;
    return { book: updatedBook, page: updatedPage };
  }

  // Local IndexedDB mode (when not signed in)
  const book = await loadStaticBook();
  const savedImages = compressedUrls.map((url, idx) => ({
    id: uid('img'),
    url,
    label:
      compressedUrls.length > 1
        ? `Cliché ${idx + 1}/${compressedUrls.length}`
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
          text: 'Page importée. Saisissez le texte manuellement ou lancez la transcription.',
        },
      ],
      footnotes: [],
      mentionedNames: [],
      status: 'draft',
      createdAt: new Date().toISOString(),
    };
    book.pages.push(page);
  }

  if (payload.runAi) {
    const priorCount = payload.targetPageId ? page.images.length - savedImages.length : 0;
    const ocrInputs = page.images.map((img, idx) => ({
      url: idx >= priorCount ? payload.imagesDataUrls[idx - priorCount] || img.url : img.url,
      label: img.label,
    }));
    const extracted = await analyzeImagesUnified(
      ocrInputs,
      payload.folio?.trim() || page.folio
    );
    applyLocalAiExtraction(
      book,
      page,
      extracted,
      Boolean(payload.targetPageId),
      payload.folio,
      payload.runningHeader
    );
  }

  const saved = await saveStaticBook(book);
  return { book: saved, page };
}

export async function addImagesToPage(
  pageId: string,
  imagesDataUrls: string[]
): Promise<{ book: BookProject; page: BookPage }> {
  const compressedUrls = await Promise.all(imagesDataUrls.map((u) => compressScanDataUrl(u)));

  if (cloudUserId) {
    const book = await fetchFirestoreBook(cloudUserId);
    const page = book.pages.find((p) => p.id === pageId);
    if (!page) throw new Error('Page introuvable.');
    const startIdx = page.images.length;
    const newItems = compressedUrls.map((dataUrl, idx) => ({
      id: uid('img'),
      dataUrl,
      label: `Cliché ${startIdx + idx + 1}`,
    }));
    page.images.push(
      ...newItems.map((item) => ({ id: item.id, url: item.dataUrl, label: item.label }))
    );
    await saveNewOrUpdatedFirestorePage(cloudUserId, page, false, newItems);
    const updatedBook = await fetchFirestoreBook(cloudUserId);
    return { book: updatedBook, page: updatedBook.pages.find((p) => p.id === pageId) || page };
  }

  const book = await loadStaticBook();
  const page = book.pages.find((p) => p.id === pageId);
  if (!page) throw new Error('Page introuvable.');
  const startIdx = page.images.length;
  page.images.push(
    ...compressedUrls.map((url, idx) => ({
      id: uid('img'),
      url,
      label: `Cliché ${startIdx + idx + 1}`,
    }))
  );
  const saved = await saveStaticBook(book);
  return { book: saved, page };
}

export async function deletePageImage(
  pageId: string,
  imageId: string
): Promise<{ book: BookProject; page: BookPage }> {
  if (cloudUserId) {
    const book = await fetchFirestoreBook(cloudUserId);
    const page = book.pages.find((p) => p.id === pageId);
    if (!page) throw new Error('Page introuvable.');
    if (page.images.length <= 1) {
      throw new Error('Une page doit conserver au moins une image source.');
    }
    const updatedBook = await removeFirestorePageImage(cloudUserId, page, imageId);
    return {
      book: updatedBook,
      page: updatedBook.pages.find((p) => p.id === pageId) || page,
    };
  }

  const book = await loadStaticBook();
  const page = book.pages.find((p) => p.id === pageId);
  if (!page) throw new Error('Page introuvable.');
  if (page.images.length <= 1) {
    throw new Error('Une page doit conserver au moins une image source.');
  }
  page.images = page.images.filter((img) => img.id !== imageId);
  const saved = await saveStaticBook(book);
  return { book: saved, page };
}

export async function analyzePageWithAi(
  pageId: string,
  replaceStemma = false,
  rotationDeg = 0
): Promise<{ book: BookProject; page: BookPage }> {
  if (cloudUserId) {
    const book = await fetchFirestoreBook(cloudUserId);
    const page = book.pages.find((p) => p.id === pageId);
    if (!page) throw new Error('Page introuvable.');
    const extracted = await analyzeImagesUnified(
      page.images.map((i) => ({ url: i.url, label: i.label })),
      page.folio,
      rotationDeg
    );
    await applyAiExtractionToFirestore(cloudUserId, book, page, extracted, replaceStemma, page.folio);
    const updatedBook = await fetchFirestoreBook(cloudUserId);
    return {
      book: updatedBook,
      page: updatedBook.pages.find((p) => p.id === pageId) || page,
    };
  }

  const book = await loadStaticBook();
  const page = book.pages.find((p) => p.id === pageId);
  if (!page) throw new Error('Page introuvable.');

  const extracted = await analyzeImagesUnified(
    page.images.map((i) => ({ url: i.url, label: i.label })),
    page.folio,
    rotationDeg
  );

  applyLocalAiExtraction(book, page, extracted, replaceStemma, page.folio);

  const saved = await saveStaticBook(book);
  return { book: saved, page };
}

export async function updatePage(
  pageId: string,
  payload: Partial<
    Pick<BookPage, 'folio' | 'runningHeader' | 'chapter' | 'blocks' | 'footnotes' | 'mentionedNames' | 'status'>
  >
): Promise<BookProject> {
  if (cloudUserId) {
    return updateFirestorePageFields(cloudUserId, pageId, payload);
  }
  const book = await loadStaticBook();
  const page = book.pages.find((p) => p.id === pageId);
  if (!page) throw new Error('Page introuvable.');
  Object.assign(page, payload);
  return saveStaticBook(book);
}

export async function deletePage(pageId: string): Promise<BookProject> {
  if (cloudUserId) {
    const book = await fetchFirestoreBook(cloudUserId);
    return deleteFirestorePage(cloudUserId, book, pageId);
  }
  const book = await loadStaticBook();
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
  return saveStaticBook(book);
}

export async function createPerson(
  payload: Omit<PersonNode, 'id'>
): Promise<{ book: BookProject; person: PersonNode }> {
  if (cloudUserId) {
    return createFirestorePerson(cloudUserId, payload);
  }
  const book = await loadStaticBook();
  const person: PersonNode = { ...payload, id: uid('p') };
  book.persons.push(person);
  const saved = await saveStaticBook(book);
  return { book: saved, person };
}

export async function updatePerson(
  personId: string,
  payload: Partial<Omit<PersonNode, 'id'>>
): Promise<{ book: BookProject; person: PersonNode }> {
  if (cloudUserId) {
    return updateFirestorePerson(cloudUserId, personId, payload);
  }
  const book = await loadStaticBook();
  const person = book.persons.find((p) => p.id === personId);
  if (!person) throw new Error('Personnage introuvable.');
  Object.assign(person, payload);
  const saved = await saveStaticBook(book);
  return { book: saved, person };
}

export async function batchUpdatePersonPositions(
  positions: Array<{ id: string; x: number; y: number }>
): Promise<BookProject> {
  if (cloudUserId) {
    return batchUpdateFirestorePositions(cloudUserId, positions);
  }
  const book = await loadStaticBook();
  const map = new Map(positions.map((pos) => [pos.id, pos]));
  for (const p of book.persons) {
    const pos = map.get(p.id);
    if (pos) {
      p.x = Math.round(pos.x);
      p.y = Math.round(pos.y);
    }
  }
  return saveStaticBook(book);
}

export async function mergePersons(keepId: string, mergeId: string): Promise<BookProject> {
  if (cloudUserId) {
    const book = await fetchFirestoreBook(cloudUserId);
    return mergeFirestorePersons(cloudUserId, book, keepId, mergeId);
  }
  const book = await loadStaticBook();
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
  return saveStaticBook(book);
}

export async function deletePerson(personId: string): Promise<BookProject> {
  if (cloudUserId) {
    const book = await fetchFirestoreBook(cloudUserId);
    return deleteFirestorePerson(cloudUserId, book, personId);
  }
  const book = await loadStaticBook();
  book.persons = book.persons.filter((p) => p.id !== personId);
  book.edges = book.edges.filter((e) => e.sourceId !== personId && e.targetId !== personId);
  return saveStaticBook(book);
}

export async function createEdge(payload: {
  sourceId: string;
  targetId: string;
  type: EdgeType;
  label?: string;
  pageId?: string;
}): Promise<{ book: BookProject; edge: GenealogyEdge }> {
  if (cloudUserId) {
    return createFirestoreEdge(cloudUserId, payload);
  }
  const book = await loadStaticBook();
  const edge: GenealogyEdge = { ...payload, id: uid('e') };
  book.edges.push(edge);
  const saved = await saveStaticBook(book);
  return { book: saved, edge };
}

export async function updateEdge(
  edgeId: string,
  payload: { type?: EdgeType; label?: string; swap?: boolean }
): Promise<BookProject> {
  if (cloudUserId) {
    const book = await fetchFirestoreBook(cloudUserId);
    const edge = book.edges.find((e) => e.id === edgeId);
    if (!edge) throw new Error('Lien introuvable.');
    return updateFirestoreEdge(cloudUserId, edge, payload);
  }
  const book = await loadStaticBook();
  const edge = book.edges.find((e) => e.id === edgeId);
  if (!edge) throw new Error('Lien introuvable.');
  if (payload.type) edge.type = payload.type;
  if (payload.label !== undefined) edge.label = payload.label || undefined;
  if (payload.swap) {
    const tmp = edge.sourceId;
    edge.sourceId = edge.targetId;
    edge.targetId = tmp;
  }
  return saveStaticBook(book);
}

export async function deleteEdge(edgeId: string): Promise<BookProject> {
  if (cloudUserId) {
    return deleteFirestoreEdge(cloudUserId, edgeId);
  }
  const book = await loadStaticBook();
  book.edges = book.edges.filter((e) => e.id !== edgeId);
  return saveStaticBook(book);
}

export async function createRecomposedTree(payload: {
  title: string;
  description?: string;
  nodeIds: string[];
}): Promise<{ book: BookProject; tree: RecomposedTree }> {
  if (cloudUserId) {
    return createFirestoreRecomposedTree(cloudUserId, payload);
  }
  const book = await loadStaticBook();
  const tree: RecomposedTree = {
    id: uid('tree'),
    title: payload.title,
    description: payload.description,
    nodeIds: payload.nodeIds,
    createdAt: new Date().toISOString(),
  };
  book.recomposedTrees.push(tree);
  const saved = await saveStaticBook(book);
  return { book: saved, tree };
}

export async function deleteRecomposedTree(treeId: string): Promise<BookProject> {
  if (cloudUserId) {
    return deleteFirestoreRecomposedTree(cloudUserId, treeId);
  }
  const book = await loadStaticBook();
  book.recomposedTrees = book.recomposedTrees.filter((t) => t.id !== treeId);
  return saveStaticBook(book);
}
