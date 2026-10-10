import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "../../../packages/web/styles.css";
import "./styles.css";
import "../../../packages/web/shell.css";
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
