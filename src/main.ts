import "./styles/app.css";

function showToast(message: string): void {
  const el = document.getElementById("ezToast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("show");
  window.setTimeout(() => {
    el.classList.remove("show");
  }, 2200);
}

function initShell(): void {
  const btnFullscreen = document.getElementById("btnFullscreen");
  if (btnFullscreen) {
    btnFullscreen.addEventListener("click", () => {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen().catch(() => {
          showToast("Fullscreen unavailable");
        });
      } else {
        void document.exitFullscreen().catch(() => {});
      }
    });
  }
}

initShell();
