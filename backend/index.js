const express = require('express');
const cors = require('cors');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());
app.use('/api/quiz', require('./routes/quiz'));

// API Route giả lập (Dummy Data) để test Frontend
app.post('/api/quiz/generate-dummy', (req, res) => {
    const { content, quantity, level } = req.body;
    
    console.log(`Nhận yêu cầu: ${quantity} câu, mức độ ${level}`);
    
    // Trả về JSON giả lập
    res.json({
        success: true,
        questions: [
            {
                id: 1,
                question: "Trí tuệ nhân tạo (AI) là gì?",
                options: [
                    "Là một loại phần cứng máy tính",
                    "Là khả năng máy tính mô phỏng trí tuệ con người",
                    "Là một ngôn ngữ lập trình",
                    "Là một mạng xã hội"
                ],
                answer: "Là khả năng máy tính mô phỏng trí tuệ con người",
                explanation: "AI là ngành khoa học máy tính nhằm tạo ra các hệ thống có khả năng học và tư duy như con người.",
                level: level
            }
        ]
    });
});

app.listen(PORT, () => {
    console.log(`Backend server đang chạy tại http://localhost:${PORT}`);
});