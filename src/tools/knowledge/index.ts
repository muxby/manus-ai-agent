/**
 * Knowledge Tools with Configurable Search Provider
 * Task 8: Dynamic Search Engine & Knowledge Source Configuration
 */

import { Tool, ToolContext, ToolResult } from '../types';
import { searchProviderService } from '../../search/SearchProvider';
import { configManager } from '../../config/ConfigManager';

export const WebSearchTool: Tool = {
  name: 'Knowledge.webSearch',
  description: 'Search the web using a configurable search engine. Returns top results with titles, URLs, and snippets.',
  category: 'Knowledge',
  schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query' },
      numResults: { type: 'number', description: 'Number of results (default 5, max 10)' },
      providerId: { type: 'string', description: 'Optional search provider ID to override default' },
    },
    required: ['query'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    const numResults = Math.min(input.numResults || 5, 10);
    context.onProgress(`Searching web for "${input.query}"...`);

    try {
      // Use the configurable search provider service
      const results = await searchProviderService.search(input.query, {
        numResults,
        providerId: input.providerId,
      });

      if (results.length === 0) {
        return {
          success: true,
          output: `No results found for "${input.query}". Try rephrasing your search.`,
          duration_ms: Date.now() - startTime,
        };
      }

      return { success: true, output: results, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: `Web search failed: ${e.message}`, duration_ms: Date.now() - startTime };
    }
  },
};

export const FetchDocumentTool: Tool = {
  name: 'Knowledge.fetchDocument',
  description: 'Fetch a URL and extract readable text content using configurable content extraction.',
  category: 'Knowledge',
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'URL to fetch' },
      maxChars: { type: 'number', description: 'Maximum characters to return (default 5000)' },
      extractorId: { type: 'string', description: 'Optional content extractor ID to override default' },
    },
    required: ['url'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    const maxChars = input.maxChars || 5000;
    context.onProgress(`Fetching ${input.url}...`);

    try {
      // Use the configurable content extractor
      const content = await searchProviderService.extractContent(input.url, input.extractorId);

      let text = content;

      if (text.length > maxChars) {
        text = text.slice(0, maxChars) + '\n\n[... truncated]';
      }

      return { success: true, output: { url: input.url, content: text, contentType: 'text/html' }, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: `Fetch failed: ${e.message}`, duration_ms: Date.now() - startTime };
    }
  },
};

export const KnowledgeSearchTool: Tool = {
  name: 'Knowledge.search',
  description: 'Search the local vector knowledge base with a natural language query.',
  category: 'Knowledge',
  schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Natural language search query' },
      topK: { type: 'number', description: 'Number of results (default 5)' },
    },
    required: ['query'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    context.onProgress(`Searching knowledge base for "${input.query}"...`);

    // Placeholder — would connect to the configured vector store provider
    return {
      success: true,
      output: `Knowledge base search for "${input.query}" returned 0 results. The vector store is not yet populated.`,
      duration_ms: Date.now() - startTime,
    };
  },
};
