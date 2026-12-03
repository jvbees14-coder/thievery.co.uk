/* Falling Sand — runs the simulation off the page's thread, so painting and
   the controls stay smooth however busy the world gets. The page sends one
   'frame' request at a time (how many ticks to run, the brush strokes since
   last time, and a pixel buffer); this steps the world, draws it into the
   buffer and hands the buffer straight back. */
importScripts('sim.js');
const handle = FS.createEngine((msg, transfer) => postMessage(msg, transfer || []));
onmessage = (e) => handle(e.data);
