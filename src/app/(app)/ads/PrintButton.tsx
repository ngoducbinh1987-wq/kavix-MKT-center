"use client";
export function PrintButton() {
  return <button type="button" className="btn small" onClick={() => window.print()}>In / lưu PDF</button>;
}
