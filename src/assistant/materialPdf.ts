import { pdfjs } from 'react-pdf';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { loadPdfDocument, type MaterialTarget } from '../platform/materials';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const assets = new URL(import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/pdf/', document.baseURI).href;

export async function readPdf(target: MaterialTarget, signal: AbortSignal, add: (text: string) => boolean) {
  const data = await loadPdfDocument(target);
  signal.throwIfAborted();
  const task = pdfjs.getDocument({
    data, cMapUrl: assets + 'cmaps/', standardFontDataUrl: assets + 'standard_fonts/',
    wasmUrl: assets + 'wasm/', useWorkerFetch: false, useWasm: false, maxImageSize: 24 * 1024 * 1024,
  });
  let destroying: Promise<void> | undefined;
  const destroy = () => destroying ??= task.destroy();
  signal.addEventListener('abort', destroy);
  try {
    const pdf = await task.promise;
    for (let n = 1; n <= Math.min(pdf.numPages, 20); n++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(n);
      try {
        signal.throwIfAborted();
        const { items } = await page.getTextContent();
        signal.throwIfAborted();
        const text = items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '').join('').trim();
        if (!add(text)) break;
      } finally { page.cleanup(); }
    }
    return pdf.numPages;
  } finally {
    signal.removeEventListener('abort', destroy);
    await destroy();
  }
}
