export function canvasBlob(canvas: HTMLCanvasElement, type = "image/png", quality?: number) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(Error("Image encoding failed")), type, quality,
  ));
}

export async function loadImage(blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally { URL.revokeObjectURL(url); }
}

export async function renderScaledImage(blob: Blob, maxEdge: number, type = "image/png", quality?: number, maxPixels = Infinity) {
  const img = await loadImage(blob);
  if (!img.naturalWidth || !img.naturalHeight) throw Error("Could not read photo dimensions");
  if (img.naturalWidth * img.naturalHeight > maxPixels)
    throw Error("Photo exceeds " + maxPixels / 1_000_000 + " megapixels");
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  try {
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const context = canvas.getContext("2d")!;
    if (type === "image/jpeg") {
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await canvasBlob(canvas, type, quality);
  } finally { canvas.width = canvas.height = 0; }
}
export async function makeThumbnail(blob: Blob) {
  return (await renderScaledImage(blob, 128)).arrayBuffer();
}
