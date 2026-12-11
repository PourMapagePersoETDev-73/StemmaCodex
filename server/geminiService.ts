import { GoogleGenAI, Type } from '@google/genai';
import type { EdgeType } from '../src/types/book.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Clé API Gemini manquante sur le serveur. Veuillez la configurer dans Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isTransientOverloadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('overloaded')
  );
}

function formatGeminiError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err ?? 'Erreur IA inconnue.');
  if (isTransientOverloadError(err)) {
    return new Error(
      'Les serveurs IA Gemini sont temporairement surchargés (503). Réessayez dans quelques secondes.'
    );
  }
  if (raw.includes('403') || raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return new Error(
      'Clé API Gemini invalide ou refusée. Vérifiez la clé dans Settings > Secrets.'
    );
  }
  return new Error(raw);
}

async function generateContentResilient(
  ai: GoogleGenAI,
  request: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>
) {
  const models = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;
  let lastError: unknown;

  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await ai.models.generateContent({
          model,
          ...request,
        });
      } catch (err) {
        lastError = err;
        if (!isTransientOverloadError(err)) {
          throw formatGeminiError(err);
        }
        const delayMs = attempt === 0 ? 1100 : 1800;
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  throw formatGeminiError(lastError);
}

export interface ExtractedStemmaNode {
  localId: string;
  canonicalName: string;
  gens?: string;
  titles?: string;
  dates?: string;
  notes?: string;
  isUncertain?: boolean;
  xPercent: number;
  yPercent: number;
}

export interface ExtractedStemmaEdge {
  sourceLocalId: string;
  targetLocalId: string;
  type: EdgeType;
  label?: string;
}

export interface ExtractedPageData {
  folio: string;
  runningHeader: string;
  chapter: string;
  blocks: Array<{
    type: 'heading' | 'paragraph' | 'stemma';
    text?: string;
    stemmaTitle?: string;
  }>;
  footnotes: Array<{
    number: number;
    text: string;
  }>;
  mentionedNames: string[];
  stemmaNodes: ExtractedStemmaNode[];
  stemmaEdges: ExtractedStemmaEdge[];
}

export async function analyzeBookPageImages(
  images: Array<{ base64: string; mimeType: string; label?: string }>,
  hintFolio?: string
): Promise<ExtractedPageData> {
  if (images.length === 0) {
    throw new Error('Aucune image à analyser pour cette page.');
  }

  const ai = getAiClient();
  const isMultiShot = images.length > 1;

  const prompt = `Tu es un expert en paléographie, épigraphie, prosopographie romaine/historique et transcription d'ouvrages scientifiques français.
Analyse attentivement ${
    isMultiShot
      ? `les ${images.length} photographies ci-jointes qui correspondent aux différentes portions d'une MÊME page ou d'une double page (ex. haut/bas, page gauche/droite ou zones qui se chevauchent). Tu dois les assembler logiquement sans dupliquer les lignes qui se recouvrent`
      : 'la photographie de page de livre ci-jointe'
  }${hintFolio ? ` (numéro de page / folio indiqué par l'utilisateur : ${hintFolio})` : ''}.

IMPORTANT — Gestion des doubles pages (ex. "3-4", "73-74", deux pages en vis-à-vis sur un même cliché) :
- Si la photo ou les photos montrent DEUX pages face à face (page de gauche puis page de droite), transcris d'abord INTEGRALEMENT la page de gauche de haut en bas (en-tête, texte, notes), puis INTEGRALEMENT la page de droite de haut en bas. Ne mélange jamais une ligne de gauche avec une ligne de droite.

Mission :
1. Reconstitue fidèlement l'intégralité du texte numérique avec une orthographe française irréprochable :
   - folio : numéro de page (${hintFolio ? `utilise "${hintFolio}" si cohérent` : 'ex. "1", "3-4", "336", "73-74"'}).
   - runningHeader : titre courant en haut de page (ex. "Les Neratii", "I] INTRODUCTION").
   - chapter : titre de section ou descriptif concis du contenu de la page.
   - blocks : liste ordonnée des blocs constituant la page :
     * "heading" pour un titre de chapitre/section.
     * "paragraph" pour chaque paragraphe du corps de texte complet (sans troncature).
       - Remplace les appels de note en exposant (ex. 1, 2, ³) par la balise [fn:N] (ex. "trois ou quatre[fn:1].").
       - Préserve les exposants ordinaux avec ^...^ (ex. "V^e^ siècle", "I^er^ siècle", "1^re^", "n^o^").
       - Préserve les mots en italique (mots latins, titres d'ouvrages, *gentes*, *nobilitas*, *nouitas*, *familia*, *stirps*, *cos.*, *praet.*, *sal. pal.*) en les entourant d'astérisques simples *mot*.
     * "stemma" s'il y a un arbre généalogique imprimé à cet endroit de la page (avec un stemmaTitle explicite).
   - footnotes : liste complète des notes de bas de page numérotées ({ number, text }), en préservant *italique* pour les titres et termes latins et ^...^ pour les exposants.
   - mentionedNames : tous les noms de personnes historiques, familles (gentes) ou auteurs cités dans le texte ou l'arbre.

2. Si la page contient un arbre généalogique (stemma / tableau généalogique) — même très dense (30 à 70 individus) ou réparti sur plusieurs clichés — extrais TOUS les individus (stemmaNodes) et TOUTES les relations (stemmaEdges) en une structure unifiée :
   - RÈGLE IMPORTANTE POUR LES PLANCHES GÉNÉALOGIQUES : Ne mets JAMAIS les cases de l'arbre dans \`footnotes\` ni dans le corps de texte. \`footnotes\` ne doit contenir que d'éventuelles vraies notes numérotées imprimées en bas de page hors du schéma. Pour une planche purement généalogique, utilise un bloc \`heading\` (titre de la planche), un bloc \`stemma\`, et un court bloc \`paragraph\` descriptif si une légende est imprimée.
   - Parcours le schéma ligne par ligne de haut en bas (des ancêtres aux descendants) et de gauche à droite pour n'oublier AUCUNE case visible, même partielle sur les bords. Fusionne les doublons si deux clichés se chevauchent.
   - Pour chaque individu :
     * localId : identifiant court unique dans cette page (ex. "n1", "n2").
     * canonicalName : nom complet tel qu'imprimé (ex. "M. IUNIUS M.f. L.n. BRUTUS", "(CAECILIA)").
     * gens : famille / gentilice principal si identifiable.
     * titles : magistratures, prêtrises, fonctions (ex. "cos. II 176", "tr. pl. 195, pr. 191, cos. 178").
     * dates : dates de naissance/mort ou siècle (ex. "°220/215, † ap. 194").
     * notes : précisions complémentaires (ex. "ép. C. Claudius Marcellus", "adopté").
     * isUncertain : true si le nom est entre parenthèses ou suivi de "?".
     * xPercent : position horizontale relative dans l'arbre (3 à 97).
     * yPercent : position verticale relative dans l'arbre (4 à 96, les générations anciennes en haut).
   - Pour chaque lien généalogique (stemmaEdges) :
     * "parent_child_certain" : trait plein vertical/horizontal reliant un parent à son enfant.
     * "parent_child_uncertain" : ligne en tirets (- - -) indiquant une filiation probable ou hypothétique.
     * "descent_indirect" : flèche pointillée (···>) indiquant une descendance indirecte sur plusieurs générations.
     * "marriage" : symbole ∞ ou "ép." reliant deux conjoints.
     * "adoption" : filiation adoptive.
     * label : précision éventuelle ("∞", "ép. 1)", etc.).

Sois extrêmement rigoureux sur les prénoms romains (M., L., C., Cn., Q., P., T., Dec., Sp.), chiffres romains, symboles (° pour naissance, † pour décès, ∞ pour mariage) et la fidélité des liens généalogiques.`;

  const parts = [
    ...images.map((img) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64,
      },
    })),
    { text: prompt },
  ];

  const response = await generateContentResilient(ai, {
    contents: { parts },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          folio: { type: Type.STRING },
          runningHeader: { type: Type.STRING },
          chapter: { type: Type.STRING },
          blocks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING },
                text: { type: Type.STRING },
                stemmaTitle: { type: Type.STRING },
              },
              required: ['type'],
            },
          },
          footnotes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                number: { type: Type.INTEGER },
                text: { type: Type.STRING },
              },
              required: ['number', 'text'],
            },
          },
          mentionedNames: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          stemmaNodes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                localId: { type: Type.STRING },
                canonicalName: { type: Type.STRING },
                gens: { type: Type.STRING },
                titles: { type: Type.STRING },
                dates: { type: Type.STRING },
                notes: { type: Type.STRING },
                isUncertain: { type: Type.BOOLEAN },
                xPercent: { type: Type.NUMBER },
                yPercent: { type: Type.NUMBER },
              },
              required: ['localId', 'canonicalName', 'xPercent', 'yPercent'],
            },
          },
          stemmaEdges: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                sourceLocalId: { type: Type.STRING },
                targetLocalId: { type: Type.STRING },
                type: { type: Type.STRING },
                label: { type: Type.STRING },
              },
              required: ['sourceLocalId', 'targetLocalId', 'type'],
            },
          },
        },
        required: [
          'folio',
          'runningHeader',
          'chapter',
          'blocks',
          'footnotes',
          'mentionedNames',
          'stemmaNodes',
          'stemmaEdges',
        ],
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as ExtractedPageData;

  const validEdgeTypes = new Set<EdgeType>([
    'parent_child_certain',
    'parent_child_uncertain',
    'descent_indirect',
    'marriage',
    'adoption',
    'research_hypothesis',
  ]);

  return {
    folio: hintFolio?.trim() || parsed.folio || '?',
    runningHeader: parsed.runningHeader || 'Page numérisée',
    chapter: parsed.chapter || parsed.runningHeader || 'Section sans titre',
    blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
    footnotes: Array.isArray(parsed.footnotes) ? parsed.footnotes : [],
    mentionedNames: Array.isArray(parsed.mentionedNames) ? parsed.mentionedNames : [],
    stemmaNodes: Array.isArray(parsed.stemmaNodes) ? parsed.stemmaNodes : [],
    stemmaEdges: Array.isArray(parsed.stemmaEdges)
      ? parsed.stemmaEdges.map((edge) => ({
          ...edge,
          type: validEdgeTypes.has(edge.type) ? edge.type : 'parent_child_certain',
        }))
      : [],
  };
}

export async function proofreadFrenchAcademicText(input: {
  blocks: Array<{ type: 'heading' | 'paragraph' | 'stemma'; text?: string; stemmaTitle?: string }>;
  footnotes: Array<{ number: number; text: string }>;
}): Promise<{
  blocks: Array<{ type: 'heading' | 'paragraph' | 'stemma'; text?: string; stemmaTitle?: string }>;
  footnotes: Array<{ number: number; text: string }>;
  correctionsCount: number;
}> {
  const ai = getAiClient();
  const editableBlocks = input.blocks
    .map((b, idx) => ({ idx, type: b.type, text: b.text || '' }))
    .filter((b) => b.type !== 'stemma' && b.text.trim().length > 0);

  const prompt = `Tu es un correcteur typographique et orthographique spécialisé dans l'édition scientifique française (histoire romaine, prosopographie, épigraphie).
Corrige UNIQUEMENT les fautes d'orthographe, d'accents, de césures de mots mal recollées, de ponctuation et de coquilles OCR dans les blocs et notes ci-dessous.

RÈGLES STRICTES :
1. Préserve EXACTEMENT les balises [fn:N], les exposants ^...^ (et mets au format ^e^ / ^er^ les ordinaux de siècles évidents comme "Ve siècle" -> "V^e^ siècle", "IVe" -> "IV^e^", "Ier" -> "I^er^"), et les italiques *...* (ne supprime jamais les astérisques ou balises existantes).
2. Ne modifie PAS les noms propres romains ou modernes, les sigles épigraphiques (PIR², PLRE, FOS, cos., praet., PUR) ni le sens des phrases.
3. Indique dans correctionsCount le nombre approximatif de corrections effectuées.

Données JSON à corriger :
${JSON.stringify({ blocks: editableBlocks, footnotes: input.footnotes })}`;

  const response = await generateContentResilient(ai, {
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          blocks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                idx: { type: Type.INTEGER },
                text: { type: Type.STRING },
              },
              required: ['idx', 'text'],
            },
          },
          footnotes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                number: { type: Type.INTEGER },
                text: { type: Type.STRING },
              },
              required: ['number', 'text'],
            },
          },
          correctionsCount: { type: Type.INTEGER },
        },
        required: ['blocks', 'footnotes', 'correctionsCount'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    blocks?: Array<{ idx: number; text: string }>;
    footnotes?: Array<{ number: number; text: string }>;
    correctionsCount?: number;
  };

  const blockMap = new Map((parsed.blocks ?? []).map((b) => [b.idx, b.text]));
  const mergedBlocks = input.blocks.map((blk, idx) =>
    blockMap.has(idx) ? { ...blk, text: blockMap.get(idx)! } : blk
  );

  return {
    blocks: mergedBlocks,
    footnotes: Array.isArray(parsed.footnotes) ? parsed.footnotes : input.footnotes,
    correctionsCount: Number(parsed.correctionsCount) || 0,
  };
}
