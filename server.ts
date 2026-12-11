import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { analyzeBookPageImages, proofreadFrenchAcademicText } from './server/geminiService.ts';
import {
  loadBook,
  readPageImageAsBase64,
  resetBook,
  resolveSafeUploadPath,
  saveBook,
  saveUploadedImage,
} from './server/store.ts';
import type {
  BookPage,
  BookProject,
  EdgeType,
  GenealogyEdge,
  PageImage,
  PersonNode,
  RecomposedTree,
} from './src/types/book.ts';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '50mb' }));

function applyExtractionToPage(
  book: BookProject,
  page: BookPage,
  extracted: Awaited<ReturnType<typeof analyzeBookPageImages>>,
  replaceStemma: boolean,
  explicitFolio?: string
) {
  page.folio = explicitFolio?.trim() || extracted.folio || page.folio;
  page.runningHeader = extracted.runningHeader || page.runningHeader;
  page.chapter = extracted.chapter || page.chapter;
  page.footnotes = extracted.footnotes;
  page.mentionedNames = Array.from(
    new Set([...(page.mentionedNames ?? []), ...extracted.mentionedNames])
  );
  page.status = 'ai_extracted';

  const existingPagePersonIds = book.persons
    .filter((p) => p.pageRefs.includes(page.id))
    .map((p) => p.id);

  let stemmaNodeIds = existingPagePersonIds;

  if ((replaceStemma || existingPagePersonIds.length === 0) && extracted.stemmaNodes.length > 0) {
    if (replaceStemma) {
      const removeSet = new Set(
        book.persons
          .filter((p) => p.pageRefs.length === 1 && p.pageRefs[0] === page.id)
          .map((p) => p.id)
      );
      book.persons = book.persons
        .filter((p) => !removeSet.has(p.id))
        .map((p) => ({ ...p, pageRefs: p.pageRefs.filter((ref) => ref !== page.id) }));
      book.edges = book.edges.filter(
        (e) => e.pageId !== page.id && !removeSet.has(e.sourceId) && !removeSet.has(e.targetId)
      );
    }

    const isDenseTree = extracted.stemmaNodes.length > 16;
    const spanX = isDenseTree ? 1550 : 1100;
    const spanY = isDenseTree ? 1320 : 700;

    const localToGlobalId = new Map<string, string>();
    const newPersons: PersonNode[] = extracted.stemmaNodes.map((node, idx) => {
      const id = `p-${crypto.randomBytes(4).toString('hex')}`;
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
          ((Number.isFinite(node.xPercent) ? node.xPercent : (idx % 4) * 25 + 12) / 100) * spanX + 80
        ),
        y: Math.round(
          ((Number.isFinite(node.yPercent) ? node.yPercent : Math.floor(idx / 4) * 25 + 12) / 100) *
            spanY +
            60
        ),
      };
    });

    const newEdges: GenealogyEdge[] = [];
    for (const edge of extracted.stemmaEdges) {
      const sourceId = localToGlobalId.get(edge.sourceLocalId);
      const targetId = localToGlobalId.get(edge.targetLocalId);
      if (sourceId && targetId && sourceId !== targetId) {
        newEdges.push({
          id: `e-${crypto.randomBytes(4).toString('hex')}`,
          sourceId,
          targetId,
          type: edge.type,
          label: edge.label,
          pageId: page.id,
        });
      }
    }

    book.persons.push(...newPersons);
    book.edges.push(...newEdges);
    stemmaNodeIds = newPersons.map((p) => p.id);
  }

  page.blocks = extracted.blocks.map((block) =>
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

  if (stemmaNodeIds.length > 0 && !page.blocks.some((b) => b.type === 'stemma')) {
    page.blocks.push({
      type: 'stemma',
      stemmaTitle: `Stemma — p. ${page.folio}`,
      stemmaNodeIds,
    });
  }
}

// Serve uploaded scan images safely
app.get('/api/uploads/:filename', (req, res) => {
  const filePath = resolveSafeUploadPath(req.params.filename);
  if (!filePath) {
    res.status(404).json({ error: 'Fichier introuvable.' });
    return;
  }
  res.sendFile(filePath);
});

// Lightweight health probe for client capability detection
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, gemini: Boolean(process.env.GEMINI_API_KEY) });
});

// Get full digitized book project
app.get('/api/book', (_req, res) => {
  const book = loadBook();
  res.json(book);
});

// Update book title/subtitle/author
app.patch('/api/book/meta', (req, res) => {
  const { title, subtitle, authorOrSubject } = req.body ?? {};
  const book = loadBook();
  if (typeof title === 'string' && title.trim()) {
    book.title = title.trim();
  }
  if (typeof subtitle === 'string') {
    book.subtitle = subtitle.trim();
  }
  if (typeof authorOrSubject === 'string') {
    book.authorOrSubject = authorOrSubject.trim();
  }
  saveBook(book);
  res.json(book);
});

// Reset book to initial 3 sample pages
app.post('/api/book/reset', (_req, res) => {
  const book = resetBook();
  res.json(book);
});

// Upload 1 or multiple scan photos as a new page OR attach them to an existing page
app.post('/api/pages/upload', async (req, res) => {
  try {
    const {
      imagesDataUrls,
      imageDataUrl,
      folio,
      runningHeader,
      targetPageId,
      runAi = true,
    } = req.body ?? {};

    const rawUrls: string[] = Array.isArray(imagesDataUrls)
      ? imagesDataUrls.filter((u): u is string => typeof u === 'string' && u.length > 0)
      : typeof imageDataUrl === 'string' && imageDataUrl
        ? [imageDataUrl]
        : [];

    if (rawUrls.length === 0) {
      res.status(400).json({ error: 'Aucune image fournie.' });
      return;
    }

    const savedImages: PageImage[] = rawUrls.map((dataUrl, idx) => {
      const { publicUrl } = saveUploadedImage(dataUrl);
      return {
        id: `img-${crypto.randomBytes(4).toString('hex')}`,
        url: publicUrl,
        label: rawUrls.length > 1 ? `Cliché ${idx + 1}/${rawUrls.length}` : 'Page complète',
      };
    });

    const book = loadBook();
    let page: BookPage;

    if (typeof targetPageId === 'string' && targetPageId) {
      const existing = book.pages.find((p) => p.id === targetPageId);
      if (!existing) {
        res.status(404).json({ error: 'Page cible introuvable.' });
        return;
      }
      existing.images.push(...savedImages);
      if (typeof folio === 'string' && folio.trim()) {
        existing.folio = folio.trim();
      }
      if (typeof runningHeader === 'string' && runningHeader.trim()) {
        existing.runningHeader = runningHeader.trim();
      }
      page = existing;
    } else {
      const pageId = `page-${crypto.randomBytes(4).toString('hex')}`;
      page = {
        id: pageId,
        folio:
          typeof folio === 'string' && folio.trim()
            ? folio.trim()
            : String(book.pages.length + 1),
        runningHeader:
          typeof runningHeader === 'string' && runningHeader.trim()
            ? runningHeader.trim()
            : 'Nouvelle page',
        chapter:
          typeof runningHeader === 'string' && runningHeader.trim()
            ? runningHeader.trim()
            : `Page ${typeof folio === 'string' && folio.trim() ? folio.trim() : book.pages.length + 1}`,
        images: savedImages,
        blocks: [
          {
            type: 'paragraph',
            text: 'Page importée. Lancez la transcription IA ou saisissez le texte manuellement.',
          },
        ],
        footnotes: [],
        mentionedNames: [],
        status: 'draft',
        createdAt: new Date().toISOString(),
      };
      book.pages.push(page);
    }

    if (runAi) {
      const imagePayloads = page.images.map((img) => ({
        ...readPageImageAsBase64(img.url),
        label: img.label,
      }));
      const explicitFolio = typeof folio === 'string' && folio.trim() ? folio.trim() : undefined;
      const extracted = await analyzeBookPageImages(imagePayloads, explicitFolio || page.folio);
      applyExtractionToPage(book, page, extracted, Boolean(targetPageId), explicitFolio);
    }

    saveBook(book);
    res.status(201).json({ book, page });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erreur lors de l'importation.";
    res.status(500).json({ error: message });
  }
});

// Add extra photo(s) to an existing page
app.post('/api/pages/:id/images', (req, res) => {
  try {
    const book = loadBook();
    const page = book.pages.find((p) => p.id === req.params.id);
    if (!page) {
      res.status(404).json({ error: 'Page introuvable.' });
      return;
    }
    const { imagesDataUrls, imageDataUrl } = req.body ?? {};
    const rawUrls: string[] = Array.isArray(imagesDataUrls)
      ? imagesDataUrls.filter((u): u is string => typeof u === 'string' && u.length > 0)
      : typeof imageDataUrl === 'string' && imageDataUrl
        ? [imageDataUrl]
        : [];
    if (rawUrls.length === 0) {
      res.status(400).json({ error: 'Aucune image fournie.' });
      return;
    }
    const startIdx = page.images.length;
    const added: PageImage[] = rawUrls.map((dataUrl, idx) => {
      const { publicUrl } = saveUploadedImage(dataUrl);
      return {
        id: `img-${crypto.randomBytes(4).toString('hex')}`,
        url: publicUrl,
        label: `Cliché ${startIdx + idx + 1}`,
      };
    });
    page.images.push(...added);
    saveBook(book);
    res.json({ book, page });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erreur lors de l'ajout de la photo.";
    res.status(500).json({ error: message });
  }
});

// Remove one photo from a multi-photo page
app.delete('/api/pages/:id/images/:imageId', (req, res) => {
  const book = loadBook();
  const page = book.pages.find((p) => p.id === req.params.id);
  if (!page) {
    res.status(404).json({ error: 'Page introuvable.' });
    return;
  }
  if (page.images.length <= 1) {
    res.status(400).json({ error: 'Une page doit conserver au moins une image source.' });
    return;
  }
  page.images = page.images.filter((img) => img.id !== req.params.imageId);
  saveBook(book);
  res.json({ book, page });
});

// Analyze or re-analyze all photos of an existing page with Gemini Vision
app.post('/api/pages/:id/analyze', async (req, res) => {
  try {
    const book = loadBook();
    const page = book.pages.find((p) => p.id === req.params.id);
    if (!page) {
      res.status(404).json({ error: 'Page introuvable.' });
      return;
    }

    const replaceStemma = Boolean(req.body?.replaceStemma);
    const imagePayloads = page.images.map((img) => ({
      ...readPageImageAsBase64(img.url),
      label: img.label,
    }));
    const extracted = await analyzeBookPageImages(imagePayloads, page.folio);
    applyExtractionToPage(book, page, extracted, replaceStemma, page.folio);

    saveBook(book);
    res.json({ book, page });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erreur lors de l'analyse IA.";
    res.status(500).json({ error: message });
  }
});

// Stateless Gemini Vision endpoint for cloud-synced clients (Firestore / browser storage)
app.post('/api/ai/analyze-images', async (req, res) => {
  try {
    const { images, folioHint } = req.body ?? {};
    if (!Array.isArray(images) || images.length === 0) {
      res.status(400).json({ error: 'Aucune image fournie.' });
      return;
    }

    const imagePayloads: Array<{ mimeType: string; base64: string; label?: string }> = [];
    for (const item of images) {
      const url = typeof item?.url === 'string' ? item.url : typeof item?.dataUrl === 'string' ? item.dataUrl : '';
      const label = typeof item?.label === 'string' ? item.label : undefined;
      if (!url) continue;

      if (url.startsWith('data:image/')) {
        const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(url.trim());
        if (match) {
          imagePayloads.push({
            mimeType: match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase(),
            base64: match[2],
            label,
          });
        }
      } else if (url.startsWith('/assets/aistudio/') || url.startsWith('/api/uploads/')) {
        imagePayloads.push({
          ...readPageImageAsBase64(url),
          label,
        });
      }
    }

    if (imagePayloads.length === 0) {
      res.status(400).json({ error: 'Aucune image exploitable pour la vision IA.' });
      return;
    }

    const extracted = await analyzeBookPageImages(
      imagePayloads,
      typeof folioHint === 'string' ? folioHint : undefined
    );
    res.json(extracted);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erreur lors de l'analyse IA.";
    res.status(500).json({ error: message });
  }
});

// French academic spellcheck & OCR cleanup endpoint
app.post('/api/ai/proofread', async (req, res) => {
  try {
    const { blocks, footnotes } = req.body ?? {};
    if (!Array.isArray(blocks) || !Array.isArray(footnotes)) {
      res.status(400).json({ error: 'Blocs et notes requis.' });
      return;
    }
    const result = await proofreadFrenchAcademicText({ blocks, footnotes });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur lors de la correction orthographique.';
    res.status(500).json({ error: message });
  }
});

// Update page transcription/metadata/folio number
app.patch('/api/pages/:id', (req, res) => {
  const book = loadBook();
  const page = book.pages.find((p) => p.id === req.params.id);
  if (!page) {
    res.status(404).json({ error: 'Page introuvable.' });
    return;
  }
  const { folio, runningHeader, chapter, blocks, footnotes, mentionedNames, status } = req.body ?? {};
  if (typeof folio === 'string' && folio.trim()) page.folio = folio.trim();
  if (typeof runningHeader === 'string') page.runningHeader = runningHeader;
  if (typeof chapter === 'string') page.chapter = chapter;
  if (Array.isArray(blocks)) page.blocks = blocks;
  if (Array.isArray(footnotes)) page.footnotes = footnotes;
  if (Array.isArray(mentionedNames)) page.mentionedNames = mentionedNames;
  if (status === 'verified' || status === 'ai_extracted' || status === 'draft') {
    page.status = status;
  }
  saveBook(book);
  res.json(book);
});

// Delete a page
app.delete('/api/pages/:id', (req, res) => {
  const book = loadBook();
  const idx = book.pages.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Page introuvable.' });
    return;
  }
  const pageId = book.pages[idx].id;
  book.pages.splice(idx, 1);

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
  book.recomposedTrees = book.recomposedTrees.map((t) => ({
    ...t,
    nodeIds: t.nodeIds.filter((nid) => !orphanIds.has(nid)),
  }));

  saveBook(book);
  res.json(book);
});

// Create a new person node
app.post('/api/persons', (req, res) => {
  const { canonicalName, gens, titles, dates, notes, isUncertain, pageRefs, x, y } = req.body ?? {};
  if (typeof canonicalName !== 'string' || !canonicalName.trim()) {
    res.status(400).json({ error: 'Le nom de la personne est requis.' });
    return;
  }
  const book = loadBook();
  const person: PersonNode = {
    id: `p-${crypto.randomBytes(4).toString('hex')}`,
    canonicalName: canonicalName.trim(),
    gens: typeof gens === 'string' && gens.trim() ? gens.trim() : undefined,
    titles: typeof titles === 'string' && titles.trim() ? titles.trim() : undefined,
    dates: typeof dates === 'string' && dates.trim() ? dates.trim() : undefined,
    notes: typeof notes === 'string' && notes.trim() ? notes.trim() : undefined,
    isUncertain: Boolean(isUncertain),
    pageRefs: Array.isArray(pageRefs) && pageRefs.length > 0 ? pageRefs : [],
    x: typeof x === 'number' ? x : 320,
    y: typeof y === 'number' ? y : 200,
  };
  book.persons.push(person);
  saveBook(book);
  res.status(201).json({ book, person });
});

// Update person node
app.patch('/api/persons/:id', (req, res) => {
  const book = loadBook();
  const person = book.persons.find((p) => p.id === req.params.id);
  if (!person) {
    res.status(404).json({ error: 'Personnage introuvable.' });
    return;
  }
  const { canonicalName, gens, titles, dates, notes, isUncertain, pageRefs, x, y } = req.body ?? {};
  if (typeof canonicalName === 'string' && canonicalName.trim()) {
    person.canonicalName = canonicalName.trim();
  }
  if (gens !== undefined) person.gens = typeof gens === 'string' && gens.trim() ? gens.trim() : undefined;
  if (titles !== undefined) person.titles = typeof titles === 'string' && titles.trim() ? titles.trim() : undefined;
  if (dates !== undefined) person.dates = typeof dates === 'string' && dates.trim() ? dates.trim() : undefined;
  if (notes !== undefined) person.notes = typeof notes === 'string' && notes.trim() ? notes.trim() : undefined;
  if (typeof isUncertain === 'boolean') person.isUncertain = isUncertain;
  if (Array.isArray(pageRefs)) person.pageRefs = pageRefs;
  if (typeof x === 'number' && Number.isFinite(x)) person.x = Math.round(x);
  if (typeof y === 'number' && Number.isFinite(y)) person.y = Math.round(y);
  saveBook(book);
  res.json({ book, person });
});

// Batch update node coordinates
app.post('/api/persons/positions', (req, res) => {
  const positions = req.body?.positions;
  if (!Array.isArray(positions)) {
    res.status(400).json({ error: 'Liste de positions requise.' });
    return;
  }
  const book = loadBook();
  const map = new Map<string, { x: number; y: number }>();
  for (const item of positions) {
    if (item && typeof item.id === 'string' && typeof item.x === 'number' && typeof item.y === 'number') {
      map.set(item.id, { x: Math.round(item.x), y: Math.round(item.y) });
    }
  }
  for (const person of book.persons) {
    const pos = map.get(person.id);
    if (pos) {
      person.x = pos.x;
      person.y = pos.y;
    }
  }
  saveBook(book);
  res.json(book);
});

// Merge two person records across pages
app.post('/api/persons/merge', (req, res) => {
  const { keepId, mergeId } = req.body ?? {};
  if (typeof keepId !== 'string' || typeof mergeId !== 'string' || keepId === mergeId) {
    res.status(400).json({ error: 'Identifiants de fusion invalides.' });
    return;
  }
  const book = loadBook();
  const keep = book.persons.find((p) => p.id === keepId);
  const target = book.persons.find((p) => p.id === mergeId);
  if (!keep || !target) {
    res.status(404).json({ error: 'Un des personnages est introuvable.' });
    return;
  }

  keep.pageRefs = Array.from(new Set([...keep.pageRefs, ...target.pageRefs]));
  if (!keep.gens && target.gens) keep.gens = target.gens;
  if (!keep.titles && target.titles) keep.titles = target.titles;
  if (!keep.dates && target.dates) keep.dates = target.dates;
  if (target.notes && keep.notes !== target.notes) {
    keep.notes = keep.notes ? `${keep.notes} · ${target.notes}` : target.notes;
  }

  const seenEdgeKeys = new Set<string>();
  const nextEdges: GenealogyEdge[] = [];
  for (const edge of book.edges) {
    const sourceId = edge.sourceId === mergeId ? keepId : edge.sourceId;
    const targetId = edge.targetId === mergeId ? keepId : edge.targetId;
    if (sourceId === targetId) continue;
    const key = `${sourceId}|${targetId}|${edge.type}`;
    if (!seenEdgeKeys.has(key)) {
      seenEdgeKeys.add(key);
      nextEdges.push({ ...edge, sourceId, targetId });
    }
  }
  book.edges = nextEdges;

  for (const page of book.pages) {
    for (const block of page.blocks) {
      if (block.type === 'stemma' && Array.isArray(block.stemmaNodeIds)) {
        block.stemmaNodeIds = Array.from(
          new Set(block.stemmaNodeIds.map((id) => (id === mergeId ? keepId : id)))
        );
      }
    }
  }

  for (const tree of book.recomposedTrees) {
    tree.nodeIds = Array.from(
      new Set(tree.nodeIds.map((id) => (id === mergeId ? keepId : id)))
    );
  }

  book.persons = book.persons.filter((p) => p.id !== mergeId);
  saveBook(book);
  res.json(book);
});

// Delete a person node and its edges
app.delete('/api/persons/:id', (req, res) => {
  const book = loadBook();
  const id = req.params.id;
  book.persons = book.persons.filter((p) => p.id !== id);
  book.edges = book.edges.filter((e) => e.sourceId !== id && e.targetId !== id);
  for (const page of book.pages) {
    for (const block of page.blocks) {
      if (block.type === 'stemma' && Array.isArray(block.stemmaNodeIds)) {
        block.stemmaNodeIds = block.stemmaNodeIds.filter((nid) => nid !== id);
      }
    }
  }
  for (const tree of book.recomposedTrees) {
    tree.nodeIds = tree.nodeIds.filter((nid) => nid !== id);
  }
  saveBook(book);
  res.json(book);
});

// Create a genealogical edge
app.post('/api/edges', (req, res) => {
  const { sourceId, targetId, type, label, pageId } = req.body ?? {};
  const validTypes = new Set<EdgeType>([
    'parent_child_certain',
    'parent_child_uncertain',
    'descent_indirect',
    'marriage',
    'adoption',
    'research_hypothesis',
  ]);
  if (
    typeof sourceId !== 'string' ||
    typeof targetId !== 'string' ||
    sourceId === targetId ||
    !validTypes.has(type)
  ) {
    res.status(400).json({ error: 'Paramètres de lien généalogique invalides.' });
    return;
  }

  const book = loadBook();
  const exists = book.persons.some((p) => p.id === sourceId) && book.persons.some((p) => p.id === targetId);
  if (!exists) {
    res.status(404).json({ error: 'Personnages source ou cible introuvables.' });
    return;
  }

  const edge: GenealogyEdge = {
    id: `e-${crypto.randomBytes(4).toString('hex')}`,
    sourceId,
    targetId,
    type,
    label: typeof label === 'string' && label.trim() ? label.trim() : undefined,
    pageId: typeof pageId === 'string' && pageId.trim() ? pageId.trim() : 'unified',
  };
  book.edges.push(edge);
  saveBook(book);
  res.status(201).json({ book, edge });
});

// Update edge type or label
app.patch('/api/edges/:id', (req, res) => {
  const book = loadBook();
  const edge = book.edges.find((e) => e.id === req.params.id);
  if (!edge) {
    res.status(404).json({ error: 'Lien introuvable.' });
    return;
  }
  const { type, label, swap } = req.body ?? {};
  if (type) edge.type = type;
  if (label !== undefined) edge.label = typeof label === 'string' && label.trim() ? label.trim() : undefined;
  if (swap) {
    const tmp = edge.sourceId;
    edge.sourceId = edge.targetId;
    edge.targetId = tmp;
  }
  saveBook(book);
  res.json(book);
});

// Delete a genealogical edge
app.delete('/api/edges/:id', (req, res) => {
  const book = loadBook();
  book.edges = book.edges.filter((e) => e.id !== req.params.id);
  saveBook(book);
  res.json(book);
});

// Save a custom recomposed tree
app.post('/api/trees', (req, res) => {
  const { title, description, nodeIds } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim() || !Array.isArray(nodeIds)) {
    res.status(400).json({ error: 'Titre et liste de nœuds requis.' });
    return;
  }
  const book = loadBook();
  const validNodeSet = new Set(book.persons.map((p) => p.id));
  const tree: RecomposedTree = {
    id: `tree-${crypto.randomBytes(4).toString('hex')}`,
    title: title.trim(),
    description: typeof description === 'string' && description.trim() ? description.trim() : undefined,
    nodeIds: Array.from(new Set(nodeIds.filter((id): id is string => typeof id === 'string' && validNodeSet.has(id)))),
    createdAt: new Date().toISOString(),
  };
  book.recomposedTrees.push(tree);
  saveBook(book);
  res.status(201).json({ book, tree });
});

// Delete a custom recomposed tree
app.delete('/api/trees/:id', (req, res) => {
  const book = loadBook();
  book.recomposedTrees = book.recomposedTrees.filter((t) => t.id !== req.params.id);
  saveBook(book);
  res.json(book);
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StemmaCodex server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
