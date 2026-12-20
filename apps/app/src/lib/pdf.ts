import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/** PDF.js, loaded only when a PDF is opened or checked. Everything it needs is served from our own origin. */
export async function loadPdf(data: ArrayBuffer) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs.getDocument({
    data: new Uint8Array(data),
    enableXfa: false,
    cMapUrl: '/pdfjs/cmaps/',
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    // Image decoders for JPEG 2000 and JBIG2 (scans, photos) and colour profiles. Without them those images draw blank.
    wasmUrl: '/pdfjs/wasm/',
    iccUrl: '/pdfjs/iccs/',
  }).promise;
}

export type PdfDoc = Awaited<ReturnType<typeof loadPdf>>;
