import "./widget.css";
import { startWidget } from "./widget.js";

if (typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => startWidget());
  } else {
    startWidget();
  }
}
