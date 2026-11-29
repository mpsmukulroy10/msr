import type { Request, Response } from 'express';
import { ensureServerInitialized } from '../server.ts';

export default async function handler(req: Request, res: Response) {
  const app = await ensureServerInitialized();
  return app(req, res);
}
