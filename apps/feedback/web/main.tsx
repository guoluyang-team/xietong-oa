import React from "react";
import { createRoot } from "react-dom/client";
import "../../../packages/web/shell.css";
import "../../../packages/web/styles.css";
import App from "./App";
import "./styles.css";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
