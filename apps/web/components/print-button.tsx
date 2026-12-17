"use client";

import { BUTTON_PRIMARY } from "./ui";

export function PrintButton() {
  return (
    <button type="button" className={BUTTON_PRIMARY} onClick={() => window.print()}>
      Print or save as PDF
    </button>
  );
}
