import { INITIAL_BOOK_PROJECT } from '../../server/seedBook';
import type { BookPage, BookProject, ContentBlock, Footnote } from '../types/book';
import { resolveAssetUrl } from '../utils/assetUrl';

const DB_NAME = 'stemmacodex_db';
const DB_VERSION = 1;
const STORE_NAME = 'projects';
const PROJECT_KEY = 'active_book';
const LEGACY_LS_KEY = 'stemmacodex_book_v1';

function parseFolioKey(folio: string): number {
  const match = /(\d+)/.exec(folio);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export function sortPages(pages: BookPage[]): BookPage[] {
  return [...pages].sort((a, b) => {
    const ka = parseFolioKey(a.folio);
    const kb = parseFolioKey(b.folio);
    if (ka !== kb) return ka - kb;
    return a.folio.localeCompare(b.folio, 'fr', { numeric: true });
  });
}

function normalizeBook(book: BookProject): BookProject {
  return {
    title: book.title || INITIAL_BOOK_PROJECT.title,
    subtitle: book.subtitle || INITIAL_BOOK_PROJECT.subtitle,
    authorOrSubject: book.authorOrSubject || INITIAL_BOOK_PROJECT.authorOrSubject,
    pages: sortPages(book.pages ?? []),
    persons: book.persons ?? [],
    edges: book.edges ?? [],
    recomposedTrees: book.recomposedTrees ?? [],
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadStaticBook(): Promise<BookProject> {
  try {
    const db = await openDb();
    const fromIdb = await new Promise<BookProject | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(PROJECT_KEY);
      req.onsuccess = () => resolve(req.result as BookProject | undefined);
      req.onerror = () => reject(req.error);
    });
    if (fromIdb) {
      return normalizeBook(fromIdb);
    }
  } catch {
    // fallback below
  }

  try {
    const legacy = localStorage.getItem(LEGACY_LS_KEY);
    if (legacy) {
      const parsed = normalizeBook(JSON.parse(legacy) as BookProject);
      await saveStaticBook(parsed);
      return parsed;
    }
  } catch {
    // ignore
  }

  const initial = normalizeBook(structuredClone(INITIAL_BOOK_PROJECT));
  await saveStaticBook(initial);
  return initial;
}

export async function saveStaticBook(book: BookProject): Promise<BookProject> {
  const normalized = normalizeBook(book);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(normalized, PROJECT_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      localStorage.setItem(LEGACY_LS_KEY, JSON.stringify(normalized));
    } catch {
      // ignore quota error
    }
  }
  return normalized;
}

export async function resetStaticBook(): Promise<BookProject> {
  const initial = normalizeBook(structuredClone(INITIAL_BOOK_PROJECT));
  return saveStaticBook(initial);
}

export async function importStaticBook(book: BookProject): Promise<BookProject> {
  return saveStaticBook(book);
}

function parseOcrTextToBookStructure(
  rawText: string,
  hintFolio?: string
): {
  folio: string;
  runningHeader: string;
  chapter: string;
  blocks: ContentBlock[];
  footnotes: Footnote[];
  mentionedNames: string[];
} {
  // Un-hyphenate line wraps
  const cleaned = rawText
    .replace(/-\s*\n\s*/g, '')
    .replace(/\r\n/g, '\n')
    .trim();

  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let detectedFolio = hintFolio?.trim() || '';
  let runningHeader = '';
  let headingText = '';

  const bodyLines: string[] = [];
  const footnoteLines: string[] = [];
  let inFootnotes = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check top header line for page number & running header
    if (i <= 2 && !detectedFolio && /^\d{1,4}$/.test(line)) {
      detectedFolio = line;
      continue;
    }
    if (i <= 2 && !headingText && /^[I|V|X]+\]\s+.+/.test(line)) {
      headingText = line;
      runningHeader = line;
      continue;
    }
    if (i <= 1 && !runningHeader && line.length < 42 && !line.endsWith('.')) {
      const folioMatch = /^(\d{1,4})\s+(.+)$/.exec(line) || /^(.+?)\s+(\d{1,4})$/.exec(line);
      if (folioMatch) {
        if (/^\d+$/.test(folioMatch[1])) {
          if (!detectedFolio) detectedFolio = folioMatch[1];
          runningHeader = folioMatch[2];
        } else {
          runningHeader = folioMatch[1];
          if (!detectedFolio) detectedFolio = folioMatch[2];
        }
        continue;
      }
    }

    // Detect start of footnote block (line starting with small number 1-30 + dot/space + capital letter)
    if (!inFootnotes && i > lines.length * 0.45 && /^\d{1,2}[.)]?\s+[A-ZÉÈÀÂÊÎÔÛÇ«(]/.test(line)) {
      inFootnotes = true;
    }

    if (inFootnotes) {
      footnoteLines.push(line);
    } else {
      bodyLines.push(line);
    }
  }

  // Group body lines into paragraphs
  const blocks: ContentBlock[] = [];
  if (headingText) {
    blocks.push({ type: 'heading', text: headingText });
  }

  let currentPara = '';
  for (const line of bodyLines) {
    if (!currentPara) {
      currentPara = line;
    } else {
      const prevEndedSentence = /[.!?»"]$/.test(currentPara) && currentPara.length > 180;
      if (prevEndedSentence && /^[A-ZÉÈÀÂÊÎÔÛÇ]/.test(line)) {
        blocks.push({ type: 'paragraph', text: currentPara });
        currentPara = line;
      } else {
        currentPara += ' ' + line;
      }
    }
  }
  if (currentPara) {
    blocks.push({ type: 'paragraph', text: currentPara });
  }

  // Group footnotes
  const footnotes: Footnote[] = [];
  for (const line of footnoteLines) {
    const fnMatch = /^(\d{1,2})[.)]?\s+(.+)$/.exec(line);
    if (fnMatch) {
      footnotes.push({
        number: Number(fnMatch[1]),
        text: fnMatch[2].trim(),
      });
    } else if (footnotes.length > 0) {
      footnotes[footnotes.length - 1].text += ' ' + line;
    }
  }

  // Extract capitalized Roman names and cited scholars
  const nameMatches = new Set<string>();
  const romanOrScholarRegex =
    /\b(?:[A-Z]\.\s+)+[A-ZÉÈÀ][A-Za-zéèàîôûç-]+(?:\s+[A-Z][A-Za-z-]+){0,3}\b/g;
  for (const match of cleaned.matchAll(romanOrScholarRegex)) {
    const candidate = match[0].trim();
    if (candidate.length >= 5) {
      nameMatches.add(candidate);
    }
  }

  return {
    folio: detectedFolio || hintFolio || '?',
    runningHeader: runningHeader || headingText || 'Page numérisée',
    chapter: headingText || runningHeader || `Page ${detectedFolio || hintFolio || '?'}`,
    blocks:
      blocks.length > 0
        ? blocks
        : [
            {
              type: 'paragraph',
              text: cleaned || 'Aucun texte détecté automatiquement sur ce cliché.',
            },
          ],
    footnotes,
    mentionedNames: Array.from(nameMatches).slice(0, 30),
  };
}

export async function runBrowserOcrAndStructure(
  imageUrls: string[],
  hintFolio?: string
): Promise<{
  folio: string;
  runningHeader: string;
  chapter: string;
  blocks: ContentBlock[];
  footnotes: Footnote[];
  mentionedNames: string[];
}> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('fra');
  try {
    const textChunks: string[] = [];
    for (const url of imageUrls) {
      const resolved = resolveAssetUrl(url);
      const result = await worker.recognize(resolved);
      if (result.data?.text) {
        textChunks.push(result.data.text);
      }
    }
    return parseOcrTextToBookStructure(textChunks.join('\n\n'), hintFolio);
  } finally {
    await worker.terminate();
  }
}
