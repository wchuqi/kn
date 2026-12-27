import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import VocabWindow from "./components/VocabWindow";
import "./styles/memory.css";

// Tauri 的 vocab 小窗复用同一个入口，只多带 ?vocab=1；主窗口不受影响。
const isVocabWindow = new URLSearchParams(window.location.search).has("vocab");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isVocabWindow ? <VocabWindow /> : <App />}
  </React.StrictMode>,
);
