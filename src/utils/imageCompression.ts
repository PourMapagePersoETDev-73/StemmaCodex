const MAX_DATA_URL_LENGTH = 840_000;

export async function compressScanDataUrl(dataUrl: string): Promise<string> {
  if (!dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const steps = [
        { maxDim: 2200, quality: 0.85 },
        { maxDim: 1950, quality: 0.8 },
        { maxDim: 1700, quality: 0.72 },
        { maxDim: 1400, quality: 0.64 },
        { maxDim: 1150, quality: 0.56 },
      ];

      for (const step of steps) {
        const scale = Math.min(1, step.maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) break;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', step.quality);
        if (compressed.length <= MAX_DATA_URL_LENGTH) {
          resolve(compressed);
          return;
        }
      }

      // Final ultra-safe fallback
      const scale = Math.min(1, 950 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.5));
      } else {
        resolve(dataUrl.slice(0, MAX_DATA_URL_LENGTH));
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
