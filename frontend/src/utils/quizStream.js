export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';
export const MAX_CONTENT_LENGTH = 50000;

export async function streamQuizRequest({ endpoint, body, signal, onEvent }) {
  const response = await fetch(`${API_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    let message = 'Có lỗi xảy ra khi gọi AI!';
    try {
      const errJson = await response.json();
      if (errJson?.message) message = errJson.message;
    } catch {
      // Fallback to default message
    }
    throw new Error(message);
  }

  if (!response.body) {
    throw new Error('Trình duyệt không hỗ trợ streaming response.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() || '';

    for (const frame of frames) {
      const dataLines = frame
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());

      if (dataLines.length === 0) continue;
      const payloadText = dataLines.join('\n');
      try {
        const event = JSON.parse(payloadText);
        onEvent(event);
      } catch {
        // Ignore malformed SSE frame
      }
    }
  }
}

