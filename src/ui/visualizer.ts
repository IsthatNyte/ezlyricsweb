export interface WaveVisualizer {
  draw(bands: Float32Array, progress: number, accentColor: string): void;
  resize(): void;
}

export function createWaveVisualizer(
  canvas: HTMLCanvasElement,
  onSeekRatio: (ratio: number) => void
): WaveVisualizer {
  const ctx = canvas.getContext("2d");
  let width = 320;
  let height = 36;

  function resize(): void {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    width = Math.max(120, Math.floor(rect.width));
    height = Math.max(24, Math.floor(rect.height));
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  canvas.addEventListener("click", (e) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeekRatio(ratio);
  });

  resize();

  return {
    resize,
    draw(bands: Float32Array, progress: number, accentColor: string): void {
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);

      const barCount = 44;
      const gap = 3;
      const barW = Math.max(2, (width - gap * (barCount - 1)) / barCount);
      const midY = height / 2;
      const clampedProg = Math.max(0, Math.min(1, progress));

      for (let i = 0; i < barCount; i++) {
        const normPos = i / Math.max(1, barCount - 1);
        const fIdx = normPos * 7;
        const i0 = Math.floor(fIdx);
        const i1 = Math.min(7, i0 + 1);
        const frac = fIdx - i0;
        const energy = (bands[i0] ?? 0.05) * (1 - frac) + (bands[i1] ?? 0.05) * frac;

        const barH = Math.max(4, Math.min(height - 4, energy * (height - 4)));
        const x = i * (barW + gap);
        const y = midY - barH / 2;

        ctx.fillStyle = normPos <= clampedProg ? accentColor : "rgba(255, 255, 255, 0.22)";
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, barW / 2);
        ctx.fill();
      }
    },
  };
}
