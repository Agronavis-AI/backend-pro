import { z } from 'zod';
import { sahayakService } from './sahayak.service';

export const askSchema = z.object({
  prompt: z.string().trim().min(1).max(sahayakService.MAX_PROMPT_CHARS),
  language: z
    .string()
    .trim()
    .regex(/^[a-z]{2}$/, 'language must be a two-letter code')
    .default('en'),
});
