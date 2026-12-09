import React from "react";
import ReactDOM from "react-dom/client";
import { ThemeProvider } from "./hooks/useTheme";
import { PlatformProvider } from "./hooks/usePlatform";
import App from "./App";
import "./i18n";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <PlatformProvider>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </PlatformProvider>
  </React.StrictMode>
);
