import { memo } from 'react';

const QuestionCard = memo(function QuestionCard({
  questionItem,
  index,
  showExplanation = true,
  borderLeftColor,
  onDelete
}) {
  const options = Array.isArray(questionItem?.options) ? questionItem.options : [];

  return (
    <article
      className="question-card"
      style={borderLeftColor ? { borderLeftColor } : undefined}
    >
      <p>
        <strong>Câu {index + 1}:</strong> {questionItem.question}
      </p>
      <ul>
        {options.map((opt, i) => (
          <li key={i}>
            {String.fromCharCode(65 + i)}. {opt}
          </li>
        ))}
      </ul>
      <p className="answer">
        <strong>Đáp án:</strong> {questionItem.answer}
      </p>
      {showExplanation && questionItem.explanation && (
        <p className="explanation">
          <strong>Giải thích:</strong> {questionItem.explanation}
        </p>
      )}
      <button
        type="button"
        onClick={() => onDelete(index)}
        className="btn-delete"
        aria-label={`Xóa câu hỏi ${index + 1}`}
      >
        Xóa câu hỏi
      </button>
    </article>
  );
});

export default QuestionCard;

