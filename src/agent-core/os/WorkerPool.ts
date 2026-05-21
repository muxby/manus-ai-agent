


// Background worker thread pool manager (Tauri backend interface)
import { invoke } from '../../lib/tauri';

/**
 * Interface to offload CPU-intensive tasks to the Rust thread pool
 * to keep the main thread blocking time under 16ms.
 */
export class WorkerPool {

  /**
   * Generates local embeddings for the given text
   */
  static async generateEmbedding(text: string): Promise<number[]> {
    try {
      console.log('Sending text to background thread for embedding generation...');
      return await invoke('worker_generate_embedding', { text });
    } catch {
      // Mock result
      return Array(1536).fill(0).map(() => Math.random());
    }
  }

  /**
   * Extracts text from a document (PDF, DOCX) to raw text
   */
  static async extractDocumentText(filePath: string): Promise<string> {
    try {
      console.log('Sending file to background thread for text extraction...');
      return await invoke('worker_extract_text', { filePath });
    } catch {
      // Mock result
      return "Extracted document content from background thread...";
    }
  }

  /**
   * Computes cosine similarity across embedded chunks
   */
  static async vectorSearch(queryEmbedding: number[], chunks: { id: string, embedding: number[] }[], topK: number = 5): Promise<{ id: string, score: number }[]> {
    try {
      console.log('Sending vectors to background thread for similarity search...');
      return await invoke('worker_vector_search', { queryEmbedding, chunks, topK });
    } catch {
      // Mock result
      return chunks.slice(0, topK).map(c => ({ id: c.id, score: Math.random() }));
    }
  }

  /**
   * Syntax highlight a large code block using Shiki or similar in background thread
   */
  static async highlightCode(code: string, language: string): Promise<string> {
    try {
      console.log('Sending code to background thread for syntax highlighting...');
      return await invoke('worker_highlight_code', { code, language });
    } catch {
      // Mock result
      return `<pre class="shiki"><code class="language-${language}">${code}</code></pre>`;
    }
  }
}

