import type { Request, Response } from 'express';
import { sahayakService } from './sahayak.service';

/**
 * The answer streams as server-sent events.
 *
 * Two frames: `token` carries each piece as the model writes it, `done`
 * closes. An error after the headers are out cannot become a status code —
 * the response is already 200 — so it goes as an `error` frame and the app
 * shows it in place of the half-written answer.
 */
export const sahayakController = {
  async ask(req: Request, res: Response) {
    const { prompt, language } = req.body as { prompt: string; language: string };

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Render and most proxies buffer a response until it ends unless told
      // not to, which would hold the whole answer back to the last token.
      'X-Accel-Buffering': 'no',
    });

    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    // A farmer who leaves the screen should stop the generation, not pay for
    // the rest of it.
    const abort = new AbortController();
    req.on('close', () => abort.abort());

    try {
      await sahayakService.ask({ prompt, language }, (text) => send('token', { text }), abort.signal);
      send('done', {});
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Sahayak could not answer';
      if (!abort.signal.aborted) send('error', { message });
    } finally {
      res.end();
    }
  },
};
