const crypto = require('crypto');
const { GoogleGenAI, Type, ThinkingLevel } = require('@google/genai');

let aiClient = null;
function getAiClient() {
    if (!aiClient) {
        aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    }
    return aiClient;
}

const MAX_CONTENT_LENGTH = 50000;
const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ITEMS = 100;
const BATCH_CONCURRENCY = 2;

const FAST_MODEL = process.env.GEMINI_FAST_MODEL || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const QUALITY_MODEL = process.env.GEMINI_QUALITY_MODEL || FAST_MODEL;
const FALLBACK_CHAIN = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];
const STREAM_HANDSHAKE_TIMEOUT_MS = 15000;

const responseCache = new Map();

const QUESTION_LIST_SCHEMA = {
    type: Type.ARRAY,
    items: {
        type: Type.OBJECT,
        properties: {
            question: { type: Type.STRING },
            options: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
            },
            answer: { type: Type.STRING },
            explanation: { type: Type.STRING },
            level: { type: Type.STRING }
        },
        required: ['question', 'options', 'answer', 'explanation', 'level'],
        propertyOrdering: ['question', 'options', 'answer', 'explanation', 'level']
    }
};

function normalizeContent(content) {
    return String(content || '').replace(/\s+/g, ' ').trim();
}

function getErrorStatus(error) {
    const status = Number(error?.status || error?.code || error?.response?.status);
    if (Number.isFinite(status) && status > 0) return status;
    return /UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overload|rate limit/i.test(error?.message || '') ? 503 : 500;
}

function isRetryableError(error) {
    const status = getErrorStatus(error);
    if ([404, 429, 500, 502, 503, 504].includes(Number(status))) return true;
    return /Incomplete JSON segment|ECONNRESET|ETIMEDOUT|fetch failed/i.test(error?.message || '');
}

function getModelCandidates(variant) {
    const primary = variant === 'research_b' ? QUALITY_MODEL : FAST_MODEL;
    return [...new Set([primary, ...FALLBACK_CHAIN])];
}

function buildThinkingConfig(model, variant) {
    if (/gemini-3\.5-flash-lite|gemini-3\.1-flash-lite|gemini-3\.6-flash|gemini-3-flash/i.test(model)) {
        return { thinkingLevel: variant === 'research_b' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL };
    }
    if (/gemini-3\.8-flash|gemini-4/i.test(model)) {
        return { thinkingLevel: ThinkingLevel.LOW };
    }
    if (/gemini-2\.5/i.test(model)) {
        return { thinkingBudget: 0 };
    }
    return undefined;
}

function getCacheKey({ variant, level, content }) {
    const contentHash = crypto.createHash('sha256').update(content).digest('hex');
    return `${variant}:${level}:${contentHash}`;
}

function getCachedQuestions(key, quantity) {
    const entry = responseCache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
        responseCache.delete(key);
        return null;
    }
    if (entry.questions.length < quantity) return null;
    return entry.questions.slice(0, quantity);
}

function setCachedQuestions(key, questions) {
    if (!Array.isArray(questions) || questions.length === 0) return;
    const existing = responseCache.get(key);
    if (existing && existing.expiresAt > Date.now() && existing.questions.length > questions.length) {
        return;
    }
    if (responseCache.size >= MAX_CACHE_ITEMS) {
        responseCache.delete(responseCache.keys().next().value);
    }
    responseCache.set(key, {
        questions,
        expiresAt: Date.now() + CACHE_TTL_MS
    });
}

/**
 * Put shared document text at the prompt prefix so Gemini Implicit Caching can reuse it across calls.
 */
function buildPrompt({ content, quantity, level, variant, batchIndex, totalBatches }) {
    const chunkNote = totalBatches > 1
        ? ` (Đoạn ${batchIndex + 1}/${totalBatches}: chỉ tập trung vào thông tin trong đoạn tài liệu này, tránh câu hỏi trùng lặp.)`
        : '';

    const prefix = `Tài liệu tham khảo:\n"""\n${content}\n"""\n\n`;

    if (variant === 'research_a') {
        return `${prefix}Tạo chính xác ${quantity} câu hỏi trắc nghiệm mức độ "${level}" từ tài liệu trên.${chunkNote} Mỗi câu gồm 4 lựa chọn, 1 đáp án đúng trùng khớp nguyên văn với lựa chọn, kèm giải thích ngắn gọn.`;
    }

    if (variant === 'research_b') {
        return `${prefix}Bạn là một chuyên gia giáo dục xuất sắc. Tạo chính xác ${quantity} câu hỏi trắc nghiệm mức độ "${level}" từ tài liệu trên.${chunkNote}
YÊU CẦU NGHIÊM NGẶT:
1. Câu hỏi bám sát nội dung, tuyệt đối không bịa thông tin ngoài tài liệu.
2. Các lựa chọn sai (distractors) phải hợp lý, có tính phân loại, dễ gây nhầm lẫn nếu học sinh chưa hiểu bản chất.
3. Lời giải thích phải chi tiết, trích dẫn ý từ tài liệu.
4. Đáp án đúng (answer) phải trùng khớp nguyên văn với một phần tử trong mảng options (4 phần tử).`;
    }

    return `${prefix}Tạo chính xác ${quantity} câu hỏi trắc nghiệm mức độ "${level}" bám sát tài liệu trên.${chunkNote} Mỗi câu có đúng 4 lựa chọn, đáp án đúng (answer) trùng khớp nguyên văn với một lựa chọn, kèm giải thích ngắn gọn.`;
}

function splitTextBalanced(text, parts) {
    if (parts <= 1 || text.length < 3000) {
        return Array.from({ length: parts }, () => text);
    }

    const segments = [];
    const approxSize = Math.ceil(text.length / parts);
    let cursor = 0;

    for (let i = 0; i < parts; i += 1) {
        if (i === parts - 1) {
            segments.push(text.slice(cursor).trim());
            break;
        }
        let end = Math.min(text.length, cursor + approxSize);
        const searchStart = Math.max(cursor + Math.floor(approxSize * 0.75), cursor);
        const windowText = text.slice(searchStart, Math.min(text.length, end + 300));
        const sentenceBreak = windowText.search(/[.!?]\s+/);
        if (sentenceBreak !== -1) {
            end = searchStart + sentenceBreak + 1;
        } else {
            const spaceBreak = text.indexOf(' ', end);
            if (spaceBreak !== -1 && spaceBreak - end < 120) end = spaceBreak;
        }
        const chunk = text.slice(cursor, end).trim();
        segments.push(chunk || text);
        cursor = end;
    }

    return segments.filter(Boolean);
}

function planBatches(content, quantity) {
    const qty = Math.max(1, Math.min(100, Number(quantity) || 10));
    if (qty <= 20) {
        return [{ content, quantity: qty, batchIndex: 0, totalBatches: 1 }];
    }

    const batchCount = Math.min(Math.ceil(qty / 15), 7);
    const segments = splitTextBalanced(content, batchCount);
    const effectiveBatches = segments.length;
    const baseQty = Math.floor(qty / effectiveBatches);
    const remainder = qty % effectiveBatches;

    return segments.map((segment, idx) => ({
        content: segment,
        quantity: baseQty + (idx < remainder ? 1 : 0),
        batchIndex: idx,
        totalBatches: effectiveBatches
    }));
}

function normalizeQuestion(raw, fallbackLevel) {
    if (!raw || typeof raw !== 'object') return null;
    const question = String(raw.question || '').trim();
    if (!question) return null;

    const options = Array.isArray(raw.options)
        ? raw.options.map((opt) => String(opt || '').trim()).filter(Boolean).slice(0, 4)
        : [];
    if (options.length < 2) return null;

    const answer = String(raw.answer || '').trim() || options[0];
    const explanation = String(raw.explanation || '').trim();
    const level = String(raw.level || fallbackLevel || '').trim();

    return { question, options, answer, explanation, level };
}

/**
 * Incrementally extracts top-level JSON objects from a streamed JSON array `[ {...}, {...} ]`.
 */
function createJsonArrayStreamParser(onObject) {
    let startedArray = false;
    let inString = false;
    let escaped = false;
    let depth = 0;
    let objectBuffer = '';

    return {
        push(chunkText) {
            for (let i = 0; i < chunkText.length; i += 1) {
                const ch = chunkText[i];

                if (!startedArray) {
                    if (ch === '[') startedArray = true;
                    continue;
                }

                if (depth === 0) {
                    if (ch === '{') {
                        depth = 1;
                        inString = false;
                        escaped = false;
                        objectBuffer = '{';
                    }
                    continue;
                }

                objectBuffer += ch;

                if (inString) {
                    if (escaped) {
                        escaped = false;
                    } else if (ch === '\\') {
                        escaped = true;
                    } else if (ch === '"') {
                        inString = false;
                    }
                    continue;
                }

                if (ch === '"') {
                    inString = true;
                } else if (ch === '{') {
                    depth += 1;
                } else if (ch === '}') {
                    depth -= 1;
                    if (depth === 0) {
                        try {
                            const parsed = JSON.parse(objectBuffer);
                            onObject(parsed);
                        } catch {
                            // Ignore malformed partial object
                        }
                        objectBuffer = '';
                    }
                }
            }
        }
    };
}

async function withTimeout(promise, ms, signal) {
    if (!ms) return promise;
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
            const err = new Error(`Model response timeout after ${ms}ms`);
            err.status = 504;
            reject(err);
        }, ms);
    });
    const onAbort = () => {
        clearTimeout(timer);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
        return await Promise.race([promise, timeoutPromise]);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
    }
}

async function streamBatchWithModel({ model, prompt, level, variant, signal, timeoutMs, onQuestion }) {
    const thinkingConfig = buildThinkingConfig(model, variant);
    const config = {
        responseMimeType: 'application/json',
        responseJsonSchema: QUESTION_LIST_SCHEMA,
        ...(thinkingConfig ? { thinkingConfig } : {}),
        ...(signal ? { abortSignal: signal } : {})
    };

    const responseStream = await withTimeout(
        getAiClient().models.generateContentStream({
            model,
            contents: prompt,
            config
        }),
        timeoutMs,
        signal
    );

    const emitted = [];
    const parser = createJsonArrayStreamParser((rawItem) => {
        const normalized = normalizeQuestion(rawItem, level);
        if (normalized) {
            emitted.push(normalized);
            onQuestion(normalized);
        }
    });

    const iterator = responseStream[Symbol.asyncIterator]();
    let isFirstChunk = true;
    while (true) {
        if (signal?.aborted) {
            const abortError = new Error('Request aborted');
            abortError.name = 'AbortError';
            throw abortError;
        }
        const nextPromise = iterator.next();
        const { value: chunk, done } = isFirstChunk && timeoutMs
            ? await withTimeout(nextPromise, timeoutMs, signal)
            : await nextPromise;
        isFirstChunk = false;
        if (done) break;
        const text = typeof chunk.text === 'function' ? chunk.text() : chunk.text;
        if (text) parser.push(text);
    }

    return emitted;
}

async function streamBatchWithFallback({ batch, level, variant, signal, onQuestion }) {
    const models = getModelCandidates(variant);
    let lastError;
    const emittedAll = [];

    for (let mIdx = 0; mIdx < models.length; mIdx += 1) {
        const remaining = batch.quantity - emittedAll.length;
        if (remaining <= 0) return { items: emittedAll, model: models[mIdx] };

        const model = models[mIdx];
        const prompt = buildPrompt({
            content: batch.content,
            quantity: remaining,
            level,
            variant,
            batchIndex: batch.batchIndex,
            totalBatches: batch.totalBatches
        });

        const hasMoreFallbacks = mIdx < models.length - 1;
        try {
            const items = await streamBatchWithModel({
                model,
                prompt,
                level,
                variant,
                signal,
                timeoutMs: hasMoreFallbacks ? STREAM_HANDSHAKE_TIMEOUT_MS : 0,
                onQuestion: (item) => {
                    emittedAll.push(item);
                    onQuestion(item);
                }
            });
            return { items: emittedAll, model };
        } catch (error) {
            if (error?.name === 'AbortError' || signal?.aborted) throw error;
            lastError = error;
            const status = getErrorStatus(error);
            console.warn(`[QuizzLens] Model ${model} failed (${status}): ${error?.message?.slice(0, 120)}`);
            if (!isRetryableError(error) || mIdx === models.length - 1) {
                if (emittedAll.length > 0) return { items: emittedAll, model };
                throw error;
            }
            const jitterMs = 400 + Math.floor(Math.random() * 400);
            await new Promise((resolve) => setTimeout(resolve, jitterMs));
        }
    }

    if (emittedAll.length > 0) return { items: emittedAll, model: models[0] };
    throw lastError;
}

async function runWithConcurrency(items, concurrency, worker) {
    const results = new Array(items.length);
    let nextIndex = 0;

    async function runNext() {
        while (nextIndex < items.length) {
            const current = nextIndex;
            nextIndex += 1;
            results[current] = await worker(items[current], current);
        }
    }

    const workers = Array.from({ length: Math.min(concurrency, items.length) }, runNext);
    await Promise.all(workers);
    return results;
}

async function generateQuizStream({ content, quantity, level, variant = 'standard', signal, onMeta, onQuestion }) {
    const normalized = normalizeContent(content);
    const qty = Math.max(1, Math.min(100, Number(quantity) || 10));
    const cacheKey = getCacheKey({ variant, level, content: normalized });
    const cached = getCachedQuestions(cacheKey, qty);

    if (cached) {
        onMeta?.({ cached: true, total: cached.length, model: 'cache' });
        for (const item of cached) {
            if (signal?.aborted) break;
            onQuestion?.(item);
        }
        return cached;
    }

    const batches = planBatches(normalized, qty);
    onMeta?.({
        cached: false,
        total: qty,
        batches: batches.length,
        model: getModelCandidates(variant)[0]
    });

    const collected = [];
    const batchResults = await runWithConcurrency(batches, BATCH_CONCURRENCY, async (batch) => {
        if (signal?.aborted) return [];
        const { items } = await streamBatchWithFallback({
            batch,
            level,
            variant,
            signal,
            onQuestion: (item) => {
                collected.push(item);
                onQuestion?.(item);
            }
        });
        return items;
    });

    const ordered = batchResults.flat();
    if (ordered.length > 0 && !signal?.aborted) {
        setCachedQuestions(cacheKey, ordered);
    }
    return ordered.length > 0 ? ordered : collected;
}

async function generateQuiz(options) {
    return generateQuizStream(options);
}

module.exports = {
    MAX_CONTENT_LENGTH,
    normalizeContent,
    getErrorStatus,
    generateQuiz,
    generateQuizStream
};
