import { SNAPSHOT_FEED_STATES } from '../../../src/data/layerSnapshot.js';
import {
  HUD_SUMMARY_MAX_CHARS,
  HUD_SUMMARY_MAX_UNSPACED_CHARS,
  HUD_SUMMARY_RESPONSE_FORMAT,
  hudSummaryInput,
  hudSummaryInstructions,
  hudSummaryIsUnspaced,
  hudSummaryLocale,
  keylessHudSummaryResponse,
} from '../../../src/hudSummaryResponse.js';
import { enforceRateLimit, openAiRateLimiter } from './rate-limit.js';
import { readResponseJsonCapped } from '../common/http.js';
import { readRequestBody } from '../common/request.js';
import { OPENAI_HUD_SUMMARY_MODEL_DEFAULT } from './constants.js';
import { OPENAI_BASE_URL_DEFAULT, resolveOpenAiBaseUrl } from './base-url.js';

// Bound the upstream request through the last byte of the reply.
const HUD_SUMMARY_TIMEOUT_MS = 10_000;
const HUD_SUMMARY_MAX_RESPONSE_BYTES = 256 * 1024;

function extractOpenAiResponseText(data) {
  // Chat Completions (the gateway path below).
  const message = data?.choices?.[0]?.message?.content;
  if (typeof message === 'string') return message.trim();
  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  if (!Array.isArray(data?.output)) return '';
  return data.output
    .flatMap((item) => (Array.isArray(item?.content) ? item.content : []))
    .map((part) => part?.text || part?.output_text || '')
    .join(' ')
    .trim();
}

/**
 * The upstream request for one summary. OpenAI itself gets the Responses API
 * with `text.format`. Fork: a gateway (OPENAI_BASE_URL, e.g. LiteLLM in front
 * of gev-hud) gets Chat Completions with `response_format`, because LiteLLM's
 * Responses bridge drops `text.format`; the model then answers in plain text
 * with no feedState, and the HUD discards every reply on a non-nominal view.
 */
function hudSummaryRequest(baseUrl, model, context) {
  const instructions = hudSummaryInstructions(context?.locale);
  const input = hudSummaryInput(context);
  if (baseUrl === OPENAI_BASE_URL_DEFAULT) {
    return {
      url: `${baseUrl}/responses`,
      body: {
        model,
        instructions,
        input,
        text: { format: HUD_SUMMARY_RESPONSE_FORMAT },
        reasoning: { effort: 'minimal' },
        max_output_tokens: 200,
      },
    };
  }
  const { name, schema, strict } = HUD_SUMMARY_RESPONSE_FORMAT;
  return {
    url: `${baseUrl}/chat/completions`,
    body: {
      model,
      messages: [
        { role: 'system', content: instructions },
        {
          role: 'user',
          content: typeof input === 'string' ? input : JSON.stringify(input),
        },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name, schema, strict },
      },
      max_tokens: 200,
    },
  };
}

/** Parse the summary and normalize the canonical feed state. */
function parseHudSummaryReply(text, locale) {
  const source = String(text ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  const reply = hudSummaryReplyObject(source);
  const feedState = SNAPSHOT_FEED_STATES.includes(reply?.feedState)
    ? reply.feedState
    : null;
  return {
    // Fork: a plain-text reply (a gateway model that ignored the schema)
    // keeps its words with no feedState, so the HUD shows it only on a
    // nominal view (hudSummaryMatchesProvenance).
    summary: toHudSummary(reply ? reply.summary : source, locale),
    feedState,
  };
}

/**
 * The reply's JSON object, or null for plain text. Fork: LiteLLM in front of
 * a local model (gev-hud) ignores `text.format`, so the reply can be plain
 * text or JSON in a ```json fence. Text that opens like JSON but does not
 * parse is an empty object, never words to show.
 */
function hudSummaryReplyObject(source) {
  const fenced = source.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const body = fenced ? fenced[1] : source;
  try {
    const value = JSON.parse(body);
    if (value && typeof value === 'object' && !Array.isArray(value))
      return value;
  } catch {
    /* not JSON */
  }
  return /^[{[]/.test(body) ? {} : null;
}

function toHudSummary(value, requested) {
  const locale = hudSummaryLocale(requested);
  const words = String(value || '')
    .normalize('NFC')
    // Marks, and apostrophes and dots inside a word, belong to it: ar vowel
    // signs, fr d'Orléans, ja サンフランシスコ・ベイエリア.
    .replace(/[^\p{L}\p{M}\p{N}\s'’·・-]/gu, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^['’·・-]+|['’·・-]+$/gu, ''))
    .filter(Boolean);
  // Characters, not words: the model counts Rue de Rivoli as one word.
  const max = hudSummaryIsUnspaced(locale)
    ? HUD_SUMMARY_MAX_UNSPACED_CHARS
    : HUD_SUMMARY_MAX_CHARS;
  return capAtWord(words.join(' '), max, locale);
}

/**
 * Cut `text` to `max` characters at a word boundary; a first word longer
 * than that is cut where the cap falls.
 */
function capAtWord(text, max, locale) {
  const graphemes = [
    ...new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(text),
  ];
  if (graphemes.length <= max) return text;
  const cut = graphemes[max].index;
  let end = 0;
  for (const { index, segment } of new Intl.Segmenter(locale, {
    granularity: 'word',
  }).segment(text)) {
    if (index + segment.length > cut) break;
    end = index + segment.length;
  }
  return text.slice(0, end).trim() || text.slice(0, cut);
}

async function handleHudSummary(req, res) {
  // Capability probe: lets the HUD skip its paid place lookups when there is
  // no summary to feed them to.
  if (req.method === 'GET' && req.url?.split('?')[0] === '/status') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(
      JSON.stringify({
        configured: !keylessHudSummaryResponse(process.env.OPENAI_API_KEY),
      }),
    );
    return;
  }
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  const apiKey = process.env.OPENAI_API_KEY;
  const keyless = keylessHudSummaryResponse(apiKey);
  if (keyless) {
    res.statusCode = keyless.statusCode;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(keyless.payload));
    return;
  }

  // Per-IP throttle (GEV_RATELIMIT_OPENAI_PER_MIN). On by default; 0 disables.
  // Keyless HUD fallback has no provider cost and resolves above without
  // consuming a paid-endpoint quota slot.
  if (!enforceRateLimit(openAiRateLimiter(), req, res)) return;

  try {
    const body = await readRequestBody(req, 64 * 1024);
    const context = JSON.parse(body || '{}');
    const request = hudSummaryRequest(
      resolveOpenAiBaseUrl(),
      process.env.OPENAI_HUD_SUMMARY_MODEL || OPENAI_HUD_SUMMARY_MODEL_DEFAULT,
      context,
    );
    const deadline = AbortSignal.timeout(HUD_SUMMARY_TIMEOUT_MS);
    const response = await fetch(request.url, {
      method: 'POST',
      redirect: 'error',
      signal: deadline,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request.body),
    });
    const data = await readResponseJsonCapped(
      response,
      HUD_SUMMARY_MAX_RESPONSE_BYTES,
      deadline,
    ).catch(() => ({}));
    const { summary, feedState } = parseHudSummaryReply(
      extractOpenAiResponseText(data),
      context?.locale,
    );
    res.statusCode = response.ok && summary ? 200 : response.status || 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (!response.ok)
      console.warn(`[hud-summary] upstream HTTP ${response.status}`);
    res.end(
      JSON.stringify({
        summary: summary || null,
        feedState,
        // Never relay `data.error.message`: that is OpenAI's own wording, and
        // it carries request ids, organization hints and quota phrasing.
        error: response.ok ? null : 'OpenAI HUD summary request failed',
      }),
    );
  } catch {
    console.warn('[hud-summary] request failed');
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: 'OpenAI HUD summary request failed',
      }),
    );
  }
}

export { handleHudSummary, parseHudSummaryReply };
