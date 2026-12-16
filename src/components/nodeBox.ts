/**
 * The box a component is drawn in, on the canvas. Kept apart from Canvas so
 * code that only needs the size (zones, and the capacity search that runs in
 * a worker) does not pull in the whole drawing layer and the DOM with it.
 */
export const NODE_W = 184;
export const NODE_H = 88;
