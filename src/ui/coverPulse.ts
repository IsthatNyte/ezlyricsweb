export interface CoverPulseController {
  update(bands: Float32Array, isPlaying: boolean): void;
}

export function createCoverPulse(
  wrap: HTMLElement,
  stage: HTMLElement,
  glare: HTMLElement | null
): CoverPulseController {
  let bassScale = 1.0;
  let targetRotX = 0;
  let targetRotY = 0;
  let curRotX = 0;
  let curRotY = 0;
  let isHovered = false;
  let curHoverScale = 1.0;
  let lastTransform = "";

  wrap.addEventListener("mousemove", (e) => {
    const rect = wrap.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    targetRotY = nx * 22;
    targetRotX = -ny * 22;
    isHovered = true;
    if (glare) {
      const gx = ((nx + 0.5) * 100).toFixed(1);
      const gy = ((ny + 0.5) * 100).toFixed(1);
      glare.style.opacity = "1";
      glare.style.background = `radial-gradient(circle at ${gx}% ${gy}%, rgba(255,255,255,0.44), rgba(255,255,255,0) 64%)`;
    }
  });

  wrap.addEventListener("mouseleave", () => {
    targetRotX = 0;
    targetRotY = 0;
    isHovered = false;
    if (glare) glare.style.opacity = "0";
  });

  return {
    update(bands: Float32Array, isPlaying: boolean): void {
      const subBass = isPlaying ? (bands[0] ?? 0) : 0;
      const kickBass = isPlaying ? (bands[1] ?? 0) : 0;
      const bassAmp = Math.max(subBass, kickBass * 0.96);
      const bassOver = Math.max(0, bassAmp - 0.08);
      const targetScale = 1.0 + Math.min(0.085, bassOver * 0.12);

      const rate = targetScale > bassScale ? 0.45 : 0.12;
      bassScale += (targetScale - bassScale) * rate;
      curRotX += (targetRotX - curRotX) * 0.22;
      curRotY += (targetRotY - curRotY) * 0.22;
      const targetHoverScale = isHovered ? 1.045 : 1.0;
      curHoverScale += (targetHoverScale - curHoverScale) * 0.18;

      const finalScale = bassScale * curHoverScale;
      const tf = `rotateX(${curRotX.toFixed(2)}deg) rotateY(${curRotY.toFixed(2)}deg) scale3d(${finalScale.toFixed(4)}, ${finalScale.toFixed(4)}, 1)`;
      if (tf !== lastTransform) {
        lastTransform = tf;
        stage.style.transform = tf;
      }
    },
  };
}
