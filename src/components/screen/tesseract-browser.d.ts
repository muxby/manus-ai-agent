// The worker uses the native ESM build, not the package's CommonJS entry.
declare module 'tesseract.js/dist/tesseract.esm.min.js' {
  import * as Tesseract from 'tesseract.js';
  export default Tesseract;
}
