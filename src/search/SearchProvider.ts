/**
 * SearchProviderService - Dynamic Search Engine & Knowledge Source Configuration
 * Task 8: Dynamic Search Engine & Knowledge Source Configuration
 */

import { configManager } from '../config/ConfigManager';
import { SearchProviderConfig, ContentExtractorConfig } from '../config/types';

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface SearchProvider {
  search(query: string, options?: { numResults?: number }): Promise<SearchResult[]>;
  getSupportedFeatures(): { htmlScraping: boolean; apiRequired: boolean; rateLimitRpm: number };
}

class DuckDuckGoHTMLProvider implements SearchProvider {
  private config: SearchProviderConfig;

  constructor(config: SearchProviderConfig) {
    this.config = config;
  }

  async search(query: string, options?: { numResults?: number }): Promise<SearchResult[]> {
    const numResults = Math.min(options?.numResults || 5, 10);
    const encoded = encodeURIComponent(query);
    const url = `https://html.duckduckgo.com/html/?q=${encoded}`;

    const response = await fetch(url, {
      headers: { 'User-Agent': this.config.userAgent || 'Mozilla/5.0 (compatible; AIAgent/1.0)' },
    });
    const html = await response.text();

    const results: SearchResult[] = [];
    const regex = /<a rel="nofollow" class="result__a" href="([^"]*)"[^>]*>([^<]*)<\/a>[\s\S]*?<a class="result__snippet"[^>]*>([^<]*)<\/a>/g;
    let match;
    while ((match = regex.exec(html)) && results.length < numResults) {
      results.push({ title: match[2].trim(), url: match[1].trim(), snippet: match[3].trim() });
    }

    // Fallback regex
    if (results.length === 0) {
      const simpleRegex = /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*class="result__a"[^>]*>([^<]+)<\/a>/g;
      while ((match = simpleRegex.exec(html)) && results.length < numResults) {
        results.push({ title: match[2].trim(), url: match[1].trim(), snippet: '' });
      }
    }

    return results;
  }

  getSupportedFeatures() {
    return { htmlScraping: true, apiRequired: false, rateLimitRpm: this.config.rateLimitRpm };
  }
}

class DuckDuckGoAPIProvider implements SearchProvider {
  async search(query: string, options?: { numResults?: number }): Promise<SearchResult[]> {
    // DuckDuckGo doesn't have a public API, this would require a proxy
    return [];
  }
  getSupportedFeatures() {
    return { htmlScraping: false, apiRequired: true, rateLimitRpm: 60 };
  }
}

class SerpAPIProvider implements SearchProvider {
  private config: SearchProviderConfig;

  constructor(config: SearchProviderConfig) {
    this.config = config;
  }

  async search(query: string, options?: { numResults?: number }): Promise<SearchResult[]> {
    if (!this.config.apiKey) return [];
    const num = options?.numResults || 5;
    const url = `https://serpapi.com/search?q=${encodeURIComponent(query)}&engine=google&api_key=${this.config.apiKey}&num=${num}`;
    const res = await fetch(url);
    const data = await res.json();
    return (data.organic_results || []).map((r: any) => ({
      title: r.title,
      url: r.link,
      snippet: r.snippet || '',
    }));
  }

  getSupportedFeatures() {
    return { htmlScraping: false, apiRequired: true, rateLimitRpm: this.config.rateLimitRpm };
  }
}

class BraveSearchProvider implements SearchProvider {
  private config: SearchProviderConfig;

  constructor(config: SearchProviderConfig) {
    this.config = config;
  }

  async search(query: string, options?: { numResults?: number }): Promise<SearchResult[]> {
    if (!this.config.apiKey) return [];
    const num = Math.min(options?.numResults || 5, 20);
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${num}`, {
      headers: {
        'X-Subscription-Token': this.config.apiKey,
        'Accept': 'application/json',
      },
    });
    const data = await res.json();
    return (data.web?.results || []).map((r: any) => ({
      title: r.title,
      url: r.url,
      snippet: r.description || '',
    }));
  }

  getSupportedFeatures() {
    return { htmlScraping: false, apiRequired: true, rateLimitRpm: this.config.rateLimitRpm };
  }
}

class SearXNGProvider implements SearchProvider {
  private config: SearchProviderConfig;

  constructor(config: SearchProviderConfig) {
    this.config = config;
  }

  async search(query: string, options?: { numResults?: number }): Promise<SearchResult[]> {
    const baseUrl = this.config.baseUrl || 'http://localhost:8080';
    const num = options?.numResults || 5;
    const res = await fetch(`${baseUrl}/search?q=${encodeURIComponent(query)}&format=json`);
    const data = await res.json();
    return (data.results || []).slice(0, num).map((r: any) => ({
      title: r.title,
      url: r.url,
      snippet: r.content || '',
    }));
  }

  getSupportedFeatures() {
    return { htmlScraping: false, apiRequired: false, rateLimitRpm: 0 };
  }
}

export class SearchProviderService {
  private static instance: SearchProviderService;
  private providers: Map<string, SearchProvider> = new Map();
  private extractors: Map<string, ContentExtractorConfig> = new Map();

  static getInstance(): SearchProviderService {
    if (!SearchProviderService.instance) {
      SearchProviderService.instance = new SearchProviderService();
    }
    return SearchProviderService.instance;
  }

  private constructor() {
    this.initProviders();
    this.initExtractors();
  }

  private initProviders(): void {
    const config = configManager.getSection('search');
    for (const providerConfig of config.providers) {
      if (!providerConfig.enabled) continue;
      const provider = this.createProvider(providerConfig);
      if (provider) {
        this.providers.set(providerConfig.id, provider);
      }
    }
  }

  private createProvider(config: SearchProviderConfig): SearchProvider | null {
    switch (config.type) {
      case 'duckduckgo-html':
        return new DuckDuckGoHTMLProvider(config);
      case 'duckduckgo-api':
        return new DuckDuckGoAPIProvider();
      case 'serpapi':
        return new SerpAPIProvider(config);
      case 'brave':
        return new BraveSearchProvider(config);
      case 'searxng':
        return new SearXNGProvider(config);
      default:
        return null;
    }
  }

  private initExtractors(): void {
    for (const extractor of configManager.getSection('search').contentExtractors) {
      this.extractors.set(extractor.id, extractor);
    }
  }

  getActiveProvider(): SearchProvider | undefined {
    const config = configManager.getSection('search');
    const provider = this.providers.get(config.defaultProviderId);
    return provider || Array.from(this.providers.values())[0];
  }

  getProvider(id: string): SearchProvider | undefined {
    return this.providers.get(id);
  }

  getAllProviders(): Array<{ id: string; name: string; enabled: boolean }> {
    return configManager.getSection('search').providers.map((p) => ({
      id: p.id,
      name: p.name,
      enabled: p.enabled,
    }));
  }

  async search(query: string, options?: { numResults?: number; providerId?: string }): Promise<SearchResult[]> {
    let provider: SearchProvider | undefined;
    if (options?.providerId) {
      provider = this.providers.get(options.providerId);
    }
    if (!provider) {
      provider = this.getActiveProvider();
    }
    if (!provider) {
      return [];
    }

    // Implement retries with exponential backoff
    const config = this.getProviderConfig(options?.providerId);
    const retries = config?.retries || 3;
    for (let i = 0; i < retries; i++) {
      try {
        return await provider.search(query, options);
      } catch (e: any) {
        if (i === retries - 1) throw e;
        await new Promise((r) => setTimeout(r, Math.pow(2, i) * 1000));
      }
    }
    return [];
  }

  private getProviderConfig(providerId?: string): SearchProviderConfig | undefined {
    const providers = configManager.getSection('search').providers;
    return providerId ? providers.find((p) => p.id === providerId) : providers.find((p) => p.enabled);
  }

  async extractContent(url: string, extractorId?: string): Promise<string> {
    const config = configManager.getSection('search');
    const extractor = extractorId
      ? this.extractors.get(extractorId)
      : config.contentExtractors.find((e) => e.enabled);

    if (!extractor) {
      // Default: raw HTML extraction
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AIAgent/1.0)' },
        signal: AbortSignal.timeout(15000),
      });
      const html = await res.text();
      return this.htmlToText(html);
    }

    // TODO: Implement readability, Jina AI, Firecrawl extractors
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AIAgent/1.0)' },
      signal: AbortSignal.timeout(15000),
    });
    const html = await res.text();
    return this.htmlToText(html);
  }

  private htmlToText(html: string): string {
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<nav[\s\S]*?<\/nav>/gi, '')
      .replace(/<header[\s\S]*?<\/header>/gi, '')
      .replace(/<footer[\s\S]*?<\/footer>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
  }
}

export const searchProviderService = SearchProviderService.getInstance();
