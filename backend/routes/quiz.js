const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { GoogleGenAI } = require('@google/genai');
const multer = require('multer');
const { PDFParse } = require('pdf-parse');
const mammoth = require('mammoth');

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024 }
});
const axios = require('axios');
const cheerio = require('cheerio');
const responseCache = new Map();
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ITEMS = 50;
const MAX_CONTENT_LENGTH = 50000;

// API: Cào dữ liệu từ Link URL
router.post('/scrape-url', async (req, res) => {
    const { url } = req.body;
    if (!url) return res.status(400).json({ success: false, message: 'Vui lòng cung cấp URL.' });

    try {
        // Tải mã nguồn HTML của trang web
        const response = await axios.get(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            timeout: 15000,
            maxContentLength: 5 * 1024 * 1024
        });
        
        // Dùng cheerio bóc tách nội dung
        const $ = cheerio.load(response.data);
        
        // Xóa bỏ các thẻ không chứa nội dung chính (menu, quảng cáo, script...)
        $('script, style, nav, footer, header, aside, button').remove();
        
        // Lấy chữ và dọn dẹp khoảng trắng thừa
        let text = $('body').text().replace(/\s+/g, ' ').trim();

        if (!text || text.length < 50) {
            return res.status(422).json({ success: false, message: 'Không tìm thấy nội dung văn bản hợp lệ trong link này.' });
        }

        res.json({ success: true, text: text });
    } catch (error) {
        console.error("Lỗi đọc URL:", error.message);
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
        let text;

        if (extension === 'pdf') {
            const parser = new PDFParse({ data: req.file.buffer });
            try {
                const data = await parser.getText();
                text = data.text;
            } finally {
                await parser.destroy();
            }
        } else if (extension === 'docx') {
            const data = await mammoth.extractRawText({ buffer: req.file.buffer });
            text = data.value;
        } else {
            return res.status(400).json({
                success: false,
                message: 'Định dạng chưa hỗ trợ. Vui lòng dùng PDF, DOCX hoặc TXT.'
            });
        }

        if (!text?.trim()) {
            return res.status(422).json({ success: false, message: 'File không có nội dung văn bản để đọc.' });
        }

        res.json({ success: true, text: text.trim(), fileName: req.file.originalname });
    } catch (error) {
        console.error("Lỗi đọc tài liệu:", error);
        res.status(500).json({ success: false, message: 'Không thể đọc file này. Hãy thử file PDF/DOCX khác.' });
    }
}

const modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

function normalizeContent(content) {
    return String(content || '').replace(/\s+/g, ' ').trim();
}

function getCacheKey(prompt) {
    return crypto.createHash('sha256').update(`${modelName}:${prompt}`).digest('hex');
}

function getErrorStatus(error) {
    const status = Number(error.status || error.code || error?.response?.status);
    if (Number.isFinite(status) && status > 0) return status;
    return /UNAVAILABLE|high demand|overload/i.test(error.message || '') ? 503 : 500;
}

async function generateJson(prompt) {
    const cacheKey = getCacheKey(prompt);
    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    responseCache.delete(cacheKey);

    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            const response = await ai.models.generateContent({
                model: modelName,
                contents: prompt,
                config: { responseMimeType: 'application/json' }
            });
            const rawText = typeof response.text === 'function' ? response.text() : response.text;
            const value = JSON.parse(rawText);
            if (responseCache.size >= MAX_CACHE_ITEMS) {
                responseCache.delete(responseCache.keys().next().value);
            }
            responseCache.set(cacheKey, { value, expiresAt: Date.now() + CACHE_TTL_MS });
            return value;
        } catch (error) {
            lastError = error;
            const status = getErrorStatus(error);
            if (![429, 500, 502, 503, 504].includes(Number(status)) || attempt === 2) throw error;
            await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
        }
    }
    throw lastError;
}

router.post('/upload-document', upload.single('file'), handleDocumentUpload);

router.post('/upload-pdf', upload.single('file'), async (req, res) => {
    if (req.file) req.file.originalname = 'document.pdf';
    return handleDocumentUpload(req, res);
});

// 2. API: Chế độ NCKH (Chạy lần lượt 2 prompt để giảm tải model)
router.post('/generate-research', async (req, res) => {
    const { quantity, level } = req.body;
    const content = normalizeContent(req.body.content);
    if (!content || content.length > MAX_CONTENT_LENGTH) {
        return res.status(413).json({ success: false, message: `Nội dung phải có từ 1 đến ${MAX_CONTENT_LENGTH.toLocaleString('vi-VN')} ký tự.` });
    }

    // Prompt A (Cơ bản - Thường hay bịa hoặc câu hỏi nông)
    const promptA = `Tạo ${quantity} câu hỏi trắc nghiệm mức độ ${level} từ văn bản sau. Trả về format JSON chứa mảng các object gồm: question, options (mảng 4 phần tử), answer, explanation, level. Văn bản: ${content}`;

    // Prompt B (Nâng cao - Đóng vai chuyên gia, suy luận từng bước)
    const promptB = `Bạn là một chuyên gia giáo dục xuất sắc. Hãy đọc kỹ văn bản và tạo ra ${quantity} câu hỏi trắc nghiệm ở mức độ ${level}.
    YÊU CẦU NGHIÊM NGẶT:
    1. Câu hỏi phải bám sát nội dung, tuyệt đối không bịa thông tin ngoài văn bản.
    2. Các lựa chọn sai (distractors) phải logic, có tính đánh đố, dễ gây nhầm lẫn nếu học sinh không hiểu bài.
    3. Lời giải thích phải chi tiết, trích dẫn ý trong văn bản.
    4. CHỈ TRẢ VỀ JSON FORMAT mảng các object chứa: question, options (mảng 4 phần tử), answer, explanation, level. Không có text thừa.
    Văn bản tài liệu: ${content}`;

    try {
        const questionsA = await generateJson(promptA);
        const questionsB = await generateJson(promptB);

        res.json({
            success: true,
            questionsA,
            questionsB
        });
    } catch (error) {
        console.error("Lỗi khi chạy NCKH:", error);
        const status = getErrorStatus(error);
        const message = status === 429 || status === 503
            ? 'AI đang quá tải. Vui lòng thử lại sau ít giây.'
            : (error.message || 'Lỗi tạo câu hỏi');
        res.status(status === 429 || status === 503 ? status : 500).json({ success: false, message });
    }
});

// 3. API: Chế độ thường (Giữ nguyên)
router.post('/generate', async (req, res) => {
    const { quantity, level } = req.body;
    const content = normalizeContent(req.body.content);
    if (!content || content.length > MAX_CONTENT_LENGTH) {
        return res.status(413).json({ success: false, message: `Nội dung phải có từ 1 đến ${MAX_CONTENT_LENGTH.toLocaleString('vi-VN')} ký tự.` });
    }
    const prompt = `Tạo ${quantity} câu hỏi trắc nghiệm mức độ ${level} từ văn bản sau. Trả về dạng JSON format. Yêu cầu: 4 lựa chọn, chỉ định đáp án đúng, có giải thích. Văn bản: ${content}`;
    try {
        const questions = await generateJson(prompt);
        res.json({ success: true, questions });
    } catch (error) {
        console.error("Lỗi khi tạo câu hỏi:", error);
        const status = getErrorStatus(error);
        const message = status === 429 || status === 503
            ? 'AI đang quá tải. Vui lòng thử lại sau ít giây.'
            : (error.message || 'Lỗi AI');
        res.status(status === 429 || status === 503 ? status : 500).json({ success: false, message });
    }
});

module.exports = router;