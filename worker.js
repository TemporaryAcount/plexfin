const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

const LLAMA_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const FLUX_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...CORS_HEADERS
    }
  });
}

function extractAiText(result) {
  if (typeof result === 'string') return result;
  if (result?.response && typeof result.response === 'string') return result.response;
  const choiceContent = result?.choices?.[0]?.message?.content;
  if (typeof choiceContent === 'string') return choiceContent;
  return JSON.stringify(result ?? {});
}

function parseJsonFromAi(rawText, fallback = {}) {
  const text = String(rawText || '').trim();
  if (!text) return fallback;
  const fencedMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {
    const braceStart = candidate.indexOf('{');
    const braceEnd = candidate.lastIndexOf('}');
    if (braceStart !== -1 && braceEnd > braceStart) {
      try {
        return JSON.parse(candidate.slice(braceStart, braceEnd + 1));
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function toImageDataUrl(aiResult) {
  if (aiResult && typeof aiResult === 'object' && typeof aiResult.image === 'string') {
    const b64 = aiResult.image.trim();
    return b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`;
  }
  if (aiResult instanceof ReadableStream) {
    const buf = await new Response(aiResult).arrayBuffer();
    return `data:image/png;base64,${arrayBufferToBase64(buf)}`;
  }
  if (aiResult instanceof ArrayBuffer || ArrayBuffer.isView(aiResult)) {
    const buf = aiResult instanceof ArrayBuffer ? aiResult : aiResult.buffer;
    return `data:image/png;base64,${arrayBufferToBase64(buf)}`;
  }
  if (aiResult instanceof Response) {
    const ct = aiResult.headers.get('content-type') || 'image/png';
    const buf = await aiResult.arrayBuffer();
    return `data:${ct};base64,${arrayBufferToBase64(buf)}`;
  }
  throw new Error('Unexpected artwork response format from Workers AI.');
}

async function handleMetadata(request, env) {
  const body = await request.json().catch(() => ({}));
  const rawName = String(body.title || body.fileName || body.rawName || '').trim();
  const mediaType = String(body.mediaType || 'Movie').trim();
  const existingOverview = String(body.overview || '').trim();

  if (!rawName) {
    return jsonResponse({ error: 'Missing title or fileName.' }, 400);
  }

  const prompt = [
    'You are a media library metadata cleaner.',
    'Given a messy filename or media title, return ONLY valid JSON with these exact keys:',
    '- "cleanTitle": string (clean human-readable title without resolution, codec, release group, or episode tags)',
    '- "year": number or null (4-digit release year if known or present)',
    '- "season": number or null (integer season number if TV episode, else null)',
    '- "episode": number or null (integer episode number if TV episode, else null)',
    '- "genres": array of up to 3 short genre strings',
    '- "synopsis": string (concise 1-2 sentence spoiler-free synopsis)',
    '',
    `Input title/filename: ${rawName}`,
    `Media type: ${mediaType}`,
    existingOverview ? `Existing overview hint: ${existingOverview}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  const aiResult = await env.AI.run(LLAMA_MODEL, {
    messages: [
      {
        role: 'system',
        content: 'Respond strictly with a single JSON object. Do not include markdown or commentary.'
      },
      { role: 'user', content: prompt }
    ],
    max_tokens: 450,
    temperature: 0.2
  });

  const parsed = parseJsonFromAi(extractAiText(aiResult), {});
  return jsonResponse({
    cleanTitle: String(parsed.cleanTitle || rawName).trim(),
    year: Number.isFinite(Number(parsed.year)) && Number(parsed.year) > 1900 ? Number(parsed.year) : null,
    season: Number.isFinite(Number(parsed.season)) ? Number(parsed.season) : null,
    episode: Number.isFinite(Number(parsed.episode)) ? Number(parsed.episode) : null,
    genres: Array.isArray(parsed.genres) ? parsed.genres.slice(0, 4).map(String) : [],
    synopsis: String(parsed.synopsis || existingOverview || '').trim()
  });
}

async function handleArtwork(request, env) {
  const body = await request.json().catch(() => ({}));
  const title = String(body.title || '').trim();
  const mediaType = String(body.mediaType || 'Movie').trim();
  const genres = Array.isArray(body.genres) ? body.genres.join(', ') : String(body.genres || '');
  const synopsis = String(body.synopsis || '').trim();
  const variant = (body.aspect || body.variant) === 'poster' ? 'poster' : 'backdrop';

  if (!title) {
    return jsonResponse({ error: 'Missing title for artwork generation.' }, 400);
  }

  const framing =
    variant === 'poster'
      ? 'cinematic vertical key art poster composition, dramatic lighting, rich color grading, no text, no logos, no watermarks'
      : 'cinematic 16:9 widescreen film still backdrop, atmospheric lighting, ultra detailed, no text, no logos, no watermarks';

  const prompt = [
    `Key art for the ${mediaType.toLowerCase()} "${title}".`,
    genres ? `Genres: ${genres}.` : '',
    synopsis ? `Scene inspiration: ${synopsis.slice(0, 220)}.` : '',
    framing
  ]
    .filter(Boolean)
    .join(' ');

  const aiResult = await env.AI.run(FLUX_MODEL, {
    prompt
  });

  const imageDataUrl = await toImageDataUrl(aiResult);
  return jsonResponse({ imageDataUrl, variant, aspect: variant });
}

async function handleVision(request, env) {
  const body = await request.json().catch(() => ({}));
  const title = String(body.title || '').trim();
  const imageDataUrl = String(body.imageDataUrl || body.imageUrl || '').trim();

  if (!imageDataUrl) {
    return jsonResponse({ error: 'Missing imageDataUrl or imageUrl.' }, 400);
  }

  const aiResult = await env.AI.run(LLAMA_MODEL, {
    messages: [
      {
        role: 'system',
        content: 'Analyze the media thumbnail image and respond strictly with a single JSON object.'
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: [
              title ? `Media title: "${title}".` : '',
              'Return ONLY valid JSON with these exact keys:',
              '- "sceneTags": array of 3 to 6 short visual tags',
              '- "mood": string (2-4 words describing tone/atmosphere)',
              '- "sceneDescription": string (1-2 sentences describing what is visible in the frame)',
              '- "suggestedSummary": string (1-2 sentence engaging summary fit for a media library card)'
            ]
              .filter(Boolean)
              .join('\n')
          },
          {
            type: 'image_url',
            image_url: { url: imageDataUrl }
          }
        ]
      }
    ],
    max_tokens: 450,
    temperature: 0.3
  });

  const parsed = parseJsonFromAi(extractAiText(aiResult), {});
  return jsonResponse({
    sceneTags: Array.isArray(parsed.sceneTags) ? parsed.sceneTags.slice(0, 6).map(String) : [],
    mood: String(parsed.mood || '').trim(),
    sceneDescription: String(parsed.sceneDescription || '').trim(),
    suggestedSummary: String(parsed.suggestedSummary || '').trim()
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    if (url.pathname.startsWith('/api/ai/') && request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (!env.AI) {
      return jsonResponse({ error: 'Workers AI binding (AI) is not configured.' }, 500);
    }

    try {
      if (url.pathname === '/api/ai/metadata' && request.method === 'POST') {
        return await handleMetadata(request, env);
      }
      if (url.pathname === '/api/ai/artwork' && request.method === 'POST') {
        return await handleArtwork(request, env);
      }
      if (url.pathname === '/api/ai/vision' && request.method === 'POST') {
        return await handleVision(request, env);
      }
      return jsonResponse({ error: `Not found: ${request.method} ${url.pathname}` }, 404);
    } catch (err) {
      return jsonResponse(
        { error: err?.message || 'Workers AI request failed.' },
        500
      );
    }
  }
};
