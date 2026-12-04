/**
 * Stand-in for the optional libraries jsPDF can load for HTML and SVG import (canvg, html2canvas,
 * dompurify). The report only draws vectors and text, so none of them is used; aliasing them here
 * (vite.config.ts) keeps them out of the single-file build.
 */
export default undefined;
