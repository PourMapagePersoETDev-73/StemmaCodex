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

function cleanFrenchAcademicText(input: string): { text: string; changes: number } {
  let changes = 0;
  let out = input
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/[|¦]/g, ' ')
    .replace(/-\s*\n\s*/g, '')
    .replace(/\r\n/g, '\n');

  const rules: Array<[RegExp, string | ((match: string, p1: string) => string)]> = [
    [/\b([ldqsnmcjLDQSNMCJ])['’]\s+([a-zàâäéèêëîïôöùûüçœæ])/g, "$1'$2"],
    [/\s+([,;:.!?»])/g, (_m: string, p1: string) => (p1 === ';' || p1 === ':' || p1 === '?' || p1 === '!' || p1 === '»' ? ` ${p1}` : p1)],
    [/\b([IVXLCDM]{1,5})(?:e|ème)\s+(siècle|s\.)/g, '$1^e^ $2'],
    [/\b(I|1)(?:er)\s+(siècle|s\.)/g, '$1^er^ $2'],
    [/\b(1)(?:re|ère)\b/g, '$1^re^'],
    [/\bn[°o]\s*(\d+)/gi, 'n^o^ $1'],
    [/[ \t]{2,}/g, ' '],
  ];

  for (const [pattern, replacement] of rules) {
    const next =
      typeof replacement === 'function'
        ? out.replace(pattern, replacement)
        : out.replace(pattern, replacement);
    if (next !== out) {
      changes += 1;
      out = next;
    }
  }

  return { text: out.trim(), changes };
}

export function proofreadFrenchLocal(
  blocks: ContentBlock[],
  footnotes: Footnote[]
): { blocks: ContentBlock[]; footnotes: Footnote[]; correctionsCount: number } {
  let totalChanges = 0;
  const nextBlocks = blocks.map((blk) => {
    if (blk.type === 'stemma' || !blk.text) return blk;
    const { text, changes } = cleanFrenchAcademicText(blk.text);
    totalChanges += changes;
    return { ...blk, text };
  });

  const nextFootnotes = footnotes.map((fn) => {
    const { text, changes } = cleanFrenchAcademicText(fn.text);
    totalChanges += changes;
    return { ...fn, text };
  });

  return {
    blocks: nextBlocks,
    footnotes: nextFootnotes,
    correctionsCount: totalChanges,
  };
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
  const { text: cleaned } = cleanFrenchAcademicText(rawText);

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

    if (i <= 2 && !detectedFolio && /^\d{1,4}$/.test(line)) {
      detectedFolio = line;
      continue;
    }
    if (i <= 2 && !headingText && /^[I|V|X]+\]\s+.+/.test(line)) {
      headingText = line;
      runningHeader = line;
      continue;
    }
    if (i <= 1 && !runningHeader && line.length < 48 && !line.endsWith('.')) {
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

    if (!inFootnotes && i > lines.length * 0.45 && /^\d{1,2}[.)]?\s+[A-ZÉÈÀÂÊÎÔÛÇ«(]/.test(line)) {
      inFootnotes = true;
    }

    if (inFootnotes) {
      footnoteLines.push(line);
    } else {
      bodyLines.push(line);
    }
  }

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

async function prepareOcrCanvases(
  imageUrl: string,
  hintFolio?: string
): Promise<HTMLCanvasElement[]> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Image illisible pour OCR.'));
    el.src = imageUrl;
  });

  const isDoublePageSpread =
    Boolean(hintFolio && /^\d+\s*[-/]\s*\d+$/.test(hintFolio.trim())) ||
    img.width > img.height * 1.18;

  const regions = isDoublePageSpread
    ? [
        { sx: 0, sy: 0, sw: Math.round(img.width * 0.515), sh: img.height },
        { sx: Math.round(img.width * 0.485), sy: 0, sw: Math.round(img.width * 0.515), sh: img.height },
      ]
    : [{ sx: 0, sy: 0, sw: img.width, sh: img.height }];

  return regions.map((region) => {
    const targetScale = Math.max(1, Math.min(2, 1800 / Math.max(region.sw, region.sh)));
    const w = Math.round(region.sw * targetScale);
    const h = Math.round(region.sh * targetScale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.filter = 'grayscale(1) contrast(1.45) brightness(1.06)';
      ctx.drawImage(img, region.sx, region.sy, region.sw, region.sh, 0, 0, w, h);
      ctx.filter = 'none';
    }
    return canvas;
  });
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
  const { createWorker, PSM } = await import('tesseract.js');
  const worker = await createWorker('fra');
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.AUTO,
      preserve_interword_spaces: '1',
    });

    const textChunks: string[] = [];
    for (const url of imageUrls) {
      const resolved = resolveAssetUrl(url);
      try {
        const canvases = await prepareOcrCanvases(resolved, hintFolio);
        for (const canvas of canvases) {
          const result = await worker.recognize(canvas);
          if (result.data?.text) {
            textChunks.push(result.data.text);
          }
        }
      } catch {
        const result = await worker.recognize(resolved);
        if (result.data?.text) {
          textChunks.push(result.data.text);
        }
      }
    }
    return parseOcrTextToBookStructure(textChunks.join('\n\n'), hintFolio);
  } finally {
    await worker.terminate();
  }
}
