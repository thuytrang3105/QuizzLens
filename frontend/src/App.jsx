import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import SourcePanel from './components/SourcePanel';
import ResultsSection from './components/ResultsSection';
import { exportQuizToWord, formatQuizForClipboard } from './utils/exportQuiz';
import { API_URL, MAX_CONTENT_LENGTH, streamQuizRequest } from './utils/quizStream';
import './App.css';

const api = axios.create({ baseURL: API_URL, timeout: 120000 });

function App() {
  const [content, setContent] = useState('');
  const [quantity, setQuantity] = useState(10);
  const [level, setLevel] = useState('nhận biết');
  const [questions, setQuestions] = useState([]);
  const [researchData, setResearchData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [streamMeta, setStreamMeta] = useState({ received: 0, total: 10, cached: false });
  const [isResearchMode, setIsResearchMode] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [fileName, setFileName] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [urlLoading, setUrlLoading] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  const abortRef = useRef(null);
  const toastRef = useRef(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message) => {
    setToastMessage(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);

    const el = toastRef.current;
    if (el && Object.hasOwn(HTMLElement.prototype, 'popover')) {
      try {
        if (!el.matches(':popover-open')) el.showPopover();
      } catch {
        // Fallback handled via visible state
      }
    }

    toastTimerRef.current = setTimeout(() => {
      const node = toastRef.current;
      if (node && Object.hasOwn(HTMLElement.prototype, 'popover')) {
        try {
          if (node.matches(':popover-open')) node.hidePopover();
        } catch {
          // Ignore
        }
      }
      setToastMessage('');
    }, 4000);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    const node = toastRef.current;
    if (node && Object.hasOwn(HTMLElement.prototype, 'popover')) {
      try {
        if (node.matches(':popover-open')) node.hidePopover();
      } catch {
        // Ignore
      }
    }
    setToastMessage('');
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const setSourceContent = useCallback((text, originalLength) => {
    const totalLen = originalLength || text.length;
    const limitedText = text.slice(0, MAX_CONTENT_LENGTH);
    setContent(limitedText);
    if (totalLen > MAX_CONTENT_LENGTH) {
      setErrorMessage(
        `Nguồn có ${totalLen.toLocaleString('vi-VN')} ký tự; đã giữ lại ${MAX_CONTENT_LENGTH.toLocaleString('vi-VN')} ký tự đầu để phân tích.`
      );
    }
  }, []);

  const handleFileUpload = useCallback(
    async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      setFileName(file.name);
      setErrorMessage('');
      setUrlInput('');

      if (file.type === 'text/plain' || /\.txt$/i.test(file.name)) {
        const reader = new FileReader();
        reader.onload = (event) => {
          const text = String(event.target?.result || '');
          setSourceContent(text, text.length);
        };
        reader.readAsText(file);
      } else if (/\.(pdf|docx)$/i.test(file.name)) {
        setPdfLoading(true);
        const formData = new FormData();
        formData.append('file', file);
        try {
          const res = await api.post('/api/quiz/upload-document', formData);
          if (res.data.success) {
            setSourceContent(res.data.text, res.data.originalLength);
          } else {
            throw new Error(res.data.message);
          }
        } catch (err) {
          setErrorMessage(err.response?.data?.message || err.message || 'Không đọc được file.');
        } finally {
          setPdfLoading(false);
        }
      } else {
        setErrorMessage('Định dạng chưa hỗ trợ. Vui lòng chọn .txt, .pdf hoặc .docx.');
      }
    },
    [setSourceContent]
  );

  const handleScrapeUrl = useCallback(async () => {
    if (!urlInput.trim()) {
      setErrorMessage('Vui lòng nhập link bài viết!');
      return;
    }
    setUrlLoading(true);
    setErrorMessage('');
    setFileName('');
    try {
      const res = await api.post('/api/quiz/scrape-url', { url: urlInput });
      if (res.data.success) {
        setSourceContent(res.data.text, res.data.originalLength);
        setFileName('Nội dung trích xuất từ Web');
      } else {
        throw new Error(res.data.message);
      }
    } catch (err) {
      setErrorMessage(err.response?.data?.message || err.message || 'Không thể đọc link này.');
    } finally {
      setUrlLoading(false);
    }
  }, [urlInput, setSourceContent]);

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    showToast('Đã dừng tạo câu hỏi.');
  }, [showToast]);

  const generateQuiz = useCallback(async () => {
    if (!content.trim()) {
      setErrorMessage('Vui lòng nhập nội dung tài liệu trước khi tạo câu hỏi!');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const targetTotal = isResearchMode ? quantity * 2 : quantity;
    setLoading(true);
    setQuestions([]);
    setResearchData(isResearchMode ? { A: [], B: [] } : null);
    setErrorMessage('');
    setStreamMeta({ received: 0, total: targetTotal, cached: false });

    try {
      if (isResearchMode) {
        await streamQuizRequest({
          endpoint: '/api/quiz/generate-research-stream',
          body: { content, quantity, level },
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === 'question' && event.question && (event.column === 'A' || event.column === 'B')) {
              setResearchData((curr) => {
                const next = curr || { A: [], B: [] };
                return {
                  ...next,
                  [event.column]: [...next[event.column], event.question]
                };
              });
              setStreamMeta((prev) => ({ ...prev, received: prev.received + 1 }));
            } else if (event.type === 'done' && Array.isArray(event.warnings) && event.warnings.length > 0) {
              setErrorMessage(event.warnings.join(' | '));
            } else if (event.type === 'error') {
              setErrorMessage(event.message || 'Lỗi tạo câu hỏi');
            }
          }
        });
      } else {
        await streamQuizRequest({
          endpoint: '/api/quiz/generate-stream',
          body: { content, quantity, level },
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === 'meta') {
              setStreamMeta((prev) => ({
                ...prev,
                total: event.total || prev.total,
                cached: Boolean(event.cached)
              }));
            } else if (event.type === 'question' && event.question) {
              setQuestions((curr) => [...curr, event.question]);
              setStreamMeta((prev) => ({ ...prev, received: prev.received + 1 }));
            } else if (event.type === 'error') {
              setErrorMessage(event.message || 'Lỗi AI');
            }
          }
        });
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        setErrorMessage(error.message || 'Có lỗi xảy ra khi gọi AI!');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }, [content, quantity, level, isResearchMode]);

  const copyToClipboard = useCallback(
    async (dataToCopy, title) => {
      const text = formatQuizForClipboard(dataToCopy, title);
      try {
        await navigator.clipboard.writeText(text);
        showToast('Đã copy toàn bộ bộ câu hỏi! Dán (Ctrl+V) vào Zalo/Word ngay.');
      } catch {
        setErrorMessage('Trình duyệt chặn quyền copy.');
      }
    },
    [showToast]
  );

  const handleExportWord = useCallback(
    async (dataToExport, title, includeAnswers) => {
      try {
        await exportQuizToWord(dataToExport, title, includeAnswers);
        showToast('Đã xuất file Word (.docx) thành công.');
      } catch {
        setErrorMessage('Không thể xuất file Word. Vui lòng thử lại.');
      }
    },
    [showToast]
  );

  const deleteQuestion = useCallback(
    (indexToRemove) => setQuestions((curr) => curr.filter((_, idx) => idx !== indexToRemove)),
    []
  );

  const deleteResearchQuestion = useCallback(
    (col, indexToRemove) =>
      setResearchData((curr) =>
        curr ? { ...curr, [col]: curr[col].filter((_, idx) => idx !== indexToRemove) } : curr
      ),
    []
  );

  const handleModeChange = useCallback((checked) => {
    abortRef.current?.abort();
    setLoading(false);
    setIsResearchMode(checked);
  }, []);

  return (
    <main className={`container ${isResearchMode ? 'research-layout' : ''}`}>
      <header className="hero">
        <div className="eyebrow">AI STUDY STUDIO</div>
        <h1>QuizzLens</h1>
        <p>Biến tài liệu thành bộ câu hỏi rõ ràng, nhanh chóng.</p>
      </header>

      <div className="mode-switcher">
        <label className="mode-toggle">
          <input
            type="checkbox"
            checked={isResearchMode}
            onChange={(e) => handleModeChange(e.target.checked)}
          />
          <span className="toggle-track" />
          <span>{isResearchMode ? 'Chế độ nghiên cứu A/B' : 'Chế độ tạo câu hỏi'}</span>
        </label>
      </div>

      <SourcePanel
        content={content}
        onContentChange={setContent}
        urlInput={urlInput}
        onUrlInputChange={setUrlInput}
        fileName={fileName}
        pdfLoading={pdfLoading}
        urlLoading={urlLoading}
        onFileUpload={handleFileUpload}
        onScrapeUrl={handleScrapeUrl}
      />

      <div className="controls">
        <div className="filters">
          <label>
            Số lượng
            <select value={quantity} onChange={(e) => setQuantity(Number(e.target.value))}>
              <option value={2}>2 câu (Test)</option>
              <option value={5}>5 câu</option>
              <option value={10}>10 câu</option>
              <option value={20}>20 câu</option>
              <option value={30}>30 câu</option>
              <option value={50}>50 câu</option>
              <option value={100}>100 câu</option>
            </select>
          </label>
          <label>
            Mức độ
            <select value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="nhận biết">Nhận biết</option>
              <option value="vận dụng">Vận dụng</option>
            </select>
          </label>
        </div>

        <div className="control-actions">
          {loading && (
            <button type="button" onClick={stopGeneration} className="btn-cancel">
              ⏹ Dừng
            </button>
          )}
          <button
            type="button"
            onClick={generateQuiz}
            disabled={loading || pdfLoading || urlLoading}
            className="btn-generate"
          >
            {loading ? 'AI đang stream...' : '✨ Tạo câu hỏi'}
          </button>
        </div>
      </div>

      {loading && (
        <div className="progress-panel">
          <div className="progress-header">
            <span>
              {streamMeta.cached
                ? 'Đang lấy nhanh từ bộ nhớ đệm...'
                : `Đang tạo câu hỏi trực tiếp (${streamMeta.received}/${streamMeta.total})`}
            </span>
            <span>{Math.min(100, Math.round((streamMeta.received / Math.max(1, streamMeta.total)) * 100))}%</span>
          </div>
          <progress
            value={streamMeta.received}
            max={Math.max(1, streamMeta.total)}
            aria-label="Tiến độ tạo câu hỏi"
          />
        </div>
      )}

      {errorMessage && (
        <div className="error-message" role="alert">
          {errorMessage}
        </div>
      )}

      <ResultsSection
        isResearchMode={isResearchMode}
        questions={questions}
        researchData={researchData}
        loading={loading}
        expectedTotal={quantity}
        onCopy={copyToClipboard}
        onExportWord={handleExportWord}
        onDeleteQuestion={deleteQuestion}
        onDeleteResearchQuestion={deleteResearchQuestion}
      />

      <div role="region" aria-label="Thông báo" className="toast-region">
        <div
          ref={toastRef}
          popover="manual"
          className={`toast-banner ${toastMessage ? 'is-visible' : ''}`}
          aria-live="polite"
        >
          <span>{toastMessage}</span>
          {toastMessage && (
            <button
              type="button"
              className="toast-close"
              onClick={dismissToast}
              aria-label="Đóng thông báo"
            >
              ✕
            </button>
          )}
        </div>
      </div>
    </main>
  );
}

export default App;
