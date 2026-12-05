import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { Bm25Index } from './bm25.js';
import { type Chunk, chunkMarkdown } from './chunker.js';

export interface KnowledgeHit {
  file: string;
  heading: string;
  excerpt: string;
  score: number;
}

/**
 * Retrieval over the project's own business-rule documents, copied into `knowledge/` at build
 * time (scripts/sync-knowledge.mjs). The corpus is a few hundred chunks, so an in-process BM25
 * index answers in microseconds and needs no embedding model or vector database.
 */
@Injectable()
export class KnowledgeBaseService implements OnModuleInit {
  private readonly logger = new Logger(KnowledgeBaseService.name);
  private index = new Bm25Index<Chunk>([]);
  private files: string[] = [];

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  onModuleInit(): void {
    this.load(this.config.knowledgeDir);
  }

  load(dir: string): void {
    const chunks: Chunk[] = [];
    const walk = (d: string) => {
      let entries: string[];
      try {
        entries = readdirSync(d);
      } catch {
        return;
      }
      for (const e of entries) {
        const p = join(d, e);
        if (statSync(p).isDirectory()) walk(p);
        else if (e.endsWith('.md')) {
          const rel = relative(dir, p);
          this.files.push(rel);
          chunks.push(...chunkMarkdown(rel, readFileSync(p, 'utf8')));
        }
      }
    };
    this.files = [];
    walk(dir);
    this.index = new Bm25Index(chunks.map((c, i) => ({ id: `${c.file}#${i}`, text: `${c.heading}\n${c.text}`, meta: c })));
    this.logger.log(`knowledge base: ${this.files.length} files, ${this.index.size} chunks from ${dir}`);
  }

  get stats() {
    return { files: this.files.length, chunks: this.index.size };
  }

  search(query: string, k = 3): KnowledgeHit[] {
    return this.index.search(query, k).map(({ doc, score }) => ({
      file: doc.meta.file,
      heading: doc.meta.heading,
      excerpt: doc.meta.text.length > 900 ? `${doc.meta.text.slice(0, 900)}…` : doc.meta.text,
      score: Math.round(score * 100) / 100,
    }));
  }
}
