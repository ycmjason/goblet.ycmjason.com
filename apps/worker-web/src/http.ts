/**
 * Small request/response helpers shared by `/api/*` and `/decide/*`.
 */
import * as Effect from 'effect/Effect';

export type CappedBody =
  | { readonly _tag: 'Ok'; readonly text: string }
  | { readonly _tag: 'TooLarge' }
  | { readonly _tag: 'Unreadable' };

/**
 * Reads the request body as UTF-8, aborting as soon as more than `maxBytes` arrive — so an
 * oversized payload is rejected before any parsing (and before buffering it all).
 */
export const readBodyWithCap = (request: Request, maxBytes: number): Effect.Effect<CappedBody> =>
  Effect.tryPromise({
    try: async (): Promise<CappedBody> => {
      const declared = request.headers.get('content-length');
      if (declared !== null && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
        return { _tag: 'TooLarge' };
      }
      if (request.body === null) {
        return { _tag: 'Ok', text: '' };
      }
      const reader = request.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { _tag: 'TooLarge' };
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return {
        _tag: 'Ok',
        text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(merged),
      };
    },
    catch: () => 'unreadable' as const,
  }).pipe(Effect.orElseSucceed((): CappedBody => ({ _tag: 'Unreadable' })));

/** `Sec-Fetch-Site: cross-site` is the only value refused; absent / `none` / same-* pass. */
export const isCrossSite = (request: Request): boolean =>
  (request.headers.get('sec-fetch-site') ?? '').toLowerCase() === 'cross-site';

export const clientIp = (request: Request): string =>
  request.headers.get('cf-connecting-ip')?.trim() ?? '';
