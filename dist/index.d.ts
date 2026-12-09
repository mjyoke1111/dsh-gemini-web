import type { Context } from '@deepseek-ai/cordis';

export interface GeminiWebEntryConfig {
  enabled?: boolean | string;
  remoteUrl?: string;
  remoteApiKey?: string;
  binaryPath?: string;
  port?: number;
}

export declare const name = 'dsh-gemini-web';
export declare const inject: string[];
export declare function apply(ctx: Context, entryConfig?: GeminiWebEntryConfig): void;
