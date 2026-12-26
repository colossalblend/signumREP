import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import UninstallApp from "./pages/Uninstall";
import "./index.css";
import "./styles/win11.css";
import "./styles/personalization.css";
import "./styles/workspace.css";
import "./styles/default-shell.css";
import "./styles/default-catalog.css";

export function mount(uninstall: boolean) {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>{uninstall ? <UninstallApp /> : <App />}</React.StrictMode>,
  );
}
