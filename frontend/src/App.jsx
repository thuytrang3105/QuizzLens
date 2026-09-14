import { useState } from 'react';
import axios from 'axios';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import { saveAs } from 'file-saver';
import './App.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';
const api = axios.create({ baseURL: API_URL, timeout: 120000 });
const MAX_CONTENT_LENGTH = 50000;

function App() {
  const [content, setContent] = useState('');
  const [quantity, setQuantity] = useState(10); // Default tăng lên 10
  const [level, setLevel] = useState('nhan_biet');
  const [questions, setQuestions] = useState([]);
  const [researchData, setResearchData] = useState(null); 
  const [loading, setLoading] = useState(false);
  const [isResearchMode, setIsResearchMode] = useState(false); 
  const [pdfLoading, setPdfLoading] = useState(false);
  const [fileName, setFileName] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  
  // State cho URL
  const [urlInput, setUrlInput] = useState('');
  const [urlLoading, setUrlLoading] = useState(false);

  const setSourceContent = (text) => {
    const limitedText = text.slice(0, MAX_CONTENT_LENGTH);
    setContent(limitedText);
    if (text.length > MAX_CONTENT_LENGTH) {
      setErrorMessage(`Nguồn có ${text.length.toLocaleString('vi-VN')} ký tự; đã giữ lại ${MAX_CONTENT_LENGTH.toLocaleString('vi-VN')} ký tự đầu để phân tích.`);
    }
  };

  // Đọc TXT, PDF, DOCX
  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setFileName(file.name);
    setErrorMessage('');
    setUrlInput(''); // Xóa URL cũ nếu tải file

    if (file.type === "text/plain") {
      const reader = new FileReader();
      reader.onload = (event) => setContent(event.target.result);
      reader.readAsText(file);
    } else if (/\.(pdf|docx)$/i.test(file.name)) {
      setPdfLoading(true);
      const formData = new FormData();
      formData.append('file', file);
      try {
        const res = await api.post('/api/quiz/upload-document', formData);
        if (res.data.success) setSourceContent(res.data.text);
        else throw new Error(res.data.message);
      } catch (err) {
        setErrorMessage(err.response?.data?.message || err.message || 'Không đọc được file.');
      } finally {
        setPdfLoading(false);
      }
    } else {
      setErrorMessage('Định dạng chưa hỗ trợ. Vui lòng chọn .txt, .pdf hoặc .docx.');
    }
  };

  // Đọc nội dung từ Link Web
  const handleScrapeUrl = async () => {
    if (!urlInput.trim()) return setErrorMessage("Vui lòng nhập link bài viết!");
    setUrlLoading(true);
    setErrorMessage('');
    setFileName('');
    try {
      const res = await api.post('/api/quiz/scrape-url', { url: urlInput });
      if (res.data.success) {
        setSourceContent(res.data.text);
        setFileName('Nội dung trích xuất từ Web');
      } else throw new Error(res.data.message);
    } catch (err) {
      setErrorMessage(err.response?.data?.message || err.message || 'Không thể đọc link này.');
    } finally {
      setUrlLoading(false);
    }
  };

  // Tạo câu hỏi
  const generateQuiz = async () => {
    if (!content.trim()) return alert("Vui lòng nhập nội dung tài liệu!");
    if (quantity > 30) alert("Tạo số lượng lớn (50-100 câu) sẽ mất khoảng 10-30 giây. Vui lòng không tắt trang nhé!");
    
    setLoading(true);
    setQuestions([]);
    setResearchData(null);
    setErrorMessage('');
    
    try {
      if (isResearchMode) {
        const response = await api.post('/api/quiz/generate-research', { content, quantity, level });
        if (response.data.success) {
          setResearchData({ A: response.data.questionsA, B: response.data.questionsB });
        } else throw new Error(response.data.message);
      } else {
        const response = await api.post('/api/quiz/generate', { content, quantity, level });
        if (response.data.success) {
          setQuestions(response.data.questions);
        } else throw new Error(response.data.message);
      }
    } catch (error) {
      setErrorMessage(error.response?.data?.message || error.message || "Có lỗi xảy ra khi gọi AI!");
    } finally {
      setLoading(false);
    }
  };

  // Hàm Copy vào Clipboard
  const copyToClipboard = (dataToCopy, title) => {
    let text = `${title}\n\n`;
    dataToCopy.forEach((q, index) => {
      text += `Câu ${index + 1}: ${q.question}\n`;
      q.options.forEach((opt, i) => {
        text += `${String.fromCharCode(65 + i)}. ${opt}\n`;
      });
      text += `Đáp án đúng: ${q.answer}\n`;
      if (q.explanation) text += `Giải thích: ${q.explanation}\n`;
      text += `\n------------------------\n\n`;
    });

    navigator.clipboard.writeText(text)
      .then(() => alert("✅ Đã copy toàn bộ bộ câu hỏi! Dán (Ctrl+V) vào Zalo/Word ngay."))
      .catch(() => alert("❌ Trình duyệt chặn quyền copy."));
  };

  const exportToWord = async (dataToExport, title, includeAnswers) => {
    const children = [
      new Paragraph({ children: [new TextRun({ text: title, bold: true, size: 32 })], spacing: { after: 300 } })
    ];
    dataToExport.forEach((q, index) => {
      children.push(new Paragraph({ children: [new TextRun({ text: `Câu ${index + 1}: ${q.question}`, bold: true, size: 24 })], spacing: { before: 200, after: 100 } }));
      q.options.forEach((opt, i) => {
        children.push(new Paragraph({ children: [new TextRun({ text: `${String.fromCharCode(65 + i)}. ${opt}`, size: 24 })] }));
      });
      if (includeAnswers) {
        children.push(new Paragraph({ children: [new TextRun({ text: "Đáp án đúng: ", bold: true, color: "00B050" }), new TextRun({ text: q.answer, color: "00B050" })], spacing: { before: 100 } }));
        children.push(new Paragraph({ children: [new TextRun({ text: "Giải thích: ", italics: true, color: "595959" }), new TextRun({ text: q.explanation || '', italics: true, color: "595959" })], spacing: { after: 200 } }));
      }
    });
    const doc = new Document({ sections: [{ properties: {}, children: children }] });
    const blob = await Packer.toBlob(doc);
    saveAs(blob, "Bo_Cau_Hoi_QuizzLens.docx");
  };

  const deleteQuestion = (indexToRemove) => setQuestions((curr) => curr.filter((_, idx) => idx !== indexToRemove));
  const deleteResearchQuestion = (col, indexToRemove) => setResearchData((curr) => ({ ...curr, [col]: curr[col].filter((_, idx) => idx !== indexToRemove) }));

  return (
    <main className={`container ${isResearchMode ? 'research-layout' : ''}`}>
      <header className="hero">
        <div className="eyebrow">AI STUDY STUDIO</div>
        <h1>QuizzLens</h1>
        <p>Biến tài liệu thành bộ câu hỏi rõ ràng, nhanh chóng.</p>
      </header>
      
      <div className="mode-switcher">
        <label className="mode-toggle">
          <input type="checkbox" checked={isResearchMode} onChange={(e) => setIsResearchMode(e.target.checked)} />
          <span className="toggle-track" />
          <span>{isResearchMode ? 'Chế độ nghiên cứu A/B' : 'Chế độ tạo câu hỏi'}</span>
        </label>
      </div>

      <div className="form-group">
        <div className="input-heading">
          <div>
            <label htmlFor="document-content">Nguồn tài liệu</label>
            <span className="field-hint">Dán văn bản hoặc tải PDF, DOCX, TXT</span>
          </div>
          <label className="upload-button" htmlFor="document-upload" style={{ background: 'var(--green)', color: 'white' }}>+ Tải File</label>
          <input id="document-upload" type="file" accept=".txt,.pdf,.docx" onChange={handleFileUpload} />
        </div>

        {/* Thanh nhập Link URL */}
        <div className="url-row">
          <input 
            type="url" 
            placeholder="Hoặc dán link bài báo, trang web vào đây (ví dụ: vnexpress, wiki)..." 
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
          />
          <button onClick={handleScrapeUrl} disabled={urlLoading} className="btn-export url-button">
            {urlLoading ? 'Đang quét...' : '🔍 Lấy Text'}
          </button>
        </div>

        {fileName && <div className="file-status">{pdfLoading || urlLoading ? 'Đang xử lý...' : 'Đang chọn nguồn:'} <strong>{fileName}</strong></div>}
        
        <textarea
          id="document-content"
          rows="7"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={pdfLoading || urlLoading ? "Hệ thống đang trích xuất chữ, vui lòng đợi..." : "Nội dung văn bản sẽ hiện ở đây để bạn kiểm tra trước khi đưa cho AI..."}
          disabled={pdfLoading || urlLoading}
          maxLength={MAX_CONTENT_LENGTH}
        />
        <div className={`character-counter ${content.length >= MAX_CONTENT_LENGTH * 0.9 ? 'near-limit' : ''}`}>
          <span>{content.length.toLocaleString('vi-VN')} / {MAX_CONTENT_LENGTH.toLocaleString('vi-VN')} ký tự</span>
          <span>{content.length >= MAX_CONTENT_LENGTH ? 'Đã đạt giới hạn phân tích' : 'Giới hạn để AI xử lý ổn định'}</span>
        </div>
      </div>

      <div className="controls">
        <div className="filters">
          <label>Số lượng
            <select value={quantity} onChange={(e) => setQuantity(Number(e.target.value))}>
              <option value={2}>2 câu (Test)</option>
              <option value={5}>5 câu</option>
              <option value={10}>10 câu</option>
              <option value={20}>20 câu</option>
              <option value={30}>30 câu</option>
              <option value={50}>50 câu (Tốn tgian)</option>
              <option value={100}>100 câu (Khá lâu)</option>
            </select>
          </label>
          <label>Mức độ
            <select value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="nhận biết">Nhận biết</option>
              <option value="vận dụng">Vận dụng</option>
            </select>
          </label>
        </div>
        <button onClick={generateQuiz} disabled={loading || pdfLoading || urlLoading} className="btn-generate">
          {loading ? 'AI đang xử lý...' : '✨ Tạo câu hỏi'}
        </button>
      </div>

      {errorMessage && <div className="error-message" role="alert">{errorMessage}</div>}

      {/* Hiển thị chế độ THƯỜNG */}
      {!isResearchMode && questions.length > 0 && (
        <div className="results">
          <div className="results-heading">
            <h2>Kết quả ({questions.length} câu)</h2>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button onClick={() => copyToClipboard(questions, "BỘ CÂU HỎI THƯỜNG")} className="btn-export" style={{ background: 'var(--coral)', color: 'white' }}>📋 Copy Nhanh</button>
              <div className="export-actions">
                <button onClick={() => exportToWord(questions, "BỘ CÂU HỎI THƯỜNG", false)} className="btn-export">📄 Đề không đáp án</button>
                <button onClick={() => exportToWord(questions, "BỘ CÂU HỎI THƯỜNG", true)} className="btn-export">📘 Có đáp án</button>
              </div>
            </div>
          </div>
          {questions.map((q, index) => (
            <div key={index} className="question-card">
              <p><strong>Câu {index + 1}:</strong> {q.question}</p>
              <ul>{q.options.map((opt, i) => <li key={i}>{String.fromCharCode(65 + i)}. {opt}</li>)}</ul>
              <p className="answer"><strong>Đáp án:</strong> {q.answer}</p>
              <p className="explanation"><strong>Giải thích:</strong> {q.explanation}</p>
              <button onClick={() => deleteQuestion(index)} className="btn-delete" type="button">Xóa câu hỏi</button>
            </div>
          ))}
        </div>
      )}

      {/* Hiển thị chế độ NGHIÊN CỨU */}
      {isResearchMode && researchData && (
        <div>
          <h2 className="comparison-title">So sánh 2 phương pháp prompt</h2>
          <div className="comparison-grid">
            <div className="research-column method-a">
              <div className="column-heading">
                <h3>Phương pháp A <small>Prompt cơ bản</small></h3>
                <div style={{ display: 'flex', gap: '5px' }}>
                  <button onClick={() => copyToClipboard(researchData.A, "KẾT QUẢ PROMPT A")}>📋 Copy</button>
                  <button onClick={() => exportToWord(researchData.A, "KẾT QUẢ PROMPT A", false)}>📄 Đề</button>
                  <button onClick={() => exportToWord(researchData.A, "KẾT QUẢ PROMPT A", true)}>📘 Đáp án</button>
                </div>
              </div>
              {researchData.A.map((q, index) => (
                <div key={index} className="question-card" style={{ borderLeftColor: '#e17055' }}>
                  <p><strong>Câu {index + 1}:</strong> {q.question}</p>
                  <ul>{q.options.map((opt, i) => <li key={i}>{String.fromCharCode(65 + i)}. {opt}</li>)}</ul>
                  <p className="answer"><strong>Đáp án:</strong> {q.answer}</p>
                  <button onClick={() => deleteResearchQuestion('A', index)} className="btn-delete" type="button">Xóa câu hỏi</button>
                </div>
              ))}
            </div>

            <div className="research-column method-b">
              <div className="column-heading">
                <h3>Phương pháp B <small>Prompt nâng cao</small></h3>
                <div style={{ display: 'flex', gap: '5px' }}>
                  <button onClick={() => copyToClipboard(researchData.B, "KẾT QUẢ PROMPT B")}>📋 Copy</button>
                  <button onClick={() => exportToWord(researchData.B, "KẾT QUẢ PROMPT B", false)}>📄 Đề</button>
                  <button onClick={() => exportToWord(researchData.B, "KẾT QUẢ PROMPT B", true)}>📘 Đáp án</button>
                </div>
              </div>
              {researchData.B.map((q, index) => (
                <div key={index} className="question-card" style={{ borderLeftColor: '#00b894' }}>
                  <p><strong>Câu {index + 1}:</strong> {q.question}</p>
                  <ul>{q.options.map((opt, i) => <li key={i}>{String.fromCharCode(65 + i)}. {opt}</li>)}</ul>
                  <p className="answer"><strong>Đáp án:</strong> {q.answer}</p>
                  <p className="explanation"><strong>Giải thích:</strong> {q.explanation}</p>
                  <button onClick={() => deleteResearchQuestion('B', index)} className="btn-delete" type="button">Xóa câu hỏi</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

export default App;