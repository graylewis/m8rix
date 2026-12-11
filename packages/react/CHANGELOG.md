# @graylewis/m8rix-react

## 0.2.0

### Minor Changes

- 930d867: Displays on a page now share its WebGL contexts instead of each taking one for good.
  
  - No more than `M8rix.maxContexts` displays draw with WebGL at once (one fewer than the browser allows by default). The rest draw with Canvas 2D until a context comes free.
  - New `priority` option, attribute and prop: when there are too few contexts, the displays with the highest priority have them.
  - New `suspended` option: a suspended display holds no rendering context and draws nothing. `<m8-rix>` is suspended while it is out of the document.
  - A context that a display has finished with (destroyed, suspended, or moved to Canvas 2D) is kept and reused by the next display, so displays that come and go no longer use up the page's contexts.

### Patch Changes

- Updated dependencies [930d867]
  - @graylewis/m8rix@0.2.0
