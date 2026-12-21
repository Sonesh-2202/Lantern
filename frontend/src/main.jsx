import React from "react";
import { createRoot } from "react-dom/client";
import "./styles/lantern.css";
import App from "./App.jsx";

export function mountLantern(selector = "#lantern-root") {
  const container = document.querySelector(selector);
  if (!container) return;
  createRoot(container).render(<App />);
}

mountLantern();
