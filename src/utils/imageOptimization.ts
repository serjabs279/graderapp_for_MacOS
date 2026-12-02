/**
 * Logo image optimization for localStorage-backed settings.
 *
 * Logos are stored as base64 data URLs. A phone photo of a school seal can be
 * 1-2 MB and is duplicated into every adviser class that uploads it, which
 * easily fills the ~5 MB localStorage quota. These helpers downscale the image
 * and re-encode it so a logo takes tens of kilobytes.
 *
 * PDF export compatibility: pdf-lib only decodes PNG and JPEG, so WebP/GIF are
 * deliberately avoided. PNG keeps transparency; JPEG inputs stay JPEG.
 */

export const LOGO_MAX_DIMENSION = 384;
const KEEP_AS_IS_BYTES = 80 * 1024;

export function textByteLength(text?: string | null): number {
  if (!text) return 0;
  if (typeof Blob !== 'undefined') {
    return new Blob([text]).size;
  }
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

export function dataUrlByteLength(dataUrl?: string | null): number {
  return textByteLength(dataUrl);
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode the selected image.'));
    image.src = dataUrl;
  });
}

/**
 * Returns a smaller PNG/JPEG data URL for the same picture, or the original
 * when it is already small, when the browser cannot decode it, or when the
 * re-encoded result would not actually save space.
 */
export async function compressLogoDataUrl(
  dataUrl: string,
  maxDimension: number = LOGO_MAX_DIMENSION
): Promise<string> {
  if (!dataUrl.startsWith('data:image/')) return dataUrl;
  if (/^data:image\/(svg|gif)/i.test(dataUrl)) return dataUrl;
  if (dataUrlByteLength(dataUrl) <= KEEP_AS_IS_BYTES) return dataUrl;
  if (typeof document === 'undefined') return dataUrl;

  try {
    const image = await loadImage(dataUrl);
    const longestSide = Math.max(image.naturalWidth, image.naturalHeight);
    if (!longestSide) return dataUrl;

    const scale = Math.min(1, maxDimension / longestSide);
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return dataUrl;

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.clearRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    const isJpeg = /^data:image\/(jpeg|jpg)/i.test(dataUrl);
    const reencoded = isJpeg
      ? canvas.toDataURL('image/jpeg', 0.9)
      : canvas.toDataURL('image/png');

    return dataUrlByteLength(reencoded) < dataUrlByteLength(dataUrl) ? reencoded : dataUrl;
  } catch {
    return dataUrl;
  }
}
