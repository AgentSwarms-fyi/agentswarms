declare module "pdfjs-dist/build/pdf.mjs";
declare module "mammoth/mammoth.browser";
// Plotly's prebuilt bundle, loaded only when a notebook cell shows a plotly
// figure (src/components/notebooks/CellOutput.tsx). It ships no types.
declare module "plotly.js-dist-min";
// Oracle's driver, thin mode (src/utils/warehouse/drivers.server.ts); it ships no types.
declare module "oracledb";
