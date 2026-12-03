import type { IncomingMessage, ServerResponse } from 'node:http';

export function importImage(rawUrl: string | null): Promise<{
  bytes: Buffer;
  type: string;
  imageUrl: string;
  title: string;
}>;

export function handleImportImage(req: IncomingMessage, res: ServerResponse): Promise<void>;
