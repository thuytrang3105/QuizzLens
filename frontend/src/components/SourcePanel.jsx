import { memo } from 'react';
import { MAX_CONTENT_LENGTH } from '../utils/quizStream';

const SourcePanel = memo(function SourcePanel({
  content,
  onContentChange,
  urlInput,
  onUrlInputChange,
  fileName,
  pdfLoading,
  urlLoading,
  onFileUpload,
  onScrapeUrl
}) {
  const isBusy = pdfLoading || urlLoading;

  return (
    <div className="form-group">
      <div className="input-heading">
        <div>
          <label htmlFor="document-content">Nguồn tài liệu</label>
          <span className="field-hint">Dán văn bản hoặc tải PDF, DOCX, TXT</span>
        </div>
        <label
          className="upload-button"
          htmlFor="document-upload"
          style={{ background: 'var(--green)', color: 'white' }}
        >
          + Tải File
        </label>
        <input
          id="document-upload"
          type="file"
          accept=".txt,.pdf,.docx"
          onChange={onFileUpload}
        />
      </div>

      <div className="url-row">
        <input
          type="url"
          aria-label="Link bài viết hoặc trang web"
          placeholder="Hoặc dán link bài báo, trang web vào đây (ví dụ: vnexpress, wiki)..."
          value={urlInput}
          onChange={(e) => onUrlInputChange(e.target.value)}
        />
        <button
          type="button"
          onClick={onScrapeUrl}
          disabled={urlLoading}
          className="btn-export url-button"
        >
          {urlLoading ? 'Đang quét...' : '🔍 Lấy Text'}
        </button>
      </div>

      {fileName && (
        <div className="file-status">
          {isBusy ? 'Đang xử lý...' : 'Đang chọn nguồn:'} <strong>{fileName}</strong>
        </div>
      )}

      <textarea
        id="document-content"
        rows="7"
        value={content}
        onChange={(e) => onContentChange(e.target.value)}
        placeholder={
          isBusy
            ? 'Hệ thống đang trích xuất chữ, vui lòng đợi...'
            : 'Nội dung văn bản sẽ hiện ở đây để bạn kiểm tra trước khi đưa cho AI...'
        }
        disabled={isBusy}
        maxLength={MAX_CONTENT_LENGTH}
      />
      <div
        className={`character-counter ${
          content.length >= MAX_CONTENT_LENGTH * 0.9 ? 'near-limit' : ''
        }`}
      >
        <span>
          {content.length.toLocaleString('vi-VN')} /{' '}
          {MAX_CONTENT_LENGTH.toLocaleString('vi-VN')} ký tự
        </span>
        <span>
          {content.length >= MAX_CONTENT_LENGTH
            ? 'Đã đạt giới hạn phân tích'
            : 'Giới hạn để AI xử lý ổn định'}
        </span>
      </div>
    </div>
  );
});

export default SourcePanel;

