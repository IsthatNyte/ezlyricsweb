export interface WaveVisualizer {
  draw(bands: Float32Array, progress: number, accentColor: string, isPlaying: boolean): void;
  resize(): void;
}

export function createWaveVisualizer(
  canvas: HTMLCanvasElement,
  onSeekRatio: (ratio: number) => void
): WaveVisualizer {
  const ctx = canvas.getContext("2d");
  let width = 320;
  let height = 36;
  let phase = 0;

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
    draw(bands: Float32Array, progress: number, accentColor: string, isPlaying: boolean): void {
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);

      if (isPlaying) {
        phase += 0.085;
      }

      const midY = height / 2;
      const clampedProg = Math.max(0, Math.min(1, progress));
      const bass = Math.max(bands[0] ?? 0.05, bands[1] ?? 0.05);
      const amp = isPlaying ? Math.max(2.5, bass * (height * 0.44)) : 1.5;

      // Fluid dual-layer sine wave matching original desktop player
      const layers: readonly { readonly freq: number; readonly speed: number; readonly alpha: number; readonly lw: number }[] = [
        { freq: 0.028, speed: 1.0, alpha: 0.35, lw: 2.2 },
        { freq: 0.022, speed: -0.75, alpha: 0.92, lw: 2.6 },
      ];

      for (const layer of layers) {
        ctx.save();
        ctx.lineWidth = layer.lw;
        ctx.lineCap = "round";

        // Unplayed track
        ctx.beginPath();
        for (let x = 0; x <= width; x += 3) {
          const norm = x / width;
          const envelope = Math.sin(norm * Math.PI);
          const y = midY + Math.sin(x * layer.freq + phase * layer.speed) * amp * envelope;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `rgba(255, 255, 255, ${(layer.alpha * 0.24).toFixed(2)})`;
        ctx.stroke();

        // Played accent portion
        if (clampedProg > 0.002) {
          const splitX = width * clampedProg;
          ctx.beginPath();
          ctx.rect(0, 0, splitX, height);
          ctx.clip();

          ctx.beginPath();
          for (let x = 0; x <= splitX + 3; x += 3) {
            const norm = x / width;
            const envelope = Math.sin(norm * Math.PI);
            const y = midY + Math.sin(x * layer.freq + phase * layer.speed) * amp * envelope;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = accentColor;
          ctx.globalAlpha = layer.alpha;
          ctx.stroke();
        }
        ctx.restore();
      }
    },
  };
}
