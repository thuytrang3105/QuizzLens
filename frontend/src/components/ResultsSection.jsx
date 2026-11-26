import { memo } from 'react';
import QuestionCard from './QuestionCard';

const ResultsSection = memo(function ResultsSection({
  isResearchMode,
  questions,
  researchData,
  loading,
  expectedTotal,
  onCopy,
  onExportWord,
  onDeleteQuestion,
  onDeleteResearchQuestion
}) {
  if (!isResearchMode && questions.length > 0) {
    return (
      <section className="results" aria-label="Danh sách câu hỏi">
        <div className="results-heading">
          <h2>
            Kết quả ({questions.length}
            {loading ? ` / ${expectedTotal}` : ''} câu)
          </h2>
          <div className="results-toolbar">
            <button
              type="button"
              onClick={() => onCopy(questions, 'BỘ CÂU HỎI THƯỜNG')}
              className="btn-export"
              style={{ background: 'var(--coral)', color: 'white' }}
            >
              📋 Copy Nhanh
            </button>
            <div className="export-actions">
              <button
                type="button"
                onClick={() => onExportWord(questions, 'BỘ CÂU HỎI THƯỜNG', false)}
                className="btn-export"
              >
                📄 Đề không đáp án
              </button>
              <button
                type="button"
                onClick={() => onExportWord(questions, 'BỘ CÂU HỎI THƯỜNG', true)}
                className="btn-export"
              >
                📘 Có đáp án
              </button>
            </div>
          </div>
        </div>
        {questions.map((q, index) => (
          <QuestionCard
            key={index}
            questionItem={q}
            index={index}
            onDelete={onDeleteQuestion}
          />
        ))}
      </section>
    );
  }

  if (
    isResearchMode &&
    researchData &&
    (researchData.A.length > 0 || researchData.B.length > 0)
  ) {
    return (
      <section aria-label="Kết quả so sánh hai phương pháp prompt">
        <h2 className="comparison-title">So sánh 2 phương pháp prompt</h2>
        <div className="comparison-grid">
          <div className="research-column method-a">
            <div className="column-heading">
              <h3>
                Phương pháp A <small>Prompt cơ bản ({researchData.A.length} câu)</small>
              </h3>
              <div className="column-actions">
                <button
                  type="button"
                  onClick={() => onCopy(researchData.A, 'KẾT QUẢ PROMPT A')}
                >
                  📋 Copy
                </button>
                <button
                  type="button"
                  onClick={() => onExportWord(researchData.A, 'KẾT QUẢ PROMPT A', false)}
                >
                  📄 Đề
                </button>
                <button
                  type="button"
                  onClick={() => onExportWord(researchData.A, 'KẾT QUẢ PROMPT A', true)}
                >
                  📘 Đáp án
                </button>
              </div>
            </div>
            {researchData.A.map((q, index) => (
              <QuestionCard
                key={index}
                questionItem={q}
                index={index}
                showExplanation={false}
                borderLeftColor="#e17055"
                onDelete={(idx) => onDeleteResearchQuestion('A', idx)}
              />
            ))}
          </div>

          <div className="research-column method-b">
            <div className="column-heading">
              <h3>
                Phương pháp B <small>Prompt nâng cao ({researchData.B.length} câu)</small>
              </h3>
              <div className="column-actions">
                <button
                  type="button"
                  onClick={() => onCopy(researchData.B, 'KẾT QUẢ PROMPT B')}
                >
                  📋 Copy
                </button>
                <button
                  type="button"
                  onClick={() => onExportWord(researchData.B, 'KẾT QUẢ PROMPT B', false)}
                >
                  📄 Đề
                </button>
                <button
                  type="button"
                  onClick={() => onExportWord(researchData.B, 'KẾT QUẢ PROMPT B', true)}
                >
                  📘 Đáp án
                </button>
              </div>
            </div>
            {researchData.B.map((q, index) => (
              <QuestionCard
                key={index}
                questionItem={q}
                index={index}
                showExplanation={true}
                borderLeftColor="#00b894"
                onDelete={(idx) => onDeleteResearchQuestion('B', idx)}
              />
            ))}
          </div>
        </div>
      </section>
    );
  }

  return null;
});

export default ResultsSection;

