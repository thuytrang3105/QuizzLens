export function formatQuizForClipboard(dataToCopy, title) {
  let text = `${title}\n\n`;
  dataToCopy.forEach((q, index) => {
    text += `Câu ${index + 1}: ${q.question}\n`;
    q.options.forEach((opt, i) => {
      text += `${String.fromCharCode(65 + i)}. ${opt}\n`;
    });
    text += `Đáp án đúng: ${q.answer}\n`;
    if (q.explanation) text += `Giải thích: ${q.explanation}\n`;
    text += '\n------------------------\n\n';
  });
  return text;
}

export async function exportQuizToWord(dataToExport, title, includeAnswers) {
  const [{ Document, Packer, Paragraph, TextRun }, { saveAs }] = await Promise.all([
    import('docx'),
    import('file-saver')
  ]);

  const children = [
    new Paragraph({
      children: [new TextRun({ text: title, bold: true, size: 32 })],
      spacing: { after: 300 }
    })
  ];

  dataToExport.forEach((q, index) => {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: `Câu ${index + 1}: ${q.question}`, bold: true, size: 24 })],
        spacing: { before: 200, after: 100 }
      })
    );
    q.options.forEach((opt, i) => {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `${String.fromCharCode(65 + i)}. ${opt}`, size: 24 })]
        })
      );
    });
    if (includeAnswers) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: 'Đáp án đúng: ', bold: true, color: '00B050' }),
            new TextRun({ text: q.answer, color: '00B050' })
          ],
          spacing: { before: 100 }
        })
      );
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: 'Giải thích: ', italics: true, color: '595959' }),
            new TextRun({ text: q.explanation || '', italics: true, color: '595959' })
          ],
          spacing: { after: 200 }
        })
      );
    }
  });

  const doc = new Document({ sections: [{ properties: {}, children }] });
  const blob = await Packer.toBlob(doc);
  saveAs(blob, 'Bo_Cau_Hoi_QuizzLens.docx');
}

