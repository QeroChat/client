import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from './utils';

export const MAX_SOURCE_BYTES = 20 * 1024 * 1024;

export const AVATAR_MIN = 64;
export const AVATAR_MAX = 400;
export const ICON_MIN = 64;
export const ICON_MAX = 512;
export const BANNER_ASPECT = 3;
export const BANNER_MIN_W = 600;
export const BANNER_MAX_W = 1500;

const FILL = '#1c1818';

export function sourceFileError(file: File): string | null {
  if (!ALLOWED_UPLOAD_TYPES.includes(file.type)) return 'Nahraj obrázek ve formátu JPG, PNG nebo WebP.';
  if (file.size > MAX_SOURCE_BYTES) return 'Obrázek je větší než 20 MB.';
  return null;
}

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function renderJpeg(
    source: CanvasImageSource,
    sx: number, sy: number, sw: number, sh: number,
    outW: number, outH: number,
): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(outW);
  canvas.height = Math.round(outH);
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Prohlížeč neumí upravit obrázek.'));
  ctx.fillStyle = FILL;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob) { reject(new Error('Obrázek se nepodařilo připravit.')); return; }
      if (blob.size > MAX_UPLOAD_BYTES) { reject(new Error('Obrázek je i po zmenšení větší než 5 MB.')); return; }
      resolve(new File([blob], 'upload.jpg', { type: 'image/jpeg' }));
    }, 'image/jpeg', 0.9);
  });
}

function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  return img.decode()
      .then(() => img)
      .catch(() => { throw new Error('Tenhle obrázek se nepodařilo načíst.'); })
      .finally(() => URL.revokeObjectURL(url));
}

export async function squareIcon(file: File): Promise<File> {
  const err = sourceFileError(file);
  if (err) throw new Error(err);
  const img = await loadImage(file);
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const out = clamp(side, ICON_MIN, ICON_MAX);
  const sx = (img.naturalWidth - side) / 2;
  const sy = (img.naturalHeight - side) / 2;
  return renderJpeg(img, sx, sy, side, side, out, out);
}
