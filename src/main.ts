import "./styles/app.css";
import { registerServiceWorker } from "./pwa/registerSw";
import { initAppController } from "./ui/controller";

registerServiceWorker();
initAppController();
