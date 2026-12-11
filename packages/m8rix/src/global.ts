/**
 * Entry point for the classic-script build (`m8rix.min.js`): registers
 * `<m8-rix>` and exposes the class as the global `M8rix`.
 *
 *   <script src="https://cdn.jsdelivr.net/npm/@graylewis/m8rix"></script>
 */
import { M8rixElement } from './element.js';
import { M8rix } from './m8rix.js';

Object.assign(M8rix, { Element: M8rixElement });
(globalThis as Record<string, unknown>).M8rix = M8rix;
