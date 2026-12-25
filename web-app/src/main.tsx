import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/global.css";
import App from "./App";
import { registerPwa } from "./pwa";
import { applyTheme, currentTheme } from "./ui/theme";

applyTheme(currentTheme());
registerPwa();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
