const express = require('express');
const router = express.Router();
const multer = require('multer');
const { PDFParse } = require('pdf-parse');
const mammoth = require('mammoth');
const axios = require('axios');
const cheerio = require('cheerio');
const {
    MAX_CONTENT_LENGTH,
    normalizeContent,
    getErrorStatus,
    generateQuiz,
    generateQuizStream
} = require('../services/quizGenerator');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024 }
});

function trimToMaxLength(rawText) {
    const cleaned = String(rawText || '').trim();
    const originalLength = cleaned.length;
    const truncated = originalLength > MAX_CONTENT_LENGTH;
    return {
        text: truncated ? cleaned.slice(0, MAX_CONTENT_LENGTH) : cleaned,
        originalLength,
        truncated
    };
}

function formatAiError(error, fallbackMsg = 'Lỗi AI') {
    const status = getErrorStatus(error);
    const message = status === 429 || status === 503
        ? 'AI đang quá tải (Free Tier). Vui lòng thử lại sau ít giây.'
        : (error?.message || fallbackMsg);
    return { status: status === 429 || status === 503 ? status : 500, message };
}

function initSse(res) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
}

function sendSseEvent(res, payload) {
    if (res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function bindAbortController(req, res) {
    const controller = new AbortController();
    const abort = () => {
        if (!controller.signal.aborted) controller.abort();
    };
    req.on('aborted', abort);
    res.on('close', () => {
        if (!res.writableEnded) abort();
    });
    return controller;
}

// API: Cào dữ liệu từ Link URL
router.post('/scrape-url', async (req, res) => {
    const { url } = req.body;
    if (!url) return res.status(400).json({ success: false, message: 'Vui lòng cung cấp URL.' });

    try {
        const response = await axios.get(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            timeout: 15000,
            maxContentLength: 5 * 1024 * 1024
        });

        const $ = cheerio.load(response.data);
        $('script, style, nav, footer, header, aside, button').remove();
        const rawText = $('body').text().replace(/\s+/g, ' ').trim();

        if (!rawText || rawText.length < 50) {
            return res.status(422).json({ success: false, message: 'Không tìm thấy nội dung văn bản hợp lệ trong link này.' });
        }

        const { text, originalLength, truncated } = trimToMaxLength(rawText);
        res.json({ success: true, text, originalLength, truncated });
    } catch (error) {
        console.error('Lỗi đọc URL:', error.message);
        res.status(500).json({ success: false, message: 'Web này chặn AI đọc tự động hoặc link bị lỗi. Vui lòng copy thủ công.' });
    }
});

// Trích xuất chữ từ PDF và Word ngay trên bộ nhớ tạm, không lưu tài liệu người dùng.
async function handleDocumentUpload(req, res) {
    if (!req.file) {
        return res.status(400).json({ success: false, message: 'Chưa chọn file.' });
    }

    try {
        const extension = req.file.originalname.toLowerCase().split('.').pop();
        let rawText;

        if (extension === 'pdf') {
            const parser = new PDFParse({ data: req.file.buffer });
            try {
                const data = await parser.getText();
                rawText = data.text;
            } finally {
                await parser.destroy();
            }
        } else if (extension === 'docx') {
            const data = await mammoth.extractRawText({ buffer: req.file.buffer });
            rawText = data.value;
        } else {
            return res.status(400).json({
                success: false,
                message: 'Định dạng chưa hỗ trợ. Vui lòng dùng PDF, DOCX hoặc TXT.'
            });
        }

        if (!rawText?.trim()) {
            return res.status(422).json({ success: false, message: 'File không có nội dung văn bản để đọc.' });
        }

        const { text, originalLength, truncated } = trimToMaxLength(rawText);
        res.json({ success: true, text, fileName: req.file.originalname, originalLength, truncated });
    } catch (error) {
        console.error('Lỗi đọc tài liệu:', error);
        res.status(500).json({ success: false, message: 'Không thể đọc file này. Hãy thử file PDF/DOCX khác.' });
    }
}

router.post('/upload-document', upload.single('file'), handleDocumentUpload);

router.post('/upload-pdf', upload.single('file'), async (req, res) => {
    if (req.file) req.file.originalname = 'document.pdf';
    return handleDocumentUpload(req, res);
});

function validateContent(rawContent, res) {
    const content = normalizeContent(rawContent);
    if (!content || content.length > MAX_CONTENT_LENGTH) {
        res.status(413).json({
            success: false,
            message: `Nội dung phải có từ 1 đến ${MAX_CONTENT_LENGTH.toLocaleString('vi-VN')} ký tự.`
        });
        return null;
    }
    return content;
}

// SSE Streaming: Chế độ thường
router.post('/generate-stream', async (req, res) => {
    const { quantity, level } = req.body;
    const content = validateContent(req.body.content, res);
    if (!content) return;

    initSse(res);
    const controller = bindAbortController(req, res);

    try {
        const questions = await generateQuizStream({
            content,
            quantity,
            level,
            variant: 'standard',
            signal: controller.signal,
            onMeta: (meta) => sendSseEvent(res, { type: 'meta', ...meta }),
            onQuestion: (question) => sendSseEvent(res, { type: 'question', question })
        });
        if (!controller.signal.aborted) {
            sendSseEvent(res, { type: 'done', count: questions.length });
        }
    } catch (error) {
        if (!controller.signal.aborted) {
            console.error('Lỗi stream tạo câu hỏi:', error);
            const { message } = formatAiError(error, 'Lỗi AI');
            sendSseEvent(res, { type: 'error', message });
        }
    } finally {
        if (!res.writableEnded) res.end();
    }
});

// SSE Streaming: Chế độ NCKH A/B chạy song song
router.post('/generate-research-stream', async (req, res) => {
    const { quantity, level } = req.body;
    const content = validateContent(req.body.content, res);
    if (!content) return;

    initSse(res);
    const controller = bindAbortController(req, res);

    try {
        sendSseEvent(res, { type: 'meta', total: Number(quantity) || 10, mode: 'research' });

        const [resA, resB] = await Promise.allSettled([
            generateQuizStream({
                content,
                quantity,
                level,
                variant: 'research_a',
                signal: controller.signal,
                onQuestion: (question) => sendSseEvent(res, { type: 'question', column: 'A', question })
            }).then((items) => {
                sendSseEvent(res, { type: 'columnDone', column: 'A', count: items.length });
                return items;
            }),
            generateQuizStream({
                content,
                quantity,
                level,
                variant: 'research_b',
                signal: controller.signal,
                onQuestion: (question) => sendSseEvent(res, { type: 'question', column: 'B', question })
            }).then((items) => {
                sendSseEvent(res, { type: 'columnDone', column: 'B', count: items.length });
                return items;
            })
        ]);

        if (!controller.signal.aborted) {
            if (resA.status === 'rejected' && resB.status === 'rejected') {
                const { message } = formatAiError(resB.reason || resA.reason, 'Lỗi tạo câu hỏi');
                sendSseEvent(res, { type: 'error', message });
            } else {
                const warnings = [];
                if (resA.status === 'rejected') warnings.push(`Phương pháp A lỗi: ${formatAiError(resA.reason).message}`);
                if (resB.status === 'rejected') warnings.push(`Phương pháp B lỗi: ${formatAiError(resB.reason).message}`);
                sendSseEvent(res, { type: 'done', warnings });
            }
        }
    } catch (error) {
        if (!controller.signal.aborted) {
            console.error('Lỗi stream NCKH:', error);
            const { message } = formatAiError(error, 'Lỗi tạo câu hỏi');
            sendSseEvent(res, { type: 'error', message });
        }
    } finally {
        if (!res.writableEnded) res.end();
    }
});

// API: Chế độ NCKH (Non-stream tương thích ngược, chạy song song A & B)
router.post('/generate-research', async (req, res) => {
    const { quantity, level } = req.body;
    const content = validateContent(req.body.content, res);
    if (!content) return;

    try {
        const [questionsA, questionsB] = await Promise.all([
            generateQuiz({ content, quantity, level, variant: 'research_a' }),
            generateQuiz({ content, quantity, level, variant: 'research_b' })
        ]);
        res.json({ success: true, questionsA, questionsB });
    } catch (error) {
        console.error('Lỗi khi chạy NCKH:', error);
        const { status, message } = formatAiError(error, 'Lỗi tạo câu hỏi');
        res.status(status).json({ success: false, message });
    }
});

// API: Chế độ thường (Non-stream tương thích ngược)
router.post('/generate', async (req, res) => {
    const { quantity, level } = req.body;
    const content = validateContent(req.body.content, res);
    if (!content) return;

    try {
        const questions = await generateQuiz({ content, quantity, level, variant: 'standard' });
        res.json({ success: true, questions });
    } catch (error) {
        console.error('Lỗi khi tạo câu hỏi:', error);
        const { status, message } = formatAiError(error, 'Lỗi AI');
        res.status(status).json({ success: false, message });
    }
});

module.exports = router;
