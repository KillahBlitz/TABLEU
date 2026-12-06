import React from "react";
import { Link } from "react-router-dom";

export const BrandMark = ({ size = 36 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 40 40"
    fill="none"
    aria-hidden="true"
  >
    <rect
      x="1"
      y="1"
      width="38"
      height="38"
      rx="11"
      fill="currentColor"
      opacity=".12"
      stroke="currentColor"
    />
    <path
      d="M10 11h20v5H10zM10 20h5v10h-5zM18 20h5v7h-5zM26 20h4v4h-4z"
      fill="currentColor"
    />
  </svg>
);
export const Brand = ({ to = "/", compact = false }) => (
  <Link className="tableu-brand" to={to} aria-label="TABLEU, inicio">
    <BrandMark />
    <span>TABLEU{!compact && <small>Espacio para avanzar</small>}</span>
  </Link>
);
