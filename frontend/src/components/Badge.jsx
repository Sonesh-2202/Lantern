import React from "react";

export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect x="4" y="3" width="8" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.8" />
        <line x1="6" y1="1.5" x2="10" y2="1.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="8" cy="8" r="2" fill="currentColor" />
      </svg>
    </span>
  );
}

export function SeverityShape({ kind }) {
  switch (kind) {
    case "extreme":
      return (
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
          <polygon points="4.2,1 9.8,1 13,4.2 13,9.8 9.8,13 4.2,13 1,9.8 1,4.2" fill="currentColor" />
        </svg>
      );
    case "severe":
      return (
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
          <polygon points="7,1.5 13,12.5 1,12.5" fill="currentColor" />
        </svg>
      );
    case "moderate":
      return (
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
          <polygon points="7,1 13,7 7,13 1,7" fill="currentColor" />
        </svg>
      );
    case "drill":
      return (
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
          <rect x="1.5" y="1.5" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2" />
          <line x1="2" y1="12" x2="12" y2="2" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      );
    case "demo":
      return (
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
          <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray="2.5 2" />
        </svg>
      );
    case "stale":
      return (
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <polyline points="7,3.5 7,7 9.5,8.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      );
    case "unverified":
      return (
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
          <polygon points="7,1 13,7 7,13 1,7" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      );
    case "ok":
      return (
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
          <polyline points="2,7.5 5.5,11 12,3.5" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
      );
    default:
      return (
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
          <circle cx="7" cy="7" r="5" fill="currentColor" />
        </svg>
      );
  }
}

export function Badge({ variant = "minor", shape, children }) {
  return (
    <span className={`badge badge-${variant}`}>
      <SeverityShape kind={shape || variant} />
      <span>{children}</span>
    </span>
  );
}
